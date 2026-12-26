export interface AcademicYear { id: string; name: string }
export interface Semester { id: string; yearId: string; name: string }
export interface Course {
  id: string
  semesterId: string
  code: string
  name: string
  creditHours: number
  accentColor: string
  targetGrade: string
}

export interface Assessment {
  id: string
  courseId: string
  name: string
  kind: 'carry' | 'final'
  weightPct: number
  earned: number | null
  max: number
}

export interface GradeBand { letter: string; minPct: number; points: number }
export interface GradeScale { id: 'university'; bands: GradeBand[] }

export type Priority = 'high' | 'medium' | 'low'
export interface Subtask { id: string; name: string; completed: boolean }
export interface LinkedResource {
  kind: 'course' | 'notebook' | 'exercise' | 'deck' | 'memorize'
  id: string
  label: string
  page?: number
}
export interface Assignment {
  id: string
  courseId: string
  name: string
  dueAt: number
  priority: Priority
  completed: boolean
  subtasks: Subtask[]
  linkedResource?: LinkedResource
}

export interface TimetableEntry {
  id: string
  courseId: string
  weekday: number
  start: string
  end: string
  location: string
}

export interface PomodoroSession {
  id: string
  courseId: string | null
  startedAt: number
  completedAt: number
  focusSeconds: number
}
