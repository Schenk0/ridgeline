import { build } from 'esbuild'
import { mkdir, readFile, writeFile } from 'node:fs/promises'

const license = await readFile('node_modules/gl-matrix/LICENSE.md', 'utf8')
const { outputFiles } = await build({
  banner: { js: '/* gl-matrix\n' + license + ' */' },
  entryPoints: ['src/main.ts'],
  bundle: true,
  minify: true,
  write: false,
  format: 'iife',
  target: 'es2022',
  legalComments: 'inline',
})
const html = (await readFile('index.html', 'utf8'))
  .replace(
    '<link rel="stylesheet" href="/src/style.css" />',
    '<style>' + (await readFile('src/style.css', 'utf8')) + '</style>',
  )
  .replace(
    '<script type="module" src="/src/main.ts"></script>',
    () => '<script>' + outputFiles[0].text + '</script>',
  )
if (/<link |<script [^>]*src=/.test(html)) throw Error('Expected a standalone HTML file')
await mkdir('dist', { recursive: true })
await writeFile('dist/Ridgeline.html', html)
console.log('dist/Ridgeline.html', Buffer.byteLength(html), 'bytes')
