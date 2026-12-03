import ipaddr from 'npm:ipaddr.js@2.5.0'
import { connect } from 'node:tls'
import { Client } from 'npm:undici@7.30.3'

export const maxBytes = 15 * 1024 * 1024
export const requestTimeout = 8000
const permittedTypes = new Set(['application/pdf', 'text/html', 'application/xhtml+xml'])
const redirections = new Set([301, 302, 303, 307, 308])

export class ImportError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

export function importUrl(value: string | URL) {
  let url: URL
  try { url = new URL(value) } catch { throw new ImportError(400, 'Enter a valid HTTPS URL.') }
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !url.hostname || url.href.length > 4096) {
    throw new ImportError(400, 'Enter an HTTPS URL without credentials or a custom port.')
  }
  url.hash = ''
  return url
}

export function publicAddress(address: string) {
  if (!ipaddr.isValid(address) || address.includes('%')) return false
  const ip = ipaddr.parse(address)
  if (ip.range() !== 'unicast') return false
  if (ip instanceof ipaddr.IPv4) return true
  const inRange = (network: string, bits: number) => ip.match(ipaddr.IPv6.parse(network), bits)
  return inRange('2000::', 3) && !inRange('2001::', 23) && !inRange('2002::', 16) && !inRange('3fff::', 20)
}

export async function pinnedTarget(
  url: URL,
  resolve: (host: string, type: 'A' | 'AAAA') => Promise<string[]> = (host, type) => Deno.resolveDns(host, type),
) {
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')
  let addresses: string[]
  if (ipaddr.isValid(host)) {
    addresses = [host]
  } else {
    if (!host.includes('.') || /(?:^|\.)(localhost|local|internal|home\.arpa|test|invalid|example|onion)$/i.test(host)) {
      throw new ImportError(403, 'The address is outside the public internet.')
    }
    addresses = (await Promise.all([resolve(host, 'A'), resolve(host, 'AAAA')].map(promise =>
      promise.catch(error => {
        if (error instanceof Deno.errors.NotFound) return []
        throw error
      }),
    ))).flat()
  }
  if (!addresses.length) throw new ImportError(404, 'The host could not be resolved.')
  if (addresses.some(address => !publicAddress(address))) {
    throw new ImportError(403, 'The address is outside the public internet.')
  }
  return { host, address: addresses[0] }
}

function deadline<T>(work: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason)
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

function pinnedClient(url: URL, host: string, address: string, signal: AbortSignal) {
  return new Client(url.origin, {
    maxHeaderSize: 32 * 1024,
    maxResponseSize: maxBytes,
    connect: (_, callback) => {
      // The TCP peer is the validated literal address. TLS still authenticates the URL host.
      const socket = connect({
        host: address, port: 443, servername: ipaddr.isValid(host) ? undefined : host,
        rejectUnauthorized: true, ALPNProtocols: ['http/1.1'],
      })
      const abort = () => socket.destroy(new Error('Import timed out.'))
      const failed = (error: Error) => {
        signal.removeEventListener('abort', abort)
        callback(error, null)
      }
      socket.once('error', failed)
      socket.once('secureConnect', () => {
        socket.removeListener('error', failed)
        signal.removeEventListener('abort', abort)
        if (!socket.authorized || !socket.remoteAddress ||
          ipaddr.process(socket.remoteAddress).toString() !== ipaddr.process(address).toString()) {
          socket.destroy()
          callback(new Error('The upstream connection could not be verified.'), null)
        } else {
          callback(null, socket)
        }
      })
      if (signal.aborted) abort()
      else signal.addEventListener('abort', abort, { once: true })
    },
  })
}

export async function collect(chunks: AsyncIterable<Uint8Array>, limit: number) {
  const parts: Uint8Array[] = []
  let size = 0
  for await (const part of chunks) {
    size += part.byteLength
    if (size > limit) throw new ImportError(413, 'The document exceeds the size limit.')
    parts.push(part)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.byteLength
  }
  return bytes
}

function header(value: string | string[] | undefined) {
  return typeof value === 'string' ? value : ''
}

export async function fetchDocument(initial: URL, signal: AbortSignal) {
  let url = initial
  for (let redirects = 0; redirects <= 4; redirects++) {
    signal.throwIfAborted()
    const { host, address } = await deadline(pinnedTarget(url), signal)
    const client = pinnedClient(url, host, address, signal)
    try {
      const { statusCode, headers, body } = await client.request({
        method: 'GET',
        path: url.pathname + url.search,
        signal,
        headers: {
          accept: 'application/pdf, text/html, application/xhtml+xml',
          'accept-encoding': 'identity',
        },
      })
      if (redirections.has(statusCode)) {
        const location = header(headers.location)
        if (!location || redirects === 4) throw new ImportError(502, 'The website redirected too many times.')
        url = importUrl(new URL(location, url))
        continue
      }
      if (statusCode !== 200) throw new ImportError(502, 'The website did not return a document.')
      const encoding = header(headers['content-encoding']).toLowerCase()
      const type = header(headers['content-type']).split(';')[0].trim().toLowerCase()
      if (!permittedTypes.has(type) || (encoding && encoding !== 'identity')) {
        throw new ImportError(415, 'The website must return an HTML page or PDF.')
      }
      const length = Number(header(headers['content-length']))
      if (length > maxBytes) throw new ImportError(413, 'The document exceeds 15 MB.')
      let bytes: Uint8Array<ArrayBuffer>
      try {
        bytes = await collect(body, maxBytes)
      } catch (error) {
        if ((error as { code?: string }).code === 'UND_ERR_RES_EXCEEDED_MAX_SIZE') {
          throw new ImportError(413, 'The document exceeds 15 MB.')
        }
        throw error
      }
      if (type === 'application/pdf' &&
        !new TextDecoder().decode(bytes.subarray(0, 1024)).includes('%PDF-')) {
        throw new ImportError(415, 'The response does not contain a valid PDF header.')
      }
      return { type, bytes }
    } finally {
      await client.destroy().catch(() => undefined)
    }
  }
  throw new ImportError(502, 'The website redirected too many times.')
}
