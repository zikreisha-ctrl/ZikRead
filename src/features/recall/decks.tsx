import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  Archive,
  ArrowUUpLeft,
  CaretDown,
  CaretRight,
  DownloadSimple,
  EyeSlash,
  Flag,
  Gear,
  PencilSimple,
  Plus,
  Prohibit,
  Stack,
  UploadSimple,
} from '@phosphor-icons/react'
import { Rating, State, type Grade } from 'ts-fsrs'
import { Empty, Field, IconButton, Modal, Notice, SaveForm, Select, formText, requiredText } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { db, newId, type Workspace } from '@/db/dexie'
import { removeBinary, saveBinary } from '@/storage/opfs'
import { parseCloze, renderCloze } from './cards'
import { imageTypes, MaskEditor, RecallImage } from './image'
import type { CardKind, Deck, Mask, RecallCard, RecallEvent, RecallNote } from './model'
import {
  activeReviews,
  dayStart,
  deckPath,
  DEFAULT_LEARN_AHEAD_MINUTES,
  defaultSettings,
  dueQueue,
  intervalText,
  isLearningState,
  nextDay,
  parseSteps,
  queueCounts,
  ratings,
  schedulerFor,
  stateNames,
} from './scheduler'
import { addNotes, flagCard, historyFor, manageCard, reviewCard, saveDeck, undoReview } from './store'
import './recall.css'

const kinds: Record<CardKind, string> = {
  basic: 'Basic',
  reversed: 'Basic + Reversed',
  cloze: 'Cloze Deletion',
  occlusion: 'Image Occlusion',
}

const flagColors = ['', '#B4432F', '#B58A2E', '#3D6B59', '#2563EB'] as const
const flagNames = ['No flag', 'Red flag', 'Amber flag', 'Green flag', 'Blue flag'] as const

const dueDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 0 })

/** Wraps the current selection in a textarea with {{cN::selected}} and returns the updated text + caret range. */
export function wrapClozeSelection(text: string, start: number, end: number) {
  const existing = parseCloze(text)
  const nextIndex = existing.reduce((max, item) => Math.max(max, item.number), 0) + 1
  const selected = text.slice(start, end) || 'answer'
  const wrapped = `{{c${nextIndex}::${selected}}}`
  const nextText = text.slice(0, start) + wrapped + text.slice(end)
  const caretStart = start + `{{c${nextIndex}::`.length
  const caretEnd = caretStart + selected.length
  return { nextText, caretStart, caretEnd }
}

