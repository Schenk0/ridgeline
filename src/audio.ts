import type { Flight } from './flight.ts'

// D major in 6/8. Each bar has four bowed parts, then a horn phrase
// written as [eighth-note offset, MIDI note, duration in eighths].
type Bar = [[number, number, number, number], ...[number, number, number][]]
// prettier-ignore
const score: Bar[] = [
  [[38, 45, 54, 64], [0, 57, 2], [2, 62, 1], [3, 66, 3]],
  [[37, 45, 52, 61], [0, 64, 4], [4, 61, 2]],
  [[35, 42, 57, 62], [0, 62, 5]],
  [[31, 43, 54, 59], [1, 59, 2], [3, 57, 2]],
  [[30, 45, 54, 62], [0, 57, 2], [2, 62, 1], [3, 66, 3]],
  [[31, 43, 55, 59], [0, 67, 3], [3, 71, 2], [5, 69, 1]],
  [[33, 45, 52, 62], [0, 69, 5]],
  [[33, 45, 52, 61]],
  [[35, 42, 54, 62], [0, 66, 3], [3, 69, 2], [5, 71, 1]],
  [[33, 45, 52, 61], [0, 73, 3], [3, 69, 3]],
  [[31, 43, 54, 59], [0, 71, 4], [4, 67, 2]],
  [[30, 45, 54, 62], [0, 66, 4], [4, 62, 2]],
  [[28, 47, 55, 62], [0, 64, 3], [3, 67, 3]],
  [[31, 43, 55, 59], [0, 69, 2], [2, 67, 1], [3, 62, 3]],
  [[33, 45, 52, 61], [0, 64, 4], [4, 61, 2]],
  [[38, 45, 54, 62], [0, 62, 5]],
]

function timbre(ctx: AudioContext, harmonics: number[]) {
  return ctx.createPeriodicWave(new Float32Array(harmonics.length), new Float32Array(harmonics))
}

function music(ctx: AudioContext, bus: AudioNode) {
  const section = ctx.createGain()
  const mix = ctx.createGain()
  mix.gain.value = 0
  section.connect(mix).connect(bus)

  // A stereo hall impulse, with progressively darker late reflections.
  const hall = ctx.createConvolver()
  const impulse = ctx.createBuffer(2, Math.floor(ctx.sampleRate * 2.7), ctx.sampleRate)
  for (let channel = 0; channel < 2; channel++) {
    const samples = impulse.getChannelData(channel)
    let reflection = 0
    for (let i = Math.floor(ctx.sampleRate * 0.034); i < samples.length; i++) {
      const t = i / samples.length
      reflection += (Math.random() * 2 - 1 - reflection) * (0.32 - 0.27 * t)
      samples[i] = reflection * Math.exp(-5 * t)
    }
  }
  hall.buffer = impulse
  const wet = ctx.createGain()
  wet.gain.value = 0.32
  section.connect(hall).connect(wet).connect(mix)

  const strings = timbre(
    ctx,
    [0, 1, 0.52, 0.31, 0.19, 0.16, 0.08, 0.1, 0.054, 0.05, 0.06, 0.04, 0.025, 0.02],
  )
  const horn = timbre(ctx, [0, 1, 0.58, 0.34, 0.18, 0.07, 0.032, 0.015])
  const harp = timbre(ctx, [0, 1, 0.24, 0.12, 0.07, 0.08, 0.025])
  const eighth = 0.51
  const bow = 6 * eighth + 0.62
  let bar = 0
  let next = 0
  function note(
    wave: PeriodicWave,
    key: number,
    at: number,
    hold: number,
    level: number,
    pan: number,
    cents = 0,
  ) {
    const source = ctx.createOscillator()
    source.setPeriodicWave(wave)
    source.frequency.value = 440 * 2 ** ((key - 69) / 12)
    if (wave !== harp) {
      // Slightly different vibrato rates keep the bowed parts from locking together.
      const bend = Float32Array.from({ length: 128 }, (_, i) => {
        const t = (hold * i) / 127
        if (wave === horn) return -9 * Math.exp(-t * 15) + 6 * Math.min(1, t) * Math.sin(t * 29)
        return cents + 3 * Math.sin(t * (26 + cents * 0.35))
      })
      source.detune.setValueCurveAtTime(bend, at, hold)
    }
    const voice = ctx.createGain()
    const attack = wave === harp ? 0.012 : wave === horn ? 0.22 : 1.15
    const end = at + hold + (wave === horn ? 0.67 : 1.42)
    voice.gain.setValueAtTime(0, at)
    voice.gain.linearRampToValueAtTime(level, at + attack)
    if (wave !== harp) voice.gain.linearRampToValueAtTime(level * 0.79, at + hold)
    voice.gain.exponentialRampToValueAtTime(0.00001, end)
    const seat = ctx.createStereoPanner()
    seat.pan.value = pan
    source.connect(voice).connect(seat).connect(section)
    source.start(at)
    source.stop(end)
  }
  return (gain: number) => {
    const now = ctx.currentTime
    mix.gain.setTargetAtTime(gain, now, gain ? 0.48 : 0.12)
    // The animation loop queues entire bars on the audio clock. During a
    // long pause, resume with the next phrase instead of playing catch-up.
    if (!gain || next > now + 0.35) return
    const [chord, ...melody] = score[bar % score.length]
    const start = Math.max(now + 0.03, next)
    for (const [i, key] of chord.entries()) {
      const seat = [0.24, -0.24, 0.52, -0.53][i]
      const level = [0.053, 0.037, 0.033, 0.031][i]
      note(strings, key, start, bow, level, seat, -4)
      note(strings, key, start + 0.042, bow, level * 0.78, -seat, 5)
    }
    const reprise = bar % (score.length * 2) >= score.length
    // A quieter harp interlude leaves space before the octave-doubled return.
    for (const [offset, key, duration] of melody) {
      if (reprise && bar % score.length < 8) break
      if (reprise) note(horn, key - 12, start + offset * eighth + 0.02, duration * eighth, 0.062, 0.21)
      note(horn, key, start + offset * eighth, duration * eighth, 0.105, -0.14)
    }
    // A brighter answering line on alternate passes through the theme.
    const picking = reprise ? [1, 2, 3, 2, 3, 1] : [1, 3, 2]
    for (const [i, part] of picking.entries()) {
      note(harp, chord[part] + 12, start + (i * 6 * eighth) / picking.length, 0.85, 0.048, 0.43)
    }
    next = start + 6 * eighth
    bar++
  }
}

