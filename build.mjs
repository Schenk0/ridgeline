import { transform } from 'esbuild'
import { rolldown } from 'rolldown'
import { model, encode, decode } from './scripts/pack.mjs'
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'

const limit = 500_000

function kb(bytes) {
  return `${(bytes / 1000).toFixed(3)} KB`
}

function budget(bytes, maxBytes) {
  return bytes <= maxBytes ? `${kb(maxBytes - bytes)} remaining` : `${kb(bytes - maxBytes)} over limit`
}

function sizeRow(label, base, current) {
  const delta = current - base
  const sign = delta > 0 ? '+' : ''
  const percent = 100 * delta / base
  const digits = delta && (Math.abs(percent) < 0.01 || Math.abs(percent - 10) < 0.01) ? 5 : 2
  const [before, after, change] = [base, current, delta].map(n => n.toLocaleString('en-US'))
  return `| ${label} | ${before} | ${after} | ${sign}${change} | ${sign}${percent.toFixed(digits)}% |`
}

// The loading screen and module loader stay readable by the browser. Pack
// the game module with its UI templates, shaders and procedural assets.
async function pack(template, script, css, license) {
  const start = template.indexOf('<canvas')
  const end = template.indexOf('<div id="loading"')
  if (start < 0 || end <= start) throw Error('Missing game or loading screen')
  const ui = '<style>' + css + '</style>' + template.slice(start, end)
  const source = Buffer.from(`document.body.insertAdjacentHTML("afterbegin",${JSON.stringify(ui)});\n` + script)
  const packed = encode(Buffer.from(source))
  if (!source.equals(decode(packed.toString('latin1'), source.length))) throw Error('Game module round trip failed')
  // Free all the model tables before generating a planet. Decoding in a
  // worker also keeps the loading screen responsive on slower devices.
  const worker = await transform(`
    ${model}
    ${decode}
    onmessage = e => {
      const bytes = decode(e.data, ${source.length})
      postMessage(bytes, [bytes.buffer])
    }`, { minify: true, target: 'es2022' })
  const loader = await transform(`
    const url = source => URL.createObjectURL(new Blob([source], {type:'text/javascript'}))
    async function start() {
      const src = url(${JSON.stringify(worker.code)})
      const worker = new Worker(src)
      const bytes = await new Promise((resolve, reject) => {
        worker.onmessage = e => resolve(e.data)
        worker.onerror = reject
        worker.postMessage(document.getElementById('payload').textContent)
      })
      worker.terminate()
      URL.revokeObjectURL(src)
      let hash = 0
      for (const byte of bytes) hash = Math.imul(hash, 31) + byte | 0
      if (hash !== ${source.reduce((n, b) => Math.imul(n, 31) + b | 0, 0)}) throw Error('Damaged game data')
      document.getElementById('boot').remove()
      const module = url(bytes)
      try { await import(module) } finally { URL.revokeObjectURL(module) }
    }
    start().catch(error => document.getElementById('status').textContent = error.message || 'Could not load game')
  `, { minify: true, target: 'es2022' })
  const shell = (template.slice(0, start) + template.slice(end))
    .replace('UTF-8', 'windows-1252')
    .replace('<link rel="stylesheet" href="/style.css" />',
      '<style id="boot">body{background:#101618;color:white;text-align:center;padding-top:35vh;font:15px Arial}</style>')
    .replace('<script type="module" src="/main.ts"></script>', () =>
      `<script type="application/octet-stream" id="payload">${packed.toString('latin1')}</script>
       <script type="module">/* gl-matrix\n${license} */${loader.code}</script>`)
  return Buffer.from(shell.replace('…', '...'), 'latin1')
}

