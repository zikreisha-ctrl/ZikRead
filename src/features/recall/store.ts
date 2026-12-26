import { Rating, State, type Grade } from 'ts-fsrs'
import type { Transaction } from 'dexie'
import { db, newId, type ZikReadDatabase } from '@/db/dexie'
import type { StudyItem } from '@/features/documents/model'
import { cardVariants } from './cards'
import type { CardChange, Deck, NoteContent, Passage, RecallCard, RecallEvent, RecallNote } from './model'
import { activeReviews, checkedSettings, dayStart, defaultSettings, dueQueue, nextDay, schedulerFor } from './scheduler'

const captureDeckId = 'document-captures'

function makeCards(note: RecallNote, scheduler: Awaited<ReturnType<typeof schedulerFor>>, dueAt: number) {
  return cardVariants(note).map(variant => {
    const id = `${note.id}/${variant}`
    return {
      id, noteId: note.id, deckId: note.deckId, variant, version: newId(),
      schedule: scheduler.newCard({ cardId: id, now: new Date(dueAt) }),
      leech: false, suspended: false, buriedUntil: 0,
    }
  })
}

function getCaptureDeck() {
  return { id: captureDeckId, name: 'Document captures', courseId: null, parentId: null, settings: defaultSettings }
}

function captureNote(item: StudyItem): RecallNote {
  return {
    id: item.id, deckId: captureDeckId, kind: 'basic', title: item.title, front: item.source.text,
    back: item.answer, image: item.source.imageKey ? { key: item.source.imageKey, alt: 'Selected study region' } : undefined,
  }
}

function capturePassage(item: StudyItem): Passage {
  return {
    id: item.id, courseId: null, topic: 'Document captures', title: item.title, text: item.source.text,
    image: item.source.imageKey ? { key: item.source.imageKey, alt: 'Selected study region' } : undefined,
    mode: 'verbatim', concepts: '', position: item.dueAt, createdAt: item.dueAt,
  }
}

export async function migrateCaptures(tx: Transaction, scheduler: Awaited<ReturnType<typeof schedulerFor>>) {
  const items = await tx.table<StudyItem>('study_items').toArray()
  const notes = items.filter(item => item.destination === 'srs').map(captureNote)
  if (notes.length) {
    await tx.table('srs_decks').add(getCaptureDeck())
    await tx.table('srs_notes').bulkAdd(notes)
    const due = new Map(items.map(item => [item.id, item.dueAt]))
    await tx.table('srs_cards').bulkAdd(notes.flatMap(note => makeCards(note, scheduler, due.get(note.id)!)))
  }
  await tx.table('memorize_passages').bulkAdd(items.filter(item => item.destination === 'memorize').map(capturePassage))
}

export async function saveDocumentCapture(item: StudyItem) {
  if (item.destination === 'memorize') return db.memorize_passages.add(capturePassage(item))
  const scheduler = await schedulerFor(defaultSettings)
  const note = captureNote(item)
  return db.transaction('rw', [db.srs_decks, db.srs_notes, db.srs_cards], async () => {
    if (!await db.srs_decks.get(captureDeckId)) await db.srs_decks.add(getCaptureDeck())
    await db.srs_notes.add(note)
    await db.srs_cards.bulkAdd(makeCards(note, scheduler, item.dueAt))
  })
}

export async function saveDeck(deck: Deck, database = db) {
  deck = { ...deck, settings: checkedSettings(deck.settings) }
  await schedulerFor(deck.settings)
  return database.transaction('rw', [database.courses, database.srs_decks], async () => {
    if (deck.courseId && !await database.courses.get(deck.courseId)) throw new Error('This course was removed.')
    const current = await database.srs_decks.get(deck.id)
    if (current && (current.courseId !== deck.courseId || current.parentId !== deck.parentId)) {
      throw new Error('A deck’s course and parent are set when it is created.')
    }
    if (deck.parentId) {
      const parent = await database.srs_decks.get(deck.parentId)
      if (!parent || parent.courseId !== deck.courseId || parent.id === deck.id) throw new Error('Choose a parent deck in this course.')
    }
    await database.srs_decks.put(deck)
  })
}

