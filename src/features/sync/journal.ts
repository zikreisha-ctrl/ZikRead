import Dexie, { type DBCore, type DBCoreMutateRequest, type Transaction } from 'dexie'
import { changedFields, entities, tick, eventUuid, type DataRow, type Entity, type InkEdit, type SyncEvent, type SyncState } from './state'

const eventKinds = { pomodoro_sessions: 'pomodoro', srs_review_logs: 'review' } as const
const capture = new Set<string>([...entities, 'annotations', ...Object.keys(eventKinds)])
const journals = ['sync_state', 'sync_events', 'sync_fields', 'sync_ink']
export const remoteWrites = new WeakSet<object>()

export function installJournal(db: Dexie) {
  db.use({
    stack: 'dbcore', name: 'zikreadJournal',
    create(core: DBCore): DBCore {
      if (!core.schema.tables.some(table => table.name === 'sync_state')) return core
      let actor: string | undefined
      return {
        ...core,
        transaction(stores, mode, options) {
          const needsJournal = mode === 'readwrite' && stores.some(store => capture.has(store))
          return core.transaction(needsJournal ? [...new Set([...stores, ...journals])] : stores, mode, options)
        },
        table(name) {
          const table = core.table(name)
          if (!capture.has(name)) return table
          return {
            ...table,
            async mutate(req: DBCoreMutateRequest) {
              const { trans } = req
              if (remoteWrites.has(trans)) return table.mutate(req)
              const kind = eventKinds[name as keyof typeof eventKinds]
              if (kind && (req.type === 'delete' || req.type === 'deleteRange')) return table.mutate(req)
              const values: DataRow[] = req.type === 'add' || req.type === 'put' ? [...req.values] : []
              const keys = req.type === 'deleteRange'
                ? (await table.query({ trans, values: false, query: { index: table.schema.primaryKey, range: req.range } })).result
                : req.keys ?? values.map(row => row.id)
              const prior: (DataRow | undefined)[] = req.type === 'add' || kind ? [] :
                await table.getMany({ trans, keys, cache: 'clone' })
              const result = await table.mutate(req)

              const write = async (store: string, records: unknown[]) => {
                if (!records.length) return
                const journal = await core.table(store).mutate({ type: 'put', trans, values: records })
                if (journal.numFailures) {
                  trans.abort()
                  throw Object.values(journal.failures)[0]
                }
              }

              if (kind) {
                const events: SyncEvent[] = values.flatMap((payload, index) => {
                  const id = eventUuid(kind, payload.id)
                  return id && !result.failures[index] ? [{ id, kind, payload, pending: true }] : []
                })
                await write('sync_events', events)
              } else if (name === 'annotations') {
                const edits: InkEdit[] = keys.flatMap((id, index) => {
                  const row = values[index] ?? prior[index]
                  return row && !result.failures[index] ? [{ docId: String(row.docId), id, value: values[index] ?? null }] : []
                })
                await write('sync_ink', edits)
              } else {
                const state: SyncState | undefined = await core.table('sync_state').get({ trans, key: 'clock' })
                const stamp = tick(actor ??= crypto.randomUUID(), state?.stamp)
                const changes = keys.flatMap((_, index) => result.failures[index] ? [] :
                  changedFields(name as Entity, prior[index], values[index], stamp))
                if (changes.length) {
                  await write('sync_fields', changes)
                  await write('sync_state', [{ key: 'clock', stamp }])
                }
              }
              return result
            },
          }
        },
      }
    },
  })
}

export async function seedJournal(tx: Transaction) {
  const stamp = { wall: 0, logical: 0, actor: crypto.randomUUID() }
  for (const entity of entities) {
    const rows: DataRow[] = await tx.table(entity).toArray()
    await tx.table('sync_fields').bulkPut(rows.flatMap(row => changedFields(entity, undefined, row, stamp)))
  }
  for (const [table, kind] of Object.entries(eventKinds)) {
    const rows: DataRow[] = await tx.table(table).toArray()
    await tx.table('sync_events').bulkPut(rows.flatMap(payload => {
      const id = eventUuid(kind, payload.id)
      return id ? [{ id, kind, payload, pending: true }] : []
    }))
  }
  const ink: Array<DataRow & { docId: string }> = await tx.table('annotations').toArray()
  await tx.table('sync_ink').bulkAdd(ink.map(value => ({ docId: value.docId, id: value.id, value })))
}
