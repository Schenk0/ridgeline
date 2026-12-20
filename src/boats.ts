import { Airframe, type V } from './airframe.ts'

const white: V = [0.96, 0.95, 0.88],
  glass: V = [0.09, 0.21, 0.29],
  steel: V = [0.38, 0.48, 0.5]
const navy: V = [0.13, 0.24, 0.35],
  rubber: V = [0.09, 0.11, 0.13],
  red: V = [0.83, 0.21, 0.12]
const gold: V = [1, 0.62, 0.1],
  teal: V = [0.03, 0.55, 0.55],
  oxide: V = [0.55, 0.17, 0.12]

// Metres, bow along +X, waterline at Y=0. Loft horizontal outlines from keel to deck.
function vessel(length: number, beam: number, deck: number, paint: V, stripe: V, blunt = false) {
  const mesh = new Airframe()
  const outline = [
    [-1, 0.62],
    [-0.83, 0.96],
    [-0.56, 1],
    [0.48, 1],
    [0.78, 0.76],
    [0.94, blunt ? 0.54 : 0.28],
    [1, blunt ? 0.32 : 0.035],
  ]
  function ring(y: number, span: number, reach: number) {
    const side = outline.map(([x, z]): V => [(x * length * reach) / 2, y, (z * beam * span) / 2])
    return side.concat(
      side
        .slice()
        .reverse()
        .map(([x, y, z]) => [x, y, -z]),
    )
  }
  mesh.loft(
    [ring(-3, 0.58, 0.82), ring(0.65, 0.94, 0.96), ring(deck * 0.8, 1, 0.99), ring(deck, 1, 1)],
    (i) => [oxide, paint, stripe][i],
    oxide,
    steel,
    false,
  )

  // A raked front or a narrower roof gives the wheelhouse its profile.
  function block(
    x: number,
    y: number,
    length: number,
    width: number,
    height: number,
    color: V,
    z = 0,
    rake = 0,
    taper = 0,
  ) {
    const a = x - length / 2,
      b = x + length / 2,
      w = width / 2
    function corners(y: number, front: number, r: number): V[] {
      return [
        [a, y, z - r],
        [a, y, z + r],
        [front, y, z + r],
        [front, y, z - r],
      ]
    }
    mesh.loft([corners(y, b, w), corners(y + height, b + rake, w - taper)], color, color, color, false)
  }
  function mast(x: number, y: number, h: number) {
    block(x, y, 0.55, 0.55, h, white)
    block(x, y + h * 0.68, 0.55, 4, 0.45, white)
    block(x, y + h, 0.65, 0.65, 0.5, red)
  }
  function bridge(x: number, y: number, width: number, roof: V) {
    block(x, y, 5, width, 1, white)
    block(x, y + 1, 5, width, 2, glass, 0, 0.7, -0.5)
    block(x + 0.3, y + 3, 6.6, width + 2, 0.65, roof)
    mast(x, y + 3.65, 5)
  }
  return { mesh, block, bridge, mast }
}

// Same goods order and paint as the wagons and trucks.
export const cargoPaint = [0xe6bf77, 0x964633, 0x393e44, 0xca7540, 0x7d919e, 0x936945]

function freighter(good: number) {
  const paint = cargoPaint[good]
  const load: V = [(paint >> 16) / 255, ((paint >> 8) & 255) / 255, (paint & 255) / 255]
  const { mesh, block, bridge, mast } = vessel(106, 20, 7, navy, red)
  block(-36, 7, 11, 14, 9, white)
  block(-36, 12, 11.3, 14.2, 1.3, glass)
  bridge(-33, 16, 17, white)
  block(-44, 7, 4, 6, 11, red)
  block(-44, 18, 4, 6, 2, rubber)
  if (good < 3) {
    // Four coamed holds for grain, iron ore or coal, with cranes between them.
    for (const x of [-21, -5, 11, 27]) {
      block(x, 7, 14, 15, 2, steel)
      block(x, 9, 12.5, 13.5, 1.4, load, 0, -1.5, 2)
    }
    for (const x of [-13, 19]) {
      block(x, 7, 1.7, 2, 8, gold)
      block(x + 4, 15, 14, 1.2, 1, white)
      block(x - 2, 14, 3, 2.5, 2, gold)
    }
  } else if (good === 5) {
    // Bundled timber under transverse straps, restrained by deck stanchions.
    for (const x of [-18, 3, 24]) {
      for (let z = -6; z <= 6; z += 3)
        block(x, 7, 19.5, 2.8, 6, load, z)
      for (const u of [x - 6, x + 6]) {
        block(u, 13, 0.6, 15, 0.3, rubber)
        for (const z of [-7.8, 7.8]) block(u, 7, 0.8, 0.7, 7, red, z)
      }
    }
  } else {
    const colors = [red, teal, gold, steel, oxide]
    for (let i = 0; i < 5; i++) {
      for (let j = 0; j < 4; j++) {
        const x = -22 + i * 12.7,
          z = (j - 1.5) * 4.2
        block(x, 7, 12, 3.95, 4, colors[(i + 2 * j) % 5], z)
        if (i !== 3 && (i + j) % 4 !== 1) block(x, 11, 12, 3.95, 4, load, z)
      }
    }
  }
  mast(43, 7, 6)
  return mesh
}

