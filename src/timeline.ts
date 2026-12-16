import { generations } from './civilisation.ts'
import { aviation, countries } from './societyMap.ts'

// Both maps share the simulation clock. Only the flight world and the
// airport survey are fixed at the last generation.
export function timeline(redraw: () => void) {
  const panel = document.getElementById('history')!
  const slider = document.querySelector<HTMLInputElement>('#generation')!
  const play = document.getElementById('play')!
  const label = document.getElementById('epoch')!
  let timer = 0

  function playback(active: boolean) {
    clearInterval(timer)
    play.title = active ? 'Pause history' : 'Play history'
    play.setAttribute('aria-label', play.title)
    play.querySelector('path')!.setAttribute('d', active ? 'M8 5v14m8-14v14' : 'M6 4l13 8L6 20z')
    timer = active ? window.setInterval(() => {
      slider.stepUp()
      if (slider.valueAsNumber === generations) playback(false)
      redraw()
    }, 140) : 0
  }

  slider.min = '1'
  slider.max = String(generations)
  slider.value = slider.max
  slider.oninput = () => { playback(false); redraw() }
  play.onclick = () => {
    if (!timer && slider.valueAsNumber === generations) slider.value = '1'
    playback(!timer)
    redraw()
  }
  return {
    slider,
    get value() { return panel.hidden ? generations : slider.valueAsNumber },
    pause() { playback(false) },
    reset(g = generations) {
      playback(false)
      slider.value = String(g)
    },
    show(layer: number) {
      panel.hidden = layer < countries || layer === aviation
      if (panel.hidden && timer) playback(false)
      if (panel.hidden) return generations
      const g = slider.valueAsNumber
      label.textContent = 'Gen ' + g + ' / ' + generations
      return g
    },
  }
}