export function DeckFields({
  data,
  decks,
  deck,
  initialCourse,
  startingName,
  save,
  close,
  title = 'New deck',
}: {
  data: Workspace
  decks: Deck[]
  deck?: Deck
  initialCourse?: string
  startingName?: string
  save: (deck: Deck) => Promise<unknown>
  close: () => void
  title?: string
}) {
  const [course, setCourse] = useState(deck?.courseId ?? initialCourse ?? data.courses[0]?.id ?? '')
  const settings = deck?.settings ?? defaultSettings
  return (
    <Modal title={title} description="Set daily queue limits, learning steps, and learn-ahead window." close={close}>
      <SaveForm
        close={close}
        onSave={form =>
          save({
            id: deck?.id ?? newId(),
            name: requiredText(form, 'name', 'a deck name'),
            courseId: deck ? deck.courseId : requiredText(form, 'course', 'a course'),
            parentId: deck ? deck.parentId : formText(form, 'parent') || null,
            settings: {
              newLimit: Number(form.get('newLimit')),
              reviewLimit: Number(form.get('reviewLimit')),
              learningSteps: parseSteps(formText(form, 'learning')),
              relearningSteps: parseSteps(formText(form, 'relearning')),
              learnAheadMinutes: Number(form.get('learnAhead')),
              leechThreshold: Number(form.get('leech')),
              burySiblings: form.has('siblings'),
            },
          })
        }
      >
        <Field label="Deck name">
          <Input name="name" required maxLength={100} defaultValue={deck?.name ?? startingName} />
        </Field>
        {!deck && (
          <>
            <Field label="Deck course">
              <Select name="course" required value={course} onChange={event => setCourse(event.target.value)}>
                <option value="">Select a course</option>
                {data.courses.map(row => (
                  <option key={row.id} value={row.id}>
                    {row.code} · {row.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Parent deck">
              <Select key={course} name="parent">
                <option value="">None</option>
                {decks
                  .filter(row => row.courseId === course)
                  .map(row => (
                    <option key={row.id} value={row.id}>
                      {deckPath(decks, row.id).map(item => item.name).join(' / ')}
                    </option>
                  ))}
              </Select>
            </Field>
          </>
        )}
        <div className="recall-fields">
          <Field label="Daily new limit">
            <Input type="number" name="newLimit" min={0} max={9999} required defaultValue={settings.newLimit} />
          </Field>
          <Field label="Daily review limit">
            <Input type="number" name="reviewLimit" min={0} max={9999} required defaultValue={settings.reviewLimit} />
          </Field>
          <Field label="Learning steps">
            <Input name="learning" defaultValue={settings.learningSteps.join(' ')} placeholder="1m 10m" />
          </Field>
          <Field label="Relearning steps">
            <Input name="relearning" defaultValue={settings.relearningSteps.join(' ')} placeholder="10m" />
          </Field>
          <Field label="Learn-ahead limit (min)">
            <Input
              type="number"
              name="learnAhead"
              min={0}
              max={180}
              required
              defaultValue={settings.learnAheadMinutes ?? DEFAULT_LEARN_AHEAD_MINUTES}
            />
          </Field>
          <Field label="Leech threshold (0 disables)">
            <Input type="number" name="leech" min={0} max={9999} required defaultValue={settings.leechThreshold} />
          </Field>
        </div>
        <label className="recall-check">
          <input type="checkbox" name="siblings" defaultChecked={settings.burySiblings} /> Bury sibling cards until tomorrow
        </label>
      </SaveForm>
    </Modal>
  )
}

function NoteForm({ deck, close }: { deck: Deck; close: () => void }) {
  const [kind, setKind] = useState<CardKind>('basic')
  const [front, setFront] = useState('')
  const [file, setFile] = useState<File>()
  const [masks, setMasks] = useState<Mask[]>([])
  const frontRef = useRef<HTMLTextAreaElement>(null)

  function handleClozeWrap() {
    const el = frontRef.current
    const start = el?.selectionStart ?? front.length
    const end = el?.selectionEnd ?? front.length
    const { nextText, caretStart, caretEnd } = wrapClozeSelection(front, start, end)
    setKind('cloze')
    setFront(nextText)
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(caretStart, caretEnd)
    })
  }

  return (
    <Modal title="Add card" description="A note can generate sibling cards." close={close} wide>
      <SaveForm
        close={close}
        action="Add card"
        onSave={async form => {
          const title = requiredText(form, 'title', 'a card title')
          const frontText = front.trim()
          const back = formText(form, 'back')
          let key: string | undefined
          try {
            const note = {
              kind,
              title,
              front: frontText,
              back,
              image: undefined as RecallNote['image'],
              masks: kind === 'occlusion' ? masks : undefined,
            }
            if (kind === 'occlusion' && file) {
              if (!imageTypes.split(',').includes(file.type) || file.size > 12 * 1024 * 1024) {
                throw new Error('Choose a supported image up to 12 MB.')
              }
              const bitmap = await createImageBitmap(file).catch(() => {
                throw new Error('Choose a readable image.')
              })
              const { width, height } = bitmap
              bitmap.close()
              key = await saveBinary(file)
              note.image = { key, width, height, alt: formText(form, 'alt') }
            }
            await addNotes(deck, [note])
          } catch (error) {
            if (key) await removeBinary(key).catch(() => undefined)
            throw error
          }
        }}
      >
        <div className="recall-fields">
          <Field label="Card title">
            <Input name="title" required maxLength={120} />
          </Field>
          <Field label="Card type">
            <Select value={kind} onChange={event => setKind(event.target.value as CardKind)}>
              {Object.entries(kinds).map(([key, name]) => (
                <option key={key} value={key}>{name}</option>
              ))}
            </Select>
          </Field>
        </div>

        <div className="field">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="note-front-input">{kind === 'cloze' ? 'Cloze text' : 'Prompt'}</label>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              title="Wrap selected text in a Cloze deletion"
              onClick={handleClozeWrap}
            >
              […] Cloze Wrap
            </Button>
          </div>
          <textarea
            id="note-front-input"
            ref={frontRef}
            rows={3}
            name="front"
            value={front}
            onChange={e => setFront(e.target.value)}
            maxLength={15_000}
            required={kind !== 'occlusion'}
            placeholder={kind === 'cloze' ? '{{c1::answer::hint}}' : undefined}
          />
        </div>

        <Field label={kind === 'cloze' ? 'Extra answer notes' : 'Answer'}>
          <textarea rows={3} name="back" maxLength={15_000} required={kind === 'reversed'} />
        </Field>
        {kind === 'occlusion' && (
          <>
            <div className="recall-fields">
              <Field label="Diagram or scan">
                <input
                  name="image"
                  type="file"
                  accept={imageTypes}
                  required
                  onChange={event => {
                    setFile(event.target.files?.[0])
                    setMasks([])
                  }}
                />
              </Field>
              <Field label="Image description">
                <Input name="alt" maxLength={180} />
              </Field>
            </div>
            <p className="recall-muted">Draw rectangles on the image or enter coordinates.</p>
            <MaskEditor key={file?.name} file={file} masks={masks} setMasks={setMasks} />
          </>
        )}
      </SaveForm>
    </Modal>
  )
}

function EditNoteModal({ note, close }: { note: RecallNote; close: () => void }) {
  const [front, setFront] = useState(note.front)
  const frontRef = useRef<HTMLTextAreaElement>(null)

  function handleClozeWrap() {
    const el = frontRef.current
    const start = el?.selectionStart ?? front.length
    const end = el?.selectionEnd ?? front.length
    const { nextText, caretStart, caretEnd } = wrapClozeSelection(front, start, end)
    setFront(nextText)
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(caretStart, caretEnd)
    })
  }

  return (
    <Modal title="Edit card" description="Update this card’s title, prompt, or answer." close={close} wide>
      <SaveForm
        close={close}
        onSave={async form => {
          await db.srs_notes.update(note.id, {
            title: requiredText(form, 'title', 'a card title'),
            front: front.trim(),
            back: formText(form, 'back'),
          })
        }}
      >
        <Field label="Card title">
          <Input name="title" required maxLength={120} defaultValue={note.title} />
        </Field>
        <div className="field">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="edit-note-front">{note.kind === 'cloze' ? 'Cloze text' : 'Prompt'}</label>
            {note.kind === 'cloze' && (
              <Button type="button" variant="secondary" size="xs" onClick={handleClozeWrap}>
                […] Cloze Wrap
              </Button>
            )}
          </div>
          <textarea
            id="edit-note-front"
            ref={frontRef}
            name="front"
            rows={3}
            maxLength={15_000}
            value={front}
            onChange={e => setFront(e.target.value)}
          />
        </div>
        <Field label={note.kind === 'cloze' ? 'Extra answer notes' : 'Answer'}>
          <textarea name="back" rows={4} maxLength={15_000} defaultValue={note.back} />
        </Field>
      </SaveForm>
    </Modal>
  )
}

