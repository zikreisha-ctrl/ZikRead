import { useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  BookOpen,
  Camera,
  CaretDown,
  CaretRight,
  ClipboardText,
  FileText,
  FolderSimple,
  FolderSimpleUser,
  Link,
  Plus,
  UploadSimple,
  X,
} from '@phosphor-icons/react'
import { Empty, Field, IconButton, Modal, Notice, SaveForm, Select, formText, requiredText } from '@/components/shared'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { db } from '@/db/dexie'
import type { Course } from '@/types/domain'
import { courseColor } from '@/theme/course-color'
import { importDocument, onlineConfigured, type ImportSource } from './ingest'
import type { DocKind, DocumentRecord } from './model'
import { DocumentReader } from './reader'
import './documents.css'

const UNASSIGNED = '__unassigned__'

export function DocumentLibrary({
  docKind,
  courses = [],
  allCourses,
  initialDocId,
  initialPage,
  onReaderOpenChange,
}: {
  docKind: DocKind
  courses?: Course[]
  allCourses?: Course[]
  initialDocId?: string
  initialPage?: number
  onReaderOpenChange?: (open: boolean) => void
}) {
  const documents = useLiveQuery(
    () => db.documents.where('docKind').equals(docKind).sortBy('createdAt').then(rows => rows.reverse()),
    [docKind]
  )
  const [open, setOpen] = useState(initialDocId ?? '')
  const [openPage, setOpenPage] = useState<number | undefined>(initialPage)
  const [dialog, setDialog] = useState<'text' | 'photos' | 'online'>()
  const [movingDoc, setMovingDoc] = useState<DocumentRecord | null>(null)
  const [uploadCourseId, setUploadCourseId] = useState('')
  const [activeFolder, setActiveFolder] = useState<string>('all')
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState(false)
  const inProgress = useRef(false)
  const [error, setError] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)
  const record = documents?.find(item => item.id === open)
  const notebook = docKind === 'notebook'
  const courseLookup = useMemo(() => {
    const map = new Map<string, Course>()
    for (const c of allCourses ?? courses) map.set(c.id, c)
    for (const c of courses) map.set(c.id, c)
    return map
  }, [allCourses, courses])

  useEffect(() => {
    if (initialDocId) {
      setOpen(initialDocId)
      setOpenPage(initialPage)
    }
  }, [initialDocId, initialPage])

  useEffect(() => {
    onReaderOpenChange?.(Boolean(record))
    return () => onReaderOpenChange?.(false)
  }, [record, onReaderOpenChange])

  async function add(source: ImportSource, targetCourseId?: string) {
    if (inProgress.current) return
    inProgress.current = true
    setBusy(true)
    setError('')
    try {
      const chosenCourseId = targetCourseId !== undefined ? targetCourseId : uploadCourseId
      const chosenCourse = chosenCourseId ? courseLookup.get(chosenCourseId) : undefined
      const created = await importDocument(docKind, source, {
        courseId: chosenCourse?.id || undefined,
        folderName: chosenCourse ? `${chosenCourse.code} · ${chosenCourse.name}` : undefined,
      })
      if (created) {
        setDialog(undefined)
        setOpenPage(undefined)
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

  // Group documents into active semester Course folders + any referenced course folders + Unassigned
  const folders = useMemo(() => {
    const docs = documents ?? []
    const groups: Array<{
      id: string
      code?: string
      title: string
      color?: string
      items: DocumentRecord[]
    }> = []

    const activeIds = new Set(courses.map(c => c.id))
    for (const c of courses) {
      groups.push({
        id: c.id,
        code: c.code,
        title: c.name,
        color: courseColor(c.id),
        items: docs.filter(d => d.courseId === c.id),
      })
    }

    // Documents assigned to a course from another semester
    const extraCourseIds = new Set(
      docs.map(d => d.courseId).filter((id): id is string => Boolean(id && !activeIds.has(id)))
    )
    for (const extraId of extraCourseIds) {
      const c = courseLookup.get(extraId)
      groups.push({
        id: extraId,
        code: c?.code,
        title: c?.name ?? docs.find(d => d.courseId === extraId)?.folderName ?? 'Course folder',
        color: courseColor(extraId),
        items: docs.filter(d => d.courseId === extraId),
      })
    }

    const unassigned = docs.filter(d => !d.courseId)
    groups.push({
      id: UNASSIGNED,
      title: 'Unassigned',
      items: unassigned,
    })

    return groups
  }, [courses, courseLookup, documents])

  const visibleFolders = activeFolder === 'all'
    ? folders.filter(f => f.items.length > 0 || (courses.length > 0 && f.id !== UNASSIGNED))
    : folders.filter(f => f.id === activeFolder)

  if (record) {
    return (
      <DocumentReader
        key={record.id}
        record={record}
        initialPage={openPage}
        close={() => {
          setOpen('')
          setOpenPage(undefined)
        }}
      />
    )
  }

  const allCourseOptions = allCourses?.length ? allCourses : courses

  return (
    <section className="doc-library" aria-label={notebook ? 'Notebook library' : 'Exercise question library'}>
      <div className="doc-import-toolbar">
        <div className="doc-import-actions">
          <Button type="button" variant="primary" size="md" disabled={busy} onClick={() => fileInput.current?.click()}>
            <UploadSimple size={16} weight="regular" aria-hidden="true" /> Import file
          </Button>
          <Button type="button" variant="secondary" size="md" disabled={busy} onClick={() => setDialog('photos')}>
            <Camera size={16} weight="regular" aria-hidden="true" /> Scan photos
          </Button>
          <Button type="button" variant="secondary" size="md" disabled={busy} onClick={() => setDialog('online')}>
            <Link size={16} weight="regular" aria-hidden="true" /> Import Online
          </Button>
          <Button type="button" variant="secondary" size="md" disabled={busy} onClick={() => setDialog('text')}>
            <Plus size={16} weight="regular" aria-hidden="true" /> {notebook ? 'New notebook' : 'New question'}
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

        {allCourseOptions.length > 0 && (
          <div className="doc-upload-folder">
            <label htmlFor={`upload-folder-${docKind}`} className="text-xs text-ink-muted shrink-0">
              Upload to folder
            </label>
            <Select
              id={`upload-folder-${docKind}`}
              aria-label="Course folder for upload"
              value={uploadCourseId}
              onChange={e => setUploadCourseId(e.target.value)}
            >
              <option value="">Unassigned</option>
              {allCourseOptions.map(c => (
                <option key={c.id} value={c.id}>
                  {c.code} · {c.name}
                </option>
              ))}
            </Select>
          </div>
        )}
      </div>

      {/* Folder filter pills */}
      {(documents?.length ?? 0) > 0 && folders.length > 1 && (
        <div className="doc-folder-strip" role="tablist" aria-label="Course folders">
          <button
            type="button"
            role="tab"
            aria-selected={activeFolder === 'all'}
            className="doc-folder-chip"
            onClick={() => setActiveFolder('all')}
          >
            <span>All</span>
            <small className="font-mono-num">{documents?.length ?? 0}</small>
          </button>
          {folders.map(folder => (
            <button
              type="button"
              role="tab"
              key={folder.id}
              aria-selected={activeFolder === folder.id}
              className="doc-folder-chip"
              onClick={() => setActiveFolder(folder.id)}
            >
              {folder.color && (
                <span className="course-dot" style={{ '--course': folder.color } as CSSProperties} />
              )}
              <span>{folder.code ?? folder.title}</span>
              <small className="font-mono-num">{folder.items.length}</small>
            </button>
          ))}
        </div>
      )}

      {busy && !dialog && <p className="quiet" role="status">Importing document…</p>}
      {error && <Notice>{error}</Notice>}

      {!documents ? (
        <p className="quiet" role="status">Loading library…</p>
      ) : documents.length ? (
        <div className="flex flex-col gap-5">
          {visibleFolders.map(folder => {
            const isCollapsed = Boolean(collapsedFolders[folder.id])
            return (
              <section key={folder.id} className="doc-folder-group" aria-label={`${folder.code ? `${folder.code} ` : ''}${folder.title} folder`}>
                <button
                  type="button"
                  className="doc-folder-header"
                  aria-expanded={!isCollapsed}
                  onClick={() =>
                    setCollapsedFolders(prev => ({ ...prev, [folder.id]: !prev[folder.id] }))
                  }
                >
                  <span className="flex items-center gap-2 min-w-0">
                    {isCollapsed ? (
                      <CaretRight size={14} weight="regular" className="text-ink-faint shrink-0" aria-hidden="true" />
                    ) : (
                      <CaretDown size={14} weight="regular" className="text-ink-faint shrink-0" aria-hidden="true" />
                    )}
                    <FolderSimple size={16} weight={folder.items.length ? 'fill' : 'regular'} className="text-ink-muted shrink-0" aria-hidden="true" />
                    {folder.color && (
                      <span className="course-dot shrink-0" style={{ '--course': folder.color } as CSSProperties} />
                    )}
                    {folder.code && <span className="font-mono-num text-xs text-ink-muted shrink-0">{folder.code}</span>}
                    <span className="truncate text-sm font-medium text-ink">{folder.title}</span>
                  </span>
                  <span className="font-mono-num text-xs text-ink-faint shrink-0">
                    {folder.items.length} {folder.items.length === 1 ? 'item' : 'items'}
                  </span>
                </button>

                {!isCollapsed && (
                  folder.items.length ? (
                    <ul className="doc-list">
                      {folder.items.map(document => (
                        <li key={document.id} className="doc-list-row">
                          <button
                            type="button"
                            className="doc-list-entry"
                            onClick={() => {
                              setOpenPage(undefined)
                              setOpen(document.id)
                            }}
                          >
                            <FileText size={18} weight="regular" aria-hidden="true" />
                            <span>
                              <strong>{document.title}</strong>
                              <small>
                                {document.pages.length} {document.pages.length === 1 ? 'page' : 'pages'}
                              </small>
                            </span>
                            {document.status && <small className="doc-list-status">{document.status}</small>}
                          </button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            className="doc-move-btn shrink-0"
                            aria-label="Move to course"
                            title={`Move ${document.title} to course`}
                            onClick={() => setMovingDoc(document)}
                          >
                            <FolderSimpleUser size={14} weight="regular" aria-hidden="true" />
                            <span className="hidden sm:inline">Move</span>
                          </Button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="quiet py-2 pl-7 text-xs">
                      No {notebook ? 'notebooks' : 'exercises'} in this course folder yet.
                    </p>
                  )
                )}
              </section>
            )
          })}
        </div>
      ) : (
        <Empty
          icon={notebook ? BookOpen : ClipboardText}
          title={notebook ? 'No notebooks yet' : 'No exercise questions yet'}
        >
          Import a PDF, DOCX, EPUB, Markdown, or text file, or start with a blank {notebook ? 'notebook' : 'question'}.
        </Empty>
      )}

      {movingDoc && (
        <Modal
          title="Move to Course"
          description={`Choose a course folder for “${movingDoc.title}”.`}
          close={() => setMovingDoc(null)}
        >
          <SaveForm
            action="Move"
            close={() => setMovingDoc(null)}
            onSave={async form => {
              const targetId = formText(form, 'courseId')
              const targetCourse = targetId ? courseLookup.get(targetId) : undefined
              await db.documents.update(movingDoc.id, {
                courseId: targetCourse?.id || undefined,
                folderName: targetCourse ? `${targetCourse.code} · ${targetCourse.name}` : undefined,
              })
            }}
          >
            <Field label="Course folder">
              <Select name="courseId" defaultValue={movingDoc.courseId ?? ''}>
                <option value="">Unassigned</option>
                {allCourseOptions.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.code} · {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          </SaveForm>
        </Modal>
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
              add(
                {
                  kind: 'text',
                  title: requiredText(data, 'title', 'a title'),
                  text: String(data.get('document') ?? ''),
                },
                formText(data, 'courseId'),
              )
            }
          >
            <Field label="Title">
              <Input name="title" required maxLength={160} />
            </Field>
            {allCourseOptions.length > 0 && (
              <Field label="Course folder">
                <Select name="courseId" defaultValue={uploadCourseId}>
                  <option value="">Unassigned</option>
                  {allCourseOptions.map(c => (
                    <option key={c.id} value={c.id}>
                      {c.code} · {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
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
              onSave={data => add({ kind: 'online', url: requiredText(data, 'url', 'an HTTPS URL') }, formText(data, 'courseId'))}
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
              {allCourseOptions.length > 0 && (
                <Field label="Course folder">
                  <Select name="courseId" defaultValue={uploadCourseId}>
                    <option value="">Unassigned</option>
                    {allCourseOptions.map(c => (
                      <option key={c.id} value={c.id}>
                        {c.code} · {c.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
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
          <ScanForm
            busy={busy}
            courses={allCourseOptions}
            defaultCourseId={uploadCourseId}
            onImport={(files, edit, courseId) => add({ kind: 'photos', files, edit }, courseId)}
          />
        </section>
      )}
    </section>
  )
}

function ScanForm({
  busy,
  courses,
  defaultCourseId,
  onImport,
}: {
  busy: boolean
  courses: Course[]
  defaultCourseId: string
  onImport: (files: File[], edit: boolean, courseId: string) => Promise<void>
}) {
  const [files, setFiles] = useState<File[]>([])
  const [courseId, setCourseId] = useState(defaultCourseId)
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
      await onImport(files, new FormData(event.currentTarget).has('edit'), courseId)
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
          <Camera size={16} weight="regular" aria-hidden="true" /> Take photo
        </Button>
        <input type="file" hidden ref={gallery} accept={accept} multiple onChange={event => collect(event.target)} />
        <input type="file" hidden ref={camera} accept="image/*" capture="environment" onChange={event => collect(event.target)} />
      </div>
      {courses.length > 0 && (
        <Field label="Course folder">
          <Select value={courseId} onChange={e => setCourseId(e.target.value)} disabled={busy}>
            <option value="">Unassigned</option>
            {courses.map(c => (
              <option key={c.id} value={c.id}>
                {c.code} · {c.name}
              </option>
            ))}
          </Select>
        </Field>
      )}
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
