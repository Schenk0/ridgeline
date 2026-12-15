import { build } from 'esbuild'
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'

const limit = 500_000

function kb(bytes) {
  return `${(bytes / 1000).toFixed(3)} KB`
}

function sizeRow(label, base, current) {
  const delta = current - base
  const sign = delta > 0 ? '+' : ''
  const percent = 100 * delta / base
  const digits = delta && Math.abs(percent) < 0.01 ? 4 : 2
  const [before, after, change] = [base, current, delta].map(n => n.toLocaleString('en-US'))
  return `| ${label} | ${before} | ${after} | ${sign}${change} | ${sign}${percent.toFixed(digits)}% |`
}

async function standalone(template, entry, stylesheet, banner) {
  const { outputFiles } = await build({
    banner,
    entryPoints: [entry],
    bundle: true,
    minify: true,
    write: false,
    format: 'iife',
    target: 'es2022',
    legalComments: 'inline',
  })
  const css = await readFile(stylesheet, 'utf8')
  const html = template
    .replace(`<link rel="stylesheet" href="/${stylesheet}" />`, () => `<style>${css}</style>`)
    .replace(
      `<script type="module" src="/${entry}"></script>`,
      () => '<script>' + outputFiles[0].text + '</script>',
    )
  if (/<link (?!rel="icon" href="data:image\/svg\+xml,)|<script [^>]*src=/.test(html)) {
    throw Error(`Expected a standalone HTML file for ${entry}`)
  }
  return html
}

async function writeStandalone(path, html) {
  const bytes = Buffer.byteLength(html)
  if (bytes > limit) throw Error(`${path} exceeds the ${limit}-byte limit (${bytes} bytes)`)
  await writeFile(path, html)
  console.log(path, bytes, 'bytes')
}

const license = await readFile('node_modules/gl-matrix/LICENSE.md', 'utf8')
const favicon = await readFile('src/favicon.svg', 'utf8')
const game = (await readFile('index.html', 'utf8'))
  .replace('href="/src/favicon.svg"', `href="data:image/svg+xml,${encodeURIComponent(favicon)}"`)
const html = await standalone(game, 'src/main.ts', 'src/style.css', { js: '/* gl-matrix\n' + license + ' */' })
const bytes = Buffer.byteLength(html)
const { RIDGELINE_BASE_HTML, GITHUB_STEP_SUMMARY, GITHUB_OUTPUT } = process.env
if (RIDGELINE_BASE_HTML && GITHUB_STEP_SUMMARY) {
  const base = await readFile(RIDGELINE_BASE_HTML)
  const budget = bytes <= limit ? `${kb(limit - bytes)} remaining` : `${kb(bytes - limit)} over limit`
  const summary = [
    '### Standalone HTML size',
    '',
    '| File | Before (bytes) | After (bytes) | Change (bytes) | Change (%) |',
    '| --- | ---: | ---: | ---: | ---: |',
    sizeRow('HTML', base.length, bytes),
    sizeRow('Gzip', gzipSync(base).length, gzipSync(html).length),
    '',
    `**${budget}** · ${limit / 1000} KB uncompressed limit. Gzip is informational.`,
    '',
  ].join('\n')
  await appendFile(GITHUB_STEP_SUMMARY, summary)
  if (GITHUB_OUTPUT) await appendFile(GITHUB_OUTPUT, `size_report<<EOF\n${summary}EOF\n`)
  console.log(`::notice title=Standalone HTML::${kb(base.length)} → ${kb(bytes)} (${budget})`)
}

await mkdir('dist', { recursive: true })
await writeStandalone('dist/Ridgeline.html', html)
const planet = await readFile('planet.html', 'utf8')
await writeStandalone('dist/Planet.html', await standalone(planet, 'src/planet.ts', 'src/planet.css'))
