import { lazy, Suspense, useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowsIn,
  ArrowsOut,
  ArrowUUpLeft,
  ArrowUUpRight,
  Cursor,
  DownloadSimple,
  Eraser,
  FastForward,
  Headphones,
  Highlighter,
  Lasso,
  Minus,
  Palette,
  Pause,
  PenNib,
  Play,
  Plus,
  Rewind,
  TextT,
  X,
} from '@phosphor-icons/react'
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Slider } from '@/components/ui/slider'
import { Field, IconButton, Modal, Notice, SaveForm, Select, requiredText } from '@/components/shared'
import { db, newId } from '@/db/dexie'
import { removeBinary } from '@/storage/opfs'
import { highlightColor, highlightOpacity } from './geometry'
import { PageInkHistory, redoPageInk, undoPageInk, type InkAction, type InkStyle } from './ink-history'
import { defaultInkSwatches, InkStylePopover, type InkSwatch } from './ink-picker'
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
  { label: 'Read', icon: Cursor, key: 'r' },
  { label: 'Pen', icon: PenNib, key: 'p' },
  { label: 'Highlighter', icon: Highlighter, key: 'h' },
  { label: 'Eraser', icon: Eraser, key: 'e' },
  { label: 'Lasso', icon: Lasso, key: 'l' },
  { label: 'Text Box', icon: TextT, key: 't' },
] as const

const swatchesStorageKey = 'zikread.ink-swatches'
const doubleTapStorageKey = 'zikread.double-tap-undo'

function loadSwatches(): InkSwatch[] {
  try {
    const saved = JSON.parse(localStorage.getItem(swatchesStorageKey) ?? 'null')
    if (Array.isArray(saved) && saved.length) return saved as InkSwatch[]
  } catch { /* fallback to defaults */ }
  return defaultInkSwatches
}

