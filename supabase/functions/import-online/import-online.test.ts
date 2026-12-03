import { collect, ImportError, importUrl, pinnedTarget, publicAddress } from './fetch-document.ts'
import { cleanHtml } from './handler.ts'

function equal<T>(actual: T, expected: T) {
  if (actual !== expected) throw new Error('Expected ' + expected + ', received ' + actual)
}

async function rejects(action: () => unknown, status: number) {
  try {
    await action()
  } catch (error) {
    if (error instanceof ImportError) return equal(error.status, status)
    throw error
  }
  throw new Error('Expected the import to be rejected.')
}

Deno.test('the URL accepts only HTTPS on the default port without credentials', async () => {
  equal(importUrl('https://example.com/page#part').href, 'https://example.com/page')
  for (const url of ['http://example.com', 'file:///tmp/paper.pdf', 'https://example.com:8443', 'https://name@example.com']) {
    await rejects(() => importUrl(url), 400)
  }
})

Deno.test('private, loopback, link-local, and special-purpose addresses fail validation', () => {
  for (const ip of [
    '0.0.0.0', '10.4.2.1', '100.64.0.2', '127.0.0.1', '169.254.3.4',
    '172.16.2.3', '192.168.1.1', '198.18.0.1', '::', '::1', '::ffff:127.0.0.1',
    'fd00::1', 'fe80::2', 'fe80::2%lo', '2001:db8::1', '2002::1',
  ]) equal(publicAddress(ip), false)
  equal(publicAddress('1.1.1.1'), true)
  equal(publicAddress('2606:4700:4700::1111'), true)
})

Deno.test('mixed DNS answers fail closed while public results are pinned', async () => {
  const url = importUrl('https://example.com')
  await rejects(() => pinnedTarget(url, async (_, family) => family === 'A' ? ['1.1.1.1'] : ['fe80::2']), 403)
  await rejects(() => pinnedTarget(importUrl('https://127.0.0.1')), 403)
  const result = await pinnedTarget(url, async (_, family) => family === 'A' ? ['1.1.1.1'] : [])
  equal(result.address, '1.1.1.1')
  equal(result.host, 'example.com')
})

Deno.test('a streamed document fails as soon as it exceeds the byte limit', async () => {
  async function* bytes() {
    yield Uint8Array.from([1, 2])
    yield Uint8Array.from([3, 4])
  }
  await rejects(() => collect(bytes(), 3), 413)
  equal((await collect(bytes(), 4)).join(','), '1,2,3,4')
})

Deno.test('HTML ingestion retains document markup and removes active content', () => {
  const html = '<style>body{display:none}</style><script>window.active=true</script><p onclick="run()">An <mark>example</mark> <a href="https://example.com">link</a></p><img src="https://example.com/pixel"><iframe src="https://example.com"></iframe>'
  equal(cleanHtml(new TextEncoder().encode(html)), '<p>An <mark>example</mark> <a>link</a></p>')
})
