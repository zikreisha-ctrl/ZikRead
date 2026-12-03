import { db } from '@/db/dexie'
import type { OcrWord } from './model'
import type { Worker as TesseractWorker } from 'tesseract.js'

let worker: TesseractWorker | undefined
let queue = Promise.resolve()
let idle: ReturnType<typeof setTimeout> | undefined
const jobs = new Map<string, Promise<void>>()

export function recognizePage(docId: string, page: number, source: Blob, width: number, height: number, signal: AbortSignal) {
  const key = docId + ':' + page
  const existing = jobs.get(key)
  if (existing) return existing
  const job = queue.then(async () => {
    if (signal.aborted || await db.page_ocr.get([docId, page])) return
    clearTimeout(idle)
    try {
      if (!worker) {
        const { createWorker, OEM } = await import('tesseract.js')
        const root = new URL('document-assets/ocr/', location.origin + import.meta.env.BASE_URL).href
        worker = await createWorker('eng', OEM.LSTM_ONLY, {
          workerPath: root + 'worker.min.js',
          corePath: root + 'tesseract-core-lstm.wasm.js',
          langPath: root,
          workerBlobURL: false,
        })
      }
      const { data } = await worker.recognize(source, {}, { blocks: true })
      const words: OcrWord[] = []
      for (const block of data.blocks ?? []) {
        for (const paragraph of block.paragraphs) {
          for (const line of paragraph.lines) {
            for (const { text, bbox } of line.words) {
              words.push({
                text, x: bbox.x0 / width, y: bbox.y0 / height,
                width: (bbox.x1 - bbox.x0) / width, height: (bbox.y1 - bbox.y0) / height,
              })
            }
          }
        }
      }
      await db.page_ocr.put({ docId, page, words })
    } finally {
      idle = setTimeout(() => {
        if (worker) void worker.terminate()
        worker = undefined
      }, 30_000)
    }
  }).finally(() => jobs.delete(key))
  jobs.set(key, job)
  queue = job.catch(() => undefined)
  return job
}
