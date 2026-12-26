import { useEffect, useState, type CSSProperties } from 'react'
import {
  Check,
  Clock,
  Pause,
  Play,
  ArrowCounterClockwise,
  SlidersHorizontal,
  SpeakerHigh,
  SpeakerSlash,
  Timer,
  X,
} from '@phosphor-icons/react'
import { Field, IconButton, Modal, Notice, SaveForm, Select } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { Course, PomodoroSession } from '@/types/domain'
import { formatTimer, useTimer } from './pomodoro-store'

export function useRemaining() {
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

export function MiniTimer({ onOpenPanel, panelOpen }: { onOpenPanel?: () => void; panelOpen?: boolean }) {
  const active = useTimer(state => state.sessionId !== null || state.deadline !== null)
  const running = useTimer(state => state.deadline !== null)
  const phase = useTimer(state => state.phase)
  const left = useRemaining()

  if (!onOpenPanel && !active) return null

  return (
    <button
      type="button"
      className="mini-timer-text"
      data-active={active || panelOpen ? 'true' : undefined}
      data-running={running ? 'true' : undefined}
      aria-expanded={onOpenPanel ? panelOpen : undefined}
      aria-label={active ? `Focus timer ${formatTimer(left)}, ${running ? 'running' : 'paused'}` : 'Open focus timer'}
      title={active ? `${phase === 'focus' ? 'Focus' : 'Break'} · ${formatTimer(left)}` : 'Focus timer'}
      onClick={onOpenPanel}
    >
      <Timer size={15} weight={running || panelOpen ? 'fill' : 'bold'} aria-hidden="true" />
      <span>{active ? formatTimer(left) : 'Focus'}</span>
    </button>
  )
}

export function FocusTimerPanel({
  courses,
  sessions,
  onClose,
  compact = false,
}: {
  courses: Course[]
  sessions: PomodoroSession[]
  onClose?: () => void
  compact?: boolean
}) {
  const state = useTimer()
  const left = useRemaining()
  const [custom, setCustom] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const length = state.phase === 'focus' ? state.focusMinutes : state.breakMinutes
  const completion = Math.max(0, Math.min(100, 100 - left / (length * 600)))
  const active = state.sessionId !== null
  const tagged = courses.find(course => course.id === (active ? state.sessionCourse : state.courseId))
  const running = state.deadline !== null

  const size = compact ? 158 : 220
  const center = size / 2
  const radius = compact ? 68 : 98
  const circumference = 2 * Math.PI * radius
  const dashOffset = circumference * (1 - completion / 100)

  const recentSessions = [...sessions].sort((a, b) => b.completedAt - a.completedAt).slice(0, 5)

  return (
    <div className={compact ? 'focus-panel-shell' : 'flex flex-col gap-5'}>
      <div className={compact ? 'focus-panel-card' : 'flex flex-col gap-5'}>
        <div className="focus-stagger-item flex items-center justify-between gap-2 border-b border-hairline pb-2.5" style={{ '--stagger': 0 } as CSSProperties}>
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="inline-flex size-8 items-center justify-center rounded-full bg-accent-subtle text-accent shrink-0">
              <Timer size={17} weight={running ? 'fill' : 'bold'} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-sm font-bold text-ink leading-tight">Focus timer</h2>
              <p className="text-xs text-ink-muted truncate">
                {state.phase === 'focus' ? 'Focus session' : 'Break time'}
                {tagged ? ` · ${tagged.code}` : ''}
              </p>
            </div>
          </div>
          <IconButton
            icon={state.muted ? SpeakerSlash : SpeakerHigh}
            label={state.muted ? 'Unmute completion chime' : 'Mute completion chime'}
            onClick={() => state.setMuted(!state.muted)}
          />
        </div>

        <div className="focus-stagger-item timer-presets" style={{ '--stagger': 1 } as CSSProperties}>
          <Button
            type="button"
            variant={state.focusMinutes === 25 && state.breakMinutes === 5 ? 'primary' : 'secondary'}
            size="sm"
            disabled={active}
            onClick={() => state.configure(25, 5)}
          >
            25 / 5
          </Button>
          <Button
            type="button"
            variant={state.focusMinutes === 50 && state.breakMinutes === 10 ? 'primary' : 'secondary'}
            size="sm"
            disabled={active}
            onClick={() => state.configure(50, 10)}
          >
            50 / 10
          </Button>
          <Button type="button" variant="secondary" size="sm" disabled={active} onClick={() => setCustom(true)}>
            <SlidersHorizontal size={14} weight="regular" aria-hidden="true" />
            Custom
          </Button>
        </div>

        <div
          className="focus-stagger-item focus-clock-wrap"
          data-running={running ? 'true' : undefined}
          style={{
            ...(compact ? { width: size, height: size, margin: '0.25rem auto' } : {}),
            '--stagger': 2,
          } as CSSProperties}
        >
          <svg
            width={size}
            height={size}
            viewBox={`0 0 ${size} ${size}`}
            className="absolute inset-0 -rotate-90"
            aria-hidden="true"
          >
            <defs>
              <linearGradient id={`pogo-focus-grad-${compact ? 'c' : 'f'}`} x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#9EE08E" />
                <stop offset="100%" stopColor="#24CCAA" />
              </linearGradient>
            </defs>
            <circle
              cx={center}
              cy={center}
              r={radius}
              fill="none"
              stroke="var(--hairline)"
              strokeWidth="6"
            />
            <circle
              cx={center}
              cy={center}
              r={radius}
              fill="none"
              stroke={`url(#pogo-focus-grad-${compact ? 'c' : 'f'})`}
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              className="focus-ring-stroke"
            />
          </svg>
          <div className="focus-clock-readout">
            <span>{state.phase === 'focus' ? 'Focus' : 'Break time'}</span>
            <strong style={compact ? { fontSize: '1.875rem' } : undefined}>{formatTimer(left)}</strong>
          </div>
        </div>

        <div className="focus-stagger-item focus-actions" style={{ '--stagger': 3 } as CSSProperties}>
          <Button type="button" size={compact ? 'md' : 'lg'} variant="primary" className="min-w-[124px]" onClick={state.toggle}>
            {running ? <Pause size={16} weight="fill" aria-hidden="true" /> : <Play size={16} weight="fill" aria-hidden="true" />}
            {running ? 'Pause' : active ? 'Resume' : 'Start'}
          </Button>
          <Button type="button" size={compact ? 'md' : 'lg'} variant="secondary" onClick={state.reset}>
            <ArrowCounterClockwise size={16} weight="regular" aria-hidden="true" />
            Reset
          </Button>
        </div>

        <div
          className={compact ? 'focus-stagger-item w-full' : 'mx-auto w-full max-w-[300px]'}
          style={{ '--stagger': 4 } as CSSProperties}
        >
          <Field label="Tag a course">
            <Select
              aria-label="Tag a course"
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

        {compact && recentSessions.length > 0 && (
          <div className="border-t border-hairline pt-2">
            <button
              type="button"
              className="flex w-full items-center justify-between py-1 text-xs font-medium text-ink-muted hover:text-ink"
              aria-expanded={showHistory}
              onClick={() => setShowHistory(v => !v)}
            >
              <span>Recent sessions ({sessions.length})</span>
              <span>{showHistory ? 'Hide' : 'Show'}</span>
            </button>
            {showHistory && (
              <div className="max-h-36 overflow-y-auto">
                {recentSessions.map(session => (
                  <div className="history-row py-1.5" key={session.id}>
                    <Check size={14} weight="bold" className="text-accent shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-medium text-ink">
                        {courses.find(course => course.id === session.courseId)?.code ?? 'Focus session'}
                      </div>
                    </div>
                    <span className="inline-flex items-center gap-1">
                      <Clock size={12} weight="regular" aria-hidden="true" />
                      {Math.round(session.focusSeconds / 60)} min
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {state.error && <Notice>{state.error}</Notice>}
      </div>

      {/* Pokémon GO floating circular bottom-center X close button */}
      {compact && onClose && (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            className="pogo-close-orb"
            aria-label="Close focus timer"
            title="Close focus timer"
            onClick={onClose}
          >
            <X size={20} weight="bold" aria-hidden="true" />
          </button>
        </div>
      )}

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

export function Pomodoro({ courses, sessions }: { courses: Course[]; sessions: PomodoroSession[] }) {
  return (
    <div className="focus-layout">
      <section className="pogo-card flex flex-col gap-5">
        <FocusTimerPanel courses={courses} sessions={sessions} />
      </section>

      <section className="pogo-card flex flex-col gap-3">
        <div className="section-head">
          <div>
            <h2>Completed sessions</h2>
            <p>Saved locally on this device.</p>
          </div>
        </div>
        {!sessions.length ? (
          <div className="empty">
            <Timer size={20} weight="regular" aria-hidden="true" />
            <h3>No completed sessions</h3>
            <p>Finished focus intervals appear here.</p>
          </div>
        ) : (
          <div>
            {[...sessions]
              .sort((a, b) => b.completedAt - a.completedAt)
              .map(session => (
                <div className="history-row" key={session.id}>
                  <Check size={16} weight="bold" className="text-accent shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-ink">
                      {courses.find(course => course.id === session.courseId)?.code ?? 'Focus session'}
                    </div>
                    <small>{new Date(session.completedAt).toLocaleString()}</small>
                  </div>
                  <span className="inline-flex items-center gap-1">
                    <Clock size={13} weight="regular" aria-hidden="true" />
                    {session.focusSeconds / 60} min
                  </span>
                </div>
              ))}
          </div>
        )}
      </section>
    </div>
  )
}
