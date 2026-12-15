import { mix, random, tau } from './noise.ts'

const rate = 24000
const size = 2048
const half = size / 2
const gain = (db: number) => 10 ** (db / 20)

// Each space-separated pair is position,value. Read curves in ascending order.
type Curve = number | number[]
function curve(points: Curve) {
  if (typeof points === 'number') return () => points
  let i = 0
  return (x: number) => {
    while (i + 2 < points.length && x >= points[i + 2]) i += 2
    if (i + 2 === points.length || x <= points[i]) return points[i + 1]
    return mix(points[i + 1], points[i + 3], (x - points[i]) / (points[i + 2] - points[i]))
  }
}

// Calculate gain once per millisecond, interpolating between changes.
function envelope(level: Curve) {
  const db = curve(level)
  let next = 0, from = 0, to = gain(db(0))
  return (ms: number) => {
    if (ms >= next) {
      from = to
      to = gain(db(++next))
    }
    return mix(from, to, ms - next + 1)
  }
}

type Layer = (samples: Float32Array, rand: () => number) => void

// Pitch in Hz and level in dB RMS, with time in milliseconds. Integrate
// pitch so there are no phase jumps when a whistle slides between notes.
function tone(pitch: Curve, level: Curve, phase = 0): Layer {
  const hz = curve(pitch), amplitude = envelope(level)
  return data => {
    let angle = phase * tau
    for (let i = 0; i < data.length; i++) {
      const ms = i * 1000 / rate
      angle += tau * hz(ms) / rate
      data[i] += Math.SQRT2 * amplitude(ms) * Math.sin(angle)
    }
  }
}

// Short resonances when a surface is struck or a bubble breaks.
function ring(time: number, pitch: number, level: number, decay: number): Layer {
  return data => {
    const start = (time - 5) * rate / 1000
    const end = Math.min(data.length, start + decay * 4 * rate / 1000)
    const falloff = gain(-18 * 1000 / (rate * decay))
    let amplitude = Math.SQRT2 * gain(level)
    for (let i = start; i < end; i++) {
      const t = (i - start) / rate
      data[i] += amplitude * Math.sin(tau * pitch * t) * Math.min(1, t / 0.005)
      if (t >= 0.005) amplitude *= falloff
    }
  }
}

// Very short breaks in the noise separate individual fragments and drops.
function accents(level: number[]): Layer {
  const amplitude = envelope(level)
  return data => {
    for (let i = 0; i < data.length; i++) data[i] *= amplitude(i * 1000 / rate)
  }
}

