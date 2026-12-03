import Dexie, { type Table } from 'dexie'
import * as Y from 'yjs'
import { db } from '@/db/dexie'
import type { Annotation } from '@/features/documents/model'
import { supabase } from './client'
import { documentKey, editInk, mergeSnapshot, openNotes } from './crdt'
import { remoteWrites } from './journal'
import { compareStamp, deleted, entities, type DataRow, type FieldChange, type SyncEvent } from './state'

type Client = NonNullable<typeof supabase>
type Snapshot = { document_key: string; revision: string; state: string; state_vector: string }
const batchSize = 100

export function base64(bytes: Uint8Array) {
  let raw = ''
  for (let i = 0; i < bytes.length; i += 16384) raw += String.fromCharCode(...bytes.subarray(i, i + 16384))
  return btoa(raw)
}

function unbase64(value: string) {
  return Uint8Array.from(atob(value), char => char.charCodeAt(0))
}

async function readAll<T>(page: (start: number, end: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const rows: T[] = []
  for (let start = 0; ; start += batchSize) {
    const { data, error } = await page(start, start + batchSize - 1)
    if (error) throw new Error(error.message)
    if (!data?.length) break
    rows.push(...data)
    if (data.length < batchSize) break
  }
  return rows
}

async function syncFields(client: Client, owner: string) {
  const pending = await db.sync_fields.filter(row => row.dirty).toArray()
  for (let index = 0; index < pending.length; index += batchSize) {
    const chunk = pending.slice(index, index + batchSize)
    const { error } = await client.rpc('zikread_merge_fields', { owner, changes: chunk.map(({ dirty: _, ...change }) => change) })
    if (error) throw new Error(error.message)
  }
  const received = await readAll<Omit<FieldChange, 'dirty'>>((start, end) => client.from('zikread_fields')
    .select('entity,entity_id,field,value,wall,logical,actor').eq('user_id', owner)
    .order('entity').order('entity_id').order('field').range(start, end))

  await db.transaction('rw', [db.sync_fields, db.sync_state, ...entities.map(name => db.table(name))], async () => {
    remoteWrites.add(Dexie.currentTransaction!.idbtrans)
    let latest = (await db.sync_state.get('clock'))?.stamp
    const changed = new Map<string, { entity: FieldChange['entity']; id: string }>()
    for (const row of received) {
      const local = await db.sync_fields.get([row.entity, row.entity_id, row.field])
      const order = local ? compareStamp(row, local) : 1
      if (order > 0) changed.set(JSON.stringify([row.entity, row.entity_id]), { entity: row.entity, id: row.entity_id })
      if (order > 0 || (order === 0 && local?.dirty)) await db.sync_fields.put({ ...row, dirty: false })
      if (!latest || compareStamp(row, latest) > 0) latest = { wall: row.wall, logical: row.logical, actor: row.actor }
    }
    if (latest) await db.sync_state.put({ key: 'clock', stamp: latest })
    for (const { entity, id } of changed.values()) {
      const fields = await db.sync_fields.where('[entity+entity_id+field]')
        .between([entity, id, Dexie.minKey], [entity, id, Dexie.maxKey], true, true).toArray()
      const table: Table<DataRow, string> = db.table(entity)
      if (fields.some(row => row.field === deleted && row.value === true)) {
        await table.delete(id)
      } else {
        const item = Object.fromEntries(fields.filter(row => row.field !== deleted).map(row => [row.field, row.value]))
        await table.put({ ...item, id })
      }
    }
  })
}

async function syncEvents(client: Client, owner: string) {
  const pending = await db.sync_events.filter(row => row.pending).toArray()
  for (let index = 0; index < pending.length; index += batchSize) {
    const rows = pending.slice(index, index + batchSize).map(row => ({
      user_id: owner, event_id: row.id, kind: row.kind, payload: row.payload,
    }))
    const { error } = await client.from('zikread_events').upsert(rows, {
      onConflict: 'user_id,event_id', ignoreDuplicates: true,
    })
    if (error) throw new Error(error.message)
  }
  const received = await readAll<{ event_id: string; kind: SyncEvent['kind']; payload: DataRow }>((start, end) =>
    client.from('zikread_events').select('event_id,kind,payload').eq('user_id', owner).order('event_id').range(start, end))

  await db.transaction('rw', [db.sync_events, db.pomodoro_sessions, db.srs_review_logs], async () => {
    remoteWrites.add(Dexie.currentTransaction!.idbtrans)
    for (const row of received) {
      const existing = await db.sync_events.get(row.event_id)
      if (!existing) {
        const table: Table<DataRow, string> = db.table(row.kind === 'review' ? 'srs_review_logs' : 'pomodoro_sessions')
        if (!await table.get(row.payload.id)) await table.add(row.payload)
      }
      if (!existing || existing.pending) {
        await db.sync_events.put({ id: row.event_id, kind: row.kind, payload: row.payload, pending: false })
      }
    }
  })
}

async function syncDoc(client: Client, owner: string, key: string, doc: Y.Doc) {
  for (let attempt = 0; attempt < 6; attempt++) {
    const { data, error } = await client.from('zikread_crdt').select('document_key,revision,state,state_vector')
      .eq('user_id', owner).eq('document_key', key).maybeSingle<Snapshot>()
    if (error) throw new Error(error.message)
    if (data) {
      const { changed } = mergeSnapshot(doc, unbase64(data.state), unbase64(data.state_vector))
      if (!changed) return
    }
    const state = Y.encodeStateAsUpdate(doc)
    if (!data && state.length === 2) return
    const record = {
      user_id: owner, document_key: key, revision: crypto.randomUUID(),
      state: base64(state), state_vector: base64(Y.encodeStateVector(doc)),
    }
    if (!data) {
      const result = await client.from('zikread_crdt').insert(record)
      if (result.error?.code === '23505') continue
      if (result.error) throw new Error(result.error.message)
      return
    }
    const result = await client.from('zikread_crdt').update(record).eq('user_id', owner).eq('document_key', key)
      .eq('revision', data.revision).select('revision')
    if (result.error) throw new Error(result.error.message)
    if (result.data?.length) return
  }
  throw new Error('This document changed on another device. Sync will retry.')
}

async function persistInk(key: string, ids: string[], doc: Y.Doc) {
  await db.transaction('rw', [db.sync_ink_docs, db.sync_ink, db.annotations], async () => {
    remoteWrites.add(Dexie.currentTransaction!.idbtrans)
    const queued = await db.sync_ink.where('docId').anyOf(ids).sortBy('sequence')
    editInk(doc, queued)
    const marks = doc.getMap<Omit<Annotation, 'docId'> | null>('strokes')
    const existing = await db.annotations.filter(mark => ids.includes(mark.docId)).toArray()
    await db.annotations.bulkDelete(existing.filter(row => marks.has(row.id) && !marks.get(row.id)).map(row => row.id))
    const known = new Set(existing.map(row => row.id))
    await db.annotations.bulkPut([...marks.values()].flatMap(mark =>
      mark && !known.has(mark.id) ? [{ ...mark, docId: ids[0] } as Annotation] : []))
    await db.sync_ink_docs.put({ key, update: Y.encodeStateAsUpdate(doc), vector: Y.encodeStateVector(doc) })
    await db.sync_ink.bulkDelete(queued.map(row => row.sequence!))
  })
}

async function syncDocuments(client: Client, owner: string) {
  const docs = new Map<string, string[]>()
  for (const record of await db.documents.toArray()) {
    const key = await documentKey(record)
    const ids = docs.get(key) ?? []
    ids.push(record.id)
    docs.set(key, ids)
  }
  const notes = await db.sync_notes.toArray()
  const pendingNotes = new Map(notes.map(row => [row.key, row.dirty]))
  const noteKeys = new Set([...pendingNotes.keys(), ...docs.keys(), 'workspace'])
  for (const key of noteKeys) {
    const note = openNotes(key)
    try {
      await note.ready
      await syncDoc(client, owner, 'note:' + key, note.doc)
      if (pendingNotes.get(key)) {
        await db.transaction('rw', db.sync_notes, async () => {
          const marker = await db.sync_notes.get(key)
          if (marker?.dirty && marker.dirty === pendingNotes.get(key)) await db.sync_notes.put({ key })
        })
      }
    } finally {
      note.release()
    }
  }

  for (const [key, ids] of docs) {
    const ink = new Y.Doc()
    try {
      const cached = await db.sync_ink_docs.get(key)
      if (cached) Y.applyUpdate(ink, cached.update)
      await persistInk(key, ids, ink)
      await syncDoc(client, owner, 'ink:' + key, ink)
      await persistInk(key, ids, ink)
    } finally {
      ink.destroy()
    }
  }
}

export async function syncWorkspace(client: Client, owner: string) {
  return navigator.locks.request('zikread-cloud-sync', { ifAvailable: true }, async lock => {
    if (!lock) return false
    await db.transaction('rw', db.sync_state, async () => {
      const binding = await db.sync_state.get('account')
      if (binding && binding.owner !== owner) throw new Error('This browser workspace is linked to another account.')
      if (!binding) await db.sync_state.add({ key: 'account', owner })
    })
    await syncFields(client, owner)
    await syncEvents(client, owner)
    await syncDocuments(client, owner)
    return true
  })
}
