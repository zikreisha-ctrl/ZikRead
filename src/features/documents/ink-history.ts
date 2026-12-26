import { db, type ZikReadDatabase } from '@/db/dexie'
import type { Annotation } from './model'

export interface InkStyle {
  color: string
  strokeWidth: number
  opacity: number
}

export type InkAction =
  | { kind: 'add'; annotations: Annotation[] }
  | { kind: 'erase'; annotations: Annotation[] }

const maxHistoryPerPage = 100

export class PageInkHistory {
  private stacks = new Map<number, { undo: InkAction[]; redo: InkAction[] }>()

  private bucket(page: number) {
    let entry = this.stacks.get(page)
    if (!entry) {
      entry = { undo: [], redo: [] }
      this.stacks.set(page, entry)
    }
    return entry
  }

  push(page: number, action: InkAction) {
    if (!action.annotations.length) return
    const entry = this.bucket(page)
    entry.undo.push(action)
    if (entry.undo.length > maxHistoryPerPage) entry.undo.shift()
    entry.redo = []
  }

  canUndo(page: number) {
    return (this.stacks.get(page)?.undo.length ?? 0) > 0
  }

  canRedo(page: number) {
    return (this.stacks.get(page)?.redo.length ?? 0) > 0
  }

  peekUndo(page: number) {
    return this.stacks.get(page)?.undo.at(-1)
  }

  popUndo(page: number) {
    const entry = this.stacks.get(page)
    const action = entry?.undo.pop()
    if (action && entry) entry.redo.push(action)
    return action
  }

  popRedo(page: number) {
    const entry = this.stacks.get(page)
    const action = entry?.redo.pop()
    if (action && entry) entry.undo.push(action)
    return action
  }

  /** Restores an action back onto the undo stack if persistence fails. */
  revertUndo(page: number, action: InkAction) {
    const entry = this.bucket(page)
    if (entry.redo.at(-1) === action) entry.redo.pop()
    entry.undo.push(action)
  }

  revertRedo(page: number, action: InkAction) {
    const entry = this.bucket(page)
    if (entry.undo.at(-1) === action) entry.undo.pop()
    entry.redo.push(action)
  }
}

export async function undoPageInk(page: number, history: PageInkHistory, database: ZikReadDatabase = db) {
  const action = history.popUndo(page)
  if (!action) return false
  try {
    if (action.kind === 'add') {
      await database.annotations.bulkDelete(action.annotations.map(item => item.id))
    } else {
      await database.annotations.bulkPut(action.annotations)
    }
    return true
  } catch (error) {
    history.revertUndo(page, action)
    throw error
  }
}

export async function redoPageInk(page: number, history: PageInkHistory, database: ZikReadDatabase = db) {
  const action = history.popRedo(page)
  if (!action) return false
  try {
    if (action.kind === 'add') {
      await database.annotations.bulkPut(action.annotations)
    } else {
      await database.annotations.bulkDelete(action.annotations.map(item => item.id))
    }
    return true
  } catch (error) {
    history.revertRedo(page, action)
    throw error
  }
}
