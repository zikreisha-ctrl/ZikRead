import { diffWords } from 'diff'
import { Rating } from 'ts-fsrs'

const fillers = new Set(['um', 'uh', 'umm', 'uhh', 'erm', 'er', 'like'])
const symbols: Record<string, string> = {
  '+': 'plus', '−': 'minus', '×': 'times', '*': 'times', '÷': 'divided by', '/': 'divided by',
  '=': 'equals', '≤': 'at most', '≥': 'at least', '%': 'percent', '^': 'raised to', '√': 'square root',
}
const small = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven',
  'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
const tens = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
const scales: Record<string, number> = { thousand: 1_000, million: 1_000_000, billion: 1_000_000_000 }
const numericWords = new Map([...small.map((word, number) => [word, number] as const),
  ...tens.map((word, index) => [word, (index + 2) * 10] as const)])
type Token = { value: string; display: string }

function consumeNumber(tokens: Token[], from: number): { token: Token; end: number } | undefined {
  if (!numericWords.has(tokens[from].value)) return undefined
  let chunk = 0
  let total = 0
  let end = from
  let previous = ''
  let lastScale = Infinity
  while (end < tokens.length) {
    const word = tokens[end].value
    const digit = numericWords.get(word)
    if (digit !== undefined) {
      const previousDigit = numericWords.get(previous)
      if (previousDigit !== undefined && !(previousDigit >= 20 && digit > 0 && digit < 10)) break
      chunk += digit
    } else if (word === 'hundred' && numericWords.has(previous) && chunk > 0 && chunk < 10) {
      chunk *= 100
    } else if (Object.hasOwn(scales, word) && chunk > 0 && scales[word] < lastScale) {
      lastScale = scales[word]
      total += chunk * lastScale
      chunk = 0
    } else if (word !== 'and' || !(previous === 'hundred' || Object.hasOwn(scales, previous)) ||
      !numericWords.has(tokens[end + 1]?.value)) break
    previous = word
    end++
  }
  let value = String(total + chunk)
  if (tokens[end]?.value === 'point' && small.slice(0, 10).includes(tokens[end + 1]?.value)) {
    value += '.'
    end++
    while (small.slice(0, 10).includes(tokens[end]?.value)) value += numericWords.get(tokens[end++].value)
    value = String(Number(value))
  }
  return { token: { value, display: tokens.slice(from, end).map(token => token.display).join(' ') }, end }
}

