import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Rating, State } from 'ts-fsrs'
import { ZikReadDatabase } from '@/db/dexie'
import { cardVariants, parseCloze, renderCloze } from './cards'
import { gradeConcepts, gradeVerbatim, ratingForAccuracy, withinOneEdit } from './grading'
import type { Deck, NoteContent } from './model'
import { activeReviews, defaultSettings, dueQueue, nextDay, queueCounts, schedulerFor } from './scheduler'
import { addNotes, manageCard, reviewCard, saveDeck, undoReview } from './store'
import { parseDeck, serializeDeck } from './transfer'

const date = new Date(2026, 11, 3, 10)
const basic: NoteContent = { kind: 'basic', title: 'Definition', front: 'What is inertia?', back: 'Resistance to changes in motion.' }

describe('FSRS-7', () => {
  let database: ZikReadDatabase | undefined
  afterEach(async () => { vi.restoreAllMocks(); await database?.delete(); database = undefined })

  it('moves through New, Learning, Review, and Relearning with configured steps', async () => {
    const scheduler = await schedulerFor({ ...defaultSettings, learningSteps: ['2m', '7m'], relearningSteps: ['4m'] })
    const original = scheduler.newCard({ cardId: 'card', now: date })
    const candidates = [...scheduler.preview({ card: original, now: date })]
    expect(candidates.map(candidate => candidate.grade)).toEqual([1, 2, 3, 4])
    const again = scheduler.review({ card: original, grade: Rating.Again, now: date }).card
    expect(original.state).toBe(State.New)
    expect(again).toEqual(candidates[0].card)
    expect(again.state).toBe(State.Learning)
    expect(+again.dueAt - +date).toBe(120_000)

    const second = scheduler.review({ card: again, grade: Rating.Good, now: again.dueAt }).card
    expect(second.state).toBe(State.Learning)
    expect(+second.dueAt - +again.dueAt).toBe(420_000)
    const graduated = scheduler.review({ card: second, grade: Rating.Good, now: second.dueAt }).card
    expect(graduated.state).toBe(State.Review)
    const relearning = scheduler.review({ card: graduated, grade: Rating.Again, now: graduated.dueAt }).card
    expect(relearning.state).toBe(State.Relearning)
    expect(+relearning.dueAt - +graduated.dueAt).toBe(240_000)
    const returned = scheduler.review({ card: relearning, grade: Rating.Good, now: relearning.dueAt }).card
    expect(returned.state).toBe(State.Review)
  })

  it('uses ancestor limits, buries siblings, and preserves immutable reviews through undo', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(+date)
    database = new ZikReadDatabase(crypto.randomUUID())
    const root: Deck = { id: 'root', name: 'Parent', courseId: null, parentId: null, settings: { ...defaultSettings, newLimit: 1 } }
    const child: Deck = { id: 'child', name: 'Child', courseId: null, parentId: root.id, settings: defaultSettings }
    await saveDeck(root, database)
    await saveDeck(child, database)
    await addNotes(child, [{ ...basic, kind: 'reversed' }], database)
    const original = await database.srs_cards.toArray()
    const queue = dueQueue([root, child], original, [], +date, root.id)
    expect(queue).toHaveLength(1)
    await reviewCard(queue[0], child, root.id, Rating.Easy, +date, database)
    const sibling = (await database.srs_cards.toArray()).find(card => card.id !== queue[0].id)
    expect(sibling?.buriedUntil).toBe(nextDay(+date))
    const [log] = await database.srs_review_logs.toArray()
    expect(log).toMatchObject({ kind: 'review', grade: Rating.Easy, schedulerVersion: 'FSRS-7' })
    await expect(database.srs_review_logs.update(log.id, { at: 0 })).rejects.toThrow('append-only')
    await expect(database.srs_review_logs.delete(log.id)).rejects.toThrow('append-only')
    await undoReview([root.id, child.id], database)
    expect(await database.srs_cards.toArray()).toEqual(original)
    const events = await database.srs_review_logs.toArray()
    expect(events).toHaveLength(2)
    expect(events.find(row => row.id === log.id)).toEqual(log)
    expect(activeReviews(events)).toEqual([])
  })

  it('suspends a leech on a Review lapse and prevents concurrent submissions from counting twice', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(+date)
    database = new ZikReadDatabase(crypto.randomUUID())
    const deck: Deck = { id: 'root', name: 'Recall', courseId: null, parentId: null,
      settings: { ...defaultSettings, leechThreshold: 1 } }
    await saveDeck(deck, database)
    await addNotes(deck, [basic], database)
    const [card] = await database.srs_cards.toArray()
    const first = await Promise.allSettled([
      reviewCard(card, deck, deck.id, Rating.Easy, +date, database),
      reviewCard(card, deck, deck.id, Rating.Easy, +date, database),
    ])
    expect(first.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    const review = (await database.srs_cards.get(card.id))!
    expect(review.schedule.state).toBe(State.Review)
    clock.mockReturnValue(+review.schedule.dueAt)
    await expect(reviewCard(review, deck, deck.id, Rating.Again, +review.schedule.dueAt, database)).resolves.toMatchObject({ leech: true })
    const suspended = (await database.srs_cards.get(card.id))!
    expect(suspended).toMatchObject({ leech: true, suspended: true, schedule: { state: State.Relearning } })
    await manageCard(suspended, 'resume', database)
    expect(await database.srs_cards.get(card.id)).toMatchObject({ suspended: false, leech: true })
  })

  it('migrates Phase 2 captures with their existing due date and images', async () => {
    const name = crypto.randomUUID()
    const prior = new Dexie(name)
    prior.version(1).stores({ grade_scales: 'id' })
    prior.version(2).stores({ study_items: 'id, destination, dueAt' })
    const source = { docId: 'exercise', page: 0, polygon: [], annotationIds: [], text: 'Proof', imageKey: 'local-image' }
    await prior.table('study_items').bulkAdd([
      { id: 'card', title: 'Capture', destination: 'srs', answer: 'Answer', source, dueAt: +date, intervalDays: 8 },
      { id: 'passage', title: 'Capture', destination: 'memorize', answer: '', source, dueAt: +date, intervalDays: 0 },
    ])
    prior.close()
    database = new ZikReadDatabase(name)
    expect(await database.srs_notes.get('card')).toMatchObject({ front: 'Proof', back: 'Answer', image: { key: 'local-image' } })
    expect(await database.srs_cards.get('card/0')).toMatchObject({ schedule: { dueAt: date, state: State.New } })
    expect(await database.memorize_passages.get('passage')).toMatchObject({ text: 'Proof', image: { key: 'local-image' } })
    expect(await database.srs_review_logs.count()).toBe(0)
  })

  it('keeps Learning/Relearning cards in the live session within the 20-minute learn-ahead window', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(+date)
    database = new ZikReadDatabase(crypto.randomUUID())
    const deck: Deck = {
      id: 'learn-ahead',
      name: 'Anatomy',
      courseId: null,
      parentId: null,
      settings: { ...defaultSettings, learningSteps: ['1m', '10m'], learnAheadMinutes: 20 },
    }
    await saveDeck(deck, database)
    await addNotes(deck, [
      { ...basic, title: 'Card A', front: 'Q1', back: 'A1' },
      { ...basic, title: 'Card B', front: 'Q2', back: 'A2' },
    ], database)

    const initialCards = await database.srs_cards.toArray()
    const q1 = dueQueue([deck], initialCards, [], +date, deck.id)
    expect(q1).toHaveLength(2)
    expect(queueCounts(q1)).toEqual({ newCount: 2, learnCount: 0, dueCount: 0 })

    // Press Again (1m) on Card A -> Card A enters Learning due at +1m, Card B should come next while Card A stays in queue!
    const firstCard = q1[0]
    await reviewCard(firstCard, deck, deck.id, Rating.Again, +date, database)
    const afterFirst = await database.srs_cards.toArray()
    const logs1 = await database.srs_review_logs.toArray()
    const q2 = dueQueue([deck], afterFirst, logs1, +date, deck.id)
    expect(q2).toHaveLength(2)
    expect(q2[0].id).not.toBe(firstCard.id)
    expect(q2[1].id).toBe(firstCard.id)
    expect(queueCounts(q2)).toEqual({ newCount: 1, learnCount: 1, dueCount: 0 })

    // Press Easy on Card B -> only Card A (Learning +1m) remains, and learn-ahead keeps it active instead of empty!
    await reviewCard(q2[0], deck, deck.id, Rating.Easy, +date, database)
    const afterSecond = await database.srs_cards.toArray()
    const logs2 = await database.srs_review_logs.toArray()
    const q3 = dueQueue([deck], afterSecond, logs2, +date, deck.id)
    expect(q3).toHaveLength(1)
    expect(q3[0].id).toBe(firstCard.id)
    expect(q3[0].schedule.state).toBe(State.Learning)
  })
})

