import type { Assessment, Course, GradeBand } from '@/types/domain'

export const DEFAULT_SCALE: GradeBand[] = [
  { letter: 'A', minPct: 90, points: 4 },
  { letter: 'A−', minPct: 85, points: 3.7 },
  { letter: 'B+', minPct: 80, points: 3.3 },
  { letter: 'B', minPct: 75, points: 3 },
  { letter: 'B−', minPct: 70, points: 2.7 },
  { letter: 'C+', minPct: 65, points: 2.3 },
  { letter: 'C', minPct: 60, points: 2 },
  { letter: 'D', minPct: 50, points: 1 },
  { letter: 'F', minPct: 0, points: 0 },
]

const EPSILON = 1e-9
export const validWeight = (weight: number) => Math.abs(weight - 100) <= EPSILON
export const formatNumber = (value: number, digits = 2) =>
  value.toLocaleString('en-US', { maximumFractionDigits: digits })

export function assessmentProgress(rows: Assessment[]) {
  let carry = 0
  let base = 0
  let weight = 0
  let finalWeight = 0
  let finalMax = 0
  let possible = 0
  const finals: Assessment[] = []

  for (const row of rows) {
    weight += row.weightPct
    const earned = row.max > 0 && row.earned !== null
      ? Math.min(1, Math.max(0, row.earned / row.max)) * row.weightPct
      : 0
    if (row.kind === 'carry') carry += earned
    base += earned
    possible += row.earned === null && row.max > 0 ? row.weightPct : earned
    if (row.kind === 'final' && row.earned === null && row.max > 0 && row.weightPct > 0) {
      finals.push(row)
      finalWeight += row.weightPct
      finalMax += row.max
    }
  }

  return { carry, base, weight, finalWeight, finalMax, finals, possible }
}

export function gradeFor(total: number, bands: GradeBand[]) {
  return bands.find(band => total + EPSILON >= band.minPct)
}

type Progress = ReturnType<typeof assessmentProgress>

export function finalTargets(progress: Progress, bands: GradeBand[]) {
  return bands.map(band => {
    const difference = band.minPct - progress.base
    const needed = difference <= EPSILON ? 0 : progress.finalWeight ? 100 * difference / progress.finalWeight : null
    const percent = needed !== null && Math.abs(needed - 100) <= EPSILON ? 100 : needed
    const raw = percent === null || !progress.finalMax ? null : percent * progress.finalMax / 100
    const status = percent === 0 ? 'Achieved' : percent === null || percent > 100 ? 'Unreachable'
      : percent > 85 + EPSILON ? 'High Push' : 'Achievable'
    return { ...band, percent, raw, status }
  })
}

export interface SimulationCourse {
  course: Pick<Course, 'id' | 'creditHours'>
  progress: Progress
}

export function projectGpa(courses: SimulationCourse[], scores: Record<string, number>, bands: GradeBand[], priorGpa: number, priorCredits: number) {
  let credits = 0
  let points = 0
  for (const { course, progress } of courses) {
    credits += course.creditHours
    const total = progress.base + (scores[course.id] ?? 0) * progress.finalWeight / 100
    points += (gradeFor(total, bands)?.points ?? 0) * course.creditHours
  }
  return {
    semester: credits > 0 ? points / credits : null,
    cumulative: credits + priorCredits > 0 ? (points + priorGpa * priorCredits) / (credits + priorCredits) : null,
  }
}

export function solveFinals(courses: SimulationCourse[], bands: GradeBand[], priorGpa: number, priorCredits: number, target: number) {
  const credits = courses.reduce((sum, row) => sum + row.course.creditHours, priorCredits)
  if (!credits || !courses.length) return null
  const required = target * credits - priorGpa * priorCredits
  // Each letter consumes a minimum exam percentage. Keep only combinations
  // that offer more quality points than every cheaper combination.
  type Choice = { quality: number; cost: number; scores: Record<string, number> }
  let frontier: Choice[] = [{ quality: 0, cost: 0, scores: {} }]
  for (const { course, progress } of courses) {
    const limits = new Set([0])
    for (const { percent } of finalTargets(progress, bands)) {
      if (percent !== null && percent <= 100) limits.add(percent)
    }
    const options = Array.from(limits, percent => {
      const total = progress.base + percent * progress.finalWeight / 100
      return { percent, quality: (gradeFor(total, bands)?.points ?? 0) * course.creditHours }
    })
    const combined = frontier.flatMap(choice => options.map(option => ({
      quality: choice.quality + option.quality,
      cost: choice.cost + option.percent,
      scores: { ...choice.scores, [course.id]: option.percent },
    })))
    combined.sort((a, b) => a.cost - b.cost || b.quality - a.quality)
    let best = -Infinity
    frontier = combined.filter(choice => {
      if (choice.quality <= best + EPSILON) return false
      best = choice.quality
      return true
    })
  }
  return frontier.find(choice => choice.quality + EPSILON >= required)?.scores ?? null
}

export function validateScale(bands: GradeBand[]) {
  if (!bands.length || bands.at(-1)?.minPct !== 0) return 'The last grade must start at 0%.'
  const letters = new Set<string>()
  for (const [index, band] of bands.entries()) {
    const letter = band.letter.trim().toUpperCase()
    if (!letter || letters.has(letter)) return 'Enter a unique letter for every grade.'
    letters.add(letter)
    if (!Number.isFinite(band.minPct) || band.minPct < 0 || band.minPct > 100 ||
      !Number.isFinite(band.points) || band.points < 0 || band.points > 4) return 'Use percentages from 0–100 and grade points from 0–4.'
    const above = bands[index - 1]
    if (above && (band.minPct >= above.minPct || band.points > above.points)) {
      return 'Enter grades from highest to lowest with unique thresholds.'
    }
  }
  return ''
}
