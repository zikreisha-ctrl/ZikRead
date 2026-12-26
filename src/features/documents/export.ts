import { db } from '@/db/dexie'
import { readBinary, saveBinary } from '@/storage/opfs'
import { canvasBlob, releaseCanvas, renderPhoto, renderPdfBitmap } from './bitmap'
import { bounds, highlightColor, highlightOpacity, inkColor, inkWidth, outline } from './geometry'
import type { Annotation, DocumentPage, DocumentRecord, Region } from './model'
import { hydrateRichImages } from './rich'

async function richBitmap(page: DocumentPage) {
  const { toCanvas } = await import('html-to-image')
  const content = document.createElement('div')
  const host = document.createElement('div')
  host.className = 'doc-export-probe'
  content.className = 'doc-paper-content'
  content.innerHTML = page.html ?? ''
  host.append(content)
  document.body.append(host)
  let revoke: (() => void) | undefined
  try {
    revoke = await hydrateRichImages(content)
    return await toCanvas(content, {
      width: page.width, height: page.height, pixelRatio: 1.5, skipFonts: true, backgroundColor: '#fff',
    })
  } finally {
    revoke?.()
    host.remove()
  }
}

function paintInk(canvas: HTMLCanvasElement, annotations: Annotation[]) {
  const ctx = canvas.getContext('2d')!
  for (const annotation of annotations) {
    const scale = canvas.width / inkWidth
    if (annotation.kind === 'text') {
      ctx.fillStyle = annotation.color ?? inkColor
      ctx.globalAlpha = annotation.opacity ?? 1
      ctx.font = 19 * scale + 'px system-ui'
      ctx.textBaseline = 'top'
      annotation.text.split('\n').forEach((line, i) => {
        ctx.fillText(line, annotation.at[0] * canvas.width, annotation.at[1] * canvas.height + i * 24 * scale)
      })
      ctx.globalAlpha = 1
      continue
    }
    const polygon = outline(annotation, canvas.height / canvas.width)
    ctx.beginPath()
    polygon.forEach(([x, y], i) => {
      if (i === 0) ctx.moveTo(x * canvas.width, y * canvas.height)
      else ctx.lineTo(x * canvas.width, y * canvas.height)
    })
    ctx.closePath()
    ctx.fillStyle = annotation.color ?? (annotation.kind === 'highlighter' ? highlightColor : inkColor)
    ctx.globalAlpha = annotation.opacity ?? (annotation.kind === 'highlighter' ? highlightOpacity : 1)
    ctx.fill()
    ctx.globalAlpha = 1
  }
}

async function captureBitmap(record: DocumentRecord, page: DocumentPage, index: number, sheet?: HTMLCanvasElement) {
  if (sheet?.width && sheet.height) {
    const canvas = document.createElement('canvas')
    canvas.width = sheet.width
    canvas.height = sheet.height
    canvas.getContext('2d')!.drawImage(sheet, 0, 0)
    return canvas
  }
  if (record.pdfKey) {
    const { openStoredPdf } = await import('./pdf')
    const task = await openStoredPdf(record.pdfKey)
    const canvas = document.createElement('canvas')
    try {
      const pdf = await task.promise
      await renderPdfBitmap(await pdf.getPage(index + 1), canvas, 1500).promise
      return canvas
    } finally {
      await task.destroy()
    }
  }
  if (page.imageKey) {
    const canvas = document.createElement('canvas')
    await renderPhoto(page.imageKey, canvas)
    return canvas
  }
  return richBitmap(page)
}

export async function captureRegion(record: DocumentRecord, region: Region, sheet?: HTMLCanvasElement) {
  const { minX, minY, maxX, maxY } = bounds(region.polygon)
  const page = record.pages[region.page]
  const input = await captureBitmap(record, page, region.page, sheet)
  const capture = document.createElement('canvas')
  try {
    const annotations = await db.annotations.where('[docId+page]').equals([record.id, region.page]).toArray()
    paintInk(input, annotations)
    const left = Math.max(0, Math.floor(minX * input.width))
    const top = Math.max(0, Math.floor(minY * input.height))
    const right = Math.min(input.width, Math.ceil(maxX * input.width))
    const bottom = Math.min(input.height, Math.ceil(maxY * input.height))
    capture.width = Math.max(1, right - left)
    capture.height = Math.max(1, bottom - top)
    if (right <= left || bottom <= top) return region
    const ctx = capture.getContext('2d')!
    ctx.beginPath()
    region.polygon.forEach(([x, y], i) => {
      if (i === 0) ctx.moveTo(x * input.width - left, y * input.height - top)
      else ctx.lineTo(x * input.width - left, y * input.height - top)
    })
    ctx.closePath()
    ctx.clip()
    ctx.drawImage(input, -left, -top)
    return { ...region, imageKey: await saveBinary(await canvasBlob(capture)) }
  } finally {
    releaseCanvas(capture)
    releaseCanvas(input)
  }
}

export async function exportDocument(record: DocumentRecord) {
  const { PDFDocument, degrees } = await import('pdf-lib')
  const original = record.pdfKey ? await (await readBinary(record.pdfKey)).arrayBuffer() : undefined
  const pdf = original ? await PDFDocument.load(original) : await PDFDocument.create()
  for (const [i, page] of record.pages.entries()) {
    const annotations = await db.annotations.where('[docId+page]').equals([record.id, i]).toArray()
    const pdfPage = original ? pdf.getPage(i) : pdf.addPage([page.width, page.height])
    if (!original) {
      const canvas = page.imageKey ? document.createElement('canvas') : await richBitmap(page)
      try {
        if (page.imageKey) await renderPhoto(page.imageKey, canvas)
        const background = await pdf.embedJpg(await (await canvasBlob(canvas, 'image/jpeg')).arrayBuffer())
        pdfPage.drawImage(background, { x: 0, y: 0, width: page.width, height: page.height })
      } finally {
        releaseCanvas(canvas)
      }
    }
    if (!annotations.length) continue
    const ink = document.createElement('canvas')
    const factor = 2000 / Math.max(page.width, page.height)
    ink.width = Math.max(1, Math.round(page.width * factor))
    ink.height = Math.max(1, Math.round(page.height * factor))
    try {
      paintInk(ink, annotations)
      const image = await pdf.embedPng(await (await canvasBlob(ink)).arrayBuffer())
      const crop = pdfPage.getCropBox()
      const rotation = ((pdfPage.getRotation().angle % 360) + 360) % 360
      const swapped = rotation === 90 || rotation === 270
      const offsetX = rotation === 90 || rotation === 180 ? crop.width : 0
      const offsetY = rotation === 180 || rotation === 270 ? crop.height : 0
      pdfPage.drawImage(image, {
        x: crop.x + offsetX, y: crop.y + offsetY, rotate: degrees(rotation),
        width: swapped ? crop.height : crop.width, height: swapped ? crop.width : crop.height,
      })
    } finally {
      releaseCanvas(ink)
    }
  }
  const bytes = await pdf.save()
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }))
  const link = document.createElement('a')
  link.href = url
  link.download = record.title.replace(/\.[^.]+$/, '') + ' — annotated.pdf'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
