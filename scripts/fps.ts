import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright'
import { profiles } from '../src/flight.ts'
import { summarize, type Frame } from './frames.ts'

const { values } = parseArgs({
  options: {
    route: { type: 'string', default: 'valley' },
    aircraft: { type: 'string', default: 'cub' },
    seed: { type: 'string', default: '458' },
    viewport: { type: 'string', default: '1280x720' },
    warmup: { type: 'string', default: '5' },
    duration: { type: 'string', default: '20' },
    headed: { type: 'boolean', default: false },
    software: { type: 'boolean', default: false },
    html: { type: 'string' },
    help: { type: 'boolean' },
  },
})
if (values.help) {
  console.log(`Run a guided flight in Chromium. Setup: pnpm exec playwright install chromium --no-shell
pnpm fps [--route valley|city] [--aircraft cub|raptor|blackbird|spirit] [--seed 458] [--viewport 1280x720]
         [--warmup 5] [--duration 20] [--headed] [--software] [--html path]
Times are in seconds. Pass --html to measure a saved benchmark build instead of rebuilding.`)
  process.exit()
}

const { aircraft, headed, software, route } = values
if (route !== 'valley' && route !== 'city') throw Error('Expected --route valley or city')
const seed = Number(values.seed)
const warmup = Number(values.warmup)
const duration = Number(values.duration)
const [width, height] = values.viewport.split('x').map(Number)
if (!Object.hasOwn(profiles, aircraft)) throw Error('Unknown aircraft: ' + aircraft)
if (!Number.isInteger(seed) || seed < 1 || seed > 999999) throw Error('Expected --seed 1 to 999999')
if (!/^[1-9]\d*x[1-9]\d*$/.test(values.viewport)) throw Error('Expected --viewport WIDTHxHEIGHT')
if (!Number.isFinite(warmup + duration) || warmup < 0 || duration <= 0)
  throw Error('Expected --warmup >= 0 and --duration > 0 in seconds')

if (!values.html) execFileSync(process.execPath, ['build.mjs', '--benchmark'], { stdio: ['ignore', 2, 2] })
const browser = await chromium.launch({
  channel: 'chromium',
  headless: !headed,
  args: software
    ? ['--use-angle=swiftshader']
    : !headed && process.platform === 'linux'
      ? ['--enable-gpu', '--use-angle=vulkan']
      : [],
})
try {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
  let pageError: Error | undefined
  page.once('pageerror', (error) => { pageError = error })
  await page.goto(pathToFileURL(values.html ?? 'dist/Benchmark.html').href)
  // Unpacking happens before the canvas exists and can be slow on busy hosts.
  const renderer = await page.locator('#scene').evaluate((canvas: HTMLCanvasElement) => {
    const gl = canvas.getContext('webgl2')
    const info = gl?.getExtension('WEBGL_debug_renderer_info')
    if (!gl || !info) throw Error('Cannot identify WebGL 2 renderer. Check GPU access or try --software.')
    return String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))
  }, undefined, { timeout: 120_000 })
  if (!software && /swiftshader|llvmpipe|softpipe|software|basic render driver/i.test(renderer))
    throw Error(`Detected software renderer: ${renderer}. Try --headed or explicitly use --software.`)

  // Use the game's settings so terrain generation and adaptive detail run as shipped.
  async function waitForTerrain() {
    await page.waitForFunction(() => {
      if (document.querySelector('progress')!.hidden) throw Error(document.querySelector('#status')!.textContent!)
      return document.querySelector<HTMLElement>('#loading')!.hidden
    }, undefined, { timeout: 120_000 })
    if (pageError) throw pageError
  }
  await waitForTerrain()
  await page.evaluate(({ aircraft, seed, route }) => {
    document.body.dataset.route = route
    document.querySelector<HTMLButtonElement>('#settings')!.click()
    document.querySelector<HTMLSelectElement>('#aircraft')!.value = aircraft
    document.querySelector<HTMLSelectElement>('#start')!.value = 'valley'
    document.querySelector<HTMLInputElement>('#seed')!.valueAsNumber = seed
    document.querySelector<HTMLButtonElement>('#apply')!.click()
  }, { aircraft, seed, route })
  await waitForTerrain()

  // Bound the wait even if Chromium stops scheduling animation frames.
  const samples = await page.waitForFunction(measureFlight, { warmup, duration }, {
    timeout: (warmup + duration) * 1000 + 30_000,
  })
  const frames = await samples.jsonValue()
  if (pageError) throw pageError
  if (route === 'city' && !frames[0].timing) throw Error('Rebuild Benchmark.html with city route support')
  const report = {
    chromium: browser.version(),
    renderer,
    headed,
    software,
    aircraft,
    route,
    seed,
    viewport: values.viewport,
    warmupSeconds: warmup,
    durationSeconds: duration,
    ...summarize(frames),
  }
  console.log(JSON.stringify(report, null, 2))
} finally {
  await browser.close()
}

// Runs in Chromium, with no round trips to Node during the sample.
function measureFlight({ warmup, duration }: { warmup: number; duration: number }) {
  const scene = document.querySelector<HTMLCanvasElement>('#scene')!
  const mode = document.querySelector('#mode')
  if (!mode && !document.querySelector('meta[name=benchmark]'))
    throw Error('Use a saved Benchmark.html. The published game contains no autopilot.')
  const gl = scene.getContext('webgl2')!
  const frames: Frame[] = []

  // renderer.ts scales clouds into the scenery buffer once per flight draw.
  // Its LINEAR blit gives us both a draw signal and the actual scenery size.
  let width = 0
  let height = 0
  const blit = gl.blitFramebuffer.bind(gl)
  gl.blitFramebuffer = (...args) => {
    if (args[9] === gl.LINEAR) {
      width = args[6]
      height = args[7]
    }
    blit(...args)
  }
  return new Promise<Frame[]>((resolve, reject) => {
    document.addEventListener('visibilitychange', () => reject(Error('Flight visibility changed')))
    const start = performance.now()
    function sample(now: number) {
      if (document.hidden || !scene.classList.contains('flying') || (mode && mode.textContent !== 'Guided flight'))
        return reject(Error('Guided flight interrupted'))
      if (!width || gl.isContextLost()) return reject(Error('Missing WebGL scenery draw'))
      if (now - start >= warmup * 1000) {
        frames.push({ time: now, width, height, timing: window.flightTiming })
        if (now - frames[0].time >= duration * 1000) return resolve(frames)
      }
      width = 0
      requestAnimationFrame(sample)
    }
    requestAnimationFrame(sample)
  })
}
