import { civilisation, generations } from './civilisation.ts'
import { profiles, type Kind } from './flight.ts'
import type { Planet } from './geology.ts'
import { orientation, type globe } from './globe.ts'

const silhouettes = {
  cub: 'M22 9h4l1 6h18q3 0 3 3v4H27l-2 12 7 2v3H16v-3l7-2-2-12H0v-4q0-3 3-3h18Z',
  blackbird: 'M24 0l4 15 3 5 2-10 2 11 8 15-8-2-1 6h-3l-1-7-2 9h-8l-2-9-1 7h-3l-1-6-8 2 8-15 2-11 2 10 3-5Z',
  raptor: 'M24 2l4 11 5-2-1 6 11 10v5l-11-2 6 8v4l-10-4v3h-8v-3l-10 4v-4l6-8-11 2v-5l11-10-1-6 5 2Z',
  spirit: 'M0 33 24 13l24 20-12-5-3 4-5-3-4 5-4-5-5 3-3-4Z',
} satisfies Record<Kind, string>

const el = (id: string) => document.getElementById(id)!

export async function mainMenu(
  planet: Planet,
  renderer: ReturnType<typeof globe>,
  initial: Kind,
  prepare: () => Promise<void>,
) {
  const menu = el('menu')
  const panel = document.querySelector<HTMLDialogElement>('#panel')!
  const earth = document.querySelector<HTMLCanvasElement>('#earth')!
  const lights = document.querySelector<HTMLCanvasElement>('#earth-pins')!
  const form = document.querySelector<HTMLFormElement>('#departure')!
  const ctx = lights.getContext('2d')!
  const progress = document.querySelector('progress')!
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const { grid } = planet
  const { towns } = civilisation(planet)
  el('planet').append(earth, lights)
  menu.hidden = false

  let choice = initial
  const radios = Object.entries(silhouettes).map(([id, path], index) => {
    const kind = id as Kind
    const label = document.createElement('label')
    label.innerHTML = `<input type="radio" name="plane"><svg viewBox="0 0 48 48" aria-hidden="true"><path d="${path}"/></svg>${profiles[kind].name}<small>${index + 1}</small>`
    const input = label.querySelector('input')!
    input.checked = kind === initial
    input.onchange = () => { choice = kind }
    el('planes').append(label)
    return input
  })
  const events = new AbortController()
  const { signal } = events
  const selected = new Promise<Kind>(resolve => {
    form.onsubmit = e => {
      e.preventDefault()
      form.inert = true
      el('depart').textContent = 'Preparing flight…'
      resolve(choice)
    }
    window.addEventListener('keydown', e => {
      if (panel.open || form.inert || e.altKey || e.ctrlKey || e.metaKey || e.repeat) return
      const radio = radios[Number(e.key) - 1]
      if (radio) {
        radio.click()
        radio.focus()
      } else if (e.key === 'Enter' && (e.target === document.body || e.target instanceof HTMLInputElement)) {
        e.preventDefault()
        form.requestSubmit()
      }
    }, { signal })
  })
  el('options').onclick = () => panel.showModal()

  // Replay the seed's recorded settlement growth as runway tiles finish.
  // The planet and both map canvases go straight back to the planner on launch.
  let longitude = 2.5, last = 0, timer = 0
  function draw() {
    clearTimeout(timer)
    if (document.hidden || panel.open) {
      last = 0
      return
    }
    const now = performance.now()
    if (last && !motion.matches) longitude -= (now - last) * .000045
    last = now
    const size = Math.min(960, Math.round(earth.clientWidth * devicePixelRatio))
    if (earth.width !== size || earth.height !== size) {
      earth.width = earth.height = lights.width = lights.height = size
    }
    const frame = orientation(longitude, .15)
    const scale = size * .445
    renderer.draw({ frame, scale, layer: 0, stage: 0, grid: false, faults: false,
      displacement: 0, moving: true, sun: [-.78, .51, .36] })
    const generation = motion.matches ? generations : Math.round(progress.value * generations)
    ctx.clearRect(0, 0, size, size)
    ctx.fillStyle = '#ffdb86'
    for (const { cell, history } of towns) {
      const population = history[generation]
      if (!population) continue
      const dot = (i: number) => frame[i] * grid.x[cell] + frame[i+1] * grid.y[cell] + frame[i+2] * grid.z[cell]
      const z = dot(6)
      if (z <= 0) continue
      const x = dot(0), y = dot(3)
      const r = Math.min(2.6, .5 + Math.sqrt(population) / 220) * size / 720
      ctx.globalAlpha = Math.min(1, z * 5) * .85
      ctx.fillRect(size / 2 + scale * x - r, size / 2 - scale * y - r, 2 * r, 2 * r)
    }
    ctx.globalAlpha = 1
    if (!motion.matches) timer = window.setTimeout(draw, 50)
  }
  window.addEventListener('resize', draw, { signal })
  document.addEventListener('visibilitychange', draw, { signal })
  motion.addEventListener('change', draw, { signal })
  panel.addEventListener('close', draw, { signal })
  try {
    draw()
    await prepare()
    draw()
    return await selected
  } finally {
    clearTimeout(timer)
    events.abort()
    el('orbit').prepend(earth, lights)
    menu.remove()
  }
}
