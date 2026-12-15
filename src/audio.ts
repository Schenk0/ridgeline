import { vec3 } from 'gl-matrix'
import { densityRatio, gravity } from './aerodynamics.ts'
import type { Flight } from './flight.ts'
import { clamp, smooth, tau } from './noise.ts'

// Two exhaust pulses per revolution at a nominal 1,800 rpm. Vary the firing
// strength and timing over the loop so the prop has a little mechanical chatter.
function piston(ctx: AudioContext) {
  const buffer = ctx.createBuffer(1, 48000, 24000)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < data.length; i += 400) {
    const strength = (i % 800 ? 0.73 : 0.95) + Math.random() * 0.16
    const delay = Math.floor(Math.random() * 12)
    for (let j = delay; j < 400; j++) {
      const t = (j - delay) / 400
      const pulse = Math.sin(t * tau * 1.5) + 0.48 * Math.sin(t * tau * 4.5)
      const rasp = 0.24 * Math.sin(t * tau * 9) + 0.22 * (Math.random() - 0.5)
      data[i + j] = strength * (pulse + rasp) * Math.exp(-4.8 * t)
    }
  }
  return buffer
}

// All sound is synthesized locally. Browsers require a gesture to start audio.
export function soundscape(levels: Record<'engine' | 'wind' | 'effects', number>) {
  const ctx = new AudioContext()
  function volume(output: AudioNode, level = 0) {
    const node = ctx.createGain()
    node.gain.value = level
    node.connect(output)
    return node
  }
  const master = volume(ctx.destination)
  const highpass = ctx.createBiquadFilter()
  highpass.type = 'highpass'
  highpass.frequency.value = 32
  highpass.connect(master)
  const canopy = ctx.createBiquadFilter()
  canopy.frequency.value = 14000
  canopy.connect(highpass)
  const channels = {
    engine: volume(canopy, levels.engine),
    wind: volume(canopy, levels.wind),
    effects: volume(highpass, levels.effects),
  }

  // Independent, gently fluctuating noise in each ear. A fixed sample rate
  // keeps the energy in the bass consistent across output devices.
  const air = ctx.createBuffer(2, 96000, 24000)
  for (let channel = 0; channel < 2; channel++) {
    const data = air.getChannelData(channel)
    let gust = 0
    for (let i = 0; i < data.length; i++) {
      gust += (Math.random() - 0.5 - gust) * 0.004
      data[i] = (2 * Math.random() - 1) * (1 + 16 * gust)
    }
  }
  function loop(buffer: AudioBuffer, output: AudioNode) {
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = true
    source.connect(output)
    source.start(0, Math.random() * buffer.duration)
    return source.playbackRate
  }
  function noise(output: AudioNode, type: BiquadFilterType, q = 0.7, buffer = air) {
    const gain = volume(output)
    const filter = ctx.createBiquadFilter()
    filter.type = type
    filter.Q.value = q
    filter.connect(gain)
    const rate = loop(buffer, filter)
    return (frequency: number, level: number, speed?: number) => {
      const t = ctx.currentTime
      filter.frequency.setTargetAtTime(frequency, t, 0.09)
      gain.gain.setTargetAtTime(level, t, 0.055)
      if (speed !== undefined) rate.setTargetAtTime(speed, t, 0.09)
    }
  }
  function tone(output: AudioNode, harmonics: number[]) {
    const source = ctx.createOscillator()
    source.setPeriodicWave(ctx.createPeriodicWave(new Float32Array(harmonics.length), harmonics))
    const gain = volume(output)
    source.connect(gain)
    source.start()
    return (frequency: number, level: number) => {
      source.frequency.setTargetAtTime(frequency, ctx.currentTime, 0.19)
      gain.gain.setTargetAtTime(level, ctx.currentTime, 0.06)
    }
  }
  const { engine, wind, effects } = channels
  const prop = volume(engine)
  const rpm = loop(piston(ctx), prop)
  const fan = tone(engine, [0, 1, 0.36, 0.08, 0.21, 0.05, 0.09])
  const compressor = tone(engine, [0, 1, 0.18, 0.06])
  const rumble = noise(engine, 'lowpass')
  const exhaust = noise(engine, 'bandpass')
  const intake = noise(engine, 'bandpass', 3)
  const rush = noise(wind, 'bandpass')
  const direction = ctx.createStereoPanner()
  direction.connect(wind)
  const buffet = noise(direction, 'lowpass')
  const vortex = noise(direction, 'bandpass', 1.4)
  // Uneven bumps transmitted through the struts. Changing the playback rate
  // with wheel speed brings the bumps closer together during the takeoff roll.
  const runway = ctx.createBuffer(1, air.length, air.sampleRate)
  const tread = runway.getChannelData(0)
  const grit = air.getChannelData(0)
  let bump = 0
  for (let i = 0; i < tread.length; i++) {
    if (i % 4800 === 0) bump = 0.7 + Math.random()
    tread[i] = grit[i] * (0.65 + bump)
    bump *= 0.998
  }
  const tires = noise(effects, 'lowpass', 0.7, runway)
  const scrub = noise(effects, 'bandpass', 2)
  const hydraulics = noise(effects, 'bandpass', 5)
  const warning = tone(effects, [0, 1, 0.12])

  // Short, independently timed hits run on the audio clock between frames.
  let hits: GainNode
  function burst(at: number, length: number, from: number, to: number, level: number, q = 0) {
    const source = ctx.createBufferSource()
    source.buffer = air
    const filter = ctx.createBiquadFilter()
    filter.type = q ? 'bandpass' : 'lowpass'
    filter.Q.value = q || 0.7
    filter.frequency.setValueAtTime(from, at)
    filter.frequency.exponentialRampToValueAtTime(to, at + length * 0.7)
    const hit = volume(hits)
    hit.gain.setValueAtTime(0, at)
    hit.gain.linearRampToValueAtTime(level, at + 0.005)
    hit.gain.exponentialRampToValueAtTime(0.0001, at + length)
    source.connect(filter).connect(hit)
    source.start(at, Math.random() * (air.duration - length), length)
  }
  function thump(at: number, length: number, pitch: number, level: number) {
    const source = ctx.createOscillator()
    const hit = volume(hits)
    source.frequency.setValueAtTime(pitch, at)
    source.frequency.exponentialRampToValueAtTime(34, at + length * 0.45)
    hit.gain.setValueAtTime(level, at)
    hit.gain.exponentialRampToValueAtTime(0.0001, at + length)
    source.connect(hit)
    source.start(at)
    source.stop(at + length)
  }
  function crash(t: number, effect: NonNullable<Flight['impact']>['effect']) {
    if (effect === 'splash') {
      thump(t, 0.48, 96, 0.33)
      burst(t, 1.3, 560, 2800, 0.95)
      burst(t + 0.12, 1.2, 5100, 400, 0.35)
      return
    }
    burst(t, 0.35, 7600, 460, 0.55)
    thump(t, 0.85, 152, 0.46)
    burst(t + 0.03, 2.4, 640, 85, 1.25)
    // Fragments clatter after the initial strike.
    for (let i = 1; i <= 6; i++) {
      const at = t + i * i * 0.019 + Math.random() * 0.04
      const pitch = 800 + Math.random() * 3200
      burst(at, 0.28, pitch, pitch * 0.68, 0.85 / i, 4)
    }
  }

  let flight: Flight | undefined
  let previous: Flight['status']
  let gearMoving = false
  let descent = 0
  return {
    ctx,
    setLevel(name: keyof typeof channels, level: number) {
      channels[name].gain.setTargetAtTime(level, ctx.currentTime, 0.018)
    },
    update(f: Flight, enabled: boolean, pilot: boolean) {
      const t = ctx.currentTime
      const off = f.status === 'crashed'
      const ground = f.status === 'landed'
      const jet = f.kind !== 'cub'
      const deep = f.kind === 'blackbird'
      const power = f.power
      const speed = off ? 0 : f.speed
      const moving = f.gearExtension > 0 && f.gearExtension < 1
      master.gain.setTargetAtTime(enabled ? 0.54 : 0, t, 0.025)
      canopy.frequency.setTargetAtTime(pilot ? 1050 : 14000, t, 0.07)

      // The turbines spool behind the throttle. Match the hotter roar to the
      // visible afterburner, with a lower, heavier note on the Blackbird.
      const spool = Math.sqrt(power)
      const burn = smooth(0.53, 0.98, power)
      const pitch = (deep ? 125 : 190) + (deep ? 225 : 335) * spool
      const jets = jet && !off ? (pilot ? 0.7 : 1) : 0
      fan(pitch, jets * (0.012 + 0.015 * spool))
      compressor(pitch * 2.03, jets * (0.005 + 0.006 * spool))
      intake(pitch * 4.3, jets * (0.09 + 0.14 * spool))
      exhaust((deep ? 240 : 380) + 540 * power, jets * (0.07 + 0.19 * power + 0.1 * burn))
      rumble((deep ? 100 : 145) + 150 * power, jets * (0.38 + 0.5 * spool + 0.28 * burn))
      rpm.setTargetAtTime(0.45 + 0.93 * spool + 0.18 * clamp(speed / 55), t, 0.09)
      prop.gain.setTargetAtTime(jet || off ? 0 : 0.19 + 0.33 * power, t, 0.06)

      // Let the steady slipstream follow indicated speed. Rapid rolls, loaded
      // turns and sideslip add a separate, directional rush over the wings.
      const flow = clamp(speed * Math.sqrt(densityRatio(f.y)) / f.profile.cruise, 0, 1.65)
      const roll = f.rollRate / f.profile.rollSpeed
      const slip = vec3.dot(f.track, f.right)
      const load = smooth(1.15, 4, Math.abs(f.normalG))
      const drag = smooth(2, 10, vec3.length(f.loads.drag))
      const strain = Math.abs(roll) + 0.35 * Math.abs(f.right[1]) + load + 3 * Math.abs(slip)
      const turbulence = ground ? 0 : clamp(flow * 1.6) * clamp(strain + drag * 0.6 + f.stallWarning)
      const pan = clamp(roll * 0.42 - f.right[1] * 0.3 + slip, -0.75, 0.75)
      direction.pan.setTargetAtTime(pan, t, 0.09)
      rush(620 + flow * (jet ? 880 : 510), flow * (0.085 + 0.05 * f.gearExtension))
      buffet(125 + 180 * turbulence, turbulence * 0.8)
      vortex(520 + 1250 * turbulence, turbulence * 0.26)

      const rolling = ground ? Math.sqrt(clamp(speed / 65)) : 0
      const friction = clamp(vec3.length(f.loads.friction) / gravity)
      tires(110 + 270 * rolling, 0.95 * rolling, 0.1 + clamp(speed / 65, 0, 1.5))
      scrub(490 + 940 * rolling, rolling * (0.09 + 0.45 * friction))
      hydraulics(450 + 480 * f.gearExtension, moving && !off ? 0.32 : 0)
      warning(720, 0.055 * f.stallWarning ** 2)

      if (flight !== f) {
        // A restart can interrupt an impact before the tail has faded.
        hits?.gain.setTargetAtTime(0, t, 0.015)
        hits = volume(effects, 1)
        flight = f
      } else if (enabled) {
        if (off && previous !== 'crashed' && f.impact) crash(t, f.impact.effect)
        if (ground && previous === 'flying' && descent > 0 && speed > 1) {
          const weight = clamp(descent / 5)
          thump(t, 0.34, 105, 0.09 + 0.34 * weight)
          burst(t, 0.4, 880, 120, 0.38 + 0.56 * weight)
          burst(t + 0.02, 0.36, 1700, 590, rolling * 0.85, 9)
        }
        if (gearMoving && !moving && !off) {
          thump(t, 0.23, 140, 0.19)
          burst(t, 0.19, 2300, 370, 0.32)
        }
      }
      previous = f.status
      gearMoving = moving
      descent = -f.climb
    },
  }
}
