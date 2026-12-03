import type { PDFDocumentProxy } from 'pdfjs-dist'
import { db } from '@/db/dexie'
import { readBinary, removeBinary, saveBinary } from '@/storage/opfs'
import type { DocumentRecord } from '@/features/documents/model'

export type TeacherSentence = {
  text: string
  ready: boolean
  audio?: Blob
  key?: string
  start?: number
  end?: number
}
export type TeacherCache = { hash: string; clips: TeacherSentence[]; edited?: boolean }

export async function pageText(record: DocumentRecord, page: number, pdf?: PDFDocumentProxy) {
  const spec = record.pages[page]
  if (!spec) return ''
  if (spec.html !== undefined) {
    const node = document.createElement('template')
    node.innerHTML = spec.html
    for (const block of node.content.querySelectorAll('br,li,p,h1,h2,h3,h4,h5,h6,tr,pre,blockquote')) {
      block.append('\n')
    }
    return node.content.textContent?.trim() ?? ''
  }
  if (pdf) {
    const result = await (await pdf.getPage(page + 1)).getTextContent()
    const text = result.items.flatMap(item => 'str' in item ? [item.str + (item.hasEOL ? '\n' : ' ')] : []).join('').trim()
    if (text) return text
  }
  return (await db.page_ocr.get([record.id, page]))?.words.map(row => row.text).join(' ') ?? ''
}

export function clipAudio(clip: TeacherSentence) {
  return clip.key ? readBinary(clip.key).catch(() => clip.audio) : Promise.resolve(clip.audio)
}

export async function saveTeacher(cache: TeacherCache) {
  const keys: string[] = []
  const clips = await Promise.all(cache.clips.map(async clip => {
    if (!clip.audio) return clip
    try {
      const key = await saveBinary(clip.audio)
      keys.push(key)
      return { ...clip, key, audio: undefined }
    } catch {
      return clip
    }
  }))
  let obsolete: string[] = []
  try {
    await db.transaction('rw', db.teacher_audio_cache, async () => {
      const previous = await db.teacher_audio_cache.get(cache.hash)
      if (previous && !cache.edited) {
        obsolete = keys
        return
      }
      obsolete = previous?.clips.flatMap(clip => clip.key ? [clip.key] : []) ?? []
      await db.teacher_audio_cache.put({ ...cache, clips })
    })
  } catch (error) {
    await Promise.allSettled(keys.map(removeBinary))
    throw error
  }
  await Promise.allSettled(obsolete.map(removeBinary))
}