export function flightSounds() {
  const real = new Float32Array(size), imag = new Float32Array(size)
  const sine = Float32Array.from(real, (_, i) => Math.sin(tau * i / size))
  const window = Float32Array.from(real, (_, i) => Math.sin(Math.PI * i / size))
  const reverse = new Uint16Array(size)
  for (let i = 1; i < size; i++) reverse[i] = (reverse[i >> 1] >> 1) | ((i & 1) * half)

  // Sum the random-phase oscillators with an inverse FFT. The input is in
  // bit-reversed order, and we only need the real part of the output.
  function synthesize() {
    for (let step = 1; step < size; step *= 2) {
      for (let start = 0; start < size; start += step * 2) {
        for (let j = 0; j < step; j++) {
          const i = start + j, k = i + step, angle = j * half / step
          const c = sine[angle + size / 4], s = sine[angle]
          const x = c * real[k] - s * imag[k], y = s * real[k] + c * imag[k]
          real[k] = real[i] - x
          imag[k] = imag[i] - y
          real[i] += x
          imag[i] += y
        }
      }
    }
  }

  // The spectrum gives power density (Hz, dB/Hz). Overlap independent
  // noise blocks at equal power, then shape their attack and decay in ms.
  function noise(spectrum: number[], level: Curve = 0): Layer {
    const density = curve(spectrum), amplitude = envelope(level)
    const first = Math.ceil(spectrum[0] * size / rate)
    const end = Math.ceil(spectrum[spectrum.length - 2] * size / rate)
    const amplitudes = new Float32Array(end)
    for (let i = first; i < end; i++) amplitudes[i] = Math.sqrt(2 * rate / size) * gain(density(i * rate / size))
    return (data, rand) => {
      const layer = new Float32Array(data.length)
      for (let start = -half; start < data.length; start += half) {
        real.fill(0)
        imag.fill(0)
        for (let i = first; i < end; i++) {
          const phase = Math.floor(rand() * size)
          real[reverse[i]] = amplitudes[i] * sine[phase]
          imag[reverse[i]] = amplitudes[i] * sine[(phase + size / 4) % size]
        }
        synthesize()
        const stop = Math.min(size, data.length - start)
        for (let i = Math.max(0, -start); i < stop; i++) layer[start + i] += real[i] * window[i]
      }
      for (let i = 0; i < data.length; i++) data[i] += layer[i] * amplitude(i * 1000 / rate)
    }
  }

  // Each seed was selected against its recording using 40/160 ms spectral
  // error and 10 ms level error. Independent seeds keep edits local.
  function sound(seed: number, seconds: number, rms: number, loop: boolean, ...layers: Layer[]) {
    const length = Math.round(seconds * rate)
    const overlap = loop ? rate * 0.03 : 0
    const samples = new Float32Array(length + overlap)
    const rand = random(seed)
    for (const layer of layers) layer(samples, rand)
    for (let i = 0; i < overlap; i++) {
      const angle = i / overlap * Math.PI / 2
      samples[i] = samples[length + i] * Math.cos(angle) + samples[i] * Math.sin(angle)
    }
    const buffer = new AudioBuffer({ length, sampleRate: rate })
    const data = buffer.getChannelData(0)
    let energy = 0
    for (let i = 0; i < length; i++) energy += samples[i] ** 2
    const level = gain(rms) / Math.sqrt(energy / length)
    for (let i = 0; i < length; i++) {
      const x = samples[i] * level
      // Round off the loudest impact peaks without flattening the quieter tail.
      data[i] = Math.abs(x) < 0.75 ? x : Math.sign(x) * (0.75 + 0.25 * Math.tanh(4 * (Math.abs(x) - 0.75)))
    }
    return buffer
  }

  // Loop lengths, RMS levels and breakpoints follow the original flight
  // recordings. Closely spaced harmonics carry the engine rhythm.
  const turbine = sound(8, 2.21, -15.64, true,
    noise([30,-70, 65,-50, 105,-45, 154,-41, 195,-49, 275,-47, 365,-49, 550,-60,
      680,-55, 820,-61, 1050,-57, 1500,-63, 1658,-47, 1750,-59, 1900,-54,
      2600,-59, 3190,-55, 5300,-60, 7150,-68, 7700,-83]),
    tone([0,699, 520,698, 1130,697, 1760,696, 2210,698], -26),
    tone([0,1658, 205,1661, 520,1657, 870,1654, 1300,1657, 1650,1656, 1850,1647, 2110,1656],
      [0,-19, 360,-28, 790,-19, 1100,-25, 1290,-19, 1450,-23, 1780,-18, 2200,-21]))
  const whine = sound(64, 1.72, -15.66, true,
    noise([155,-81, 360,-69, 525,-57, 800,-60, 950,-54, 1580,-53, 1750,-48,
      1900,-58, 2240,-55, 2640,-62, 3700,-61, 4800,-68, 6100,-82],
      [0,-3, 500,1, 1030,1, 1450,-2, 1700,-3]),
    tone([0,1762, 670,1758, 1410,1750, 1570,1750, 1720,1762],
      [0,-17, 570,-22, 1070,-20, 1430,-17, 1720,-17]),
    tone([0,2266, 1490,2249, 1720,2266], [0,-32, 980,-27, 1490,-36, 1720,-32]),
    tone([0,2518, 1560,2499, 1720,2518], [0,-35, 650,-28, 1230,-36]))
  const roar = sound(58, 2.23, -15.7, true,
    noise([40,-75, 96,-47, 126,-39, 248,-39, 275,-42, 320,-48, 475,-52, 690,-53, 780,-70],
      [0,-1, 250,-4, 560,-2, 880,0, 1000,-2, 1390,2, 1770,2, 1880,4, 2090,1, 2230,-1]),
    noise([600,-66, 780,-52, 970,-53, 1210,-57, 1960,-61, 2240,-69, 3200,-73, 5000,-81],
      [0,0, 210,1, 345,6, 505,0, 690,2, 1030,0, 1180,3, 1500,-1, 1730,-3, 2010,-8, 2220,0]))
  // Saturate the low rumble before adding the broadband exhaust hiss.
  const burner = sound(26, 2.18, -15.5, true,
    noise([24,-78, 66,-48, 116,-37, 187,-39, 275,-55, 330,-78]),
    data => {
      for (let i = 0; i < data.length; i++) data[i] = 0.21 * Math.tanh(11 * data[i])
    },
    noise([175,-72, 254,-51, 330,-53, 530,-53, 710,-54, 932,-53, 1700,-59, 2510,-62, 4700,-69, 6200,-83]))
  const propeller = sound(119, 1.58, -15.71, true,
    noise([34,-51, 70,-47, 150,-48, 194,-44, 290,-47, 345,-55, 505,-48, 695,-58,
      860,-58, 1010,-63, 1250,-64, 1850,-74, 2220,-85]),
    tone(36.46, [0,-23, 460,-21, 815,-25, 1000,-23, 1580,-23], 0.59),
    tone(72.92, -21, 0.98), tone(109.38, -22, 0.65), tone(145.84, -33, 0.74), tone(218.76, -34, 0.8))

  // The ridge wind shifts from a low rush to a high hiss. During a bank
  // moving whistles cross, then a single low note carries the turn.
  const ridge = sound(10, 3.65, -15.62, true,
    noise([52,-74, 111,-46, 195,-42, 243,-44, 320,-41, 390,-47, 510,-47, 630,-52, 715,-73],
      [0,1, 480,1, 790,0, 1070,-1, 1460,1, 1950,-1, 2420,-2, 2950,0, 3650,1]),
    noise([565,-75, 660,-51, 755,-46, 920,-51, 1220,-50, 1470,-51, 1630,-69],
      [0,1, 485,0, 605,2, 940,-1, 1430,-2, 1790,2, 2180,0, 2600,0, 3140,1, 3650,1]),
    noise([1440,-68, 1690,-54, 1960,-55, 2280,-62, 2730,-66, 4200,-71, 5500,-85],
      [0,-2, 510,-3, 830,4, 1220,5, 1470,4, 1720,0, 2050,-4, 2570,-6, 3160,-1, 3650,-3]))
  const gust = sound(70, 2.9, -15.63, true,
    noise([43,-80, 160,-74, 260,-61, 365,-54, 485,-51, 595,-49, 770,-55, 920,-61, 1150,-77],
      [0,0, 880,1, 1310,0, 1810,-3, 2030,-11, 2340,-7, 2640,-4, 2900,0]),
    noise([935,-83, 1060,-72, 1280,-76, 1580,-80, 2070,-92],
      [0,4, 520,9, 790,5, 1060,0, 1720,-3, 1970,-8, 2680,-7, 2900,4]),
    tone([0,1290, 460,1170, 770,1080, 1060,988, 1240,942],
      [0,-58, 480,-44, 790,-43, 1010,-32, 1130,-34, 1270,-87]),
    tone([0,340, 310,360, 540,355, 750,328, 1170,294, 1510,357, 1750,295,
      1860,325, 2120,357, 2480,343, 2680,348, 2810,371, 2900,340],
      [0,-21, 510,-19, 980,-32, 1700,-33, 1870,-16, 2150,-15, 2670,-16, 2900,-21]),
    tone([0,534, 140,517, 240,562, 340,514, 550,526, 995,495, 1170,469, 1260,504,
      1420,430, 1640,427, 1750,466, 2110,510, 2530,495, 2740,517, 2850,549, 2900,534],
      [0,-21, 510,-23, 730,-26, 1010,-21, 1350,-22, 1540,-20, 1750,-21,
        2000,-32, 2190,-38, 2500,-25, 2730,-28, 2900,-21]),
    tone([0,856, 160,848, 450,897, 850,802, 1230,716, 1530,663, 1740,683,
      1940,641, 2450,689, 2760,683, 2840,849, 2900,856],
      [0,-23, 370,-28, 750,-18, 1180,-26, 1430,-21, 1720,-23, 1920,-35,
        2390,-32, 2470,-27, 2590,-37, 2750,-32, 2800,-49, 2860,-22]))

  const rolling = sound(95, 3.06, -19.1, true,
    noise([32,-60, 53,-43, 91,-38, 133,-46, 206,-47, 310,-53, 400,-65],
      [0,-7, 530,-5, 800,0, 1200,-1, 1500,4, 1900,0, 2070,6, 2230,-2, 2600,1, 3060,-6]),
    noise([240,-66, 420,-53, 520,-51, 1010,-55, 1280,-61, 1900,-64, 2700,-75, 3050,-87],
      [0,-7, 165,2, 230,-7, 445,1, 540,-4, 615,5, 710,-5, 895,4, 980,-3, 1100,6, 1180,-8,
        1395,8, 1480,-7, 1580,2, 1850,-3, 1950,5, 2100,-2, 2350,1, 2500,-5, 2590,-1, 3060,-7]))
  const skid = sound(4, 1.575, -15.12, false,
    noise([1050,-75, 1150,-48, 1220,-49, 1320,-38, 1380,-44, 1420,-64],
      [0,-12, 160,-3, 460,-3, 660,2, 955,4, 1140,-1, 1450,-5, 1575,-2]),
    noise([1320,-67, 1400,-38, 1470,-39, 1530,-44, 1680,-62, 1770,-82],
      [0,0, 130,4, 350,3, 470,-5, 740,3, 910,-4, 1330,-3, 1575,-11]),
    noise([2350,-82, 2630,-60, 2840,-62, 3040,-86], [0,-9, 180,-2, 960,5, 1510,-9]))
  const touchdown = sound(85, 0.22, -17.9, false,
    noise([28,-63, 53,-42, 114,-40, 143,-44, 224,-50, 365,-56, 460,-70],
      [0,3, 14,10, 32,2, 57,2, 80,-6, 115,-11, 140,-20, 178,-16, 220,-40]),
    noise([385,-66, 700,-61, 850,-60, 1000,-65, 1850,-77, 3200,-86],
      [0,0, 15,13, 36,0, 76,-14, 220,-49]))
  const strut = sound(35, 0.315, -16, false,
    noise([18,-72, 53,-40, 126,-42, 182,-54, 242,-45, 326,-53, 438,-39, 515,-47,
      710,-53, 859,-43, 1080,-51, 1420,-57, 1750,-54, 2100,-67],
      [0,-9, 30,5, 57,8, 87,0, 145,-4, 185,-13, 258,-22, 315,-41]),
    noise([1900,-68, 2610,-54, 2950,-63, 4200,-79],
      [0,-9, 25,6, 65,3, 109,-9, 133,8, 151,-6, 212,-12, 315,-39]))

  // The pump rattles once per 790 ms cycle. Keep the two latch strikes
  // separate from travel.
  const motor = [0,369, 51,375, 98,370, 152,360, 232,372, 264,376, 380,364,
    425,365, 510,374, 606,369, 653,374, 727,350, 790,369]
  const harmonic = (n: number) => motor.map((v, i) => i % 2 ? n * v : v)
  const hydraulic = sound(49, 0.79, -15.26, true,
    tone(motor, [0,-19, 108,-17, 146,-21, 195,-17, 249,-22, 300,-16, 396,-20, 478,-22, 520,-17, 670,-22, 790,-19]),
    tone(harmonic(2), -30),
    tone(harmonic(3), [0,-21, 88,-21, 172,-32, 219,-22, 366,-22, 440,-24, 510,-21, 650,-24, 730,-28, 790,-22]),
    noise([60,-65, 109,-40, 180,-43, 240,-53, 387,-54, 595,-61, 1080,-58, 1480,-57, 1770,-66,
      2400,-65, 3200,-61, 3530,-63, 3870,-72, 4860,-87, 6620,-96]),
    noise([330,-71, 490,-35, 550,-37, 690,-48, 1400,-55, 3200,-48, 3560,-59, 4100,-75, 6700,-89],
      [0,-42, 548,-42, 560,-4, 575,-2, 583,-6, 607,-15, 650,-14, 695,-23, 724,-42]),
    ring(579, 491, -17, 47), ring(563, 3189, -23, 21))
  const latch = sound(25, 0.38, -20.34, false,
    noise([32,-71, 69,-45, 96,-50, 125,-44, 193,-48, 268,-52, 396,-58],
      [0,3, 27,9, 72,5, 105,-3, 164,-5, 226,-10, 290,-13, 380,-49]),
    noise([345,-64, 465,-55, 525,-45, 641,-56, 850,-61],
      [0,-5, 20,9, 52,11, 65,0, 100,-12, 151,-6, 216,-19, 239,-10, 340,-40]),
    noise([810,-71, 1090,-54, 1360,-60, 1680,-55, 1990,-65, 2650,-60, 3100,-64, 3970,-74, 4780,-92],
      [0,-14, 16,9, 25,12, 39,8, 58,1, 97,-7, 142,2, 186,-11, 240,-16, 380,-50]),
    ring(13, 1640, -21, 44), ring(15, 215, -18, 38), ring(47, 520, -22, 23), ring(141, 1520, -34, 22))

  // Low body impact, buckling panels, then the separate glass and debris hits.
  const metal = sound(56, 2.08, -18.81, false,
    noise([26,-66, 65,-51, 130,-49, 260,-53, 390,-55, 530,-70],
      [0,-3, 61,10, 185,6, 300,0, 406,3, 677,-4, 890,0, 1060,-6, 1160,1, 1280,-7,
        1370,-2, 1510,-13, 1630,2, 1720,-10, 1770,-5, 1840,-14, 1900,-6, 2080,-49]),
    noise([320,-70, 478,-54, 775,-52, 980,-56, 1340,-53, 1750,-55, 2070,-60],
      [0,-2, 49,4, 188,7, 262,1, 375,5, 476,-2, 543,4, 621,-3, 794,1, 877,5, 963,-3,
        1000,6, 1050,-3, 1160,-1, 1250,-8, 1370,-2, 1500,-15, 1620,1, 1690,-9, 1850,-20, 1940,-13, 2000,-40]),
    noise([1780,-63, 2100,-56, 2870,-59, 4360,-58, 5010,-62, 6700,-59, 8230,-65, 8900,-84],
      [0,2, 44,9, 160,6, 224,0, 379,6, 470,-2, 515,5, 610,-4, 736,1, 903,-3,
        1080,-3, 1114,7, 1140,-6, 1260,-9, 1370,-3, 1500,-14, 1630,-3, 1700,-11,
        1750,-4, 1820,-14, 1890,-3, 1920,3, 1950,-20, 2010,-18, 2080,-43]),
    ring(9, 2566, -23, 20), ring(69, 138, -18, 60), ring(335, 1695, -24, 36),
    ring(404, 1291, -25, 27), ring(538, 2431, -27, 24), ring(644, 5471, -28, 27),
    ring(867, 1420, -24, 31), ring(998, 902, -26, 34), ring(1093, 4040, -25, 25),
    ring(1156, 502, -28, 43), ring(1617, 169, -26, 54), ring(1897, 3960, -36, 24),
    accents([0,0, 20,3, 32,0, 51,-3, 60,0, 372,0, 393,-3, 402,0, 482,0, 506,-4, 518,0,
      648,0, 655,4, 666,0, 750,0, 761,3, 770,0, 829,0, 842,-5, 863,-4, 876,0, 979,0,
      996,-6, 1006,0, 1104,0, 1117,-4, 1130,0, 1190,0, 1231,4, 1285,4, 1310,0,
      1470,0, 1517,3, 1557,-4, 1575,0, 1615,-4, 1635,0, 1850,0, 1883,7, 1903,0, 1920,-8, 1970,0]))
  const blast = sound(10, 1.46, -11.43, false,
    noise([24,-65, 85,-49, 117,-34, 149,-37, 187,-43, 225,-61],
      [0,-16, 87,-11, 130,3, 223,-3, 320,4, 394,8, 470,3, 560,-2, 660,3, 768,-4, 980,-6, 1260,-19, 1460,-38]),
    noise([145,-65, 205,-32, 262,-39, 320,-36, 440,-43, 511,-40, 672,-46, 1230,-51,
      2160,-55, 2800,-59, 3390,-62, 4600,-78, 5500,-92],
      [0,-44, 86,-36, 90,3, 145,5, 226,4, 310,3, 430,0, 600,1, 799,-2, 1010,-3, 1200,-9, 1340,-16, 1460,-37]),
    ring(218, 350, -10, 72), ring(319, 220, -11, 55))

  // Displaced water, a second breaking wave and the finer spray that lingers.
  const splash = sound(31, 1.76, -19.7, false,
    noise([32,-70, 90,-46, 141,-45, 206,-49, 277,-46, 355,-55, 440,-72],
      [0,-17, 52,-6, 113,8, 168,2, 221,9, 369,1, 450,5, 575,4, 718,-12, 785,-6, 990,-12, 1250,-20, 1500,-23, 1760,-44]),
    noise([264,-68, 435,-51, 824,-54, 964,-58, 1260,-64],
      [0,3, 60,-4, 106,6, 174,-1, 225,5, 410,-2, 495,1, 536,9, 618,5, 694,-3, 786,4, 890,1, 956,-6, 1200,-9, 1510,-13, 1760,-32]),
    noise([745,-79, 1100,-56, 1670,-57, 2400,-62, 3030,-61, 4100,-63, 6500,-66, 8350,-81, 9070,-88],
      [0,4, 70,-6, 110,6, 190,-2, 368,-2, 498,-1, 524,8, 638,5, 709,0, 878,2, 988,-4, 1210,-6, 1320,-4, 1450,0, 1560,-6, 1760,-30]),
    ring(7, 795, -21, 23), ring(116, 285, -18, 32), ring(203, 143, -18, 53),
    ring(532, 670, -19, 40), ring(599, 447, -21, 36), ring(767, 482, -25, 23),
    ring(890, 864, -23, 28), ring(1426, 1393, -34, 28),
    accents([0,0, 20,0, 35,-8, 52,0, 86,3, 97,0, 144,0, 157,4, 190,-3, 215,0, 241,3,
      265,-3, 275,0, 321,3, 340,0, 550,0, 572,-3, 580,0, 650,-3, 670,0, 807,0, 822,-4,
      840,0, 1169,2, 1220,0, 1398,0, 1411,-7, 1426,0, 1550,0, 1650,4, 1760,0]))

  return {
    turbine, whine, roar, burner, propeller, ridge, gust, rolling, skid,
    touchdown, strut, hydraulic, latch, metal, blast, splash,
  }
}
