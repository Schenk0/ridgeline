# How the planet takes shape

Open `dist/Planet.html` after `pnpm build`, or visit `/planet.html` on the local dev server. The explorer and the simulator use the same seeded planet. In `dist/Ridgeline.html`, press **M** to open the [3D flight map](../README.md#explore-a-tectonic-planet). The controls below describe the standalone explorer.

## Explore seed 458

- Scroll into the center of the globe or choose **Explore → Alpine valley**. Look north along the glacial trough, then use **Ground** to descend to the valley floor. Compare **Highest summit** with **Island arc** to see how ridges and volcanic vents shape the skyline.
- Choose **Explore → Meandering river**. Turn on **Sediment paths** to see how much material crossed each reach during erosion. At close zoom, arrows point downstream. Select **Erosion** to see where material settled.
- At **Fjord coast**, check **Show earlier terrain** and compare **After weathering** with **After ice**. Watch the sea enter the valley. Uncheck the box to see rivers and lakes.
- Choose **Explore → Frozen lake** for the ice at 72.157° S, 89.444° W. Switch to **Drainage** to see where streams enter the lake. In flight, press **M** and choose the same destination, then **Fly here**.
- Try **Dissected plateau**, **Limestone hills** and **Folded ridges**. Switch between **Bedrock** and **Roughness** to compare the underlying rock with the shape of the land.
- Compare **Wooded hills**, **Open plains** and **Dry steppe**. Read the height range across a 10 km disk. Zoom in to see where trees follow the river and where the forest extends across the slopes.
- Press **M** for **Moisture** and zoom out to compare both sides of a range. Green land has more water available to plants than orange land. Blue marks water and lighter blue marks surface ice.
- Choose **Explore → Dune field**. Rotate the camera across the crests to see the shorter, steeper side of each dune. In flight, press **M** and choose the same destination, then **Fly here**.
- Choose **Explore → Volcano** to look into the crater. The inspector shows the tectonic setting, the change in elevation from plate motion and the thickness of volcanic deposits. Press **0** for **Origins** and zoom out. Purple shows old collisions, orange shows present uplift and yellow shows volcanic deposits. In flight, select **Origins** from the planet layer menu.
- At **Island arc**, select **Show earlier terrain → Initial terrain**. Compare the height of the seabed with the final island. **Plates** shows the motion, **Uplift & sinking** the displacement and **Elevation** the result.

Drag or use the arrow keys to move. Scroll, pinch or press **+** and **−** to zoom. Click or tap to inspect a point, press **Esc** to clear it and use **1–9** and **0** to switch layers. **R** returns to the whole globe. The Explore menu finds examples in the generated data, so its choices vary with the seed.

**3D** is the default. Double-click a location to descend directly over it, or scroll to tilt gradually from orbit to the ground. **Map** keeps the camera overhead at every zoom level. **T** switches modes. From orbit, choosing **3D** takes you to the selected point or the center of the globe.

In the air, Shift-drag or right-drag to look around. The bottom controls turn left and right (**Q/E**), face north and look up or down (**W/S**). **Ground** or **G** switches between an aerial view and an eye about 2 m above the surface. Click the ground in the distance before descending to move there. At eye level, drag to look around and use the arrow keys to move. Over water the camera stays above the waterline.

**Surface** and **Elevation** show the same detailed geometry. The process maps, arrows, sediment paths and earlier stages return to an overhead view of the regional simulation. The inspector separates the local ground or water surface at a picked point from the height of the regional cell. The planet statistics refer to the regional grid.

## A snapshot of moving plates

[Procedural Tectonic Planets](https://doi.org/10.1111/cgf.13614) by Cortial and colleagues separates the evolution of coarse crust from the finer relief added later. Ridgeline uses that separation with a shortcut. It models one episode of continental assembly and a separate snapshot of present plate motion. Both use the same continental crust. The model skips the intervening drift. **Initial terrain** includes the older collisions and the valleys cut during assembly.

The [spherical grid](../src/sphere.ts) has six faces of 320 × 320 cells on a sphere with a 320 km radius. Each cell has a direction, an area in km² and neighbors across face boundaries. A seed generates 18 to 24 plates from a perturbed spherical Voronoi diagram. A separate 3D noise field supplies continental interiors, shelves and deep ocean. This gives a plate room to contain both kinds of crust, as [USGS describes for Earth](https://pubs.usgs.gov/bul/1595/report.pdf).

The [earlier collision model](../src/deformation.ts) divides the crust among 360 independently rotating fragments. This count sets the scale of the older ranges on the small globe. Only closing continental contacts can thicken the crust. The model spreads that extra rock across both sides of each contact. Longer contacts and faster convergence displace more rock. Resistant beds preserve more of the uplift. [Past collisions in the Appalachians](https://www.usgs.gov/geology-and-ecology-of-national-parks/geology-new-york-region) illustrate how ranges can survive far from present plate boundaries.

After the first quarter of the rise, the model routes water over the emerging relief. Established rivers can cut through the remaining uplift, as [antecedent streams do in Denali](https://www.nps.gov/places/dena-sanctuary-river.htm). The timing is a tuning choice. The generator never checks for nearby open plains when placing ranges. The runway and lowland shortcuts look for a view once the terrain is complete.

[Bird's plate boundary model](https://doi.org/10.1029/2001GC000252) uses relative motion at individual boundary segments. In [the generator](../src/geology.ts), each plate has an Euler rotation vector. At a point **p**, the cross product **ω × p** gives the tangent velocity. The difference between the two velocities splits into motion across and along the local boundary. A curved edge can switch from collision to sideways sliding along its length. Speeds are relative, with no years attached.

[Red Blob Games' spherical map experiment](https://www.redblobgames.com/x/1843-planet-generation/) illustrates how assigning full uplift to even weak convergence can surround plates with mountains. Here the cross-boundary speed controls the strength of the relief. The following profiles approximate the landforms in [NOAA's plate tectonics guide](https://www.noaa.gov/jetstream/tsunamis/tsunami-generation-earthquakes/jetstream-max-plate-tectonics-and-earthquakes).

| Contact | Terrain response |
| --- | --- |
| Two continents converge | Broad uplift across both margins with narrower folded peaks. |
| Oceanic crust meets a continent | The oceanic side sinks. A trench follows the contact and a range rises inland. |
| Two oceanic margins converge | A seeded density ranking picks the sinking side. Peaks on the other side can form an island chain. |
| Plates separate | A valley with raised shoulders on continental crust, a ridge on oceanic crust. |
| Plates slide along their boundary | The model adds no direct uplift for motion within 20° of the boundary direction. |

[Syracuse and Abers](https://doi.org/10.1029/2005GC001045) found the middle half of Earth's measured arc-to-trench distances between 180 and 275 km. Compressing horizontal distances by a factor of 20 suggests 9 to 14 km. The model starts with an arc 13 km behind the trench. Belt width and uplift vary along the contact, so islands cluster where volcanic activity is strongest. Elevations, widths and the response to speed are tuning choices for this small planet. **Surface** fades the deep seafloor. Switch to **Elevation** to trace submerged ridges and trenches.

The model estimates magma supply from convergence on the overriding side of subduction zones and extension at continental rifts. Melt can reach the [flanks of a rift](https://www.sciencedirect.com/science/article/pii/S1464343X25000573). Each strong local maximum can feed a vent, which draws from the surrounding area. A larger supply builds a taller, wider [volcanic cone](https://www.usgs.gov/programs/vhp/about-volcanoes). The deposits change drainage, weathering and ice flow. Some cones remain submerged. The cones are static. The model skips individual eruptions and magma transport. The raised rim and crater appear at local scale.

Where several sources of uplift overlap, the model gradually reduces additional uplift above 6,200 m toward a 7,500 m ceiling. This leaves space for local peaks below the flight sampler's 7,800 m limit. The first two heights are artistic choices.

## Why regions look different

The [USGS description of the Appalachians](https://www.usgs.gov/publications/structural-geometry-valley-and-ridge-and-plateaus-provinces) illustrates how neighboring regions can inherit very different structures. A folded sequence puts alternating hard and soft beds at the surface. Nearly level beds can preserve a plateau. Noise varies the thickness and strength of the layers. Earlier collisions determine which beds fold. The dominant unit appears on **Bedrock**, while rock strength varies continuously in the simulation.

- Soft sediment retains broad grades and a few metres of old floodplain relief. That small variation steers streams. Folding exposes different depths of a rock column. Beds vary in thickness and strength along a fold, so neighboring ridges can merge or fade.
- Rain attacks two families of fractures. A [resistant sandstone cap](https://www.nps.gov/articles/nps-geodiversity-atlas-colorado-national-monument-colorado.htm) protects the intervening plateau. Broad warping and traces of earlier wet periods give even dry plateaus some relief. [Limestone dissolution](https://www.usgs.gov/mission-areas/water-resources/science/karst-aquifers) widens the gaps and leaves isolated hills. The model omits underground drainage and caves.
- Arc volcanism can cover earlier beds. Strong uplift or deep glacial cuts can expose resistant crystalline rock. Along a continental rift, the depth and steep side change between [successive basins](https://www.usgs.gov/publications/comparative-sequence-stratigraphy-low-latitude-versus-high-latitude-lacustrine-rift).

## Seasonal winds and rainfall

The [climate model](../src/orography.ts) estimates two opposite seasons when generating the world. The tropical rain belt moves toward the warmer hemisphere. The subtropics tend to be dry and storms bring rain back to the middle latitudes. These patterns follow a simplified version of [Earth's prevailing winds](https://www.noaa.gov/jetstream/global/global-atmospheric-circulations). Summer heating draws moist air inland. Coast orientation approximates the warming and cooling effects of [ocean currents](https://oceanservice.noaa.gov/education/tutorial_currents/04currents2.html).

Air picks up water over oceans and lakes. It loses water as it rises over mountains, leaving less rain for the sheltered side. This approximates [orographic precipitation](https://journals.ametsoc.org/doi/abs/10.1175/1520-0469%282004%29061%3C1377%3AALTOOP%3E2.0.CO%3B2). Each season uses 32 wind steps on an 80 × 80 grid per globe face. Those choices limit generation cost. The seasons combine into one fixed climate for flight. The model skips individual storms and ocean circulation.

An initial precipitation estimate feeds weathering, glaciers and river erosion. The model runs again with the resulting terrain and lakes. **Precipitation** measures how much water falls. **Moisture** estimates how much is available for plants after accounting for heat and dry seasons. Both are relative indices from 0 to 1. Local riverbanks, shelter and slope further modify growing conditions. High-latitude lowlands can support tundra during the growing season even where water stays frozen.

## Ice, rivers and sediment

[Glaciers can deepen earlier river valleys into fjords](https://www.nps.gov/articles/ushapedvalleysfjordshangingvalleys.htm). The [ice pass](../src/landforms.ts) represents one cold period. Snow accumulates above a latitude-dependent snowline and melts below it. Ice spreads across downslope cells in proportion to their slope and converges in valleys. Large flows widen troughs and can scour below sea level near the coast. Scouring slows on gentle slopes and the valley floor retains some of its original grade. The [glacial terrain research](https://www.cs.purdue.edu/cgvlab/www/resources/papers/Cordonnier-ToG-2023-forming.pdf) models more of the dynamics. Here sea water spreads from basins deeper than 2,000 m across connected submerged cells. A shallow basin behind a sill can become a lake instead.

Seawater can reach the head of a fjord through cells that touch only at a corner. Averaging the two high banks into the middle of that crossing would build a ridge across the inlet. Flight and the globe instead follow the two submerged heights along the channel and blend back into the banks on either side. At those crossings, fine rock detail that could block the flow fades toward sea level. The effect ends 40 m above sea level.

[Drainage](../src/drainage.ts) uses [Priority-Flood](https://arxiv.org/abs/1511.04463) to find spillways. Each downhill path has a small, repeatable variation in resistance to represent obstacles below the grid resolution. This lets streams on similar slopes converge. Where two diagonal paths would cross, both drain to a shared downstream cell. A reverse pass accumulates catchment area and precipitation-weighted runoff separately. A [stream-power approximation](https://doi.org/10.1029/1999JB900120) uses the actual slope, rock strength and runoff to incise channels.

[Meander migration](https://doi.org/10.1130/G45608.1) depends on curvature upstream as well as at the bend. The [river model](../src/meanders.ts) estimates one lateral shift using that curvature, the two banks, runoff and grade. A steep wall confines a bend. In soft floodplains, erosion favors the outer bank and [sediment accumulates inside](https://pubs.usgs.gov/of/1999/of99-548/of99-548.pdf#page=49). Curves between shifted channel centers are interpolated for display. Routing stays on the cell graph.

Excavated river material travels downstream by volume. When slope decreases, a river can carry less. The excess can settle on low banks or in lakes. Deposits stop below the level that would block tributaries. The pass limits vertical incision to 300 m and deposits to 60 m per cell. These tuning choices prevent extreme changes in one step. Sediment that reaches the sea leaves the model. Ice and weathering losses are outside the river budget.

A final routing pass finds new outlets on the changed terrain. **Drainage** shows that final network. The model routes runoff through a lake to its outlet to count downstream flow. It draws and carves channels only where they enter or leave the lake and on land. A tributary descends along its regional course and levels off as the bed meets the lake or sea.

Lake arms use the same diagonal crossings as fjords. The bed and water depth share interpolation weights so their sum stays at lake level. At shallow crossings the terrain detail can lower the bed but cannot dam the channel. The effect fades out 40 m above the lake. Rocky shores allow up to 8 m of additional local scour to form coves. Both heights are visual estimates. At close range, a ridge between two lakes keeps their water levels separate. The distant mesh still approximates those shores.

**Sediment paths** follows the earlier network over visible land, showing rivers with at least 100 km² of catchment and 0.1 km³ transported in this pass. Those display thresholds keep the map readable. The inspector reports local thickness in metres and the volume that left the cell in km³. Volumes cover the entire modeled event. No duration or annual rate is implied.

### Surface ice

The [surface ice model](../src/ice.ts) uses the water surface elevation in metres plus 4,500 times the absolute sine of latitude cubed. The seed shifts the freezing line regionally and breaks its edge into smaller floes. The ground beneath a deep lake or ocean has no effect on freezing.

[Seawater freezes at a lower temperature than fresh water](https://oceanservice.noaa.gov/facts/oceanfreeze.html). As a proxy, the adjusted elevation needed for ice falls from 3,500 m at sea level to 3,200 m at 8 m above sea level and higher. These are tuning choices. Salinity and water temperature are not simulated.

Surface ice supports the wheels with [reduced grip](flight.md). It stays fixed year-round, including on rivers. Cracks are visual detail. The model skips thickness, breakup and drift, and keeps drainage and sediment transport running beneath the ice.

## Scale and limits

The four earlier terrain stages reconstruct heights from the same fields used in generation. They are ordered operations, with no measured geological ages. Surface colors reuse the same moisture field for comparison. **Roughness** measures the highest minus lowest visible elevation within 5 km of a land cell, including the surface of nearby water. Shading uses this range to keep texture subtle on plains.

## From orbit to the ground

The radius is roughly one twentieth of Earth's. Heights are in metres and keep their mountain-scale relief. In orbit the [globe](../src/globe.ts) draws a spherical mesh raised by terrain and lake heights. It uses depth to show the nearest slope even at the edge of the planet. The global cells are roughly 1–2 km across.

As the view narrows from 128 to 70 km across its longer side, the renderer blends in a [local mesh](../src/landscape.ts). It rebuilds only the visible neighborhood. The [camera](../src/planetCamera.ts) then tilts as you zoom closer. Scroll targets use an approximate ground plane, so a steep slope can move under the pointer. Double-clicking uses the visible terrain itself. The seed and 3D position on the sphere determine the fine features, including at the edges of the six faces.

The mesh samples 769 × 769 points at rest and 257 × 257 while moving. In perspective the outer rows spread out toward the horizon. At maximum zoom the overhead map covers 80 m along its longer side, about 11 cm per sample. The center of the tilted mesh then samples roughly every 28 cm. These are rendering choices for the offline viewer. They describe sampling density, not the accuracy of the geological model.

Slope steers successive bands of erosion detail. Narrow divides survive above the snowline. Exposed sandstone forms ledges, dissolution leaves limestone pinnacles and a crater forms at each volcanic vent. Roughness, ice and rock type control the strength of the detail, so open plains keep gentle grades. The [river surface](../src/riverSurface.ts) follows the regional network and its displaced bends. Estimated widths, smaller bends and interpolated water levels shape the channel and banks. Lakes and rivers still drain according to the regional grid. Local detail does not rerun flow, ice or sediment transport.

Strong migration on a slow, wide reach can leave a crescent of standing water on the opposite bank. The model estimates an old bend from the direction of migration. It keeps no timeline of former river courses. Low banks retain more moisture, with the extra water tapering off between 6 and 24 m above the river. These heights are artistic estimates for the transition to dry terraces.

The [connected dune ridges at Great Sand Dunes](https://www.nps.gov/grsa/learn/nature/dune-types.htm) illustrate how crests can join and split. In warm, dry basins, two sets of ridges cross at different angles. A seeded noise field bends the crests and breaks them into shorter arcs. A long ramp rises to each crest and a shorter slip face descends from it. The model adds up to 68 m of sand, an artistic limit for visibility from the air. Sand thins near lakes, cold uplands and rugged slopes. These are fixed landforms with no simulated sand transport.

At close range the shader interpolates heights at high precision before measuring the slope. This keeps small rounding steps in graphics hardware from appearing as parallel cliffs. The finest views add grass, stones and [trees](../src/groundCover.ts) according to local moisture, slope, elevation and temperature. From farther away, fewer crowns and shaded ground represent the same canopy. Flight places its own collidable trees, so individual trunks can differ between views.

## From the first landings to a trading city

![Migration map of seed 458 at generation 72, with newly reached land in yellow](migration.jpg)

On seed 458, choose **Trading port**. People first reach Himeles in generation 66. A settlement appears a generation later and grows to about 3,100 residents by generation 140. Once industry arrives it imports iron ore and coal, makes steel and grows to about 153,000 residents by generation 200. By generation 280 it has 1.22 million residents and another ten cities exceed 150,000. Select **Trade** to see its largest shipment in gold. Select **Minerals** to compare working mines with deposits still in the ground.

[Migration](../src/migration.ts) starts with a seeded draw of one to five origins where there is room. Water, fishing, warmth and gentle ground raise the odds. Migration travels faster down a valley than over a divide. A group can cross a dry plateau without founding a village. Short crossings under 10 km become possible in generation 85. The range increases to just under 50 km in generation 115 and to 230 km in generation 155. Islands can remain uninhabited. A large isolated branch can develop a related culture with its own sounds for place names.

[Settlements](../src/civilisation.ts) compete for nearby farmland. Warm, wet lowlands with river deposits feed more people. Agriculture spreads from generation 65. Residents move toward connected towns with room to grow. [Roads and sea lanes](../src/routes.ts) connect neighboring markets along cheap routes. By generation 160 regional centers compete for influence through this network. Freight and shared culture extend their reach. Mountain passes and river crossings can become frontiers. Old forts can survive a change of border when distant centers gain independence in generation 240. A regional town with at least 250 residents more than 78 km from all existing capitals can govern itself. Closer towns need at least 1,800 residents and high travel costs to break away.

From generation 175, survey parties can cross deep water and map remote territory beyond the settled markets. They cover about 20 km per generation on open ground and slow down on climbs. The first party to reach an outlying region establishes its claim. The modern map covers all dry land, including islands where no town was founded. This survey adds no farms, trade routes or residents.

[Trade](../src/trade.ts) matches buyers to available supplies by transport cost, including port handling and tariffs. Towns reserve grain for their own residents first. Rock type limits where iron ore, coal and copper can occur. A regional noise field approximates enrichment. From generation 175, mills need both iron ore and coal, and busy overland freight routes can earn a railway. Cargo amounts are relative loads. A train, truck or ship represents the leading cargo on its route.

Between generations 200 and 240, mechanization gradually increases the potential grain harvest at connected markets to 3.5 times its original level. Local labor still limits the harvest. Jobs in distribution and processing double for the same volume of freight and steel. Shortages slow growth in cities that cannot import enough food.

In flight, a [road survey](../src/roads.ts) finds a path between towns and junctions. An A* search compares distance, grade, water crossings and runway clearances. The search can turn back along a hillside. It runs in sections of up to four regional links on a grid with at most 155 m between samples along an axis. Those tuning limits bound the work as the flight chart moves. A steep climb can still win where all the alternatives cost more.

![The road around a hillside southeast of Susifan on seed 458](hill-road.jpg)

The survey rounds the bends and smooths the elevation profile. Crews cut through rises and raise embankments, blending the shoulders back into the hillside. Water crossings keep the waterway open. Trucks and trains follow the surveyed curves. The map shows the regional routes.

[City earthworks](../src/districts.ts) level each 96 m street block around the height of its center. Platforms step up the slope in 3 m increments with up to 8 m of cut or fill. These estimates let a hillside keep its overall shape. Intercity road grades take precedence over the blocks.

On steep coasts the harbour survey moves the quay seaward to reduce excavation behind the sheds. Small ports have workshops and offices on both sides of the gate. The approach follows the slope to an inland street, with a planned grade of at most 12%. If neither the nearest junction nor a gentler alternative works, the road ends at the gate. A level footing joins the apron to the quay, and the basin between piers is dredged to at least 8 m below sea level.

![The harbour approach at Tifa on seed 458](tifa-harbour.jpg)

![The cargo quay, cranes and warehouses at Himeles on seed 458](harbour.jpg)

![Farmsteads and woodland west of Himeles on seed 458](farms.jpg)

[NASA’s satellite photographs of farmland](https://science.nasa.gov/earth/earth-observatory/agricultural-patterns-6605/) inspired the mix of broad plots, narrow strips and irregular boundaries. Cultivation favors gently sloping, warm, moist ground. Woodland and rough grass break up the fields. Dirt lanes connect farmhouses, barns and storage sheds to nearby roads. These individual farmsteads are scenery. The trade model tracks grain by market.

[Airports](../src/planetSites.ts) compete for sites on the outskirts of towns, with demand from residents, government, ports and industry. The search stays on connected land in the same country and checks terrain on both approaches. A large hub can build a second runway if there is enough clear ground.

The dates, speeds and economic weights are gameplay estimates. The simulation computes first arrivals and the eventual market catchments once, then advances town populations through 280 generations. Both maps keep exact settlement counts and populations for each generation. Freight and working mines reflect the latest trade round, held every ten generations from generation 80 and again when industry begins. The country map shows the first political boundaries from generation 160 and the independence changes from generation 240. Flight uses the final snapshot. Traffic moves, but cargo stocks, politics and population stay fixed during a flight.

## Flying on the planet

The starting runway and the lowland shortcuts favor distant ranges that clear the curved horizon from low flight. The search samples nine directions ahead from 145 m above the ground. A broad skyline scores higher than one isolated peak. The runway search also favors water or woodland along the climb and penalizes steep terrain directly ahead.

The [flight chart](../src/chart.ts) stores an east, north and up frame on the sphere. Each physics step converts horizontal travel at altitude to a surface arc and carries the aircraft’s axes along it. Gravity and aerodynamic forces use the local vertical. The model omits planetary rotation and orbital mechanics. The map and compass convert to true north. The map stores targets as directions from the center of the planet, so crossing a pole or the date line preserves the route. The eleven terrain layers follow the terrain down to ground level. The seven civilisation layers use an overhead map. Switch to flight to see buildings and traffic. The inspector reports regional values, and the surface adds finer relief, channels and vegetation. The standalone explorer keeps the regional overview for diagnostic layers.

The [flight mesh](../src/planetTerrain.ts) uses 24 m samples around the aircraft, then 96 m samples for the surrounding region. Between 15 and 19.5 km it blends into regional elevation, water and two scales of finer relief. The horizon drops with altitude. The renderer fades scenery into haze up to 43 km beyond the sea horizon and stops at 205 km to bound drawing work.

The [forest model](../src/forest.ts) favors sheltered hollows and slopes facing the nearer pole. On warm, moist ground, neighboring crowns overlap and younger trees grow underneath. On drier ground, small variations in the site can separate groves with grassland. Temperature and water supply influence the mix of conifers and broadleaf trees, their height, color and crown shape.

In flight, the planting pass checks the four-by-four patch of heights that shapes the ground under each planting cell. It combines steepness in both directions with exposure to rock. Growth tapers from a score of 0.55 and stops at 0.90. These estimates leave space around cliffs even across tile edges. Individual ledges smaller than the terrain grid can still be steeper than the surrounding slope.

After 32 km the game starts preparing another local chart. At that distance the transverse scale error is about 0.17%. The old chart remains active until the new one has loaded around the moving aircraft and the landing gear is clear of the ground. Terrain sampling, tile erosion and trees can change slightly on the new grid. There may be a short hitch while the renderer uploads the new textures.

The flight mesh represents elevations from −250 to 7,800 m. The global simulation retains the deeper seabed. Away from headwaters the flight grid uses a minimum channel half-width of 21.6 m (0.9 grid cells) to keep narrow bends connected. Riverbanks taper into lakes and the sea. Airfields are spaced at least 11 km apart to keep the approaches clear. These are simulation and rendering choices.
