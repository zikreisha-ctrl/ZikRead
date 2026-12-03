import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ZikReadDatabase } from './dexie'

describe('academic cascade deletes', () => {
  let db: ZikReadDatabase
  const focus = (courseId: string | null, id: string) => ({ id, courseId, startedAt: 1, completedAt: 2, focusSeconds: 60 })

  beforeEach(async () => {
    db = new ZikReadDatabase(crypto.randomUUID())
    await db.academic_years.bulkAdd([{ id: 'y1', name: 'Year 1' }, { id: 'y2', name: 'Year 2' }])
    await db.semesters.bulkAdd([
      { id: 's1', yearId: 'y1', name: 'Semester 1' }, { id: 's2', yearId: 'y1', name: 'Semester 2' },
      { id: 's3', yearId: 'y2', name: 'Semester 3' },
    ])
    for (const [id, semesterId] of [['a', 's1'], ['b', 's1'], ['c', 's2'], ['d', 's3']]) {
      await db.createCourse({ id, semesterId, code: id, name: 'Course', creditHours: 3, accentColor: '#000000', targetGrade: 'A' })
      await db.assessments.add({ id, courseId: id, name: 'Exam', kind: 'final', weightPct: 100, max: 100, earned: null })
      await db.assignments.add({ id, courseId: id, name: 'Work', dueAt: 10, priority: 'low', completed: false,
        subtasks: [{ id: 'task', name: 'Step', completed: false }] })
      await db.timetable_entries.add({ id, courseId: id, weekday: 0, start: '08:00', end: '09:00', location: '' })
      await db.logFocus(focus(id, id))
    }
    await db.logFocus(focus(null, 'untagged'))
  })

  afterEach(async () => { await db.delete() })

  const scenarios = [
    ['course', 'a', ['b', 'c', 'd'], ['s1', 's2', 's3'], ['y1', 'y2']],
    ['semester', 's1', ['c', 'd'], ['s2', 's3'], ['y1', 'y2']],
    ['year', 'y1', ['d'], ['s3'], ['y2']],
  ] as const

  it.each(scenarios)('cascades a %s deletion to its descendants and keeps other records', async (kind, id, courses, semesters, years) => {
    await db.deleteAcademicContext(kind, id)
    await db.deleteAcademicContext(kind, id)
    const data = await db.readWorkspace()
    expect(data.courses.map(row => row.id)).toEqual(courses)
    expect(data.assessments.map(row => row.id)).toEqual(courses)
    expect(data.assignments.map(row => row.id)).toEqual(courses)
    expect(data.timetable.map(row => row.id)).toEqual(courses)
    expect(data.sessions.map(row => row.id)).toEqual([...courses, 'untagged'])
    expect(data.semesters.map(row => row.id)).toEqual(semesters)
    expect(data.years.map(row => row.id)).toEqual(years)
    expect(data.bands.length).toBeGreaterThan(0)
  })

  it('logs a completed session once and prevents child records racing a delete', async () => {
    await Promise.all([db.logFocus(focus('a', 'same')), db.logFocus(focus('a', 'same'))])
    expect(await db.pomodoro_sessions.where('id').equals('same').count()).toBe(1)
    await Promise.all([
      db.deleteAcademicContext('course', 'a'), db.logFocus(focus('a', 'late')),
    ])
    expect(await db.pomodoro_sessions.where('courseId').equals('a').count()).toBe(0)
    await expect(db.addCourseItem(db.assessments, { id: 'late', courseId: 'a', name: 'Exam', kind: 'final',
      weightPct: 100, max: 100, earned: null })).rejects.toThrow('removed')
  })
})
