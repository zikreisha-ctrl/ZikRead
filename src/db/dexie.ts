import Dexie, { type Table } from 'dexie'
import type {
  AcademicYear, Assessment, Assignment, Course, GradeScale, PomodoroSession, Semester, TimetableEntry,
} from '@/types/domain'
import type { Annotation, DocumentRecord, PageOcr, StudyItem } from '@/features/documents/model'
import { DEFAULT_SCALE } from '@/lib/grades'

export class ZikReadDatabase extends Dexie {
  academic_years!: Table<AcademicYear, string>
  semesters!: Table<Semester, string>
  courses!: Table<Course, string>
  assessments!: Table<Assessment, string>
  assignments!: Table<Assignment, string>
  timetable_entries!: Table<TimetableEntry, string>
  pomodoro_sessions!: Table<PomodoroSession, string>
  grade_scales!: Table<GradeScale, string>

  documents!: Table<DocumentRecord, string>
  annotations!: Table<Annotation, string>
  page_ocr!: Table<PageOcr, [string, number]>
  page_speeds!: Table<{ docId: string; page: number; speed: number }, [string, number]>
  study_items!: Table<StudyItem, string>

  constructor(name = 'zikread') {
    super(name)
    this.version(1).stores({
      academic_years: 'id',
      semesters: 'id, yearId',
      courses: 'id, semesterId',
      assessments: 'id, courseId',
      assignments: 'id, courseId, dueAt',
      timetable_entries: 'id, courseId, weekday',
      pomodoro_sessions: 'id, courseId, completedAt',
      grade_scales: 'id',
    })
    this.version(2).stores({
      documents: 'id, docKind',
      annotations: 'id, [docId+page]',
      page_ocr: '[docId+page]',
      page_speeds: '[docId+page]',
      study_items: 'id, destination, dueAt',
    })
    this.on('populate', () => this.grade_scales.add({ id: 'university', bands: DEFAULT_SCALE }))
  }

  async createSemester(semester: Semester) {
    return this.transaction('rw', [this.academic_years, this.semesters], async () => {
      if (!await this.academic_years.get(semester.yearId)) throw new Error('This academic year was removed.')
      return this.semesters.add(semester)
    })
  }

  async createCourse(course: Course) {
    return this.transaction('rw', [this.semesters, this.courses], async () => {
      if (!await this.semesters.get(course.semesterId)) throw new Error('This semester was removed.')
      return this.courses.add(course)
    })
  }

  async addCourseItem<T extends { courseId: string; id: string }>(table: Table<T, string>, item: T) {
    return this.transaction('rw', [this.courses, table], async () => {
      if (!await this.courses.get(item.courseId)) throw new Error('This course was removed.')
      return table.add(item)
    })
  }

  async logFocus(session: PomodoroSession) {
    return this.transaction('rw', [this.courses, this.pomodoro_sessions], async () => {
      if (await this.pomodoro_sessions.get(session.id)) return
      if (session.courseId && !await this.courses.get(session.courseId)) return
      await this.pomodoro_sessions.add(session)
    })
  }

  async deleteAcademicContext(kind: 'year' | 'semester' | 'course', id: string) {
    return this.transaction('rw', [
      this.academic_years, this.semesters, this.courses, this.assessments,
      this.assignments, this.timetable_entries, this.pomodoro_sessions,
    ], async () => {
      const semesterIds = kind === 'year'
        ? await this.semesters.where('yearId').equals(id).primaryKeys()
        : kind === 'semester' ? [id] : []
      const courseIds = kind === 'course' ? [id]
        : await this.courses.where('semesterId').anyOf(semesterIds).primaryKeys()
      await Promise.all([
        this.assessments.where('courseId').anyOf(courseIds).delete(),
        this.assignments.where('courseId').anyOf(courseIds).delete(),
        this.timetable_entries.where('courseId').anyOf(courseIds).delete(),
        this.pomodoro_sessions.where('courseId').anyOf(courseIds).delete(),
      ])
      await this.courses.bulkDelete(courseIds)
      await this.semesters.bulkDelete(semesterIds)
      if (kind === 'year') await this.academic_years.delete(id)
    })
  }

  readWorkspace() {
    return this.transaction('r', this.tables, async () => {
      const [years, semesters, courses, assessments, assignments, timetable, sessions, scale] = await Promise.all([
        this.academic_years.toArray(), this.semesters.toArray(), this.courses.toArray(), this.assessments.toArray(),
        this.assignments.toArray(), this.timetable_entries.toArray(), this.pomodoro_sessions.toArray(),
        this.grade_scales.get('university'),
      ])
      return { years, semesters, courses, assessments, assignments, timetable, sessions, bands: scale?.bands ?? DEFAULT_SCALE }
    })
  }
}

export const db = new ZikReadDatabase()
export type Workspace = Awaited<ReturnType<ZikReadDatabase['readWorkspace']>>
export const newId = () => crypto.randomUUID()
