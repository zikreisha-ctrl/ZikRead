import { db, newId } from '@/db/dexie'
import { removeBinary, saveBinary } from '@/storage/opfs'
import { contentDensity, type DocKind, type DocumentPage, type DocumentRecord } from './model'
import { richPages } from './rich'

const maxFile = 100 * 1024 * 1024
const maxPages = 1800

export type ImportSource =
  | { kind: 'file'; file: File }
  | { kind: 'photos'; files: File[]; edit: boolean }
  | { kind: 'online'; url: string }
  | { kind: 'text'; text: string; title: string }

class CancelledPhotoEdit extends Error {}

async function inspectPdf(file: Blob) {
  const { openPdf } = await import('./pdf')
  const loading = openPdf(await file.arrayBuffer())
  try {
    const pdf = await loading.promise
    if (pdf.numPages > maxPages) throw new Error('This PDF has too many pages.')
    const pages: DocumentPage[] = []
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i)
      const { width, height } = page.getViewport({ scale: 1 })
      try {
        const text = await page.getTextContent()
        const content = text.items.map(item => 'str' in item ? item.str : '').join(' ')
        pages.push({ width, height, density: contentDensity(content) })
      } finally {
        page.cleanup()
      }
    }
    return pages
  } finally {
    await loading.destroy()
  }
}

async function editPhotos(files: File[]) {
  const [{ openMultiEditorModal }, styles] = await Promise.all([
    import('@rageshpikalmunde/rp-image-editor'), import('@rageshpikalmunde/rp-image-editor/styles'),
  ])
  void styles
  const result = await openMultiEditorModal({
    images: files, config: { exportFormat: 'jpeg', exportQuality: 0.92 },
  })
  if (result === null) throw new CancelledPhotoEdit()
  if (result.length !== files.length) throw new Error('Some photos could not be opened.')
  return result.sort((a, b) => a.index - b.index).map(item => item.result.file)
}

async function scanPages(files: File[], edit: boolean, savedKeys: string[]) {
  if (!files.length || files.length > 50) throw new Error('Choose between 1 and 50 photos.')
  const { default: compress } = await import('browser-image-compression')
  const compressionWorker = (await import('browser-image-compression/dist/browser-image-compression.js?url')).default
  const compressed: File[] = []
  for (const file of files) {
    if (!/^image\/(jpeg|png|webp|bmp|gif|avif)$/i.test(file.type) || file.size > maxFile) {
      throw new Error('Choose JPEG, PNG, WebP, BMP, GIF, or AVIF photos under 100 MB.')
    }
    compressed.push(await compress(file, {
      maxSizeMB: 1.5, maxWidthOrHeight: 2200, useWebWorker: true,
      libURL: new URL(compressionWorker, location.href).href, fileType: 'image/jpeg',
    }))
  }
  const pages: DocumentPage[] = []
  for (const file of edit ? await editPhotos(compressed) : compressed) {
    const bitmap = await createImageBitmap(file)
    const { width, height } = bitmap
    bitmap.close()
    const imageKey = await saveBinary(file)
    savedKeys.push(imageKey)
    pages.push({ width, height, imageKey, density: 0 })
  }
  return pages
}

async function fileHtml(file: File, extension: string) {
  if (extension === 'docx') {
    const { default: mammoth } = await import('mammoth/mammoth.browser.js')
    const result = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() }, { externalFileAccess: false })
    return result.value
  }
  if (extension === 'epub') return epubHtml(file)
  const { markdownHtml, plainTextHtml } = await import('./markdown')
  const content = await file.text()
  return extension === 'txt' ? plainTextHtml(content) : markdownHtml(content)
}

