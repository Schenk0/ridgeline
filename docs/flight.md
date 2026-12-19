# Flight model

A pull on the stick raises the elevator or the corresponding trailing edges. The resulting pitching moment turns the nose. The velocity takes longer to change, so the angle between the wing and the airflow increases. Beyond the wing's critical angle, flow separates, lift falls and drag increases. You can stall in a fast pull or descend with the nose above the horizon.

## Manual handling

Tap **W** or **S** to make a small correction. Hold to keep rotating. Releasing the key damps rotation while the flight path catches up. The nose can keep moving briefly, especially on the Blackbird. Releasing the roll control lets the plane settle into its bank. The rudder points the nose into a turn, then the nose settles into the new direction of travel.

### Calibration

We recorded short inputs in GTA V Legacy 1.0.3889.0 in offline Story Mode. Each plane flew pitch, roll and yaw maneuvers in both directions for nominal holds of 100, 250, 500 and 1,000 ms, plus a short pitch check. We measured rotation, direction of travel and speed before, during and after each input. Ridgeline uses its own surface and force model with per-plane response rates fitted to those observations.

The Cub follows the Mammatus and the Raptor follows the P-996 Lazer. The Blackbird uses the Shamal as a reference for slower control response. The Shamal is a business jet, so this is a handling approximation. Ridgeline keeps each aircraft's mass, thrust, cruise speed and stall speed. Turning at the reference angular rates at Ridgeline's higher jet speeds can produce high g loads. The simulator has no structural g limit.

The [flight tests](../tests/simulation.test.ts) compare angle changes at 500 and 800 ms against the mean of the two input directions. The original holds varied slightly with frame timing. Speed was already changing by more than 2% before the input in nine Mammatus runs and every Lazer and Shamal run. Treat these numbers as gameplay targets at cruise.

### Airspeed and control authority

- The same control model runs during taxi, takeoff, flight and landing. Low-speed trim fades as the wheels take the aircraft's weight.
- Extending the gear adds drag. At the same airspeed, lowering the wheels keeps the same control response. Near the runway, the low-speed nose-up command starts at 55% and returns to full strength by three times the aircraft’s gear height above ground. This gives the tail room to clear during rotation.
- Blackbird and Spirit runway starts use the nearest strip at least 1,600 m long. This simulation estimate allows for the 115 m starting offset and a delayed pull at higher elevations. Shorter fields remain available for landings. Airport length never changes the forces on the plane.
- In manual flight, rate assistance fades in between 1 and 1.2 times the density-adjusted stall speed. A pull toward a stall softens as the wing approaches its critical angle. Pushing out of the stall keeps its authority.
- In thin air the same true speed gives less lift and weaker controls. Near stall, rotation damping follows equivalent airspeed so the nose settles after a correction. The controls respond more to the current angle of attack as density falls, while lift and drag still change gradually as the wing stalls.
- Between 1.4 and 2 times stall speed the approach response blends into cruise handling. At cruise the wing develops lift more quickly around the level-flight trim point so the path follows the nose. The Raptor flies faster than the Lazer, so it gets up to 40% more peak lift at cruise to follow the same turns. This is a gameplay estimate. The stall angle and flow separation curve stay the same.

## Wheels and touchdown

The aircraft keeps moving and rotating through wheel contact. At each physics step the simulator samples the terrain under the left main, right main and nosewheel or tailwheel. Tires sharing a strut act as one contact. Each strut supplies its own spring force and damping. These act at the wheel, so a landing on one side rolls the airplane while a landing on both mains can pitch the nose down. A strut unloading on rebound can lose contact again. The aircraft is airborne when every wheel is clear.

