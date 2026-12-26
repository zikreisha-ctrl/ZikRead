import { memo, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type MouseEvent as ReactMouseEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, newId } from '@/db/dexie'
import { highlightColor, highlightOpacity, inkColor, inkWidth, outline, PageInkIndex } from './geometry'
import type { InkAction, InkStyle } from './ink-history'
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
    return (
      <text
        id={'ink-' + annotation.id}
        data-ink-id={annotation.id}
        x={Math.min(0.66, annotation.at[0]) * inkWidth}
        y={annotation.at[1] * height}
        fill={annotation.color ?? inkColor}
        opacity={annotation.opacity ?? 1}
        fontSize="19"
        dominantBaseline="hanging"
      >
        {annotation.text.split('\n').map((line, index) => (
          <tspan key={index} x={Math.min(0.66, annotation.at[0]) * inkWidth} dy={index ? 24 : 0}>
            {line}
          </tspan>
        ))}
      </text>
    )
  }
  const fill = annotation.color ?? (annotation.kind === 'highlighter' ? highlightColor : inkColor)
  const opacity = annotation.opacity ?? (annotation.kind === 'highlighter' ? highlightOpacity : 1)
  return (
    <polygon
      id={'ink-' + annotation.id}
      data-ink-id={annotation.id}
      data-ink-kind={annotation.kind}
      data-ink-color={fill}
      fill={fill}
      opacity={opacity}
      points={coords(outline(annotation, aspect), height)}
    />
  )
})

interface Gesture {
  id: string
  pointer: number
  points: Point[]
  erased: Map<string, Annotation>
  startedAt: number
  startClientX: number
  startClientY: number
  movedPx: number
}

