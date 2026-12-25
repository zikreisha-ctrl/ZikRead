import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Archive, Download, Layers3, Plus, Settings2, Undo2, Upload } from 'lucide-react'
import { Rating, State, type Grade } from 'ts-fsrs'
import { Empty, Field, Modal, Notice, SaveForm, Select, formText, requiredText } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { db, newId, type Workspace } from '@/db/dexie'
import { removeBinary, saveBinary } from '@/storage/opfs'
import { renderCloze } from './cards'
import { imageTypes, MaskEditor, RecallImage } from './image'
import type { CardKind, Deck, Mask, RecallCard, RecallEvent, RecallNote } from './model'
import {
  activeReviews,
  dayStart,
  deckPath,
  defaultSettings,
  dueQueue,
  intervalText,
  nextDay,
  parseSteps,
  ratings,
  schedulerFor,
  stateNames,
} from './scheduler'
import { addNotes, historyFor, manageCard, reviewCard, saveDeck, undoReview } from './store'
import './recall.css'

const kinds: Record<CardKind, string> = {
  basic: 'Basic',
  reversed: 'Basic + Reversed',
  cloze: 'Cloze Deletion',
  occlusion: 'Image Occlusion',
}
const dueDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 0 })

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
    <Modal title={title} description="Set daily queue limits and lapse steps." close={close}>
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
        </div>
        <Field label="Leech threshold (0 disables)">
          <Input type="number" name="leech" min={0} max={9999} required defaultValue={settings.leechThreshold} />
        </Field>
        <label className="recall-check">
          <input type="checkbox" name="siblings" defaultChecked={settings.burySiblings} /> Bury sibling cards until tomorrow
        </label>
      </SaveForm>
    </Modal>
  )
}

function NoteForm({ deck, close }: { deck: Deck; close: () => void }) {
  const [kind, setKind] = useState<CardKind>('basic')
  const [file, setFile] = useState<File>()
  const [masks, setMasks] = useState<Mask[]>([])
  return (
    <Modal title="Add card" description="A note can generate sibling cards." close={close} wide>
      <SaveForm
        close={close}
        action="Add card"
        onSave={async form => {
          const title = requiredText(form, 'title', 'a card title')
          const front = formText(form, 'front')
          const back = formText(form, 'back')
          let key: string | undefined
          try {
            const note = {
              kind,
              title,
              front,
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
        <Field label={kind === 'cloze' ? 'Cloze text' : 'Prompt'}>
          <textarea
            rows={3}
            name="front"
            maxLength={15_000}
            required={kind !== 'occlusion'}
            placeholder={kind === 'cloze' ? '{{c1::answer::hint}}' : undefined}
          />
        </Field>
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
  queueIndex,
  queueTotal,
  onComplete,
  onError,
}: {
  card: RecallCard
  note: RecallNote
  deck: Deck
  rootId: string
  queueIndex: number
  queueTotal: number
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
      <div className="recall-review-top">
        <span>
          {kinds[note.kind]} · {stateNames[card.schedule.state]}
        </span>
        <span className="font-mono-num">
          {queueIndex} / {queueTotal}
        </span>
      </div>

      <h2 className="recall-review-title">{note.title}</h2>
      {question && <div className="recall-prompt">{question}</div>}
      {note.image && (
        <RecallImage
          image={note.image}
          mask={note.kind === 'occlusion' && !answer ? note.masks?.[card.variant] : undefined}
        />
      )}

      {!answer ? (
        <div className="pt-4">
          <Button ref={show} type="button" variant="secondary" size="md" onClick={() => void reveal()} disabled={busy}>
            Show answer <kbd className="ml-1">Space</kbd>
          </Button>
        </div>
      ) : (
        <>
          {(reversed ? note.front : note.back) && (
            <div className="recall-answer">{reversed ? note.front : note.back}</div>
          )}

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
                  <span>
                    <kbd className="mr-1">{grade}</kbd>
                    {label}
                  </span>
                  <small>{intervalText(candidate.dueAt - answer.revealedAt)}</small>
                </button>
              )
            })}
          </div>
        </>
      )}

      <div className="recall-actions pt-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() =>
            void perform(async () => {
              await manageCard(card, 'bury')
              onComplete('Card buried until tomorrow.')
            })
          }
        >
          Bury card
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() =>
            void perform(async () => {
              await manageCard(card, 'suspend')
              onComplete('Card suspended.')
            })
          }
        >
          Suspend card
        </Button>
      </div>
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
                {note.kind !== 'reversed' && (
                  <Button type="button" variant="ghost" size="sm" onClick={() => setEdit(note)}>
                    Edit answer
                  </Button>
                )}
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
      {edit && (
        <Modal
          title="Edit card answer"
          description="Update the answer shown after you reveal this card."
          close={() => setEdit(undefined)}
        >
          <SaveForm
            close={() => setEdit(undefined)}
            onSave={form => db.srs_notes.update(edit.id, { back: formText(form, 'back') })}
          >
            <Field label="Answer">
              <textarea name="back" rows={5} maxLength={15_000} defaultValue={edit.back} />
            </Field>
          </SaveForm>
        </Modal>
      )}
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
              <Download size={14} strokeWidth={1.5} aria-hidden="true" />
              {format.toUpperCase()}
            </Button>
          ))}
        </div>
        {media && <p className="recall-muted">Download ZIP to include this deck’s images.</p>}
      </div>
    </Modal>
  )
}

