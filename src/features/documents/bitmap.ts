import type { PDFPageProxy } from 'pdfjs-dist'
import { readBinary } from '@/storage/opfs'

export function renderPdfBitmap(page: PDFPageProxy, canvas: HTMLCanvasElement, desiredWidth: number) {
  const dimensions = page.getViewport({ scale: 1 })
  const width = Math.min(desiredWidth, 4096, 4096 * dimensions.width / dimensions.height)
  const viewport = page.getViewport({ scale: width / dimensions.width })
  canvas.width = Math.max(1, Math.ceil(viewport.width))
  canvas.height = Math.max(1, Math.ceil(viewport.height))
  return page.render({ canvas, viewport, background: '#ffffff' })
}

export async function renderPhoto(key: string, canvas: HTMLCanvasElement, signal?: AbortSignal) {
  const file = await readBinary(key)
  const bitmap = await createImageBitmap(file)
  try {
    if (signal?.aborted) return
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0)
    return file
  } finally {
    bitmap.close()
  }
}

export function releaseCanvas(canvas: HTMLCanvasElement) {
  canvas.width = 0
  canvas.height = 0
}

export function canvasBlob(canvas: HTMLCanvasElement, type = 'image/png') {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(
    blob => blob ? resolve(blob) : reject(new Error('Could not capture this page.')), type, 0.92,
  ))
}