function tanker() {
  const { mesh, block, bridge, mast } = vessel(120, 22, 6, red, navy)
  block(-42, 6, 12, 16, 8, white)
  bridge(-39, 14, 18, white)
  block(-51, 6, 6, 6, 10, gold)
  block(-51, 16, 6, 6, 2, rubber)
  for (const z of [-5, 5]) {
    for (let x = -27; x <= 33; x += 15) {
      mesh.tube([x, 6, z], [x, 7.3, z], 3.1, oxide, 8)
      mesh.tube([x, 7.3, z], [x, 7.8, z], 2.4, gold, 8)
    }
    mesh.tube([-35, 7, z * 0.25], [43, 7, z * 0.25], 0.8, white, 6)
  }
  for (const x of [-30, -6, 18, 42]) block(x, 6, 1, 4, 3, steel)
  block(6, 9, 74, 2, 0.5, gold)
  mast(49, 6, 8)
  return mesh
}

function ferry() {
  const { mesh, block, bridge } = vessel(84, 19, 5, white, teal)
  block(-4, 5, 63, 16, 3, white, 0, -2)
  block(-5, 8, 61, 16, 2, glass, 0, -2)
  block(-6, 10, 60, 16.5, 1.5, white, 0, -2)
  block(-4, 11.5, 49, 14, 2, glass, 0, -2)
  block(-5, 13.5, 49, 15, 1, white)
  bridge(15, 14.5, 13, teal)
  for (const side of [-1, 1]) {
    const z = side * 4.5
    block(-19, 14.5, 9, 4, 6, teal, z, -3)
    block(-20.5, 20.5, 6, 4, 1.5, rubber, z, -0.75)
    for (const x of [-10, 0, 10]) block(x, 11.5, 8, 2, 1.6, red, side * 7.9, -1, 0.4)
    for (let x = -30; x <= 20; x += 10) block(x, 8, 1, 0.4, 2, white, side * 8)
  }
  return mesh
}

function tug() {
  const { mesh, block, bridge } = vessel(36, 14, 3.5, navy, rubber, true)
  block(3, 3.5, 14, 10, 4, gold, 0, -1)
  block(4, 7.5, 8, 7, 2, white)
  bridge(4, 9.5, 8, gold)
  for (const side of [-1, 1]) {
    const z = side * 4
    mesh.tube([-4, 3.5, z], [-6, 11, z], 1.2, red)
    mesh.tube([-6, 11, z], [-6.5, 13, z], 1.2, rubber)
    for (const x of [-10, -4, 2, 8]) {
      mesh.tube([x, 2.4, side * 6.6], [x, 2.4, side * 7.6], 1.65, rubber)
      mesh.tube([x, 2.4, side * 7.6], [x, 2.4, side * 7.7], 0.78, steel)
    }
  }
  mesh.tube([-11, 5, -3], [-11, 5, 3], 1.5, steel)
  for (const z of [-3, 3]) block(-11, 3.5, 4, 0.8, 3.5, gold, z)
  block(17, 2, 2, 5, 2.5, rubber)
  return mesh
}

export const carriers = cargoPaint.map((_, good) => () => freighter(good))
export { tanker, ferry, tug }
export const boats = [carriers[4], tanker, ferry, tug, carriers[0], carriers[5]]
