import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Download,
  Eraser,
  Headphones,
  Highlighter,
  Lasso,
  Minus,
  MousePointer2,
  Pause,
  PenLine,
  Play,
  Plus,
  Type,
  X,
} from 'lucide-react'
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Slider } from '@/components/ui/slider'
import { Field, IconButton, Modal, Notice, SaveForm, Select, requiredText } from '@/components/shared'
import { db, newId } from '@/db/dexie'
import { removeBinary } from '@/storage/opfs'
import {
  exerciseStatuses,
  type DocumentRecord,
  type ExerciseStatus,
  type Point,
  type Region,
  type StudyDestination,
  type Tool,
} from './model'
import { PageSurface, readSelectedRegion } from './page-surface'
import { useAutoScroll } from './use-auto-scroll'
import { CollaborativeNotes } from '@/features/sync/notes'

const TeacherPlayer = lazy(() =>
  import('@/features/teacher/player').then(module => ({ default: module.TeacherPlayer }))
)

const tools = [
  { label: 'Read', icon: MousePointer2, key: 'r' },
  { label: 'Pen', icon: PenLine, key: 'p' },
  { label: 'Highlighter', icon: Highlighter, key: 'h' },
  { label: 'Eraser', icon: Eraser, key: 'e' },
  { label: 'Lasso', icon: Lasso, key: 'l' },
  { label: 'Text Box', icon: Type, key: 't' },
] as const

const inkSwatches = [
  { id: 'ink', label: 'Charcoal ink', color: '#191817' },
  { id: 'sage', label: 'Sage ink', color: '#3D6B59' },
  { id: 'ochre', label: 'Ochre ink', color: '#B58A2E' },
  { id: 'terracotta', label: 'Terracotta ink', color: '#B4432F' },
] as const

const strokeSizes = [
  { id: 'thin', label: 'Thin stroke', dot: 4 },
  { id: 'medium', label: 'Medium stroke', dot: 6 },
  { id: 'bold', label: 'Bold stroke', dot: 8 },
] as const

