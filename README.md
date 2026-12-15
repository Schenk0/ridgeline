# Ridgeline

Ridgeline is a browser flight simulator with a procedurally generated world. Follow a river through an alpine valley, practice landing at a mountain airfield, or pause over a ridge to see how rainfall carved the terrain below.

![A yellow bush plane following a winding river between forested slopes and rocky peaks in Ridgeline](docs/alpine-valley.jpg)

## Run locally

Use Node.js 24, pnpm 11 and a browser with WebGL 2 and hardware acceleration enabled.

```sh
git clone https://github.com/Schenk0/ridgeline.git
cd ridgeline
pnpm install --frozen-lockfile
pnpm dev
```

Open the local URL printed by Vite. To fly offline, run `pnpm build` and open **`dist/Ridgeline.html`** directly in your browser. The file includes the simulator, shaders and sound. It needs no server, map downloads or API keys.

## Explore a tectonic planet

Press **N** or click the globe in flight, on the local map or in God view. Drag to rotate, scroll or pinch to zoom, and click a spot to center it. **Explore → Fjord coast** finds a drowned glacial valley. Choose **Fly here** to start above it, **God view** to inspect the ground or **Set waypoint** to navigate there. The runway icon finds the nearest suitable airfield. Choose **Take off** to start on its runway.

The game opens on seed **458**. Use **Flight settings → Random seed → Generate terrain** for a new globe. Each planet has a radius of 320 km and a circumference of about 2,011 km. Mountains retain their full heights.

Choose **Moisture** on the globe to trace wet slopes and dry valleys. In the standalone planet explorer, press **M** and click land to compare precipitation with the water available to plants. **M** in flight still opens the local map.

Try **N → Explore → Frozen lake → Fly here** to practice an ice landing. Pale blue ice supports the wheels with reduced steering and braking grip. Dark open water between floes still ends the flight.

For the geology behind the flight, open `dist/Planet.html` after `pnpm build`, or visit `/planet.html` during development. This offline explorer uses the same planet for the same seed.

On seed **458**, scroll into the center of the globe to descend into an alpine valley. The camera tilts as you approach. Double-click anywhere on the globe to see the terrain there. Press **G** in the valley for eye level and drag to look around. Choose **Map** to stay overhead or **R** to return to orbit. [Read about the controls, model and sources](docs/planet.md).

## First flight

You start on the runway in an F-22 Raptor. Hold **Shift** to add power. When the prompt changes to **Pull back to take off**, hold **S** to lift the nose. Press **G** to retract the gear once airborne.

For a guided river flight, open **Flight settings**, choose **Bush plane** and **Alpine valley**, then click **Fly**. The guide follows a series of downstream bends, then maintains course over the terrain. Press **P** to toggle guidance. The guide steers toward a selected waypoint. Take manual control for sharp turns, steep terrain and landings.

| Action | Controls |
| --- | --- |
| Pitch down / up | W / S, ↑ / ↓ or Num 8 / 5 |
| Roll left / right | A / D, ← / → or Num 4 / 6 |
| Rudder left / right | Q / E or Num 7 / 9 |
| Increase / decrease throttle | Shift / Ctrl, = / − or Num + / − |
| Full throttle / cut throttle | Z / X |
| Air and wheel brakes | Hold B or Num 0 |
| Toggle jet landing gear | G |
| Restart in a bush plane, SR-71 Blackbird or F-22 Raptor | 1, 2 or 3 |
| Planet, local map, landing practice | N, M, L |
| Cycle through chase, horizon, tail, pilot and cinematic views | V |
| Look around, zoom in chase, horizon and tail views | Move the mouse, scroll |
| Toggle force vectors in external views | I |
| Hide instruments, toggle sound | H, T |
| Pause, restart | Space, R |

Press **V** once from chase to enter **Horizon**. The camera follows your flight path through turns and climbs while the horizon stays level. Look around with the mouse or the right stick. Let go and the camera eases back behind the plane.

**Num** means the numeric keypad. Tap **Z** or **X** to set the throttle to 100% or 0% instantly. Engine power still takes time to respond. At 0% the engine goes quiet, but you can still hear wind and rolling tires while moving.

On a touchscreen, drag to steer. With a gamepad, use the left stick to fly, the bumpers for rudder and the triggers for throttle.

## Read the flight instruments

The yellow wings stay fixed as the navball rolls and pitches. Blue is sky and brown is ground. The pitch ladder is marked every 15°. The compass above shows heading.

