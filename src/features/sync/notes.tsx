import { useEffect, useRef, useState } from 'react'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Collaboration from '@tiptap/extension-collaboration'
import { documentKey, openNotes } from './crdt'
import type { DocumentRecord } from '@/features/documents/model'
import { Notice } from '@/components/shared'

export function CollaborativeNotes({ record }: { record?: DocumentRecord }) {
  const host = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    let disposed = false
    let editor: Editor | undefined
    let release: (() => void) | undefined
    void (async () => {
      const key = record ? await documentKey(record) : 'workspace'
      if (disposed) return
      if (disposed) return
      const note = openNotes(key)
      release = note.release
      await note.ready
      if (disposed || !host.current) return
      editor = new Editor({
        element: host.current,
        extensions: [StarterKit.configure({ undoRedo: false, link: { openOnClick: false } }), Collaboration.configure({ document: note.doc })],
        editorProps: { attributes: { role: 'textbox', 'aria-label': 'Notes', 'aria-multiline': 'true', class: 'collaborative-notes' } },
      })
      setLoaded(true)
    })().catch(reason => { if (!disposed) setError(String(reason)) })
    return () => {
      disposed = true
      editor?.destroy()
      release?.()
    }
  }, [record?.id])
  return <>{error ? <Notice>{error}</Notice> : !loaded && <p role="status">Opening notes…</p>}<div ref={host} /></>
}