The springs compress by 4.5 cm at rest. Each tire can use up to 72% of its normal load on land and 12% on [frozen water](planet.md#surface-ice) for steering, resisting sideways slip and slowing down. These are simulation estimates. Rudder or horizontal stick input steers the nosewheel or tailwheel, with less deflection at speed. **B** applies aerodynamic drag and brakes the wheels that are touching the ground.

Aim for the aircraft’s approach speed, line up with your direction of travel and ease the descent. Touchdown leaves the throttle where you set it. For a full stop, press **X** to idle the engine and hold **B** to brake. A fast, gentle touchdown can roll out or lift off again.

## Impacts

The game checks the wheels, body, wings and tail against terrain, water, trees, airport buildings, houses and wharves. Moving freight vehicles are scenery and have no collision checks. Each wheel's impact depends on its velocity relative to the local slope. A sideways skid or a rising hillside can overload the gear even with little vertical speed. Airframe contact, including a tail strike during takeoff, ends the flight.

The wheels can absorb up to 5.5 m/s of combined impact speed, a gameplay estimate. The game combines speed into the surface and half the sideways speed using the Pythagorean theorem. Forward speed alone won't overload the gear, but flying into rising ground increases the impact speed. Crashes explode at the contact point. On water, spray rises around the fireball and a ring of foam spreads across the surface. Press **R** to restart immediately.

## Reading the G meter

The meter simulates a normal accelerometer at the aircraft’s centre of mass. It adds lift, drag, side force, thrust, wheel support and tire friction per unit mass, projects them onto the aircraft’s up axis at the same point in the physics step, and divides by 9.81 m/s². Gravity acts on both the aircraft and the sensor, so the reading excludes weight. See [NASA’s normal acceleration equation (30)](https://ntrs.nasa.gov/api/citations/19720012356/downloads/19720012356.pdf#page=27).

The display rounds the latest sample to tenths of a G. A pull into a turn can register positive G even with the wings vertical. The reading does not include extra acceleration from a seat offset from the centre of mass.

## Seeing the forces

Press **I** or enable **Force vectors** in Flight settings in an external view. Watch the white ground reaction shrink as lift builds during takeoff. In a turn, the cyan lift arrow tilts with the wings while yellow weight still points toward the ground. Switch to Horizon to watch the plane bank against a level horizon. Orbit to the side to see thrust and drag along the flight path.

The arrows show whole-aircraft forces from the latest physics step in kilonewtons. Their starting points are spread across the model for readability. Arrow length scales with the square root of the force relative to aircraft weight, with a minimum and maximum display length. Forces below 0.5% of weight are hidden to reduce clutter. Use the labels for exact comparisons.

## Reference aircraft

The simulator uses a fixed mass for each aircraft and still air. The following numbers anchor the [profiles](../src/aerodynamics.ts). Speeds in the code are metres per second. Takeoff and approach speeds account for the difference between indicated and true speed as air density falls.

| Aircraft | Published reference | Game calibration |
| --- | --- | --- |
| Bush plane | The [Piper PA-18-150 Super Cub](https://aopa.org/go-fly/aircraft-and-ownership/aircraft-fact-sheets/piper-super-cub) weighs up to 1,750 lb and stalls clean at 41 kt. | 794 kg, 21.1 m/s clean stall, 50 m/s cruise. Propeller thrust falls with airspeed. The tailwheel limits nose-up rotation until liftoff. |
| SR-71 Blackbird | [NASA's design history](https://ntrs.nasa.gov/api/citations/20090007797/downloads/20090007797.pdf) gives about 210 kt for takeoff and 155 kt for landing. Its [fact sheet](https://www.nasa.gov/wp-content/uploads/2021/09/495839main_fs-030_sr-71.pdf) describes the contribution of the inlets at high speed. | 43,000 kg with a light fuel load. Start rotating at 96 m/s and approach at 82 m/s. Inboard and outboard elevons share pitch and roll. Both fins pivot for yaw. |
| F-22 Raptor | [Joint Base Elmendorf-Richardson](https://www.jber.jb.mil/Portals/144/Info/AlaskanAirspaceInfo/PDF/AKAirpaceInfo-JBER-Midair-Collision-Avoidance-MACA-Pamphlet-2016.pdf) lists 150 to 170 KIAS on approach. [Lockheed Martin](https://www.lmco.eu/content/dam/lockheed-martin/aero/documents/f22/FG19-Product%20Card%20F-22.pdf) gives a wing area of 78 m². | 26,300 kg, 82 m/s approach (159 kt). More thrust per kilogram and a higher critical angle support tighter turns. The stabilators pivot as a whole. |
| [B-2 Spirit](b2-spirit.jpg) | The [overhead photo](https://commons.wikimedia.org/wiki/File:B2PlanView.jpg), [rear view](https://commons.wikimedia.org/wiki/File:B-2_rear_view.jpg) and [oblique view](https://commons.wikimedia.org/wiki/File:RAF_F-35B_integration_flying_training_with_USAF_B-2_30092019_-_4.jpg) guided the silhouette, raised center section and markings. | The Spirit uses estimated handling with a slower roll than the Blackbird. Elevons share pitch and roll. The split outer panels open on one side for yaw and on both sides for braking. |

The jet masses, stall references, critical angles, drag, damping and control effectiveness are estimates for gameplay. The jets start at low-altitude cruise speeds. The camera's speed scale does not impose a speed limit. The model omits fuel burn, wind, detailed supersonic engine behavior, thrust vectoring and aircraft-specific flight computers.

The Raptor accelerates faster off the runway. For gameplay, the Blackbird gains extra inlet thrust between 115 and 240 m/s, giving it a higher top speed even in the valley. In full-power level flight with the gear up, it reaches about 2,060 km/h at 2 km above sea level and peaks near 3,480 km/h at 17 km. Above that, thinner air reduces the extra thrust. A dive can still take it faster.

## Cockpits

Press **V** three times from chase to sit in the cockpit. Press **H** to hide the HUD. The [four panels](cockpits.jpg) stay the same size as you accelerate. Use the HUD for exact readings.

- In the bush plane and SR-71, look either side of the artificial horizon for airspeed on the left and altitude on the right. One turn of the altitude needle is 1,000 metres.
- In the F-22, the left display shows heading, the middle shows attitude and the right shows engine power. Gold marks true north on the compass.
- In the [B-2](b2-cockpit.jpg), you sit to the left of the shared compass and thrust levers. The four power bars follow the same engine setting, as do the two in the F-22. The Spirit’s rumble deepens as you reduce power and the heat shimmer behind the wing fades.

## Tuning and checks

- The renderer and force calculation share the same hinge angles. Tune `pitchSpeed` and `rollSpeed` in radians per second for manual flight.
- Dynamic pressure times wing area divided by mass scales the accelerations. Calibrate the lift slope with the clean 1 g stall speed. Change the critical angle to move the stall break. Separation builds and decays over time.
- Lift acts across the velocity vector, drag opposes it and thrust follows the nose. Gravity always points down. A steep bank therefore costs altitude unless the pilot pulls to generate more lift.
- The simulator samples forces halfway through each step. Near the ground it takes steps of at most 1/120 s and shortens them further at high speed so the aircraft travels at most two metres between collision checks.

Run `pnpm test` for the flight and geometry checks. To inspect the hinges, use runway seed `458`, leave the throttle closed, zoom in behind the plane and try **S**, **D** and **E** separately. For a stall, start above the valley, reduce power, brake and pull back as speed decays. Ease the stick forward to reduce the angle of attack, then add power and pull out gradually.
