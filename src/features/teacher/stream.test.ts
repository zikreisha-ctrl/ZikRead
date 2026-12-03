import { expect, it } from 'vitest'
import { sentences, speakable } from '../../../supabase/functions/_shared/spoken'
import { readSSE } from '../../../supabase/functions/_shared/sse'

it('converts source formulas into spoken words while preserving sentence boundaries', () => {
  const script = speakable(String.raw`First, use H₂SO₄. Then calculate $x^2 + \frac{a}{b}$.`)
  expect(sentences(script)).toEqual([
    'First, use sulfuric acid, H two S O four.',
    'Then calculate x squared plus the fraction a over b.',
  ])
})

it('reads SSE lines and Unicode across byte-sized chunks', async () => {
  const expected = { event: 'sentence', data: '{"text":"Résumé"}' }
  const bytes = new TextEncoder().encode('event: sentence\r\ndata: ' + expected.data + '\r\n\r\n')
  const input = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  })
  const events = []
  for await (const event of readSSE(input)) events.push(event)
  expect(events).toEqual([expected])
})
