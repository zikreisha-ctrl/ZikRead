import { authorize, quotaMessage } from '../_shared/quota.ts'
import sanitizeHtml from 'npm:sanitize-html@2.18.2'
import { collect, fetchDocument, ImportError, importUrl, maxBytes, requestTimeout } from './fetch-document.ts'

const allowedOrigins = new Set((Deno.env.get('IMPORT_ONLINE_ALLOWED_ORIGINS') ?? '').split(',').map(value => value.trim()).filter(Boolean))
let active = 0

export function cleanHtml(bytes: Uint8Array) {
  return sanitizeHtml(new TextDecoder().decode(bytes), {
    allowedTags: [...sanitizeHtml.defaults.allowedTags, 'mark', 'del', 'sub', 'sup', 'math', 'mrow', 'mi', 'mo', 'mn', 'msup', 'msub', 'mfrac', 'msqrt'],
    allowedAttributes: { td: ['colspan', 'rowspan'], th: ['colspan', 'rowspan'] },
    nonTextTags: ['style', 'script', 'textarea', 'option', 'noscript', 'svg', 'iframe', 'title'],
    nestingLimit: 75,
  })
}

export async function handleImport(request: Request) {
  const origin = request.headers.get('Origin') ?? ''
  const headers = new Headers({
    'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Origin',
  })
  const errorResponse = (status: number, error: string) =>
    Response.json({ error }, { status, headers })

  if (!allowedOrigins.has(origin)) return errorResponse(403, 'This app origin is not allowed.')
  headers.set('Access-Control-Allow-Origin', origin)
  headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS')
  headers.set('Access-Control-Allow-Headers', 'apikey, authorization, content-type')
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (request.method !== 'POST') return errorResponse(405, 'Use POST to import a document.')
  const appKey = Deno.env.get('IMPORT_ONLINE_PUBLIC_KEY') ?? Deno.env.get('SUPABASE_ANON_KEY')
  if (!appKey || request.headers.get('apikey') !== appKey) return errorResponse(401, 'Online import is not configured for this app.')
  const quota = await authorize(request, 'url-import')
  if (quota !== 200) return errorResponse(quota, quotaMessage(quota))
  if (!request.body) return errorResponse(400, 'Enter a valid HTTPS URL.')
  if (active >= 4) return errorResponse(429, 'Online import is busy. Try again in a moment.')

  const expiresAt = performance.now() + requestTimeout
  const timeout = AbortSignal.timeout(requestTimeout)
  const signal = AbortSignal.any([timeout, request.signal])
  active++
  try {
    const reader = request.body.getReader()
    const cancel = () => { void reader.cancel().catch(() => undefined) }
    signal.addEventListener('abort', cancel, { once: true })
    let input: { url?: string }
    try {
      const body = await collect((async function* () {
        while (true) {
          const { value, done } = await reader.read()
          if (done) return
          yield value
        }
      })(), 8192)
      input = JSON.parse(new TextDecoder().decode(body))
    } catch (error) {
      if (error instanceof ImportError) throw error
      throw new ImportError(400, 'Enter a valid HTTPS URL.')
    } finally {
      signal.removeEventListener('abort', cancel)
      cancel()
    }
    if (typeof input?.url !== 'string') return errorResponse(400, 'Enter a valid HTTPS URL.')
    const { type, bytes } = await fetchDocument(importUrl(input.url), signal)
    const body = type === 'application/pdf' ? bytes : cleanHtml(bytes)
    if (typeof body === 'string' && new TextEncoder().encode(body).byteLength > maxBytes) {
      return errorResponse(413, 'The cleaned document exceeds 15 MB.')
    }
    signal.throwIfAborted()
    if (performance.now() >= expiresAt) return errorResponse(504, 'The website took more than eight seconds to respond.')
    headers.set('Content-Type', type === 'application/pdf' ? type : 'text/html; charset=utf-8')
    return new Response(body, { headers })
  } catch (error) {
    if (timeout.aborted) return errorResponse(504, 'The website took more than eight seconds to respond.')
    if (error instanceof ImportError) return errorResponse(error.status, error.message)
    return errorResponse(502, 'Could not retrieve the online document.')
  } finally {
    active--
  }
}
