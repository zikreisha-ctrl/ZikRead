import JSZip from 'jszip'
import Papa from 'papaparse'
import { readBinary, removeBinary, saveBinary } from '@/storage/opfs'
import { cardVariants } from './cards'
import type { Deck, Mask, NoteContent } from './model'
import { addNotes } from './store'

const fields = ['type', 'title', 'front', 'back', 'media', 'alt', 'masks'] as const
const cardTypes = ['basic', 'reversed', 'cloze', 'occlusion'] as const
type Format = 'json' | 'csv' | 'zip'
type ExchangeCard = Omit<NoteContent, 'image'> & { media?: string; alt?: string }
const maxText = 5 * 1024 * 1024
const maxImage = 12 * 1024 * 1024
const maxMedia = 80 * 1024 * 1024
const mediaTypes: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif',
}
const mediaPath = /^media\/[a-zA-Z0-9_.-]+\.(png|jpe?g|webp|gif|avif)$/i

function readField(value: unknown, label: string) {
  if (value == null) return ''
  if (typeof value !== 'string') throw new Error(`Invalid ${label} in the deck file.`)
  return value
}

function parseExchangeRow(value: unknown, index: number): ExchangeCard {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`Invalid card in row ${index + 1}.`)
  const row = value as Record<string, unknown>
  const kind = readField(row.type ?? row.kind ?? 'basic', 'card type').toLowerCase()
  if (!cardTypes.some(type => type === kind)) throw new Error(`Unknown card type in row ${index + 1}.`)
  const front = readField(row.front, 'front')
  const back = readField(row.back, 'back')
  const title = readField(row.title, 'title').trim() || front.trim().slice(0, 80) || `Imported card ${index + 1}`
  const media = readField(row.media, 'media')
  if (media && !mediaPath.test(media)) throw new Error('Image paths must point to supported files inside media/.')
  const alt = readField(row.alt, 'image description')
  const masks: unknown = typeof row.masks === 'string' ? (row.masks ? JSON.parse(row.masks) : undefined) : row.masks
  if (masks != null && (!Array.isArray(masks) || masks.length > 100 || masks.some(mask => !mask || typeof mask !== 'object'))) {
    throw new Error('Image masks must be an array of normalized rectangles.')
  }
  const card = { kind: kind as NoteContent['kind'], title, front, back, masks: masks as Mask[] | undefined, media, alt }
  cardVariants({ ...card, image: media ? { key: media } : undefined })
  return card
}

export function parseDeck(text: string, format: 'csv' | 'json'): ExchangeCard[] {
  let rows: unknown
  if (format === 'csv') {
    const result = Papa.parse<Record<string, string>>(text, {
      header: true, skipEmptyLines: 'greedy', transformHeader: header => header.trim().toLowerCase(), delimiter: ',',
    })
    if (result.errors.length || !result.meta.fields?.includes('front')) throw new Error('Use a CSV with a front column and valid quoting.')
    rows = result.data
  } else {
    const parsed: unknown = JSON.parse(text)
    if (Array.isArray(parsed)) rows = parsed
    else if (parsed && typeof parsed === 'object' && 'cards' in parsed) {
      if ('version' in parsed && parsed.version !== 1) throw new Error('This deck format version is unsupported.')
      rows = parsed.cards
    }
  }
  if (!Array.isArray(rows) || !rows.length || rows.length > 5000) throw new Error('Import between 1 and 5000 card notes at a time.')
  return rows.map(parseExchangeRow)
}

export function serializeDeck(cards: ExchangeCard[], format: 'csv' | 'json', deckName: string) {
  const rows = cards.map(({ kind, masks, ...row }) => ({ ...row, type: kind, masks }))
  return format === 'json'
    ? JSON.stringify({ version: 1, name: deckName, cards: rows }, null, 2)
    : Papa.unparse(rows.map(row => ({ ...row, masks: row.masks ? JSON.stringify(row.masks) : '' })), { columns: [...fields] })
}

