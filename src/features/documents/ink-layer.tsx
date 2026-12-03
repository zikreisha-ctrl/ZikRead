import { memo, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, newId } from '@/db/dexie'
import { highlightColor, highlightOpacity, inkColor, inkWidth, outline, PageInkIndex } from './geometry'
import type { Annotation, Point, Tool } from './model'

const empty: Annotation[] = []

function getPoint(svg: SVGSVGElement, event: PointerEvent): Point {
  const r = svg.getBoundingClientRect()
  const normalize = (value: number) => Math.min(1, Math.max(0, value))
  return [
    normalize((event.clientX - r.left) / r.width),
    normalize((event.clientY - r.top) / r.height),
    event.pointerType === 'pen' ? event.pressure || 0.5 : 0.5,
  ]
}

function coords(points: Point[], height: number) {
  return points.map(([x, y]) => (x * inkWidth).toFixed(2) + ',' + (y * height).toFixed(2)).join(' ')
}

const Mark = memo(function Mark({ annotation, aspect }: { annotation: Annotation; aspect: number }) {
  const height = inkWidth * aspect
  if (annotation.kind === 'text') {
    return <text id={'ink-' + annotation.id} data-ink-id={annotation.id} x={Math.min(0.66, annotation.at[0]) * inkWidth} y={annotation.at[1] * height}
      fill={inkColor} fontSize="19" dominantBaseline="hanging">
      {annotation.text.split('\n').map((line, index) => (
        <tspan key={index} x={Math.min(0.66, annotation.at[0]) * inkWidth} dy={index ? 24 : 0}>{line}</tspan>
      ))}
    </text>
  }
  return <polygon id={'ink-' + annotation.id} data-ink-id={annotation.id} data-ink-kind={annotation.kind}
    fill={annotation.kind === 'highlighter' ? highlightColor : inkColor}
    opacity={annotation.kind === 'highlighter' ? highlightOpacity : 1}
    points={coords(outline(annotation, aspect), height)} />
})

interface Gesture {
  id: string
  pointer: number
  points: Point[]
  erased: Set<string>
}