export function InkLayer({
  docId,
  page,
  aspect,
  tool,
  inkStyle,
  doubleTapUndo = true,
  onRegion,
  onText,
  onInkAction,
  onGestureUndo,
  onError,
}: {
  docId: string
  page: number
  aspect: number
  tool: Tool
  inkStyle?: InkStyle
  doubleTapUndo?: boolean
  onRegion: (polygon: Point[], annotations: Annotation[]) => void
  onText: (point: Point) => void
  onInkAction?: (page: number, action: InkAction) => void
  onGestureUndo?: (page: number) => void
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
  const activeTouches = useRef(new Map<number, { x: number; y: number; at: number }>())
  const twoFingerCandidate = useRef(false)
  const lastTap = useRef<{ at: number; x: number; y: number } | null>(null)
  const [pending, setPending] = useState<Annotation[]>([])
  const height = inkWidth * aspect

  const resolvedColor = inkStyle?.color ?? (tool === 'Highlighter' ? highlightColor : inkColor)
  const resolvedWidth = inkStyle?.strokeWidth ?? (tool === 'Highlighter' ? 26 : 6)
  const resolvedOpacity = inkStyle?.opacity ?? (tool === 'Highlighter' ? highlightOpacity : 1)
  const isDrawingTool = tool === 'Pen' || tool === 'Highlighter' || tool === 'Eraser'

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
      active.erased.set(item.id, item)
      layer.current?.getElementById('ink-' + item.id)?.setAttribute('visibility', 'hidden')
    }
  }

  function restoreErased(items: Map<string, Annotation>) {
    for (const id of items.keys()) layer.current?.getElementById('ink-' + id)?.removeAttribute('visibility')
  }

  function draft(active: Gesture): Annotation {
    return {
      id: active.id,
      docId,
      page,
      points: active.points,
      kind: tool === 'Highlighter' ? 'highlighter' : 'pen',
      color: resolvedColor,
      strokeWidth: resolvedWidth,
      opacity: resolvedOpacity,
    }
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
    if (event.button !== 0 || tool === 'Read') return

    // Track simultaneous touch pointers for two-finger tap undo
    if (doubleTapUndo && isDrawingTool && event.pointerType === 'touch') {
      activeTouches.current.set(event.pointerId, { x: event.clientX, y: event.clientY, at: Date.now() })
      if (activeTouches.current.size === 2) {
        twoFingerCandidate.current = true
        // Cancel any in-progress single-finger gesture so two-finger tap doesn't leave a dot
        if (gesture.current) {
          if (tool === 'Eraser') restoreErased(gesture.current.erased)
          gesture.current = null
          preview.current?.removeAttribute('points')
        }
        return
      }
    }

    if (gesture.current) return
    event.preventDefault()
    const point = getPoint(event.currentTarget, event.nativeEvent)
    if (tool === 'Text Box') {
      onText([Math.min(0.66, point[0]), Math.min(0.92, point[1])])
      return
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    const active: Gesture = {
      id: newId(),
      pointer: event.pointerId,
      points: [point],
      erased: new Map<string, Annotation>(),
      startedAt: Date.now(),
      startClientX: event.clientX,
      startClientY: event.clientY,
      movedPx: 0,
    }
    if (tool === 'Eraser') markErased(active, point, point)
    gesture.current = active
    if (tool !== 'Eraser') repaint()
  }

  function move(event: ReactPointerEvent<SVGSVGElement>) {
    if (twoFingerCandidate.current && event.pointerType === 'touch') {
      const start = activeTouches.current.get(event.pointerId)
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 18) {
        twoFingerCandidate.current = false
      }
      return
    }
    const active = gesture.current
    if (!active || active.pointer !== event.pointerId) return
    active.movedPx = Math.max(
      active.movedPx,
      Math.hypot(event.clientX - active.startClientX, event.clientY - active.startClientY),
    )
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
    if (event.pointerType === 'touch') {
      const entry = activeTouches.current.get(event.pointerId)
      activeTouches.current.delete(event.pointerId)
      if (twoFingerCandidate.current && activeTouches.current.size === 0) {
        twoFingerCandidate.current = false
        if (commit && entry && Date.now() - entry.at < 350 && doubleTapUndo && isDrawingTool) {
          onGestureUndo?.(page)
        }
        return
      }
    }

    const active = gesture.current
    if (!active || active.pointer !== event.pointerId) return
    if (commit) move(event)
    gesture.current = null
    preview.current?.removeAttribute('points')
    if (!commit) {
      if (tool === 'Eraser') restoreErased(active.erased)
      return
    }

    // Detect clean double-tap (two rapid short taps without dragging) to undo when drawing tool active
    const now = Date.now()
    const isShortTap = active.movedPx < 10 && now - active.startedAt < 220
    if (doubleTapUndo && isDrawingTool && isShortTap) {
      const prev = lastTap.current
      if (prev && now - prev.at < 320 && Math.hypot(event.clientX - prev.x, event.clientY - prev.y) < 36) {
        lastTap.current = null
        if (tool === 'Eraser') restoreErased(active.erased)
        onGestureUndo?.(page)
        return
      }
      lastTap.current = { at: now, x: event.clientX, y: event.clientY }
    } else {
      lastTap.current = null
    }

    if (tool === 'Lasso') {
      if (active.points.length > 2) onRegion(active.points, index.select(active.points))
    } else if (tool === 'Eraser') {
      if (!active.erased.size) return
      const removed = Array.from(active.erased.values())
      const ids = removed.map(item => item.id)
      for (const id of ids) stagedErase.current.add(id)
      void db.annotations.bulkDelete(ids)
        .then(() => {
          onInkAction?.(page, { kind: 'erase', annotations: removed })
        })
        .catch(error => {
          restoreErased(active.erased)
          onError(error)
        })
        .finally(() => {
          for (const id of ids) stagedErase.current.delete(id)
        })
    } else {
      const annotation = draft(active)
      setPending(previous => [...previous, annotation])
      void db.annotations.add(annotation)
        .then(() => {
          onInkAction?.(page, { kind: 'add', annotations: [annotation] })
        })
        .catch(error => {
          setPending(previous => previous.filter(item => item.id !== annotation.id))
          onError(error)
        })
      if (tool === 'Highlighter') onRegion(outline(annotation, aspect), [annotation])
    }
  }

  function chooseHighlight(event: ReactMouseEvent<SVGSVGElement>) {
    if (tool !== 'Read' || !(event.target instanceof SVGPolygonElement)) return
    const annotation = annotations.find(
      item => item.kind === 'highlighter' && item.id === (event.target as SVGPolygonElement).dataset.inkId,
    )
    if (annotation) onRegion(outline(annotation, aspect), [annotation])
  }

  return (
    <svg
      ref={layer}
      className="doc-ink"
      data-tool={tool}
      aria-hidden="true"
      viewBox={'0 0 1000 ' + height}
      preserveAspectRatio="none"
      onClick={chooseHighlight}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={event => finish(event, true)}
      onPointerCancel={event => finish(event, false)}
      onLostPointerCapture={event => finish(event, false)}
    >
      {annotations.map(annotation => (
        <Mark key={annotation.id} annotation={annotation} aspect={aspect} />
      ))}
      {pending
        .filter(item => !annotations.some(saved => saved.id === item.id))
        .map(item => (
          <Mark key={item.id} annotation={item} aspect={aspect} />
        ))}
      <polygon
        ref={preview}
        fill={tool === 'Lasso' ? '#2d65d6' : resolvedColor}
        fillOpacity={tool === 'Lasso' ? 0.18 : resolvedOpacity}
        stroke={tool === 'Lasso' ? '#2d65d6' : undefined}
        strokeWidth="2"
        strokeDasharray="7 4"
      />
    </svg>
  )
}
