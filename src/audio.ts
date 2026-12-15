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
import touchdownUrl from './sounds/touchdown.mp3?inline'
import strutUrl from './sounds/strut.mp3?inline'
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

  const [turbine, whine, roar, burner, propeller, ridge, gust, rolling, skid,
    touchdown, strut, hydraulic, latch, metal, blast, splash] = await Promise.all([
    seamless(turbineUrl),
    seamless(whineUrl),
    seamless(roarUrl),
    seamless(burnerUrl),
    seamless(propellerUrl),
    seamless(ridgeUrl),
    seamless(gustUrl),
    seamless(rollingUrl),
    decode(skidUrl),
    decode(touchdownUrl),
    decode(strutUrl),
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
  const scrub = volume(effects)
  let nextSkid = 0
  const hydraulics = loop(hydraulic, effects)

  // Loop one beep and its pause on the audio clock, starting on the first warning frame.
  const warning = volume(effects)
  const pulse = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.38), ctx.sampleRate)
  const samples = pulse.getChannelData(0)
  for (let i = 0; i < samples.length; i++) {
    const time = i / ctx.sampleRate
    const envelope = clamp(Math.min(time, 0.16 - time) / 0.008)
    samples[i] = envelope * Math.sin(2 * Math.PI * 820 * time)
  }
  let horn: AudioBufferSourceNode | undefined

  let hits: GainNode
  function hit(
    clip: AudioBuffer,
    at: number,
    rate: number,
    level: number,
    offset = 0,
    length = (clip.duration - offset) / rate,
    output = hits,
  ) {
    const source = ctx.createBufferSource()
    source.buffer = clip
    source.playbackRate.value = rate
    const gain = volume(output)
    gain.gain.setValueAtTime(0, at)
    gain.gain.linearRampToValueAtTime(level, at + (output === scrub ? 0.065 : 0.004))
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

  function gear(t: number, down: boolean, locked: boolean) {
    if (!locked) {
      hit(latch, t, down ? 1.12 : 0.92, 0.31, 0, 0.18)
      return
    }
    // The downlock snaps into place. Stowing ends with a lower door closure.
    hit(latch, t, down ? 0.94 : 0.71, down ? 0.59 : 0.45)
    hit(latch, t + (down ? 0.068 : 0.13), down ? 1.22 : 0.83, 0.27)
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
      fan(pitch, jets * (deep ? 0.135 : 0.126) * (0.65 + spool), 0.17)
      compressor(pitch * 0.91, jets * (deep ? 0.13 : 0.19) * (1 - 0.35 * burn), 0.24)
      exhaust(0.29 + pitch * 0.25, jets * (deep ? 0.61 : 0.78) * (0.12 + power + burn * 0.36))
      rumble(0.32 + pitch * 0.45, jets * (deep ? 0.94 : 0.55) * (0.24 + 0.5 * spool + burn * 0.49))
      prop(0.72 + 1.23 * spool + 0.12 * clamp(speed / 55), !jet && running ? 0.41 + 0.84 * power : 0)

      const flow = clamp(speed * Math.sqrt(densityRatio(f.y)) / f.profile.cruise, 0, 1.65)
      const roll = f.rollRate / f.profile.rollSpeed
      const slip = vec3.dot(f.track, f.right)
      const load = smooth(1.15, 4, Math.abs(f.normalG))
      const drag = smooth(2, 10, vec3.length(f.loads.drag))
      const bank = smooth(0.45, 0.96, Math.abs(f.right[1]))
      const strain = Math.abs(roll) + 0.8 * bank + load + 3 * Math.abs(slip)
      const turbulence = ground ? 0 : clamp(flow * 1.6) * clamp(strain + drag * 0.6 + f.stallWarning)
      const pan = clamp(roll * 0.42 - f.right[1] * 0.3 + slip, -0.75, 0.75)
      direction.pan.setTargetAtTime(pan, t, 0.09)
      // Slightly different rates keep the gusts from repeating in lockstep.
      const breeze = flow * (0.19 + 0.07 * f.gearExtension)
      rush(0.64 + flow * 0.32, breeze)
      slipstream(0.77 + flow * 0.35, breeze)
      buffet(0.34 + flow * 0.12, 0.67 * turbulence)
      vortex(0.94 - 0.44 * turbulence, (0.22 + 0.4 * turbulence) * turbulence, 0.15)

      const rollLevel = ground ? Math.sqrt(clamp(speed / 100)) : 0
      const friction = vec3.length(f.loads.friction) / gravity
      const wheelLoad = ground ? clamp(vec3.length(f.loads.support) / gravity) : 0
      tires(0.6 + rollLevel * 0.55, 0.3 * rollLevel * wheelLoad)
      const travel = f.gearDown ? f.gearExtension : 1 - f.gearExtension
      const pressure = Math.sin(Math.PI * travel)
      const drive = f.gearDown ? 1.02 - 0.29 * travel : 0.74 + 0.25 * travel
      hydraulics(drive + 0.11 * pressure, moving && !off ? 0.16 + 0.25 * pressure : 0)
      const alert = enabled && f.stallWarning > 0.5
      warning.gain.setTargetAtTime(alert ? 0.075 : 0, t, 0.01)
      if (alert && !horn) {
        horn = ctx.createBufferSource()
        horn.buffer = pulse
        horn.loop = true
        horn.connect(warning)
        horn.start()
      } else if (!alert && horn) {
        horn.stop(t + 0.05)
        horn = undefined
      }

      if (flight !== f) {
        hits?.gain.setTargetAtTime(0, t, 0.015)
        hits = volume(effects, 1)
        nextSkid = 0
        flight = f
      } else if (enabled) {
        if (off && previous !== 'crashed' && f.impact) crash(t, f.impact.effect)
        if (ground && previous === 'flying' && descent > 0 && speed > 1) {
          const weight = clamp(descent / 5)
          const length = 0.16 + 0.28 * rollLevel
          // Stagger the two tire skids as the main wheels take the load.
          hit(skid, t, 0.94 + 0.09 * rollLevel, 0.74 * rollLevel, 0, length)
          hit(skid, t + 0.085, 0.92 + 0.07 * rollLevel, 0.42 * rollLevel, 0.56, length * 0.9)
          hit(touchdown, t, 1, 0.13 + 0.32 * weight)
          hit(strut, t + 0.035, 1, 0.045 + 0.21 * weight)
          nextSkid = t + length
        }
        if (moving !== gearMoving && !off) gear(t, f.gearDown, !moving)
      }

      // Overlap longer scrapes so braking is continuous while the tires slip.
      const braking = rollLevel * smooth(0.06, 0.65, friction)
      scrub.gain.setTargetAtTime(braking, t, 0.02)
      if (enabled && braking > 0 && t >= nextSkid) {
        const length = 0.51 + Math.random() * 0.39
        const rate = 0.91 + 0.105 * rollLevel + Math.random() * 0.04
        const offset = Math.random() * (skid.duration - rate * length)
        hit(skid, t, rate, 0.38 + Math.random() * 0.12, offset, length, scrub)
        nextSkid = t + length * 0.72
      }
      previous = f.status
      gearMoving = moving
      descent = -f.climb
    },
  }
}