export function InkLayer({ docId, page, aspect, tool, onRegion, onText, onError }: {
  docId: string
  page: number
  aspect: number
  tool: Tool
  onRegion: (polygon: Point[], annotations: Annotation[]) => void
  onText: (point: Point) => void
  onError: (error: unknown) => void
}) {
  const annotations = useLiveQuery(() => db.annotations.where('[docId+page]').equals([docId, page]).toArray(), [docId, page]) ?? empty
  const index = useMemo(() => new PageInkIndex(aspect), [aspect])
  useEffect(() => index.sync(annotations), [annotations, index])
  const gesture = useRef<Gesture | null>(null)
  const preview = useRef<SVGPolygonElement>(null)
  const frame = useRef(0)
  const layer = useRef<SVGSVGElement>(null)
  const stagedErase = useRef(new Set<string>())
  const [pending, setPending] = useState<Annotation[]>([])
  const height = inkWidth * aspect

  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  useEffect(() => {
    if (!pending.length) return
    const ids = new Set(annotations.map(item => item.id))
    const waiting = pending.filter(item => !ids.has(item.id))
    if (waiting.length !== pending.length) setPending(waiting)
  }, [annotations, pending])

  function markErased(active: Gesture, from: Point, to: Point) {
    for (const item of index.erase(from, to)) {
      if (active.erased.has(item.id) || stagedErase.current.has(item.id)) continue
      active.erased.add(item.id)
      layer.current?.getElementById('ink-' + item.id)?.setAttribute('visibility', 'hidden')
    }
  }

  function restoreErased(ids: Set<string>) {
    for (const id of ids) layer.current?.getElementById('ink-' + id)?.removeAttribute('visibility')
  }

  function draft(active: Gesture): Annotation {
    return { id: active.id, docId, page, points: active.points, kind: tool === 'Highlighter' ? 'highlighter' : 'pen' }
  }

  function repaint() {
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      const active = gesture.current
      if (!active || !preview.current) return
      const polygon = tool === 'Lasso' ? active.points : outline(draft(active), aspect, false)
      preview.current.setAttribute('points', coords(polygon, height))
    })
  }

  function down(event: ReactPointerEvent<SVGSVGElement>) {
    if (event.button !== 0 || gesture.current || tool === 'Read') return
    event.preventDefault()
    const point = getPoint(event.currentTarget, event.nativeEvent)
    if (tool === 'Text Box') {
      onText([Math.min(0.66, point[0]), Math.min(0.92, point[1])])
      return
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    const active = { id: newId(), pointer: event.pointerId, points: [point], erased: new Set<string>() }
    if (tool === 'Eraser') markErased(active, point, point)
    gesture.current = active
    if (tool !== 'Eraser') repaint()
  }

  function move(event: ReactPointerEvent<SVGSVGElement>) {
    const active = gesture.current
    if (!active || active.pointer !== event.pointerId) return
    const samples = event.nativeEvent.getCoalescedEvents?.()
    for (const sample of samples?.length ? samples : [event.nativeEvent]) {
      const point = getPoint(event.currentTarget, sample)
      const last = active.points[active.points.length - 1]
      if (tool === 'Eraser') markErased(active, last, point)
      if (Math.hypot(last[0] - point[0], last[1] - point[1]) >= 0.001) active.points.push(point)
    }
    if (tool !== 'Eraser') repaint()
  }

  function finish(event: ReactPointerEvent<SVGSVGElement>, commit: boolean) {
    const active = gesture.current
    if (!active || active.pointer !== event.pointerId) return
    if (commit) move(event)
    gesture.current = null
    preview.current?.removeAttribute('points')
    if (!commit) {
      if (tool === 'Eraser') restoreErased(active.erased)
      return
    }
    if (tool === 'Lasso') {
      if (active.points.length > 2) onRegion(active.points, index.select(active.points))
    } else if (tool === 'Eraser') {
      if (!active.erased.size) return
      for (const id of active.erased) stagedErase.current.add(id)
      void db.annotations.bulkDelete([...active.erased]).catch(error => {
        restoreErased(active.erased)
        onError(error)
      }).finally(() => {
        for (const id of active.erased) stagedErase.current.delete(id)
      })
    } else {
      const annotation = draft(active)
      setPending(previous => [...previous, annotation])
      void db.annotations.add(annotation).catch(error => {
        setPending(previous => previous.filter(item => item.id !== annotation.id))
        onError(error)
      })
      if (tool === 'Highlighter') onRegion(outline(annotation, aspect), [annotation])
    }
  }

  function chooseHighlight(event: ReactMouseEvent<SVGSVGElement>) {
    if (tool !== 'Read' || !(event.target instanceof SVGPolygonElement)) return
    const annotation = annotations.find(item => item.kind === 'highlighter' && item.id === (event.target as SVGPolygonElement).dataset.inkId)
    if (annotation) onRegion(outline(annotation, aspect), [annotation])
  }

  return <svg ref={layer} className="doc-ink" data-tool={tool} aria-hidden="true" viewBox={'0 0 1000 ' + height}
    preserveAspectRatio="none" onClick={chooseHighlight} onPointerDown={down} onPointerMove={move}
    onPointerUp={event => finish(event, true)} onPointerCancel={event => finish(event, false)}
    onLostPointerCapture={event => finish(event, false)}>
    {annotations.map(annotation => <Mark key={annotation.id} annotation={annotation} aspect={aspect} />)}
    {pending.filter(item => !annotations.some(saved => saved.id === item.id))
      .map(item => <Mark key={item.id} annotation={item} aspect={aspect} />)}
    <polygon ref={preview} fill={tool === 'Highlighter' ? highlightColor : tool === 'Lasso' ? '#2d65d6' : inkColor}
      fillOpacity={tool === 'Highlighter' ? highlightOpacity : tool === 'Lasso' ? 0.18 : 1}
      stroke={tool === 'Lasso' ? '#2d65d6' : undefined} strokeWidth="2" strokeDasharray="7 4" />
  </svg>
}