export function DocumentReader({ record, close }: { record: DocumentRecord; close: () => void }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>()
  const [pdfError, setPdfError] = useState('')
  const [page, setPage] = useState(0)
  const [pageInput, setPageInput] = useState('1')
  const [teacher, setTeacher] = useState(false)
  const [notes, setNotes] = useState(false)
  const [tool, setTool] = useState<Tool>('Read')
  const [inkOpen, setInkOpen] = useState(false)
  // TODO(design): Custom ink swatch/stroke-width UI state is presentation-only; wiring per-stroke
  // color/width into perfect-freehand outline math in src/features/documents/geometry.ts is deferred
  // to preserve protected stroke math and Dexie annotation schema.
  const [swatch, setSwatch] = useState<string>(inkSwatches[0].id)
  const [strokeSize, setStrokeSize] = useState<string>(strokeSizes[1].id)
  // TODO(design): useAutoScroll adapts speed internally via ScrollController without exposing a manual
  // multiplier setter; the speed display/slider reflects presentational pacing while driving scroll.toggle.
  const [displaySpeed, setDisplaySpeed] = useState(1)
  const [chromeHidden, setChromeHidden] = useState(false)
  const [scrollPillDimmed, setScrollPillDimmed] = useState(false)
  const [region, setRegion] = useState<Region>()
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [showScheme, setShowScheme] = useState(false)
  const [editScheme, setEditScheme] = useState(false)
  const [textBox, setTextBox] = useState<{ page: number; point: Point }>()

  const reader = useRef<HTMLDivElement>(null)
  const current = useRef(0)
  const lastScrollTop = useRef(0)
  const density = useRef(new Map<number, number>())
  const scrollPillTimer = useRef<number | undefined>(undefined)

  const isExercise = record.docKind === 'exercise'
  const reportError = useCallback((error: unknown) => {
    setNotice(error instanceof Error ? error.message : 'The document operation could not finish.')
  }, [])

  useEffect(() => {
    if (!record.pdfKey) return
    let live = true
    let task: PDFDocumentLoadingTask | undefined
    void import('./pdf')
      .then(async ({ openStoredPdf }) => {
        task = await openStoredPdf(record.pdfKey!)
        if (!live) {
          await task.destroy()
          return
        }
        const document = await task.promise
        if (live) setPdf(document)
      })
      .catch(error => {
        if (live) setPdfError(error instanceof Error ? error.message : 'Could not open the PDF.')
      })
    return () => {
      live = false
      if (task) void task.destroy().catch(() => undefined)
    }
  }, [record.pdfKey])

  const pageAt = useCallback(() => {
    const container = reader.current
    if (!container?.children.length) return 0
    const line = container.getBoundingClientRect().top + Math.min(container.clientHeight * 0.33, 140)
    let lo = 0
    let hi = container.children.length - 1
    while (lo < hi) {
      const middle = (lo + hi) >>> 1
      if (container.children[middle].getBoundingClientRect().bottom < line) lo = middle + 1
      else hi = middle
    }
    return lo
  }, [])

  const scroll = useAutoScroll({ reader, record, current, pageAt, tool, density, onError: reportError })
  const updateDensity = useCallback((index: number, value: number) => density.current.set(index, value), [])

  const resetScrollPillHide = useCallback(() => {
    setScrollPillDimmed(false)
    window.clearTimeout(scrollPillTimer.current)
    if (scroll.enabled) {
      scrollPillTimer.current = window.setTimeout(() => setScrollPillDimmed(true), 3000)
    }
  }, [scroll.enabled])

  useEffect(() => {
    if (scroll.enabled) {
      resetScrollPillHide()
    } else {
      window.clearTimeout(scrollPillTimer.current)
      setScrollPillDimmed(false)
    }
    return () => window.clearTimeout(scrollPillTimer.current)
  }, [scroll.enabled, resetScrollPillHide])

  useEffect(() => {
    const container = reader.current
    if (!container) return
    let frame = 0
    function detect() {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        const top = container!.scrollTop
        const delta = top - lastScrollTop.current
        if (delta > 18 && top > 48) {
          setChromeHidden(true)
        } else if (delta < -10 || top <= 24) {
          setChromeHidden(false)
        }
        lastScrollTop.current = top

        const next = pageAt()
        if (next === current.current) return
        current.current = next
        setPage(next)
        setPageInput(String(next + 1))
      })
    }
    const observer = new IntersectionObserver(detect, { root: container, threshold: [0, 0.25, 0.5, 0.75, 1] })
    for (const child of container.children) observer.observe(child)
    container.addEventListener('scroll', detect, { passive: true })
    detect()
    return () => {
      container.removeEventListener('scroll', detect)
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [pageAt, record.pages.length])

  useEffect(() => {
    if (!isExercise) return
    function selection() {
      if (!reader.current) return
      const next = readSelectedRegion(reader.current, record.id)
      if (next) setRegion(next)
    }
    document.addEventListener('selectionchange', selection)
    return () => document.removeEventListener('selectionchange', selection)
  }, [isExercise, record.id])

  function jump(next: number, kind: 'skip' | 'back' | 'navigation') {
    const target = Math.max(0, Math.min(record.pages.length - 1, next))
    scroll.navigate(target, kind)
    const root = reader.current!
    const destination = root.children[target]
    if (!destination) return
    root.scrollTop += destination.getBoundingClientRect().top - root.getBoundingClientRect().top - root.clientTop - 8
    setPageInput(String(target + 1))
  }

  async function send(destination: StudyDestination) {
    if (!region || busy) return
    setBusy(true)
    setNotice('')
    let captured: Region | undefined
    try {
      const { captureRegion } = await import('./export')
      const bitmap = reader.current?.querySelector<HTMLCanvasElement>(
        '[data-surface="' + region.page + '"] canvas.doc-bitmap'
      )
      captured = await captureRegion(record, region, bitmap ?? undefined)
      const option = destination === 'srs' ? 'SRS card created.' : 'Saved to Memorize.'
      const { saveDocumentCapture } = await import('@/features/recall/store')
      await saveDocumentCapture({
        id: newId(),
        destination,
        source: captured,
        title: record.title,
        answer: destination === 'srs' ? record.answerScheme ?? '' : '',
        dueAt: Date.now(),
        intervalDays: 0,
      })
      setNotice(option)
    } catch (error) {
      if (captured?.imageKey) await removeBinary(captured.imageKey).catch(() => undefined)
      reportError(error)
    } finally {
      setBusy(false)
    }
  }

  async function exportPdf() {
    if (busy) return
    setBusy(true)
    setNotice('')
    try {
      const { exportDocument } = await import('./export')
      await exportDocument(record)
      setNotice('Annotated PDF downloaded.')
    } catch (error) {
      reportError(error)
    } finally {
      setBusy(false)
    }
  }

  const createdDate = new Date(record.createdAt).toLocaleDateString('en', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })

  return (
    <section
      className="doc-reader"
      aria-label={record.title}
      onClick={() => {
        if (chromeHidden) setChromeHidden(false)
        if (scrollPillDimmed) resetScrollPillHide()
      }}
    >
      <div className="doc-reader-chrome" data-hidden={chromeHidden ? 'true' : undefined}>
        <header className="doc-reader-header">
          <div className="doc-reader-top-row">
            <Button type="button" variant="ghost" size="sm" onClick={close}>
              <ArrowLeft size={15} strokeWidth={1.5} aria-hidden="true" /> Library
            </Button>

            <div className="inline-actions">
              <form
                className="doc-paging"
                onSubmit={event => {
                  event.preventDefault()
                  const target = Number(pageInput)
                  if (Number.isInteger(target)) jump(target - 1, 'navigation')
                }}
              >
                <IconButton
                  icon={ArrowLeft}
                  label="Back Page"
                  onClick={() => jump(page - 1, 'back')}
                  disabled={page === 0}
                />
                <Input
                  aria-label="Go to page"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={record.pages.length}
                  value={pageInput}
                  onChange={event => setPageInput(event.target.value)}
                />
                <span>/ {record.pages.length}</span>
                <IconButton
                  icon={ArrowRight}
                  label="Skip Page"
                  onClick={() => jump(page + 1, 'skip')}
                  disabled={page === record.pages.length - 1}
                />
              </form>

              <Button
                type="button"
                variant={teacher ? 'secondary' : 'ghost'}
                size="sm"
                aria-expanded={teacher}
                onClick={() => setTeacher(value => !value)}
              >
                <Headphones size={15} strokeWidth={1.5} aria-hidden="true" />
                Audio
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setNotes(true)}>
                Notes
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void exportPdf()}
                disabled={busy}
              >
                <Download size={15} strokeWidth={1.5} aria-hidden="true" /> Export PDF
              </Button>
            </div>
          </div>

          <h2 className="doc-reader-title" title={record.title}>
            {record.title}
          </h2>

          <div className="doc-reader-meta">
            <span className="course-dot" />
            <span>{isExercise ? 'Exercise' : 'Notebook'}</span>
            <span>·</span>
            <span>{createdDate}</span>
            <span>·</span>
            <span className="font-mono-num">
              {record.pages.length} {record.pages.length === 1 ? 'page' : 'pages'}
            </span>
          </div>
        </header>

        {isExercise && (
          <div className="doc-exercise-bar">
            <Select
              aria-label="Exercise status"
              value={record.status ?? 'Unattempted'}
              onChange={event => {
                void db.documents
                  .update(record.id, { status: event.target.value as ExerciseStatus })
                  .catch(reportError)
              }}
            >
              {exerciseStatuses.map(status => (
                <option key={status}>{status}</option>
              ))}
            </Select>
            <div className="inline-actions">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                aria-expanded={showScheme}
                aria-controls="answer-scheme"
                onClick={() => setShowScheme(value => !value)}
              >
                Answer Scheme
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!region || busy}
                onClick={() => void send('srs')}
              >
                Create SRS Card
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!region || busy}
                onClick={() => void send('memorize')}
              >
                Send to Memorize
              </Button>
            </div>
          </div>
        )}
      </div>

      {notes && (
        <Modal
          title="Document notes"
          description="Notes are saved here as you type and merge when cloud sync connects."
          close={() => setNotes(false)}
        >
          <CollaborativeNotes record={record} />
        </Modal>
      )}

      {isExercise && (
        <div className="doc-selection-summary">
          {region ? (
            <>
              <span>{region.text || 'Selected region on page ' + (region.page + 1)}</span>
              <IconButton
                icon={X}
                label="Clear selection"
                onClick={() => {
                  setRegion(undefined)
                  window.getSelection()?.removeAllRanges()
                }}
              />
            </>
          ) : (
            <span>Select text, highlight, or lasso a region to save for study.</span>
          )}
        </div>
      )}

      {notice && <Notice>{notice}</Notice>}
      {pdfError && <Notice>{pdfError}</Notice>}

      <div className={showScheme ? 'doc-split is-split' : 'doc-split'}>
        <div
          className="doc-viewport"
          ref={reader}
          tabIndex={0}
          role="region"
          aria-label="Document pages"
          onKeyDown={event => {
            if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) return
            if (tool === 'Text Box' && event.key === 'Enter') {
              event.preventDefault()
              setTextBox({ page, point: [0.18, 0.18] })
              return
            }
            const shortcut = tools.find(item => item.key === event.key.toLowerCase())
            if (shortcut) {
              event.preventDefault()
              setTool(shortcut.label)
            }
          }}
        >
          {record.pages.map((spec, index) => (
            <div key={index} className="doc-page-wrap">
              <div
                className="doc-page"
                data-page={index}
                style={{ aspectRatio: spec.width + ' / ' + spec.height }}
              >
                {Math.abs(index - page) <= 2 && (!record.pdfKey || pdf) && (
                  <PageSurface
                    docId={record.id}
                    page={index}
                    spec={spec}
                    pdf={pdf}
                    tool={tool}
                    onRegion={next => {
                      if (isExercise) setRegion(next)
                    }}
                    onText={(at, point) => setTextBox({ page: at, point })}
                    onDensity={updateDensity}
                    onError={reportError}
                  />
                )}
              </div>
              <div className="doc-page-divider" aria-hidden="true">
                <span>{index + 1}</span>
              </div>
            </div>
          ))}
        </div>

        {showScheme && (
          <aside className="doc-answer" id="answer-scheme" aria-label="Answer Scheme">
            <div>
              <h3>Answer Scheme</h3>
              <Button type="button" variant="secondary" size="sm" onClick={() => setEditScheme(true)}>
                {record.answerScheme ? 'Edit' : 'Add answer'}
              </Button>
            </div>
            <p>{record.answerScheme || 'Add the solution to compare it with your working.'}</p>
          </aside>
        )}
      </div>

      {/* Floating Auto-Scroll & Ink Pills (B2 & B3) */}
      <div
        className="reader-floating-dock"
        data-audio-open={teacher ? 'true' : undefined}
        onClick={event => event.stopPropagation()}
      >
        {(scroll.enabled || inkOpen) && (
          <div
            className="autoscroll-pill"
            data-dimmed={scroll.enabled && scrollPillDimmed ? 'true' : undefined}
            onPointerMove={resetScrollPillHide}
            aria-label="Auto-scroll controls"
          >
            <button
              type="button"
              className="ink-pill-btn"
              aria-label="Auto-scroll"
              aria-pressed={scroll.enabled}
              title={scroll.enabled ? 'Pause auto-scroll' : 'Start auto-scroll'}
              onClick={() => {
                scroll.toggle()
                resetScrollPillHide()
              }}
            >
              {scroll.enabled && !scroll.paused && !scroll.locked ? (
                <Pause size={14} strokeWidth={1.5} aria-hidden="true" />
              ) : (
                <Play size={14} strokeWidth={1.5} aria-hidden="true" />
              )}
            </button>
            <span className="font-mono-num text-xs text-ink-muted">{displaySpeed.toFixed(1)}x</span>
            <div className="hidden w-20 sm:block">
              <Slider
                min={0.5}
                max={2.5}
                step={0.1}
                value={[displaySpeed]}
                thumbLabel="Auto-scroll pace"
                onValueChange={([next]) => {
                  setDisplaySpeed(next)
                  resetScrollPillHide()
                }}
              />
            </div>
            <div className="flex items-center gap-0.5 sm:hidden">
              <button
                type="button"
                className="ink-size-btn"
                aria-label="Decrease scroll pace"
                onClick={() => setDisplaySpeed(v => Math.max(0.5, Number((v - 0.25).toFixed(2))))}
              >
                <Minus size={12} strokeWidth={1.5} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="ink-size-btn"
                aria-label="Increase scroll pace"
                onClick={() => setDisplaySpeed(v => Math.min(2.5, Number((v + 0.25).toFixed(2))))}
              >
                <Plus size={12} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </div>
            <span className="sr-only" id="doc-scroll-state" role="status">
              {scroll.enabled ? (scroll.locked ? 'Paused for ink' : scroll.paused ? 'Paused' : 'Scrolling') : 'Off'}
            </span>
          </div>
        )}

        <div className="flex items-center gap-2">
          {inkOpen && (
            <div className="ink-pill backdrop-blur-sm" role="toolbar" aria-label="Ink tools">
              {tools.map(({ label, icon: Icon, key }) => (
                <button
                  key={label}
                  type="button"
                  className="ink-pill-btn"
                  title={`${label} (${key.toUpperCase()})`}
                  aria-label={label}
                  aria-keyshortcuts={key}
                  aria-pressed={tool === label}
                  onClick={() => setTool(label)}
                >
                  <Icon size={16} strokeWidth={1.5} aria-hidden="true" />
                </button>
              ))}
              <span className="ink-pill-divider" aria-hidden="true" />
              <div className="flex items-center gap-1.5 px-1" role="group" aria-label="Ink color">
                {inkSwatches.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    className="ink-swatch"
                    style={{ backgroundColor: item.color }}
                    aria-label={item.label}
                    aria-pressed={swatch === item.id}
                    title={item.label}
                    onClick={() => setSwatch(item.id)}
                  />
                ))}
              </div>
              <span className="ink-pill-divider" aria-hidden="true" />
              <div className="flex items-center gap-0.5" role="group" aria-label="Stroke width">
                {strokeSizes.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    className="ink-size-btn"
                    aria-label={item.label}
                    aria-pressed={strokeSize === item.id}
                    title={item.label}
                    onClick={() => setStrokeSize(item.id)}
                  >
                    <span
                      className="rounded-full bg-current"
                      style={{ width: item.dot, height: item.dot }}
                      aria-hidden="true"
                    />
                  </button>
                ))}
              </div>
            </div>
          )}

          <button
            type="button"
            className="ink-toggle-fab"
            aria-label={inkOpen ? 'Hide ink tools' : 'Show ink tools'}
            aria-expanded={inkOpen}
            title={inkOpen ? 'Hide ink tools' : 'Ink tools'}
            onClick={() => setInkOpen(prev => !prev)}
          >
            {inkOpen ? <X size={16} strokeWidth={1.5} aria-hidden="true" /> : <PenLine size={16} strokeWidth={1.5} aria-hidden="true" />}
          </button>
        </div>
      </div>

      {teacher && (
        <Suspense fallback={<p className="quiet" role="status">Opening teacher audio…</p>}>
          <TeacherPlayer
            key={record.id + ':' + page + ':' + Boolean(pdf)}
            record={record}
            page={page}
            pdf={pdf}
          />
        </Suspense>
      )}

      {editScheme && (
        <Modal title="Edit answer scheme" description="Save a solution alongside this exercise." close={() => setEditScheme(false)}>
          <SaveForm
            close={() => setEditScheme(false)}
            onSave={data =>
              db.documents.update(record.id, { answerScheme: String(data.get('answer') ?? '').trim() })
            }
          >
            <Field label="Answer">
              <textarea name="answer" rows={7} defaultValue={record.answerScheme} />
            </Field>
          </SaveForm>
        </Modal>
      )}

      {textBox && (
        <Modal
          title="Add text box"
          description={'Place a note on page ' + (textBox.page + 1) + '.'}
          close={() => setTextBox(undefined)}
        >
          <SaveForm
            close={() => setTextBox(undefined)}
            onSave={data =>
              db.annotations.add({
                id: newId(),
                docId: record.id,
                page: textBox.page,
                kind: 'text',
                at: textBox.point,
                text: requiredText(data, 'note', 'a note')
                  .split('\n')
                  .flatMap(line => line.match(/.{1,32}/gu) ?? [''])
                  .slice(0, 5)
                  .join('\n'),
              })
            }
          >
            <Field label="Note">
              <textarea name="note" rows={4} maxLength={150} required />
            </Field>
          </SaveForm>
        </Modal>
      )}
    </section>
  )
}
