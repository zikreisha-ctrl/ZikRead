import DOMPurify from 'dompurify'
import { readBinary, saveBinary } from '@/storage/opfs'
import { contentDensity, type DocumentPage } from './model'

export const richWidth = 720
export const richHeight = 960

function makePage(html: string, probe: HTMLElement): DocumentPage {
  const text = probe.innerText || probe.textContent || ''
  return {
    width: richWidth, height: richHeight, html,
    density: contentDensity(text, probe.querySelectorAll('math').length),
  }
}

const rasterData = /^data:image\/(?:png|jpeg|gif|webp);base64,/i

export async function richPages(html: string, savedKeys: string[]) {
  const fragment = DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true, mathMl: true },
    FORBID_TAGS: ['style', 'link', 'base', 'form', 'input', 'button', 'audio', 'video', 'source', 'track', 'picture'],
    FORBID_ATTR: ['style', 'srcset', 'href', 'target', 'ping', 'id', 'name', 'class', 'background', 'poster'],
    ALLOW_DATA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
  })
  if (!fragment) throw new Error("This document could not be cleaned.")
  const keys = new Map<string, { key: string; width: number; height: number }>()
  const probe = document.createElement('div')
  probe.className = 'doc-paper-content doc-layout-probe'
  document.body.append(probe)
  try {
    for (const image of fragment.querySelectorAll('img')) {
      const src = image.getAttribute('src') ?? ''
      if (!rasterData.test(src) || src.length > 16_000_000) {
        image.replaceWith(image.alt || '')
        continue
      }
      let stored = keys.get(src)
      if (!stored) {
        const blob = await (await fetch(src)).blob()
        const bitmap = await createImageBitmap(blob).catch(() => undefined)
        if (!bitmap) {
          image.replaceWith(image.alt || '')
          continue
        }
        const scale = Math.min(1, 610 / bitmap.width, 650 / bitmap.height)
        const width = Math.max(1, Math.round(bitmap.width * scale))
        const height = Math.max(1, Math.round(bitmap.height * scale))
        bitmap.close()
        const key = await saveBinary(blob)
        savedKeys.push(key)
        stored = { key, width, height }
        keys.set(src, stored)
      }
      image.removeAttribute('src')
      image.width = stored.width
      image.height = stored.height
      image.dataset.file = stored.key
    }

    const pages: DocumentPage[] = []
    const flush = () => {
      if (probe.hasChildNodes()) pages.push(makePage(probe.innerHTML, probe))
      probe.replaceChildren()
    }
    for (const node of Array.from(fragment.childNodes)) {
      if (node.nodeType === Node.TEXT_NODE && !node.textContent?.trim()) continue
      probe.append(node)
      if (probe.scrollHeight <= richHeight) continue
      node.parentNode?.removeChild(node)
      flush()
      probe.append(node)
      if (probe.scrollHeight <= richHeight) continue

      // Slice unusually long blocks while preserving their nested markup.
      const boundaries = textBoundaries(node)
      let start = 0
      while (start < boundaries.length - 1) {
        let low = start + 1
        let high = boundaries.length - 1
        let end = low
        while (low <= high) {
          const middle = Math.floor((low + high) / 2)
          probe.replaceChildren(sliceNode(node, boundaries[start], boundaries[middle]))
          if (probe.scrollHeight <= richHeight) {
            end = middle
            low = middle + 1
          } else {
            high = middle - 1
          }
        }
        probe.replaceChildren(sliceNode(node, boundaries[start], boundaries[end]))
        start = end
        if (start < boundaries.length - 1) flush()
      }
    }
    flush()
    return pages.length ? pages : [makePage('<p></p>', probe)]
  } finally {
    probe.remove()
  }
}

type Boundary = [node: Node, offset: number]

function textBoundaries(node: Node) {
  const out: Boundary[] = [[node, 0]]
  const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  for (let child = node.nodeType === Node.TEXT_NODE ? node : walker.nextNode(); child; child = walker.nextNode()) {
    if (child.nodeType === Node.TEXT_NODE) {
      for (const match of (child.textContent ?? '').matchAll(/\s+|.{48}/gu)) {
        out.push([child, match.index + match[0].length])
      }
    } else if (child instanceof Element && child.matches('img, hr, br')) {
      const parent = child.parentNode!
      out.push([parent, Array.prototype.indexOf.call(parent.childNodes, child) + 1])
    }
  }
  out.push([node, node.nodeType === Node.TEXT_NODE ? node.textContent?.length ?? 0 : node.childNodes.length])
  return out
}

function sliceNode(node: Node, start: Boundary, end: Boundary) {
  const range = new Range()
  range.setStart(...start)
  range.setEnd(...end)
  let slice: Node = range.cloneContents()
  if (node.nodeType === Node.TEXT_NODE) return slice
  let ancestor = range.commonAncestorContainer
  if (ancestor.nodeType === Node.TEXT_NODE) ancestor = ancestor.parentNode!
  while (ancestor !== node) {
    const wrapper = ancestor.cloneNode()
    wrapper.appendChild(slice)
    slice = wrapper
    ancestor = ancestor.parentNode!
  }
  const shell = node.cloneNode()
  shell.appendChild(slice)
  return shell
}

export async function hydrateRichImages(element: HTMLElement, signal?: AbortSignal) {
  const cleanup: string[] = []
  const revoke = () => cleanup.splice(0).forEach(URL.revokeObjectURL)
  signal?.addEventListener('abort', revoke, { once: true })
  try {
    await Promise.all(Array.from(element.querySelectorAll<HTMLImageElement>('img[data-file]'), async image => {
      const file = await readBinary(image.dataset.file!)
      if (signal?.aborted) return
      const url = URL.createObjectURL(file)
      cleanup.push(url)
      image.src = url
      await image.decode()
    }))
  } catch (error) {
    signal?.removeEventListener('abort', revoke)
    revoke()
    throw error
  }
  return revoke
}
