import { useRef, useState, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { BookOpen, Camera, ClipboardList, FileText, Link2, Plus, Upload, X } from 'lucide-react'
import { Empty, Field, IconButton, Modal, Notice, SaveForm, requiredText } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { db } from '@/db/dexie'
import { importDocument, onlineConfigured, type ImportSource } from './ingest'
import type { DocKind } from './model'
import { DocumentReader } from './reader'
import './documents.css'

export function DocumentLibrary({ docKind }: { docKind: DocKind }) {
  const documents = useLiveQuery(
    () => db.documents.where('docKind').equals(docKind).sortBy('createdAt').then(rows => rows.reverse()),
    [docKind]
  )
  const [open, setOpen] = useState('')
  const [dialog, setDialog] = useState<'text' | 'photos' | 'online'>()
  const [busy, setBusy] = useState(false)
  const inProgress = useRef(false)
  const [error, setError] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const record = documents?.find(item => item.id === open)
  const notebook = docKind === 'notebook'

  async function add(source: ImportSource) {
    if (inProgress.current) return
    inProgress.current = true
    setBusy(true)
    setError('')
    try {
      const created = await importDocument(docKind, source)
      if (created) {
        setDialog(undefined)
        setOpen(created.id)
      }
    } finally {
      setBusy(false)
      inProgress.current = false
    }
  }

  function report(cause: unknown) {
    setError(cause instanceof Error ? cause.message : 'This document could not be imported.')
  }

  if (record) return <DocumentReader key={record.id} record={record} close={() => setOpen('')} />

  return (
    <section className="doc-library" aria-label={notebook ? 'Notebook library' : 'Exercise question library'}>
      <div className="doc-import-actions">
        <Button type="button" variant="primary" size="md" disabled={busy} onClick={() => fileInput.current?.click()}>
          <Upload size={16} strokeWidth={1.5} aria-hidden="true" /> Import file
        </Button>
        <Button type="button" variant="secondary" size="md" disabled={busy} onClick={() => setDialog('photos')}>
          <Camera size={16} strokeWidth={1.5} aria-hidden="true" /> Scan photos
        </Button>
        <Button type="button" variant="secondary" size="md" disabled={busy} onClick={() => setDialog('online')}>
          <Link2 size={16} strokeWidth={1.5} aria-hidden="true" /> Import Online
        </Button>
        <Button type="button" variant="secondary" size="md" disabled={busy} onClick={() => setDialog('text')}>
          <Plus size={16} strokeWidth={1.5} aria-hidden="true" /> {notebook ? 'New notebook' : 'New question'}
        </Button>
        <input
          type="file"
          hidden
          ref={fileInput}
          accept=".pdf,.docx,.epub,.md,.markdown,.txt"
          onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void add({ kind: 'file', file }).catch(report)
          }}
        />
      </div>

      {busy && !dialog && <p className="quiet" role="status">Importing document…</p>}
      {error && <Notice>{error}</Notice>}

      {!documents ? (
        <p className="quiet" role="status">Loading library…</p>
      ) : documents.length ? (
        <ul className="doc-list">
          {documents.map(document => (
            <li key={document.id}>
              <button type="button" className="doc-list-entry" onClick={() => setOpen(document.id)}>
                <FileText size={18} strokeWidth={1.5} aria-hidden="true" />
                <span>
                  <strong>{document.title}</strong>
                  <small>
                    {document.pages.length} {document.pages.length === 1 ? 'page' : 'pages'}
                  </small>
                </span>
                {document.status && <small className="doc-list-status">{document.status}</small>}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Empty
          icon={notebook ? BookOpen : ClipboardList}
          title={notebook ? 'No notebooks yet' : 'No exercise questions yet'}
        >
          Import a PDF, DOCX, EPUB, Markdown, or text file, or start with a blank {notebook ? 'notebook' : 'question'}.
        </Empty>
      )}

      {dialog === 'text' && (
        <Modal
          title={notebook ? 'New notebook' : 'New question'}
          description="Enter text or Markdown. Use ==text== to mark a highlight."
          close={() => { if (!busy) setDialog(undefined) }}
        >
          <SaveForm
            action="Create"
            close={() => setDialog(undefined)}
            onSave={data =>
              add({
                kind: 'text',
                title: requiredText(data, 'title', 'a title'),
                text: String(data.get('document') ?? ''),
              })
            }
          >
            <Field label="Title">
              <Input name="title" required maxLength={160} />
            </Field>
            <Field label="Markdown or text">
              <textarea name="document" rows={7} maxLength={500_000} />
            </Field>
          </SaveForm>
        </Modal>
      )}

      {dialog === 'online' && (
        <Modal
          title="Import Online"
          description="Open an HTTPS page or PDF from a public website."
          close={() => { if (!busy) setDialog(undefined) }}
        >
          {onlineConfigured ? (
            <SaveForm
              action="Import"
              close={() => setDialog(undefined)}
              onSave={data => add({ kind: 'online', url: requiredText(data, 'url', 'an HTTPS URL') })}
            >
              <Field label="Document URL">
                <Input
                  name="url"
                  type="url"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="https://example.org/notes.pdf"
                  required
                />
              </Field>
            </SaveForm>
          ) : (
            <Notice>Online import is unavailable in this workspace. Download the document and choose Import file.</Notice>
          )}
        </Modal>
      )}

      {dialog === 'photos' && (
        <section className="doc-study-card" aria-label="Scan photos">
          <div className="doc-reader-top-row">
            <h2>Scan photos</h2>
            <IconButton icon={X} label="Close photo import" disabled={busy} onClick={() => setDialog(undefined)} />
          </div>
          <ScanForm busy={busy} onImport={(files, edit) => add({ kind: 'photos', files, edit })} />
        </section>
      )}
    </section>
  )
}

function ScanForm({ busy, onImport }: { busy: boolean; onImport: (files: File[], edit: boolean) => Promise<void> }) {
  const [files, setFiles] = useState<File[]>([])
  const [error, setError] = useState('')
  const gallery = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const accept = 'image/jpeg,image/png,image/webp,image/bmp,image/gif,image/avif'

  function collect(input: HTMLInputElement) {
    const next = Array.from(input.files ?? [])
    input.value = ''
    setFiles(previous => [...previous, ...next])
    setError('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    try {
      await onImport(files, new FormData(event.currentTarget).has('edit'))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The photos could not be imported.')
    }
  }

  return (
    <form className="save-form" onSubmit={submit}>
      <div className="doc-import-actions">
        <Button type="button" variant="secondary" disabled={busy} onClick={() => gallery.current?.click()}>
          Choose photos
        </Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => camera.current?.click()}>
          <Camera size={16} strokeWidth={1.5} aria-hidden="true" /> Take photo
        </Button>
        <input type="file" hidden ref={gallery} accept={accept} multiple onChange={event => collect(event.target)} />
        <input type="file" hidden ref={camera} accept="image/*" capture="environment" onChange={event => collect(event.target)} />
      </div>
      <ol className="doc-scan-list">
        {files.map((file, index) => (
          <li key={String(index) + file.name}>
            <span>{index + 1}. {file.name}</span>
            <IconButton
              icon={X}
              label={'Remove photo ' + (index + 1)}
              disabled={busy}
              onClick={() => setFiles(previous => previous.filter((_, i) => i !== index))}
            />
          </li>
        ))}
      </ol>
      <label className="doc-check">
        <input type="checkbox" name="edit" disabled={busy} /> Crop or rotate before importing
      </label>
      {error && <Notice>{error}</Notice>}
      <Button type="submit" variant="primary" disabled={busy || !files.length}>
        {busy ? 'Preparing photos…' : 'Import photos'}
      </Button>
    </form>
  )
}