describe('card types and exchange', () => {
  it('groups repeated cloze numbers and presents hints without revealing their answers', () => {
    const text = '{{c2::bases::opposite of acids}} and {{c1::acids}} donate or accept {{c1::protons::charged particles}}'
    const clozes = parseCloze(text)
    expect(clozes.map(({ number, answer, hint }) => [number, answer, hint])).toEqual([
      [2, 'bases', 'opposite of acids'], [1, 'acids', undefined], [1, 'protons', 'charged particles'],
    ])
    expect(cardVariants({ ...basic, kind: 'cloze', front: text })).toEqual([1, 2])
    expect(renderCloze(text, 1, false)).toBe('bases and […] donate or accept [charged particles]')
    expect(renderCloze(text, 1, true)).toBe('bases and acids donate or accept protons')
    expect(() => cardVariants({ ...basic, kind: 'cloze', front: '{{c1::broken}' })).toThrow('valid cloze')
  })

  it('round-trips quoted multiline fields through CSV and JSON and rejects invalid image masks', () => {
    const card = { ...basic, front: '"quoted", wording\nsecond line', kind: 'basic' as const }
    for (const format of ['csv', 'json'] as const) {
      const [parsed] = parseDeck(serializeDeck([card], format, 'Example'), format)
      expect(parsed).toMatchObject(card)
    }
    expect(() => parseDeck(JSON.stringify([{
      ...card, kind: 'occlusion', media: 'media/diagram.png', masks: [{ x: .9, y: 0, width: .2, height: 1 }],
    }]), 'json')).toThrow('within its bounds')
  })
})

