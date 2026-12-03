import { describe, expect, it } from 'vitest'
import type { Assessment } from '@/types/domain'
import { assessmentProgress, DEFAULT_SCALE, finalTargets, gradeFor, projectGpa, solveFinals, validWeight, validateScale } from './grades'

const row = (fields: Partial<Assessment>): Assessment =>
  ({ id: 'row', courseId: 'course', name: 'Exam', kind: 'carry', earned: null, max: 100, weightPct: 0, ...fields })

const progress = (carry: number, finalWeight: number) => assessmentProgress([
  row({ earned: carry, max: 100 - finalWeight, weightPct: 100 - finalWeight }),
  row({ kind: 'final', weightPct: finalWeight }),
])

describe('marks and grade boundaries', () => {
  it('keeps zero denominators finite and reports unreachable grades with no usable final', () => {
    const marks = assessmentProgress([row({ earned: 0, max: 0, weightPct: 60 }), row({ kind: 'final', max: 0, weightPct: 40 })])
    expect(marks).toMatchObject({ carry: 0, base: 0, possible: 0, finalWeight: 0, finalMax: 0, weight: 100 })
    expect(finalTargets(marks, DEFAULT_SCALE)[0]).toMatchObject({ percent: null, raw: null, status: 'Unreachable' })
    expect(finalTargets(marks, DEFAULT_SCALE).at(-1)).toMatchObject({ percent: 0, raw: null, status: 'Achieved' })
    expect(projectGpa([], {}, DEFAULT_SCALE, 3.25, 0)).toEqual({ semester: null, cumulative: null })
    expect(projectGpa([], {}, DEFAULT_SCALE, 3.25, 12)).toEqual({ semester: null, cumulative: 3.25 })
  })

  it('calculates weighted carry marks and handles multiple remaining finals', () => {
    const marks = assessmentProgress([
      row({ earned: 23, max: 30, weightPct: 60 }),
      row({ kind: 'final', max: 20, weightPct: 10 }),
      row({ kind: 'final', max: 60, weightPct: 30 }),
    ])
    expect(marks.carry).toBeCloseTo(46)
    expect(marks.possible).toBeCloseTo(86)
    expect(finalTargets(marks, DEFAULT_SCALE)[1]).toMatchObject({ percent: 97.5, raw: 78, status: 'High Push' })
  })

  it('includes the threshold in the higher grade and distinguishes exact 85% and 100%', () => {
    expect(gradeFor(89.999, DEFAULT_SCALE)?.letter).toBe('A−')
    expect(gradeFor(90, DEFAULT_SCALE)?.letter).toBe('A')
    expect(finalTargets(progress(56, 40), DEFAULT_SCALE)[0]).toMatchObject({ percent: 85, status: 'Achievable' })
    expect(finalTargets(progress(50, 40), DEFAULT_SCALE)[0]).toMatchObject({ percent: 100, status: 'High Push' })
    expect(finalTargets(progress(49.99, 40), DEFAULT_SCALE)[0].status).toBe('Unreachable')
    expect(validWeight(33.3 + 33.3 + 33.4)).toBe(true)
    expect(validWeight(99.99)).toBe(false)
  })

  it('holds previously graded finals fixed and validates edited grade scales', () => {
    const marks = assessmentProgress([row({ weightPct: 60, earned: 52, max: 60 }), row({ kind: 'final', weightPct: 40, earned: 38, max: 40 })])
    expect(finalTargets(marks, DEFAULT_SCALE)[0].status).toBe('Achieved')
    expect(validateScale(DEFAULT_SCALE)).toBe('')
    expect(validateScale([{ letter: 'A', minPct: 90, points: 4 }])).toContain('0%')
    expect(validateScale([{ letter: 'A', minPct: 90, points: 2 }, { letter: 'B', minPct: 0, points: 3 }])).toContain('highest')
  })
})

describe('CGPA solver', () => {
  const courses = [
    { course: { id: 'a', creditHours: 3 }, progress: progress(59, 40) },
    { course: { id: 'b', creditHours: 1 }, progress: progress(45, 40) },
  ]

  it('minimizes the combined finals cost across weighted courses with prior credits', () => {
    const scores = solveFinals(courses, DEFAULT_SCALE, 3, 4, 3.25)
    expect(scores).toEqual({ a: 77.5, b: 37.5 })
    expect(projectGpa(courses, scores!, DEFAULT_SCALE, 3, 4)).toEqual({ semester: 3.5, cumulative: 3.25 })

    const a = finalTargets(courses[0].progress, DEFAULT_SCALE).flatMap(result => result.percent !== null && result.percent <= 100 ? [result.percent] : [])
    const b = finalTargets(courses[1].progress, DEFAULT_SCALE).flatMap(result => result.percent !== null && result.percent <= 100 ? [result.percent] : [])
    for (const first of a) for (const second of b) {
      if (first + second < 115) expect(projectGpa(courses, { a: first, b: second }, DEFAULT_SCALE, 3, 4).cumulative).toBeLessThan(3.25)
    }
  })

  it('returns full-precision threshold scores, zeroes for secured targets, and null when impossible', () => {
    const single = [{ course: { id: 'x', creditHours: 3 }, progress: progress(47, 57) }]
    // Clamp the carry component to its 43% maximum in this model.
    expect(solveFinals(single, DEFAULT_SCALE, 0, 0, 4)?.x).toBeCloseTo(47 / 57 * 100, 12)
    expect(solveFinals(courses, DEFAULT_SCALE, 0, 0, 0)).toEqual({ a: 0, b: 0 })
    expect(solveFinals(courses, DEFAULT_SCALE, 2, 30, 3.5)).toBeNull()
    expect(solveFinals([], DEFAULT_SCALE, 0, 0, 3)).toBeNull()
  })
})
