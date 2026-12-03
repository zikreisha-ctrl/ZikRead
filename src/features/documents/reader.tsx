import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Download, Highlighter, Lasso, MousePointer2, PenLine, Eraser, Type, X } from 'lucide-react'
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Field, IconButton, Modal, Notice, SaveForm, Select, requiredText } from '@/components/shared'
import { db, newId } from '@/db/dexie'
import { removeBinary } from '@/storage/opfs'
import { exerciseStatuses, type DocumentRecord, type ExerciseStatus, type Point, type Region, type StudyDestination, type Tool } from './model'
import { PageSurface, readSelectedRegion } from './page-surface'
import { useAutoScroll } from './use-auto-scroll'
import { CollaborativeNotes } from '@/features/sync/notes'

const TeacherPlayer = lazy(() => import('@/features/teacher/player').then(module => ({ default: module.TeacherPlayer })))

const tools = [
  { label: 'Read', icon: MousePointer2, key: 'r' },
  { label: 'Pen', icon: PenLine, key: 'p' },
  { label: 'Highlighter', icon: Highlighter, key: 'h' },
  { label: 'Eraser', icon: Eraser, key: 'e' },
  { label: 'Lasso', icon: Lasso, key: 'l' },
  { label: 'Text Box', icon: Type, key: 't' },
] as const

