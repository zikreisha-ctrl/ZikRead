import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it } from 'vitest'
import { ZikReadDatabase } from '@/db/dexie'
import { outline } from './geometry'
import { PageInkHistory, redoPageInk, undoPageInk } from './ink-history'
import type { Annotation } from './model'

describe('per-page ink undo/redo and custom stroke persistence', () => {
  let database: ZikReadDatabase | undefined

  afterEach(async () => {
    await database?.delete()
    database = undefined
  })

  it('persists custom color, strokeWidth, and opacity and uses strokeWidth in outline()', async () => {
    database = new ZikReadDatabase(crypto.randomUUID())
    const thin: Annotation = {
      id: 'stroke-thin',
      docId: 'doc-1',
      page: 0,
      kind: 'pen',
      points: [[0.1, 0.1, 0.5], [0.4, 0.1, 0.5]],
      color: '#B4432F',
      strokeWidth: 4,
      opacity: 0.85,
    }
    const thick: Annotation = {
      id: 'stroke-thick',
      docId: 'doc-1',
      page: 0,
      kind: 'pen',
      points: [[0.1, 0.1, 0.5], [0.4, 0.1, 0.5]],
      color: '#3D6B59',
      strokeWidth: 24,
      opacity: 0.6,
    }
    await database.annotations.bulkAdd([thin, thick])
    const saved = await database.annotations.get('stroke-thin')
    expect(saved).toMatchObject({ color: '#B4432F', strokeWidth: 4, opacity: 0.85 })

    const thinPoly = outline(thin, 1.3)
    const thickPoly = outline(thick, 1.3)
    const spanY = (pts: [number, number, number?][]) =>
      Math.max(...pts.map(p => p[1])) - Math.min(...pts.map(p => p[1]))
    expect(spanY(thickPoly)).toBeGreaterThan(spanY(thinPoly) * 2)
  })

  it('undoes and redoes both drawn and erased strokes per page', async () => {
    database = new ZikReadDatabase(crypto.randomUUID())
    const history = new PageInkHistory()
    const a1: Annotation = {
      id: 'a1',
      docId: 'doc-1',
      page: 0,
      kind: 'pen',
      points: [[0.2, 0.2], [0.3, 0.3]],
      color: '#191817',
      strokeWidth: 6,
      opacity: 1,
    }
    const a2: Annotation = {
      id: 'a2',
      docId: 'doc-1',
      page: 1,
      kind: 'highlighter',
      points: [[0.2, 0.2], [0.5, 0.2]],
      color: '#EFD326',
      strokeWidth: 26,
      opacity: 0.43,
    }

    await database.annotations.bulkAdd([a1, a2])
    history.push(0, { kind: 'add', annotations: [a1] })
    history.push(1, { kind: 'add', annotations: [a2] })

    expect(history.canUndo(0)).toBe(true)
    expect(history.canRedo(0)).toBe(false)

    // Undo on page 0 only removes a1, leaving page 1 intact
    await undoPageInk(0, history, database)
    expect(await database.annotations.get('a1')).toBeUndefined()
    expect(await database.annotations.get('a2')).toBeDefined()
    expect(history.canUndo(0)).toBe(false)
    expect(history.canRedo(0)).toBe(true)

    // Redo on page 0 restores a1 with exact color/width/opacity
    await redoPageInk(0, history, database)
    expect(await database.annotations.get('a1')).toEqual(a1)
    expect(history.canUndo(0)).toBe(true)

    // Simulate erase on page 0, then undo erase and redo erase
    await database.annotations.bulkDelete(['a1'])
    history.push(0, { kind: 'erase', annotations: [a1] })
    expect(await database.annotations.get('a1')).toBeUndefined()

    await undoPageInk(0, history, database)
    expect(await database.annotations.get('a1')).toEqual(a1)

    await redoPageInk(0, history, database)
    expect(await database.annotations.get('a1')).toBeUndefined()
  })
})
