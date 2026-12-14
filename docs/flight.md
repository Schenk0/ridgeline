# Flight model

A pull on the stick raises the elevator or the corresponding trailing edges. The resulting pitching moment turns the nose. The velocity takes longer to change, so the angle between the wing and the airflow increases. Beyond the wing's critical angle, flow separates, lift falls and drag increases. You can stall in a fast pull or descend with the nose above the horizon.

## Seeing the forces

Press **I** or enable **Force vectors** in Flight settings in either external camera. Watch the white ground reaction shrink as lift builds during takeoff. In a turn, the cyan lift arrow tilts with the wings while yellow weight still points toward the ground. Orbit to the side to see thrust and drag along the flight path.

The arrows show whole-aircraft forces from the latest physics step in kilonewtons. Their starting points are spread across the model for readability. Arrow length scales with the square root of the force relative to aircraft weight, with a minimum and maximum display length. Forces below 0.5% of weight are hidden to reduce clutter. Use the labels for exact comparisons.

## Reference aircraft

The simulator uses a fixed mass for each aircraft and still air. The following numbers anchor the [profiles](../src/aerodynamics.ts). Speeds in the code are metres per second. Takeoff and approach cues account for the difference between indicated and true speed as air density falls.

| Aircraft | Published reference | Game calibration |
| --- | --- | --- |
| Bush plane | The [Piper PA-18-150 Super Cub](https://aopa.org/go-fly/aircraft-and-ownership/aircraft-fact-sheets/piper-super-cub) weighs up to 1,750 lb and stalls clean at 41 kt. | 794 kg, 21.1 m/s clean stall, 50 m/s cruise. Propeller thrust falls with airspeed. The tailwheel limits nose-up rotation until liftoff. |
| SR-71 Blackbird | [NASA's design history](https://ntrs.nasa.gov/api/citations/20090007797/downloads/20090007797.pdf) gives about 210 kt for takeoff and 155 kt for landing. Its [fact sheet](https://www.nasa.gov/wp-content/uploads/2021/09/495839main_fs-030_sr-71.pdf) describes the contribution of the inlets at high speed. | 43,000 kg, a light fuel load for short game runways. Start rotating at 96 m/s and approach at 82 m/s. Inboard and outboard elevons share pitch and roll. Both fins pivot for yaw. |
| F-22 Raptor | [Joint Base Elmendorf-Richardson](https://www.jber.jb.mil/Portals/144/Info/AlaskanAirspaceInfo/PDF/AKAirpaceInfo-JBER-Midair-Collision-Avoidance-MACA-Pamphlet-2016.pdf) lists 150 to 170 KIAS on approach. [Lockheed Martin](https://www.lmco.eu/content/dam/lockheed-martin/aero/documents/f22/FG19-Product%20Card%20F-22.pdf) gives a wing area of 78 m². | 26,300 kg, 82 m/s approach (159 kt). More thrust per kilogram and a higher critical angle support tighter turns. The stabilators pivot as a whole. |

The jet masses, stall references, critical angles, drag, damping and control effectiveness are estimates for gameplay. The jets start at low-altitude cruise speeds. The camera's speed scale does not impose a speed limit. The model omits fuel burn, wind, detailed supersonic engine behavior, thrust vectoring and aircraft-specific flight computers.

## Tuning and checks

- The renderer and force calculation share the same hinge angles. Automatic trim supplies a neutral elevator setting for steady flight and runs out before the wing stalls. The guide steers through the same aerodynamic model.
- Dynamic pressure times wing area divided by mass scales the accelerations. Calibrate the lift slope with the clean 1 g stall speed. Change the critical angle to move the stall break. Separation builds and decays over time.
- Lift acts across the velocity vector, drag opposes it and thrust follows the nose. Gravity always points down. A steep bank therefore costs altitude unless the pilot pulls to generate more lift.
- On the runway, wheel loading supplies a restoring moment and tire friction. Steering and braking share a grip limit estimated at 72% of the ground reaction. Liftoff occurs when lift and upward thrust unload the wheels. **B** applies wheel braking on the ground and adds aerodynamic drag in the air on all three planes, including the Cub, to preserve the existing controls.

Run `pnpm test` for the flight and geometry checks. To inspect the hinges, use runway seed `458`, leave the throttle closed, zoom in behind the plane and try **S**, **D** and **E** separately. For a stall, start above the valley, reduce power, brake and pull back as speed decays. Ease the stick forward to reduce the angle of attack, then add power and pull out gradually.
