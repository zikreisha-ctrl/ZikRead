import { useEffect, useState, type FormEvent } from 'react'
import type { Session } from '@supabase/supabase-js'
import { useLiveQuery } from 'dexie-react-hooks'
import { create } from 'zustand'
import { db } from '@/db/dexie'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Field, Notice } from '@/components/shared'
import { supabase } from './client'
import { syncWorkspace } from './engine'

type Status = { session: Session | null; online: boolean; running: boolean; last?: number; error?: string }
const useSyncStatus = create<Status>(() => ({ session: null, online: navigator.onLine, running: false }))
let run: Promise<void> | undefined

function syncNow() {
  const { session, online } = useSyncStatus.getState()
  if (!supabase || !session || !online || run) return run
  useSyncStatus.setState({ running: true, error: undefined })
  run = syncWorkspace(supabase, session.user.id)
    .then(synced => { if (synced) useSyncStatus.setState({ last: Date.now() }) })
    .catch(error => useSyncStatus.setState({ error: error instanceof Error ? error.message : 'Cloud sync failed.' }))
    .finally(() => { run = undefined; useSyncStatus.setState({ running: false }) })
  return run
}

export function watchSync() {
  if (!supabase) return
  const { data } = supabase.auth.onAuthStateChange((_event, session) => {
    useSyncStatus.setState({ session })
    if (session) setTimeout(syncNow, 0)
  })
  const connection = () => {
    useSyncStatus.setState({ online: navigator.onLine })
    if (navigator.onLine) void syncNow()
  }
  const timer = window.setInterval(syncNow, 15000)
  window.addEventListener('online', connection)
  window.addEventListener('offline', connection)
  return () => {
    data.subscription.unsubscribe()
    window.clearInterval(timer)
    window.removeEventListener('online', connection)
    window.removeEventListener('offline', connection)
  }
}

export function SyncSettings() {
  const { session, online, running, last, error } = useSyncStatus()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const pending = useLiveQuery(async () => ({
    fields: await db.sync_fields.filter(row => row.dirty).count(),
    events: await db.sync_events.filter(row => row.pending).count(),
    ink: await db.sync_ink.count(),
    notes: await db.sync_notes.filter(row => Boolean(row.dirty)).count(),
  }))
  useEffect(() => { setMessage('') }, [session?.user.id])

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase) return
    const email = new FormData(event.currentTarget).get('email') as string
    setBusy(true)
    try {
      const result = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: new URL(import.meta.env.BASE_URL, location.origin).href } })
      setMessage(result.error?.message ?? 'Check your email for the sign-in link.')
    } catch {
      setMessage('Could not send a sign-in link.')
    } finally {
      setBusy(false)
    }
  }

  return <div className="sync-inspector">
    <p role="status">{!supabase ? 'Cloud sync is unconfigured.' : !online ? 'Offline · Edits are saved on this device.' :
      running ? 'Syncing…' : !session ? 'Sign in to sync this workspace.' : error ? 'Sync needs attention.' : last ? 'Up to date' : 'Waiting to sync'}</p>
    <dl><dt>Last successful sync</dt><dd>{last ? new Date(last).toLocaleString() : 'Never'}</dd>
      <dt>Pending field edits</dt><dd>{pending?.fields ?? '—'}</dd>
      <dt>Pending review and focus events</dt><dd>{pending?.events ?? '—'}</dd>
      <dt>Notes with pending edits</dt><dd>{pending?.notes ?? '—'}</dd>
      <dt>Ink edits awaiting merge</dt><dd>{pending?.ink ?? '—'}</dd></dl>
    {error && <Notice>{error}</Notice>}
    {message && <Notice>{message}</Notice>}
    {supabase && (session ? <div className="teacher-controls">
      <span>{session.user.email}</span>
      <Button variant="outline" onClick={() => void syncNow()} disabled={!online || running}>Sync now</Button>
      <Button variant="ghost" onClick={async () => {
        await run
        const result = await supabase?.auth.signOut({ scope: 'local' })
        if (result?.error) setMessage(result.error.message)
        else useSyncStatus.setState({ last: undefined, error: undefined })
      }}>Sign out</Button>
    </div> : <form onSubmit={signIn}>
      <Field label="Email"><Input name="email" type="email" autoComplete="email" required /></Field>
      <Button type="submit" disabled={!online || busy}>{busy ? 'Sending…' : 'Send sign-in link'}</Button>
    </form>)}
  </div>
}
