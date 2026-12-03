import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'

export default defineConfig({
  plugins: [
    react(),
    tailwind(),
    {
      name: 'zikread-offline',
      apply: 'build',
      generateBundle: {
        order: 'post',
        handler(_options, bundle) {
          const assets = Object.keys(bundle).filter(name => /^(?:index\.html|assets\/)/.test(name))
          const hash = createHash('sha256').update(assets.join('\n'))
          const html = bundle['index.html']
          if (html?.type === 'asset') hash.update(html.source)
          const version = hash.digest('hex').slice(0, 16)
          this.emitFile({
            type: 'asset', fileName: 'sw.js',
            source: `
const prefix = 'zikread-shell-';
const version = prefix + ${JSON.stringify(version)};
const assets = ${JSON.stringify(assets.map(name => '/' + name))};
self.addEventListener('install', event => {
  event.waitUntil(caches.open(version).then(cache => cache.addAll(assets)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith(prefix) && key !== version).map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.open(version).then(cache => cache.match('/index.html'))));
  } else if (assets.includes(url.pathname)) {
    event.respondWith(caches.open(version).then(cache => cache.match(url.pathname)).then(hit => hit || fetch(request)));
  }
});
`,
          })
        },
      },
    },
  ],
  build: {
    rollupOptions: { output: { manualChunks(id) {
      if (id.includes('/node_modules/dexie/')) return 'dexie'
    } } },
  },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: { include: ['src/**/*.test.ts'] },
})