// All sound is synthesized locally. Browsers require a gesture to start audio.
export function soundscape(levels: Record<'music' | 'engine' | 'wind' | 'effects', number>) {
  const ctx = new AudioContext()
  const bus = ctx.createGain()
  bus.gain.value = 0
  bus.connect(ctx.destination)
  function channel(level: number) {
    const node = ctx.createGain()
    node.gain.value = level
    node.connect(bus)
    return node
  }
  const channels = {
    music: channel(levels.music),
    engine: channel(levels.engine),
    wind: channel(levels.wind),
    effects: channel(levels.effects),
  }
  const play = music(ctx, channels.music)
  const buffer = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate)
  const samples = buffer.getChannelData(0)
  for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1
  function noise(type: BiquadFilterType, cutoff: number, output: AudioNode) {
    const src = ctx.createBufferSource(),
      filter = ctx.createBiquadFilter(),
      gain = ctx.createGain(),
      stereo = ctx.createStereoPanner()
    src.buffer = buffer
    src.loop = true
    filter.type = type
    filter.frequency.value = cutoff
    filter.Q.value = 0.65
    gain.gain.value = 0
    src.connect(filter).connect(gain).connect(stereo).connect(output)
    src.start(0, Math.random() * buffer.duration)
    return { gain: gain.gain, cutoff: filter.frequency, pan: stereo.pan }
  }
  const wind = noise('bandpass', 900, channels.wind),
    tires = noise('lowpass', 210, channels.effects),
    rumble = noise('lowpass', 500, channels.engine),
    exhaust = noise('bandpass', 430, channels.engine)

  function tone(harmonics: number[], output = channels.engine) {
    const source = ctx.createOscillator()
    source.setPeriodicWave(timbre(ctx, harmonics))
    const volume = ctx.createGain()
    volume.gain.value = 0
    source.connect(volume).connect(output)
    source.start()
    return { frequency: source.frequency, gain: volume.gain }
  }
  const prop = tone([0, 0.66, 1, 0.43, 0.72, 0.24, 0.31, 0.16, 0.19, 0.09, 0.08, 0.05, 0.06])
  const turbine = tone([0, 1, 0.33, 0.24, 0.08, 0.035])
  const warning = tone([0, 1, 0.12], channels.effects)
  warning.frequency.value = 720

  function touchdown(impact?: Flight['impact']) {
    const crash = !!impact
    const water = impact?.effect === 'splash'
    const blast = impact?.effect === 'explosion'
    const t = ctx.currentTime
    const src = ctx.createBufferSource()
    const filter = ctx.createBiquadFilter()
    const hit = ctx.createGain()
    const duration = blast ? 2.4 : crash ? 1.2 : 0.6
    src.buffer = buffer
    filter.frequency.setValueAtTime(water ? 950 : crash ? 6300 : 1300, t)
    if (water) filter.frequency.exponentialRampToValueAtTime(3400, t + 0.18)
    filter.frequency.exponentialRampToValueAtTime(85, t + duration * 0.7)
    hit.gain.setValueAtTime(crash ? 0.58 : 0.43, t)
    hit.gain.exponentialRampToValueAtTime(0.001, t + duration)
    src.connect(filter).connect(hit).connect(channels.effects)
    src.start()
    src.stop(t + duration)
    const thud = ctx.createOscillator()
    const level = ctx.createGain()
    thud.frequency.setValueAtTime(blast ? 160 : crash ? 115 : 80, t)
    thud.frequency.exponentialRampToValueAtTime(32, t + 0.18)
    level.gain.setValueAtTime(blast ? 0.5 : crash ? 0.32 : 0.25, t)
    level.gain.exponentialRampToValueAtTime(0.001, t + duration * 0.4)
    thud.connect(level).connect(channels.effects)
    thud.start()
    thud.stop(t + duration * 0.4)
  }
  let previous: Flight['status'] = 'flying'
  return {
    ctx,
    setLevel(name: keyof typeof channels, level: number) {
      channels[name].gain.setTargetAtTime(level, ctx.currentTime, 0.018)
    },
    update(f: Flight, enabled: boolean) {
      const t = ctx.currentTime
      const off = f.status === 'crashed'
      const jet = f.kind !== 'cub'
      const deep = f.kind === 'blackbird'
      const speed = Math.min(2, f.speed / f.profile.cruise)
      const load = Math.min(
        1,
        Math.abs(f.rollRate) * 0.32 + Math.abs(f.right[1]) * 0.55 + Math.abs(f.pitchRate) * 0.48,
      )
      const power = f.power
      bus.gain.setTargetAtTime(enabled ? 0.76 : 0, t, 0.035)
      const soaring = Math.min(1, Math.max(0, f.agl / 950 + f.climb / 150))
      play(enabled && levels.music > 0 && !off ? 0.62 + 0.32 * soaring : 0)
      prop.frequency.setTargetAtTime(18 + 30 * power + 6 * speed + 0.21 * Math.sin(t * 9.1), t, 0.09)
      prop.gain.setTargetAtTime(off || jet ? 0 : 0.055 + 0.088 * power, t, 0.075)
      turbine.frequency.setTargetAtTime(
        (deep ? 125 : 205) + (deep ? 240 : 390) * power + speed * 52,
        t,
        0.24,
      )
      turbine.gain.setTargetAtTime(off || !jet ? 0 : 0.012 + 0.011 * power, t, 0.1)
      rumble.cutoff.setTargetAtTime((deep ? 80 : 155) + power * (jet ? 185 : 290), t, 0.16)
      rumble.gain.setTargetAtTime(off ? 0 : jet ? 0.41 + 0.67 * power : 0.13 + 0.21 * power, t, 0.08)
      exhaust.cutoff.setTargetAtTime((deep ? 210 : 330) + 580 * power, t, 0.17)
      exhaust.gain.setTargetAtTime(off || !jet ? 0 : 0.09 + 0.24 * power ** 2, t, 0.085)
      wind.gain.setTargetAtTime(off ? 0 : Math.min(0.25, speed * (0.078 + 0.085 * load)), t, 0.13)
      wind.cutoff.setTargetAtTime(460 + speed * (jet ? 980 : 590) + 750 * load, t, 0.1)
      wind.pan.setTargetAtTime(0.55 * f.right[1], t, 0.14)
      tires.gain.setTargetAtTime(f.status === 'landed' ? Math.min(0.4, f.speed * 0.009) : 0, t, 0.06)
      warning.gain.setTargetAtTime(0.045 * f.stallWarning ** 2, t, 0.13)
      if (previous !== f.status && (off || (f.status === 'landed' && f.speed > 0)) && enabled) {
        touchdown(f.impact)
      }
      previous = f.status
    },
  }
}
