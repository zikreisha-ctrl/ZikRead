import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Brain,
  DotsSixVertical,
  Eye,
  Microphone,
  Plus,
  Stack,
  Stop,
} from '@phosphor-icons/react'
import { Dialog, DialogDescription, DialogOverlay, DialogPortal, DialogTitle } from '@/components/ui/dialog'
import { Dialog as DialogPrimitive } from 'radix-ui'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Empty, Field, IconButton, Modal, Notice, SaveForm, Select, formText, requiredText } from '@/components/shared'
import { db, newId, type Workspace } from '@/db/dexie'
import { DeckFields } from './decks'
import { gradeConcepts, gradeVerbatim, ratingForAccuracy, type GradingResult } from './grading'
import { RecallImage } from './image'
import type { Deck, GradingMode, Passage } from './model'
import { deckPath, ratings } from './scheduler'
import { createWhisper, startCapture, type Capture, type SpeechEngine, type WhisperWorker } from './speech'
import { logSpeech, saveDeck } from './store'
import './recall.css'

type Attempt = { id: string; grade: GradingResult; transcript: string; partial: boolean; logged?: boolean }
type Sort = 'custom' | 'accuracy' | 'recent'
type TestTarget = { text: string; rubric: string; partial: boolean }

function PassageForm({
  passage,
  data,
  initialCourse,
  close,
  onSaved,
}: {
  passage?: Passage
  data: Workspace
  initialCourse?: string
  close: () => void
  onSaved: (id: string) => void
}) {
  const [mode, setMode] = useState<GradingMode>(passage?.mode ?? 'verbatim')
  const [course, setCourse] = useState(passage?.courseId ?? initialCourse ?? '')
  const courseOptions = data.years
    .map(year => ({
      year,
      semesters: data.semesters
        .filter(row => row.yearId === year.id)
        .map(semester => ({
          semester,
          courses: data.courses.filter(row => row.semesterId === semester.id),
        }))
        .filter(row => row.courses.length),
    }))
    .filter(row => row.semesters.length)

  return (
    <Modal
      title={passage ? 'Edit passage' : 'New passage'}
      description="Choose where the passage belongs and how recall is graded."
      close={close}
      wide
    >
      <SaveForm
        close={close}
        onSave={async form => {
          const text = requiredText(form, 'text', 'a passage to study')
          const topic = requiredText(form, 'topic', 'a topic')
          const title = requiredText(form, 'title', 'a passage title')
          const concepts = formText(form, 'concepts')
          const at = Date.now()
          const id = passage?.id ?? newId()
          await db.transaction('rw', [db.memorize_passages, db.courses], async () => {
            if (course && !(await db.courses.get(course))) throw new Error('This course was removed.')
            const current = passage ? await db.memorize_passages.get(id) : undefined
            if (passage && !current) throw new Error('This passage was removed.')
            const changed = current && (text !== current.text || mode !== current.mode || concepts !== current.concepts)
            const moved = current && (current.courseId !== (course || null) || current.topic !== topic)
            await db.memorize_passages.put({
              id,
              title,
              text,
              topic,
              mode,
              concepts,
              courseId: course || null,
              image: current?.image,
              position: moved ? at : (current?.position ?? at),
              createdAt: current?.createdAt ?? at,
              accuracy: changed ? undefined : current?.accuracy,
              lastTestedAt: changed ? undefined : current?.lastTestedAt,
              lastAttemptId: changed ? undefined : current?.lastAttemptId,
            })
          })
          onSaved(id)
        }}
      >
        <div className="recall-fields">
          <Field label="Passage title">
            <Input name="title" required maxLength={120} defaultValue={passage?.title} />
          </Field>
          <Field label="Passage course">
            <Select name="course" value={course} onChange={event => setCourse(event.target.value)}>
              <option value="">Unassigned</option>
              {courseOptions.map(({ year, semesters }) =>
                semesters.map(({ semester, courses }) => (
                  <optgroup key={semester.id} label={`${year.name} / ${semester.name}`}>
                    {courses.map(row => (
                      <option key={row.id} value={row.id}>
                        {row.code} · {row.name}
                      </option>
                    ))}
                  </optgroup>
                ))
              )}
            </Select>
          </Field>
          <Field label="Topic">
            <Input name="topic" required maxLength={100} defaultValue={passage?.topic} />
          </Field>
          <Field label="Grading mode">
            <Select name="mode" value={mode} onChange={event => setMode(event.target.value as GradingMode)}>
              <option value="verbatim">Verbatim</option>
              <option value="concept">Concept Recall</option>
            </Select>
          </Field>
        </div>
        <Field label="Passage text">
          <textarea name="text" required rows={7} maxLength={20_000} defaultValue={passage?.text} />
        </Field>
        {mode === 'concept' && (
          <>
            <Field label="Key concepts (optional)">
              <textarea name="concepts" rows={4} maxLength={4000} defaultValue={passage?.concepts} />
            </Field>
            <p className="recall-muted">
              One concept per line. Separate alternate phrasings with |. Leave blank to extract from the passage.
            </p>
          </>
        )}
      </SaveForm>
    </Modal>
  )
}

