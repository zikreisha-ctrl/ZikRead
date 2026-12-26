import RBush, { type BBox } from 'rbush'
import { getStroke } from 'perfect-freehand'
import type { Annotation, Point } from './model'

export const inkWidth = 1000
export const inkColor = '#214db7'
export const highlightColor = '#efd326'
export const highlightOpacity = 0.43

export function bounds(points: Point[], padding = 0): BBox {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  for (const [x, y] of points) {
    box.minX = Math.min(box.minX, x - padding)
    box.minY = Math.min(box.minY, y - padding)
    box.maxX = Math.max(box.maxX, x + padding)
    box.maxY = Math.max(box.maxY, y + padding)
  }
  return box
}

export function rectangle({ minX, minY, maxX, maxY }: BBox): Point[] {
  return [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]]
}

export function outline(annotation: Annotation, aspect: number, last = true): Point[] {
  if (annotation.kind === 'text') {
    const [x, y] = annotation.at
    return rectangle({
      minX: x, minY: y,
      maxX: Math.min(1, x + 0.34), maxY: Math.min(1, y + annotation.text.split('\n').length * 0.025 / aspect),
    })
  }
  const height = inkWidth * aspect
  const defaultSize = annotation.kind === 'highlighter' ? 26 : 6
  const size = typeof annotation.strokeWidth === 'number' && Number.isFinite(annotation.strokeWidth)
    ? Math.max(1, Math.min(80, annotation.strokeWidth))
    : defaultSize
  return getStroke(annotation.points.map(([x, y, pressure]) => [x * inkWidth, y * height, pressure ?? 0.5]), {
    size,
    thinning: annotation.kind === 'highlighter' ? 0.25 : 0.7,
    simulatePressure: false,
    last,
  }).map(([x, y]) => [x / inkWidth, y / height])
}

export function contains(polygon: Point[], [x, y]: Point) {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [a, b] = polygon[i]
    const [c, d] = polygon[j]
    if ((b > y) !== (d > y) && x < (c - a) * (y - b) / (d - b) + a) inside = !inside
  }
  return inside
}

function crosses(a: Point, b: Point, c: Point, d: Point) {
  const cross = (p: Point, q: Point, r: Point) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])
  const overlapping = [0, 1].every(i =>
    Math.min(a[i]!, b[i]!) <= Math.max(c[i]!, d[i]!) && Math.min(c[i]!, d[i]!) <= Math.max(a[i]!, b[i]!))
  return overlapping && cross(a, b, c) * cross(a, b, d) <= 0 && cross(c, d, a) * cross(c, d, b) <= 0
}

export function polygonsIntersect(a: Point[], b: Point[]) {
  if (!a.length || !b.length) return false
  return contains(a, b[0]) || contains(b, a[0]) ||
    a.some((point, i) => b.some((other, j) => crosses(point, a[(i + 1) % a.length], other, b[(j + 1) % b.length])))
}

interface InkEntry extends BBox {
  annotation: Annotation
  polygon: Point[]
}

export class PageInkIndex {
  private tree = new RBush<InkEntry>()
  private entries = new Map<string, InkEntry>()

  constructor(private aspect: number) {}

  sync(annotations: Annotation[]) {
    const incoming = new Set(annotations.map(item => item.id))
    for (const [id, entry] of this.entries) {
      if (!incoming.has(id)) {
        this.tree.remove(entry)
        this.entries.delete(id)
      }
    }
    for (const annotation of annotations) {
      const previous = this.entries.get(annotation.id)
      // Ink marks are immutable. Each edit creates a new ID.
      if (previous) continue
      const polygon = outline(annotation, this.aspect)
      const entry = { ...bounds(polygon), annotation, polygon }
      this.entries.set(annotation.id, entry)
      this.tree.insert(entry)
    }
  }

  select(polygon: Point[]) {
    return this.tree.search(bounds(polygon))
      .filter(entry => polygonsIntersect(entry.polygon, polygon))
      .map(entry => entry.annotation)
  }

  erase(from: Point, to: Point, radius = 0.012) {
    const dx = to[0] - from[0]
    const dy = (to[1] - from[1]) * this.aspect
    const length = Math.hypot(dx, dy)
    if (length === 0) {
      return this.select(rectangle({
        minX: from[0] - radius, minY: from[1] - radius / this.aspect,
        maxX: from[0] + radius, maxY: from[1] + radius / this.aspect,
      }))
    }
    const ux = dx / length * radius
    const uy = dy / length * radius / this.aspect
    const nx = -dy / length * radius
    const ny = dx / length * radius / this.aspect
    return this.select([
      [from[0] - ux + nx, from[1] - uy + ny], [to[0] + ux + nx, to[1] + uy + ny],
      [to[0] + ux - nx, to[1] + uy - ny], [from[0] - ux - nx, from[1] - uy - ny],
    ])
  }
}
