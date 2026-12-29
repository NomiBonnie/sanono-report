import { readFile, stat, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { unified } from 'unified'
import remarkParse from 'remark-parse'

const root = fileURLToPath(new URL('../', import.meta.url))
const publicDir = path.join(root, 'public')
const site = 'https://report.sanono.xyz'
const brand = 'Sanono Research'
const fallbackImage = `${site}/og-default.jpg`
const parser = unified().use(remarkParse)

const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char])

// Read string literals through TypeScript's AST, preserving escapes and ignoring
// property order, quote style, interfaces, comments and `as const` assertions.
function unwrap(node) {
  while (node && (ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isParenthesizedExpression(node))) node = node.expression
  return node
}

async function readArticles() {
  const filename = path.join(root, 'src/data.ts')
  const source = ts.createSourceFile(filename, await readFile(filename, 'utf8'), ts.ScriptTarget.Latest, true)
  if (source.parseDiagnostics.length) throw new Error(`Cannot parse ${filename}: ${ts.flattenDiagnosticMessageText(source.parseDiagnostics[0].messageText, '\n')}`)
  const articles = []
  const ids = new Set()
  for (const [name, kind] of [['nomiReports', 'report'], ['nomiReadings', 'reading']]) {
    const declaration = source.statements.filter(ts.isVariableStatement)
      .flatMap(statement => [...statement.declarationList.declarations])
      .find(node => ts.isIdentifier(node.name) && node.name.text === name)
    const array = unwrap(declaration?.initializer)
    if (!array || !ts.isArrayLiteralExpression(array)) throw new Error(`${name} must be an array in src/data.ts`)
    for (const element of array.elements) {
      const object = unwrap(element)
      if (!ts.isObjectLiteralExpression(object)) throw new Error(`${name}: expected an article object`)
      const article = { kind }
      for (const property of object.properties) {
        if (!ts.isPropertyAssignment(property)) throw new Error(`${name}: expected named article fields`)
        const key = property.name.text
        if (!['id', 'title', 'subtitle', 'date', 'content', 'contentEn', 'contentEasy'].includes(key)) continue
        const value = unwrap(property.initializer)
        if (!ts.isStringLiteral(value) && !ts.isNoSubstitutionTemplateLiteral(value)) throw new Error(`${name}.${key} must be a string literal`)
        article[key] = value.text
      }
      for (const key of ['id', 'title', 'subtitle', 'date', 'content']) {
        if (!article[key]) throw new Error(`${name}: missing ${key} for ${article.id ?? 'article'}`)
      }
      if (!/^[a-zA-Z0-9_-]+$/.test(article.id)) throw new Error(`Unsafe article ID: ${article.id}`)
      if (ids.has(article.id)) throw new Error(`Duplicate share page ID: ${article.id}`)
      ids.add(article.id)
      articles.push(article)
    }
  }
  return articles
}

async function isFile(filename) {
  try { return (await stat(filename)).isFile() }
  catch (error) { if (error.code === 'ENOENT') return false; throw error }
}

async function readMarkdown(content, id) {
  for (const directory of ['reports', 'readings']) {
    const filename = path.resolve(publicDir, directory, `${content}.md`)
    if (!filename.startsWith(`${publicDir}${path.sep}`)) throw new Error(`Unsafe content path: ${content}`)
    if (await isFile(filename)) return { filename, markdown: await readFile(filename, 'utf8') }
  }
  throw new Error(`${id}: missing article body ${content}.md (searched public/reports and public/readings)`)
}

function plainText(node) {
  if (['image', 'imageReference', 'definition', 'code'].includes(node.type)) return ''
  if (node.type === 'html') return node.value
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, '')
  // Links (including [label](#note "explanation")) contribute only visible
  // children. URLs and title attributes must never leak into share descriptions.
  if (node.children) return node.children.map(plainText).join('')
  if (node.type === 'break') return ' '
  return node.value ?? ''
}

const cleanText = node => plainText(node).replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim()
const englishOnly = text => /[a-z]/i.test(text) && ![...text].some(char => /\p{Letter}/u.test(char) && !/\p{Script=Latin}/u.test(char))
const isMetadata = text => /^(?:(?:作者|分析者|日期|来源|原文|中文标题|研究模式|嘉宾|主持人|节目|时长|译者)\s*[:：｜|]|(?:author|source|date|guest|host|show|duration|speakers|chinese title|english source file)\s*:|NOMI Research\b|本文经作者授权|The English original and its Chinese translation)/i.test(text)

function paragraphs(node) {
  if (node.type === 'paragraph') return [node]
  if (node.type === 'blockquote') return node.children.flatMap(paragraphs)
  return []
}

