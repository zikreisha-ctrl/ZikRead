import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Brain } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Empty, Field, Modal, Notice, SaveForm } from '@/components/shared'
import { db } from '@/db/dexie'
import { readBinary } from '@/storage/opfs'
import type { StudyDestination, StudyItem } from './model'
import './documents.css'

const day = 86_400_000
const formatDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export function StudyLibrary({ destination }: { destination: StudyDestination }) {
  const items = useLiveQuery(() => db.study_items.where('destination').equals(destination).sortBy('dueAt'), [destination])
  return <section className="doc-study" aria-label={destination === 'srs' ? 'SRS cards' : 'Memorize items'}>
    {!items ? <p role="status">Loading study items…</p> : items.length ? items.map(item =>
      <StudyCard key={item.id} item={item} />
    ) : <Empty icon={Brain} title={destination === 'srs' ? 'No SRS cards yet' : 'Nothing saved to Memorize yet'}>
      Select a region in an exercise question to add it here.
    </Empty>}
  </section>
}

function StudyCard({ item }: { item: StudyItem }) {
  const [image, setImage] = useState('')
  const [revealed, setRevealed] = useState(false)
  const [editing, setEditing] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const due = item.dueAt <= now
  const review = item.destination === 'srs'

  useEffect(() => {
    if (!item.source.imageKey) return
    let live = true
    let url = ''
    void readBinary(item.source.imageKey).then(file => {
      if (!live) return
      url = URL.createObjectURL(file)
      setImage(url)
    }).catch(() => { if (live) setError('The saved region is unavailable.') })
    return () => { live = false; if (url) URL.revokeObjectURL(url) }
  }, [item.source.imageKey])

  useEffect(() => {
    if (!review || due) return
    const timer = setTimeout(() => setNow(Date.now()), Math.min(item.dueAt - now, 2_147_000_000))
    return () => clearTimeout(timer)
  }, [due, item.dueAt, now, review])

  async function rate(recalled: boolean) {
    if (busy) return
    setBusy(true)
    try {
      await db.transaction('rw', db.study_items, async () => {
        const current = await db.study_items.get(item.id)
        const time = Date.now()
        if (!current || current.dueAt > time) return
        const intervalDays = recalled ? Math.max(1, Math.min(365, current.intervalDays * 2)) : 0
        await db.study_items.update(item.id, { intervalDays, dueAt: time + (intervalDays * day || 600_000) })
      })
      setRevealed(false)
      setNow(Date.now())
    } catch {
      setError('The review could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  return <article className="doc-study-card">
    <h2>{item.title}</h2>
    <small>Page {item.source.page + 1}{review && (due ? ' · Due now' : ' · Next review ' + formatDate.format(item.dueAt))}</small>
    {item.source.text && <p>{item.source.text}</p>}
    {image && <img src={image} alt={item.source.text ? 'Selected area from the document' : 'Selected study region'} loading="lazy" />}
    {review && <div className="doc-import-actions">
      <Button variant="outline" type="button" aria-expanded={revealed} onClick={() => setRevealed(value => !value)}>
        {revealed ? 'Hide answer' : 'Show answer'}
      </Button>
      <Button variant="ghost" type="button" onClick={() => setEditing(true)}>Edit answer</Button>
    </div>}
    {review && revealed && <>
      <p>{item.answer || 'Add an answer to this card.'}</p>
      {due && <div className="doc-import-actions">
        <Button variant="outline" type="button" disabled={busy} onClick={() => void rate(false)}>Review again</Button>
        <Button type="button" disabled={busy} onClick={() => void rate(true)}>Remembered</Button>
      </div>}
    </>}
    {error && <Notice>{error}</Notice>}
    {editing && <Modal title="Edit card answer" description="Write an answer to review with this region." close={() => setEditing(false)}>
      <SaveForm close={() => setEditing(false)} onSave={data => db.study_items.update(item.id, { answer: String(data.get('answer') ?? '').trim() })}>
        <Field label="Answer"><textarea name="answer" rows={5} defaultValue={item.answer} /></Field>
      </SaveForm>
    </Modal>}
  </article>
}
