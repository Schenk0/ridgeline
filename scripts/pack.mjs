// A small adaptive binary range coder for the game module. Encoder and
// decoder visit identical contexts in the same order. No dictionary ships.
// Keep this function self-contained: build.mjs inlines it in the HTML.
export function model(bytes, codeBit) {
  // Arithmetic coding needs identical probabilities in every JS engine.
  // Use only basic arithmetic for log and exp rather than platform libm.
  function log(x) {
    let shifts = 0
    while (x >= 2) { x /= 2; shifts++ }
    while (x < 1) { x *= 2; shifts-- }
    const t = (x - 1) / (x + 1)
    let sum = 0
    for (let k = 15; k >= 1; k -= 2) sum = 1/k + sum*t*t
    return shifts * .69314718056 + 2*t*sum
  }
  // Each hash slot holds the counts for a zero and a one. After a
  // surprise, discount stale evidence so a new pattern can take over.
  const counts = new Uint16Array(1 << 25)
  const odds = new Float32Array(65536)
  for (let i = 0; i < odds.length; i++) odds[i] = log(((i & 255) + .18) / ((i >> 8) + .18))
  const weights = new Float32Array(88000 * 36)
  const contexts = new Int32Array(36)
  const slots = new Int32Array(36)
  const inputs = new Float32Array(36)
  const mixers = new Int32Array(12)
  const positions = new Int32Array(1 << 20)
  let history = 0, classes = 0, word = 0, previous = 0, punctuation = 0
  let match = 0, run = 0

  for (let i = 0; i < bytes.length; i++) {
    // Predict from several suffix lengths, skipped bytes, identifiers and
    // punctuation. A long exact match supplies a separate prediction.
    const a = bytes[i-1] | 0, b = bytes[i-2] | 0, c = bytes[i-3] | 0, d = bytes[i-4] | 0
    let n = 0, hash = 0
    for (let j = 0; j <= 16; j++) {
      if (j <= 6 || j % 4 === 0) contexts[n++] = hash
      hash = (hash * 317 + (bytes[i-1-j] || 0)) | 0
      if (j === 4) {
        const key = hash & (positions.length - 1)
        if (!run) match = positions[key]
        positions[key] = i
      }
    }
    contexts[n++] = b
    contexts[n++] = a*256 + c
    contexts[n++] = a*256 + d
    contexts[n++] = classes & 255
    contexts[n++] = classes & 4095
    contexts[n++] = classes & 65535
    contexts[n++] = classes & 16777215
    contexts[n++] = classes
    contexts[n++] = classes << 8 | a
    contexts[n++] = classes << 16 | history & 65535
    contexts[n++] = word
    contexts[n++] = previous
    contexts[n++] = previous*397 + word
    contexts[n++] = previous*256 + a
    contexts[n++] = punctuation
    contexts[n++] = punctuation*997 + a
    contexts[n++] = punctuation*997 + (history & 65535)
    contexts[n++] = history & 0xe0e0e0ff
    contexts[n++] = history & 0xf0f0f0ff
    contexts[n++] = history & 0xffff00ff
    contexts[n++] = history & 0x00ffff00
    for (let j = 0; j < n; j++) contexts[j] = Math.imul(contexts[j]*997 + j, 0x9e3779b1)

    let prefix = 1
    for (let k = 7; k >= 0; k--) {
      let longest = 0
      for (let j = 0; j < n; j++) {
        const slot = slots[j] = (contexts[j] + Math.imul(prefix, 0x65ef137)) >>> 7
        const state = counts[slot]
        inputs[j] = odds[state]
        if (j < 10 && state) longest = j
      }
      inputs[n] = match && (bytes[match] + 256 >> (k+1)) === prefix
        ? (bytes[match] >> k & 1 ? 1 : -1) * log(3 + run) : 0

      // Logistic regression. Share weights across all positions and also
      // learn which predictors work best for each local context.
      mixers[1] = 1 + longest
      mixers[2] = 20 + a
      mixers[3] = 300 + prefix
      mixers[4] = 600 + (classes & 255)
      mixers[5] = 900 + longest*8 + k
      mixers[6] = 1100 + (history & 65535)
      mixers[7] = 67000 + (classes & 4095)
      mixers[8] = 72000 + longest*256 + a
      mixers[9] = 75000 + longest*256 + prefix
      mixers[10] = 78000 + prefix*16 + (classes & 15)
      mixers[11] = 84000 + longest*256 + (classes & 255)
      let sum = 0
      for (let m = 0; m < mixers.length; m++) {
        const offset = mixers[m]*36
        for (let j = 0; j <= n; j++) sum += weights[offset+j]*inputs[j]
      }
      let exp = 1 - Math.max(-11, Math.min(11, sum)) / 65536
      for (let j = 0; j < 16; j++) exp *= exp
      const probability = Math.round(65536 / (1 + exp))
      const bit = codeBit(probability, bytes[i] >> k & 1)
      const error = (bit - probability / 65536) * .0005
      for (let m = 0; m < mixers.length; m++) {
        const offset = mixers[m]*36
        for (let j = 0; j <= n; j++) weights[offset+j] += inputs[j]*error
      }
      for (let j = 0; j < n; j++) {
        const slot = slots[j], state = counts[slot]
        let x = state & 255, y = state >> 8
        if (bit) {
          x = Math.min(255, x+1)
          if (y > 1) y = 1 + (y >> 3)
        } else {
          y = Math.min(255, y+1)
          if (x > 1) x = 1 + (x >> 3)
        }
        counts[slot] = x + (y << 8)
      }
      prefix = prefix*2 + bit
    }
    const t = bytes[i] = prefix & 255
    if (match && bytes[match++] === t) run++
    else run = 0
    const letter = t >= 65 && t <= 90 || t >= 97 && t <= 122 || t === 95 || t === 36
    const group = letter ? 1 : t >= 48 && t <= 57 ? 2 : t < 33 ? 3 :
      t === 46 ? 4 : t === 44 ? 5 : t === 40 ? 6 : t === 41 ? 7 : t === 61 ? 8 :
      t === 59 ? 9 : t === 123 ? 10 : t === 125 ? 11 : t === 91 ? 12 : t === 93 ? 13 : 14
    history = history << 8 | t
    classes = classes << 4 | group
    if (group <= 2) word = (word*317 + t) | 0
    else {
      if (word) previous = word
      word = 0
      if (group > 3) punctuation = punctuation << 8 | t
    }
  }
  return bytes
}

