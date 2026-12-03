import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tailwind from '@tailwindcss/vite'
import { viteStaticCopy } from 'vite-plugin-static-copy'

export default defineConfig({
  base: process.env.ZIKREAD_BASE_PATH || '/',
  plugins: [
    react(),
    tailwind(),
    viteStaticCopy({ targets: [
      ...['mjs', 'wasm'].map(ext => ({
        src: 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.' + ext,
        dest: 'document-assets/whisper', rename: { stripBase: true as const },
      })),
      ...['cmaps', 'standard_fonts', 'wasm', 'iccs'].map(folder => ({
        src: 'node_modules/pdfjs-dist/' + folder + '/*', dest: 'document-assets/pdf/' + folder, rename: { stripBase: true as const },
      })),
      ...[
        'tesseract.js/dist/worker.min.js',
        'tesseract.js-core/tesseract-core-lstm.wasm.js',
        '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz',
      ].map(file => ({ src: 'node_modules/' + file, dest: 'document-assets/ocr', rename: { stripBase: true as const } })),
    ] }),
    {
      name: 'zikread-offline',
      apply: 'build',
      generateBundle: {
        order: 'post',
        handler(_options, bundle) {
          const assets = Object.keys(bundle).filter(name => /^(?:index\.html|assets\/)/.test(name) && !name.startsWith('assets/ort-wasm-'))
          const hash = createHash('sha256').update(assets.join('\n'))
          const publicAssets = ['manifest.webmanifest', 'zikread-192.png', 'zikread-512.png']
          for (const asset of publicAssets) hash.update(readFileSync(new URL('./public/' + asset, import.meta.url)))
          const html = bundle['index.html']
          if (html?.type === 'asset') hash.update(html.source)
          const version = hash.digest('hex').slice(0, 16)
          this.emitFile({
            type: 'asset', fileName: 'sw.js',
            source: `
const base = new URL(self.registration.scope);
const prefix = 'zikread-shell-' + base.pathname + ':';
const version = prefix + ${JSON.stringify(version)};
const assets = ${JSON.stringify([...assets, ...publicAssets])}.map(name => new URL(name, base).pathname);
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
  if (request.method !== 'GET' || url.origin !== base.origin || !url.pathname.startsWith(base.pathname)) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.open(version).then(cache => cache.match(base.pathname + 'index.html'))));
  } else if (url.pathname.startsWith(base.pathname + 'document-assets/')) {
    event.respondWith(caches.open(version).then(async cache => {
      const hit = await cache.match(request);
      if (hit) return hit;
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone()).catch(() => {});
      return response;
    }));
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
  worker: { format: 'es' },
  build: {
    rollupOptions: { output: { manualChunks(id) {
      if (id.includes('/node_modules/dexie/')) return 'dexie'
    } } },
  },
  resolve: { dedupe: ['@tiptap/core'], alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: { include: ['src/**/*.test.ts'] },
})
