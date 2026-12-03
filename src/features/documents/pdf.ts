import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { readBinary } from '@/storage/opfs'

GlobalWorkerOptions.workerSrc = workerUrl

export function openPdf(data: ArrayBuffer) {
  const root = new URL('document-assets/pdf/', location.origin + import.meta.env.BASE_URL).href
  return getDocument({
    data, cMapUrl: root + 'cmaps/', cMapPacked: true,
    standardFontDataUrl: root + 'standard_fonts/', wasmUrl: root + 'wasm/', iccUrl: root + 'iccs/',
    maxImageSize: 32_000_000,
  })
}

export async function openStoredPdf(key: string) {
  return openPdf(await (await readBinary(key)).arrayBuffer())
}
