import { clamp, random, tau } from './noise.ts'

// Breakup is rendered once at a fixed rate so the seeded textures and
// reflections have the same timing on every audio device. Times are seconds.
const { abs, cos, exp, fround, max, min, PI, round, sign, sin, sqrt, tanh } = Math
const rate = 44100
const frames = (seconds: number) => round(seconds * rate)
const silent = (length: number) => new Float32Array(length)

function lowpass(x: Float32Array, hz: number, poles = 1) {
  const a = 1 - exp((-tau * hz) / rate)
  for (let k = 0; k < poles; k++) {
    let z = 0
    for (let i = 0; i < x.length; i++) x[i] = z += a * (x[i] - z)
  }
  return x
}
function highpass(x: Float32Array, hz: number) {
  const a = 1 - exp((-tau * hz) / rate)
  let z = 0
  for (let i = 0; i < x.length; i++) {
    z += a * (x[i] - z)
    x[i] -= z
  }
  return x
}

function stage(seconds: number, seed: number) {
  const n = frames(seconds),
    mix = [silent(n), silent(n)]
  const rand = random(seed)
  const range = (a: number, b: number) => a + (b - a) * rand()
  function add(x: Float32Array, start: number, level: number, pan = 0) {
    const at = frames(start),
      len = min(n - at, x.length)
    const l = level * sqrt(1 - pan),
      r = level * sqrt(1 + pan)
    for (let i = 0; i < len; i++) {
      mix[0][at + i] += x[i] * l
      mix[1][at + i] += x[i] * r
    }
  }

  function center(mono = silent(n)) {
    for (let i = 0; i < n; i++) mono[i] = 0.5 * (mix[0][i] + mix[1][i])
    return mono
  }
  // Warm up the filters before the onset so even low bands hit immediately.
  function filtered(len: number, lo: number, hi: number, skip: number, poles = 3) {
    const x = silent(len + skip)
    for (let i = 0; i < x.length; i++) x[i] = rand() - 0.5
    lowpass(x, hi, poles)
    for (let i = 1; i < poles; i++) highpass(x, lo)
    return x
  }
  return { n, mix, rand, range, add, center, filtered }
}

function normalization(x: Float32Array, skip: number) {
  let sum = 0
  for (let i = skip; i < x.length; i++) sum += x[i] * x[i]
  return sqrt((x.length - skip) / (sum + (skip ? 1e-10 : 0)))
}

function limit(value: number, threshold: number, width: number) {
  const excess = max(0, abs(value) - threshold)
  return value + sign(value) * (width * tanh(excess / width) - excess)
}

