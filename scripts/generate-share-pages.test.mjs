import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, copyFile, writeFile, readFile, symlink, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'

const repository = fileURLToPath(new URL('../', import.meta.url))

async function fixture(t, { markdown, image = true, content = 'body', directory = 'reports', translation, base = '/', kind = 'reading' } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'sanono-share-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const dir of ['scripts', 'src', 'public/images', `public/${directory}`, 'dist']) await mkdir(path.join(root, dir), { recursive: true })
  await symlink(path.join(repository, 'node_modules'), path.join(root, 'node_modules'))
  await copyFile(path.join(repository, 'scripts/generate-share-pages.mjs'), path.join(root, 'scripts/generate-share-pages.mjs'))
  const template = (await readFile(path.join(repository, 'index.html'), 'utf8'))
    .replace('<script type="module" src="/src/main.tsx"></script>', `<script type="module" crossorigin src="${base}assets/app.js"></script>\n<link rel="stylesheet" crossorigin href="${base}assets/app.css">`)
  await writeFile(path.join(root, 'dist/index.html'), template)
  await writeFile(path.join(root, 'public/og-default.jpg'), 'test image')
  if (image) await writeFile(path.join(root, 'public/images/cover.jpg'), 'test image')
  await writeFile(path.join(root, 'src/data.ts'), `
    interface Article { id: string }
    export const ${kind === 'reading' ? 'nomiReports' : 'nomiReadings'} = [];
    export const ${kind === 'reading' ? 'nomiReadings' : 'nomiReports'} = [{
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
    template,
    run: () => spawnSync(process.execPath, [path.join(root, 'scripts/generate-share-pages.mjs')], { encoding: 'utf8' }),
    html: (suffix = '') => readFile(path.join(root, `dist/share/fixture/${suffix}index.html`), 'utf8'),
    shell: (suffix = '') => readFile(path.join(root, `dist/${kind}/fixture/${suffix}index.html`), 'utf8'),
    extensionlessShell: (suffix = '') => readFile(path.join(root,
      suffix ? `dist/${kind}/fixture/${suffix.replace(/\/$/, '')}.html` : `dist/${kind}/fixture.html`), 'utf8'),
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
  assert.match(html, /og:url" content="https:\/\/report.sanono.xyz\/reading\/fixture"/)
  assert.match(html, /location.replace\("https:\/\/report.sanono.xyz\/reading\/fixture"\)/)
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
  await assert.rejects(access(path.join(f.root, 'dist/reading')))
})

for (const base of ['/', '/sanono-report/']) {
  for (const kind of ['reading', 'report']) {
    test(`${base} ${kind}: shells keep SPA assets and have unique article/language metadata`, async t => {
      const f = await fixture(t, { base, kind, markdown: `# 正文\n\n${introduction}\n\n![封面](/images/cover.jpg)`,
        translation: '# English title\n\nA useful introduction with enough context to explain the article to readers.' })
      const result = f.run()
      assert.equal(result.status, 0, result.stderr)
      for (const suffix of ['', 'en/', 'easy/']) {
        const html = await f.shell(suffix)
        assert.equal(await f.extensionlessShell(suffix), html)
        const url = `https://report.sanono.xyz/${kind}/fixture${suffix ? '/' + suffix.slice(0, -1) : ''}`
        assert.ok(html.includes(`src="${base}assets/app.js"`))
        assert.ok(html.includes(`href="${base}assets/app.css"`))
        assert.match(html, /<div id="root"><\/div>/)
        assert.doesNotMatch(html, /location.replace/)
        assert.ok(html.includes(`<link rel="canonical" href="${url}"`))
        assert.ok(html.includes(`property="og:url" content="${url}"`))
        assert.equal(html.match(/property="og:title"/g).length, 1)
        assert.equal(html.match(/name="description"/g).length, 1)
        assert.equal(html.match(/name="twitter:title"/g).length, 1)
        assert.match(html, /property="og:type" content="article"/)
        assert.match(html, /property="article:published_time" content="2026-12-28"/)
        assert.ok(html.includes(`property="og:locale" content="${suffix === 'en/' ? 'en_US' : 'zh_CN'}"`))
        assert.ok(html.includes(`<html lang="${suffix === 'en/' ? 'en' : 'zh-CN'}">`))
        assert.ok((await f.html(suffix)).includes(`location.replace("${url}")`))
      }
      assert.equal(await readFile(path.join(f.root, 'dist/index.html'), 'utf8'), f.template)
      for (const route of ['about', 'reading']) assert.equal(await readFile(path.join(f.root, `dist/${route}/index.html`), 'utf8'), f.template)
    })
  }
}

test('note links contribute only their visible labels to Chinese and English descriptions', async t => {
  const f = await fixture(t, { markdown: '# 正文\n\n[显示文本](#note "不应泄露的说明") 帮助读者了解主题。',
    translation: '# English title\n\n[Visible label](#note "Secret explanation") helps readers understand the topic.' })
  const result = f.run()
  assert.equal(result.status, 0, result.stderr)
  for (const read of [f.html, f.shell]) {
    for (const suffix of ['', 'en/']) {
      const html = await read(suffix)
      const description = html.match(/property="og:description" content="([^"]*)"/)[1]
      assert.ok(description.includes(suffix ? 'Visible label' : '显示文本'))
      assert.doesNotMatch(description, /#note|Secret explanation|不应泄露的说明/)
    }
  }
})

test('a missing translation fails before writing shells or share pages', async t => {
  const f = await fixture(t, { markdown: introduction, translation: '# Title\n\nAn introduction.' })
  await rm(path.join(f.root, 'public/reports/translation.md'))
  const result = f.run()
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /missing article body translation.md/)
  await assert.rejects(access(path.join(f.root, 'dist/share')))
  await assert.rejects(access(path.join(f.root, 'dist/reading')))
})

test('generation fails loudly without the Vite entry HTML', async t => {
  const f = await fixture(t, { markdown: introduction })
  await rm(path.join(f.root, 'dist/index.html'))
  const result = f.run()
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /Missing dist\/index.html; run vite build/)
})
