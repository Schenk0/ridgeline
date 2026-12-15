# How the planet takes shape

Open `dist/Planet.html` after `pnpm build`, or visit `/planet.html` on the local dev server. The explorer uses an independent spherical terrain model. The aircraft still fly over Ridgeline's existing terrain.

## Follow an island from the seafloor

1. On seed **458**, choose **Explore → Island arc**. A ring marks a summit on the upper plate. The red line follows a converging boundary.
2. Check **Show initial terrain**. The islands disappear, leaving the same point about 4 km below sea level. Uncheck it to see the result of tectonic uplift and erosion.
3. Switch to **Plates** to see how the two plates move. **Uplift & sinking** shows the deepening trench alongside the rising arc. **Elevation** shows which peaks reached the surface.
4. Choose **Explore → River mouth**. Follow the bright channels inland and select a point to see the area draining through it. **R** returns to the whole globe.

Drag or use the arrow keys to rotate. Scroll, pinch or press **+** and **−** to zoom. Click or tap to inspect a cell, press **Esc** to clear it and use **1–6** to switch layers. Enter a numeric seed to reproduce a globe. The Explore menu finds examples in that seed's data, so its choices vary with the planet.

## A snapshot of moving plates

[Procedural Tectonic Planets](https://doi.org/10.1111/cgf.13614) by Cortial and colleagues separates the evolution of coarse crust from the finer relief added later. Ridgeline uses that separation with a shortcut. It generates an inherited crust, assigns plate velocities and estimates the topography those motions could produce. It skips the history of drifting continents. The initial terrain is a comparison with the same crust and no active deformation or river erosion.

The [spherical grid](../src/sphere.ts) has six faces of 320 × 320 cells on a sphere with a 320 km radius. Each cell has a direction, an area in km² and neighbors across face boundaries. A seed generates 18 to 24 plates from a perturbed spherical Voronoi diagram. A separate 3D noise field supplies continental interiors, shelves and deep ocean. This gives a plate room to contain both kinds of crust, as [USGS describes for Earth](https://pubs.usgs.gov/bul/1595/report.pdf).

[Bird's plate boundary model](https://doi.org/10.1029/2001GC000252) uses relative motion at individual boundary segments. In [the generator](../src/geology.ts), each plate has an Euler rotation vector. At a point **p**, the cross product **ω × p** gives the tangent velocity. The difference between the two velocities splits into motion across and along the local boundary. A curved edge can switch from collision to sideways sliding along its length. Speeds are relative, with no years attached.

[Red Blob Games' spherical map experiment](https://www.redblobgames.com/x/1843-planet-generation/) illustrates how assigning full uplift to even weak convergence can surround plates with mountains. Here the cross-boundary speed controls the strength of the relief. The following profiles approximate the landforms in [NOAA's plate tectonics guide](https://www.noaa.gov/jetstream/tsunamis/tsunami-generation-earthquakes/jetstream-max-plate-tectonics-and-earthquakes).

| Contact | Terrain response |
| --- | --- |
| Two continents converge | Broad uplift across both margins with narrower folded peaks. |
| Oceanic crust meets a continent | The oceanic side sinks. A trench follows the contact and a range rises inland. |
| Two oceanic margins converge | A seeded density ranking picks the sinking side. Peaks on the other side can form an island chain. |
| Plates separate | A valley with raised shoulders on continental crust, a ridge on oceanic crust. |
| Plates slide along their boundary | The model adds no direct uplift for motion within 20° of the boundary direction. |

[Syracuse and Abers](https://doi.org/10.1029/2005GC001045) found the middle half of Earth's measured arc-to-trench distances between 180 and 275 km. Compressing horizontal distances by a factor of 20 suggests 9 to 14 km. The model centers arcs 13 km behind the trench. Elevations, widths and the response to speed are tuning choices for this small planet.

## Water and relief

[Drainage](../src/drainage.ts) starts from sea level and follows [Priority-Flood](https://arxiv.org/abs/1511.04463) inland, recording a downstream neighbor even in depressions. A reverse pass accumulates each cell's actual contributing area. A single incision pass uses slope and the square root of that area, inspired by [Whipple and Tucker's stream-power model](https://doi.org/10.1029/1999JB900120). Cuts stop at 300 m per cell, a visual safeguard for this coarse grid. Depressions retain water to their outlet level. All land receives equal runoff.

The inspector reads the nearest model cell. The renderer interpolates heights and adds fine texture for shading. Latitude, elevation and a seeded moisture field color the surface. The colors are illustrative. This version has no atmospheric circulation, sediment transport, measured geological ages or high-resolution terrain for landings.
