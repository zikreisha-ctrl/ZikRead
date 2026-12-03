import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { ZikReadDatabase } from '@/db/dexie'
import { editInk, mergeSnapshot } from './crdt'
import { compareStamp, eventUuid, tick } from './state'

function exchange(target: Y.Doc, source: Y.Doc) {
  return mergeSnapshot(target, Y.encodeStateAsUpdate(source), Y.encodeStateVector(source))
}

describe('offline conflict resolution', () => {
  it('merges independent rich text edits and ink deletions in either order', () => {
    const baseline = new Y.Doc()
    const phone = new Y.Doc()
    const laptop = new Y.Doc()
    const initial = new Y.XmlElement('paragraph')
    const line = new Y.XmlText()
    initial.insert(0, [line])
    line.insert(0, 'Shared text')
    baseline.getXmlFragment('notes').insert(0, [initial])
    editInk(baseline, [{ id: 'old', value: { id: 'old', docId: 'source', kind: 'pen' } }])
    exchange(phone, baseline)
    exchange(laptop, baseline)

    const text = (doc: Y.Doc) => (doc.getXmlFragment('notes').get(0) as Y.XmlElement).get(0) as Y.XmlText
    text(phone).insert(0, 'Phone: ', { bold: {} })
    text(laptop).insert(11, ' + laptop')
    editInk(phone, [{ id: 'phone', value: { id: 'phone', docId: 'phone', kind: 'pen' } }, { id: 'old', value: null }])
    editInk(laptop, [{ id: 'laptop', value: { id: 'laptop', docId: 'laptop', kind: 'highlighter' } }])
    expect(exchange(phone, laptop).changed).toBe(true)
    expect(exchange(laptop, phone).changed).toBe(false)
    expect(text(phone).toString()).toContain('<bold>Phone: </bold>Shared text + laptop')
    expect(text(phone).toDelta()).toEqual(text(laptop).toDelta())
    expect(phone.getMap('strokes').toJSON()).toEqual(laptop.getMap('strokes').toJSON())
    expect(phone.getMap('strokes').get('old')).toBeNull()
    expect(phone.getMap('strokes').size).toBe(3)
    expect(exchange(phone, laptop).changed).toBe(false)
    for (const doc of [baseline, phone, laptop]) doc.destroy()
  })

  it('applies a deletion when both state vectors already match', () => {
    const a = new Y.Doc()
    const b = new Y.Doc()
    a.getText('notes').insert(0, 'deleted offline')
    exchange(b, a)
    a.getText('notes').delete(0, 7)
    expect(Y.encodeStateVector(a)).toEqual(Y.encodeStateVector(b))
    expect(exchange(a, b).changed).toBe(true)
    exchange(b, a)
    expect(b.getText('notes').toString()).toBe(' offline')
    a.destroy()
    b.destroy()
  })

  it('advances HLCs after a clock rollback and breaks ties deterministically', () => {
    const first = tick('a', undefined, 1000)
    const next = tick('a', first, 800)
    expect(next).toEqual({ wall: 1000, logical: 1, actor: 'a' })
    expect(compareStamp(next, first)).toBeGreaterThan(0)
    expect(compareStamp(next, { ...next, actor: 'b' })).toBeLessThan(0)
    const attempt = crypto.randomUUID()
    expect(eventUuid('review', 'speech/' + attempt)).toBe(attempt)
    expect(eventUuid('pomodoro', 'speech/' + attempt)).toBeUndefined()
  })

  it('journals only changed fields, keeps events idempotent, and rolls back queued writes', async () => {
    const db = new ZikReadDatabase('phase4-sync')
    try {
      await db.academic_years.add({ id: 'year', name: 'First year' })
      const name = await db.sync_fields.get(['academic_years', 'year', 'name'])
      expect(name?.value).toBe('First year')
      await db.academic_years.update('year', { name: 'First year' })
      expect(await db.sync_fields.get(['academic_years', 'year', 'name'])).toEqual(name)
      await db.academic_years.update('year', { name: 'New name' })
      const updated = await db.sync_fields.get(['academic_years', 'year', 'name'])
      expect(compareStamp(updated!, name!)).toBeGreaterThan(0)
      const session = { id: crypto.randomUUID(), courseId: null, startedAt: 1, completedAt: 2, focusSeconds: 1 }
      await db.logFocus(session)
      await db.logFocus(session)
      expect(await db.sync_events.toArray()).toEqual([{ id: session.id, kind: 'pomodoro', pending: true, payload: session }])
      await expect(db.transaction('rw', db.annotations, async () => {
        await db.annotations.add({ id: 'stroke', docId: 'doc', page: 0, kind: 'pen', points: [[.1, .1]] })
        throw new Error('rollback')
      })).rejects.toThrow('rollback')
      expect(await db.sync_ink.count()).toBe(0)
      await db.academic_years.delete('year')
      expect((await db.sync_fields.get(['academic_years', 'year', '$deleted']))?.value).toBe(true)
    } finally {
      await db.delete()
    }
  })
})