export function DeckLibrary({ data, initialCourse }: { data: Workspace; initialCourse?: string }) {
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
  const [selected, setSelected] = useState(() => new URLSearchParams(location.search).get('deck') ?? '')
  const [dialog, setDialog] = useState<'deck' | 'settings' | 'note' | 'transfer'>()
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [now, setNow] = useState(Date.now)
  const undoPending = useRef(false)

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

  if (!snapshot) return <p className="quiet" role="status">Loading decks…</p>
  const { decks, notes, cards } = snapshot
  const selectedNotes = notes.filter(note => note.deckId === deck?.id)
  const subtreeCards = cards.filter(card => deckIds.includes(card.deckId))
  const queue = deck && dailyEvents ? dueQueue(decks, cards, dailyEvents, now, deck.id) : []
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
                <Plus size={14} strokeWidth={1.5} aria-hidden="true" /> Add card
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setDialog('transfer')}>
                <Upload size={14} strokeWidth={1.5} aria-hidden="true" /> Import / Export
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setDialog('settings')}>
                <Settings2 size={14} strokeWidth={1.5} aria-hidden="true" /> Settings
              </Button>
            </>
          )}
          <Button type="button" variant="primary" size="sm" onClick={() => setDialog('deck')} disabled={!data.courses.length}>
            <Plus size={14} strokeWidth={1.5} aria-hidden="true" /> New deck
          </Button>
        </div>
      </div>

      {deck && (
        <div className="recall-progress-line" aria-hidden="true">
          <div style={{ width: `${sessionPct}%` }} />
        </div>
      )}

      {error && <Notice>{error}</Notice>}

      {!deck ? (
        <Empty
          icon={Layers3}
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
              queueIndex={reviewedToday + 1}
              queueTotal={totalSession}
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
              <Undo2 size={14} strokeWidth={1.5} aria-hidden="true" /> Undo <kbd>Ctrl Z</kbd>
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

      {(dialog === 'deck' || (dialog === 'settings' && deck)) && (
        <DeckFields
          data={data}
          decks={decks}
          deck={dialog === 'settings' ? deck : undefined}
          initialCourse={initialCourse ?? deck?.courseId ?? undefined}
          title={dialog === 'settings' ? 'Deck settings' : 'New deck'}
          close={() => setDialog(undefined)}
          save={async next => {
            await saveDeck(next)
            select(next.id)
          }}
        />
      )}
      {dialog === 'note' && deck && <NoteForm deck={deck} close={() => setDialog(undefined)} />}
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