// JSZip exposes internalStream in browsers, but its bundled declaration omits it.
interface ZipStream {
  on(event: 'data', handler: (chunk: Uint8Array) => void): ZipStream
  on(event: 'error', handler: (error: Error) => void): ZipStream
  on(event: 'end', handler: () => void): ZipStream
  pause(): void
  resume(): void
}

function readZipEntry(entry: JSZip.JSZipObject, limit: number) {
  return new Promise<Uint8Array<ArrayBuffer>>((resolve, reject) => {
    const chunks: Uint8Array[] = []
    let length = 0
    const stream = (entry as JSZip.JSZipObject & { internalStream(type: 'uint8array'): ZipStream }).internalStream('uint8array')
    stream.on('data', chunk => {
      length += chunk.length
      if (length > limit) {
        stream.pause()
        reject(new Error('A file in the media bundle is too large.'))
      } else chunks.push(chunk)
    }).on('error', reject).on('end', () => {
      const bytes = new Uint8Array(length)
      let offset = 0
      for (const chunk of chunks) {
        bytes.set(chunk, offset)
        offset += chunk.length
      }
      resolve(bytes)
    }).resume()
  })
}

export async function importDeck(deck: Deck, file: File) {
  const extension = file.name.split('.').at(-1)?.toLowerCase()
  if (extension !== 'json' && extension !== 'csv' && extension !== 'zip') throw new Error('Choose a JSON, CSV, or ZIP deck file.')
  if (file.size > (extension === 'zip' ? maxMedia : maxText)) throw new Error('This deck file is too large.')
  const zip = extension === 'zip' ? await JSZip.loadAsync(await file.arrayBuffer()) : undefined
  const entry = zip?.file('deck.json') ?? zip?.file('deck.csv')
  if (zip && !entry) throw new Error('The ZIP must contain deck.json or deck.csv at its root.')
  const format = extension === 'csv' || entry?.name === 'deck.csv' ? 'csv' : 'json'
  const cards = parseDeck(entry ? new TextDecoder().decode(await readZipEntry(entry, maxText)) : await file.text(), format)
  const keys = new Map<string, string>()
  try {
    let total = 0
    for (const path of new Set(cards.flatMap(card => card.media ? [card.media] : []))) {
      const image = zip?.file(path)
      if (!image || image.unsafeOriginalName !== path) throw new Error(`Media file "${path}" is missing from the ZIP.`)
      const bytes = await readZipEntry(image, maxImage)
      total += bytes.length
      if (total > maxMedia) throw new Error('The media bundle exceeds 80 MB.')
      const blob = new Blob([bytes], { type: mediaTypes[path.split('.').at(-1)!.toLowerCase()] })
      const decoded = await createImageBitmap(blob).catch(() => { throw new Error(`Media file "${path}" is not a readable image.`) })
      decoded.close()
      keys.set(path, await saveBinary(blob))
    }
    await addNotes(deck, cards.map(({ media, alt, ...card }) => ({
      ...card, image: media ? { key: keys.get(media)!, alt } : undefined,
    })))
    return cards.length
  } catch (error) {
    await Promise.allSettled(Array.from(keys.values(), removeBinary))
    throw error
  }
}

export async function exportDeck(deck: Deck, notes: NoteContent[], format: Format) {
  const zip = format === 'zip' ? new JSZip() : undefined
  const paths = new Map<string, string>()
  const rows = await Promise.all(notes.map(async ({ image, ...note }) => {
    if (!image) return note
    if (!zip) throw new Error('Choose ZIP to include this deck’s images.')
    const file = await readBinary(image.key)
    const ext = Object.keys(mediaTypes).find(key => mediaTypes[key] === file.type) ?? 'png'
    const path = `media/${image.key}.${ext}`
    if (!paths.has(path)) {
      paths.set(path, path)
      zip.file(path, await file.arrayBuffer())
    }
    return { ...note, media: path, alt: image.alt }
  }))
  const content = serializeDeck(rows, format === 'csv' ? 'csv' : 'json', deck.name)
  if (zip) {
    zip.file('deck.json', content)
    return zip.generateAsync({ type: 'blob', compression: 'DEFLATE' })
  }
  return new Blob([content], { type: format === 'csv' ? 'text/csv' : 'application/json' })
}
