import { describe, expect, it } from 'vitest'
import { PageInkIndex, rectangle } from './geometry'
import type { Annotation, Point } from './model'

const stroke = (id: string, points: Point[]): Annotation => ({ id, points, kind: 'pen', docId: 'test', page: 0 })

describe('page ink index', () => {
  it('finds a single stroke amid over 2,000 strokes and removes it from the index', () => {
    const index = new PageInkIndex(1.3)
    const marks = Array.from({ length: 2400 }, (_, i) => {
      const x = (i % 48) * 0.02 + 0.01
      const y = Math.floor(i / 48) * 0.019 + 0.01
      return stroke(String(i), [[x, y], [x + 0.004, y + 0.001]])
    })
    index.sync(marks)
    const points = (marks[400] as Extract<Annotation, { points: Point[] }>).points
    const [x, y] = points[0]
    expect(index.erase([x, y - 0.006], [x, y + 0.006], 0.007).map(item => item.id)).toEqual(['400'])
    index.sync(marks.filter(item => item.id !== '400'))
    expect(index.erase([x, y], [x, y], 0.007)).toEqual([])
  })

  it('uses outline intersection within bounding-box candidates', () => {
    const index = new PageInkIndex(1)
    index.sync([stroke('diagonal', [[0.1, 0.1], [0.25, 0.25], [0.4, 0.4], [0.7, 0.7], [0.8, 0.8]])])
    expect(index.select(rectangle({ minX: 0.1, minY: 0.6, maxX: 0.2, maxY: 0.7 }))).toEqual([])
    expect(index.select(rectangle({ minX: 0.39, minY: 0.39, maxX: 0.42, maxY: 0.42 }))).toHaveLength(1)
  })
})
