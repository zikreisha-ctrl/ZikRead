import { useEffect, useState, type CSSProperties } from 'react'
import { CalendarDays, Check, ChevronLeft, ChevronRight, ClipboardList, Pencil, Plus, Trash2 } from 'lucide-react'
import { db, newId } from '@/db/dexie'
import type { Assignment, Course, Priority, TimetableEntry } from '@/types/domain'
import { courseColor } from '@/theme/course-color'
import { Empty, Field, formText, IconButton, Modal, Notice, requiredText, SaveForm, Select } from '@/components/shared'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const fullDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

const startOfWeek = (offset: number) => {
  const date = new Date()
  date.setHours(0, 0, 0, 0)
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7) + offset * 7)
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(date)
    day.setDate(day.getDate() + index)
    return day
  })
}

const shortDate = (date: Date) => date.toLocaleDateString('en', { month: 'short', day: 'numeric' })
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
const hourLabel = (hour: number) => `${hour % 12 || 12} ${hour < 12 ? 'AM' : 'PM'}`

export function Timetable({ courses, entries }: { courses: Course[]; entries: TimetableEntry[] }) {
  const [week, setWeek] = useState(0)
  const [draft, setDraft] = useState<TimetableEntry | 'new' | null>(null)
  const [deleting, setDeleting] = useState<TimetableEntry | null>(null)
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const dates = startOfWeek(week)
  const first = Math.min(8, ...entries.map(entry => Math.floor(minutes(entry.start) / 60)))
  const last = Math.max(17, ...entries.map(entry => Math.ceil(minutes(entry.end) / 60)))
  const hours = Array.from({ length: last - first }, (_, index) => index + first)
  const courseById = new Map(courses.map(course => [course.id, course]))
  const currentHourFloat = now.getHours() + now.getMinutes() / 60
  const showNowLine = currentHourFloat >= first && currentHourFloat <= last

  return (
    <section className="flex flex-col gap-4">
      <div className="section-head">
        <div>
          <h2>Weekly timetable</h2>
          <p>Recurring class schedule for the active semester.</p>
        </div>
        <Button variant="primary" size="sm" disabled={!courses.length} onClick={() => setDraft('new')}>
          <Plus size={14} strokeWidth={1.5} aria-hidden="true" /> Add class
        </Button>
      </div>

      <div className="week-tools">
        <div className="row-actions">
          <IconButton icon={ChevronLeft} label="Previous week" onClick={() => setWeek(week - 1)} />
          <IconButton icon={ChevronRight} label="Next week" onClick={() => setWeek(week + 1)} />
          <Button variant="secondary" size="sm" onClick={() => setWeek(0)}>
            Today
          </Button>
        </div>
        <span className="font-mono-num text-xs text-ink-muted">
          {shortDate(dates[0])} – {shortDate(dates[6])}, {dates[6].getFullYear()}
        </span>
      </div>

      {!courses.length && (
        <Empty icon={CalendarDays} title="No courses to schedule">
          Add a course before creating class meetings.
        </Empty>
      )}

      {!!courses.length && (
        <div className="calendar-scroll" tabIndex={0} role="region" aria-label="Weekly timetable grid">
          <div className="calendar" style={{ '--hour-count': hours.length } as CSSProperties}>
            <div className="calendar-corner" />
            {dates.map((date, index) => (
              <div className="day-heading" data-today={date.toDateString() === now.toDateString()} key={index}>
                <span>{weekdays[index]}</span>
                <b>{date.getDate()}</b>
              </div>
            ))}
            <div className="hour-rail">
              {hours.map(hour => (
                <span key={hour}>{hourLabel(hour)}</span>
              ))}
            </div>
            {weekdays.map((day, index) => {
              const isToday = dates[index].toDateString() === now.toDateString()
              const sorted = entries
                .filter(entry => entry.weekday === index)
                .sort((a, b) => a.start.localeCompare(b.start))
              const lanes: number[] = []
              const items = sorted.map(entry => {
                let lane = lanes.findIndex(end => end <= minutes(entry.start))
                if (lane < 0) lane = lanes.length
                lanes[lane] = minutes(entry.end)
                return { entry, lane }
              })
              return (
                <div className="day-column" key={day}>
                  {hours.slice(1).map((_, idx) => (
                    <div
                      key={idx}
                      className="day-slot-line"
                      style={{ top: `calc(${idx + 1} * var(--hour-height))` }}
                      aria-hidden="true"
                    />
                  ))}
                  {isToday && showNowLine && (
                    <div
                      className="current-time-line"
                      style={{ top: `calc(${currentHourFloat - first} * var(--hour-height))` }}
                      aria-hidden="true"
                    />
                  )}
                  {items.map(({ entry, lane }) => {
                    const course = courseById.get(entry.courseId)
                    const style = {
                      '--course': courseColor(entry.courseId),
                      '--start': minutes(entry.start) / 60 - first,
                      '--duration': (minutes(entry.end) - minutes(entry.start)) / 60,
                      '--lane': lane,
                      '--lanes': lanes.length,
                    } as CSSProperties
                    return (
                      <Button
                        key={entry.id}
                        variant="ghost"
                        className="calendar-event"
                        style={style}
                        onClick={() => setDraft(entry)}
                        aria-label={`Edit ${course?.code} on ${fullDays[index]}, ${entry.start} to ${entry.end}`}
                      >
                        <b>{course?.code}</b>
                        <span className="font-mono-num">
                          {entry.start}–{entry.end}
                        </span>
                        {entry.location && <span>{entry.location}</span>}
                      </Button>
                    )
                  })}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {draft && (
        <Modal
          title={draft === 'new' ? 'Add class meeting' : 'Edit class meeting'}
          description="Choose a course and weekly meeting time."
          close={() => setDraft(null)}
        >
          <SaveForm
            close={() => setDraft(null)}
            onSave={async data => {
              const start = formText(data, 'start')
              const end = formText(data, 'end')
              if (start >= end) throw new Error('End time must be after start time.')
              const courseId = formText(data, 'course')
              const fields = {
                courseId,
                weekday: Number(data.get('day')),
                start,
                end,
                location: formText(data, 'location'),
              }
              if (draft === 'new') await db.addCourseItem(db.timetable_entries, { id: newId(), ...fields })
              else
                await db.transaction('rw', [db.courses, db.timetable_entries], async () => {
                  if (!(await db.courses.get(courseId))) throw new Error('This course was removed.')
                  if (!(await db.timetable_entries.update(draft.id, fields))) {
                    throw new Error('This meeting was removed.')
                  }
                })
            }}
          >
            <Field label="Course">
              <Select name="course" defaultValue={draft === 'new' ? undefined : draft.courseId} required>
                {courses.map(course => (
                  <option value={course.id} key={course.id}>
                    {course.code} · {course.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Day">
              <Select name="day" defaultValue={draft === 'new' ? 0 : draft.weekday}>
                {fullDays.map((day, index) => (
                  <option value={index} key={day}>
                    {day}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="input-grid">
              <Field label="Start time">
                <Input name="start" type="time" defaultValue={draft === 'new' ? '09:00' : draft.start} required />
              </Field>
              <Field label="End time">
                <Input name="end" type="time" defaultValue={draft === 'new' ? '10:00' : draft.end} required />
              </Field>
            </div>
            <Field label="Location">
              <Input
                name="location"
                maxLength={100}
                defaultValue={draft === 'new' ? '' : draft.location}
                placeholder="Room 104"
              />
            </Field>
            {draft !== 'new' && (
              <Button
                type="button"
                variant="danger"
                size="sm"
                className="justify-self-start"
                onClick={() => {
                  setDeleting(draft)
                  setDraft(null)
                }}
              >
                <Trash2 size={14} strokeWidth={1.5} /> Delete meeting
              </Button>
            )}
          </SaveForm>
        </Modal>
      )}

      {deleting && (
        <Modal
          title="Delete class meeting?"
          description="This recurring meeting will be removed from the timetable."
          close={() => setDeleting(null)}
        >
          <SaveForm
            action="Delete meeting"
            destructive
            close={() => setDeleting(null)}
            onSave={() => db.timetable_entries.delete(deleting.id)}
          />
        </Modal>
      )}
    </section>
  )
}

export function dueLabel(dueAt: number, now = Date.now()) {
  const remaining = dueAt - now
  const mins = Math.ceil(Math.abs(remaining) / 60_000)
  const days = Math.floor(mins / 1440)
  const hours = Math.floor(mins / 60) % 24
  const span = days ? `${days}d${hours ? ` ${hours}h` : ''}` : hours ? `${hours}h` : `${mins}m`
  return remaining < 0 ? `Overdue · ${span}` : mins ? `Due in ${span}` : 'Due now'
}

const localDateTime = (timestamp: number) => {
  const date = new Date(timestamp)
  return new Date(timestamp - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

export function Assignments({
  courses,
  assignments,
  initialCourse,
}: {
  courses: Course[]
  assignments: Assignment[]
  initialCourse?: string
}) {
  const [filter, setFilter] = useState(initialCourse ?? '')
  const [draft, setDraft] = useState<Assignment | 'new' | null>(null)
  const [deleting, setDeleting] = useState<Assignment | null>(null)
  const [addingSubtask, setAddingSubtask] = useState<Assignment | null>(null)
  const [inlineAdding, setInlineAdding] = useState(false)
  const [inlineTitle, setInlineTitle] = useState('')
  const [error, setError] = useState('')
  const [now, setNow] = useState(Date.now)

  useEffect(() => {
    const interval = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(interval)
  }, [])

  const selected = courses.some(course => course.id === filter) ? filter : ''
  const rows = assignments
    .filter(assignment => !selected || assignment.courseId === selected)
    .sort((a, b) => Number(a.completed) - Number(b.completed) || a.dueAt - b.dueAt)

  async function changeAssignment(id: string, change: (row: Assignment) => Partial<Assignment>) {
    try {
      await db.transaction('rw', db.assignments, async () => {
        const row = await db.assignments.get(id)
        if (!row) throw new Error('This assignment was removed.')
        await db.assignments.update(id, change(row))
      })
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save the assignment.')
      throw cause
    }
  }

  async function commitInlineTask() {
    const title = inlineTitle.trim()
    if (!title) {
      setInlineAdding(false)
      return
    }
    const courseId = selected || courses[0]?.id
    if (!courseId) return
    try {
      await db.addCourseItem(db.assignments, {
        id: newId(),
        courseId,
        name: title,
        dueAt: Date.now() + 24 * 60 * 60 * 1000,
        priority: 'medium',
        completed: false,
        subtasks: [],
      })
      setInlineTitle('')
      setInlineAdding(false)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to add task.')
    }
  }

  const close = () => setDraft(null)

  return (
    <section className="flex flex-col gap-4">
      <div className="section-head">
        <div>
          <h2>Tasks</h2>
          <p>Deadlines, priorities, and subtasks.</p>
        </div>
        <Button variant="primary" size="sm" disabled={!courses.length} onClick={() => setDraft('new')}>
          <Plus size={14} strokeWidth={1.5} aria-hidden="true" /> Assignment
        </Button>
      </div>

      <div className="assignment-tools">
        <div className="max-w-[260px] flex-1">
          <Select aria-label="Filter assignments by course" value={selected} onChange={e => setFilter(e.target.value)}>
            <option value="">All courses</option>
            {courses.map(course => (
              <option value={course.id} key={course.id}>
                {course.code} · {course.name}
              </option>
            ))}
          </Select>
        </div>
        <span className="font-mono-num text-xs text-ink-muted">
          {rows.filter(row => row.completed).length} / {rows.length} complete
        </span>
      </div>

      {error && <Notice>{error}</Notice>}

      {!rows.length && !inlineAdding && (
        <Empty icon={ClipboardList} title="No tasks yet">
          Assignments for the selected courses will appear here.
        </Empty>
      )}

      <div className="task-list">
        {rows.map(row => {
          const course = courses.find(item => item.id === row.courseId)
          const isOverdue = row.dueAt < now && !row.completed
          return (
            <article className="task-row" key={row.id} data-complete={row.completed}>
              <div className="task-main">
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={row.completed}
                    aria-label={`Complete ${row.name}`}
                    onChange={e => {
                      const completed = e.target.checked
                      void changeAssignment(row.id, () => ({ completed })).catch(() => {})
                    }}
                  />
                  <Check aria-hidden="true" strokeWidth={2} />
                </label>

                <div className="task-name">
                  <h3>{row.name}</h3>
                  <div className="task-meta">
                    <span className="inline-flex items-center gap-1.5">
                      <span
                        className="course-dot"
                        style={{ '--course': courseColor(course?.id) } as CSSProperties}
                      />
                      {course?.code}
                    </span>
                    <span className={`font-mono-num ${isOverdue ? 'overdue' : ''}`}>
                      {row.completed ? 'Completed' : dueLabel(row.dueAt, now)}
                    </span>
                    <time className="font-mono-num" dateTime={new Date(row.dueAt).toISOString()}>
                      {shortDate(new Date(row.dueAt))}
                    </time>
                  </div>
                </div>

                <Badge variant="outline" className="capitalize">
                  {row.priority}
                </Badge>

                <div className="row-actions">
                  <IconButton icon={Pencil} label={`Edit ${row.name}`} onClick={() => setDraft(row)} />
                  <IconButton icon={Trash2} label={`Delete ${row.name}`} onClick={() => setDeleting(row)} />
                </div>
              </div>

              {(row.subtasks.length > 0 || !row.completed) && (
                <div className="subtasks">
                  {row.subtasks.map(task => (
                    <div className="subtask" key={task.id}>
                      <label>
                        <input
                          type="checkbox"
                          checked={task.completed}
                          onChange={e => {
                            const completed = e.target.checked
                            void changeAssignment(row.id, current => ({
                              subtasks: current.subtasks.map(item =>
                                item.id === task.id ? { ...item, completed } : item
                              ),
                            })).catch(() => {})
                          }}
                        />
                        <span className={task.completed ? 'line-through text-ink-faint' : undefined}>
                          {task.name}
                        </span>
                      </label>
                      <IconButton
                        icon={Trash2}
                        label={`Delete subtask ${task.name}`}
                        onClick={() => {
                          if (window.confirm(`Delete subtask “${task.name}”?`)) {
                            void changeAssignment(row.id, current => ({
                              subtasks: current.subtasks.filter(item => item.id !== task.id),
                            })).catch(() => {})
                          }
                        }}
                      />
                    </div>
                  ))}
                  <Button size="xs" variant="ghost" onClick={() => setAddingSubtask(row)}>
                    <Plus size={12} strokeWidth={1.5} aria-hidden="true" /> Add subtask
                  </Button>
                </div>
              )}
            </article>
          )
        })}

        {/* Inline add ghost row (C3) */}
        {courses.length > 0 && (
          <div className="hairline-row">
            {inlineAdding ? (
              <div className="flex w-full items-center gap-2">
                <Input
                  autoFocus
                  aria-label="New task title"
                  placeholder="Task title — press Enter to save, Esc to cancel"
                  value={inlineTitle}
                  onChange={e => setInlineTitle(e.target.value)}
                  onBlur={() => void commitInlineTask()}
                  onKeyDown={e => {
                    if (e.key === 'Enter') void commitInlineTask()
                    if (e.key === 'Escape') {
                      setInlineTitle('')
                      setInlineAdding(false)
                    }
                  }}
                />
              </div>
            ) : (
              <button
                type="button"
                className="flex w-full items-center gap-2 py-1 text-left text-sm text-ink-muted hover:text-ink"
                onClick={() => setInlineAdding(true)}
              >
                <Plus size={15} strokeWidth={1.5} aria-hidden="true" />
                <span>Add task</span>
              </button>
            )}
          </div>
        )}
      </div>

      {draft && (
        <Modal
          title={draft === 'new' ? 'Add assignment' : 'Edit assignment'}
          description="Set a deadline and priority for coursework."
          close={close}
        >
          <SaveForm
            close={close}
            onSave={async data => {
              const courseId = formText(data, 'course')
              const dueAt = new Date(formText(data, 'due')).getTime()
              if (!Number.isFinite(dueAt)) throw new Error('Enter a valid due date.')
              const fields = {
                courseId,
                name: requiredText(data, 'name', 'an assignment name'),
                dueAt,
                priority: formText(data, 'priority') as Priority,
              }
              if (draft === 'new') {
                await db.addCourseItem(db.assignments, { id: newId(), ...fields, completed: false, subtasks: [] })
              } else {
                await db.transaction('rw', [db.courses, db.assignments], async () => {
                  if (!(await db.courses.get(courseId))) throw new Error('This course was removed.')
                  if (!(await db.assignments.update(draft.id, fields))) {
                    throw new Error('This assignment was removed.')
                  }
                })
              }
            }}
          >
            <Field label="Assignment name">
              <Input name="name" defaultValue={draft === 'new' ? '' : draft.name} required maxLength={150} />
            </Field>
            <Field label="Course">
              <Select name="course" required defaultValue={draft === 'new' ? (selected || courses[0]?.id) : draft.courseId}>
                {courses.map(course => (
                  <option value={course.id} key={course.id}>
                    {course.code} · {course.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Due date and time">
              <Input name="due" type="datetime-local" required defaultValue={draft === 'new' ? undefined : localDateTime(draft.dueAt)} />
            </Field>
            <Field label="Priority">
              <Select name="priority" defaultValue={draft === 'new' ? 'medium' : draft.priority}>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </Select>
            </Field>
          </SaveForm>
        </Modal>
      )}

      {addingSubtask && (
        <Modal title="Add subtask" description={addingSubtask.name} close={() => setAddingSubtask(null)}>
          <SaveForm
            action="Add subtask"
            close={() => setAddingSubtask(null)}
            onSave={async data => {
              const name = requiredText(data, 'name', 'a subtask name')
              await changeAssignment(addingSubtask.id, row => ({
                subtasks: [...row.subtasks, { id: newId(), name, completed: false }],
              }))
            }}
          >
            <Field label="Subtask name">
              <Input name="name" required maxLength={120} />
            </Field>
          </SaveForm>
        </Modal>
      )}

      {deleting && (
        <Modal
          title={`Delete ${deleting.name}?`}
          description="The assignment and all its subtasks will be removed."
          close={() => setDeleting(null)}
        >
          <SaveForm
            action="Delete assignment"
            destructive
            close={() => setDeleting(null)}
            onSave={() => db.assignments.delete(deleting.id)}
          />
        </Modal>
      )}
    </section>
  )
}
