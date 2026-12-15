import { transform } from 'esbuild'
import { rolldown } from 'rolldown'
import { parseSync } from 'rolldown/utils'
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { deflateSync, gzipSync } from 'node:zlib'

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

// Pack only the procedural graphics and sound module. Keep the application,
// flight loop and UI inline. A blob URL lets the browser load the ES module
// directly from memory, even when the game is opened from file://.
function inlineAssets(output) {
  const app = output.find(chunk => chunk.isEntry)
  const assets = output.find(chunk => chunk.name === 'assets')
  if (output.length !== 2 || assets?.imports.length !== 0 || app.imports.length !== 1 ||
      app.imports[0] !== assets.fileName || output.some(chunk => chunk.dynamicImports.length)) {
    throw Error('Expected one application and one self-contained asset module')
  }
  const [declaration] = parseSync(app.fileName, app.code).program.body
  if (declaration.type !== 'ImportDeclaration') throw Error('Expected a static asset import')
  const bindings = declaration.specifiers.map(spec => {
    if (spec.type !== 'ImportSpecifier') throw Error('Expected named asset imports')
    return spec.imported.name + ':' + spec.local.name
  })
  const data = deflateSync(assets.code, { level: 9 }).toString('base64')
  return `async function loadAssets() {
    const bytes = Uint8Array.from(atob("${data}"), c => c.charCodeAt(0))
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'))
    const url = URL.createObjectURL(new Blob([await new Response(stream).arrayBuffer()], {type:'text/javascript'}))
    try { return await import(url) } finally { URL.revokeObjectURL(url) }
  }
  const {${bindings}} = await loadAssets().catch(error => {
    document.getElementById('status').textContent = 'Could not load graphics and sound. ' + error.message
    throw error
  });
  ` + app.code.slice(declaration.end)
}

async function standalone(template, entry, stylesheet, banner) {
  const game = entry === 'src/main.ts'
  const bundle = await rolldown({
    input: entry,
    platform: 'browser',
    plugins: [{
      name: 'strip-shader-comments',
      transform(code, id) {
        // JavaScript minifiers leave line comments inside GLSL strings intact.
        if (/\/(shaders|globe|landscape)\.ts$/.test(id)) return code.replace(/^ *\/\/.*$/gm, '')
      },
    }],
  })
  const { output } = await bundle.generate({
    format: 'es',
    minify: true,
    codeSplitting: game && {
      groups: [{ name: 'assets', test: /\/(renderer|globe|sounds)\.ts$/, includeDependenciesRecursively: true }],
    },
  })
  await bundle.close()
  const script = game ? inlineAssets(output) : output[0].code
  if (/<\/script/i.test(script)) throw Error('Unexpected closing script tag')
  const { code: css } = await transform(await readFile(stylesheet, 'utf8'), { loader: 'css', minify: true })
  const html = template.replace(/^ +/gm, '')
    .replace(`<link rel="stylesheet" href="/${stylesheet}" />`, () => `<style>${css}</style>`)
    .replace(
      `<script type="module" src="/${entry}"></script>`,
      () => '<script type="module">' + (banner ?? '') + script + '</script>',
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
const html = await standalone(game, 'src/main.ts', 'src/style.css', '/* gl-matrix\n' + license + ' */')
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
