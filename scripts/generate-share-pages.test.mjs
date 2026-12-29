import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, copyFile, writeFile, readFile, symlink, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const repository = fileURLToPath(new URL('../', import.meta.url))

async function fixture(t, { markdown, image = true, content = 'body', directory = 'reports', translation } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'sanono-share-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const dir of ['scripts', 'src', 'public/images', `public/${directory}`]) await mkdir(path.join(root, dir), { recursive: true })
  await symlink(path.join(repository, 'node_modules'), path.join(root, 'node_modules'))
  await copyFile(path.join(repository, 'scripts/generate-share-pages.mjs'), path.join(root, 'scripts/generate-share-pages.mjs'))
  await writeFile(path.join(root, 'public/og-default.jpg'), 'test image')
  if (image) await writeFile(path.join(root, 'public/images/cover.jpg'), 'test image')
  await writeFile(path.join(root, 'src/data.ts'), `
    interface Article { id: string }
    export const nomiReports = [];
    export const nomiReadings = [{
      content: ${JSON.stringify(content)},
      "subtitle": '简介包含 "引号"、& 与 <b>标签</b>。',
      date: "2026-12-28",
      title: '测试 \\'转义\\' & "双引号" <标题>',
      id: "fixture",
      ${translation ? `contentEn: "translation", contentEasy: "easy",` : ''}
      language: 'bilingual' as const,
    }] satisfies Article[];
  `)
  if (markdown !== undefined) await writeFile(path.join(root, `public/${directory}/${content}.md`), markdown)
  if (translation) {
    await writeFile(path.join(root, `public/${directory}/translation.md`), translation)
    await writeFile(path.join(root, `public/${directory}/easy.md`), '# 简单标题\n\n' + '这是一段独立的简单版介绍。'.repeat(12))
  }
  return {
    root,
    run: () => spawnSync(process.execPath, [path.join(root, 'scripts/generate-share-pages.mjs')], { encoding: 'utf8' }),
    html: (suffix = '') => readFile(path.join(root, `dist/share/fixture/${suffix}index.html`), 'utf8'),
  }
}

const introduction = '这是一段介绍，包含 **强调**、[链接文字](https://example.com)、<em>内容</em>与更多有关人工智能的思考。'.repeat(5)

test('parses reordered / escaped TypeScript literals and emits all language variants', async t => {
  const f = await fixture(t, { markdown: '# 正文标题\n\n' + introduction,
    translation: '# An **English** title & details\n\n中文标题：跳过这段。\n\nAuthor: Example\n\n> This introduction is entirely in English and explores how artificial intelligence changes the way people work, learn and think about their future. It invites readers to consider both opportunities and responsibilities.' })
  const result = f.run()
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /Generated 3 share pages/)
  const html = await f.html()
  assert.match(html, /<title>测试 &#39;转义&#39; &amp; &quot;双引号&quot; &lt;标题&gt; · Sanono Research<\/title>/)
  assert.match(html, /og:url" content="https:\/\/report.sanono.xyz\/share\/fixture\/"/)
  assert.match(html, /location.replace\("https:\/\/report.sanono.xyz\/#\/reading\/fixture"\)/)
  assert.doesNotMatch(html, /http-equiv|<b>|<em>|\*\*|example.com/)
  const en = await f.html('en/')
  assert.match(en, /<title>An English title &amp; details · Sanono Research<\/title>/)
  assert.match(en, /og:locale" content="en_US"/)
  const description = en.match(/name="description" content="([^"]*)"/)[1]
  assert.doesNotMatch(description, /[\p{Script=Han}]/u)
  assert.match(description, /^This introduction/)
  assert.match(await f.html('easy/'), /<title>简单标题 · Sanono Research<\/title>/)
})

for (const reference of ['/images/cover.jpg', '../images/cover.jpg', 'images/cover.jpg', 'https://old.example/images/cover.jpg?version=1', '//old.example/images/cover.jpg']) {
  test(`normalizes image ${reference} and finds bodies in public/readings`, async t => {
    const f = await fixture(t, { directory: 'readings', markdown: `${introduction}\n\n![封面](${reference})` })
    const result = f.run()
    assert.equal(result.status, 0, result.stderr)
    assert.match(await f.html(), /og:image" content="https:\/\/report.sanono.xyz\/images\/cover.jpg"/)
  })
}

test('resolves reference images and ignores fenced code / commented images', async t => {
  const f = await fixture(t, { markdown: `${introduction}\n\n\`\`\`md\n![not real](/images/missing.jpg)\n\`\`\`\n\n<!-- <img src="/images/missing.jpg"> -->\n\n![封面][cover]\n\n[cover]: /images/cover.jpg` })
  assert.equal(f.run().status, 0)
  assert.match(await f.html(), /og:image" content="https:\/\/report.sanono.xyz\/images\/cover.jpg"/)
})

test('a missing first image warns and uses the brand image', async t => {
  const f = await fixture(t, { image: false, markdown: `${introduction}\n\n![封面](/images/cover.jpg)` })
  const result = f.run()
  assert.equal(result.status, 0)
  assert.match(result.stderr, /file not found.*using og-default.jpg/)
  assert.match(await f.html(), /og:image" content="https:\/\/report.sanono.xyz\/og-default.jpg"/)
})

test('a missing body fails before any share page is written', async t => {
  const f = await fixture(t)
  const result = f.run()
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /missing article body body.md/)
  await assert.rejects(access(path.join(f.root, 'dist/share')))
})
