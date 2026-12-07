import type { CSSProperties } from 'react'
import { ArrowUpRight, BookOpen, CalendarDays, ClipboardList, Clock3, Layers3, Plus, Target, Timer } from 'lucide-react'
import type { AcademicYear, Assessment, Assignment, Course, PomodoroSession, Semester } from '@/types/domain'
import { assessmentProgress, formatNumber } from '@/lib/grades'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Progress } from '@/components/ui/progress'
import { Empty } from '@/components/shared'
import { dueLabel } from './planner'

export function Overview({ year, semester, courses, assessments, assignments, sessions, openCourse, onAdd, onExample, onSimulator, onAssignments, onTimer }: {
  year?: AcademicYear; semester?: Semester; courses: Course[]; assessments: Assessment[]; assignments: Assignment[];
  sessions: PomodoroSession[]; openCourse: (course: Course) => void; onAdd: () => void; onExample?: () => void;
  onSimulator: () => void; onAssignments: () => void; onTimer: () => void
}) {
  const pending = assignments.filter(row => !row.completed).sort((a, b) => a.dueAt - b.dueAt)
  const credits = courses.reduce((sum, course) => sum + course.creditHours, 0)
  const minutes = Math.floor(sessions.reduce((sum, session) => sum + session.focusSeconds, 0) / 60)

  return <>
    <section className="overview-hero">
      <div>
        {year && <div className="hero-context"><CalendarDays size={15} aria-hidden="true" />{year.name}{semester && ` · ${semester.name}`}</div>}
        <h1>Semester overview</h1>
      </div>
      <div className="hero-actions">
          <Button onClick={onAdd}><Plus />{semester ? 'Add course' : year ? 'Add semester' : 'Add year'}</Button>
          <Button variant="outline" onClick={onSimulator}><Target />CGPA simulator</Button>
      </div>
    </section>
    <div className="metric-grid">
      <Card className="panel metric"><span className="stat-icon"><BookOpen size={18} /></span><span>Active courses</span><strong>{courses.length}</strong></Card>
      <Card className="panel metric"><span className="stat-icon lavender"><Layers3 size={18} /></span><span>Credit hours</span><strong>{credits}</strong></Card>
      <Card className="panel metric"><span className="stat-icon amber"><ClipboardList size={18} /></span><span>Open assignments</span><strong>{pending.length}</strong></Card>
      <Card className="panel metric"><span className="stat-icon blue"><Timer size={18} /></span><span>Focus time</span><strong>{minutes >= 60 ? <>{Math.floor(minutes / 60)}<small>h </small>{minutes % 60}<small>m</small></> : <>{minutes}<small> min</small></>}</strong></Card>
    </div>
    <div className="overview-grid">
      <section className="course-section">
        <div className="section-head"><div><h2>All courses</h2></div>
          {semester && <Button size="sm" variant="outline" onClick={onAdd}><Plus />Course</Button>}</div>
        {courses.length ? <div className="course-grid">{courses.map(course => {
          const progress = assessmentProgress(assessments.filter(item => item.courseId === course.id))
          const carryWeight = assessments.filter(item => item.courseId === course.id && item.kind === 'carry').reduce((sum, row) => sum + row.weightPct, 0)
          return <button className="course-card panel" key={course.id} type="button" onClick={() => openCourse(course)}
            style={{ '--course': course.accentColor } as CSSProperties}>
            <div className="course-card-top"><span className="course-token"><BookOpen size={16} /></span><span>{course.code}</span><ArrowUpRight size={17} /></div>
            <h3>{course.name}</h3><p>{course.creditHours} {course.creditHours === 1 ? 'credit' : 'credits'} · Target {course.targetGrade}</p>
            <div className="course-progress"><span>Carry marks</span><strong>{formatNumber(progress.carry)} / {formatNumber(carryWeight)}</strong></div>
            <Progress aria-label={`${course.code} carry marks`} value={carryWeight ? Math.min(100, progress.carry / carryWeight * 100) : 0} />
          </button>
        })}</div> : <div className="panel">
          <Empty icon={BookOpen} title={semester ? 'No courses in this semester' : year ? 'Add your first semester' : 'Set up your academic year'}
            action={onExample ? 'Load example semester' : undefined} onAction={onExample}>
            {semester ? 'Add a course to start recording marks and deadlines.' : year ? 'Add a semester to this year before creating a course.' : 'Add a year to start tracking courses, or load the example semester.'}
          </Empty>
        </div>}
      </section>
      <aside className="overview-aside">
        <section className="panel upcoming">
          <div className="section-head"><div><h2>Assignment deadlines</h2></div><span className="stat-icon amber"><CalendarDays size={17} /></span></div>
          {pending.length ? <div className="upcoming-list">{pending.slice(0, 4).map(row => {
            const course = courses.find(item => item.id === row.courseId)
            return <button type="button" className="upcoming-item" key={row.id} onClick={onAssignments}>
              <span className="course-dot" style={{ '--course': course?.accentColor } as CSSProperties} />
              <span><strong>{row.name}</strong><small>{course?.code} · {dueLabel(row.dueAt)}</small></span>
            </button>
          })}</div> : <p className="quiet upcoming-empty">No open assignments.</p>}
          <Button variant="outline" className="full-width" onClick={onAssignments}>View assignments</Button>
        </section>
        <section className="panel focus-link">
          <span className="stat-icon"><Clock3 size={18} /></span>
          <div><h2>Focus timer</h2></div>
          <Button variant="ghost" size="icon" title="Open focus timer" aria-label="Open focus timer" onClick={onTimer}><ArrowUpRight /></Button>
        </section>
      </aside>
    </div>
  </>
}
