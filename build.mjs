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

const license = await readFile('node_modules/gl-matrix/LICENSE.md', 'utf8')
const { outputFiles } = await build({
  banner: { js: '/* gl-matrix\n' + license + ' */' },
  entryPoints: ['src/main.ts'],
  bundle: true,
  loader: { '.mp3': 'dataurl' },
  minify: true,
  write: false,
  format: 'iife',
  target: 'es2022',
  legalComments: 'inline',
})
const favicon = await readFile('src/favicon.svg', 'utf8')
const html = (await readFile('index.html', 'utf8'))
  .replace('href="/src/favicon.svg"', `href="data:image/svg+xml,${encodeURIComponent(favicon)}"`)
  .replace(
    '<link rel="stylesheet" href="/src/style.css" />',
    '<style>' + (await readFile('src/style.css', 'utf8')) + '</style>',
  )
  .replace(
    '<script type="module" src="/src/main.ts"></script>',
    () => '<script>' + outputFiles[0].text + '</script>',
  )
if (/<link (?!rel="icon" href="data:image\/svg\+xml,)|<script [^>]*src=/.test(html)) {
  throw Error('Expected a standalone HTML file')
}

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
if (bytes > limit) {
  throw Error(`Standalone HTML exceeds the ${limit}-byte limit (${bytes} bytes)`)
}

await mkdir('dist', { recursive: true })
await writeFile('dist/Ridgeline.html', html)
console.log('dist/Ridgeline.html', bytes, 'bytes')
