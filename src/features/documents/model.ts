export type DocKind = 'notebook' | 'exercise'
export const exerciseStatuses = ['Unattempted', 'Got Wrong', 'Mastered'] as const
export type ExerciseStatus = typeof exerciseStatuses[number]

export interface DocumentRecord {
  id: string
  docKind: DocKind
  title: string
  createdAt: number
  pages: DocumentPage[]
  syncKey?: string
  pdfKey?: string
  status?: ExerciseStatus
  answerScheme?: string
  courseId?: string
  folderName?: string
}

export interface DocumentPage {
  width: number
  height: number
  html?: string
  imageKey?: string
  density: number
}

export type Point = [x: number, y: number, pressure?: number]
export type Tool = 'Read' | 'Pen' | 'Highlighter' | 'Eraser' | 'Lasso' | 'Text Box'

interface AnnotationBase {
  id: string
  docId: string
  page: number
  color?: string
  strokeWidth?: number
  opacity?: number
}

export type Annotation = AnnotationBase & (
  { kind: 'pen' | 'highlighter'; points: Point[] } |
  { kind: 'text'; at: Point; text: string }
)

export interface OcrWord {
  text: string
  x: number
  y: number
  width: number
  height: number
}

export interface PageOcr {
  docId: string
  page: number
  words: OcrWord[]
}

export interface Region {
  docId: string
  page: number
  polygon: Point[]
  annotationIds: string[]
  text: string
  imageKey?: string
}

export type StudyDestination = 'srs' | 'memorize'
export interface StudyItem {
  id: string
  destination: StudyDestination
  source: Region
  title: string
  answer: string
  dueAt: number
  intervalDays: number
}

export function contentDensity(text: string, equations = 0) {
  const words = text.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)?.length ?? 0
  const operators = text.match(/[=∫∑√≈≤≥]/gu)?.length ?? 0
  return words + 5 * Math.max(equations, operators)
}