export async function addNotes(deck: Deck, notes: NoteContent[], database = db) {
  const scheduler = await schedulerFor(deck.settings)
  const at = Date.now()
  const rows = notes.map(note => ({ ...note, id: newId(), deckId: deck.id }))
  const cards = rows.flatMap(note => makeCards(note, scheduler, at))
  await database.transaction('rw', [database.srs_decks, database.srs_notes, database.srs_cards], async () => {
    if (!await database.srs_decks.get(deck.id)) throw new Error('This deck was removed.')
    await database.srs_notes.bulkAdd(rows)
    await database.srs_cards.bulkAdd(cards)
  })
}

function patch(card: RecallCard, updates: Partial<RecallCard>): CardChange {
  const after = { ...card, ...updates, version: newId() }
  return { before: card, afterVersion: after.version, after }
}

function sameSettings(a: Deck, b: Deck) {
  return JSON.stringify(a.settings) === JSON.stringify(b.settings)
}

async function appendReview(database: ZikReadDatabase, deck: Deck, card: RecallCard, grade: Grade,
  at: number, reviewAt: number, scheduler: Awaited<ReturnType<typeof schedulerFor>>,
  source: 'cards' | 'speech', options?: { id: string; accuracy: number }) {
  const result = scheduler.review({ card: card.schedule, grade, now: new Date(reviewAt) })
  const threshold = deck.settings.leechThreshold
  const leech = threshold > 0 && grade === Rating.Again && card.schedule.state === State.Review &&
    result.card.lapses >= threshold && card.schedule.lapses < threshold
  const changes = [patch(card, { schedule: result.card, leech: card.leech || leech, suspended: card.suspended || leech })]
  if (deck.settings.burySiblings) {
    const until = nextDay(at)
    const siblings = await database.srs_cards.where('noteId').equals(card.noteId).toArray()
    for (const sibling of siblings) {
      if (sibling.id !== card.id && !sibling.suspended && sibling.buriedUntil < until) {
        changes.push(patch(sibling, { buriedUntil: until }))
      }
    }
  }
  await database.srs_cards.bulkPut(changes.map(change => change.after))
  await database.srs_review_logs.add({
    id: options?.id ?? newId(), cardId: card.id, deckId: card.deckId, at, changes,
    kind: 'review', grade, source, accuracy: options?.accuracy, schedulerVersion: 'FSRS-7', revlog: result.revlog,
  })
  return { dueAt: +result.card.dueAt, leech }
}

export async function reviewCard(shown: RecallCard, shownDeck: Deck, rootId: string, grade: Grade, revealedAt: number, database = db) {
  const scheduler = await schedulerFor(shownDeck.settings)
  return database.transaction('rw', [database.srs_cards, database.srs_decks, database.srs_review_logs], async () => {
    const at = Date.now()
    const [decks, card, cards, events] = await Promise.all([
      database.srs_decks.toArray(), database.srs_cards.get(shown.id), database.srs_cards.toArray(),
      database.srs_review_logs.where('at').between(dayStart(at), nextDay(at), true, false).toArray(),
    ])
    const deck = decks.find(row => row.id === shown.deckId)
    if (!deck || !sameSettings(deck, shownDeck) || card?.version !== shown.version ||
      !dueQueue(decks, cards, events, at, rootId).some(row => row.id === shown.id)) {
      throw new Error('The review queue changed. Open the card again to refresh the intervals.')
    }
    return appendReview(database, deck, card, grade, at, revealedAt, scheduler, 'cards')
  })
}

