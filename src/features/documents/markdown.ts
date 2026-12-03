import { Editor } from '@tiptap/core'
// The published package ships its extension as TypeScript. Vite deduplicates Tiptap core.
import { Highlight } from '@devchaks/tiptap-highlight/index'
import StarterKit from '@tiptap/starter-kit'
import { Markdown } from '@tiptap/markdown'
import Image from '@tiptap/extension-image'

const MarkdownHighlight = Highlight.extend({
  markdownTokenizer: {
    name: 'highlight',
    level: 'inline',
    start: src => src.indexOf('=='),
    tokenize(src, _tokens, lexer) {
      const match = /^==([^=\n]+)==/.exec(src)
      if (!match) return
      return { type: 'highlight', raw: match[0], tokens: lexer.inlineTokens(match[1]) }
    },
  },
  parseMarkdown: (token, helpers) => helpers.applyMark('highlight', helpers.parseInline(token.tokens ?? [])),
})

export function markdownHtml(text: string) {
  const editor = new Editor({
    element: null, extensions: [StarterKit, Markdown, MarkdownHighlight, Image.configure({ allowBase64: true })],
    content: text, contentType: 'markdown',
  })
  try {
    return editor.getHTML()
  } finally {
    editor.destroy()
  }
}

export function plainTextHtml(text: string) {
  const node = document.createElement('div')
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const paragraph = document.createElement('p')
    paragraph.textContent = line
    node.append(paragraph)
  }
  return node.innerHTML
}
