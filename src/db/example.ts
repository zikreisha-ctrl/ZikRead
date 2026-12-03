import { db, newId } from './dexie'
import type { Assessment, Course } from '@/types/domain'

export async function addExampleSemester() {
  const yearId = newId()
  const semesterId = newId()
  const courses: Course[] = [
    { id: newId(), semesterId, code: 'CS 301', name: 'Data Structures', creditHours: 3, accentColor: '#62ddbd', targetGrade: 'A' },
    { id: newId(), semesterId, code: 'MAT 204', name: 'Linear Algebra', creditHours: 4, accentColor: '#a893f5', targetGrade: 'A−' },
    { id: newId(), semesterId, code: 'CS 315', name: 'Computer Networks', creditHours: 3, accentColor: '#6aadef', targetGrade: 'A' },
    { id: newId(), semesterId, code: 'ENG 211', name: 'Technical Writing', creditHours: 2, accentColor: '#efb36b', targetGrade: 'B+' },
  ]
  const due = (days: number) => {
    const date = new Date()
    date.setDate(date.getDate() + days)
    date.setHours(23, 59, 0, 0)
    return date.getTime()
  }
  await db.transaction('rw', [db.academic_years, db.semesters, db.courses, db.assessments, db.assignments, db.timetable_entries], async () => {
    await db.academic_years.add({ id: yearId, name: '2026 / 2027' })
    await db.semesters.add({ id: semesterId, yearId, name: 'Semester 1' })
    await db.courses.bulkAdd(courses)
    await db.assessments.bulkAdd(courses.flatMap((course, index) => [
      { id: newId(), courseId: course.id, kind: 'carry', name: 'Midterm', weightPct: 30, earned: [26, 24, 21, 25][index], max: 30 },
      { id: newId(), courseId: course.id, kind: 'carry', name: 'Coursework', weightPct: 30, earned: [25, 23, 21, 18][index], max: 30 },
      { id: newId(), courseId: course.id, kind: 'final', name: 'Final exam', weightPct: 40, earned: null, max: 100 },
    ] satisfies Assessment[]))
    await db.assignments.bulkAdd([
      { id: newId(), courseId: courses[0].id, name: 'Analysis of sorting algorithms', dueAt: due(2), priority: 'high', completed: false, subtasks: [
        { id: newId(), name: 'Compare time complexity', completed: true },
        { id: newId(), name: 'Write up the results', completed: false },
      ] },
      { id: newId(), courseId: courses[1].id, name: 'Problem set 4', dueAt: due(4), priority: 'medium', completed: false, subtasks: [] },
      { id: newId(), courseId: courses[2].id, name: 'Network topology lab', dueAt: due(6), priority: 'low', completed: false, subtasks: [] },
    ])
    await db.timetable_entries.bulkAdd(courses.map((course, index) => ({
      id: newId(), courseId: course.id, weekday: index, start: index % 2 ? '13:00' : '09:00',
      end: index % 2 ? '14:30' : '10:30', location: ['Lab 2', 'Room 104', 'Lab 1', 'Room 202'][index],
    })))
  })
  return { yearId, semesterId }
}
