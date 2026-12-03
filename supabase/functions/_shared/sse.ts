// Incrementally read SSE frames even when a UTF-8 character or line is split across chunks.
export async function* readSSE(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  let event = 'message'
  let data: string[] = []
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      pending += decoder.decode(value as Uint8Array<ArrayBuffer>, { stream: true })
      let newline: number
      while ((newline = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, newline).replace(/\r$/, '')
        pending = pending.slice(newline + 1)
        if (!line) {
          if (data.length) yield { event, data: data.join('\n') }
          data = []
          event = 'message'
        } else if (line.startsWith('event:')) {
          event = line.slice(6).trimStart()
        } else if (line.startsWith('data:')) {
          data.push(line.slice(5).replace(/^ /, ''))
        }
      }
      if (pending.length > 2_000_000) throw new Error('Streaming frame is too large.')
    }
  } finally {
    await reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }
}