function Retention({ events, now }: { events: RecallEvent[]; now: number }) {
  const byDay = new Map<number, { correct: number; total: number }>()
  for (const review of activeReviews(events)) {
    if (review.changes[0]?.before.schedule.state !== State.Review) continue
    const day = dayStart(review.at)
    const counts = byDay.get(day) ?? { correct: 0, total: 0 }
    counts.total++
    if (review.grade >= Rating.Hard) counts.correct++
    byDay.set(day, counts)
  }
  const cells = Array.from({ length: 84 }, (_, index) => {
    const date = new Date(dayStart(now))
    date.setDate(date.getDate() - 83 + index)
    const stats = byDay.get(+date)
    const score = stats ? stats.correct / stats.total : undefined
    return {
      date,
      score,
      label: `${shortDate.format(date)} · ${stats ? `${stats.correct}/${stats.total} recalled (${percent.format(score!)})` : 'No scheduled reviews'}`,
    }
  })
  const totals = Array.from(byDay.values()).reduce(
    (result, value) => ({ correct: result.correct + value.correct, total: result.total + value.total }),
    { correct: 0, total: 0 }
  )
  const [selected, setSelected] = useState<number>()
  return (
    <details className="recall-heatmap">
      <summary className="cursor-pointer text-xs text-ink-muted">
        Retention ·{' '}
        <span className="font-mono-num">
          {totals.total ? `${percent.format(totals.correct / totals.total)} (${totals.total} reviews)` : 'Last 12 weeks'}
        </span>
      </summary>
      <div className="mt-3 flex flex-col gap-2">
        <div className="recall-heat-grid" role="img" aria-label="12-week retention heatmap.">
          {cells.map(({ date, score, label }) => (
            <span key={+date} title={label} data-level={score === undefined ? 0 : score === 0 ? 1 : score < 0.8 ? 2 : 3} />
          ))}
        </div>
        <div className="recall-heat-key" aria-hidden="true">
          <span data-level="0" /> None <span data-level="1" /> 0% <span data-level="2" /> 1–79% <span data-level="3" /> 80–100%
        </div>
        <div className="max-w-xs">
          <Field label="Inspect day">
            <Select value={selected ?? 83} onChange={event => setSelected(Number(event.target.value))}>
              {cells.map(({ date, label }, index) => (
                <option key={+date} value={index}>{label}</option>
              ))}
            </Select>
          </Field>
        </div>
      </div>
    </details>
  )
}

type Candidate = { grade: Grade; dueAt: number }

