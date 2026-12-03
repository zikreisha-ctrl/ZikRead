export const entities = ['academic_years', 'semesters', 'courses', 'assessments'] as const
export type Entity = typeof entities[number]
export type DataRow = { id: string } & Record<string, unknown>
export type Stamp = { wall: number; logical: number; actor: string }
export type FieldChange = Stamp & {
  entity: Entity
  entity_id: string
  field: string
  value: unknown
  dirty: boolean
}
export type SyncEvent = { id: string; kind: 'review' | 'pomodoro'; payload: DataRow; pending: boolean }
export type InkEdit = { sequence?: number; docId: string; id: string; value: unknown }
export type SyncState = { key: string; owner?: string; stamp?: Stamp }
export const deleted = '$deleted'

export function compareStamp(a: Stamp, b: Stamp) {
  return a.wall - b.wall || a.logical - b.logical || (a.actor < b.actor ? -1 : a.actor > b.actor ? 1 : 0)
}

export function tick(actor: string, previous?: Stamp, now = Date.now()): Stamp {
  return previous && now <= previous.wall
    ? { actor, wall: previous.wall, logical: previous.logical + 1 }
    : { actor, wall: now, logical: 0 }
}

export function changedFields(entity: Entity, prior: DataRow | undefined, next: DataRow | undefined, stamp: Stamp): FieldChange[] {
  const entity_id = (next ?? prior)?.id
  if (!entity_id) return []
  const fields = next ? Object.keys(next).filter(key => key !== 'id' && !Object.is(next[key], prior?.[key])) : []
  if (!prior || !next) fields.push(deleted)
  return fields.map(field => ({
    entity, entity_id, field, ...stamp, dirty: true,
    value: field === deleted ? !next : next?.[field] ?? null,
  }))
}

export function eventUuid(kind: SyncEvent['kind'], key: string) {
  // Speech reviews use the attempt UUID with a prefix in the existing local log.
  const id = kind === 'review' ? key.replace(/^speech\//, '') : key
  return /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id) ? id : undefined
}