export function normalize(text: string, dropFillers = true): Token[] {
  const words = text.normalize('NFKC').match(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+|[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*|[+−×*/÷=≤≥%^√]|-(?=\d)/gu) ?? []
  const tokens = words.flatMap(display => {
    const lower = display.toLocaleLowerCase('en').replace(/’/g, "'")
    if (dropFillers && fillers.has(lower)) return []
    if (Object.hasOwn(symbols, lower)) return symbols[lower].split(' ').map(value => ({ value, display: value }))
    if (lower === '-') return [{ value: 'minus', display: 'minus' }]
    const number = Number(lower.replace(/,/g, ''))
    return [{ value: Number.isFinite(number) ? String(number) : lower, display }]
  })
  const normalized: Token[] = []
  for (let index = 0; index < tokens.length;) {
    const number = consumeNumber(tokens, index)
    if (number) {
      normalized.push(number.token)
      index = number.end
    } else normalized.push(tokens[index++])
  }
  return normalized
}

export function withinOneEdit(expected: string, actual: string) {
  if (expected === actual) return true
  if (expected.length < 5 || !/^\p{L}+$/u.test(expected) || !/^\p{L}+$/u.test(actual) ||
    Math.abs(expected.length - actual.length) > 1) return false
  const [short, long] = expected.length <= actual.length ? [expected, actual] : [actual, expected]
  let j = 0
  let edits = 0
  for (let i = 0; i < short.length; i++, j++) {
    if (short[i] === long[j]) continue
    if (++edits > 1) return false
    if (short.length !== long.length) i--
  }
  return edits + long.length - j <= 1
}

type DiffPart = { kind: 'matched' | 'tolerated' | 'missed' | 'extra'; expected?: string; spoken?: string }
export interface GradingResult {
  accuracy: number
  parts: DiffPart[]
  missed: string[]
  retryRubric?: string
}

function alignHunk(reference: Token[], spoken: Token[]): DiffPart[] {
  if (!reference.length) return spoken.map(token => ({ kind: 'extra', spoken: token.display }))
  if (!spoken.length || reference.length * spoken.length > 1_000_000) return [
    ...reference.map((token): DiffPart => ({ kind: 'missed', expected: token.display })),
    ...spoken.map((token): DiffPart => ({ kind: 'extra', spoken: token.display })),
  ]
  const costs = Array.from({ length: reference.length + 1 }, () => new Uint32Array(spoken.length + 1))
  for (let i = 0; i <= reference.length; i++) costs[i][0] = i
  for (let j = 0; j <= spoken.length; j++) costs[0][j] = j
  for (let i = 1; i <= reference.length; i++) {
    for (let j = 1; j <= spoken.length; j++) {
      const close = withinOneEdit(reference[i - 1].value, spoken[j - 1].value)
      costs[i][j] = Math.min(costs[i - 1][j] + 1, costs[i][j - 1] + 1, costs[i - 1][j - 1] + (close ? 0 : 1))
    }
  }
  const parts: DiffPart[] = []
  let i = reference.length
  let j = spoken.length
  while (i || j) {
    const expected = reference[i - 1]
    const actual = spoken[j - 1]
    if (i && j) {
      const close = withinOneEdit(expected.value, actual.value)
      if (costs[i][j] === costs[i - 1][j - 1] + (close ? 0 : 1)) {
        parts.push({ kind: close ? expected.value === actual.value ? 'matched' : 'tolerated' : 'missed',
          expected: expected.display, spoken: actual.display })
        i--
        j--
        continue
      }
    }
    if (i && costs[i][j] === costs[i - 1][j] + 1) {
      parts.push({ kind: 'missed', expected: expected.display })
      i--
    } else {
      parts.push({ kind: 'extra', spoken: actual.display })
      j--
    }
  }
  return parts.reverse()
}

function missedSpans(parts: DiffPart[]) {
  const spans: string[] = []
  let span: string[] = []
  for (const part of parts) {
    if (part.kind === 'missed' && part.expected) span.push(part.expected)
    else if (span.length) { spans.push(span.join(' ')); span = [] }
  }
  if (span.length) spans.push(span.join(' '))
  return spans
}

export function gradeVerbatim(text: string, transcript: string): GradingResult {
  const reference = normalize(text, false)
  const expected = reference.filter(token => !fillers.has(token.value) || token.value === 'like')
  const preserveLike = expected.some(token => token.value === 'like')
  const spoken = normalize(transcript, false)
    .filter(token => !fillers.has(token.value) || (preserveLike && token.value === 'like'))
  // Numeric IDs keep symbols and apostrophes attached to their normalized token in jsdiff.
  const ids = new Map<string, string>()
  const encode = (tokens: Token[]) => tokens.map(({ value }) => {
    if (!ids.has(value)) ids.set(value, String(ids.size))
    return ids.get(value)
  }).join(' ')
  const changes = diffWords(encode(expected), encode(spoken), { maxEditLength: 2000 })
  const parts: DiffPart[] = []
  let left = 0, right = 0, removed = 0, added = 0
  function flush() {
    parts.push(...alignHunk(expected.slice(left, left + removed), spoken.slice(right, right + added)))
    left += removed
    right += added
    removed = added = 0
  }
  if (!changes) parts.push(...alignHunk(expected, spoken))
  for (const change of changes ?? []) {
    const count = change.value.trim().split(/\s+/).filter(Boolean).length
    if (change.removed) removed += count
    else if (change.added) added += count
    else {
      flush()
      for (let index = 0; index < count; index++) {
        parts.push({ kind: 'matched', expected: expected[left++].display, spoken: spoken[right++].display })
      }
    }
  }
  flush()
  const correct = parts.filter(part => part.kind === 'matched' || part.kind === 'tolerated').length
  const extras = parts.filter(part => part.kind === 'extra').length
  return { accuracy: Math.round(100 * correct / Math.max(1, expected.length + extras)), parts, missed: missedSpans(parts) }
}

const stopWords = new Set('a an and are as at be been being by can did do does during for from had has have in is it its of on or so that the their them then there these they this those to use used was were what when where which who will with'.split(' '))
const synonyms = [
  ['produce', 'create', 'make', 'generate', 'form'], ['change', 'convert', 'transform', 'turn'],
  ['light', 'sunlight', 'sunshine'], ['sugar', 'glucose'], ['increase', 'rise', 'grow', 'raise'],
  ['decrease', 'fall', 'reduce', 'drop'], ['release', 'emit', 'give'], ['absorb', 'take', 'capture'],
  ['cell', 'cellular'], ['water', 'h2o'], ['oxygen', 'o2'], ['co2', 'carbon dioxide'],
  ['split', 'divide', 'separate'], ['move', 'transfer', 'transport'], ['store', 'retain', 'hold'],
]

function stem(word: string) {
  if (word.length <= 4) return word
  return word.replace(/ies$/, 'y').replace(/(?:ing|ed|s)$/, '').replace(/e$/, '')
}
const synonymsByStem = new Map(synonyms.flatMap(group => group.map(word => [stem(word), stem(group[0])] as const)))
function keywords(text: string) {
  const compact = text.toLowerCase().replace(/\b(carbon dioxide|c\s*o\s*2)\b/g, 'co₂').replace(/\b(o\s*2)\b/g, 'o₂')
  const terms = normalize(compact, true).map(token => token.value)
  const combined = terms.flatMap((word, i) => {
    if (word === '2' && ['co', 'o', 'h'].includes(terms[i - 1])) return []
    if (['co', 'o', 'h'].includes(word) && terms[i + 1] === '2') return [word + '2']
    return [word]
  })
  return combined.filter(word => !stopWords.has(word)).map(word => synonymsByStem.get(stem(word)) ?? stem(word))
}

export function extractConcepts(text: string, rubric = '') {
  if (rubric.trim()) return rubric.trim().split(/\n+/).map(line => line.trim()).filter(Boolean)
  return (text.match(/[^.!?;\n]+(?:[.!?;]|$)/g) ?? [text])
    .map(line => line.trim()).filter(line => keywords(line).length).slice(0, 20)
}

export function gradeConcepts(text: string, transcript: string, rubric = ''): GradingResult {
  const spoken = new Set(keywords(transcript))
  const concepts = extractConcepts(text, rubric)
  const parts = concepts.map(line => {
    const variants = line.split('|').map(variant => variant.trim()).filter(Boolean)
    const recalled = variants.some(variant => {
      const words = [...new Set(keywords(variant))]
      const found = words.filter(word => spoken.has(word)).length
      return words.length > 0 && found >= Math.ceil(words.length * .65)
    })
    return { kind: recalled ? 'matched' as const : 'missed' as const, expected: variants[0] ?? line }
  })
  return {
    accuracy: Math.round(100 * parts.filter(part => part.kind === 'matched').length / Math.max(1, parts.length)),
    parts, missed: parts.flatMap(part => part.kind === 'missed' ? [part.expected] : []),
    retryRubric: concepts.filter((_, index) => parts[index].kind === 'missed').join('\n'),
  }
}

export function ratingForAccuracy(accuracy: number) {
  if (!Number.isFinite(accuracy) || accuracy < 60) return Rating.Again
  if (accuracy < 80) return Rating.Hard
  if (accuracy < 95) return Rating.Good
  return Rating.Easy
}