// The digits are printable single-byte characters, excluding '<' so the
// HTML parser can never see an end tag inside the inert data block.
export function encode(bytes) {
  const digits = []
  let low = 0, range = 189 ** 4
  function emit() {
    const top = Math.floor(low / 189 ** 3)
    low = (low % 189 ** 3) * 189
    if (top >= 189) {
      let j = digits.length - 1
      while (digits[j] === 188) digits[j--] = 0
      digits[j]++
    }
    digits.push(top % 189)
  }
  model(bytes, (p, bit) => {
    const size = Math.floor(range * p / 65536)
    if (bit) range = size
    else { low += size; range -= size }
    while (range < 189 ** 3) {
      emit()
      range *= 189
    }
    return bit
  })
  for (let j = 0; j < 4; j++) emit()
  return Buffer.from(digits.map(d => d < 28 ? d+32 : d < 94 ? d+33 : d+67))
}

export function decode(text, length) {
  let index = 0, low = 0, range = 189 ** 4
  function read() {
    const x = text.charCodeAt(index++)
    low = low * 189 + x - (x < 60 ? 32 : x < 127 ? 33 : 67)
  }
  for (let j = 0; j < 4; j++) read()
  return model(new Uint8Array(length), p => {
    const size = Math.floor(range * p / 65536)
    const bit = low < size
    if (bit) range = size
    else { low -= size; range -= size }
    while (range < 189 ** 3) {
      read()
      range *= 189
    }
    return Number(bit)
  })
}
