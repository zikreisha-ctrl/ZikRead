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
  const running = useTimer(state => state.deadline !== null)
  const toggle = useTimer(state => state.toggle)
  const reset = useTimer(state => state.reset)
  const left = useRemaining()
  return <div className="mini-timer" aria-label="Mini Pomodoro timer">
    <button type="button" className="mini-toggle" onClick={toggle} aria-label={running ? 'Pause mini Pomodoro' : 'Start mini Pomodoro'}>
      {running ? <Pause size={13} /> : <Play size={13} />}<span>{formatTimer(left)}</span>
    </button>
    <IconButton icon={RotateCcw} label="Reset mini Pomodoro" onClick={reset} />
  </div>
}

export function Pomodoro({ courses, sessions }: { courses: Course[]; sessions: PomodoroSession[] }) {
  const state = useTimer()
  const left = useRemaining()
  const [custom, setCustom] = useState(false)
  const length = state.phase === 'focus' ? state.focusMinutes : state.breakMinutes
  const completion = Math.max(0, 100 - left / (length * 600))
  const active = state.sessionId !== null
  const tagged = courses.find(course => course.id === (active ? state.sessionCourse : state.courseId))
  const running = state.deadline !== null

  return <div className="focus-layout">
    <section className="panel focus-panel">
      <div className="section-head"><div><h2>Pomodoro timer</h2><p>Choose a focus interval and take a break when it ends.</p></div>
        <IconButton icon={state.muted ? VolumeX : Volume2} label={state.muted ? 'Unmute completion chime' : 'Mute completion chime'} onClick={() => state.setMuted(!state.muted)} /></div>
      <div className="timer-presets">
        <Button variant={state.focusMinutes === 25 && state.breakMinutes === 5 ? 'default' : 'outline'} disabled={active} onClick={() => state.configure(25, 5)}>25 / 5</Button>
        <Button variant={state.focusMinutes === 50 && state.breakMinutes === 10 ? 'default' : 'outline'} disabled={active} onClick={() => state.configure(50, 10)}>50 / 10</Button>
        <Button variant="outline" disabled={active} onClick={() => setCustom(true)}><Settings2 />Custom</Button>
      </div>
      <div className="focus-clock" style={{ '--completion': `${completion}%` } as React.CSSProperties}>
        <div><span>{state.phase === 'focus' ? 'Focus time' : 'Break time'}</span><strong>{formatTimer(left)}</strong></div>
      </div>
      <div className="focus-actions">
        <Button size="lg" onClick={state.toggle}>{running ? <Pause /> : <Play />}{running ? 'Pause' : active ? 'Resume' : 'Start'}</Button>
        <Button size="lg" variant="outline" onClick={state.reset}><RotateCcw />Reset</Button>
      </div>
      <Field label="Tag a course"><Select value={tagged?.id ?? ''} disabled={active} onChange={e => state.setCourse(e.target.value || null)}>
        <option value="">No course</option>{courses.map(course => <option key={course.id} value={course.id}>{course.code} · {course.name}</option>)}
      </Select></Field>
      {state.error && <Notice>{state.error}</Notice>}
    </section>
    <section className="panel focus-history">
      <div className="section-head"><div><h2>Focus history</h2><p>Completed focus intervals saved on this device.</p></div></div>
      {!sessions.length && <div className="empty"><span className="stat-icon"><Timer size={20} /></span><h3>No completed sessions</h3><p>Your first focus session will appear here.</p></div>}
      {[...sessions].sort((a, b) => b.completedAt - a.completedAt).map(session => <div className="history-row" key={session.id}>
        <span className="stat-icon"><Check size={17} /></span>
        <div><strong>{courses.find(course => course.id === session.courseId)?.code ?? 'Focus session'}</strong>
          <small>{new Date(session.completedAt).toLocaleString()}</small></div>
        <span><Clock3 size={14} />{session.focusSeconds / 60} min</span>
      </div>)}
    </section>
    {custom && <Modal title="Custom Pomodoro" description="Set your focus and break durations." close={() => setCustom(false)}>
      <SaveForm close={() => setCustom(false)} onSave={async data => state.configure(Number(data.get('focus')), Number(data.get('rest')))}>
        <div className="input-grid">
          <Field label="Focus minutes"><Input name="focus" type="number" required min="1" max="180" defaultValue={state.focusMinutes} /></Field>
          <Field label="Break minutes"><Input name="rest" type="number" required min="1" max="90" defaultValue={state.breakMinutes} /></Field>
        </div>
      </SaveForm>
    </Modal>}
  </div>
}