describe('speech scoring', () => {
  it('removes fillers and normalizes punctuation, case, and number words', () => {
    expect(gradeVerbatim('Energy equals 125 joules.', 'Um energy, like, EQUALS one hundred and twenty-five joules, uh.').accuracy).toBe(100)
    expect(gradeVerbatim('The value is 3.14.', 'The value is three point one four.').accuracy).toBe(100)
    expect(gradeVerbatim('The term is 10.', 'The term is 11.').accuracy).toBe(75)
  })

  it('accepts insertions, deletions, and substitutions of one letter on scientific terms', () => {
    expect(withinOneEdit('mitochondria', 'mitocondria')).toBe(true)
    expect(withinOneEdit('mitochondria', 'mitochonddria')).toBe(true)
    expect(withinOneEdit('mitochondria', 'mitochondrea')).toBe(true)
    expect(withinOneEdit('mitochondria', 'mitocondrea')).toBe(false)
    expect(withinOneEdit('mass', 'moss')).toBe(false)
    const grade = gradeVerbatim('Mitochondria produce cellular energy.', 'mitocondria produce energy')
    expect(grade.accuracy).toBe(75)
    expect(grade.parts[0].kind).toBe('tolerated')
    expect(grade.missed).toEqual(['cellular'])
  })

  it('credits concept paraphrases and identifies missed rubric entries', () => {
    const result = gradeConcepts('Photosynthesis produces glucose using light. Plants also release oxygen.',
      'Plants make sugar with sunlight.', 'produces glucose using light | makes sugar with sunlight\nreleases oxygen')
    expect(result.accuracy).toBe(50)
    expect(result.missed).toEqual(['releases oxygen'])
  })

  it.each([[0, 1], [59.99, 1], [60, 2], [79.99, 2], [80, 3], [94.99, 3], [95, 4], [100, 4]])(
    'maps %s accuracy to rating %s', (accuracy, grade) => expect(ratingForAccuracy(accuracy)).toBe(grade),
  )
})