function descriptionFor(tree, article, lang) {
  const acceptable = node => {
    const text = cleanText(node).replace(/^NOMI[’']?s? Note\s*[:：—-]?\s*/i, '')
    // Exclude bylines like “Paul Graham, March 2026”, but keep short prose
    // paragraphs in easy reading so they can be joined to reach the target.
    const byline = node.children?.length === 1 && node.children[0].type === 'emphasis' && /\b20\d{2}\b/.test(text)
    return text && !isMetadata(text) && !byline && (lang !== 'en' || englishOnly(text)) ? text : ''
  }
  const firstSection = tree.children.findIndex(node => node.type === 'heading' && node.depth >= 2)
  const opening = firstSection < 0 ? tree.children : tree.children.slice(0, firstSection)
  const note = opening.filter(node => node.type === 'blockquote').flatMap(paragraphs).map(acceptable).filter(Boolean)
  const body = tree.children.flatMap(paragraphs).map(acceptable).filter(Boolean)
  const parts = [...new Set([...note, ...body])]
  if (lang === 'zh') parts.unshift(cleanText(parser.parse(article.subtitle)))
  if (!parts.length) throw new Error(`${article.id}/${lang}: no usable introduction found`)
  const min = lang === 'en' ? 140 : 80
  const max = lang === 'en' ? 200 : 140
  let description = ''
  for (const part of parts) {
    if (description) description += /[。！？.!?…]$/.test(description) || lang === 'en' ? ' ' : '。'
    description += part
    if ([...description].length >= min) break
  }
  const chars = [...description]
  if (chars.length <= max) return description
  const clipped = chars.slice(0, max - 1).join('')
  const sentences = [...clipped.matchAll(/[。！？.!?](?:\s|$)/g)]
  const end = sentences.at(-1)
  if (end && [...clipped.slice(0, end.index + 1)].length >= min) return clipped.slice(0, end.index + 1)
  const boundary = lang === 'en' ? clipped.lastIndexOf(' ') : -1
  return (boundary >= min ? clipped.slice(0, boundary) : clipped).trimEnd().replace(/[,，;；:：、—-]+$/, '') + '…'
}

function firstImage(tree) {
  const definitions = new Map()
  const nodes = []
  function visit(node) {
    nodes.push(node)
    if (node.type === 'definition') definitions.set(node.identifier, node.url)
    node.children?.forEach(visit)
  }
  visit(tree)
  for (const node of nodes) {
    if (node.type === 'image') return node.url
    if (node.type === 'imageReference' && definitions.has(node.identifier)) return definitions.get(node.identifier)
    if (node.type === 'html') {
      const match = node.value.replace(/<!--[\s\S]*?-->/g, '').match(/<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i)
      if (match) return match[1] ?? match[2] ?? match[3]
    }
  }
}

async function imageFor(tree, filename, label) {
  const reference = firstImage(tree)
  if (!reference) return fallbackImage
  try {
    // /images, images, ../images and URLs from an old domain all map to the
    // local public asset. Other relative paths resolve beside the Markdown.
    const source = reference.replace(/&amp;/g, '&')
    const documentPath = '/' + path.relative(publicDir, filename).split(path.sep).join('/')
    const url = new URL(source, `${site}${documentPath}`)
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('unsupported image scheme')
    let pathname = decodeURIComponent(url.pathname)
    const images = pathname.indexOf('/images/')
    if (images >= 0) pathname = pathname.slice(images)
    const local = path.resolve(publicDir, `.${pathname}`)
    if (!local.startsWith(`${publicDir}${path.sep}`) || !await isFile(local)) throw new Error(`file not found: ${pathname}`)
    return new URL(pathname.split('/').map(encodeURIComponent).join('/'), site).href
  } catch (error) {
    console.warn(`[share] ${label}: image ${reference}: ${error.message}; using og-default.jpg`)
    return fallbackImage
  }
}

function renderMetadata({ title, description, image, url, lang, date }) {
  const meta = (attribute, name, value) => `    <meta ${attribute}="${escapeHtml(name)}" content="${escapeHtml(value)}" />`
  return [
    meta('name', 'description', description),
    ...Object.entries({ 'og:title': title, 'og:description': description, 'og:image': image, 'og:url': url,
      'og:type': 'article', 'og:site_name': brand, 'og:locale': lang === 'en' ? 'en_US' : 'zh_CN',
      'article:published_time': date }).map(([key, value]) => meta('property', key, value)),
    ...Object.entries({ 'twitter:card': 'summary_large_image', 'twitter:title': title,
      'twitter:description': description, 'twitter:image': image }).map(([key, value]) => meta('name', key, value)),
  ].join('\n')
}

function renderArticleShell(template, page) {
  // Reuse Vite's entry verbatim apart from metadata. Its absolute asset paths
  // already include the deployment base (/ or /sanono-report/), even at depth.
  return template
    .replace(/<html\b[^>]*>/i, `<html lang="${page.lang === 'en' ? 'en' : 'zh-CN'}">`)
    .replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${escapeHtml(page.title)} · ${brand}</title>`)
    .replace(/\s*<meta\b[^>]*(?:name|property)=["'](?:description|og:[^"']+|twitter:[^"']+|article:[^"']+)["'][^>]*>/gi, '')
    .replace(/\s*<link\b[^>]*rel=["']canonical["'][^>]*>/gi, '')
    .replace(/<\/head>/i, () => `${renderMetadata(page)}\n    <link rel="canonical" href="${escapeHtml(page.url)}" />\n  </head>`)
}

function renderPage({ title, description, image, url, destination, lang, date }) {
  const tags = renderMetadata({ title, description, image, url, lang, date })
  return `<!doctype html>
<html lang="${lang === 'en' ? 'en' : 'zh-CN'}">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(title)} · ${brand}</title>
${tags}
    <link rel="canonical" href="${escapeHtml(url)}" />
    <style>
      :root { color-scheme: light; background: #f7f3ea; color: #24231f; font-family: Georgia, "Songti SC", SimSun, serif; }
      * { box-sizing: border-box; }
      body { margin: 0; }
      main { max-width: 720px; margin: 0 auto; padding: 64px 32px; }
      .brand { display: block; padding-bottom: 24px; border-bottom: 1px solid #d8d0c2; font-size: 14px; letter-spacing: .12em; }
      .date { display: block; margin-top: 32px; color: #625e54; font-size: 14px; font-variant-numeric: tabular-nums; }
      h1 { margin: 16px 0 24px; font-size: clamp(28px, 5vw, 44px); font-weight: 400; line-height: 1.35; overflow-wrap: anywhere; }
      p { max-width: 70ch; margin: 0 0 32px; color: #625e54; font-size: 17px; line-height: 1.9; overflow-wrap: anywhere; }
      img { display: block; width: 100%; height: auto; margin: 0 0 32px; border: 1px solid #d8d0c2; }
      .read { display: inline-block; padding: 12px 24px; border: 1px solid #625e54; color: inherit; font-size: 15px; text-decoration: none; }
      .read:hover { background: #24231f; color: #f7f3ea; }
      a:focus-visible { outline: 2px solid #625e54; outline-offset: 4px; }
      ::selection { color: #f7f3ea; background: #625e54; }
      @media (max-width: 480px) { main { padding: 32px 24px; } }
    </style>
    <script>location.replace(${JSON.stringify(destination).replace(/</g, '\\u003c')});</script>
  </head>
  <body>
    <main>
      <span class="brand">${brand}</span>
      <time class="date" datetime="${escapeHtml(date)}">${escapeHtml(date)}</time>
      <h1>${escapeHtml(title)}</h1>
      <p>${escapeHtml(description)}</p>
      <img src="${escapeHtml(image)}" alt="${escapeHtml(title)}" />
      <a class="read" href="${escapeHtml(destination)}">${lang === 'en' ? 'Read article' : '阅读全文'} →</a>
    </main>
  </body>
</html>
`
}

async function main() {
  if (!await isFile(path.join(publicDir, 'og-default.jpg'))) throw new Error('Missing public/og-default.jpg')
  const entryPath = path.join(root, 'dist/index.html')
  if (!await isFile(entryPath)) throw new Error('Missing dist/index.html; run vite build before generating article pages')
  const template = await readFile(entryPath, 'utf8')
  const pages = []
  for (const article of await readArticles()) {
    for (const [lang, field] of [['zh', 'content'], ['en', 'contentEn'], ['easy', 'contentEasy']]) {
      if (!article[field]) continue
      const { filename, markdown } = await readMarkdown(article[field], article.id)
      const tree = parser.parse(markdown.replace(/^\uFEFF/, '').replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, ''))
      const heading = tree.children.find(node => node.type === 'heading' && node.depth === 1)
      const title = (lang !== 'zh' && heading && cleanText(heading)) || article.title
      const suffix = lang === 'zh' ? '' : `${lang}/`
      const sharePath = `/share/${article.id}/${suffix}`
      const articlePath = `/${article.kind}/${article.id}${lang === 'zh' ? '' : `/${lang}`}`
      const page = { title, description: descriptionFor(tree, article, lang),
        image: await imageFor(tree, filename, `${article.id}/${lang}`), url: `${site}${articlePath}`,
        destination: `${site}${articlePath}`, lang, date: article.date }
      pages.push({ sharePath, articlePath, share: renderPage(page), shell: renderArticleShell(template, page) })
    }
  }
  // Validate all bodies before writing any pages; a missing translation fails the build.
  async function writePage(route, html) {
    const directory = path.join(root, 'dist', route)
    await mkdir(directory, { recursive: true })
    await writeFile(path.join(directory, 'index.html'), html)
  }
  async function writeArticleShell(route, html) {
    await writePage(route, html)
    // Static hosts resolve /reading/id and /reading/id/en to these files
    // without first redirecting to the corresponding directory URL.
    await writeFile(`${path.join(root, 'dist', route)}.html`, html)
  }
  for (const { sharePath, articlePath, share, shell } of pages) {
    await writePage(sharePath, share)
    await writeArticleShell(articlePath, shell)
  }
  // These existing navigation routes should also work on a direct request.
  for (const route of ['/about', '/reading']) await writePage(route, template)
  console.log(`[share] Generated ${pages.length} share pages.`)
  console.log(`[articles] Generated ${pages.length} article shells and extensionless-route copies, plus /about and /reading.`)
}

main().catch(error => { console.error(`[share] ${error.message}`); process.exitCode = 1 })