// The initial boom includes a falling pitch, a rough broadband attack and
// a diffuse tail made by feeding eight differently delayed echoes back together.
function boom() {
  const { n, mix, rand, range, add, center, filtered } = stage(3.3, 11471)
  function noise(len: number, lo: number, hi: number) {
    const pre = frames(min(0.09, 3 / lo))
    const y = filtered(len, lo, hi, pre)
    const gain = normalization(y, 0)
    for (let i = 0; i < len; i++) y[i] = y[i + pre] * gain
    return y.subarray(0, len)
  }
  // A noise layer with a defined attack, roughness and exponential decay.
  function cloud(
    start: number,
    amp: number,
    lo: number,
    hi: number,
    attack: number,
    decay: number,
    rough = 0,
    pan = 0,
  ) {
    const len = min(n - frames(start), frames(attack * 4 + decay * 7))
    const y = noise(len, lo, hi),
      rise = 1 / frames(attack),
      fall = exp(-1 / (rate * decay))
    let env = 1,
      swell = 1,
      step = 0,
      rest = 0
    for (let i = 0; i < len; i++) {
      if (--rest < 1) {
        rest = frames(range(0.004, 0.038))
        step = (1 + range(-rough, rough) - swell) / rest
      }
      swell += step
      y[i] *= min(1, i * rise) * env * swell
      env *= fall
    }
    add(y, start, amp, pan)
  }
  function pressure(t: number, amp: number, scale: number, duration: number) {
    const len = frames(duration * 6),
      y = silent(len),
      flutter = noise(len, 24, 112)
    let angle = 0,
      env = 1,
      frequency = 119 * scale
    const fall = exp(-1 / (rate * duration)),
      drop = exp(-1 / ((rate * 0.026) / scale))
    for (let i = 0; i < len; i++) {
      angle += (tau / rate) * (frequency + 42 * scale + flutter[i] * 7)
      y[i] = min(1, i / 29) * env * (sin(angle) + 0.26 * sin(2.07 * angle) + 0.1 * sin(3.12 * angle))
      frequency *= drop
      env *= fall
    }
    add(y, t, amp)
  }
  function fire(start: number, amp: number, life: number) {
    for (let i = 0; i < 3; i++) {
      const pan = [0, -0.8, 0.8][i],
        a = amp * (i ? 0.46 : 1)
      cloud(start, a * 0.65, 75, 371, 0.08, life, 0.84, pan)
      cloud(start, a * 0.38, 220, 1160, 0.04, life * 0.73, 0.93, pan)
      cloud(start, a * 0.14, 800, 4000, 0.016, life * 0.57, 0.93, pan)
    }
    for (let k = 0; k < 57; k++) {
      const dt = rand() ** 1.5 * life * 3.1
      cloud(
        start + dt,
        amp * range(0.08, 0.58) * exp(-dt / life),
        range(125, 1100),
        range(1800, 6800),
        0.00018,
        range(0.001, 0.017),
        0.5,
        range(-0.88, 0.88),
      )
    }
  }
  cloud(0, 0.5472, 561.6, 8346, 0.0003, 0.012, 0.3)
  cloud(0.001, 0.4104, 273, 2574, 0.0005, 0.06026, 0.52)
  pressure(0.001, 1.35, 0.78, 0.12052)
  cloud(0.002, 0.74, 66.3, 409.5, 0.0025, 0.1834, 0.52)
  cloud(0.006, 0.9, 32.76, 133.38, 0.009, 0.2751, 0.6)
  cloud(0.014, 0.46, 132.6, 1053, 0.014, 0.2489, 0.76)
  cloud(0.016, 0.31, 29, 70.98, 0.021, 0.4454, 0.68)
  cloud(0.026, 0.1216, 840, 3900, 0.011, 0.1703, 0.82)
  pressure(0.014, 1.68, 0.84, 0.163)
  cloud(0.068, 0.98, 36, 127, 0.014, 0.394, 0.43)
  cloud(0.125, 0.52, 80, 330, 0.052, 0.377, 0.72)
  cloud(0.29, 0.27, 44, 90, 0.105, 0.51, 0.73)
  cloud(0.18, 0.16, 220, 720, 0.055, 0.33, 0.79, 0.64)
  cloud(0.347, 0.14, 130, 670, 0.05, 0.3, 0.76, -0.8)
  fire(0.12, 0.21, 0.53)
  // Round off peaks, retaining the leading crack over the saturated roar.
  for (const x of mix) {
    highpass(x, 32)
    for (let i = 0; i < n; i++) x[i] = 0.79 * tanh(x[i] * 1.09) + 0.21 * x[i]
    lowpass(x, 14200)
  }
  // Let the first few milliseconds cut through the body of the sound.
  cloud(0, 0.3496, 550, 7500, 0.00013, 0.0065, 0.23)
  cloud(0.001, 0.391, 170, 2900, 0.0004, 0.018, 0.34)
  cloud(0.003, 0.2162, 80, 540, 0.0008, 0.036, 0.4)

  const bounces = [
    [0.13, 0.25, 0.3],
    [0.299, 0.25, -0.68],
    [0.43, 0.17, 0.81],
    [0.707, 0.1, -0.38],
  ]
  const mono = center()
  for (const [dt, gain, pan] of bounces) {
    const echo = lowpass(mono.slice(0, n - frames(dt)), 2280 / (1 + dt * 4), 2)
    add(echo, dt, gain * 0.65, pan)
    add(echo, dt + range(0.009, 0.028), gain * 0.37, pan * 0.75)
    add(echo, dt + range(0.03, 0.055), -gain * 0.24, pan * 0.6)
  }
  center(mono)

  const rt = 2.28,
    wet = 0.18
  const taps = [0.0317, 0.0371, 0.0419, 0.0473, 0.0537, 0.0593, 0.0671, 0.0737]
  const delays = taps.map(t => silent(frames(t))),
    feedback = taps.map(t => 10 ** ((-3 * t) / rt))
  const mem = silent(8),
    idx = silent(8),
    pre = frames(0.021)
  for (let i = pre; i < n; i++) {
    let sum = 0
    for (let k = 0; k < 8; k++) {
      mem[k] += 0.49 * (delays[k][idx[k]] - mem[k])
      sum += mem[k]
    }
    for (let k = 0; k < 8; k++) {
      const drive = mono[i - pre]
      delays[k][idx[k]] = feedback[k] * (mem[k] - 0.25 * sum) + (k % 2 ? drive : -drive)
      if (++idx[k] === delays[k].length) idx[k] = 0
    }
    mix[0][i] += wet * 0.5 * (mem[0] - mem[2] + mem[5] - mem[7])
    mix[1][i] += wet * 0.5 * (mem[1] + mem[3] - mem[4] - mem[6])
  }
  for (const x of mix) {
    highpass(x, 32)
    for (let i = 0; i < n; i++) x[i] *= min(1, i / 14, (n - 1 - i) / frames(0.18))

    for (let i = 0; i < n; i++) x[i] = limit(x[i] * 0.2587954, 0.7, 0.14)
    lowpass(x, 670, 3)
  }
  return mix
}

