import { contact, rock, type Planet } from './geology.ts'

export const names = [
  'Plate interior', 'Continental collision', 'Coastal subduction', 'Island arc',
  'Continental rift', 'Spreading ridge', 'Transform fault', 'River mouth', 'Lake',
  'Open plains', 'Fjord coast', 'Dissected plateau', 'Dry steppe', 'Folded ridges', 'Limestone hills', 'Meandering river', 'Alpine valley', 'Highest summit', 'Wooded hills',
]
export const river = 7, lake = 8, plain = 9, fjord = 10, plateau = 11, steppe = 12, folds = 13, limestone = 14, meander = 15, alpine = 16, summit = 17, hills = 18

// Pick the middle of a broad plain, away from isolated flat spots on a
// mountain. The frontier starts at wet or rough cells on all six faces.
function plains(world: Planet) {
  const { height, lakeDepth, relief, grid: { neighbors } } = world
  const queue = new Int32Array(height.length)
  const width = new Int16Array(height.length).fill(-1)
  let tail = 0
  for (let i = 0; i < height.length; i++) {
    if (height[i] > 0 && !lakeDepth[i] && relief[i] < 60) continue
    width[i] = 0
    queue[tail++] = i
  }
  for (let k = 0; k < tail; k++) {
    const i = queue[k]
    for (let d = 0; d < 8; d++) {
      const j = neighbors[i * 8 + d]
      if (width[j] >= 0) continue
      width[j] = width[i] + 1
      queue[tail++] = j
    }
  }
  return width
}

export function landmarks(world: Planet, main: Int32Array) {
  const { height, base, kind, distance, flow, uplift, shear, lakeDepth, receiver } = world
  const { grid: { y, neighbors }, bedrock, ocean, relief, glacial, weathering, moisture } = world
  const width = plains(world)
  // Prefer sites in a cluster of outcrops over an isolated coastal cliff.
  function outcrop(i: number) {
    let count = 0
    for (let d = 0; d < 8; d++) {
      const j = neighbors[i * 8 + d]
      if (bedrock[i] === bedrock[j] && !lakeDepth[j] && height[j] > 0) count++
    }
    return count
  }
  const sites: number[] = new Array(names.length).fill(-1)
  const best = sites.map(() => 0)
  function consider(index: number, i: number, score: number) {
    if (score <= best[index]) return
    best[index] = score
    sites[index] = i
  }
  for (let i = 0; i < height.length; i++) {
    if (!ocean[i]) {
      if (!lakeDepth[i]) consider(summit, i, height[i])
      if (flow[i] > 140 && !lakeDepth[i] && receiver[i] === world.sedimentReceiver[i] && !ocean[receiver[i]]) {
        const { drift } = world
        const shift = Math.hypot(drift[3 * i], drift[3 * i + 1], drift[3 * i + 2])
        if (shift > 0.4 && Math.abs(y[i]) < 0.72 && moisture[i] > 0.25 && world.sedimentOut[i] >= 100 && world.sedimentCatchment[i] > 100) {
          // Look for alternating cut banks along a continuous channel.
          let bends = 0, j = i
          for (let k = 0; k < 12 && j >= 0 && !lakeDepth[j]; k++) {
            const b = receiver[j]
            if (b < 0 || main[b] !== j) break
            bends += Math.hypot(drift[3 * j] - drift[3 * b], drift[3 * j + 1] - drift[3 * b + 1],
              drift[3 * j + 2] - drift[3 * b + 2])
            j = b
          }
          consider(meander, i, bends * shift * Math.sqrt(flow[i]) / (1 + relief[i] / 400))
        }
      }
      if (ocean[receiver[i]]) consider(river, i, flow[i])
      consider(lake, i, lakeDepth[i] * Math.log1p(flow[i]))
    }
    if (width[i] >= 3 && Math.abs(y[i]) < 0.78) {
      if (moisture[i] > 0.34) consider(plain, i, width[i] * (1 - 4 * Math.abs(moisture[i] - 0.41)))
      if (moisture[i] > 0.12 && moisture[i] < 0.34 && Math.abs(y[i]) > 0.36) {
        consider(steppe, i, width[i] * (1 - Math.abs(moisture[i] - 0.23)))
      }
    }
    if (ocean[i] && glacial[i] > 200 && height[i] < -75 && height[i] + glacial[i] > 0) {
      // Prefer a drowned channel enclosed by two high walls.
      const wall = (d: number) => height[neighbors[i * 8 + d]]
      const sides = Math.max(Math.min(wall(0), wall(1)), Math.min(wall(2), wall(3)),
        Math.min(wall(4), wall(7)), Math.min(wall(5), wall(6)))
      if (sides > 150) consider(fjord, i, sides * Math.sqrt(-height[i] * glacial[i]))
    }
    if (height[i] > 0 && !lakeDepth[i] && Math.abs(uplift[i]) < 100 && !glacial[i]) {
      if (flow[i] > 80 && height[i] > 40 && height[i] < 700 && relief[i] > 220 && relief[i] < 680
          && moisture[i] > 0.57 && Math.abs(y[i]) < 0.72) {
        // Look for slopes close to the river on several sides.
        let rise = 0
        for (let d = 0; d < 8; d++) rise += Math.min(190, Math.max(0, height[neighbors[i * 8 + d]] - height[i]))
        consider(hills, i, Math.log(flow[i]) * moisture[i] * rise / (1 + Math.abs(relief[i] - 420) / 180))
      }
      if (bedrock[i] === rock.folded && Math.abs(y[i]) < 0.65 && relief[i] > 300) {
        consider(folds, i, outcrop(i) * height[i] / (1 + Math.abs(uplift[i])))
      }
      if (weathering[i] > 250 && (bedrock[i] === rock.sandstone || bedrock[i] === rock.limestone)) {
        consider(bedrock[i] === rock.sandstone ? plateau : limestone, i, weathering[i] * Math.min(850, relief[i]) * outcrop(i))
      }
    }
    const k = kind[i]
    if ((k === contact.collision || k === contact.subduction) && !lakeDepth[i] && Math.abs(y[i]) < .58
        && height[i] > 1700 && height[i] < 3300 && uplift[i] > 800) {
      consider(alpine, i, relief[i] * (1 + glacial[i] / 250) / (1 + Math.abs(height[i] - 2500) / 500))
    }
    if (k === contact.transform && distance[i] < 1.5) consider(k, i, shear[i])
    if (k === contact.rift && base[i] > 0) consider(k, i, -uplift[i])
    if (k === contact.ridge && base[i] < -2500 && height[i] < 0 && distance[i] < 2) consider(k, i, uplift[i])
    if (k === contact.arc && base[i] < -2500) consider(k, i, Math.min(height[i], uplift[i]))
    if (k === contact.collision || k === contact.subduction) consider(k, i, Math.min(height[i], uplift[i]))
  }
  return sites
}
