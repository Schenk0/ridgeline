import { clamp, random, tau } from './noise.ts'

// The highest noise band is below 10 kHz. Web Audio resamples these mono
// buffers to the device rate and handles all pitch changes during flight.
const rate = 24000
const sin = (cycles: number) => Math.sin(tau * cycles)

export function flightSounds() {
  const rand = random(458)

  // Two bandpass filters in series give noise a distinct resonance. Compensate
  // for bandwidth so a narrow whistle and a broad rush mix at similar levels.
  function band(hz: number, width: number) {
    const w = tau * hz / rate
    const a = Math.sin(w) * width / (2 * hz)
    const b = 2 * Math.cos(w) / (1 + a)
    const c = (a - 1) / (1 + a)
    const gain = Math.sqrt(6 * (a / (1 + a)) ** 3)
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0, z1 = 0, z2 = 0
    return () => {
      const x = rand() * 2 - 1
      const y = x - x2 + b * y1 + c * y2
      const z = y - y2 + b * z1 + c * z2
      x2 = x1
      x1 = x
      y2 = y1
      y1 = y
      z2 = z1
      z1 = z
      return z * gain
    }
  }

  // Irregular short bursts for stones, breaking metal and spray.
  function bursts(perSecond: number, decay: number) {
    const fade = Math.exp(-1 / (rate * decay))
    let level = 0, attack = 0
    return () => {
      level *= fade
      if (rand() * rate < perSecond) level += rand() ** 2
      attack += (level - attack) * 0.12
      return attack
    }
  }

  function sound(seconds: number, rms: number | null, wave: (t: number) => number, loop = false) {
    const length = Math.round(seconds * rate)
    const buffer = new AudioBuffer({ length, sampleRate: rate })
    const data = buffer.getChannelData(0)
    const overlap = loop ? rate * 0.15 : 0
    for (let i = 0; i < length; i++) data[i] = wave(i / rate)
    // Continue the waveform across the wrap and blend into its first samples.
    for (let i = 0; i < overlap; i++) {
      const angle = i / overlap * Math.PI / 2
      data[i] = wave((length + i) / rate) * Math.cos(angle) + data[i] * Math.sin(angle)
    }
    // Pure tones have their own amplitude envelopes. Level the noisy sounds
    // by their average power and soften peaks before mixing.
    if (rms === null) return buffer
    let energy = 0
    for (let i = 0; i < length; i++) energy += data[i] ** 2
    const gain = rms / Math.sqrt(energy / length)
    for (let i = 0; i < length; i++) data[i] = Math.tanh(data[i] * gain)
    return buffer
  }

  // Fan and compressor tones wander independently of the exhaust.
  const bearing = band(148, 106), caseNoise = band(330, 245), hiss = band(3200, 3900)
  const turbine = sound(2.2, 0.17, t =>
    0.46 * bearing() + 0.31 * caseNoise() + 0.5 * hiss() +
    0.56 * sin(698 * t + 0.21 * sin(1.4 * t)) +
    (0.75 + 0.18 * sin(1.8 * t)) * sin(1656 * t + 0.51 * sin(6.1 * t) + 0.4 * sin(2 * t)), true)

  const intake = band(1280, 1370), air = band(3100, 1800)
  const whine = sound(1.72, 0.17, t => {
    const cycle = 251 * t + 0.18 * sin(0.7 * t) + 0.013 * sin(9 * t)
    return sin(7 * cycle) + 0.27 * sin(9 * cycle) + 0.2 * sin(10 * cycle)
      + 0.47 * intake() + 0.26 * air()
  }, true)

  const jet = band(178, 181), throat = band(715, 792), plume = band(1680, 1460)
  const roar = sound(2.23, 0.17, t =>
    (jet() + 0.5 * throat() + 0.155 * plume()) * (1 - 0.16 * sin(0.45 * t)), true)
  const flame = band(134, 135), crackle = band(570, 780), tail = band(1990, 2420)
  const burner = sound(2.18, 0.17, () => flame() + 0.4 * crackle() + 0.28 * tail(), true)

  // The propeller's blade passes also modulate the noisy part of the engine.
  const piston = band(206, 170), blades = band(510, 208), propWash = band(762, 494)
  const propeller = sound(2, 0.17, t => {
    const cycle = 36.5 * t + 0.04 * sin(1.5 * t) + 0.005 * sin(10 * t)
    return 0.8 * sin(cycle) + sin(2 * cycle + 0.1) + 0.89 * sin(3 * cycle + 0.45)
      + 0.22 * sin(4 * cycle) + 0.25 * sin(6 * cycle) + 0.42 * piston()
      + (0.3 * blades() + 0.2 * propWash()) * (1 + 0.64 * sin(cycle))
  }, true)

  const ridgeLow = band(249, 328), ridgeHigh = band(958, 1150), breeze = band(1650, 1220)
  const ridge = sound(3.65, 0.17, t =>
    (ridgeLow() + 0.87 * ridgeHigh() + 0.35 * breeze()) * (1 + 0.12 * sin(0.274 * t)), true)
  const howl = band(355, 33), whistle = band(514, 136), wake = band(741, 209)
  const gust = sound(2.9, 0.17, t => {
    const swell = sin(0.35 * t)
    return (0.86 - 0.55 * swell) * howl() + (0.75 + 0.29 * swell) * whistle() + 0.55 * wake()
  }, true)

  const tread = band(88, 73), bumps = band(215, 190), gravel = band(818, 974)
  const stones = bursts(88, 0.007)
  const rolling = sound(3.06, 0.114, t =>
    (tread() + 0.45 * bumps() + 1.8 * stones() * gravel()) * (1 - 0.38 * sin(0.33 * t + 0.15)), true)

  // Two slipping contacts slide down in pitch as the tires spin up.
  const rubber = band(1360, 258), scrape = band(2710, 470)
  const skid = sound(1.575, 0.18, t => {
    const cycle = 1462 * t - 55 * t * t + 0.82 * sin(8 * t) + 0.19 * sin(43 * t)
    return (0.78 * rubber() + sin(cycle) + 0.47 * sin(cycle + 35 * t + sin(13 * t)) + 0.1 * scrape())
      * (0.83 + 0.14 * sin(1.55 * t) + 0.06 * sin(17 * t)) * clamp((1.69 - t) * 2.2)
  })
  const contact = band(118, 100), slap = band(221, 130), edge = band(817, 945)
  const touchdown = sound(0.22, 0.14, t =>
    (contact() + 0.5 * sin(51 * t)) * Math.exp(-23 * t) +
    (0.52 * slap() + 0.45 * edge()) * Math.exp(-52 * t))
  const spring = band(78, 93), ram = band(430, 175), slide = band(894, 344), valve = band(2390, 1320)
  const strut = sound(0.315, 0.17, t =>
    (0.72 * spring() + 1.1 * ram() + 0.84 * slide() + 0.45 * valve()) * clamp(t * 32) * Math.exp(-13 * t))

  const pump = band(142, 106), line = band(562, 503), pressure = band(2110, 1390)
  const hydraulic = sound(1.2, 0.17, t => {
    const cycle = 371 * t + 0.41 * sin(9 * t) + 0.06 * sin(22 * t)
    return sin(cycle) + 0.21 * sin(cycle * 2) + 0.54 * sin(cycle * 3)
      + 0.63 * pump() + 0.26 * line() + 0.23 * pressure()
  }, true)
  const door = band(141, 156), catchNoise = band(532, 278), click = band(1610, 1290)
  const latch = sound(0.38, 0.104, t => {
    const snap = Math.exp(-64 * Math.abs(t - 0.021)) + 0.34 * Math.exp(-74 * Math.abs(t - 0.13))
    return (door() + 0.48 * catchNoise()) * Math.exp(-12 * t) + snap * (1.1 * click() + 0.49 * sin(1641 * t))
  })

  const buckle = band(128, 198), tear = band(1040, 1670), shards = band(4450, 3930)
  const ring = band(1297, 27), rattle = band(869, 49)
  const debris = bursts(96, 0.014)
  const metal = sound(2.08, 0.124, t => {
    const scatter = debris()
    const crash = 1.32 * buckle() * Math.exp(-5 * t) + (0.32 + scatter) * (tear() + 0.87 * shards())
    return (crash + scatter * (0.43 * ring() + 0.36 * rattle())) * Math.exp(-0.88 * t) * clamp((2.08 - t) * 6)
  })
  const shock = band(170, 185), boom = band(409, 387), debrisNoise = band(1260, 1340)
  const blast = sound(1.46, 0.3, t =>
    (shock() + 0.83 * boom() + 0.52 * debrisNoise()) * clamp((t - 0.075) * 19)
      * Math.exp(-1.35 * t) * clamp((1.46 - t) * 2.5))

  // The heavy water falls away first, leaving a finer shower of droplets.
  const plunge = band(139, 218), wash = band(591, 779), foam = band(1790, 1580), spray = band(3760, 3640)
  const drops = bursts(180, 0.005)
  const splash = sound(1.76, 0.106, t =>
    (plunge() + 0.81 * wash()) * clamp((0.94 - t) * 3) +
    (0.58 * foam() + 0.42 * spray()) * (0.62 + drops()) * (1 + 0.39 * sin(1.44 * t + 0.22))
      * clamp((1.76 - t) * 1.3))

  // Include the pause in the warning loop to keep time on the audio clock.
  const pulse = sound(0.38, null, t => sin(820 * t) * clamp(Math.min(t, 0.16 - t) / 0.008))

  // Drop the pitch to 35 Hz as the initial pressure wave dies away.
  function thump(seconds: number, pitch: number) {
    let phase = 0
    return sound(seconds, null, t => {
      const progress = t / seconds
      phase += Math.max(35, pitch * (35 / pitch) ** (progress / 0.45)) / rate
      return sin(phase) * Math.exp(-8.2 * progress)
    })
  }

  return {
    turbine, whine, roar, burner, propeller, ridge, gust, rolling, skid, touchdown,
    strut, hydraulic, latch, metal, blast, splash, pulse,
    landImpact: thump(0.9, 110),
    waterImpact: thump(0.46, 96),
  }
}
