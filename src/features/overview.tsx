import type { CSSProperties } from 'react'
import { ArrowUpRight, BookOpen, CalendarBlank, Clock, Plus, Target } from '@phosphor-icons/react'
import type { AcademicYear, Assessment, Assignment, Course, PomodoroSession, Semester } from '@/types/domain'
import { assessmentProgress, formatNumber } from '@/lib/grades'
import { courseColor } from '@/theme/course-color'
import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import { Empty } from '@/components/shared'
import { dueLabel } from './planner'

export function Overview({
  year,
  semester,
  courses,
  assessments,
  assignments,
  sessions,
  openCourse,
  onAdd,
  onExample,
  onSimulator,
  onAssignments,
  onTimer,
}: {
  year?: AcademicYear
  semester?: Semester
  courses: Course[]
  assessments: Assessment[]
  assignments: Assignment[]
  sessions: PomodoroSession[]
  openCourse: (course: Course) => void
  onAdd: () => void
  onExample?: () => void
  onSimulator: () => void
  onAssignments: () => void
  onTimer: () => void
}) {
  const pending = assignments.filter(row => !row.completed).sort((a, b) => a.dueAt - b.dueAt)
  const credits = courses.reduce((sum, course) => sum + course.creditHours, 0)
  const minutes = Math.floor(sessions.reduce((sum, session) => sum + session.focusSeconds, 0) / 60)

  return (
    <>
      <section className="page-header">
        <div>
          {year && (
            <div className="page-header-meta">
              <CalendarBlank size={14} weight="regular" aria-hidden="true" />
              <span>
                {year.name}
                {semester && ` · ${semester.name}`}
              </span>
            </div>
          )}
          <h1>Semester overview</h1>
        </div>
        <div className="inline-actions">
          <Button variant="primary" size="md" onClick={onAdd}>
            <Plus size={16} weight="regular" aria-hidden="true" />
            {semester ? 'Add course' : year ? 'Add semester' : 'Add year'}
          </Button>
          <Button variant="secondary" size="md" onClick={onSimulator}>
            <Target size={16} weight="regular" aria-hidden="true" />
            Grades &amp; CGPA
          </Button>
        </div>
      </section>

      <div className="overview-summary-strip pogo-card-tight" aria-label="Semester summary">
        <span>
          <strong>{courses.length}</strong>courses
        </span>
        <span>
          <strong>{credits}</strong>credits
        </span>
        <span>
          <strong>{pending.length}</strong>open tasks
        </span>
        <span>
          <strong>
            {minutes >= 60 ? `${Math.floor(minutes / 60)}h ${minutes % 60}m` : `${minutes}m`}
          </strong>
          focus time
        </span>
      </div>

      <div className="overview-grid">
        <section className="pogo-card flex flex-col">
          <div className="section-head">
            <h2>Courses</h2>
            {semester && (
              <Button size="sm" variant="ghost" onClick={onAdd}>
                <Plus size={14} weight="regular" aria-hidden="true" />
                Add course
              </Button>
            )}
          </div>

          {courses.length ? (
            <div className="flex flex-col">
              {courses.map(course => {
                const progress = assessmentProgress(assessments.filter(item => item.courseId === course.id))
                const carryWeight = assessments
                  .filter(item => item.courseId === course.id && item.kind === 'carry')
                  .reduce((sum, row) => sum + row.weightPct, 0)
                const pct = carryWeight ? Math.min(100, (progress.carry / carryWeight) * 100) : 0
                const dotHex = courseColor(course.id)
                return (
                  <button
                    key={course.id}
                    type="button"
                    onClick={() => openCourse(course)}
                    className="pogo-tactile-row group flex w-full flex-col gap-2 border-b border-hairline py-3.5 px-2 text-left last:border-b-0"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className="course-dot shrink-0"
                          style={{ '--course': dotHex } as CSSProperties}
                        />
                        <span className="font-mono-num text-xs text-ink-muted shrink-0">
                          {course.code}
                        </span>
                        <span className="truncate font-display text-sm font-semibold text-ink">
                          {course.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="font-mono-num text-xs text-ink-muted">
                          {formatNumber(progress.carry)} / {formatNumber(carryWeight)}
                        </span>
                        <ArrowUpRight
                          size={15}
                          weight="regular"
                          className="text-ink-faint transition-colors duration-150 group-hover:text-accent"
                          aria-hidden="true"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-4 pl-4">
                      <span className="text-xs text-ink-muted">
                        {course.creditHours} {course.creditHours === 1 ? 'credit' : 'credits'} · Target {course.targetGrade}
                      </span>
                      <div className="w-28 shrink-0">
                        <Progress
                          aria-label={`${course.code} carry marks`}
                          value={pct}
                          className="h-1.5"
                        />
                      </div>
                    </div>
                  </button>
                )
              })}
            </div>
          ) : (
            <Empty
              icon={BookOpen}
              title={
                semester
                  ? 'No courses in this semester'
                  : year
                    ? 'Add your first semester'
                    : 'Set up your academic year'
              }
              action={onExample ? 'Load example semester' : undefined}
              onAction={onExample}
            >
              {semester
                ? 'Add a course to start recording marks and deadlines.'
                : year
                  ? 'Add a semester to this year before creating a course.'
                  : 'Add a year to start tracking courses, or load the example semester.'}
            </Empty>
          )}
        </section>

        <aside className="flex flex-col gap-5">
          <section className="pogo-card flex flex-col">
            <div className="section-head">
              <h2>Upcoming deadlines</h2>
              <Button variant="ghost" size="sm" onClick={onAssignments}>
                View all
              </Button>
            </div>
            {pending.length ? (
              <div className="flex flex-col">
                {pending.slice(0, 5).map(row => {
                  const course = courses.find(item => item.id === row.courseId)
                  const isOverdue = row.dueAt < Date.now()
                  return (
                    <button
                      type="button"
                      key={row.id}
                      onClick={onAssignments}
                      className="hairline-row pogo-tactile-row text-left"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span
                          className="course-dot shrink-0"
                          style={{ '--course': courseColor(course?.id) } as CSSProperties}
                        />
                        <div className="min-w-0">
                          <div className="truncate text-sm font-medium text-ink">{row.name}</div>
                          <div className="text-xs text-ink-muted">{course?.code}</div>
                        </div>
                      </div>
                      <span
                        className={`font-mono-num shrink-0 text-xs ${isOverdue ? 'text-danger' : 'text-ink-muted'}`}
                      >
                        {dueLabel(row.dueAt)}
                      </span>
                    </button>
                  )
                })}
              </div>
            ) : (
              <p className="quiet py-4">No open tasks.</p>
            )}
          </section>

          <section className="pogo-card-tight flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-medium text-ink">
              <Clock size={17} weight="fill" className="text-accent" aria-hidden="true" />
              <span>Focus timer</span>
            </div>
            <Button variant="secondary" size="sm" onClick={onTimer}>
              Open
              <ArrowUpRight size={14} weight="regular" aria-hidden="true" />
            </Button>
          </section>
        </aside>
      </div>
    </>
  )
}
