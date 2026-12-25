import { useEffect, useState } from 'react'
import { Check, Clock3, Pause, Play, RotateCcw, Settings2, Timer, Volume2, VolumeX } from 'lucide-react'
import { Field, IconButton, Modal, Notice, SaveForm, Select } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { Course, PomodoroSession } from '@/types/domain'
import { formatTimer, useTimer } from './pomodoro-store'

function useRemaining() {
  const deadline = useTimer(state => state.deadline)
  const paused = useTimer(state => state.remainingMs)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (deadline === null) return
    const update = () => setNow(Date.now())
    update()
    const interval = window.setInterval(update, 250)
    return () => window.clearInterval(interval)
  }, [deadline])
  return deadline === null ? paused : Math.min(paused, Math.max(0, deadline - now))
}

export function MiniTimer() {
  const active = useTimer(state => state.sessionId !== null || state.deadline !== null)
  const running = useTimer(state => state.deadline !== null)
  const toggle = useTimer(state => state.toggle)
  const left = useRemaining()
  if (!active) return null
  return (
    <button
      type="button"
      className="mini-timer-text"
      onClick={toggle}
      aria-label={running ? 'Pause Pomodoro timer' : 'Resume Pomodoro timer'}
      title={running ? 'Pause timer' : 'Resume timer'}
    >
      <span>{formatTimer(left)}</span>
    </button>
  )
}

export function Pomodoro({ courses, sessions }: { courses: Course[]; sessions: PomodoroSession[] }) {
  const state = useTimer()
  const left = useRemaining()
  const [custom, setCustom] = useState(false)
  const length = state.phase === 'focus' ? state.focusMinutes : state.breakMinutes
  const completion = Math.max(0, Math.min(100, 100 - left / (length * 600)))
  const active = state.sessionId !== null
  const tagged = courses.find(course => course.id === (active ? state.sessionCourse : state.courseId))
  const running = state.deadline !== null

  const radius = 102
  const circumference = 2 * Math.PI * radius
  const dashOffset = circumference * (1 - completion / 100)

  return (
    <div className="focus-layout">
      <section className="flex flex-col gap-5">
        <div className="section-head">
          <div>
            <h2>Focus timer</h2>
            <p>Choose an interval and pause when needed.</p>
          </div>
          <IconButton
            icon={state.muted ? VolumeX : Volume2}
            label={state.muted ? 'Unmute completion chime' : 'Mute completion chime'}
            onClick={() => state.setMuted(!state.muted)}
          />
        </div>

        <div className="timer-presets">
          <Button
            variant={state.focusMinutes === 25 && state.breakMinutes === 5 ? 'primary' : 'secondary'}
            size="sm"
            disabled={active}
            onClick={() => state.configure(25, 5)}
          >
            25 / 5
          </Button>
          <Button
            variant={state.focusMinutes === 50 && state.breakMinutes === 10 ? 'primary' : 'secondary'}
            size="sm"
            disabled={active}
            onClick={() => state.configure(50, 10)}
          >
            50 / 10
          </Button>
          <Button variant="secondary" size="sm" disabled={active} onClick={() => setCustom(true)}>
            <Settings2 size={14} strokeWidth={1.5} aria-hidden="true" />
            Custom
          </Button>
        </div>

        <div className="focus-clock-wrap">
          <svg
            width="220"
            height="220"
            viewBox="0 0 220 220"
            className="absolute inset-0 -rotate-90"
            aria-hidden="true"
          >
            <circle
              cx="110"
              cy="110"
              r={radius}
              fill="none"
              stroke="var(--hairline)"
              strokeWidth="2"
            />
            <circle
              cx="110"
              cy="110"
              r={radius}
              fill="none"
              stroke="var(--accent)"
              strokeWidth="2"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
            />
          </svg>
          <div className="focus-clock-readout">
            <span>{state.phase === 'focus' ? 'Focus' : 'Break'}</span>
            <strong>{formatTimer(left)}</strong>
          </div>
        </div>

        <div className="focus-actions">
          <Button size="lg" variant="primary" onClick={state.toggle}>
            {running ? <Pause size={16} strokeWidth={1.5} /> : <Play size={16} strokeWidth={1.5} />}
            {running ? 'Pause' : active ? 'Resume' : 'Start'}
          </Button>
          <Button size="lg" variant="secondary" onClick={state.reset}>
            <RotateCcw size={16} strokeWidth={1.5} />
            Reset
          </Button>
        </div>

        <div className="mx-auto w-full max-w-[300px]">
          <Field label="Tag a course">
            <Select
              value={tagged?.id ?? ''}
              disabled={active}
              onChange={e => state.setCourse(e.target.value || null)}
            >
              <option value="">No course</option>
              {courses.map(course => (
                <option key={course.id} value={course.id}>
                  {course.code} · {course.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {state.error && <Notice>{state.error}</Notice>}
      </section>

      <section className="flex flex-col gap-3">
        <div className="section-head">
          <div>
            <h2>Completed sessions</h2>
            <p>Saved locally on this device.</p>
          </div>
        </div>
        {!sessions.length ? (
          <div className="empty">
            <Timer size={18} strokeWidth={1.5} aria-hidden="true" />
            <h3>No completed sessions</h3>
            <p>Finished focus intervals appear here.</p>
          </div>
        ) : (
          <div>
            {[...sessions]
              .sort((a, b) => b.completedAt - a.completedAt)
              .map(session => (
                <div className="history-row" key={session.id}>
                  <Check size={16} strokeWidth={1.5} className="text-accent shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-ink">
                      {courses.find(course => course.id === session.courseId)?.code ?? 'Focus session'}
                    </div>
                    <small>{new Date(session.completedAt).toLocaleString()}</small>
                  </div>
                  <span className="inline-flex items-center gap-1">
                    <Clock3 size={13} strokeWidth={1.5} aria-hidden="true" />
                    {session.focusSeconds / 60} min
                  </span>
                </div>
              ))}
          </div>
        )}
      </section>

      {custom && (
        <Modal title="Custom Pomodoro" description="Set focus and break durations." close={() => setCustom(false)}>
          <SaveForm
            close={() => setCustom(false)}
            onSave={async data => state.configure(Number(data.get('focus')), Number(data.get('rest')))}
          >
            <div className="input-grid">
              <Field label="Focus minutes">
                <Input name="focus" type="number" required min="1" max="180" defaultValue={state.focusMinutes} />
              </Field>
              <Field label="Break minutes">
                <Input name="rest" type="number" required min="1" max="90" defaultValue={state.breakMinutes} />
              </Field>
            </div>
          </SaveForm>
        </Modal>
      )}
    </div>
  )
}
