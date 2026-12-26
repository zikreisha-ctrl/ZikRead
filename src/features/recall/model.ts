import type { DefaultSchedulerCard, DefaultSchedulerOptions, DefaultSchedulerRevlog, Grade } from 'ts-fsrs'

export type CardKind = 'basic' | 'reversed' | 'cloze' | 'occlusion'
export type Steps = NonNullable<DefaultSchedulerOptions['learningSteps']>

export interface DeckSettings {
  newLimit: number
  reviewLimit: number
  learningSteps: Steps
  relearningSteps: Steps
  learnAheadMinutes?: number
  burySiblings: boolean
  leechThreshold: number
}

export interface Deck {
  id: string
  courseId: string | null
  parentId: string | null
  name: string
  settings: DeckSettings
}

export interface Mask { x: number; y: number; width: number; height: number }
export interface StudyImage {
  key: string
  width?: number
  height?: number
  alt?: string
}

export interface NoteContent {
  kind: CardKind
  title: string
  front: string
  back: string
  image?: StudyImage
  masks?: Mask[]
}

export interface RecallNote extends NoteContent {
  id: string
  deckId: string
  passageId?: string
}

export interface RecallCard {
  id: string
  noteId: string
  deckId: string
  variant: number
  schedule: DefaultSchedulerCard
  version: string
  suspended: boolean
  buriedUntil: number
  leech: boolean
  flag?: number
}

export type CardChange = { before: RecallCard; afterVersion: string; after: RecallCard }
interface LogEvent {
  id: string
  cardId: string
  deckId: string
  at: number
  changes: CardChange[]
}
export type ReviewEvent = LogEvent & {
  kind: 'review'
  source: 'cards' | 'speech'
  grade: Grade
  accuracy?: number
  schedulerVersion: 'FSRS-7'
  revlog: DefaultSchedulerRevlog
}
export type RecallEvent = ReviewEvent | LogEvent & (
  { kind: 'undo'; undoOf: string } | { kind: 'manage' }
)

export type GradingMode = 'verbatim' | 'concept'
export interface Passage {
  id: string
  courseId: string | null
  topic: string
  title: string
  text: string
  mode: GradingMode
  concepts: string
  image?: StudyImage
  position: number
  createdAt: number
  lastTestedAt?: number
  accuracy?: number
  lastAttemptId?: string
}