async function epubHtml(file: File) {
  const { default: epub } = await import('epubjs')
  const book = epub({ replacements: 'none', requestMethod: async () => { throw new Error('Remote EPUB resources are disabled.') } })
  try {
    await book.open(await file.arrayBuffer(), 'binary')
    const sections: ReturnType<typeof book.section>[] = []
    book.spine.each((section: ReturnType<typeof book.section>) => sections.push(section))
    const chapters = []
    for (const section of sections) {
      const page = await section.load(book.load.bind(book))
      const body = page.querySelector('body')
      if (body) {
        for (const image of body.querySelectorAll('img[src]')) {
          const source = image.getAttribute('src')!
          if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(source)) continue
          try {
            const path = new URL(source, new URL(section.url, 'https://epub.invalid/')).pathname
            const type = /\.png$/i.test(path) ? 'image/png' : /\.webp$/i.test(path) ? 'image/webp'
              : /\.gif$/i.test(path) ? 'image/gif' : /\.jpe?g$/i.test(path) ? 'image/jpeg' : undefined
            if (type) image.setAttribute('src', await book.archive.getBase64(path, type))
          } catch { image.removeAttribute('src') }
        }
        chapters.push(body.innerHTML)
      }
      section.unload()
    }
    return chapters.join('\n')
  } finally {
    book.destroy()
  }
}

import { accessToken, publishableKey } from '@/features/sync/client'

const onlineEndpoint = import.meta.env.VITE_IMPORT_ONLINE_URL
const onlineKey = publishableKey
export const onlineConfigured = Boolean(onlineEndpoint && onlineKey)

async function onlineFile(url: string) {
  if (!onlineConfigured) throw new Error('Online import requires a configured Supabase endpoint.')
  const parsed = new URL(url)
  if (parsed.protocol !== 'https:') throw new Error('Enter an HTTPS URL.')
  const token = await accessToken()
  if (!token) throw new Error('Sign in from Settings to import a URL.')
  const response = await fetch(onlineEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: onlineKey, Authorization: 'Bearer ' + token },
    body: JSON.stringify({ url: parsed.href }),
    signal: AbortSignal.timeout(12_000),
  })
  if (!response.ok) {
    const { error } = await response.json().catch(() => ({}))
    throw new Error(error || 'The online document could not be imported.')
  }
  const title = decodeURIComponent(parsed.pathname.split('/').pop() || parsed.hostname)
  return { title, response }
}

export async function importDocument(
  docKind: DocKind,
  source: ImportSource,
  meta?: { courseId?: string; folderName?: string },
) {
  const savedKeys: string[] = []
  let title: string
  let pages: DocumentPage[]
  let pdfKey: string | undefined
  try {
    if (source.kind === 'photos') {
      title = source.files.length === 1 ? source.files[0].name : 'Camera scans'
      pages = await scanPages(source.files, source.edit, savedKeys)
    } else if (source.kind === 'text') {
      title = source.title
      const { markdownHtml } = await import('./markdown')
      pages = await richPages(markdownHtml(source.text), savedKeys)
    } else if (source.kind === 'online') {
      const { title: filename, response } = await onlineFile(source.url)
      title = filename
      if (response.headers.get('Content-Type')?.split(';')[0] === 'application/pdf') {
        const file = await response.blob()
        pages = await inspectPdf(file)
        pdfKey = await saveBinary(file)
        savedKeys.push(pdfKey)
      } else {
        if (!/^text\/(html|plain)(?:;|$)/i.test(response.headers.get('Content-Type') ?? '')) {
          throw new Error('Online import returned an unsupported document type.')
        }
        pages = await richPages(await response.text(), savedKeys)
      }
    } else {
      const { file } = source
      title = file.name
      if (file.size > maxFile) throw new Error('Choose a file under 100 MB.')
      const extension = file.name.split('.').pop()?.toLowerCase() ?? ''
      if (extension === 'pdf') {
        pages = await inspectPdf(file)
        pdfKey = await saveBinary(file)
        savedKeys.push(pdfKey)
      } else if (['docx', 'epub', 'md', 'markdown', 'txt'].includes(extension)) {
        pages = await richPages(await fileHtml(file, extension), savedKeys)
      } else {
        throw new Error('Choose a PDF, DOCX, EPUB, Markdown, or text file.')
      }
    }
    if (!pages.length || pages.length > maxPages) throw new Error('Choose a document with between 1 and 1,800 pages.')
    const record: DocumentRecord = {
      id: newId(),
      docKind,
      title,
      createdAt: Date.now(),
      pages,
      pdfKey,
      status: docKind === 'exercise' ? 'Unattempted' : undefined,
      courseId: meta?.courseId || undefined,
      folderName: meta?.folderName || undefined,
    }
    await db.documents.add(record)
    return record
  } catch (error) {
    await Promise.allSettled(savedKeys.map(removeBinary))
    if (error instanceof CancelledPhotoEdit) return
    throw error
  }
}
