import type { Mask, NoteContent } from './model'

export function parseCloze(text: string) {
  return Array.from(text.matchAll(/\{\{c([1-9]\d*)::([^{}]+?)(?:::([^{}]+?))?\}\}/giu), match => ({
    number: Number(match[1]), answer: match[2].trim(), hint: match[3]?.trim(), raw: match[0], index: match.index,
  }))
}

export function renderCloze(text: string, variant: number, revealed: boolean) {
  let offset = 0
  let rendered = ''
  for (const cloze of parseCloze(text)) {
    rendered += text.slice(offset, cloze.index)
    rendered += revealed || cloze.number !== variant ? cloze.answer : `[${cloze.hint || '…'}]`
    offset = cloze.index + cloze.raw.length
  }
  return rendered + text.slice(offset)
}

export function validMask(mask: Mask) {
  return [mask.x, mask.y, mask.width, mask.height].every(value => Number.isFinite(value) && value >= 0 && value <= 1)
    && mask.width > 0 && mask.height > 0
    && mask.x + mask.width <= 1 + Number.EPSILON && mask.y + mask.height <= 1 + Number.EPSILON
}

export function cardVariants(note: NoteContent) {
  if (!note.title.trim()) throw new Error('Enter a card title.')
  if (note.kind === 'cloze') {
    const clozes = parseCloze(note.front)
    if (!clozes.length || clozes.some(cloze => !cloze.answer || !Number.isSafeInteger(cloze.number)) ||
      /\{\{|\}\}/u.test(clozes.reduce((text, cloze) => text.replace(cloze.raw, ''), note.front))) {
      throw new Error('Use a valid cloze such as {{c1::answer::hint}}.')
    }
    return Array.from(new Set(clozes.map(cloze => cloze.number))).sort((a, b) => a - b)
  }
  if (note.kind === 'occlusion') {
    if (!note.image || !note.masks?.length || !note.masks.every(validMask)) {
      throw new Error('Add an image and at least one mask within its bounds.')
    }
    return note.masks.map((_, index) => index)
  }
  if (!note.front.trim() && !note.image) throw new Error('Enter a prompt or add a source image.')
  if (note.kind === 'reversed' && (!note.front.trim() || !note.back.trim())) {
    throw new Error('Enter both sides for a reversed card.')
  }
  return note.kind === 'reversed' ? [0, 1] : [0]
}
