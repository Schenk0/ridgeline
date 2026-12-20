# Ridgeline

Ridgeline is a flight simulator that runs in your browser. Pick one of four planes and fly anywhere on a planet your computer builds from scratch.

**The whole game fits in one HTML file, about 143 KB.** That’s smaller than the first screenshot below.

**[Play in your browser](https://ridgeline.schenk.technology/)** or open [Ridgeline.html](Ridgeline.html) on GitHub and click **Download raw file** to play offline.

<p align="center">
  <img src="docs/summit-sunrise.jpg" width="100%" alt="An SR-71 Blackbird banking over snowy peaks as the sun rises above the curved horizon">
  <img src="docs/cloud-tops.jpg" width="49%" alt="An F-22 above the clouds beside a snowy peak">
  <img src="docs/digu-cockpit.jpg" width="49%" alt="The view from the bush plane cockpit on approach to the suspension bridge in Digu gorge">
</p>

Fly under a bridge, race through a fjord in a B-2, or try landing on a frozen lake. Change the time of day to watch the lights come on along the waterfront.

<p align="center">
  <img src="docs/himeles-dusk.jpg" width="100%" alt="Streetlights and apartment windows glowing beside the port of Himeles at dusk">
  <img src="docs/himeles-docks.jpg" width="49%" alt="A bush plane flying past high-rises, stacks of containers and cargo cranes in the same harbour by day">
  <img src="docs/fjord.jpg" width="49%" alt="A B-2 Spirit flying between the ice-covered walls of a fjord">
</p>

Press **M** to open the map. Zoom from the globe to a [city street](docs/map-kuvor.jpg), trace a shipment of steel back to the mill, or see how glaciers carved a valley. Choose **History** to watch settlements grow into cities over [280 generations](docs/migration.jpg).

Want a different world? Open **Flight settings**, click **Random seed**, then **Generate terrain**. You’ll get new mountains, rivers, countries and trade routes.

## First flight

Press **Enter** to start in the F-22. Hold **Shift** to speed up. At about **270 km/h**, hold **S** to lift the nose. Once airborne, press **G** to raise the landing gear.

To skip takeoff, open **Flight settings** on the runway. Pick **Bush plane** and **Forest pass** for a [flight along the river](docs/forest-flight.jpg), or **SR-71 Blackbird** and **Desert mesas** to [fly over the dunes](docs/desert-flight.jpg). Click **Fly**.

Use **A** and **D** to bank left and right, **V** to change the view and **M** to open the map.

<details>
<summary>Flight controls and camera views</summary>

Choose a plane with **1–4** or click its name, then press **Enter** or tap **Fly**. You can choose **Fly** while the runway loads. The lights on the globe show how towns grew over time. Open **Settings & controls** to adjust audio or check the flight controls.

| Action | Controls |
| --- | --- |
| Pitch down / up | W / S, ↑ / ↓ or Num 8 / 5 |
| Roll left / right | A / D, ← / → or Num 4 / 6 |
| Rudder left / right | Q / E or Num 7 / 9 |
| Increase / decrease throttle | Shift / Ctrl, = / − or Num + / − |
| Full throttle / cut throttle | Z / X |
| Air and wheel brakes | Hold B or Num 0 |
| Toggle jet landing gear | G |
| Restart in a bush plane, SR-71 Blackbird, F-22 Raptor or B-2 Spirit | 1, 2, 3 or 4 |
| Flight map | M |
| Cycle through chase, horizon, tail, pilot and cinematic views | V |
| Orbit in any exterior view | Mouse or right stick |
| Look around in pilot view | Mouse |
| Zoom in chase, horizon and tail views | Scroll |
| Toggle force vectors in external views | I |
| Hide instruments, toggle sound | H, T |
| Pause, restart | Space, R |

Press **V** once from chase to enter **Horizon**. The camera follows your flight path through turns and climbs while the horizon stays level. Press **V** three times from chase for the [pilot view](docs/flight.md#cockpits), then once more for cinematic view. [Cinematic view](docs/cinematic.jpg) alternates flybys with moving side and overhead shots.

You can circle the plane continuously in any exterior view. Let go to ease back behind the plane. In cinematic view the camera continues around from your last angle before the next automatic shot.

**Num** means the numeric keypad. Tap **Z** or **X** to set the throttle to 100% or 0% instantly. Engine power still takes time to respond. At 0% the engine goes quiet, but you can still hear wind and rolling tires while moving.

On a touchscreen, drag to steer. With a gamepad, use the left stick to fly, the bumpers for rudder and the triggers for throttle.

</details>

<details>
<summary>Instruments and navigation</summary>

## Read the flight instruments

The yellow wings stay fixed as the navball rolls and pitches. Blue is sky and brown is ground. The pitch ladder is marked every 15°. Its numbers pass behind the wings.

Follow the white horizon line for compass headings every 30°. The compass at the top of the screen shows your exact heading.

![Compass headings along the navball horizon over the alpine valley on seed 458](docs/navball.png)

Airspeed is on the left, with its rate of change in m/s². On the right, **Above sea level** shows altitude relative to mean sea level (MSL). The arrow and vertical speed in m/s show how fast you’re climbing or descending.

**AGL** is your clearance above ground level. Fly level toward a ridge and AGL drops while vertical speed stays at zero.

The gold arc shows throttle. Drag across **THR** to set it, left for idle and right for full throttle.

Click the tyre or press **G** to toggle a jet’s landing gear. A bright white tyre means the gear is fully down or fixed. It stays dim while retracted or moving.

The white needle on the right tracks signed G along the aircraft’s up axis. Expect about +1 G in level flight, 0 G in free fall and negative G when a push-over lifts you out of the seat. The scale runs from −2 to +10 G. The number continues beyond the ends of the scale.

## Navigate to a waypoint

Press **M** and center the white circle on your destination. Choose **Set waypoint** to return to flight. Set another waypoint to replace it, or choose **Clear waypoint** on the map. The runway button centers the nearest suitable airfield. Choose **Take off** to start there. **Flight settings → Landing practice** places you on final approach near your aircraft. You control the landing.

Turn toward the cyan arrow until the diamond appears on the compass. Center it over the yellow pointer to fly toward the waypoint. The readout shows the true bearing and great-circle distance to the point or airport center. The bearing can change during flight, especially near a pole. Within 10 km of an airport waypoint, both runway headings appear in runway number order. Line up with the runway and match the heading for your approach.

</details>

<details>
<summary>Sunrise, night flying and weather</summary>

## Fly through sunrise

On seed **458**, stay on the starting runway and drag **Flight settings → Local solar time** to **06:13**. The sun rises over the ridge ahead. Try **60×** under **Day/night speed** and close settings to watch the shadows move. At midnight, press **V** three times from chase to see the stars through the canopy.

![Sunrise on the starting runway on seed 458 at 06:13](docs/sunrise.jpg)

The game starts at 15:30 near the March equinox. A day lasts 24 hours on average. Changing day/night speed leaves flight physics alone. Pausing, opening settings or using the map stops the clock.

Press **M → Globe** on the **Surface** layer to find the sunset line. The map shows local solar time at its center. **Fly here** keeps the planet clock running from the same instant, so flying to the opposite side changes local time by 12 hours. Choosing a different start in Flight settings keeps the selected local time.

![Stars and runway lights from the pilot seat at midnight on seed 458](docs/night-flight.jpg)

## Fly through weather

On a fresh start with seed **458**, set **Local solar time** to **12:00** on the runway to see rain. Climb through the grey cloud base and watch for breaks in the layer. The highest cloud tops are below 5,000 m above sea level.

Clouds drift with the planet clock. Changing the time moves the weather, and increasing **Day/night speed** moves it faster. Wet regions favour thicker banks. Heavy clouds bring showers that turn to snow in colder air at high altitude or near the poles. Weather affects visibility and lighting only.

</details>

<details>
<summary>Explore the map, cities and airfields</summary>

## Explore a tectonic planet

Press **M** to pause flight and open the map above your aircraft. Choose **Globe** to see the whole planet. Drag to rotate, click a location to center it and scroll or pinch to zoom. Double-click to zoom in. The map stays north-up on the same globe down to individual streets. **Home** returns to the aircraft. Press **M** again or **Esc** to resume flight.

The **Surface** map shows present-day towns, roads and airports as soon as it opens. Select a dot or its name to centre the map. Zoom in to see streets, buildings, hospitals and harbours. At street level you can follow [footpaths past garden plots, fountains and market stalls in Kuvor](docs/map-kuvor.jpg). Try **Explore → Largest city** and follow the avenues inland from the port. After sunset, [streetlights and lit buildings](docs/map-detail.jpg) follow local time.

![Himeles and its harbour on the Surface map, seed 458](docs/map-himeles.jpg)

The game opens on seed **458**. Use **Flight settings → Random seed → Generate terrain** for a new globe. Each planet has a radius of 320 km and a circumference of about 2,011 km. Mountains retain their full heights.

Try **M → Explore → Frozen lake → Fly here** to practice an ice landing. Pale blue ice supports the wheels with reduced steering and braking grip. Dark open water between floes still ends the flight.

On seed **458**, open **M → Explore → Icebergs** to see floating ice near the edge of the pack. Icebergs stay in place during flight. Choose **Glacier** to follow a tongue of ice from its snowy catchment. Compare **Polar port** at Kimener on the tundra with **Snowy settlement** at Fofidor on permanent snow. Explore only lists features found on that planet.

![A bush plane flying over broken pack ice on seed 458](docs/polar-ice.jpg)

For a separate geology lab with time stages and plate motion, open `dist/Planet.html` after `pnpm build`, or visit `/planet.html` during development. It uses the same planet for the same seed. [Read about its controls, model and sources](docs/planet.md).

## Follow a shipment

On seed **458**, open **M → Explore → Trading port** to see [Himeles on the **Trade** layer](docs/trade-map.jpg). Expand **Local history and economy**. The gold line follows steel from Vizus to Himeles. Follow it back to the mill, or choose **Fly here** to start 5.2 km south of the city center, heading toward the port.

Choose **Explore → Mining town** to see the **Minerals** layer. In flight, freighters show the main cargo on each sea lane in the same colours as trains and trucks. Look for grain, iron ore or coal in open holds, strapped bundles of timber, and copper or steel in containers. Ferries, tankers and tugs are background traffic.

![A bush plane over the outskirts of Himeles on seed 458](docs/himeles.jpg)

To compare the [daytime approach](docs/himeles-approach.jpg) with the city at night, set **Flight settings → Local solar time** to midnight after choosing **Fly here**. Look for the [lit windows along the skyline](docs/himeles-skyline.jpg). As you pass over the city, look down to see the [pools of light on the pavement and warmer roofs near downtown](docs/himeles-overhead.jpg). A white headlight, a string of wagon lights and a red tail light mark a moving freight train.

![Himeles and surrounding towns at midnight from 17 km south on seed 458](docs/himeles-night.jpg)

Choose **M → History** to center the globe on the first human origin. Press play or drag the slider through 280 generations. Compare generation 200 with today to see the growth of the big industrial cities. Switch between **Migration**, **Cultures**, **Countries**, **Trade**, **Fertility** and **Minerals** to compare the same generation. **Today** returns to the final generation. **Aviation** and flight always use the present day.

The same slider is available under **Civilisation** in `dist/Planet.html`.

## Follow the railway

On seed **458**, zoom in on the **Surface** map southwest of Laziman. The rail depot at **5.158° N, 172.148° E** has a siding, a loading platform and a road into the yard. Set a waypoint or choose **Fly here**. Follow the main line northeast to the goods station at **5.319° N, 172.250° E**. Watch the train brake alongside the platform, wait eight seconds and head back toward Milamir. At night the headlight and tail light swap ends.

![Himeles crossing and Laziman freight platforms before and after the street connections](docs/rail-connections.jpg)

The truss bridge at **3.950° N, 170.962° E** carries an avenue across the inlet at Himeles. For a shorter crossing between two promenades, follow the [riverbanks](docs/himeles-river.jpg) west of the centre to **3.836° N, 170.243° E**. Watch your clearance over the crossbeams.

Fly east from Laziman to the **Open pit** at **5.487° N, 173.749° E**. The coal seam continues outside town. The [site planner](src/infrastructure.ts) looks for the same mineral in the same country, with a dry approach from a regional road. These pits represent existing production in the trade ledger.

## Fly the Digu gorge

On seed **458**, set a waypoint at **42.778° S, 53.672° E** between Digu and Gukul. The suspension bridge crosses the gorge in a single 370 m span. Follow the river to fly under the middle of the deck, about 80 m above the water. The towers, cables and deck have collision geometry.

![The Digu–Gukul road suspended between the two rims](docs/digu-gorge.jpg)

## Fly from a military base

Look for **AFB** on the map. On seed **458**, center **AFB UW58** at **15.120° N, 161.834° E** and choose **Take off** or **Set waypoint**. Its 2,800 m runway can handle all three jets.

![Hangars, tower and taxiway at AFB UW58](docs/air-base.jpg)

Capitals and frontier forts can support a [small outpost](docs/outpost.jpg), a garrison or a [large headquarters](docs/headquarters.jpg). More populous and industrial countries can build larger bases. An air base also needs room for a level runway and clear approaches after civilian airports have claimed their sites. The marked helicopter pads at ground bases are landmarks only.

## Watch the airport traffic

On seed **458**, stay parked on the starting runway at PA94. An airliner passes overhead on final and another rolls down the parallel runway. Traffic follows the flight clock and pauses with the game. Other aircraft are scenery and can pass through yours.

![Airliner arriving at PA94 on seed 458](docs/arrival.jpg)

Open **M → Explore → Airport hub**. Center either strip and choose **Take off left** or **Take off right**. **Set waypoint** also remembers which runway you picked. On the **Aviation** layer, expand **Local history and economy** at an airport to see its scheduled connections.

Press **1** for the bush plane, then choose **M → Explore → Dirt strip → Take off**. At XP78, move **Flight settings → Local solar time** to **14:00** to see the white markers at the ends of the unlit 700 m strip. The Raptor needs 1,200 m for runway starts and landing practice. The Blackbird and Spirit need 1,600 m. Switching to a jet on a shorter strip moves you to the nearest suitable airport.

![Bush plane at XP78 on seed 458 at 14:00 local time](docs/dirt-strip.jpg)

## Explore the terrain

On the map, open **How this region formed**. Click the ground to read the generation cell under the center of the view. Try these locations on seed **458**.

- **Explore → Volcano** and **Origins** separate plate uplift from volcanic deposits. Compare with **Erosion** to see how much material ice, water and weathering removed.
- **Explore → Meandering river** and **Drainage** show where tributaries join. **Follow downstream** steps along the drainage grid. The catchment is the upstream area that feeds the channel.
- **Explore → Dune field** and **Moisture** show how much of the seasonal rainfall is available to plants. Switch to **Surface** to see the dunes.

Readings describe the region. Fine ground detail and individual trees can differ between map and flight. In flight, press **O** to toggle local terrain overlays and **[** or **]** to cycle through them.

</details>

<details>
<summary>Run locally and inspect the world</summary>

## Run locally

Use Node.js 24, pnpm 11 and a current browser with WebGL 2 and hardware acceleration enabled.

```sh
git clone https://github.com/Schenk0/ridgeline.git
cd ridgeline
pnpm install --frozen-lockfile
pnpm dev
```

Open the local URL printed by Vite. The game and development pages live in `src/`. Run `pnpm build` to refresh both `Ridgeline.html` and `dist/Ridgeline.html`. Commit the root copy whenever it changes. CI checks that it matches the build.

A worker unpacks the game module once at startup. The HTML stores the module as printable Windows-1252 characters. Share the file as an attachment to preserve its bytes. If hosting it yourself, use `Content-Type: text/html; charset=windows-1252` or leave the charset to the file’s own declaration.

## Inspect the boats

Open `dist/Boats.html` after `pnpm build`, or visit `/boats.html` during development. Pick a container ship, bulk carrier, timber ship, tanker, car ferry or tugboat. Drag to orbit and scroll or pinch to zoom. [**Fleet**](docs/cargo-fleet.jpg) shows all six models together at the same scale, with the hulls cut off at the waterline.

## Inspect the buildings

Open `dist/Buildings.html` after `pnpm build`, or visit `/buildings.html` during development. Orbit a sample downtown district, step through the high-rise variants or select **Fort** to see the [gatehouse, keep and battlements](docs/sini-fort.jpg). Switch between day, dusk and night. Choose a viewing distance or zoom continuously to check how the windows and trim resolve. The room uses the flight models on level ground.

## Inspect a city

Open `dist/Cities.html` after `pnpm build`, or visit `/cities.html` during development. The overhead map opens on the largest city. On seed **458**, follow the avenues from Himeles harbour across the river, inspect the hillside terraces in Susifan or open `/cities.html?city=558365` to see the four approaches to Meha. Drag to pan, scroll or pinch to zoom, and use the fit button to return to the city.

![Meha on seed 458 with shopfronts along the promenade and a container terminal](docs/cities.jpg)

Choose a district in the key to highlight its blocks. **Streets** isolates the road network and shows junction counts. **Height** shows the skyline by building height. **Ground** shows the graded terrain. Point at or tap a block to read its planned terrace and the finished elevation. A building shows its height instead. The population graph runs from founding to the present. The map shows present-day development.

Zoom into **Districts** to follow pavements through gaps between buildings to parks, sports courts and market squares. The [neighbourhood planner](src/neighbourhood.ts) fits hedged gardens behind houses where there is room. Each [foundation](src/foundations.ts) levels the building footprint and blends back into the hillside. Neighbouring lots can sit on different steps. Trees and buildings have collision in flight. Benches, market stalls and other small details are scenery.

![Flight above Meha on seed 458 showing hedged gardens, a sports court and market stalls](docs/courtyards.jpg)

Select **Waterfront** to follow the [promenade](src/waterfront.ts) along a coast, river or lake. Paths connect it to local streets. Larger populations and denser neighbourhoods support more shops. Broad banks can fit a second row of buildings behind the shops. Narrow strips get planting and seats. Public piers need open water, and cliffs or inaccessible banks can interrupt the walk.

On seed **458**, open `/cities.html?city=401319` to see Fefape’s harbour. Sea freight and industry determine the scale of the port. Ships use the channel between the piers. Spare land beside warehouses can hold storage tanks, container stacks or marked lorry bays. Parked lorries are scenery. The layout reflects the existing economy and creates no additional trade.

![Fefape on seed 458 with loading yards beside the promenade and a cargo terminal](docs/loading-yard.jpg)

The [city planner](src/cityPlan.ts) joins local streets to the regional freight network, follows gentle slopes and reserves space for ports, airfields and existing works. The [street mesh](src/cityMesh.ts) pairs neighbouring triangles, divides each face into four-sided blocks and nudges shared corners toward right angles. The planner routes avenues across the resulting neighbourhoods. Wave function collapse selects the smaller streets, keeping exits consistent at both ends. Regional roads meet the first nearby junction on the approach. Trucks can follow existing streets to an avenue. Rail approaches leave the junction clear for a footpath, with platforms, sheds and a loading road where dry land permits. A second pass assigns districts, starting with the blocks that have the fewest options. Population, freight, industrial activity, road access and water affect the choices. Neighbors rule out incompatible uses. Flight and the overhead map share the resulting streets, building footprints, terraces and bridge decks. Counts describe planned blocks. Individual lots can stay vacant where the ground is too steep or wet.

</details>

<details>
<summary>How it works, performance and contributing</summary>

## How it works

- [Geology](src/geology.ts), [seasonal winds and rainfall](src/orography.ts) and [drainage](src/drainage.ts) determine global terrain, moisture and river paths. [Airfields](src/planetSites.ts) occupy gentle dry sites with clear approaches.
- [Local terrain](src/planetTerrain.ts) samples the sphere into [rolling tiles](src/terrain.ts) around the aircraft. [Flight overlays](src/overlays.ts) show local erosion and vegetation.
- The [solar model](src/solar.ts) keeps flight coordinates fixed to the planet. It uses a circular orbit and [Earth’s axial tilt](https://science.nasa.gov/earth/facts/). The [procedural stars](src/sky.ts) make one more turn per year than the sun.
- [Navigation](src/chart.ts) transports the aircraft’s local axes over the globe. New terrain charts load during flight. Small gullies and individual trees can shift as the grid changes.
- The [WebGL 2 renderer](src/renderer.ts) draws a detailed mesh near the camera and coarser terrain toward the horizon. The [shaders](src/shaders.ts) add rock, snow, vegetation and water.
- The [flight model](docs/flight.md) uses moving control surfaces, airspeed and angle of attack to calculate how each aircraft turns, climbs and stalls. [Collision checks](src/landing.ts) track the wheels and airframe against the terrain and obstacles.
- [Web Audio](src/audio.ts) mixes [procedural sounds](src/sounds.ts) made from sine waves and filtered noise. The browser generates them once, then varies pitch, volume and stereo position with the flight. No audio files are needed.

## Measure flight performance

Install Chromium once after `pnpm install`, then run the benchmark from the repository root.

```sh
pnpm exec playwright install chromium --no-shell
pnpm fps
```

On Linux, use `pnpm exec playwright install --with-deps chromium --no-shell` if Chromium needs system libraries. Headless Linux uses Vulkan. Use `--headed` to run in a visible window and keep it in front. The runner rejects known software renderers unless you request `--software` for a SwiftShader smoke test.

`pnpm fps` builds `dist/Benchmark.html` with a test-only controller and flies the bush plane through Alpine valley on seed 458 at 1280×720 and device scale 1. After terrain loads, it warms up for 5 seconds and measures 20 seconds of guided flight. The controller and route are excluded from the published game. Use `pnpm fps --help` for options.

```sh
# Save the benchmark before editing, then compare both builds with the same runner.
node build.mjs --benchmark
cp dist/Benchmark.html dist/base.html
# After editing
pnpm fps --html dist/base.html > dist/before.json
pnpm fps > dist/after.json
pnpm fps --aircraft raptor --seed 109 --viewport 1920x1080 --warmup 5 --duration 30

# Fly over Himeles and through a regional chart change.
pnpm fps --route city --aircraft blackbird --seed 458 --warmup 2 --duration 62
```

The city route starts 5.2 km south of the largest city, already 30 km from the chart origin. The aircraft flies straight ahead with terrain following. At 32 km the game starts preparing the next chart. Keep the warmup short to capture that crossing. Check `chartSwapsMs` for the times when a new chart actually took over. Use a benchmark built with city support for this route.

Compare repeated runs on the same machine with matching Chromium version, renderer, window mode and flight settings. Read these JSON fields together.

- `fps` counts completed frame intervals per elapsed second. The runner times browser animation frames with a WebGL scenery draw. It cannot verify physical display presentation.
- `frameMs.p95` is the interval that 95% of frames met or beat. Check `p99` and `max` for hitches the average hides.
- `longest` lists the five longest intervals with their start times in the sample. New benchmark builds include distance from the chart origin (`km`) and wall time spent on tile streaming, chart work, simulation and rendering at the start of each interval. Render time includes command submission. GPU execution can continue after the callback returns.
- `sceneryFrames` counts frames at each terrain resolution. The game can keep FPS up by reducing scenery detail while leaving the aircraft and instruments sharp.

## Contributing

Submit all changes through a [pull request](AGENTS.md#pull-request-workflow). CI runs the tests and builds without deployment credentials. The run summary compares standalone HTML and gzip sizes with the PR base in bytes and percent. CI updates one comment per PR with the same comparison, except on fork and Dependabot PRs.

The uncompressed `dist/Ridgeline.html` may grow by **at most 10%** over the PR base and must stay within **500 KB (500,000 bytes)**. Gzip is informational. For a major overhaul, a maintainer can add the `size-override` PR label to waive the 10% limit. Adding or removing the label reruns CI. The 500 KB cap always applies.

When the owner merges into `main`, CI publishes the tested HTML to [Ridgeline](https://ridgeline.schenk.technology/) and verifies the live file.

Run `pnpm test` for the simulation and terrain tests and `pnpm build` for the TypeScript checks and standalone build. For a rendering change, include a screenshot and the terrain seed so others can compare the same view.

When [reporting a bug](https://github.com/Schenk0/ridgeline/issues/new), include your browser, aircraft, starting location and steps to reproduce it. For terrain issues, include the seed and coordinates shown on the map.

</details>
