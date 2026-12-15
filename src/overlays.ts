import { drylandStage, forestStage } from './climate.ts'
import { biome, cell, clamp, N, tile, full, pageIndex, type Region, type World } from './terrain.ts'

const terrain = ['#182c65', '#148c96', '#c4cf64', '#e09658', '#fff4ec']
const mask = ['#14162e', '#453583', '#147ca1', '#32d3ad', '#e4ff74']
const heat = ['#362895', '#138fea', '#80f4cb', '#ffbf38', '#eb273e']
const growth = ['#201b38', '#324375', '#078f81', '#83dd56', '#f3ff98']
const change = ['#fa5c31', '#faa950', '#27263a', '#2bc4ce', '#c5f8ff']
const climate = ['#f68f43', '#e5c358', '#5bd5a6', '#1188ce', '#35218b']
const biomes = {
  River: '#2878c6',
  Ocean: '#16365e',
  Lake: '#42b5d1',
  'Frozen water': '#a0d4ed',
  Coast: '#e5d39e',
  Volcanic: '#6f534c',
  'Ice and snow': '#ffffff',
  Tundra: '#9b9d69',
  'Forest tundra': '#619461',
  'Pine forest': '#05796a',
  Wetland: '#249c89',
  Rainforest: '#135e44',
  Woodland: '#5fc751',
  Alpine: '#e4eeff',
  'Rock face': '#857767',
  Grassland: '#d7d761',
  Steppe: '#c4a060',
  Desert: '#f3864e',
  Airfield: '#a665d4',
} satisfies Record<ReturnType<typeof biome>, string>
const species = { Open: '#191932', Pine: '#00b59e', Broadleaf: '#e4ff69' }

type Layer = {
  group: string
  name: string
  colors: string[]
  labels: string[]
  categories?: boolean
} & (
  | { field: string; data?: never; cells?: never; dynamic?: never }
  | {
      field?: never
      data: (world: World, area?: Region, pixels?: Uint8Array) => Uint8Array
      cells?: boolean
      dynamic?: boolean
    }
)

// Update the same pixels as the heightfield, including while rainfall is
// changing the surface. The initial selection populates the entire layer.
function raster(sample: (w: World, i: number, x: number, z: number) => number) {
  return (world: World, area = full, values: Uint8Array = new Uint8Array(N * N)) => {
    for (let z = area.z; z < area.z + area.height; z++)
      for (let x = area.x; x < area.x + area.width; x++) {
        const i = x + N * z
        values[i] = Math.round(255 * sample(world, i, x, z))
      }
    return values
  }
}

function treeTypes(world: World, area = full, values: Uint8Array = new Uint8Array(4 * N * N)) {
  for (let z = area.z * 2; z < (area.z + area.height) * 2; z++)
    values.fill(0, z * 2 * N + area.x * 2, z * 2 * N + (area.x + area.width) * 2)
  const blocks = N / 16
  for (let z = area.z / 16; z < (area.z + area.height) / 16; z++)
    for (let x = area.x / 16; x < (area.x + area.width) / 16; x++) {
      const patch = world.forest[x + z * blocks]
      if (!patch) continue
      for (let k = 0; k < patch.length; k += 4) {
        const i = Math.floor((patch[k] * 2) / cell) + 2 * N * Math.floor((patch[k + 1] * 2) / cell)
        values[i] = patch[k + 3] < 1 ? 128 : 255
      }
    }
  return values
}
const names = Object.keys(biomes)
const biomeMap = raster((world, i, x, z) => {
  const page = world.slots[pageIndex(Math.floor(x / tile), Math.floor(z / tile))]
  if (!page) return 0
  const name = biome(
    world,
    (page.x * tile + (x % tile)) * cell,
    (page.z * tile + (z % tile)) * cell,
  )
  // Carry fractional palette positions through climate transitions.
  // Keep the categorical texture nearest-filtered at rivers and cliffs.
  if (name === 'Tundra' || name === 'Forest tundra' || name === 'Pine forest') {
    const stage = forestStage(world.maps.suitability[i] / 255)
    return (names.indexOf('Tundra') + stage) / (names.length - 1)
  }
  if (name === 'Grassland' || name === 'Steppe' || name === 'Desert') {
    const stage = drylandStage(world.climate[4 * i + 2] / 255)
    return (names.indexOf('Grassland') + stage) / (names.length - 1)
  }
  return names.indexOf(name) / (names.length - 1)
})