const duration = 4.35
function rumble() {
  const { n, mix, add, center, filtered } = stage(duration, 5001)
  function band(count: number, lo: number, hi: number) {
    const skip = frames(0.12)
    const x = filtered(count, lo, hi, skip, 4)
    const gain = normalization(x, skip)
    for (let j = 0; j < count; j++) x[j] = x[skip + j] * gain
    return x.subarray(0, count)
  }
  function swell(at: number, lo: number, hi: number, a: number, rise: number, life: number, pan = 0) {
    const len = min(n - frames(at), frames(rise + 6 * life))
    const x = band(len, lo, hi)
    const fall = exp(-1 / (rate * life)),
      attack = frames(rise)
    let strength = 1
    for (let i = 0; i < len; i++) {
      x[i] *= strength * min(1, i / attack)
      if (i >= attack) strength *= fall
    }
    add(x, at, a, pan)
  }
  // Uneven surges across the sub-bass, chest and low-mid bands. A little
  // saturation on the bass produces audible harmonics on smaller speakers.
  function thunder(start: number, life: number, shape: number[], grit: number) {
    const low = band(n, 32, 78),
      mid = band(n, 69, 166),
      air = band(n, 104, 371)
    const left = band(n, 94, 283),
      right = band(n, 94, 283)
    const boulders = band(n, 180, 704)
    let j = 0
    for (let i = frames(start); i < n; i++) {
      const t = i / rate - start
      while (j + 4 < shape.length && t >= shape[j + 2]) j += 2
      const u = clamp((t - shape[j]) / (shape[j + 2] - shape[j]))
      const a = shape[j + 1] + (0.5 - 0.5 * cos(PI * u)) * (shape[j + 3] - shape[j + 1])
      const l = low[i],
        m = mid[i]
      const rumble = 0.62 * l + 0.37 * m + 0.29 * tanh(l * 1.1 + m * 0.8)
      const growl = tanh((rumble + 0.35 * air[i]) * 1.9) - 0.63 * rumble
      const rough = grit * (0.41 * growl + 0.26 * air[i] + 0.127 * boulders[i]) * (0.55 + 0.45 * exp(-t / life))
      const broad = rumble + rough
      mix[0][i] += a * (broad + 0.29 * left[i])
      mix[1][i] += a * (broad + 0.29 * right[i])
    }
  }
  function pulse() {
    // Fast impact, then a slower bloom. The top octave dies almost immediately.
    swell(0, 435, 3400, 0.33 * 0.45, 0.00047, 0.025)
    swell(0.0007, 186, 1420, 0.33 * 0.53, 0.0011, 0.07)
    swell(0.001, 66, 473, 0.33 * 0.75, 0.002, 0.11712)
    swell(0.004, 37, 156, 0.33 * 0.89, 0.006, 0.17952)
    swell(0.018, 114, 604, 0.33 * 0.31, 0.018, 0.1632)
    const length = frames(0.3648),
      y = silent(length),
      jitter = band(length, 17, 68)
    let phi = 0
    for (let i = 0; i < length; i++) {
      const s = i / rate
      phi += ((43 + 110 * exp(-s / 0.023) + 8 * jitter[i]) * tau) / rate
      y[i] = min(1, i / 46) * exp(-s / 0.0768) * (sin(phi) + 0.23 * sin(2 * phi))
    }
    add(y, 0, 0.495)
  }

  const bed = boom()
  for (let c = 0; c < 2; c++) for (let i = 0; i < bed[c].length; i++) mix[c][i] = 0.91 * bed[c][i]
  pulse()
  thunder(
    0.003,
    0.71,
    [
      0, 0, 0.033, 0.125, 0.14, 0.164, 0.26, 0.113, 0.39, 0.158, 0.57, 0.126, 0.73, 0.079, 0.81, 0.106, 1.15, 0.064,
      1.33, 0.078, 1.61, 0.043, 1.74, 0.048, 2.14, 0.023, 2.45, 0.029, 2.81, 0.012, 3.55, 0.006, 4.35, 0,
    ],
    0.85,
  )
  swell(0.068, 118, 593, 0.121, 0.017, 0.24, 0.14)
  swell(0.114, 63, 234, 0.159, 0.024, 0.31, -0.27)
  swell(0.55, 72, 228, 0.095, 0.057, 0.243, 0.54)
  swell(0.86, 49, 127, 0.069, 0.086, 0.32, -0.4)
  // A coarse, continuous roar follows the low swells, even on small speakers.
  const turbulence = band(n, 336, 1020),
    side = band(n, 287, 930)
  let energy = 0,
    motion = 0
  for (let i = 0; i < n; i++) {
    const t = i / rate
    energy += 0.0013 * ((mix[0][i] * mix[0][i] + mix[1][i] * mix[1][i]) * 0.5 - energy)
    motion += 0.00023 * (sqrt(energy) - motion)
    const level = 0.057 * (0.52 * exp(-t / 0.49) + motion * 2.7) * min(1, t / 0.011)
    mix[0][i] += level * (turbulence[i] + 0.65 * side[i])
    mix[1][i] += level * (turbulence[i] - 0.65 * side[i])
  }

  const mono = center()
  for (const [t, g, p] of [
    [0.046, 0.204, -0.71],
    [0.079, 0.165, 0.67],
    [0.141, 0.135, -0.42],
    [0.235, 0.133, 0.74],
    [0.382, 0.201, -0.78],
    [0.55, 0.106, 0.61],
    [0.819, 0.135, 0.76],
    [1.14, 0.082, -0.84],
    [1.48, 0.065, 0.37],
    [2.015, 0.043, -0.66],
  ]) {
    const echo = lowpass(mono.slice(0, n - frames(t * 0.72)), 598 / (1 + t * 1.67), 2)
    add(echo, t * 0.72, g * 0.71, p)
    add(echo, t * 0.72 + 0.019, g * 0.71 * 0.62, p * 0.72)
    add(echo, t * 0.72 + 0.041, -g * 0.71 * 0.4, p * 0.71)
  }
  // Give the leading edge presence, then progressively darken the decay.
  for (const x of mix) {
    highpass(highpass(x, 22), 19)
    const dark = lowpass(x.slice(), 1520, 2)
    const shake = lowpass(x.slice(), 142, 2)
    for (let i = 0; i < n; i++) {
      const t = i / rate
      const bloom = 0.72 * exp(-t / 0.067) + 0.28 * exp(-t / 0.23)
      const rolling = 0.56 * clamp((t - 0.21) / 0.35)
      const punch = 0.19 * exp(-t / 0.17)
      const v = dark[i] + bloom * (x[i] - dark[i]) + shake[i] * (rolling + punch)
      x[i] = v * (1 + 0.41 * exp(-t / 0.025)) * min(1, i / 19, (n - 1 - i) / frames(0.23))
    }
  }

  return mix
}