export function DocumentReader({ record, close }: { record: DocumentRecord; close: () => void }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>()
  const [pdfError, setPdfError] = useState('')
  const [page, setPage] = useState(0)
  const [pageInput, setPageInput] = useState('1')
  const [teacher, setTeacher] = useState(false)
  const [notes, setNotes] = useState(false)
  const [tool, setTool] = useState<Tool>('Read')
  const [region, setRegion] = useState<Region>()
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [showScheme, setShowScheme] = useState(false)
  const [editScheme, setEditScheme] = useState(false)
  const [textBox, setTextBox] = useState<{ page: number; point: Point }>()
  const reader = useRef<HTMLDivElement>(null)
  const current = useRef(0)
  const density = useRef(new Map<number, number>())
  const isExercise = record.docKind === 'exercise'
  const reportError = useCallback((error: unknown) => {
    setNotice(error instanceof Error ? error.message : 'The document operation could not finish.')
  }, [])

  useEffect(() => {
    if (!record.pdfKey) return
    let live = true
    let task: PDFDocumentLoadingTask | undefined
    void import('./pdf').then(async ({ openStoredPdf }) => {
      task = await openStoredPdf(record.pdfKey!)
      if (!live) {
        await task.destroy()
        return
      }
      const document = await task.promise
      if (live) setPdf(document)
    }).catch(error => { if (live) setPdfError(error instanceof Error ? error.message : 'Could not open the PDF.') })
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

  useEffect(() => {
    const container = reader.current
    if (!container) return
    let frame = 0
    function detect() {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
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
      const bitmap = reader.current?.querySelector<HTMLCanvasElement>('[data-surface="' + region.page + '"] canvas.doc-bitmap')
      captured = await captureRegion(record, region, bitmap ?? undefined)
      const option = destination === 'srs' ? 'SRS card created.' : 'Saved to Memorize.'
      const { saveDocumentCapture } = await import('@/features/recall/store')
      await saveDocumentCapture({
        id: newId(), destination, source: captured, title: record.title,
        answer: destination === 'srs' ? record.answerScheme ?? '' : '',
        dueAt: Date.now(), intervalDays: 0,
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

  return <section className="doc-reader" aria-label={record.title}>
    <div className="doc-reader-heading">
      <Button type="button" variant="ghost" onClick={close}><ArrowLeft aria-hidden="true" /> Library</Button>
      <h2 title={record.title}>{record.title}</h2>
      <Button type="button" variant="outline" onClick={() => setNotes(true)}>Notes</Button>
      <Button type="button" variant="outline" onClick={() => void exportPdf()} disabled={busy}>
        <Download aria-hidden="true" /> Export PDF
      </Button>
    </div>
    {isExercise && <div className="doc-exercise-bar">
      <Select aria-label="Exercise status" value={record.status ?? 'Unattempted'} onChange={event => {
        void db.documents.update(record.id, { status: event.target.value as ExerciseStatus }).catch(reportError)
      }}>{exerciseStatuses.map(status => <option key={status}>{status}</option>)}</Select>
      <Button type="button" variant="outline" aria-expanded={showScheme} aria-controls="answer-scheme" onClick={() => setShowScheme(value => !value)}>
        Answer Scheme
      </Button>
      <Button type="button" variant="outline" disabled={!region || busy} onClick={() => void send('srs')}>Create SRS Card</Button>
      <Button type="button" variant="outline" disabled={!region || busy} onClick={() => void send('memorize')}>Send to Memorize</Button>
    </div>}
    <div className="doc-toolbar" aria-label="Document controls">
      <div className="doc-tools" role="group" aria-label="Ink tools">
        {tools.map(({ label, icon: Icon, key }) => (
          <Button key={label} type="button" variant={tool === label ? 'secondary' : 'ghost'} size="icon"
            title={label + ' (' + key.toUpperCase() + ')'} aria-label={label}
            aria-keyshortcuts={key} aria-pressed={tool === label} onClick={() => setTool(label)}>
            <Icon aria-hidden="true" />
          </Button>
        ))}
      </div>
      <form className="doc-paging" onSubmit={event => {
        event.preventDefault()
        const target = Number(pageInput)
        if (Number.isInteger(target)) jump(target - 1, 'navigation')
      }}>
        <IconButton icon={ArrowLeft} label="Back Page" onClick={() => jump(page - 1, 'back')} disabled={page === 0} />
        <Input aria-label="Go to page" type="number" inputMode="numeric" min={1} max={record.pages.length}
          value={pageInput} onChange={event => setPageInput(event.target.value)} />
        <span> / {record.pages.length}</span>
        <IconButton icon={ArrowRight} label="Skip Page" onClick={() => jump(page + 1, 'skip')} disabled={page === record.pages.length - 1} />
      </form>
      <Button type="button" variant="outline" aria-expanded={teacher} onClick={() => setTeacher(value => !value)}>Teacher audio</Button>
      <div className="doc-scroll-controls">
        <Button type="button" variant="outline" aria-pressed={scroll.enabled} onClick={scroll.toggle}>
          Auto-scroll
        </Button>
        <span className="doc-scroll-state" id="doc-scroll-state" role="status">
          {scroll.enabled ? scroll.locked ? 'Paused for ink' : scroll.paused ? 'Paused' : 'Scrolling' : 'Off'}
        </span>
      </div>
    </div>
    {teacher && <Suspense fallback={<p role="status">Opening teacher audio…</p>}>
      <TeacherPlayer key={record.id + ':' + page + ':' + Boolean(pdf)} record={record} page={page} pdf={pdf} />
    </Suspense>}
    {notes && <Modal title="Document notes" description="Notes are saved here as you type and merge when cloud sync connects." close={() => setNotes(false)}>
      <CollaborativeNotes record={record} />
    </Modal>}
    {isExercise && <div className="doc-selection-summary">
      {region ? <>
        <span>{region.text || 'Selected region on page ' + (region.page + 1)}</span>
        <IconButton icon={X} label="Clear selection" onClick={() => { setRegion(undefined); window.getSelection()?.removeAllRanges() }} />
      </> : <span>Select text, use the Highlighter, or lasso a region to save it for study.</span>}
    </div>}
    {notice && <Notice>{notice}</Notice>}
    {pdfError && <Notice>{pdfError}</Notice>}
    <div className={showScheme ? 'doc-split is-split' : 'doc-split'}>
      <div className="doc-viewport" ref={reader} tabIndex={0} role="region" aria-label="Document pages"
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
        }}>
        {record.pages.map((spec, index) => (
          <div key={index} className="doc-page" data-page={index} style={{ aspectRatio: spec.width + ' / ' + spec.height }}>
            {Math.abs(index - page) <= 2 && (!record.pdfKey || pdf) &&
              <PageSurface docId={record.id} page={index} spec={spec} pdf={pdf} tool={tool}
                onRegion={next => { if (isExercise) setRegion(next) }}
                onText={(at, point) => setTextBox({ page: at, point })} onDensity={updateDensity} onError={reportError} />}
          </div>
        ))}
      </div>
      {showScheme && <aside className="doc-answer" id="answer-scheme" aria-label="Answer Scheme">
        <div><h3>Answer Scheme</h3><Button type="button" variant="outline" size="sm" onClick={() => setEditScheme(true)}>{record.answerScheme ? 'Edit' : 'Add answer'}</Button></div>
        <p>{record.answerScheme || 'Add the solution to compare it with your working.'}</p>
      </aside>}
    </div>
    {editScheme && <Modal title="Edit answer scheme" description="Save a solution alongside this exercise." close={() => setEditScheme(false)}>
      <SaveForm close={() => setEditScheme(false)} onSave={data => db.documents.update(record.id, { answerScheme: String(data.get('answer') ?? '').trim() })}>
        <Field label="Answer"><textarea name="answer" rows={7} defaultValue={record.answerScheme} /></Field>
      </SaveForm>
    </Modal>}
    {textBox && <Modal title="Add text box" description={'Place a note on page ' + (textBox.page + 1) + '.'} close={() => setTextBox(undefined)}>
      <SaveForm close={() => setTextBox(undefined)} onSave={data => db.annotations.add({
        id: newId(), docId: record.id, page: textBox.page, kind: 'text', at: textBox.point,
        text: requiredText(data, 'note', 'a note').split('\n').flatMap(line => line.match(/.{1,32}/gu) ?? ['']).slice(0, 5).join('\n'),
      })}>
        <Field label="Note"><textarea name="note" rows={4} maxLength={150} required /></Field>
      </SaveForm>
    </Modal>}
  </section>
}