const benchmark = process.argv.includes('--benchmark')
async function standalone(template, entry, stylesheet, { banner, packed, classic } = {}) {
  const bundle = await rolldown({
    input: `src/${entry}`,
    transform: { define: { __BENCHMARK__: String(benchmark) } },
    platform: 'browser',
    plugins: [{
      name: 'compact-shaders',
      transform(code, id) {
        // JS minification preserves comments and indentation inside GLSL strings.
        // Keep line breaks for shader directives and TypeScript statement boundaries.
        if (/\/(shaders|globe|landscape|groundCover|sky|relief|ice)\.ts$/.test(id)) {
          return code.replace(/^ *\/\/.*$/gm, '').replace(/\n\s+/g, '\n')
        }
      },
    }],
  })
  const { output: [chunk] } = await bundle.generate({ format: classic ? 'iife' : 'es', minify: true, codeSplitting: false })
  await bundle.close()
  const script = chunk.code
  if (!benchmark && Object.keys(chunk.modules).some(path => path.endsWith('/scripts/guide.ts') && chunk.modules[path].renderedLength)) {
    throw Error('Benchmark controller included in the published game')
  }
  if (/<\/script/i.test(script)) throw Error('Unexpected closing script tag')
  const { code: css } = await transform(await readFile(`src/${stylesheet}`, 'utf8'), { loader: 'css', minify: true })
  template = template.replace(/\n\s+/g, '\n')
  if (benchmark) template = template.replace('<head>', '<head><meta name="benchmark">')
  const html = template
    .replace(`<link rel="stylesheet" href="/${stylesheet}" />`, () => `<style>${css}</style>`)
    .replace(
      `<script type="module" src="/${entry}"></script>`,
      () => (classic ? '<script>' : '<script type="module">') + (banner ? '/* gl-matrix\n' + banner + ' */' : '') + script + '</script>',
    )
  if (/<link (?!rel="icon" href="data:image\/svg\+xml,)|<script [^>]*src=/.test(html)) {
    throw Error(`Expected a standalone HTML file for ${entry}`)
  }
  return packed && !benchmark ? pack(template, script, css, banner) : html
}

async function writeStandalone(path, html) {
  const bytes = Buffer.byteLength(html)
  if (bytes > limit) throw Error(`${path} exceeds the ${limit}-byte limit (${bytes} bytes)`)
  await writeFile(path, html)
  console.log(path, bytes, 'bytes')
}

const license = await readFile('node_modules/gl-matrix/LICENSE.md', 'utf8')
const favicon = await readFile('src/favicon.svg', 'utf8')
const game = (await readFile('src/index.html', 'utf8'))
  .replace('href="/favicon.svg"', `href="data:image/svg+xml,${encodeURIComponent(favicon)}"`)
const html = await standalone(game, 'main.ts', 'style.css', { banner: license, packed: true })
const bytes = Buffer.byteLength(html)
if (benchmark) {
  await mkdir('dist', { recursive: true })
  await writeStandalone('dist/Benchmark.html', html)
  process.exit(0)
}
const { RIDGELINE_BASE_HTML, RIDGELINE_SIZE_OVERRIDE, GITHUB_STEP_SUMMARY, GITHUB_OUTPUT } = process.env
if (RIDGELINE_BASE_HTML) {
  const base = await readFile(RIDGELINE_BASE_HTML)
  const maxBytes = base.length + Math.floor(base.length / 10)
  const override = RIDGELINE_SIZE_OVERRIDE === 'true'
  const growthLimit = `10% PR growth limit (${maxBytes.toLocaleString('en-US')} bytes)`
  const summary = [
    '### Standalone HTML size',
    '',
    '| File | Before (bytes) | After (bytes) | Change (bytes) | Change (%) |',
    '| --- | ---: | ---: | ---: | ---: |',
    sizeRow('HTML', base.length, bytes),
    sizeRow('Gzip', gzipSync(base).length, gzipSync(html).length),
    '',
    `**${budget(bytes, maxBytes)}** · ${growthLimit}.${override ? ' Waived by `size-override`.' : ''}`,
    '',
    `**${budget(bytes, limit)}** · ${limit / 1000} KB uncompressed limit. Gzip is informational.`,
    '',
  ].join('\n')
  if (GITHUB_STEP_SUMMARY) await appendFile(GITHUB_STEP_SUMMARY, summary)
  if (GITHUB_OUTPUT) await appendFile(GITHUB_OUTPUT, `size_report<<EOF\n${summary}EOF\n`)
  console.log(`::notice title=Standalone HTML::${kb(base.length)} → ${kb(bytes)} (${budget(bytes, limit)})`)
  if (bytes > maxBytes && !override && bytes <= limit) {
    throw Error(`Exceeded the ${growthLimit} by ${kb(bytes - maxBytes)}. Reduce the file or apply the size-override label for a major overhaul.`)
  }
}

await mkdir('dist', { recursive: true })
await writeStandalone('dist/Ridgeline.html', html)
await writeFile('Ridgeline.html', html)
const planet = await readFile('src/planet.html', 'utf8')
await writeStandalone('dist/Planet.html', await standalone(planet, 'planet.ts', 'planet.css'))
const cities = await readFile('src/cities.html', 'utf8')
await writeStandalone('dist/Cities.html', await standalone(cities, 'cities.ts', 'cities.css'))
const boats = await readFile('src/boats.html', 'utf8')
// Keep the room usable on hosts that only allow inline classic scripts.
const room = await standalone(boats, 'boatRoom.ts', 'boats.css', { banner: license, classic: true })
await writeStandalone('dist/Boats.html', room)
const buildings = await readFile('src/buildings.html', 'utf8')
await writeStandalone('dist/Buildings.html',
  await standalone(buildings, 'buildingRoom.ts', 'buildings.css', { banner: license, classic: true }))
