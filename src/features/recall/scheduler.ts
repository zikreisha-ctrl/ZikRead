import { DefaultScheduler, Rating, State } from 'ts-fsrs'
import type { Deck, DeckSettings, RecallCard, RecallEvent, ReviewEvent, Steps } from './model'

export const defaultSettings: DeckSettings = {
  newLimit: 20, reviewLimit: 200, learningSteps: ['1m', '10m'], relearningSteps: ['10m'],
  burySiblings: true, leechThreshold: 8,
}
export const stateNames = ['New', 'Learning', 'Review', 'Relearning'] as const
export const ratings = [
  { grade: Rating.Again, label: 'Again' }, { grade: Rating.Hard, label: 'Hard' },
  { grade: Rating.Good, label: 'Good' }, { grade: Rating.Easy, label: 'Easy' },
] as const

export function schedulerFor(settings: DeckSettings) {
  return DefaultScheduler({
    version: 'FSRS-7',
    learningSteps: settings.learningSteps, relearningSteps: settings.relearningSteps,
    allowModelOverride: false, enableFuzz: false,
  })
}

export function parseSteps(value: string): Steps {
  const steps = value.trim() ? value.trim().split(/[\s,]+/) : []
  if (steps.length > 20 || steps.some(step => !/^(?:[1-9]\d{0,2})(?:m|h|d)$/.test(step))) {
    throw new Error('Enter up to 20 steps with m, h, or d units, such as 1m 10m.')
  }
  return steps as Steps
}

export function checkedSettings(settings: DeckSettings) {
  for (const value of [settings.newLimit, settings.reviewLimit, settings.leechThreshold]) {
    if (!Number.isInteger(value) || value < 0 || value > 9999) throw new Error('Enter whole-number limits from 0 to 9999.')
  }
  if (typeof settings.burySiblings !== 'boolean') throw new Error('Invalid sibling burying setting.')
  return {
    ...settings,
    learningSteps: parseSteps(settings.learningSteps.join(' ')),
    relearningSteps: parseSteps(settings.relearningSteps.join(' ')),
  }
}

export function dayStart(at: number) {
  const time = new Date(at)
  time.setHours(0, 0, 0, 0)
  return +time
}

export function nextDay(at: number) {
  const time = new Date(dayStart(at))
  time.setDate(time.getDate() + 1)
  return +time
}

export function activeReviews(events: RecallEvent[]): ReviewEvent[] {
  const undone = new Set(events.flatMap(event => event.kind === 'undo' ? [event.undoOf] : []))
  return events.filter((event): event is ReviewEvent => event.kind === 'review' && !undone.has(event.id))
}

export function deckPath(decks: Deck[], id: string) {
  const path: Deck[] = []
  const seen = new Set<string>()
  let deck = decks.find(item => item.id === id)
  while (deck && !seen.has(deck.id)) {
    seen.add(deck.id)
    path.unshift(deck)
    deck = decks.find(item => item.id === deck?.parentId)
  }
  return path
}

export function dueQueue(decks: Deck[], cards: RecallCard[], events: RecallEvent[], at: number, rootId: string) {
  const paths = new Map(decks.map(deck => [deck.id, deckPath(decks, deck.id)]))
  const consumed = new Map<string, number>()
  const increment = (id: string, state: State) => {
    const key = `${id}/${state}`
    consumed.set(key, (consumed.get(key) ?? 0) + 1)
  }
  for (const review of activeReviews(events)) {
    if (review.at < dayStart(at) || review.at >= nextDay(at)) continue
    const state = review.changes[0]?.before.schedule.state
    if (state !== State.New && state !== State.Review) continue
    for (const deck of paths.get(review.deckId) ?? []) increment(deck.id, state)
  }
  const rank = [2, 0, 1, 0]
  return cards.filter(card => !card.suspended && card.buriedUntil <= at && +card.schedule.dueAt <= at)
    .sort((a, b) => rank[a.schedule.state] - rank[b.schedule.state] || +a.schedule.dueAt - +b.schedule.dueAt || a.id.localeCompare(b.id))
    .filter(card => {
      const path = paths.get(card.deckId)
      if (!path?.some(deck => deck.id === rootId)) return false
      const { state } = card.schedule
      if (state !== State.New && state !== State.Review) return true
      if (path.some(deck => (consumed.get(`${deck.id}/${state}`) ?? 0) >=
        (state === State.New ? deck.settings.newLimit : deck.settings.reviewLimit))) return false
      for (const deck of path) increment(deck.id, state)
      return true
    })
}

export function intervalText(milliseconds: number) {
  const parts: string[] = []
  let remainder = milliseconds
  for (const [unit, size] of [['d', 86_400_000], ['h', 3_600_000], ['m', 60_000]] as const) {
    const count = Math.floor(remainder / size)
    if (count) parts.push(`${count}${unit}`)
    remainder %= size
  }
  if (remainder || !parts.length) parts.push(`${remainder / 1000}s`)
  return parts.join(' ')
}