function ReviewCard({
  card,
  note,
  deck,
  rootId,
  counts,
  canUndo,
  onUndo,
  onEdit,
  onComplete,
  onError,
}: {
  card: RecallCard
  note: RecallNote
  deck: Deck
  rootId: string
  counts: { newCount: number; learnCount: number; dueCount: number }
  canUndo: boolean
  onUndo: () => void
  onEdit: (note: RecallNote) => void
  onComplete: (message: string) => void
  onError: (message: string) => void
}) {
  const [answer, setAnswer] = useState<{ revealedAt: number; candidates: Candidate[] }>()
  const [busy, setBusy] = useState(false)
  const pending = useRef(false)
  const show = useRef<HTMLButtonElement>(null)
  useEffect(() => { show.current?.focus({ preventScroll: true }) }, [])

  const reversed = note.kind === 'reversed' && card.variant === 1
  const question =
    note.kind === 'cloze'
      ? renderCloze(note.front, card.variant, Boolean(answer))
      : reversed
        ? note.back
        : note.front

  const activeBucket =
    card.schedule.state === State.New
      ? 'new'
      : isLearningState(card.schedule.state)
        ? 'learn'
        : 'due'

  const currentFlag = card.flag ?? 0

  async function perform(action: () => Promise<void>) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    try {
      onError('')
      await action()
    } catch (error) {
      onError(error instanceof Error ? error.message : 'The card could not be saved.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  function reveal() {
    return perform(async () => {
      const scheduler = await schedulerFor(deck.settings)
      const revealedAt = Date.now()
      const candidates = Array.from(
        scheduler.preview({ card: card.schedule, now: new Date(revealedAt) }),
        result => ({ grade: result.grade, dueAt: +result.card.dueAt })
      )
      setAnswer({ revealedAt, candidates })
    })
  }

  function rate(grade: Grade) {
    if (!answer) return
    return perform(async () => {
      const result = await reviewCard(card, deck, rootId, grade, answer.revealedAt)
      onComplete(
        result.leech
          ? 'Leech suspended. Resume it from the card list.'
          : `Next review ${dueDate.format(result.dueAt)}`
      )
    })
  }

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        (event.target as HTMLElement)?.closest('input, select, textarea, [contenteditable], [role="dialog"]')
      ) {
        return
      }
      if (!answer && (event.key === ' ' || event.key === 'Enter')) {
        event.preventDefault()
        void reveal()
        return
      }
      const rating = ratings.find(item => String(item.grade) === event.key)
      if (answer && rating) {
        event.preventDefault()
        void rate(rating.grade)
      }
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  })

  return (
    <article className="recall-focus-wrap" aria-label="Current review card">
      {/* Authentic Anki Review Top Bar: 3-color live queue counts + Undo/Edit/Bury/Suspend/Flag */}
      <div className="recall-review-topbar">
        <div className="anki-counts" aria-label="Live queue counts">
          <span
            className="anki-count anki-count-new"
            data-active={activeBucket === 'new' ? 'true' : undefined}
            title="New cards"
          >
            {counts.newCount}
          </span>
          <span className="text-ink-faint" aria-hidden="true">+</span>
          <span
            className="anki-count anki-count-learn"
            data-active={activeBucket === 'learn' ? 'true' : undefined}
            title="Learning cards"
          >
            {counts.learnCount}
          </span>
          <span className="text-ink-faint" aria-hidden="true">+</span>
          <span
            className="anki-count anki-count-due"
            data-active={activeBucket === 'due' ? 'true' : undefined}
            title="Due review cards"
          >
            {counts.dueCount}
          </span>
        </div>

        <div className="recall-review-tools">
          <Button type="button" variant="ghost" size="xs" disabled={!canUndo || busy} onClick={onUndo} title="Undo review (Ctrl+Z)">
            <ArrowUUpLeft size={14} weight="regular" aria-hidden="true" />
            <span className="hidden sm:inline">Undo</span>
          </Button>
          <Button type="button" variant="ghost" size="xs" disabled={busy} onClick={() => onEdit(note)} title="Edit card">
            <PencilSimple size={14} weight="regular" aria-hidden="true" />
            <span className="hidden sm:inline">Edit</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={busy}
            title="Bury card until tomorrow"
            onClick={() =>
              void perform(async () => {
                await manageCard(card, 'bury')
                onComplete('Card buried until tomorrow.')
              })
            }
          >
            <EyeSlash size={14} weight="regular" aria-hidden="true" />
            <span className="hidden sm:inline">Bury</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={busy}
            title="Suspend card"
            onClick={() =>
              void perform(async () => {
                await manageCard(card, 'suspend')
                onComplete('Card suspended.')
              })
            }
          >
            <Prohibit size={14} weight="regular" aria-hidden="true" />
            <span className="hidden sm:inline">Suspend</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={busy}
            aria-label={`Flag card (${flagNames[currentFlag]})`}
            title={flagNames[currentFlag]}
            onClick={() =>
              void perform(async () => {
                const nextFlag = (currentFlag + 1) % 5
                await flagCard(card, nextFlag)
                onComplete(nextFlag ? `${flagNames[nextFlag]} set.` : 'Flag cleared.')
              })
            }
          >
            <Flag
              size={14}
              weight={currentFlag > 0 ? 'fill' : 'regular'}
              style={currentFlag > 0 ? { color: flagColors[currentFlag] } : undefined}
              aria-hidden="true"
            />
            <span className="hidden sm:inline">Flag</span>
          </Button>
        </div>
      </div>

      {/* Centered Card Surface */}
      <div className="anki-card-surface">
        <div className="recall-review-meta">
          <span>{kinds[note.kind]} · {stateNames[card.schedule.state]}</span>
          {currentFlag > 0 && (
            <span className="inline-flex items-center gap-1 text-xs" style={{ color: flagColors[currentFlag] }}>
              <Flag size={12} weight="fill" aria-hidden="true" />
              {flagNames[currentFlag]}
            </span>
          )}
        </div>

        <h2 className="recall-review-title">{note.title}</h2>
        {question && <div className="recall-prompt">{question}</div>}
        {note.image && (
          <RecallImage
            image={note.image}
            mask={note.kind === 'occlusion' && !answer ? note.masks?.[card.variant] : undefined}
          />
        )}

        {answer && (reversed ? note.front : note.back) && (
          <div className="recall-answer">{reversed ? note.front : note.back}</div>
        )}
      </div>

      {/* Bottom Reveal / 4-Button Rating Bar */}
      {!answer ? (
        <div className="pt-2">
          <Button
            ref={show}
            type="button"
            variant="primary"
            size="lg"
            className="w-full"
            onClick={() => void reveal()}
            disabled={busy}
          >
            Show answer <kbd className="ml-1.5 border-canvas/30 bg-transparent text-canvas/90">Space</kbd>
          </Button>
        </div>
      ) : (
        <div className="recall-ratings-row" role="group" aria-label="Rate your recall">
          {ratings.map(({ grade, label }) => {
            const candidate = answer.candidates.find(item => item.grade === grade)!
            return (
              <button
                type="button"
                key={grade}
                className="recall-rate-btn"
                data-grade={grade}
                disabled={busy}
                onClick={() => void rate(grade)}
                title={dueDate.format(candidate.dueAt)}
              >
                <span className="recall-rate-label">
                  <kbd className="mr-1">{grade}</kbd>{' '}
                  {label}
                </span>
                <small className="recall-rate-interval">{intervalText(candidate.dueAt - answer.revealedAt)}</small>
              </button>
            )
          })}
        </div>
      )}
    </article>
  )
}

