import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import type { TextLayer, PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import { db } from '@/db/dexie'
import { canvasBlob, releaseCanvas, renderPdfBitmap, renderPhoto } from './bitmap'
import { InkLayer } from './ink-layer'
import type { InkAction, InkStyle } from './ink-history'
import { contentDensity, type Annotation, type DocumentPage, type Point, type Region, type Tool } from './model'
import { recognizePage } from './ocr'
import { hydrateRichImages } from './rich'
import { bounds, polygonsIntersect, rectangle } from './geometry'

function rectPoints(box: DOMRect, paper: DOMRect) {
  const x = (value: number) => Math.max(0, Math.min(1, (value - paper.x) / paper.width))
  const y = (value: number) => Math.max(0, Math.min(1, (value - paper.y) / paper.height))
  return rectangle({ minX: x(box.left), maxX: x(box.right), minY: y(box.top), maxY: y(box.bottom) })
}

export function readSelectedRegion(root: HTMLElement, docId: string): Region | undefined {
  const selection = window.getSelection()
  if (!selection?.rangeCount || selection.isCollapsed || !selection.toString().trim()) return
  const range = selection.getRangeAt(0)
  const page = (range.startContainer.parentElement?.closest('.doc-surface')) as HTMLElement | null
  if (!page || !root.contains(page) || !page.contains(range.endContainer)) return
  const paper = page.getBoundingClientRect()
  const rects = Array.from(range.getClientRects()).filter(box => box.width && box.height)
  if (!rects.length) return
  return {
    docId, page: Number(page.dataset.surface), annotationIds: [], text: selection.toString().trim(),
    polygon: rectangle(bounds(rects.flatMap(box => rectPoints(box, paper)))),
  }
}

function regionText(layer: HTMLElement, paper: DOMRect, polygon: Point[]) {
  const regionBox = bounds(polygon)
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT)
  const text: string[] = []
  const range = new Range()
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parentBox = node.parentElement?.getBoundingClientRect()
    if (!parentBox || !polygonsIntersect(rectangle(regionBox), rectPoints(parentBox, paper))) continue
    for (const match of (node.textContent ?? '').matchAll(/\S+/gu)) {
      range.setStart(node, match.index)
      range.setEnd(node, match.index + match[0].length)
      if (Array.from(range.getClientRects()).some(box =>
        box.width && box.height && polygonsIntersect(polygon, rectPoints(box, paper)))) text.push(match[0])
    }
  }
  return text.join(' ')
}

