import { vec3 } from 'gl-matrix'
import { densityRatio, gravity } from './aerodynamics.ts'
import type { Flight } from './flight.ts'
import { clamp, smooth, tau } from './noise.ts'
import type { flightSounds } from './sounds.ts'

export function soundscape(
  ctx: AudioContext,
  levels: Record<'engine' | 'wind' | 'effects', number>,
  sounds: ReturnType<typeof flightSounds>,
) {
  const { abs, random, sin, sqrt } = Math
  // Choose once per sound or loop cycle, never per animation frame.
  const nudge = (amount = 0.03) => 1 + (2 * random() - 1) * amount

  function volume(output: AudioNode, level = 0) {
    const node = ctx.createGain()
    node.gain.value = level
    node.connect(output)
    return node
  }
  const masterLevel = 0.59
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

  function player(clip: AudioBuffer, loop = false) {
    const node = ctx.createBufferSource()
    node.buffer = clip
    node.loop = loop
    return node
  }

  let fade = 0.045
  function loop(clip: AudioBuffer, output: AudioNode, pan = 0) {
    const source = player(clip, true)
    const stereo = ctx.createStereoPanner()
    stereo.pan.value = pan
    stereo.connect(output)
    const gain = volume(stereo)
    source.connect(gain)
    source.start(0, random() * clip.duration)
    // Ease toward a new target on each audible start and roughly once per loop.
    let next = 0, pitch = 1, strength = 1
    return (rate: number, level: number, lag = 0.08) => {
      const t = ctx.currentTime
      if (!level) next = 0
      else if (t >= next) {
        pitch = nudge(clip === sounds.hydraulic ? 0.012 : 0.003)
        strength = nudge()
        next = t + clip.duration / rate
      }
      source.playbackRate.setTargetAtTime(rate * pitch, t, lag)
      gain.gain.setTargetAtTime(level * strength, t, fade)
    }
  }

  const prop = loop(sounds.propeller, engine)
  const fan = loop(sounds.turbine, engine, -0.16)
  const compressor = loop(sounds.whine, engine, 0.16)
  const exhaust = loop(sounds.roar, engine, 0.08)
  const rumble = loop(sounds.burner, engine, -0.08)
  // Four independently phased fans beat gently against each other.
  const fans = [-0.62, -0.23, 0.23, 0.62].map((pan) => loop(sounds.turbofan, engine, pan))
  const rush = loop(sounds.ridge, wind, -0.45)
  const slipstream = loop(sounds.ridge, wind, 0.45)
  const direction = ctx.createStereoPanner()
  direction.connect(wind)
  const buffet = loop(sounds.ridge, direction)
  const vortex = loop(sounds.gust, direction)
  const tires = loop(sounds.rolling, effects)
  const scrub = volume(effects)
  let nextSkid = 0
  const hydraulics = loop(sounds.hydraulic, effects)

  // Loop one beep and its pause on the audio clock, starting on the first warning frame.
  const warning = volume(effects)
  const pulse = ctx.createBuffer(1, Math.round(ctx.sampleRate * 0.38), ctx.sampleRate)
  const samples = pulse.getChannelData(0)
  for (let i = 0; i < samples.length; i++) {
    const time = i / ctx.sampleRate
    const envelope = clamp(Math.min(time, 0.16 - time) / 0.008)
    samples[i] = envelope * sin(tau * 820 * time)
  }
  let horn: AudioBufferSourceNode | undefined

  let hits: GainNode
  function hit(
    clip: AudioBuffer,
    at: number,
    rate: number,
    level: number,
    offset = 0,
    duration?: number,
    output = hits,
  ) {
    const source = player(clip)
    rate *= nudge(0.018)
    level *= nudge()
    source.playbackRate.value = rate
    const gain = volume(output, level)
    source.connect(gain)
    if (clip === sounds.breakup) {
      // The stereo mix already includes its own attack and decay.
      source.start(at)
      return
    }
    const length = duration ?? (clip.duration - offset) / rate
    if (output === scrub) offset = random() * (clip.duration - rate * length)
    gain.gain.setValueAtTime(0, at)
    gain.gain.linearRampToValueAtTime(level, at + (output === scrub ? 0.065 : 0.004))
    gain.gain.setValueAtTime(level, at + length * 0.58)
    gain.gain.linearRampToValueAtTime(0, at + length)
    source.start(at, offset)
    source.stop(at + length)
  }

  function splash(at: number) {
    const length = 0.46 * nudge()
    const source = ctx.createOscillator()
    const gain = volume(hits)
    source.frequency.setValueAtTime(96 * nudge(0.018), at)
    source.frequency.exponentialRampToValueAtTime(35, at + length * 0.45)
    gain.gain.setValueAtTime(0.32 * nudge(), at)
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length)
    source.connect(gain)
    source.start(at)
    source.stop(at + length)
    hit(sounds.splash, at, 0.89, 0.86)
    hit(sounds.splash, at + 0.15 * nudge(), 1.2, 0.31, 0.45)
  }

  function gear(t: number, down: boolean, locked: boolean) {
    if (!locked) {
      hit(sounds.latch, t, down ? 1.12 : 0.92, 0.31, 0, 0.18)
      return
    }
    // The downlock snaps into place. Stowing ends with a lower door closure.
    hit(sounds.latch, t, down ? 0.94 : 0.71, down ? 0.59 : 0.45)
    hit(sounds.latch, t + (down ? 0.068 : 0.13) * nudge(), down ? 1.22 : 0.83, 0.27)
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
      // Clear space for the initial blast even at full throttle in a bank.
      fade = off && f.impact?.effect === 'explosion' ? 0.003 : 0.045
      const ground = f.status === 'landed'
      const jet = f.kind !== 'cub'
      const deep = f.kind === 'blackbird'
      const spirit = f.kind === 'spirit'
      const power = f.power
      const speed = off ? 0 : f.speed
      const moving = f.gearExtension > 0 && f.gearExtension < 1
      master.gain.setTargetAtTime(enabled ? masterLevel : 0, t, 0.025)
      canopy.frequency.setTargetAtTime(pilot ? 1150 : 14000, t, 0.07)

      // Zero throttle cuts the engine even while the aircraft is still moving.
      // Let the whine lag behind thrust and bring up the exhaust with the flame.
      const running = !off && f.throttle > 0
      const spool = sqrt(power)
      const burn = smooth(0.53, 0.98, power)
      const audible = jet && running ? (pilot ? 0.72 : 1) : 0
      const jets = spirit ? 0 : audible
      const wing = spirit ? audible : 0
      for (let i = 0; i < fans.length; i++) {
        const rate = (0.53 + 0.49 * spool) * (1 + 0.009 * (i - 1.5))
        fans[i](rate, wing * (0.12 + 0.51 * power), 0.2 + i * 0.018)
      }
      const pitch = (deep ? 0.42 : 0.58) + spool * (deep ? 0.53 : 0.72)
      fan(pitch, jets * (deep ? 0.135 : 0.126) * (0.65 + spool), 0.17)
      compressor(pitch * 0.91, jets * (deep ? 0.13 : 0.19) * (1 - 0.35 * burn), 0.24)
      if (spirit) exhaust(0.37 + spool * 0.36, wing * (0.08 + 0.46 * power))
      else exhaust(0.29 + pitch * 0.25, jets * (deep ? 0.61 : 0.78) * (0.12 + power + burn * 0.36))
      rumble(0.32 + pitch * 0.45, jets * (deep ? 0.94 : 0.55) * (0.24 + 0.5 * spool + burn * 0.49))
      prop(0.72 + 1.23 * spool + 0.12 * clamp(speed / 55), !jet && running ? 0.41 + 0.84 * power : 0)

      const flow = clamp(speed * sqrt(densityRatio(f.y)) / f.profile.cruise, 0, 1.65)
      const roll = f.rollRate / f.profile.rollSpeed
      const slip = vec3.dot(f.track, f.right)
      const load = smooth(1.15, 4, abs(f.normalG))
      const drag = smooth(2, 10, vec3.length(f.loads.drag))
      const bank = smooth(0.45, 0.96, abs(f.right[1]))
      const strain = abs(roll) + 0.8 * bank + load + 3 * abs(slip)
      const turbulence = ground ? 0 : clamp(flow * 1.6) * clamp(strain + drag * 0.6 + f.stallWarning)
      const pan = clamp(roll * 0.42 - f.right[1] * 0.3 + slip, -0.75, 0.75)
      direction.pan.setTargetAtTime(pan, t, 0.09)
      // Slightly different rates keep the gusts from repeating in lockstep.
      const breeze = flow * (0.19 + 0.07 * f.gearExtension)
      rush(0.64 + flow * 0.32, breeze)
      slipstream(0.77 + flow * 0.35, breeze)
      buffet(0.34 + flow * 0.12, 0.67 * turbulence)
      vortex(0.94 - 0.44 * turbulence, (0.22 + 0.4 * turbulence) * turbulence, 0.15)

      const rollLevel = ground ? sqrt(clamp(speed / 100)) : 0
      const friction = vec3.length(f.loads.friction) / gravity
      const wheelLoad = ground ? clamp(vec3.length(f.loads.support) / gravity) : 0
      tires(0.6 + rollLevel * 0.55, 0.3 * rollLevel * wheelLoad)
      const travel = f.gearDown ? f.gearExtension : 1 - f.gearExtension
      const pressure = sin(Math.PI * travel)
      const drive = f.gearDown ? 1.02 - 0.29 * travel : 0.74 + 0.25 * travel
      hydraulics(drive + 0.11 * pressure, moving && !off ? 0.16 + 0.25 * pressure : 0)
      const alert = enabled && f.stallWarning > 0.5
      // Vary the warning level without shifting its frequency or cadence.
      if (alert && !horn) {
        warning.gain.setTargetAtTime(0.075 * nudge(), t, 0.01)
        horn = player(pulse, true)
        horn.connect(warning)
        horn.start()
      } else if (!alert && horn) {
        warning.gain.setTargetAtTime(0, t, 0.01)
        horn.stop(t + 0.05)
        horn = undefined
      }

      if (flight !== f) {
        hits?.gain.setTargetAtTime(0, t, 0.015)
        hits = volume(effects, 1)
        nextSkid = 0
        flight = f
      } else if (enabled) {
        if (off && previous !== 'crashed' && f.impact) {
          if (f.impact.effect === 'splash') splash(t)
          else hit(sounds.breakup, t, 1, 1 / masterLevel)
        }
        if (ground && previous === 'flying' && descent > 0 && speed > 1) {
          const weight = clamp(descent / 5)
          const length = 0.16 + 0.28 * rollLevel
          // Stagger the two tire skids as the main wheels take the load.
          hit(sounds.skid, t, 0.94 + 0.09 * rollLevel, 0.74 * rollLevel, 0, length)
          hit(sounds.skid, t + 0.085 * nudge(), 0.92 + 0.07 * rollLevel, 0.42 * rollLevel, 0.56, length * 0.9)
          hit(sounds.touchdown, t, 1, 0.13 + 0.32 * weight)
          hit(sounds.strut, t + 0.035 * nudge(), 1, 0.045 + 0.21 * weight)
          nextSkid = t + length
        }
        if (moving !== gearMoving && !off) gear(t, f.gearDown, !moving)
      }

      // Overlap longer scrapes so braking is continuous while the tires slip.
      const braking = rollLevel * smooth(0.06, 0.65, friction)
      scrub.gain.setTargetAtTime(braking, t, 0.02)
      if (enabled && braking > 0 && t >= nextSkid) {
        const length = 0.51 + random() * 0.39
        hit(sounds.skid, t, 0.93 + 0.105 * rollLevel, 0.38 + random() * 0.12, 0, length, scrub)
        nextSkid = t + length * 0.72
      }
      previous = f.status
      gearMoving = moving
      descent = -f.climb
    },
  }
}
