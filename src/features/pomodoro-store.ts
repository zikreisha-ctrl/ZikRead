import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { db, newId } from '@/db/dexie'

type Phase = 'focus' | 'break'
const timerKey = 'zikread-pomodoro'
let audio: AudioContext | undefined
let finishing = false

function prepareAudio() {
  try {
    audio ??= new AudioContext()
    if (audio.state === 'suspended') void audio.resume().catch(() => {})
  } catch { /* The timer still works without Web Audio. */ }
}

function chime() {
  if (!audio || audio.state !== 'running') return
  const context = audio
  for (const [index, frequency] of [523.25, 659.25, 783.99].entries()) {
    const start = context.currentTime + index * 0.14
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    oscillator.frequency.value = frequency
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(0.1, start + 0.04)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.3)
    oscillator.connect(gain).connect(context.destination)
    oscillator.start(start)
    oscillator.stop(start + 0.31)
  }
}

interface Timer {
  focusMinutes: number
  breakMinutes: number
  phase: Phase
  remainingMs: number
  deadline: number | null
  startedAt: number | null
  sessionId: string | null
  courseId: string | null
  sessionCourse: string | null
  muted: boolean
  error: string
  toggle: () => void
  reset: () => void
  configure: (focus: number, rest: number) => void
  setCourse: (id: string | null) => void
  setMuted: (muted: boolean) => void
  finish: () => Promise<void>
}

export const useTimer = create<Timer>()(persist((set, get) => ({
  focusMinutes: 25, breakMinutes: 5, phase: 'focus', remainingMs: 1_500_000,
  deadline: null, startedAt: null, sessionId: null, courseId: null, sessionCourse: null,
  muted: false, error: '',
  toggle() {
    const state = get()
    if (!state.muted) prepareAudio()
    if (state.deadline !== null) {
      const left = state.deadline - Date.now()
      if (left <= 0) void state.finish()
      else set({ remainingMs: left, deadline: null })
    } else {
      const now = Date.now()
      set({
        deadline: now + state.remainingMs, startedAt: state.startedAt ?? now,
        sessionId: state.sessionId ?? newId(), sessionCourse: state.sessionId ? state.sessionCourse : state.courseId,
      })
    }
  },
  reset() {
    const { phase, focusMinutes, breakMinutes } = get()
    set({ deadline: null, startedAt: null, sessionId: null, sessionCourse: null, error: '',
      remainingMs: (phase === 'focus' ? focusMinutes : breakMinutes) * 60_000 })
  },
  configure(focus, rest) {
    set({ focusMinutes: focus, breakMinutes: rest, phase: 'focus', remainingMs: focus * 60_000,
      deadline: null, startedAt: null, sessionId: null, sessionCourse: null, error: '' })
  },
  setCourse: id => set({ courseId: id }),
  setMuted(muted) {
    if (!muted) prepareAudio()
    set({ muted })
  },
  async finish() {
    const state = get()
    const { deadline, startedAt, sessionId, phase } = state
    if (finishing || deadline === null || Date.now() < deadline || !sessionId || startedAt === null) return
    finishing = true
    try {
      const complete = async () => {
        if (get().deadline !== deadline || get().sessionId !== sessionId) return
        if (phase === 'focus') await db.logFocus({
          id: sessionId, courseId: state.sessionCourse, startedAt, completedAt: deadline, focusSeconds: state.focusMinutes * 60,
        })
        if (get().deadline !== deadline || get().sessionId !== sessionId) return
        if (!get().muted && Date.now() - deadline < 5000) chime()
        set({
          phase: phase === 'focus' ? 'break' : 'focus',
          remainingMs: (phase === 'focus' ? state.breakMinutes : state.focusMinutes) * 60_000,
          deadline: null, startedAt: null, sessionId: null, sessionCourse: null, error: '',
        })
      }
      if (navigator.locks) await navigator.locks.request(timerKey, async () => {
        await useTimer.persist.rehydrate()
        await complete()
      })
      else await complete()
    } catch {
      set({ error: 'The completed session could not be saved. Retrying…' })
    } finally {
      finishing = false
    }
  },
}), {
  name: timerKey,
  partialize: ({ error: _error, ...state }) => state,
}))

export const formatTimer = (milliseconds: number) => {
  const seconds = Math.max(0, Math.ceil(milliseconds / 1000))
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}

export function watchTimer() {
  const tick = () => void useTimer.getState().finish()
  const sync = (event: StorageEvent) => {
    if (event.key === timerKey) void useTimer.persist.rehydrate()
  }
  const interval = window.setInterval(tick, 400)
  window.addEventListener('storage', sync)
  document.addEventListener('visibilitychange', tick)
  tick()
  return () => {
    window.clearInterval(interval)
    window.removeEventListener('storage', sync)
    document.removeEventListener('visibilitychange', tick)
  }
}