export function DocumentReader({
  record,
  initialPage,
  close,
}: {
  record: DocumentRecord
  initialPage?: number
  close: () => void
}) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>()
  const [pdfError, setPdfError] = useState('')
  const [page, setPage] = useState(0)
  const [pageInput, setPageInput] = useState('1')
  const [teacher, setTeacher] = useState(false)
  const [notes, setNotes] = useState(false)
  const [tool, setTool] = useState<Tool>('Read')
  const [inkOpen, setInkOpen] = useState(true)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [fullScreen, setFullScreen] = useState(false)
  const [edgeTapZones, setEdgeTapZones] = useState(true)
  const [penStyle, setPenStyle] = useState<InkStyle>({ color: '#191817', strokeWidth: 6, opacity: 1 })
  const [highlighterStyle, setHighlighterStyle] = useState<InkStyle>({
    color: highlightColor,
    strokeWidth: 26,
    opacity: highlightOpacity,
  })
  const [swatches, setSwatches] = useState<InkSwatch[]>(loadSwatches)
  const [doubleTapUndo, setDoubleTapUndo] = useState(
    () => localStorage.getItem(doubleTapStorageKey) !== 'false',
  )
  const [historyVersion, setHistoryVersion] = useState(0)
  const [toast, setToast] = useState('')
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
  const toastTimer = useRef<number | undefined>(undefined)
  const inkHistory = useRef(new PageInkHistory())
  const appliedInitialPage = useRef(false)

  const isExercise = record.docKind === 'exercise'
  const activeInkStyle = tool === 'Highlighter' ? highlighterStyle : penStyle

  const showToast = useCallback((text: string) => {
    setToast(text)
    window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 1800)
  }, [])

  useEffect(() => () => window.clearTimeout(toastTimer.current), [])

  const reportError = useCallback((error: unknown) => {
    setNotice(error instanceof Error ? error.message : 'The document operation could not finish.')
  }, [])

  function updateActiveStyle(patch: Partial<InkStyle>) {
    if (tool === 'Highlighter') setHighlighterStyle(prev => ({ ...prev, ...patch }))
    else setPenStyle(prev => ({ ...prev, ...patch }))
  }

  function addCustomSwatch(color: string) {
    setSwatches(prev => {
      if (prev.some(s => s.color.toUpperCase() === color.toUpperCase())) return prev
      const next = [...prev, { id: newId(), label: `Custom ${color}`, color, custom: true }]
      localStorage.setItem(swatchesStorageKey, JSON.stringify(next))
      return next
    })
  }

  function removeCustomSwatch(id: string) {
    setSwatches(prev => {
      const next = prev.filter(s => s.id !== id)
      localStorage.setItem(swatchesStorageKey, JSON.stringify(next))
      return next
    })
  }

  function toggleDoubleTapUndo(enabled: boolean) {
    setDoubleTapUndo(enabled)
    localStorage.setItem(doubleTapStorageKey, enabled ? 'true' : 'false')
  }

  const handleInkAction = useCallback((targetPage: number, action: InkAction) => {
    inkHistory.current.push(targetPage, action)
    setHistoryVersion(v => v + 1)
  }, [])

  const handleUndo = useCallback(async (targetPage = current.current) => {
    try {
      const done = await undoPageInk(targetPage, inkHistory.current)
      if (done) {
        setHistoryVersion(v => v + 1)
        showToast('Undone')
      }
    } catch (error) {
      reportError(error)
    }
  }, [reportError, showToast])

  const handleRedo = useCallback(async (targetPage = current.current) => {
    try {
      const done = await redoPageInk(targetPage, inkHistory.current)
      if (done) {
        setHistoryVersion(v => v + 1)
        showToast('Redone')
      }
    } catch (error) {
      reportError(error)
    }
  }, [reportError, showToast])

  // Keyboard Undo/Redo + Escape full-screen
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null
      if (target?.closest('input, select, textarea, [contenteditable], [role="dialog"]')) return
      if (event.key === 'Escape' && fullScreen) {
        event.preventDefault()
        setFullScreen(false)
        setChromeHidden(false)
        return
      }
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'z') {
        if (event.shiftKey) {
          if (inkHistory.current.canRedo(current.current)) {
            event.preventDefault()
            void handleRedo(current.current)
          }
        } else if (inkHistory.current.canUndo(current.current)) {
          event.preventDefault()
          void handleUndo(current.current)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [fullScreen, handleRedo, handleUndo])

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
  }, [fullScreen, pageAt, record.pages.length])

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

  const jump = useCallback((next: number, kind: 'skip' | 'back' | 'navigation') => {
    const target = Math.max(0, Math.min(record.pages.length - 1, next))
    scroll.navigate(target, kind)
    const root = reader.current
    if (!root) return
    const destination = root.children[target]
    if (!destination) return
    root.scrollTop += destination.getBoundingClientRect().top - root.getBoundingClientRect().top - root.clientTop - 8
    current.current = target
    setPage(target)
    setPageInput(String(target + 1))
  }, [record.pages.length, scroll])

  // Apply deep-linked initialPage once when opening from a task link
  useEffect(() => {
    if (initialPage === undefined || appliedInitialPage.current) return
    appliedInitialPage.current = true
    const timer = window.setTimeout(() => jump(initialPage, 'navigation'), 40)
    return () => window.clearTimeout(timer)
  }, [initialPage, jump])

  function handleViewportTap(event: ReactMouseEvent<HTMLDivElement>) {
    if (tool !== 'Read') return
    const sel = window.getSelection()
    if (sel && !sel.isCollapsed && sel.toString().trim()) return
    const target = event.target as HTMLElement | null
    if (target?.closest('button, a, input, select, mark, [data-ink-kind="highlighter"]')) return

    if (fullScreen) {
      const rect = event.currentTarget.getBoundingClientRect()
      const ratio = (event.clientX - rect.left) / Math.max(1, rect.width)
      if (edgeTapZones && ratio < 0.18) {
        if (page > 0) jump(page - 1, 'back')
        return
      }
      if (edgeTapZones && ratio > 0.82) {
        if (page < record.pages.length - 1) jump(page + 1, 'skip')
        return
      }
      setChromeHidden(prev => !prev)
      if (scrollPillDimmed) resetScrollPillHide()
      return
    }

    if (chromeHidden) setChromeHidden(false)
    if (scrollPillDimmed) resetScrollPillHide()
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

  // historyVersion ensures re-render when undo/redo stack changes
  void historyVersion
  const canUndo = inkHistory.current.canUndo(page)
  const canRedo = inkHistory.current.canRedo(page)

  return (
    <section
      className={fullScreen ? 'doc-reader doc-reader-fullscreen' : 'doc-reader'}
      aria-label={record.title}
    >
      <div className="doc-reader-chrome" data-hidden={chromeHidden ? 'true' : undefined}>
        <header className="doc-reader-header">
          <div className="doc-reader-top-row">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                if (fullScreen) setFullScreen(false)
                else close()
              }}
            >
              <ArrowLeft size={15} weight="regular" aria-hidden="true" />
              {fullScreen ? 'Exit full screen' : 'Library'}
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
                variant={fullScreen ? 'secondary' : 'ghost'}
                size="sm"
                aria-pressed={fullScreen}
                aria-label={fullScreen ? 'Exit full screen' : 'Full Screen'}
                onClick={() => {
                  setFullScreen(prev => !prev)
                  setChromeHidden(false)
                }}
              >
                {fullScreen ? (
                  <ArrowsIn size={15} weight="regular" aria-hidden="true" />
                ) : (
                  <ArrowsOut size={15} weight="regular" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">{fullScreen ? 'Exit' : 'Full Screen'}</span>
              </Button>

              {fullScreen && (
                <Button
                  type="button"
                  variant={edgeTapZones ? 'secondary' : 'ghost'}
                  size="sm"
                  aria-pressed={edgeTapZones}
                  title="Tap left/right edges to turn pages"
                  onClick={() => setEdgeTapZones(v => !v)}
                >
                  Edge taps
                </Button>
              )}

              <Button
                type="button"
                variant={teacher ? 'secondary' : 'ghost'}
                size="sm"
                aria-expanded={teacher}
                onClick={() => setTeacher(value => !value)}
              >
                <Headphones size={15} weight={teacher ? 'fill' : 'regular'} aria-hidden="true" />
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
                <DownloadSimple size={15} weight="regular" aria-hidden="true" /> Export PDF
              </Button>
            </div>
          </div>

          {!fullScreen && (
            <>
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
            </>
          )}
        </header>

        {isExercise && !fullScreen && (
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

      {isExercise && !fullScreen && (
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

      <div className={showScheme && !fullScreen ? 'doc-split is-split' : 'doc-split'}>
        <div
          className="doc-viewport"
          ref={reader}
          tabIndex={0}
          role="region"
          aria-label="Document pages"
          onClick={handleViewportTap}
          onKeyDown={event => {
            if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) return
            if (tool === 'Text Box' && event.key === 'Enter') {
              event.preventDefault()
              setTextBox({ page, point: [0.18, 0.18] })
              return
            }
            if (event.key.toLowerCase() === 'f') {
              event.preventDefault()
              setFullScreen(v => !v)
              setChromeHidden(false)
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
                    inkStyle={activeInkStyle}
                    doubleTapUndo={doubleTapUndo}
                    onRegion={next => {
                      if (isExercise) setRegion(next)
                    }}
                    onText={(at, point) => setTextBox({ page: at, point })}
                    onDensity={updateDensity}
                    onInkAction={handleInkAction}
                    onGestureUndo={targetPage => void handleUndo(targetPage)}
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

        {showScheme && !fullScreen && (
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

      {/* Subtle Toast for Undo / Redo */}
      {toast && (
        <div className="reader-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}

      {/* Always-Visible Reader Pill & Pro Ink Toolbar */}
      <div
        className="reader-floating-dock"
        data-audio-open={teacher ? 'true' : undefined}
        data-fullscreen={fullScreen ? 'true' : undefined}
        data-chrome-hidden={fullScreen && chromeHidden ? 'true' : undefined}
        onClick={event => event.stopPropagation()}
      >
        {pickerOpen && inkOpen && (
          <InkStylePopover
            style={activeInkStyle}
            swatches={swatches}
            doubleTapUndo={doubleTapUndo}
            onChangeStyle={updateActiveStyle}
            onAddSwatch={addCustomSwatch}
            onRemoveSwatch={removeCustomSwatch}
            onToggleDoubleTapUndo={toggleDoubleTapUndo}
            onClose={() => setPickerOpen(false)}
          />
        )}

        {/* Always-visible compact Auto-Scroll & Page Control Reader Pill */}
        <div
          className="autoscroll-pill"
          data-dimmed={scroll.enabled && scrollPillDimmed ? 'true' : undefined}
          onPointerMove={resetScrollPillHide}
          onPointerEnter={resetScrollPillHide}
          aria-label="Auto-scroll controls"
        >
          <button
            type="button"
            className="ink-pill-btn"
            aria-label="Previous page"
            title="Previous page (slower pace)"
            disabled={page === 0}
            onClick={() => {
              jump(page - 1, 'back')
              resetScrollPillHide()
            }}
          >
            <Rewind size={14} weight="regular" aria-hidden="true" />
          </button>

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
              <Pause size={14} weight="fill" aria-hidden="true" />
            ) : (
              <Play size={14} weight="fill" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            className="ink-pill-btn"
            aria-label="Next page"
            title="Next page (faster pace)"
            disabled={page >= record.pages.length - 1}
            onClick={() => {
              jump(page + 1, 'skip')
              resetScrollPillHide()
            }}
          >
            <FastForward size={14} weight="regular" aria-hidden="true" />
          </button>

          <span className="ink-pill-divider" aria-hidden="true" />

          <button
            type="button"
            className="ink-size-btn"
            aria-label="Decrease scroll pace"
            title="Slower auto-scroll"
            onClick={() => {
              scroll.setSpeedMultiplier(Number((scroll.speedMultiplier - 0.25).toFixed(2)))
              resetScrollPillHide()
            }}
          >
            <Minus size={12} weight="regular" aria-hidden="true" />
          </button>

          <span className="font-mono-num min-w-[2.4rem] text-center text-xs text-ink-muted">
            {scroll.speedMultiplier.toFixed(1)}x
          </span>

          <div className="hidden w-20 sm:block">
            <Slider
              min={0.25}
              max={3}
              step={0.05}
              value={[scroll.speedMultiplier]}
              thumbLabel="Auto-scroll pace"
              onValueChange={([next]) => {
                scroll.setSpeedMultiplier(next)
                resetScrollPillHide()
              }}
            />
          </div>

          <button
            type="button"
            className="ink-size-btn"
            aria-label="Increase scroll pace"
            title="Faster auto-scroll"
            onClick={() => {
              scroll.setSpeedMultiplier(Number((scroll.speedMultiplier + 0.25).toFixed(2)))
              resetScrollPillHide()
            }}
          >
            <Plus size={12} weight="regular" aria-hidden="true" />
          </button>

          <span className="sr-only" id="doc-scroll-state" role="status">
            {scroll.enabled ? (scroll.locked ? 'Paused for ink' : scroll.paused ? 'Paused' : 'Scrolling') : 'Off'}
          </span>
        </div>

        {/* Pro Drawing Toolbar */}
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
                  <Icon size={16} weight={tool === label ? 'fill' : 'regular'} aria-hidden="true" />
                </button>
              ))}

              <span className="ink-pill-divider" aria-hidden="true" />

              {/* Undo / Redo per-page history buttons */}
              <button
                type="button"
                className="ink-pill-btn"
                aria-label="Undo ink"
                title="Undo (Ctrl+Z)"
                disabled={!canUndo}
                onClick={() => void handleUndo(page)}
              >
                <ArrowUUpLeft size={15} weight="regular" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="ink-pill-btn"
                aria-label="Redo ink"
                title="Redo (Ctrl+Shift+Z)"
                disabled={!canRedo}
                onClick={() => void handleRedo(page)}
              >
                <ArrowUUpRight size={15} weight="regular" aria-hidden="true" />
              </button>

              <span className="ink-pill-divider" aria-hidden="true" />

              {/* Quick Favorite Swatches */}
              <div className="flex items-center gap-1.5 px-1" role="group" aria-label="Ink color">
                {swatches.slice(0, 5).map(item => (
                  <button
                    key={item.id}
                    type="button"
                    className="ink-swatch"
                    style={{ backgroundColor: item.color }}
                    aria-label={item.label}
                    aria-pressed={activeInkStyle.color.toUpperCase() === item.color.toUpperCase()}
                    title={item.label}
                    onClick={() => updateActiveStyle({ color: item.color })}
                  />
                ))}
              </div>

              {/* Color Wheel / HSL / Opacity / Width Popover Trigger */}
              <button
                type="button"
                className="ink-pill-btn"
                aria-label="Ink color and stroke settings"
                aria-expanded={pickerOpen}
                aria-pressed={pickerOpen}
                title="Color wheel, opacity & stroke width"
                onClick={() => setPickerOpen(prev => !prev)}
              >
                <Palette size={16} weight={pickerOpen ? 'fill' : 'regular'} aria-hidden="true" />
              </button>
            </div>
          )}

          <button
            type="button"
            className="ink-toggle-fab"
            aria-label={inkOpen ? 'Hide ink tools' : 'Show ink tools'}
            aria-expanded={inkOpen}
            title={inkOpen ? 'Hide ink tools' : 'Ink tools'}
            onClick={() => {
              setInkOpen(prev => {
                if (prev) setPickerOpen(false)
                return !prev
              })
            }}
          >
            {inkOpen ? <X size={16} weight="regular" aria-hidden="true" /> : <PenNib size={16} weight="regular" aria-hidden="true" />}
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
            onSave={async data => {
              const annotation = {
                id: newId(),
                docId: record.id,
                page: textBox.page,
                kind: 'text' as const,
                at: textBox.point,
                color: penStyle.color,
                opacity: penStyle.opacity,
                text: requiredText(data, 'note', 'a note')
                  .split('\n')
                  .flatMap(line => line.match(/.{1,32}/gu) ?? [''])
                  .slice(0, 5)
                  .join('\n'),
              }
              await db.annotations.add(annotation)
              handleInkAction(textBox.page, { kind: 'add', annotations: [annotation] })
            }}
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