const amount = ['0%', '100%']
const metres = ['0 m', '3,500 m+']
export const layers: Layer[] = [
  {
    group: 'Climate',
    name: 'Temperature',
    colors: heat,
    labels: ['Cold 0%', 'Hot 100%'],
    field: 'temp',
  },
  {
    group: 'Climate',
    name: 'Moisture',
    colors: climate,
    labels: ['Dry 0%', 'Wet 100%'],
    field: 'wet',
  },
  { group: 'Climate', name: 'Aridity', colors: mask, labels: amount, field: 'dry' },
  {
    group: 'Climate',
    name: 'Biomes',
    colors: Object.values(biomes),
    labels: Object.keys(biomes),
    categories: true,
    data: biomeMap,
    dynamic: true,
  },
  {
    group: 'Vegetation',
    name: 'Tree suitability',
    colors: growth,
    labels: amount,
    data: (w) => w.maps.suitability,
  },
  {
    group: 'Vegetation',
    name: 'Tree probability',
    colors: growth,
    labels: amount,
    data: (w) => w.maps.treeChance,
    cells: true,
  },
  {
    group: 'Vegetation',
    name: 'Tree placement',
    colors: Object.values(species),
    labels: Object.keys(species),
    data: treeTypes,
    cells: true,
    categories: true,
  },
  {
    group: 'Vegetation',
    name: 'Forest floor tint',
    colors: growth,
    labels: amount,
    field: 'trees',
  },
  {
    group: 'Vegetation',
    name: 'Tree shadows',
    colors: growth,
    labels: ['Clear', 'Shadow'],
    field: 'texture(shadows,pos.xz/span).r',
  },
  { group: 'Terrain', name: 'Elevation', colors: terrain, labels: metres, field: 'level(t)/3500.' },
  {
    group: 'Terrain',
    name: 'Before erosion',
    colors: terrain,
    labels: metres,
    data: raster((w, i) => clamp(w.initial[i] / 3500)),
  },
  {
    group: 'Terrain',
    name: 'Erosion & deposition',
    colors: change,
    labels: ['−40 m', '0', '+40 m'],
    dynamic: true,
    data: raster((w, i) => clamp(0.5 + (w.h[i] - w.initial[i]) / 80)),
  },
  {
    group: 'Terrain',
    name: 'Runoff',
    colors: mask,
    labels: ['Dry', 'Converging flow'],
    field: 'flow',
  },
  {
    group: 'Terrain',
    name: 'Mountain mask',
    colors: mask,
    labels: ['Hills', 'Mountains'],
    data: (w) => w.maps.mountains,
  },
  {
    group: 'Terrain',
    name: 'Mountain height',
    colors: terrain,
    labels: metres,
    data: (w) => w.maps.alpine,
  },
  {
    group: 'Terrain',
    name: 'Ridge noise',
    colors: mask,
    labels: ['Low', 'High'],
    data: (w) => w.maps.ridges,
  },
  {
    group: 'Terrain',
    name: 'Valley mask',
    colors: mask,
    labels: ['Valley floor', 'Upland'],
    data: (w) => w.maps.valley,
  },
  {
    group: 'Terrain',
    name: 'Hill height',
    colors: terrain,
    labels: ['0 m', '500 m+'],
    data: (w) => w.maps.hills,
  },
  {
    group: 'Terrain',
    name: 'Desert height',
    colors: terrain,
    labels: ['0 m', '650 m+'],
    data: (w) => w.maps.desert,
  },
  {
    group: 'Terrain',
    name: 'Plateau noise',
    colors: mask,
    labels: ['Low', 'High'],
    data: (w) => w.maps.plateau,
  },
  {
    group: 'Terrain',
    name: 'Dune noise',
    colors: mask,
    labels: ['Low', 'High'],
    data: (w) => w.maps.dunes,
  },
  {
    group: 'Surface',
    name: 'Slope angle',
    colors: heat,
    labels: ['Flat', '45°', '90°'],
    field: 'acos(clamp(normal.y,0.,1.))*.63661977',
  },
  { group: 'Surface', name: 'Detail strength', colors: mask, labels: amount, field: 'climate.a' },
  {
    group: 'Surface',
    name: 'Fine relief noise',
    colors: mask,
    labels: ['Low', 'High'],
    field: '0.5+relief(p,0.,bedrock(pos.xz)).x/50.',
  },
  { group: 'Surface', name: 'Rock mask', colors: mask, labels: amount, field: 'stone' },
  {
    group: 'Surface',
    name: 'Snow cover',
    colors: ['#17233b', '#443495', '#158ede', '#5de4f2', '#fffaff'],
    labels: amount,
    field: 'snow',
  },
  { group: 'Surface', name: 'Sun exposure', colors: mask, labels: ['Shadow', 'Lit'], field: 't.b' },
  {
    group: 'Surface',
    name: 'Local relief',
    colors: mask,
    labels: ['Hollow', 'Crest'],
    field: 't.a',
  },
]

// Generate a uniform branch for each live field so the legend and shader
// cannot drift out of order when the selector changes.
export const overlayShader = layers
  .map((layer, i) => (layer.field ? `if(overlayIndex==${i + 1}) value=${layer.field};` : ''))
  .join('\n')

export function palette(layer: Layer) {
  return new Float32Array(
    layer.colors.flatMap((hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)),
  )
}
