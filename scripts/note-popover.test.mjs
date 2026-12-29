import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'

const source = await readFile(new URL('../src/NotePopover.tsx', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
}).outputText
const exports = {}
runInNewContext(compiled, { exports, require: createRequire(import.meta.url) })
const { MarkdownLink, NoteProvider } = exports

test('Chinese and English Markdown notes render accessible buttons with the explanation initially hidden', () => {
  const html = renderToStaticMarkup(createElement(NoteProvider, null,
    createElement(ReactMarkdown, { components: { a: MarkdownLink } },
      '[显示文本](#note "弹窗说明文字") and [**English label**](#note "English explanation")'),
  ))
  assert.equal((html.match(/<button /g) || []).length, 2)
  assert.equal((html.match(/aria-expanded="false"/g) || []).length, 2)
  assert.equal((html.match(/aria-haspopup="dialog"/g) || []).length, 2)
  assert.match(html, />显示文本<\/button>/)
  assert.match(html, /<strong>English label<\/strong><\/button>/)
  assert.doesNotMatch(html, /href=|title=|#note|弹窗说明文字|English explanation/)
})

test('ordinary links preserve href, title, target and rel', () => {
  const html = renderToStaticMarkup(createElement(MarkdownLink, {
    href: 'https://example.com', title: 'Normal link', target: '_blank', rel: 'noopener noreferrer',
  }, 'External'))
  assert.match(html, /<a href="https:\/\/example.com" title="Normal link" target="_blank" rel="noopener noreferrer">External<\/a>/)
  const anchor = renderToStaticMarkup(createElement(MarkdownLink, { href: '#section-0' }, 'Section'))
  assert.equal(anchor, '<a href="#section-0">Section</a>')
})