Airspeed is on the left, with its rate of change in m/s². On the right, **Above sea level** shows altitude relative to mean sea level (MSL). The arrow and vertical speed in m/s show how fast you’re climbing or descending.

**AGL** is your clearance above ground level. Fly level toward a ridge and AGL drops while vertical speed stays at zero.

The gold arc shows throttle. Drag across **THR** to set it, left for idle and right for full throttle.

Click the tyre or press **G** to toggle a jet’s landing gear. A bright white tyre means the gear is fully down or fixed. It stays dim while retracted or moving.

The white needle on the right tracks signed G along the aircraft’s up axis. Expect about +1 G in level flight, 0 G in free fall and negative G when a push-over lifts you out of the seat. The scale runs from −2 to +10 G. The number continues beyond the ends of the scale.

## Navigate to a waypoint

Press **M** and drag the map until the white circle is over your destination, or select an airport by its name or runway. Choose **Set waypoint** and press **M** to return to flight. Set another waypoint to replace it, or choose **Clear waypoint** on the map.

Turn toward the cyan arrow until the diamond appears on the compass. Center it over the yellow pointer to fly toward the waypoint. The readout shows the true bearing and great-circle distance to the point or airport center. The bearing can change during flight, especially near a pole. Within 10 km of an airport waypoint, both runway headings appear in runway number order. Line up with the runway and match the heading for your approach.

## Explore the terrain

Press **C** to pause the flight and open **God view**. Try **Explore → River valley**, then choose the **Erosion & deposition** overlay. Switch between **Before** and **After** to see where water cut into the valley and where sediment collected. Press **O** to hide the overlay or **[** and **]** to cycle through layers.

Drag to pan, scroll to zoom and right-drag to orbit. Press **C** again to resume. Generating terrain with a new seed or erosion setting restarts the flight.

## How it works

- [Geology](src/geology.ts), [seasonal winds and rainfall](src/orography.ts) and [drainage](src/drainage.ts) determine global terrain, moisture and river paths. [Airfields](src/planetSites.ts) occupy gentle dry sites with clear approaches.
- [Local terrain](src/planetTerrain.ts) samples the sphere into [rolling tiles](src/terrain.ts) around the aircraft. [God view](src/overlays.ts) shows local erosion and vegetation. Its before/after control applies to the local rainfall pass.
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

`pnpm fps` rebuilds the standalone game and flies the bush plane through Alpine valley on seed 458 at 1280×720 and device scale 1. After terrain loads, it warms up for 5 seconds and measures 20 seconds of guided flight. Use `pnpm fps --help` for options.

```sh
# Save the base game before editing, then compare both builds with the same runner.
pnpm build
cp dist/Ridgeline.html dist/base.html
# After editing
pnpm fps --html dist/base.html > dist/before.json
pnpm fps > dist/after.json
pnpm fps --aircraft raptor --seed 109 --viewport 1920x1080 --warmup 5 --duration 30
```

Compare repeated runs on the same machine with matching Chromium version, renderer, window mode and flight settings. Read these JSON fields together.

- `fps` counts completed frame intervals per elapsed second. The runner times browser animation frames with a WebGL scenery draw. It cannot verify physical display presentation.
- `frameMs.p95` is the interval that 95% of frames met or beat. Check `p99` and `max` for hitches the average hides.
- `sceneryFrames` counts frames at each terrain resolution. The game can keep FPS up by reducing scenery detail while leaving the aircraft and instruments sharp.

## Contributing

Submit all changes through a [pull request](AGENTS.md#pull-request-workflow). CI runs the tests and builds without deployment credentials. The run summary compares standalone HTML and gzip sizes with the PR base in bytes and percent. CI updates one comment per PR with the same comparison, except on fork and Dependabot PRs. The uncompressed file must fit within **500 KB (500,000 bytes)**.

When the owner merges into `main`, CI publishes the tested HTML to [Ridgeline](https://ridgeline.schenk.technology/) and verifies the live file.

Run `pnpm test` for the simulation and terrain tests and `pnpm build` for the TypeScript checks and standalone build. For a rendering change, include a screenshot and the terrain seed so others can compare the same view.

When [reporting a bug](https://github.com/Schenk0/ridgeline/issues/new), include your browser, aircraft, starting location and steps to reproduce it. For terrain issues, include the seed and coordinates shown in God view.