export function PageSurface({
  docId,
  page,
  spec,
  pdf,
  tool,
  inkStyle,
  doubleTapUndo,
  onRegion,
  onText,
  onDensity,
  onInkAction,
  onGestureUndo,
  onError,
}: {
  docId: string
  page: number
  spec: DocumentPage
  pdf?: PDFDocumentProxy
  tool: Tool
  inkStyle?: InkStyle
  doubleTapUndo?: boolean
  onRegion: (region: Region) => void
  onText: (page: number, point: Point) => void
  onDensity: (page: number, density: number) => void
  onInkAction?: (page: number, action: InkAction) => void
  onGestureUndo?: (page: number) => void
  onError: (error: unknown) => void
}) {
  const surface = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const text = useRef<HTMLDivElement>(null)
  const ocrText = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [status, setStatus] = useState('Loading page…')
  const [ocrError, setOcrError] = useState('')
  const ocr = useLiveQuery(() => db.page_ocr.get([docId, page]), [docId, page])
  const aspect = spec.height / spec.width

  useEffect(() => {
    const element = surface.current!
    const observer = new ResizeObserver(entries => setWidth(entries[0].contentRect.width))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (spec.html !== undefined) {
      const abort = new AbortController()
      void hydrateRichImages(text.current!, abort.signal).catch(error => {
        if (!abort.signal.aborted) onError(error)
      })
      setStatus('')
      return () => abort.abort()
    }
  }, [spec.html, onError])

  const bitmapWidth = pdf ? width : 0
  useEffect(() => {
    if ((!pdf && !spec.imageKey) || (pdf && !bitmapWidth)) return
    const abort = new AbortController()
    const bitmap = canvas.current!
    const layer = text.current!
    let render: RenderTask | undefined
    let textLayer: TextLayer | undefined
    let pdfPage: Awaited<ReturnType<PDFDocumentProxy['getPage']>> | undefined
    setStatus('Loading page…')
    setOcrError('')
    async function load() {
      if (pdf) {
        pdfPage = await pdf.getPage(page + 1)
        if (abort.signal.aborted) return
        const viewport = pdfPage.getViewport({ scale: bitmapWidth / spec.width })
        render = renderPdfBitmap(pdfPage, bitmap, bitmapWidth * Math.min(window.devicePixelRatio, 2))
        void render.promise.catch(() => undefined)
        const content = await pdfPage.getTextContent()
        if (abort.signal.aborted) return
        const hasText = content.items.some(item => 'str' in item && item.str.trim())
        if (hasText) {
          layer.style.setProperty('--total-scale-factor', String(viewport.scale))
          const { TextLayer } = await import('pdfjs-dist')
          if (abort.signal.aborted) return
          textLayer = new TextLayer({ textContentSource: content, container: layer, viewport })
          await Promise.all([render.promise, textLayer.render()])
        } else {
          await render.promise
          if (!abort.signal.aborted && !await db.page_ocr.get([docId, page]) && !abort.signal.aborted) {
            const scan = bitmap.width < 1500 ? document.createElement('canvas') : bitmap
            let snapshot: Blob
            let scanWidth: number
            let scanHeight: number
            try {
              if (scan !== bitmap) await renderPdfBitmap(pdfPage, scan, 1700).promise
              if (abort.signal.aborted) return
              scanWidth = scan.width
              scanHeight = scan.height
              snapshot = await canvasBlob(scan)
            } finally {
              if (scan !== bitmap) releaseCanvas(scan)
            }
            await startOcr(snapshot, scanWidth, scanHeight)
          }
        }
      } else if (spec.imageKey) {
        const file = await renderPhoto(spec.imageKey, bitmap, abort.signal)
        if (file && !abort.signal.aborted) await startOcr(file, spec.width, spec.height)
      }
      if (!abort.signal.aborted) setStatus('')
    }
    async function startOcr(blob: Blob, scanWidth: number, scanHeight: number) {
      if (await db.page_ocr.get([docId, page]) || abort.signal.aborted) return
      setStatus('Recognizing text…')
      await recognizePage(docId, page, blob, scanWidth, scanHeight, abort.signal).catch(() => {
        if (!abort.signal.aborted) setOcrError('Text recognition could not finish.')
      })
    }
    void load().catch(error => {
      if (!abort.signal.aborted) {
        setStatus('This page could not be rendered.')
        onError(error)
      }
    })
    return () => {
      abort.abort()
      render?.cancel()
      textLayer?.cancel()
      layer.replaceChildren()
      releaseCanvas(bitmap)
      if (render) void render.promise.catch(() => undefined).then(() => pdfPage?.cleanup())
    }
  }, [docId, onError, page, pdf, spec.height, spec.imageKey, spec.width, bitmapWidth])

  useEffect(() => {
    if (ocr) onDensity(page, contentDensity(ocr.words.map(word => word.text).join(' ')))
  }, [ocr, onDensity, page])

  function select(polygon: Point[], annotations: Annotation[]) {
    const textBox = ocrText.current ?? text.current!
    const paper = surface.current!.getBoundingClientRect()
    const captured = regionText(textBox, paper, polygon)
    const notes = annotations.flatMap(annotation => annotation.kind === 'text' ? [annotation.text] : [])
    onRegion({ docId, page, polygon, annotationIds: annotations.map(item => item.id), text: [captured, ...notes].filter(Boolean).join('\n') })
  }

  function selectTextHighlight(event: MouseEvent<HTMLDivElement>) {
    if (tool !== 'Read' || !(event.target instanceof HTMLElement)) return
    const mark = event.target.closest('mark')
    if (!mark || !text.current?.contains(mark) || !mark.textContent?.trim()) return
    const polygon = rectPoints(mark.getBoundingClientRect(), surface.current!.getBoundingClientRect())
    onRegion({ docId, page, polygon, annotationIds: [], text: mark.textContent.trim() })
  }

  return <div className="doc-surface" data-surface={page} ref={surface} onClick={selectTextHighlight}>
    {spec.html === undefined && <canvas className="doc-bitmap" width={0} height={0} ref={canvas} aria-hidden="true" />}
    {spec.html !== undefined
      ? <div ref={text} className="doc-paper-content doc-rich-text" style={{ transform: 'scale(' + width / spec.width + ')' }}
        dangerouslySetInnerHTML={{ __html: spec.html }} />
      : <>
        <div className="textLayer doc-pdf-text" ref={text} />
        {ocr && <div ref={ocrText} className="doc-ocr-text" aria-label="Recognized text">
          {ocr.words.map((word, i) => (
            <span key={i} style={{
              left: word.x * 100 + '%', top: word.y * 100 + '%',
              width: word.width * 100 + '%', height: word.height * 100 + '%',
              fontSize: word.height * aspect * width + 'px',
            }}>{word.text}{' '}</span>
          ))}
        </div>}
      </>}
    <InkLayer
      docId={docId}
      page={page}
      aspect={aspect}
      tool={tool}
      inkStyle={inkStyle}
      doubleTapUndo={doubleTapUndo}
      onRegion={select}
      onText={point => onText(page, point)}
      onInkAction={onInkAction}
      onGestureUndo={onGestureUndo}
      onError={onError}
    />
    {(status || ocrError) && <span className="doc-page-feedback" role="status">{ocrError || status}</span>}
  </div>
}