export async function manageCard(card: RecallCard, action: 'bury' | 'unbury' | 'suspend' | 'resume', database = db) {
  return database.transaction('rw', [database.srs_cards, database.srs_review_logs], async () => {
    const current = await database.srs_cards.get(card.id)
    if (!current || current.version !== card.version) throw new Error('This card changed. Try again.')
    const at = Date.now()
    const change = patch(current, action === 'bury' || action === 'unbury'
      ? { buriedUntil: action === 'bury' ? nextDay(at) : 0 }
      : { suspended: action === 'suspend' })
    await database.srs_cards.put(change.after)
    await database.srs_review_logs.add({ id: newId(), cardId: card.id, deckId: card.deckId, at, kind: 'manage', changes: [change] })
  })
}

export async function flagCard(card: RecallCard, flag: number, database = db) {
  return database.transaction('rw', [database.srs_cards, database.srs_review_logs], async () => {
    const current = await database.srs_cards.get(card.id)
    if (!current || current.version !== card.version) throw new Error('This card changed. Try again.')
    const at = Date.now()
    const change = patch(current, { flag: flag > 0 ? flag : undefined })
    await database.srs_cards.put(change.after)
    await database.srs_review_logs.add({ id: newId(), cardId: card.id, deckId: card.deckId, at, kind: 'manage', changes: [change] })
  })
}

export async function undoReview(deckIds: string[], database = db) {
  return database.transaction('rw', [database.srs_cards, database.srs_review_logs], async () => {
    const events = await database.srs_review_logs.where('deckId').anyOf(deckIds).sortBy('at')
    const event = activeReviews(events).at(-1)
    if (!event) throw new Error('There are no reviews to undo in this deck.')
    const current = await database.srs_cards.bulkGet(event.changes.map(change => change.before.id))
    if (event.changes.some((change, index) => current[index]?.version !== change.afterVersion)) {
      throw new Error('A card changed since this review. The review can no longer be undone.')
    }
    await database.srs_cards.bulkPut(event.changes.map(change => change.before))
    await database.srs_review_logs.add({
      id: newId(), cardId: event.cardId, deckId: event.deckId, kind: 'undo', undoOf: event.id, at: Date.now(), changes: [],
    })
  })
}

export async function logSpeech(passage: Passage, deck: Deck, grade: Grade, accuracy: number, attemptId: string) {
  const scheduler = await schedulerFor(deck.settings)
  return db.transaction('rw', [db.srs_decks, db.srs_notes, db.srs_cards, db.srs_review_logs, db.memorize_passages], async () => {
    const eventId = `speech/${attemptId}`
    if (await db.srs_review_logs.get(eventId)) return
    const [currentDeck, currentPassage] = await Promise.all([db.srs_decks.get(deck.id), db.memorize_passages.get(passage.id)])
    if (!currentDeck || !sameSettings(currentDeck, deck) || !currentPassage || currentPassage.lastAttemptId !== attemptId) {
      throw new Error('The deck or passage changed. Try again.')
    }
    if (currentPassage.courseId && deck.courseId !== currentPassage.courseId) throw new Error('Choose a deck in the passage’s course.')
    const rootId = `speech/${passage.id}/${deck.id}`
    const at = Date.now()
    const note: RecallNote = {
      id: rootId, deckId: deck.id, passageId: passage.id, kind: 'basic',
      title: currentPassage.title, front: `Recite: ${currentPassage.title}`, back: currentPassage.text, image: currentPassage.image,
    }
    const [fresh] = makeCards(note, scheduler, at)
    const current = await db.srs_cards.get(fresh.id)
    if (current?.suspended) throw new Error('Resume the linked card before logging a new review.')
    await db.srs_notes.put(note)
    await appendReview(db, deck, current ?? fresh, grade, at, at, scheduler, 'speech', { id: eventId, accuracy })
  })
}

export function historyFor(decks: Deck[], root: string, now: number, database = db) {
  const ids = new Set([root])
  let size = -1
  while (ids.size !== size) {
    size = ids.size
    for (const deck of decks) if (deck.parentId && ids.has(deck.parentId)) ids.add(deck.id)
  }
  const since = new Date(dayStart(now))
  since.setDate(since.getDate() - 83)
  return database.srs_review_logs.where('at').aboveOrEqual(+since).filter(event => ids.has(event.deckId)).toArray()
}
