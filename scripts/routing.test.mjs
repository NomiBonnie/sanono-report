import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import ts from 'typescript'

const source = await readFile(new URL('../src/routing.ts', import.meta.url), 'utf8')
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText
const { legacyHashDestination } = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`)

for (const base of ['/', '/sanono-report/']) {
  test(`${base}: migrates old routes and language suffixes, preserving query and anchor`, () => {
    const origin = 'https://example.com'
    for (const route of ['', 'reading', 'about', 'reading/article', 'reading/article/en', 'reading/article/easy', 'report/article', 'report/article/en', 'report/article/easy']) {
      assert.equal(legacyHashDestination({ origin, hash: `#/${route}`, search: '?ref=old' }, base), `${base}${route}?ref=old`)
    }
    assert.equal(legacyHashDestination({ origin, hash: '#/reading/article/en?ref=hash#section-0', search: '?ref=outer' }, base), `${base}reading/article/en?ref=hash#section-0`)
    assert.equal(legacyHashDestination({ origin, hash: '#/about/', search: '' }, base), `${base}about/`)
  })
}

test('ignores ordinary anchors, unrelated fragments and protocol-relative URLs', () => {
  for (const hash of ['', '#note', '#section-0', '#other', '#/unrelated', '#/about-extra', '#//evil.example/reading/article']) {
    assert.equal(legacyHashDestination({ origin: 'https://example.com', hash, search: '' }, '/'), null)
  }
})