function debris() {
  const { n, mix, rand, range, add, center, filtered } = stage(2.4, 27)
  // The noise is already moving at the start of each grain.
  function grain(t: number, lo: number, hi: number, rise: number, life: number, a: number, p: number) {
    const size = frames(rise + life * 5),
      skip = frames(0.003 + 1 / lo),
      x = filtered(size, lo, hi, skip)
    const gain = normalization(x, skip),
      attack = max(2, frames(rise)),
      fall = exp(-1 / (life * rate))
    let env = 1
    for (let i = 0; i < size; i++) {
      x[i] = x[i + skip] * gain * env * min(1, i / attack, (size - 1 - i) / 32)
      if (i >= attack) env *= fall
    }
    add(x.subarray(0, size), t, a, p)
  }
  // Several heavily damped, inharmonic bands share a noisy, intermittent
  // drive. Each buckle bends the resonances before they can settle.
  function buckle(t: number, a: number, p: number, d: number) {
    const count = frames(0.129 * d),
      drive = silent(count),
      out = silent(count)
    for (let i = 0; i < count; i++) drive[i] = rand() * 2 - 1
    lowpass(drive, 1800, 2)
    const folds = [0, 0.008 * range(0.6, 1.3), range(0.019, 0.032), range(0.032, 0.061), range(0.064, 0.086)]
    const env = silent(count)
    for (const time of folds) {
      const at = frames(time * d),
        decay = range(0.003, 0.012) * d,
        amp = range(0.57, 1.22)
      for (let i = at; i < count; i++) {
        const s = (i - at) / rate
        env[i] += amp * min(1, s / 0.0008) * exp(-s / decay)
      }
    }
    for (let i = 0; i < count; i++) drive[i] *= env[i]
    for (const [hz, band, g] of [
      [152, 53, 1.02],
      [248, 76, 1.14],
      [391, 113, 1],
      [563, 178, 0.76],
      [807, 237, 0.51],
      [1212, 440, 0.29],
    ]) {
      const f = (hz * range(0.87, 1.13)) / sqrt(d),
        radius = exp((-PI * band) / rate)
      const depth = range(0.19, 0.46),
        speed = range(22, 51),
        phase = rand() * tau
      let y = 0,
        z = 0,
        c = 0
      for (let i = 0; i < count; i++) {
        if (!(i % 8)) {
          const s = i / (rate * d)
          const bend = 1 + depth * exp(-s / 0.016) - s * 1.6 + 0.074 * sin(phase + tau * s * speed)
          c = 2 * radius * cos((tau * f * bend) / rate)
        }
        const u = c * y - radius * radius * z + drive[i] - (drive[i - 2] || 0)
        z = y
        y = u
        out[i] += u * g * sqrt(1 - radius)
      }
    }
    highpass(out, 123)
    for (let i = 0; i < count; i++) out[i] = tanh(out[i] * 1.7) * min(1, i / 26, (count - 1 - i) / 250)
    lowpass(out, 1430, 2)
    add(out, t, a, p)
    grain(t + 0.002, 470, 2040, 0.002, 0.023 * d, 0.188 * a, p)
    grain(t + 0.017, 210, 890, 0.006, 0.04 * d, 0.24 * a, p)
  }
  function crush(t: number, a: number, p: number) {
    buckle(t, 0.27 * a, p, range(0.94, 1.32))
    buckle(t + range(0.024, 0.064), 0.17 * a, p * 0.6, range(0.8, 1.08))
    grain(t + 0.013, 78, 308, 0.005, 0.084, 0.093 * a, p * 0.55)
    grain(t + 0.023, 410, 1510, 0.028, 0.074, 0.042 * a, p)
    for (let i = 0; i < 11; i++)
      grain(
        t + 0.15 * rand() ** 1.4,
        630,
        range(1420, 3430),
        0.0008,
        range(0.002, 0.012),
        a * range(0.015, 0.05),
        p * 0.84 + range(-0.15, 0.15),
      )
  }
  // A compact midrange slap, then the softer ground moving under it.
  function earth(t: number, a: number, p: number) {
    const d = range(0.74, 1.37)
    grain(t, 380, 1510 / d, 0.0012, 0.012 * d, 0.106 * a, p)
    grain(t + 0.001, 155, 550 / d, 0.002, 0.029 * d, 0.158 * a, p)
    grain(t + 0.004, 62, 185 / d, 0.004, 0.059 * d, 0.177 * a, p * 0.8)
    grain(t + 0.014, 225, 936, 0.009, 0.041, 0.046 * a, p)
    for (let i = 0; i < 12; i++) {
      const dt = rand() ** 1.4
      grain(
        t + 0.008 + 0.18 * dt,
        560,
        range(1450, 3200),
        0.0009,
        range(0.002, 0.009),
        a * range(0.012, 0.049) * (1 - 0.63 * dt),
        p * 0.78 + range(-0.21, 0.21),
      )
    }
  }
  function scatter() {
    for (let k = 0; k < 92; k++) {
      const u = rand() ** 1.47,
        p = range(-0.91, 0.91),
        size = range(0.5, 1.55)
      let at = 0.12 + u * 1.44,
        g = 0.96 * range(0.011, 0.09) * (1 - 0.8 * u),
        delay = range(0.028, 0.179)
      const hard = rand() < 0.47
      for (let j = 0; j < 3; j++) {
        grain(at, hard ? 780 : 430, (hard ? 4750 : 2160) / size, 0.00055 * size, 0.0047 * size, g, p)
        grain(at + 0.001, 180, 790 / size, 0.0018, 0.011 * size, g * (hard ? 0.6 : 1.6), p)
        at += delay
        g *= range(0.21, 0.57)
        delay *= 0.57
      }
    }
  }
  function burst() {
    const a = 1.04,
      life = 0.37
    grain(0, 930, 5570, 0.0013, 0.036, 0.093 * a, 0)
    grain(0.002, 502, 2460, 0.004, 0.107, 0.099 * a, 0)
    for (let i = 0; i < 3; i++) {
      const side = (i - 1) * 0.43
      grain(0.006 + i * 0.009, 1120, 4850, 0.025, life * 0.88, 0.059 * a, side)
      grain(0.007 + i * 0.008, 377, 1970, 0.032, life, 0.033 * a, side)
    }
    for (let i = 0; i < 77; i++) {
      const u = rand() ** 1.61
      grain(
        u * life * 1.85,
        range(430, 1350),
        range(2060, 5800),
        range(0.0006, 0.002),
        range(0.003, 0.023),
        a * range(0.03, 0.103) * (1 - 0.72 * u),
        range(-0.82, 0.82),
      )
    }
  }

  burst()
  crush(0.044, 1, -0.42)
  crush(0.174, 0.93, 0.35)
  crush(0.386, 0.68, -0.27)
  crush(0.77, 0.37, 0.58)
  for (const t of [0.12, 0.29, 0.514, 0.63, 0.903, 1.08, 1.39]) {
    const g = exp(-t) * range(0.7, 1.13)
    const p = range(-0.77, 0.77)
    earth(t, g, p)
    earth(t + range(0.052, 0.15), g * 0.39, p * 0.84)
  }

  scatter()
  const mid = center()
  lowpass(mid, 2210, 2)
  for (let i = 0; i < 31; i++) {
    const t = 0.019 + rand() ** 1.3 * 0.356
    add(mid, t, 0.087 * exp(-t / 0.19) * (i % 2 ? -1 : 1), range(-0.92, 0.92))
  }
  for (const x of mix) {
    highpass(x, 48)
    lowpass(x, 7200, 2)
    for (let i = 0; i < n; i++) x[i] = 0.68 * tanh(x[i] / 0.68)
  }
  return mix
}

export function breakup() {
  const bass = rumble(),
    fragments = debris()
  const length = frames(duration)
  const buffer = new AudioBuffer({ length, sampleRate: rate, numberOfChannels: 2 })
  // Leave headroom for the debris, then restore the full rumble as it fades.
  for (let c = 0; c < 2; c++) {
    const out = buffer.getChannelData(c)
    for (let i = 0; i < length; i++) {
      const back = clamp((i / rate - 0.46) / 0.83)
      const low = fround(limit(bass[c][i] * 0.7114809, 0.54, 0.315))
      out[i] = limit(low * (0.7501 + 0.2499 * back) + (fragments[c][i] ?? 0) * 0.7501, 0.68, 0.197)
    }
  }
  return buffer
}
