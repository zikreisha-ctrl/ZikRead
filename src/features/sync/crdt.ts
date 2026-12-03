import * as Y from 'yjs'
import { IndexeddbPersistence } from 'y-indexeddb'
import { db } from '@/db/dexie'
import { readBinary } from '@/storage/opfs'
import type { Annotation, DocumentRecord } from '@/features/documents/model'

export async function sha256(value: string | ArrayBuffer) {
  const digest = await crypto.subtle.digest('SHA-256', typeof value === 'string' ? new TextEncoder().encode(value) : value)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function documentKey(record: DocumentRecord) {
  if (record.syncKey) return record.syncKey
  const key = record.pdfKey ? await sha256(await (await readBinary(record.pdfKey)).arrayBuffer()) :
    await sha256(JSON.stringify(await Promise.all(record.pages.map(async page => {
      // The HTML references OPFS images by local keys. Use the image content instead.
      const html = document.createElement('template')
      html.innerHTML = page.html ?? ''
      for (const image of html.content.querySelectorAll<HTMLImageElement>('img[data-file]')) {
        image.dataset.file = await sha256(await (await readBinary(image.dataset.file!)).arrayBuffer())
      }
      const image = page.imageKey ? await sha256(await (await readBinary(page.imageKey)).arrayBuffer()) : null
      return [html.innerHTML, image]
    }))))
  await db.documents.update(record.id, { syncKey: key })
  return key
}

type NoteHandle = { doc: Y.Doc; ready: Promise<unknown>; release: () => void }
const cloudOrigin = Symbol('zikread-cloud')
const notes = new Map<string, { doc: Y.Doc; store: IndexeddbPersistence; users: number }>()

export function openNotes(key: string): NoteHandle {
  let handle = notes.get(key)
  if (!handle) {
    const doc = new Y.Doc()
    const store = new IndexeddbPersistence('zikread-note-' + key, doc)
    handle = { doc, store, users: 0 }
    doc.on('update', (_update, origin) => {
      if (origin === store || origin === cloudOrigin) return
      // Notes sync reads the document itself; this marker only reports local pending edits.
      void db.sync_notes.put({ key, dirty: crypto.randomUUID() }).catch(() => undefined)
    })
    notes.set(key, handle)
  }
  const entry = handle
  entry.users++
  return {
    doc: entry.doc,
    ready: entry.store.whenSynced,
    release() {
      if (--entry.users === 0) {
        notes.delete(key)
        entry.doc.destroy()
      }
    },
  }
}

export function editInk(doc: Y.Doc, edits: Array<{ id: string; value: unknown }>) {
  const strokes = doc.getMap<Omit<Annotation, 'docId'> | null>('strokes')
  doc.transact(() => {
    for (const edit of edits) {
      if (edit.value) {
        const { docId: _, ...stroke } = edit.value as Annotation
        strokes.set(edit.id, stroke)
      } else {
        strokes.set(edit.id, null)
      }
    }
  })
}

export function mergeSnapshot(doc: Y.Doc, remote: Uint8Array, vector: Uint8Array) {
  Y.applyUpdate(doc, remote, cloudOrigin)
  const delta = Y.encodeStateAsUpdate(doc, vector)
  const server = new Y.Doc()
  try {
    Y.applyUpdate(server, remote)
    Y.applyUpdate(server, delta)
    const combined = Y.encodeStateAsUpdate(server)
    return { changed: !sameBytes(combined, remote) }
  } finally {
    server.destroy()
  }
}

export function sameBytes(a: Uint8Array, b: Uint8Array) {
  return a.length === b.length && a.every((byte, index) => byte === b[index])
}
