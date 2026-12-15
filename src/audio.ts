import { vec3 } from 'gl-matrix'
import { densityRatio, gravity } from './aerodynamics.ts'
import type { Flight } from './flight.ts'
import { clamp, smooth } from './noise.ts'
import turbineUrl from './sounds/turbine.mp3?inline'
import whineUrl from './sounds/whine.mp3?inline'
import roarUrl from './sounds/roar.mp3?inline'
import burnerUrl from './sounds/burner.mp3?inline'
import propellerUrl from './sounds/propeller.mp3?inline'
import ridgeUrl from './sounds/ridge.mp3?inline'
import gustUrl from './sounds/gust.mp3?inline'
import rollingUrl from './sounds/rolling.mp3?inline'
import skidUrl from './sounds/skid.mp3?inline'
import hydraulicUrl from './sounds/hydraulic.mp3?inline'
import latchUrl from './sounds/latch.mp3?inline'
import metalUrl from './sounds/metal.mp3?inline'
import blastUrl from './sounds/blast.mp3?inline'
import splashUrl from './sounds/splash.mp3?inline'

// Decode the embedded recordings once, after the first user gesture.
export async function soundscape(
  ctx: BaseAudioContext,
  levels: Record<'engine' | 'wind' | 'effects', number>,
) {
  async function decode(url: string) {
    const bytes = atob(url.slice(url.indexOf(',') + 1))
    return ctx.decodeAudioData(Uint8Array.from(bytes, (c) => c.charCodeAt(0)).buffer)
  }

  // Crossfade after decoding so the seam is smooth even with MP3 padding.
  async function seamless(url: string) {
    const original = await decode(url)
    const samples = original.getChannelData(0)
    const overlap = Math.round(ctx.sampleRate * 0.15)
    const buffer = ctx.createBuffer(1, samples.length - overlap, ctx.sampleRate)
    const data = buffer.getChannelData(0)
    data.set(samples.subarray(overlap))
    for (let i = 0; i < overlap; i++) {
      const angle = (i / overlap) * Math.PI * 0.5
      const end = data.length - overlap + i
      data[end] = data[end] * Math.cos(angle) + samples[i] * Math.sin(angle)
    }
    return buffer
  }

  const [turbine, whine, roar, burner, propeller, ridge, gust, rolling, skid, hydraulic,
    latch, metal, blast, splash] = await Promise.all([
    seamless(turbineUrl),
    seamless(whineUrl),
    seamless(roarUrl),
    seamless(burnerUrl),
    seamless(propellerUrl),
    seamless(ridgeUrl),
    seamless(gustUrl),
    seamless(rollingUrl),
    seamless(skidUrl),
    seamless(hydraulicUrl),
    decode(latchUrl),
    decode(metalUrl),
    decode(blastUrl),
    decode(splashUrl),
  ])

  function volume(output: AudioNode, level = 0) {
    const node = ctx.createGain()
    node.gain.value = level
    node.connect(output)
    return node
  }
  const master = volume(ctx.destination)
  const canopy = ctx.createBiquadFilter()
  canopy.frequency.value = 14000
  canopy.connect(master)
  const channels = {
    engine: volume(canopy, levels.engine),
    wind: volume(canopy, levels.wind),
    effects: volume(master, levels.effects),
  }
  const { engine, wind, effects } = channels

  function loop(clip: AudioBuffer, output: AudioNode, pan = 0) {
    const source = ctx.createBufferSource()
    source.buffer = clip
    source.loop = true
    const stereo = ctx.createStereoPanner()
    stereo.pan.value = pan
    stereo.connect(output)
    const gain = volume(stereo)
    source.connect(gain)
    source.start(0, Math.random() * clip.duration)
    return (rate: number, level: number, lag = 0.08) => {
      source.playbackRate.setTargetAtTime(rate, ctx.currentTime, lag)
      gain.gain.setTargetAtTime(level, ctx.currentTime, 0.045)
    }
  }

  const prop = loop(propeller, engine)
  const fan = loop(turbine, engine, -0.16)
  const compressor = loop(whine, engine, 0.16)
  const exhaust = loop(roar, engine, 0.08)
  const rumble = loop(burner, engine, -0.08)
  const rush = loop(ridge, wind, -0.45)
  const slipstream = loop(ridge, wind, 0.45)
  const direction = ctx.createStereoPanner()
  direction.connect(wind)
  const buffet = loop(ridge, direction)
  const vortex = loop(gust, direction)
  const tires = loop(rolling, effects)
  const scrub = loop(skid, effects)
  const hydraulics = loop(hydraulic, effects)
  const warning = volume(effects)
  const horn = ctx.createOscillator()
  horn.frequency.value = 720
  horn.connect(warning)
  horn.start()

  let hits: GainNode
  function hit(
    clip: AudioBuffer,
    at: number,
    rate: number,
    level: number,
    offset = 0,
    length = (clip.duration - offset) / rate,
  ) {
    const source = ctx.createBufferSource()
    source.buffer = clip
    source.playbackRate.value = rate
    const gain = volume(hits)
    gain.gain.setValueAtTime(0, at)
    gain.gain.linearRampToValueAtTime(level, at + 0.004)
    gain.gain.setValueAtTime(level, at + length * 0.58)
    gain.gain.linearRampToValueAtTime(0, at + length)
    source.connect(gain)
    source.start(at, offset)
    source.stop(at + length)
  }

  function thump(at: number, length: number, pitch: number, level: number) {
    const source = ctx.createOscillator()
    const gain = volume(hits)
    source.frequency.setValueAtTime(pitch, at)
    source.frequency.exponentialRampToValueAtTime(35, at + length * 0.45)
    gain.gain.setValueAtTime(level, at)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length)
    source.connect(gain)
    source.start(at)
    source.stop(at + length)
  }

  function crash(t: number, effect: NonNullable<Flight['impact']>['effect']) {
    if (effect === 'splash') {
      thump(t, 0.46, 96, 0.32)
      hit(splash, t, 0.89, 0.86)
      hit(splash, t + 0.15, 1.2, 0.31, 0.45)
      return
    }
    hit(metal, t, 0.89, 0.67)
    thump(t, 0.9, 110, 0.37)
    hit(blast, t + 0.055, 0.65, 0.57)
    hit(metal, t + 0.49, 1.17, 0.35, 0.73)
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
      master.gain.setTargetAtTime(enabled ? 0.59 : 0, t, 0.025)
      canopy.frequency.setTargetAtTime(pilot ? 1150 : 14000, t, 0.07)

      // Zero throttle cuts the engine even while the aircraft is still moving.
      // Let the whine lag behind thrust and bring up the exhaust with the flame.
      const running = !off && f.throttle > 0
      const spool = Math.sqrt(power)
      const burn = smooth(0.53, 0.98, power)
      const jets = jet && running ? (pilot ? 0.72 : 1) : 0
      const pitch = (deep ? 0.42 : 0.58) + spool * (deep ? 0.53 : 0.72)
      fan(pitch, jets * (deep ? 0.28 : 0.36) * (0.65 + spool), 0.17)
      compressor(pitch * 0.91, jets * (deep ? 0.13 : 0.19) * (1 - 0.35 * burn), 0.24)
      exhaust(0.59 + pitch * 0.37, jets * (deep ? 0.34 : 0.64) * (0.12 + power + burn * 0.36))
      rumble(0.38 + pitch * 0.52, jets * (deep ? 0.94 : 0.55) * (0.24 + 0.5 * spool + burn * 0.49))
      prop(0.72 + 1.23 * spool + 0.12 * clamp(speed / 55), !jet && running ? 0.41 + 0.84 * power : 0)

      const flow = clamp(speed * Math.sqrt(densityRatio(f.y)) / f.profile.cruise, 0, 1.65)
      const roll = f.rollRate / f.profile.rollSpeed
      const slip = vec3.dot(f.track, f.right)
      const load = smooth(1.15, 4, Math.abs(f.normalG))
      const drag = smooth(2, 10, vec3.length(f.loads.drag))
      const strain = Math.abs(roll) + 0.35 * Math.abs(f.right[1]) + load + 3 * Math.abs(slip)
      const turbulence = ground ? 0 : clamp(flow * 1.6) * clamp(strain + drag * 0.6 + f.stallWarning)
      const pan = clamp(roll * 0.42 - f.right[1] * 0.3 + slip, -0.75, 0.75)
      direction.pan.setTargetAtTime(pan, t, 0.09)
      // Slightly different rates keep the gusts from repeating in lockstep.
      const breeze = flow * (0.19 + 0.07 * f.gearExtension)
      rush(0.64 + flow * 0.32, breeze)
      slipstream(0.77 + flow * 0.35, breeze)
      buffet(0.35 + flow * 0.14, 0.58 * turbulence)
      vortex(0.7 + 0.49 * turbulence, 0.32 * turbulence, 0.15)

      const rollLevel = ground ? Math.sqrt(clamp(speed / 65)) : 0
      const friction = vec3.length(f.loads.friction) / gravity
      tires(0.45 + rollLevel * 0.82, 0.58 * rollLevel)
      scrub(0.48 + 0.32 * rollLevel, 0.52 * rollLevel * smooth(0.06, 0.65, friction))
      hydraulics(0.71 + 0.17 * f.gearExtension, moving && !off ? 0.32 : 0)
      warning.gain.setTargetAtTime(0.055 * f.stallWarning ** 2, t, 0.06)

      if (flight !== f) {
        hits?.gain.setTargetAtTime(0, t, 0.015)
        hits = volume(effects, 1)
        flight = f
      } else if (enabled) {
        if (off && previous !== 'crashed' && f.impact) crash(t, f.impact.effect)
        if (ground && previous === 'flying' && descent > 0 && speed > 1) {
          const weight = clamp(descent / 5)
          thump(t, 0.34, 105, 0.09 + 0.34 * weight)
          hit(latch, t, 0.52, 0.17 + 0.28 * weight)
          hit(skid, t + 0.02, 0.87, rollLevel * 0.65, 0, 0.24 + 0.21 * rollLevel)
        }
        if (gearMoving && !moving && !off) {
          thump(t, 0.23, 140, 0.19)
          hit(latch, t, 0.85, 0.46)
        }
      }
      previous = f.status
      gearMoving = moving
      descent = -f.climb
    },
  }
}
