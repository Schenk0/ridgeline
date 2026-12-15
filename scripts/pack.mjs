import { zlibAsync } from '@gfx/zopfli'

// Two printable characters hold 13 bits (91² > 2¹³). Exclude double quote,
// backslash and < so the payload is safe inside a quoted inline script.
const alphabet = Array.from({ length: 94 }, (_, i) => String.fromCharCode(i + 33))
  .join('')
  .replace(/["\\<]/g, '')

function encode(bytes) {
  let text = ''
  for (let bit = 0; bit < bytes.length * 8; bit += 13) {
    const i = bit >> 3
    const word = bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16)
    const value = (word >> (bit % 8)) & 8191
    text += alphabet[value % 91] + alphabet[Math.floor(value / 91)]
  }
  return text
}

// Included verbatim in the offline file. Run the same decoder during the build.
async function unpack(text, alphabet, length) {
  const bytes = new Uint8Array(length)
  let bits = 0, count = 0, i = 0
  for (let offset = 0; offset < length; offset++) {
    if (count < 8) {
      const pair = alphabet.indexOf(text[i]) + 91 * alphabet.indexOf(text[i + 1])
      bits |= pair << count
      count += 13
      i += 2
    }
    bytes[offset] = bits
    bits >>= 8
    count -= 8
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'))
  return new Response(stream).text()
}

function start(payload) {
  const [css, ui, js] = JSON.parse(payload)
  document.getElementById('game-style').textContent = css
  document.getElementById('loading').insertAdjacentHTML('beforebegin', ui)
  const script = document.createElement('script')
  script.textContent = js
  document.body.append(script)
}

function failed(error) {
  document.getElementById('status').textContent = 'Could not load Ridgeline. Try a newer browser.'
  document.querySelector('progress').hidden = true
  console.error(error)
}

export async function pack(css, ui, js) {
  const payload = JSON.stringify([css, ui, js])
  const data = await zlibAsync(Buffer.from(payload), {})
  const text = encode(data)
  if ((await unpack(text, alphabet, data.length)) !== payload) {
    throw Error('Packed game differs from the original')
  }
  return `<script>(${unpack})("${text}","${alphabet}",${data.length}).then(${start}).catch(${failed})</script>`
}