function CardManager({
  cards,
  notes,
  now,
  onError,
}: {
  cards: RecallCard[]
  notes: RecallNote[]
  now: number
  onError: (message: string) => void
}) {
  const [edit, setEdit] = useState<RecallNote>()
  const [busy, setBusy] = useState(false)
  const byId = new Map(notes.map(note => [note.id, note]))
  return (
    <details>
      <summary className="cursor-pointer text-xs text-ink-muted">
        Manage cards · <span className="font-mono-num">{cards.length}</span>
      </summary>
      <ul className="recall-list">
        {cards.map(card => {
          const note = byId.get(card.noteId)
          if (!note) return null
          const buried = card.buriedUntil > now
          return (
            <li key={card.id}>
              <div>
                <strong>{note.title}</strong>
                <small>
                  {stateNames[card.schedule.state]}
                  {card.leech ? ' · Leech' : ''}
                  {card.suspended ? ' · Suspended' : ''}
                  {buried ? ' · Buried' : ''}
                  {card.schedule.dueAt.getTime() > now ? ` · ${dueDate.format(card.schedule.dueAt)}` : ''}
                </small>
              </div>
              <div className="recall-actions">
                <Button type="button" variant="ghost" size="sm" onClick={() => setEdit(note)}>
                  Edit
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true)
                    try {
                      onError('')
                      await manageCard(card, card.suspended ? 'resume' : buried ? 'unbury' : 'suspend')
                    } catch (error) {
                      onError(error instanceof Error ? error.message : 'The card could not be updated.')
                    } finally {
                      setBusy(false)
                    }
                  }}
                >
                  {card.suspended ? 'Resume' : buried ? 'Unbury' : 'Suspend'}
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
      {edit && <EditNoteModal note={edit} close={() => setEdit(undefined)} />}
    </details>
  )
}

function Transfer({ deck, notes, close }: { deck: Deck; notes: RecallNote[]; close: (message?: string) => void }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const media = notes.some(note => note.image)
  return (
    <Modal
      title="Import or export deck"
      description="Import notes into this deck or download its notes."
      close={() => close()}
    >
      <SaveForm
        action="Import cards"
        close={() => close()}
        onSave={async form => {
          const file = form.get('deckFile')
          if (!(file instanceof File) || !file.size) throw new Error('Choose a JSON, CSV, or ZIP file.')
          const { importDeck } = await import('./transfer')
          const count = await importDeck(deck, file)
          close(`Imported ${count} card ${count === 1 ? 'note' : 'notes'}.`)
        }}
      >
        <Field label="Deck file">
          <input type="file" name="deckFile" accept=".json,.csv,.zip" required />
        </Field>
      </SaveForm>
      <div className="recall-transfer">
        <p className="recall-muted">CSV requires a front column. ZIP bundles include images.</p>
        {error && <Notice>{error}</Notice>}
        <div className="recall-actions">
          {(['json', 'csv', 'zip'] as const).map(format => (
            <Button
              type="button"
              key={format}
              variant="secondary"
              size="sm"
              disabled={busy || !notes.length || (media && format !== 'zip')}
              onClick={async () => {
                setBusy(true)
                setError('')
                try {
                  const { exportDeck } = await import('./transfer')
                  const blob = await exportDeck(deck, notes, format)
                  const url = URL.createObjectURL(blob)
                  const link = document.createElement('a')
                  link.href = url
                  link.download = `${deck.name.replace(/[^\p{L}\p{N}_-]+/gu, '-') || 'deck'}.${format}`
                  link.click()
                  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
                } catch (cause) {
                  setError(cause instanceof Error ? cause.message : 'The deck could not be exported.')
                } finally {
                  setBusy(false)
                }
              }}
            >
              <DownloadSimple size={14} weight="regular" aria-hidden="true" />
              {format.toUpperCase()}
            </Button>
          ))}
        </div>
        {media && <p className="recall-muted">Download ZIP to include this deck’s images.</p>}
      </div>
    </Modal>
  )
}

interface DeckTreeNode {
  deck: Deck
  depth: number
  hasChildren: boolean
  counts: { newCount: number; learnCount: number; dueCount: number }
}

export function DeckLibrary({
  data,
  initialCourse,
  initialDeckId,
}: {
  data: Workspace
  initialCourse?: string
  initialDeckId?: string
}) {
  const snapshot = useLiveQuery(() =>
    db.transaction('r', [db.srs_decks, db.srs_notes, db.srs_cards], async () => {
      const [decks, notes, cards] = await Promise.all([
        db.srs_decks.toArray(),
        db.srs_notes.toArray(),
        db.srs_cards.toArray(),
      ])
      return { decks, notes, cards }
    })
  )
  const [selected, setSelected] = useState(
    () => initialDeckId || new URLSearchParams(location.search).get('deck') || '',
  )
  const [dialog, setDialog] = useState<'deck' | 'settings' | 'note' | 'transfer'>()
  const [optionsDeck, setOptionsDeck] = useState<Deck>()
  const [editingNote, setEditingNote] = useState<RecallNote>()
  const [collapsedTree, setCollapsedTree] = useState<Record<string, boolean>>({})
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [now, setNow] = useState(Date.now)
  const undoPending = useRef(false)

  useEffect(() => {
    if (initialDeckId) setSelected(initialDeckId)
  }, [initialDeckId])

  const deck =
    snapshot?.decks.find(row => row.id === selected) ??
    snapshot?.decks.find(row => row.courseId === initialCourse) ??
    snapshot?.decks[0]
  const day = dayStart(now)
  const events = useLiveQuery<RecallEvent[]>(
    () => (snapshot && deck ? historyFor(snapshot.decks, deck.id, day) : Promise.resolve([])),
    [snapshot, deck?.id, day]
  )
  const dailyEvents = useLiveQuery(
    () => db.srs_review_logs.where('at').between(day, nextDay(day), true, false).toArray(),
    [day]
  )
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const deckIds =
    snapshot && deck
      ? snapshot.decks
          .filter(row => deckPath(snapshot.decks, row.id).some(parent => parent.id === deck.id))
          .map(row => row.id)
      : []
  const hasReview = Boolean(events && activeReviews(events).length)

  async function undo() {
    if (undoPending.current || !hasReview) return
    undoPending.current = true
    setError('')
    try {
      await undoReview(deckIds)
      setMessage('Review undone.')
      setNow(Date.now())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The review could not be undone.')
    } finally {
      undoPending.current = false
    }
  }

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (
        dialog ||
        editingNote ||
        event.defaultPrevented ||
        event.repeat ||
        !(event.ctrlKey || event.metaKey) ||
        event.shiftKey ||
        event.key.toLowerCase() !== 'z' ||
        (event.target as HTMLElement)?.closest('input, select, textarea, [contenteditable], [role="dialog"]')
      ) {
        return
      }
      if (hasReview) {
        event.preventDefault()
        void undo()
      }
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  })

  function select(id: string) {
    setSelected(id)
    setError('')
    setMessage('')
    const url = new URL(location.href)
    url.searchParams.set('deck', id)
    history.replaceState(null, '', url)
  }

  // Build hierarchical Anki Deck Tree with exact 3-color counts
  const deckTree = useMemo<DeckTreeNode[]>(() => {
    if (!snapshot || !dailyEvents) return []
    const { decks, cards } = snapshot
    const childrenByParent = new Map<string | null, Deck[]>()
    for (const row of decks) {
      const parentKey = row.parentId && decks.some(d => d.id === row.parentId) ? row.parentId : null
      const list = childrenByParent.get(parentKey) ?? []
      list.push(row)
      childrenByParent.set(parentKey, list)
    }
    for (const list of childrenByParent.values()) {
      list.sort((a, b) => a.name.localeCompare(b.name))
    }

    const result: DeckTreeNode[] = []
    function walk(parentId: string | null, depth: number) {
      for (const item of childrenByParent.get(parentId) ?? []) {
        const kids = childrenByParent.get(item.id) ?? []
        const q = dueQueue(decks, cards, dailyEvents!, now, item.id)
        result.push({
          deck: item,
          depth,
          hasChildren: kids.length > 0,
          counts: queueCounts(q),
        })
        if (kids.length > 0 && !collapsedTree[item.id]) {
          walk(item.id, depth + 1)
        }
      }
    }
    walk(null, 0)
    return result
  }, [snapshot, dailyEvents, now, collapsedTree])

  if (!snapshot) return <p className="quiet" role="status">Loading decks…</p>
  const { decks, notes, cards } = snapshot
  const selectedNotes = notes.filter(note => note.deckId === deck?.id)
  const subtreeCards = cards.filter(card => deckIds.includes(card.deckId))
  const queue = deck && dailyEvents ? dueQueue(decks, cards, dailyEvents, now, deck.id) : []
  const liveCounts = queueCounts(queue)
  const current = queue[0]
  const note = notes.find(row => row.id === current?.noteId)
  const cardDeck = decks.find(row => row.id === current?.deckId)
  const sorted = [...decks].sort((a, b) =>
    deckPath(decks, a.id).map(row => row.name).join('/').localeCompare(deckPath(decks, b.id).map(row => row.name).join('/'))
  )
  const reviewedToday = dailyEvents ? activeReviews(dailyEvents).length : 0
  const totalSession = reviewedToday + queue.length
  const sessionPct = totalSession > 0 ? Math.min(100, (reviewedToday / totalSession) * 100) : 100

  return (
    <section className="recall-stack" aria-label="Spaced repetition">
      <div className="recall-deck-header">
        <div className="recall-deck-select">
          {deck ? (
            <Select aria-label="Active deck" value={deck.id} onChange={event => select(event.target.value)}>
              {sorted.map(row => (
                <option value={row.id} key={row.id}>
                  {data.courses.find(item => item.id === row.courseId)?.code ?? 'Unassigned'} ·{' '}
                  {deckPath(decks, row.id).map(item => item.name).join(' / ')}
                </option>
              ))}
            </Select>
          ) : (
            <span className="text-sm text-ink-muted">No decks</span>
          )}
        </div>

        <div className="recall-actions">
          {deck && (
            <>
              <Button type="button" variant="secondary" size="sm" onClick={() => setDialog('note')}>
                <Plus size={14} weight="regular" aria-hidden="true" /> Add card
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setDialog('transfer')}>
                <UploadSimple size={14} weight="regular" aria-hidden="true" /> Import / Export
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setOptionsDeck(deck)
                  setDialog('settings')
                }}
              >
                <Gear size={14} weight="regular" aria-hidden="true" /> Options
              </Button>
            </>
          )}
          <Button type="button" variant="primary" size="sm" onClick={() => setDialog('deck')} disabled={!data.courses.length}>
            <Plus size={14} weight="regular" aria-hidden="true" /> New deck
          </Button>
        </div>
      </div>

      {/* Authentic Anki Deck Tree with exact 3-color counts (New Blue · Learn Red · Due Green) + Gear */}
      {deckTree.length > 0 && (
        <section className="anki-deck-tree" aria-label="Deck tree">
          <div className="anki-deck-tree-head">
            <span>Deck</span>
            <div className="anki-tree-cols">
              <span className="anki-count-new">New</span>
              <span className="anki-count-learn">Learn</span>
              <span className="anki-count-due">Due</span>
              <span className="sr-only">Options</span>
            </div>
          </div>
          <ul className="anki-deck-tree-list">
            {deckTree.map(node => {
              const isSelected = node.deck.id === deck?.id
              const course = data.courses.find(c => c.id === node.deck.courseId)
              return (
                <li
                  key={node.deck.id}
                  className="anki-deck-row"
                  data-selected={isSelected ? 'true' : undefined}
                >
                  <div
                    className="anki-deck-name-wrap"
                    style={{ paddingLeft: `${node.depth * 1.15}rem` }}
                  >
                    {node.hasChildren ? (
                      <button
                        type="button"
                        className="anki-tree-toggle"
                        aria-label={collapsedTree[node.deck.id] ? `Expand ${node.deck.name}` : `Collapse ${node.deck.name}`}
                        onClick={() =>
                          setCollapsedTree(prev => ({ ...prev, [node.deck.id]: !prev[node.deck.id] }))
                        }
                      >
                        {collapsedTree[node.deck.id] ? (
                          <CaretRight size={13} weight="regular" aria-hidden="true" />
                        ) : (
                          <CaretDown size={13} weight="regular" aria-hidden="true" />
                        )}
                      </button>
                    ) : (
                      <span className="anki-tree-spacer" aria-hidden="true" />
                    )}
                    <button
                      type="button"
                      className="anki-deck-select-btn"
                      onClick={() => select(node.deck.id)}
                    >
                      <span className="truncate font-medium text-ink">{node.deck.name}</span>
                      {course && (
                        <small className="font-mono-num text-ink-faint shrink-0">{course.code}</small>
                      )}
                    </button>
                  </div>

                  <div className="anki-tree-cols">
                    <span className="anki-count anki-count-new" data-zero={node.counts.newCount === 0 ? 'true' : undefined}>
                      {node.counts.newCount}
                    </span>
                    <span className="anki-count anki-count-learn" data-zero={node.counts.learnCount === 0 ? 'true' : undefined}>
                      {node.counts.learnCount}
                    </span>
                    <span className="anki-count anki-count-due" data-zero={node.counts.dueCount === 0 ? 'true' : undefined}>
                      {node.counts.dueCount}
                    </span>
                    <IconButton
                      icon={Gear}
                      label={`Deck options for ${node.deck.name}`}
                      onClick={() => {
                        setOptionsDeck(node.deck)
                        setDialog('settings')
                      }}
                    />
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      {deck && (
        <div className="recall-progress-line" aria-hidden="true">
          <div style={{ width: `${sessionPct}%` }} />
        </div>
      )}

      {error && <Notice>{error}</Notice>}

      {!deck ? (
        <Empty
          icon={Stack}
          title="No decks yet"
          action={data.courses.length ? 'Create a deck' : undefined}
          onAction={() => setDialog('deck')}
        >
          {data.courses.length
            ? 'Create a deck to start reviewing cards.'
            : 'Add a course to create your first deck.'}
        </Empty>
      ) : (
        <>
          {current && note && cardDeck ? (
            <ReviewCard
              key={current.version + JSON.stringify(cardDeck.settings)}
              card={current}
              note={note}
              deck={cardDeck}
              rootId={deck.id}
              counts={liveCounts}
              canUndo={hasReview}
              onUndo={() => void undo()}
              onEdit={targetNote => setEditingNote(targetNote)}
              onError={setError}
              onComplete={text => {
                setMessage(text)
                setNow(Date.now())
              }}
            />
          ) : (
            <div className="recall-focus-wrap">
              <Empty
                icon={Archive}
                title={subtreeCards.length ? 'Queue complete' : 'No cards in this deck'}
              >
                {subtreeCards.length
                  ? `${reviewedToday} reviewed today. Cards return as they become due.`
                  : 'Add a card or import a deck file to begin reviewing.'}
              </Empty>
            </div>
          )}

          <div className="recall-toolbar">
            <span className="recall-muted" role="status">
              {message || `${queue.length} due · ${subtreeCards.length} total`}
            </span>
            <Button type="button" variant="ghost" size="sm" disabled={!hasReview} onClick={() => void undo()}>
              <ArrowUUpLeft size={14} weight="regular" aria-hidden="true" /> Undo review <kbd>Ctrl Z</kbd>
            </Button>
          </div>

          <div className="recall-secondary-grid">
            <Retention events={events ?? []} now={now} />
            {subtreeCards.length > 0 && (
              <CardManager cards={subtreeCards} notes={notes} now={now} onError={setError} />
            )}
          </div>
        </>
      )}

      {(dialog === 'deck' || (dialog === 'settings' && (optionsDeck ?? deck))) && (
        <DeckFields
          data={data}
          decks={decks}
          deck={dialog === 'settings' ? (optionsDeck ?? deck) : undefined}
          initialCourse={initialCourse ?? deck?.courseId ?? undefined}
          title={dialog === 'settings' ? 'Deck options' : 'New deck'}
          close={() => {
            setDialog(undefined)
            setOptionsDeck(undefined)
          }}
          save={async next => {
            await saveDeck(next)
            select(next.id)
          }}
        />
      )}
      {dialog === 'note' && deck && <NoteForm deck={deck} close={() => setDialog(undefined)} />}
      {editingNote && <EditNoteModal note={editingNote} close={() => setEditingNote(undefined)} />}
      {dialog === 'transfer' && deck && (
        <Transfer
          deck={deck}
          notes={selectedNotes}
          close={text => {
            setDialog(undefined)
            if (text) setMessage(text)
          }}
        />
      )}
    </section>
  )
}
