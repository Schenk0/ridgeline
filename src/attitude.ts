const dial = document.querySelector<HTMLCanvasElement>('#attitude canvas')!.getContext('2d')!
const degree = Math.PI / 180
const circle = 2 * Math.PI
const gold = '#ffca44'
const ink = '#0b1925'
const wings = new Path2D('M-54 0H-19V6M19 6V0H54M-1 0H1')
const index = new Path2D('M0 -68L-5 -59H5Z')

dial.translate(180, 180)
dial.scale(2, 2)
dial.textAlign = 'center'
dial.font = 'bold 11px Helvetica Neue, Arial'
const shade = dial.createRadialGradient(-12, -20, 12, 0, 0, 69)
shade.addColorStop(0, '#ffffff12')
shade.addColorStop(0.65, '#06132010')
shade.addColorStop(1, '#06132099')

function arc(radius: number, color: string, width: number, start = 0, end = circle) {
  dial.beginPath()
  dial.arc(0, 0, radius, start, end)
  dial.lineWidth = width
  dial.strokeStyle = color
  dial.stroke()
}

function horizon(pitch: number, bank: number) {
  dial.save()
  dial.beginPath()
  dial.arc(0, 0, 69, 0, circle)
  dial.clip()
  // The aircraft stays fixed while the world rolls in the opposite direction.
  dial.rotate(-bank)
  const pixelsPerDegree = 1.65
  const y = (pitch / degree) * pixelsPerDegree
  dial.fillStyle = '#2385c4'
  dial.fillRect(-70, -70, 140, 140)
  dial.fillStyle = '#b25d32'
  dial.fillRect(-70, y, 140, 230)
  dial.fillStyle = shade
  dial.fillRect(-70, -70, 140, 140)
  dial.fillStyle = 'white'
  dial.fillRect(-70, y - 1, 140, 2)
  for (let angle = -90; angle <= 90; angle += 5) {
    const offset = y - angle * pixelsPerDegree
    if (!angle || Math.abs(offset) > 53) continue
    const major = angle % 10 === 0
    const length = major ? 16 : 6
    dial.fillRect(-length, offset - 0.6, 2 * length, 1.2)
    if (major) {
      // Leave room for the fixed wings as the ladder passes behind them.
      for (const x of [-30, 30]) {
        if (Math.abs(offset * Math.cos(bank) - x * Math.sin(bank)) > 8)
          dial.fillText(String(angle), x, offset + 4)
      }
    }
  }
  dial.strokeStyle = ink
  dial.lineWidth = 2
  dial.stroke(index)
  dial.fill(index)
  dial.restore()
}

export function drawAttitude(pitch: number, bank: number, throttle: number) {
  dial.clearRect(-90, -90, 180, 180)
  arc(74, ink, 14)
  arc(81, '#93adbd99', 1.5)
  horizon(pitch, bank)
  arc(69, '#ffffff99', 1)
  dial.save()
  for (const angle of [-90, -60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60, 90]) {
    dial.rotate(angle * degree)
    dial.fillStyle = angle === 0 ? gold : 'white'
    dial.fillRect(-1, -70, 2, angle % 30 ? -4 : -8)
    dial.rotate(-angle * degree)
  }
  dial.lineCap = dial.lineJoin = 'round'
  dial.lineWidth = 6
  dial.strokeStyle = ink
  dial.stroke(wings)
  dial.lineWidth = 3
  dial.strokeStyle = gold
  dial.stroke(wings)
  dial.restore()

  // The thumb follows the linear height of the vertical throttle input.
  const end = Math.PI / 4
  const angle = Math.asin((1 - 2 * throttle) * Math.sin(end))
  arc(85, ink, 9, -end, end)
  arc(85, '#ffffff55', 5, -end, end)
  arc(85, gold, 5, angle, end)
  dial.beginPath()
  dial.arc(85 * Math.cos(angle), 85 * Math.sin(angle), 4, 0, circle)
  dial.fillStyle = gold
  dial.fill()
}
