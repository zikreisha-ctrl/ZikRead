import { describe, expect, it } from 'vitest'
import { baselineSpeed, ScrollController } from './scroll-control'

describe('adaptive scroll', () => {
  it('uses content density and smooths feedback with a 0.25 EMA and a 1.5s cooldown', () => {
    const controller = new ScrollController()
    expect(baselineSpeed(75)).toBeGreaterThan(baselineSpeed(400))
    controller.seed(1, 70)
    expect(controller.feedback({ page: 1, destination: 1, kind: 'manual', velocity: 55 }, 100, 100)).toBeUndefined()
    expect(controller.feedback({ page: 1, destination: 1, kind: 'manual', velocity: 180 }, 200, 100)).toBe(76)
    expect(controller.feedback({ page: 1, destination: 2, kind: 'skip' }, 1699, 100)).toBeUndefined()
    expect(controller.feedback({ page: 1, destination: 2, kind: 'skip' }, 1700, 100)).toBe(82)
  })

  it('clamps at both bounds and pauses on reverse feedback even during cooldown', () => {
    const controller = new ScrollController()
    controller.seed(0, 138)
    controller.seed(1, 14)
    expect(controller.feedback({ page: 0, destination: 1, kind: 'skip' }, 100, 10)).toBe(140)
    expect(controller.feedback({ page: 1, destination: 0, kind: 'back' }, 200, 10)).toBeUndefined()
    expect(controller.pausedUntil).toBe(2700)
    expect(controller.feedback({ page: 1, destination: 1, kind: 'manual', velocity: -40 }, 1600, 10)).toBe(12)
    expect(controller.pausedUntil).toBe(4100)
  })

  it('does not change speeds or consume cooldown after a jump or scrollbar scrub', () => {
    const controller = new ScrollController()
    controller.seed(5, 32)
    for (const feedback of [
      { page: 5, destination: 8, kind: 'manual', velocity: 200 },
      { page: 5, destination: 4, kind: 'manual', velocity: -200, scrollbar: true },
      { page: 5, destination: 3, kind: 'navigation' },
    ] as const) {
      expect(controller.feedback(feedback, 100, 200)).toBeUndefined()
    }
    expect(controller.pausedUntil).toBe(0)
    expect(controller.speed(5, 200)).toBe(32)
    expect(controller.feedback({ page: 5, destination: 6, kind: 'skip' }, 101, 200)).toBe(38)
  })

  it('scales velocity with setSpeedMultiplier while preserving per-page EMA speeds', () => {
    const controller = new ScrollController()
    controller.seed(2, 60)
    expect(controller.speedMultiplier).toBe(1)
    expect(controller.speed(2, 100)).toBe(60)

    controller.setSpeedMultiplier(0.5)
    expect(controller.speedMultiplier).toBe(0.5)
    expect(controller.speed(2, 100)).toBe(30)

    controller.setSpeedMultiplier(2.5)
    expect(controller.speed(2, 100)).toBe(150)

    // Clamps extreme multiplier inputs safely
    controller.setSpeedMultiplier(10)
    expect(controller.speedMultiplier).toBe(3)
    controller.setSpeedMultiplier(0.01)
    expect(controller.speedMultiplier).toBe(0.25)
  })
})
