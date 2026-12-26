export const minimumSpeed = 12
export const maximumSpeed = 140
export const minimumMultiplier = 0.25
export const maximumMultiplier = 3
export const adaptationCooldown = 1500
export const reversePause = 2500
const alpha = 0.25

const clampSpeed = (speed: number) => Math.max(minimumSpeed, Math.min(maximumSpeed, speed))
const clampMultiplier = (multiplier: number) =>
  Math.max(minimumMultiplier, Math.min(maximumMultiplier, Number.isFinite(multiplier) ? multiplier : 1))

export function baselineSpeed(density: number) {
  return clampSpeed(76 * 180 / (100 + Math.max(0, density)))
}

export interface ScrollFeedback {
  page: number
  destination: number
  kind: 'manual' | 'skip' | 'back' | 'navigation'
  velocity?: number
  scrollbar?: boolean
}

export class ScrollController {
  pausedUntil = 0
  private lastAdapted = -Infinity
  private speeds = new Map<number, number>()
  private multiplier = 1

  get speedMultiplier() {
    return this.multiplier
  }

  setSpeedMultiplier(multiplier: number) {
    this.multiplier = Math.round(clampMultiplier(multiplier) * 100) / 100
    return this.multiplier
  }

  seed(page: number, speed: number) {
    if (Number.isFinite(speed)) this.speeds.set(page, clampSpeed(speed))
  }

  baseSpeed(page: number, density: number) {
    return this.speeds.get(page) ?? baselineSpeed(density)
  }

  speed(page: number, density: number) {
    const base = this.baseSpeed(page, density)
    if (this.multiplier === 1) return base
    return Math.max(4, Math.min(maximumSpeed * maximumMultiplier, base * this.multiplier))
  }

  feedback(event: ScrollFeedback, now: number, density: number) {
    if (event.kind === 'navigation' || event.scrollbar || Math.abs(event.destination - event.page) > 2) return
    const speed = this.baseSpeed(event.page, density)
    const backward = event.kind === 'back' || (event.velocity ?? 0) < 0
    if (backward) this.pausedUntil = Math.max(this.pausedUntil, now + reversePause)
    if (!backward && event.kind !== 'skip' && (event.velocity ?? 0) <= speed) return
    if (now - this.lastAdapted < adaptationCooldown) return
    const change = event.kind === 'manual'
      ? Math.min(24, backward ? Math.abs(event.velocity ?? 0) : (event.velocity ?? speed) - speed)
      : 24
    const target = speed + (backward ? -change : change)
    const next = clampSpeed(speed + alpha * (target - speed))
    this.speeds.set(event.page, next)
    this.lastAdapted = now
    return next
  }
}