function Waveform({ analyser }: { analyser?: AnalyserNode }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const element = canvas.current
    const context = element?.getContext('2d')
    if (!element || !context) return
    const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
    const signal = new Uint8Array(analyser?.fftSize ?? 128).fill(128)
    const { width, height } = element
    const color = getComputedStyle(element).color
    let frame = 0
    function draw() {
      if (!context) return
      if (!reduceMotion) analyser?.getByteTimeDomainData(signal)
      context.clearRect(0, 0, width, height)
      context.strokeStyle = color
      context.lineWidth = 1.5
      context.beginPath()
      signal.forEach((value, index) => {
        const x = (index / (signal.length - 1)) * width
        const y = (value / 256) * height
        if (!index) context.moveTo(x, y)
        else context.lineTo(x, y)
      })
      context.stroke()
      if (analyser && !reduceMotion) frame = requestAnimationFrame(draw)
    }
    draw()
    return () => cancelAnimationFrame(frame)
  }, [analyser])
  return <canvas ref={canvas} className="speech-wave" width={360} height={48} aria-hidden="true" />
}

const maxTestSeconds = 180

function BlankTest({
  passageTitle,
  target,
  engine,
  whisper,
  close,
  submit,
}: {
  passageTitle: string
  target: TestTarget
  engine: SpeechEngine
  whisper: () => WhisperWorker
  close: () => void
  submit: (transcript: string) => Promise<void>
}) {
  const [meter, setMeter] = useState<AnalyserNode>()
  const [elapsed, setElapsed] = useState(0)
  const [peek, setPeek] = useState(false)
  const [peeked, setPeeked] = useState(false)
  const [stage, setStage] = useState<'prepare' | 'listen' | 'transcribe' | 'transcript' | 'save'>('prepare')
  const [error, setError] = useState('')
  const [transcript, setTranscript] = useState('')
  const title = useRef<HTMLHeadingElement>(null)
  const capture = useRef<Capture | undefined>(undefined)
  const session = useRef<AbortController | undefined>(undefined)
  const busy = useRef(false)
  const started = useRef(Date.now())
  const finish = useRef<() => Promise<void>>(async () => {})
  const timerText = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`
  const progressPct = Math.min(100, (elapsed / maxTestSeconds) * 100)

  useEffect(() => {
    const controller = new AbortController()
    session.current = controller
    const { signal } = controller
    const noWhisper = { load: async () => '', transcribe: async () => '', cancel() {} }
    if (engine === 'manual') setStage('transcript')
    else {
      void Promise.resolve().then(async () => {
        if (signal.aborted) return
        try {
          const active = await startCapture(
            engine,
            signal,
            message => { if (!signal.aborted) setError(message) },
            analyser => { if (!signal.aborted) setMeter(analyser) },
            engine === 'whisper' ? whisper() : noWhisper
          )
          if (signal.aborted) { active.cancel(); return }
          capture.current = active
          if (active.analyser) setMeter(active.analyser)
          started.current = Date.now()
          setStage('listen')
        } catch (cause) {
          if (signal.aborted) return
          setError(cause instanceof Error ? cause.message : 'Microphone access failed. You can type your transcript.')
          setStage('transcript')
        }
      })
    }
    return () => controller.abort()
  }, [engine, whisper])

  useEffect(() => {
    if (stage !== 'listen') return
    const timer = window.setInterval(() => {
      const seconds = Math.min(maxTestSeconds, Math.floor((Date.now() - started.current) / 1000))
      setElapsed(seconds)
      if (seconds === maxTestSeconds) void finish.current()
    }, 250)
    return () => window.clearInterval(timer)
  }, [stage])

  useEffect(() => {
    if (!peek) return
    const timer = window.setTimeout(() => setPeek(false), 5000)
    return () => clearTimeout(timer)
  }, [peek])

  async function grade(text: string) {
    if (busy.current) return
    busy.current = true
    setStage('save')
    setError('')
    try {
      await submit(text.trim())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The result could not be saved.')
      setStage('transcript')
    } finally {
      busy.current = false
    }
  }

  finish.current = async () => {
    if (busy.current || !capture.current || session.current?.signal.aborted) return
    busy.current = true
    setStage('transcribe')
    setPeek(false)
    setMeter(undefined)
    let result = ''
    try {
      result = await capture.current.stop()
    } catch (cause) {
      if (!session.current?.signal.aborted) {
        setError(cause instanceof Error ? cause.message : 'Transcription failed.')
      }
    } finally {
      busy.current = false
    }
    if (session.current?.signal.aborted) return
    setTranscript(result)
    if (result.trim()) await grade(result)
    else setStage('transcript')
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        (event.target as HTMLElement)?.closest('input, textarea, select')
      ) {
        return
      }
      if (event.key === ' ' && stage === 'listen') {
        event.preventDefault()
        void finish.current()
      } else if (event.key.toLowerCase() === 'r' && !peeked && stage !== 'transcribe' && stage !== 'save') {
        event.preventDefault()
        setPeek(true)
        setPeeked(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [stage, peeked])

  return (
    <Dialog open onOpenChange={open => { if (!open) close() }}>
      <DialogPortal>
        <DialogOverlay className="speech-overlay" />
        <DialogPrimitive.Content
          className="speech-canvas"
          onOpenAutoFocus={event => {
            event.preventDefault()
            title.current?.focus()
          }}
        >
          <div className="speech-progress-bar" aria-hidden="true">
            <div style={{ width: `${progressPct}%` }} />
          </div>

          <div className="speech-top">
            <DialogTitle ref={title} tabIndex={-1} className="text-sm font-medium text-ink-muted">
              {target.partial ? 'Retry missed parts' : 'Blank-screen test'}
            </DialogTitle>
            <Button type="button" variant="ghost" size="sm" onClick={close}>
              Exit test
            </Button>
          </div>

          <DialogDescription className="sr-only">
            Recite the passage from memory and finish to see your score.
          </DialogDescription>

          <div className="speech-center">
            <h2 className="speech-prompt-title">{passageTitle}</h2>

            {stage !== 'transcript' && (
              <>
                <span className="speech-timer" aria-label="Elapsed time">
                  {timerText}
                </span>
                <Waveform analyser={meter} />
                <p className="recall-muted" role="status">
                  {stage === 'prepare'
                    ? 'Requesting microphone access…'
                    : stage === 'transcribe'
                      ? 'Transcribing…'
                      : stage === 'save'
                        ? 'Grading…'
                        : 'Listening'}
                </p>
              </>
            )}

            {error && <Notice>{error}</Notice>}
            {peek && (
              <p role="status" className="speech-hint">
                {target.text.trim().split(/\s+/).slice(0, 3).join(' ')}
              </p>
            )}

            {stage === 'transcript' && (
              <div className="speech-transcript">
                <Field label="Your transcript">
                  <textarea
                    value={transcript}
                    onChange={event => setTranscript(event.target.value)}
                    rows={6}
                    maxLength={25_000}
                  />
                </Field>
                <Button type="button" variant="primary" onClick={() => void grade(transcript)}>
                  Grade transcript
                </Button>
              </div>
            )}
          </div>

          <div className="speech-controls-bottom">
            <Button
              type="button"
              variant="ghost"
              size="icon-lg"
              aria-label="Peek (3 words)"
              title="Reveal hint (R)"
              disabled={peeked || stage === 'transcribe' || stage === 'save'}
              onClick={() => {
                setPeek(true)
                setPeeked(true)
              }}
            >
              <Eye size={18} weight="regular" aria-hidden="true" />
            </Button>

            {stage === 'listen' && (
              <Button
                type="button"
                variant="ghost"
                size="icon-lg"
                aria-label="Finish and grade"
                title="Finish and grade (Space)"
                onClick={() => void finish.current()}
              >
                <Stop size={18} weight="fill" aria-hidden="true" />
              </Button>
            )}

            {(stage === 'listen' || stage === 'prepare') && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  session.current?.abort()
                  capture.current = undefined
                  setMeter(undefined)
                  setStage('transcript')
                }}
              >
                Type transcript
              </Button>
            )}
          </div>
        </DialogPrimitive.Content>
      </DialogPortal>
    </Dialog>
  )
}

function Results({
  attempt,
  passage,
  decks,
  data,
  retry,
  clear,
  onLog,
  loading,
  loadError,
}: {
  attempt: Attempt
  passage: Passage
  decks: Deck[]
  data: Workspace
  retry: (target: TestTarget) => void
  clear: () => void
  onLog: (deck: Deck) => Promise<void>
  loading: boolean
  loadError: string
}) {
  const available = decks.filter(deck => !passage.courseId || deck.courseId === passage.courseId)
  const [selected, setSelected] = useState(() => {
    const prior = localStorage.getItem(`zikread-speech-deck/${passage.courseId ?? 'unassigned'}`)
    return available.find(deck => deck.id === prior)?.id ?? available[0]?.id ?? ''
  })
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  const logged = attempt.logged
  const [error, setError] = useState('')
  const resultRef = useRef<HTMLHeadingElement>(null)
  useEffect(() => { resultRef.current?.focus() }, [attempt.id])
  const label = ratings.find(row => row.grade === ratingForAccuracy(attempt.grade.accuracy))?.label

  async function log(deck: Deck) {
    await onLog(deck)
    localStorage.setItem(`zikread-speech-deck/${passage.courseId ?? 'unassigned'}`, deck.id)
  }

  return (
    <section className="speech-results" aria-label="Recall results">
      <div className="recall-toolbar border-b border-hairline pb-3">
        <div>
          <h2 ref={resultRef} tabIndex={-1}>
            {attempt.partial ? 'Retry results' : 'Recall results'}
          </h2>
          <p className="recall-muted">
            {passage.mode === 'verbatim' ? 'Verbatim accuracy' : 'Concepts recalled'}
          </p>
        </div>
        <strong className="speech-score">{attempt.grade.accuracy}%</strong>
      </div>

      {passage.mode === 'verbatim' ? (
        <>
          <div className="recall-diff-legend">
            <span className="matched">Matched</span>
            <span className="tolerated">Accepted variation</span>
            <span className="missed">Missed</span>
            <span className="extra">Extra</span>
          </div>
          <p className="recall-diff" aria-label="Word comparison">
            {attempt.grade.parts.map((part, index) => (
              <span
                key={index}
                className={part.kind}
                title={part.spoken ? `Heard: ${part.spoken}` : part.kind === 'missed' ? 'Missed word' : undefined}
              >
                <span className="sr-only">{part.kind} </span>
                {part.expected ?? part.spoken}
              </span>
            ))}
          </p>
        </>
      ) : (
        <ul className="recall-concepts">
          {attempt.grade.parts.map((part, index) => (
            <li key={index} className="border-b border-hairline py-2 text-sm">
              <span className={part.kind}>{part.kind === 'matched' ? 'Recalled' : 'Missed'}</span>{' '}
              {part.expected}
            </li>
          ))}
        </ul>
      )}

      <details>
        <summary className="cursor-pointer text-xs text-ink-muted">Your transcript</summary>
        <p className="recall-prompt mt-2 text-sm">{attempt.transcript || 'No words captured.'}</p>
      </details>

      {(error || loadError) && <Notice>{error || loadError}</Notice>}
      {logged && <p className="quiet" role="status">Logged to FSRS as {label}.</p>}

      {!attempt.partial && !logged && available.length > 1 && (
        <Field label="FSRS deck">
          <Select value={selected} onChange={event => setSelected(event.target.value)}>
            {available.map(deck => (
              <option value={deck.id} key={deck.id}>
                {deckPath(decks, deck.id).map(row => row.name).join(' / ')}
              </option>
            ))}
          </Select>
        </Field>
      )}

      <div className="recall-actions pt-2">
        {attempt.grade.missed.length > 0 && (
          <Button
            type="button"
            variant="primary"
            disabled={loading}
            onClick={() =>
              retry({
                text: attempt.grade.missed.join(passage.mode === 'concept' ? '\n' : ' '),
                rubric: attempt.grade.retryRubric ?? '',
                partial: true,
              })
            }
          >
            {loading ? 'Loading Whisper…' : 'Retry Missed Parts'}
          </Button>
        )}
        {!attempt.partial && !logged && (
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={async () => {
              const deck = available.find(row => row.id === selected)
              if (!deck) { setCreating(true); return }
              setBusy(true)
              setError('')
              try { await log(deck) }
              catch (cause) { setError(cause instanceof Error ? cause.message : 'The review could not be logged.') }
              finally { setBusy(false) }
            }}
          >
            <Stack size={15} weight="regular" aria-hidden="true" /> Log to FSRS Deck
          </Button>
        )}
        <Button type="button" variant="ghost" disabled={loading} onClick={clear}>
          {attempt.partial ? 'Back to full results' : 'Back to study'}
        </Button>
      </div>

      {creating && (
        <DeckFields
          title="Create a deck for this review"
          data={data}
          decks={decks}
          initialCourse={passage.courseId ?? undefined}
          startingName={passage.topic}
          close={() => setCreating(false)}
          save={async deck => {
            if (passage.courseId && deck.courseId !== passage.courseId) {
              throw new Error('Choose the passage’s course.')
            }
            await saveDeck(deck)
            await log(deck)
          }}
        />
      )}
    </section>
  )
}

function StudyPassage({
  passage,
  data,
  decks,
  back,
  edit,
}: {
  passage: Passage
  data: Workspace
  decks: Deck[]
  back: () => void
  edit: () => void
}) {
  const [engine, setEngine] = useState<SpeechEngine>(() => {
    const saved = localStorage.getItem('zikread-speech-engine')
    return saved === 'whisper' || saved === 'manual' ? saved : 'browser'
  })
  const [target, setTarget] = useState<TestTarget>()
  const [attempt, setAttempt] = useState<Attempt>()
  const [lastFull, setLastFull] = useState<Attempt>()
  const [ready, setReady] = useState(false)
  const [loading, setLoading] = useState(false)
  const [progress, setProgress] = useState<number>()
  const [error, setError] = useState('')
  const worker = useRef<WhisperWorker | undefined>(undefined)
  const preparing = useRef(false)
  const testButton = useRef<HTMLButtonElement>(null)
  const [getWorker] = useState(() => () => (worker.current ??= createWhisper(setProgress)))

  useEffect(() => () => {
    worker.current?.cancel()
    worker.current = undefined
  }, [])

  async function begin(next: TestTarget) {
    if (preparing.current) return
    setError('')
    if (engine === 'whisper' && !ready) {
      preparing.current = true
      setLoading(true)
      setProgress(undefined)
      try {
        await getWorker().load()
        setReady(true)
      } catch (cause) {
        if (!(cause instanceof DOMException && cause.name === 'AbortError')) {
          setError('Whisper could not load. Connect once to download the model, or choose another input.')
        }
        return
      } finally {
        preparing.current = false
        setLoading(false)
      }
    }
    setTarget(next)
  }

  function finishTest() {
    if (engine === 'whisper') {
      worker.current?.cancel()
      worker.current = undefined
      setReady(false)
    }
    setTarget(undefined)
    requestAnimationFrame(() => testButton.current?.focus())
  }

  async function submit(transcript: string) {
    if (!target) return
    const grade =
      passage.mode === 'verbatim'
        ? gradeVerbatim(target.text, transcript)
        : gradeConcepts(target.text, transcript, target.rubric)
    const result = { id: newId(), grade, transcript, partial: target.partial }
    if (!target.partial) {
      await db.transaction('rw', db.memorize_passages, async () => {
        const current = await db.memorize_passages.get(passage.id)
        if (!current || current.text !== passage.text || current.mode !== passage.mode || current.concepts !== passage.concepts) {
          throw new Error('The passage changed during this attempt. Start a new test.')
        }
        await db.memorize_passages.update(passage.id, {
          accuracy: grade.accuracy,
          lastTestedAt: Date.now(),
          lastAttemptId: result.id,
        })
      })
      setLastFull(result)
    }
    setAttempt(result)
    setTarget(undefined)
  }

  if (attempt && !target) {
    return (
      <Results
        key={attempt.id}
        attempt={attempt}
        passage={passage}
        decks={decks}
        data={data}
        retry={next => void begin(next)}
        loading={loading}
        loadError={error}
        clear={() => {
          setError('')
          setAttempt(attempt.partial ? lastFull : undefined)
        }}
        onLog={async deck => {
          await logSpeech(passage, deck, ratingForAccuracy(attempt.grade.accuracy), attempt.grade.accuracy, attempt.id)
          const logged = { ...attempt, logged: true }
          setAttempt(logged)
          setLastFull(logged)
        }}
      />
    )
  }

  return (
    <>
      <section className={`speech-study${target ? ' speech-study-hidden' : ''}`} aria-label="Passage study view">
        <div className="recall-toolbar">
          <Button type="button" variant="ghost" size="sm" onClick={back}>
            <ArrowLeft size={15} weight="regular" aria-hidden="true" /> Passages
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={edit}>
            Edit passage
          </Button>
        </div>

        <div>
          <p className="recall-muted">{passage.topic}</p>
          <h2 className="speech-study-title">{passage.title}</h2>
        </div>

        {passage.text && <div className="recall-prompt">{passage.text}</div>}
        {passage.image && <RecallImage image={passage.image} />}
        {!passage.text && <Notice>Add passage text before starting a speech test.</Notice>}
        {error && <Notice>{error}</Notice>}

        <div className="recall-toolbar border-t border-hairline pt-4">
          <Field label="Speech input">
            <Select
              value={engine}
              disabled={loading}
              onChange={event => {
                const next = event.target.value as SpeechEngine
                setEngine(next)
                setError('')
                localStorage.setItem('zikread-speech-engine', next)
              }}
            >
              <option value="browser">Browser speech</option>
              <option value="whisper">Offline Whisper</option>
              <option value="manual">Type transcript</option>
            </Select>
          </Field>
          <Button
            type="button"
            variant="primary"
            ref={testButton}
            disabled={!passage.text.trim() || loading}
            onClick={() => void begin({ text: passage.text, rubric: passage.concepts, partial: false })}
          >
            <Microphone size={16} weight="regular" aria-hidden="true" />{' '}
            {loading ? 'Loading Whisper…' : 'Start Blank-Screen Test'}
          </Button>
        </div>

        {engine === 'browser' && (
          <p className="recall-muted">Your browser may send audio to its speech recognition service.</p>
        )}
        {engine === 'whisper' && (
          <p className="recall-muted">First use downloads the English model. Subsequent runs are offline.</p>
        )}
        {loading && (
          <p className="quiet" role="status">
            {progress === undefined ? 'Loading offline engine…' : `Downloading model · ${progress}%`}
          </p>
        )}
      </section>

      {target && (
        <BlankTest
          passageTitle={passage.title}
          target={target}
          engine={engine}
          whisper={getWorker}
          close={finishTest}
          submit={submit}
        />
      )}
    </>
  )
}

function orderedSort(a: Passage, b: Passage, sort: Sort) {
  if (sort === 'accuracy') return (a.accuracy ?? 101) - (b.accuracy ?? 101) || a.position - b.position
  if (sort === 'recent') return (b.lastTestedAt ?? b.createdAt) - (a.lastTestedAt ?? a.createdAt) || a.position - b.position
  return a.position - b.position || a.id.localeCompare(b.id)
}

export function MemorizeLibrary({
  data,
  initialCourse,
  initialPassageId,
}: {
  data: Workspace
  initialCourse?: string
  initialPassageId?: string
}) {
  const passages = useLiveQuery(() => db.memorize_passages.toArray())
  const decks = useLiveQuery(() => db.srs_decks.toArray(), [], [])
  const [view, setView] = useState(() => initialPassageId || new URLSearchParams(location.search).get('passage') || '')
  const [editing, setEditing] = useState<'add' | 'edit'>()
  const [sort, setSort] = useState<Sort>('custom')
  const [courseFilter, setCourseFilter] = useState('')
  const [reorderError, setReorderError] = useState('')
  const [dragging, setDragging] = useState<string>()
  const selected = passages?.find(row => row.id === view)

  useEffect(() => {
    if (initialPassageId) setView(initialPassageId)
  }, [initialPassageId])

  function open(id: string) {
    setView(id)
    const url = new URL(location.href)
    if (id) url.searchParams.set('passage', id)
    else url.searchParams.delete('passage')
    history.replaceState(null, '', url)
  }

  async function move(id: string, target: Passage) {
    if (id === target.id || sort !== 'custom') return
    setReorderError('')
    try {
      await db.transaction('rw', db.memorize_passages, async () => {
        const rows = (await db.memorize_passages.toArray())
          .filter(row => row.courseId === target.courseId && row.topic === target.topic)
          .sort((a, b) => orderedSort(a, b, 'custom'))
        const from = rows.findIndex(row => row.id === id)
        const to = rows.findIndex(row => row.id === target.id)
        if (from < 0 || to < 0) return
        const [row] = rows.splice(from, 1)
        rows.splice(to, 0, row)
        await db.memorize_passages.bulkPut(rows.map((item, index) => ({ ...item, position: index })))
      })
    } catch {
      setReorderError('The passage order could not be saved.')
    }
  }

  if (!passages) return <p className="quiet" role="status">Loading passages…</p>
  const groups = new Map<string, { course: string[]; topic: string; passages: Passage[] }>()
  for (const passage of [...passages].sort((a, b) => orderedSort(a, b, sort))) {
    if (courseFilter && (passage.courseId ?? 'unassigned') !== courseFilter) continue
    const course = data.courses.find(row => row.id === passage.courseId)
    const semester = data.semesters.find(row => row.id === course?.semesterId)
    const year = data.years.find(row => row.id === semester?.yearId)
    const path = course
      ? [year?.name, semester?.name, course.code].filter((value): value is string => Boolean(value))
      : ['Unassigned']
    const key = JSON.stringify([passage.courseId, passage.topic])
    const group = groups.get(key) ?? { course: path, topic: passage.topic, passages: [] }
    group.passages.push(passage)
    groups.set(key, group)
  }

  return (
    <section className="recall-stack" aria-label="Speech memorizer">
      {selected ? (
        <StudyPassage
          key={selected.id}
          passage={selected}
          data={data}
          decks={decks}
          back={() => open('')}
          edit={() => setEditing('edit')}
        />
      ) : (
        <>
          <div className="recall-toolbar">
            <div className="recall-toolbar recall-filters">
              <Field label="Course">
                <Select value={courseFilter} onChange={event => setCourseFilter(event.target.value)}>
                  <option value="">All courses</option>
                  <option value="unassigned">Unassigned</option>
                  {data.courses.map(row => (
                    <option key={row.id} value={row.id}>
                      {row.code} · {row.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Sort">
                <Select value={sort} onChange={event => setSort(event.target.value as Sort)}>
                  <option value="custom">Custom order</option>
                  <option value="accuracy">Lowest Accuracy</option>
                  <option value="recent">Recent</option>
                </Select>
              </Field>
            </div>
            <Button type="button" variant="primary" size="md" onClick={() => setEditing('add')}>
              <Plus size={16} weight="regular" aria-hidden="true" /> New passage
            </Button>
          </div>

          {reorderError && <Notice>{reorderError}</Notice>}

          {!groups.size && (
            <Empty
              icon={Brain}
              title={passages.length ? 'No passages for this course' : 'No passages yet'}
              action={passages.length ? undefined : 'Create a passage'}
              onAction={() => setEditing('add')}
            >
              {passages.length
                ? 'Choose another course to see its passages.'
                : 'Add a passage or send an exercise region to Memorize.'}
            </Empty>
          )}

          {Array.from(groups, ([key, group]) => (
            <section className="flex flex-col gap-1" key={key}>
              <div className="section-head">
                <div>
                  <span className="section-label">{group.course.join(' / ')}</span>
                  <h2>{group.topic}</h2>
                </div>
              </div>
              <ul className="recall-list">
                {group.passages.map((row, index) => (
                  <li
                    key={row.id}
                    data-dragging={dragging === row.id || undefined}
                    onDragOver={event => { if (sort === 'custom' && dragging) event.preventDefault() }}
                    onDrop={event => {
                      if (sort !== 'custom' || !dragging) return
                      event.preventDefault()
                      void move(dragging, row)
                      setDragging(undefined)
                    }}
                  >
                    {sort === 'custom' && group.passages.length > 1 && (
                      <span
                        className="speech-drag"
                        draggable
                        onDragStart={event => {
                          event.dataTransfer.setData('text/plain', row.id)
                          event.dataTransfer.effectAllowed = 'move'
                          setDragging(row.id)
                        }}
                        onDragEnd={() => setDragging(undefined)}
                        title="Drag to reorder"
                        aria-hidden="true"
                      >
                        <DotsSixVertical size={16} weight="regular" />
                      </span>
                    )}
                    <button type="button" className="speech-open" onClick={() => open(row.id)}>
                      <strong>{row.title}</strong>
                      <small>{row.mode === 'verbatim' ? 'Verbatim' : 'Concept Recall'}</small>
                    </button>
                    <span className="speech-list-score">
                      {row.accuracy === undefined ? 'Untested' : `${row.accuracy}%`}
                    </span>
                    {sort === 'custom' && group.passages.length > 1 && (
                      <div className="row-actions">
                        <IconButton
                          icon={ArrowUp}
                          label={`Move ${row.title} up`}
                          disabled={index === 0}
                          onClick={() => void move(row.id, group.passages[index - 1])}
                        />
                        <IconButton
                          icon={ArrowDown}
                          label={`Move ${row.title} down`}
                          disabled={index === group.passages.length - 1}
                          onClick={() => void move(row.id, group.passages[index + 1])}
                        />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}

      {editing && (
        <PassageForm
          passage={editing === 'edit' ? selected : undefined}
          data={data}
          initialCourse={initialCourse ?? (courseFilter === 'unassigned' ? undefined : courseFilter)}
          close={() => setEditing(undefined)}
          onSaved={open}
        />
      )}
    </section>
  )
}
