# Your Map, Your Rules: game engines, graphics and gameplay

**P8 proposal for discussion.** The [roadmap](ROADMAP.md) tracks tasks. The [project specification](PROJECT_SPEC.md) remains the source of truth. The engine choices, tuning values and development order below are suggestions.

Start with the existing Three.js viewer. Make one short route look convincing from the driver's seat and feel fun to drive. Then apply the improvements across the village. Keep the map independent so a second client can use the same terrain, roads and buildings.

## 1. Engine options

The browser viewer already combines Three.js, TypeScript and WebXR. The biggest immediate opportunities are in the generated road geometry, materials, lighting and driving feel. Those improvements will also tell us what we need from another engine.

| Engine | Graphics potential | Estimated effort | Best fit |
|---|---|---|---|
| Three.js | Good | Low | Accessible browser play and rapid iteration |
| Godot 4 | Very good | Medium | Standalone open-source desktop game |
| Unity | Excellent | Medium to high | Cross-platform commercial game |
| Unreal Engine 5 | Outstanding | High | High-end realistic PC experience |

**Try Godot first as a second client.** It's open source and supports [loading glTF models at runtime](https://docs.godotengine.org/en/stable/tutorials/io/runtime_file_loading_and_saving.html). Load the same local manifest, GLB chunks and road lines in both clients. Compare scale, alignment, attribution, frame times and driving feel on the same route. Revisit Unreal if photorealism becomes the priority.

## 2. One map, multiple engines

The [village builder](../tools/village/README.md) already generates GLB assets and JSON metadata independently of the [viewer](../viewer/README.md). Build on that separation.

```text
swisstopo data
      |
Village builder
      |
Shared local map package
      |------------------|------------------|
Three.js browser     Godot desktop     Unreal desktop
```

The proposed shared package would describe terrain, aerial imagery, buildings with individual identifiers, road geometry and connectivity, surface types, vegetation, street furniture, collision geometry, materials, geographic reference and attribution. Each client could choose how to render those assets.

Keep the original package intact. Store ramps, placed objects, damage and other game state in a separate save for each world. Players could switch modes, reset a session or load a different saved world over the same map. Sharing the format across engines keeps private site data local.

## 3. Graphics at street level

The current viewer uses unlit vertex colours for road ribbons draped over terrain, aerial photos with baked lighting for the ground and simple coloured building surfaces. At driving height the missing geometry and detail are especially visible.

### Roads first

| Current limitation | Proposed improvement |
|---|---|
| Flat road colours | Textured asphalt with cracks, repairs and wear |
| Overlapping ribbons | Joined surfaces and generated junction geometry |
| Sharp edges | Gravel, grass, worn shoulders, kerbs and pavements |
| Missing painted details | Centre lines, edge lines, crossings and faded paint where appropriate |
| Uneven terrain | A smooth driving surface with continuous seams |
| Few cues for depth and speed | Shadows, signs, fences and streetlights |

Generate texture coordinates along each road so asphalt and markings follow bends. Blend surfaces at intersections. Separate the visual mesh from the physical driving surface so small elevation errors and chunk seams don't launch a car. Preserve deliberate ramps and natural crests.

### Buildings

Generate plausible nearby details from building geometry. Try windows with simulated interiors and reflections, doors, shutters, roof tiles, gutters, chimneys and balconies where appropriate. Vary plaster, wood, brick and concrete finishes. Add weathering and dirt near the ground.

These details are artistic approximations. Allow accurate models to replace generated ones later. Retain inexpensive distant buildings.

### Lighting and surroundings

Start with directional sunlight, dynamic shadows, an atmospheric sky, ambient occlusion and distance fog. Check how new shadows interact with shadows already visible in the aerial imagery. Add procedural grass, trees, bushes and roadside furniture near the player. Later, try a day/night cycle, weather, wet roads, headlights and illuminated windows.

The [viewer benchmarks](../viewer/README.md#building-looks-and-roads-measured-cost) suggest some desktop rendering headroom. Repeat the measurements before choosing a graphics budget. Compare identical viewpoints and check for frame-time spikes while driving across chunks.

## 4. Arcade driving

Aim for accessible GTA-style open-world driving with exaggerated arcade stunts. The [vehicle model](../viewer/src/vehicle.ts) already runs at 120 Hz with surface-dependent grip, handbrake slides, four-wheel ground sampling, gravity, airborne movement, slopes and building collisions.

### Selectable vehicles

Move handling characteristics into profiles that share one controller. Start with the compact, sports car and rally car. These speeds are trial values for playtesting.

| Vehicle | Top speed (km/h) | Handling | Speciality |
|---|---:|---|---|
| Compact | 145 | Very agile | Narrow streets |
| Sports car | 260 | Responsive | Fast driving |
| Muscle car | 230 | Tail-happy | Drifting |
| Rally car | 210 | Forgiving | Gravel and jumps |
| SUV | 175 | Heavy | Off-road |
| Monster truck | 155 | Bouncy | Stunts |
| Supercar | 330 | Precise | Extreme speed |

Tune acceleration, steering, grip, braking, handbrake slides, suspension, landing response, engine sound and camera movement. Players should feel the difference on the first bend.

### Turbo

Give boost a burst of acceleration, a higher speed ceiling, a visible gauge, engine and exhaust effects, camera pullback, a wider field of view and controller vibration where supported.

| Mode | Boost behaviour |
|---|---|
| Normal | Limited charge that replenishes over time |
| Arcade | Drifts and jumps earn charge |
| Unlimited | Boost for as long as the player holds the control |
| Insane | Exaggerated acceleration and speed |

The current collision model assumes a limited distance travelled per physics step. Before raising the speed ceiling, test maximum boost against thin obstacles and at chunk boundaries. Use smaller physics steps or swept collision tests if cars can pass through scenery.

### Jumps and stunts

Build on the existing airborne movement at crests. Add optional ramps, adjustable gravity, mid-air pitch and roll control, front flips and backflips, suspension compression on landing, crashes and rollovers. Track jump distance and airtime records. Offer instant vehicle recovery.

A useful test is to boost up a hill, clear a valley and land on another road. Check that the landing works across a chunk boundary and that the camera keeps the destination visible.

### Camera, sound and feedback

Use a spring-based chase camera with gentle lean in turns, speed-dependent field of view, subtle engine vibration and landing impacts. Offer bonnet and first-person views. Add tyre smoke, skid marks, gravel particles, tyre sounds and engine audio with simulated gear changes. Test keyboard and gamepad on the same route.

## 5. Resettable on-foot destruction sandbox

Use fictional buildings and abstract game effects in a separate mode. Give different fictional tools distinct levels of visible damage.

| Level | Effect | Expected relative cost |
|---|---|---|
| 1 | Small surface impact marks | Very low |
| 2 | Chipped surfaces and particles | Low |
| 3 | Actual openings in walls | Medium |
| 4 | Removable wall sections | Medium |
| 5 | Partial collapse | High |
| 6 | Complete destruction with debris | Very high |

The viewer merges walls and roofs by chunk for efficient rendering. Keep intact buildings batched. On first damage, replace the affected building's contribution with an individual destructible model. Update collision when an opening appears so the player can walk through it. Simulate temporary debris and dust close to the player.

Allow players to place many game charges and trigger them together. Apply the damage in one event and budget active debris separately from placed items. Test large simultaneous events for frame-time spikes. A **Reset World** command should clear the effects and restore the original geometry and collision without rebuilding the map.

## 6. Game modes

| Mode | Experience |
|---|---|
| Explore | Walk or fly around the original map |
| Drive | Free driving with selectable vehicles |
| Race | Checkpoints, time trials and ghost cars |
| Stunt | Ramps, turbo, jumps and tricks |
| Destruction | Resettable fictional sandbox |
| Creative | Place objects, ramps and obstacles |
| Simulation | More realistic vehicle behaviour |
| VR | Explore the environment at human scale |

## 7. Physics

Keep the custom arcade controller initially. Investigate Rapier via WebAssembly for vehicle rollovers, dynamic collisions, movable objects, falling debris, breakable scenery and stunt obstacles. Activate expensive physics only where needed. Measure the cost of nearby interactions before adding more simulated objects.

## 8. Suggested development order

| Phase | Work | What to evaluate |
|---|---|---|
| 1 | Road textures, markings and junctions | Street-level appearance and smooth seams |
| 2 | Lighting, shadows, sky and atmosphere | Depth, readability and frame times |
| 3 | Vehicle profiles, handling and camera | Distinct cars and responsive controls |
| 4 | Turbo, jumps, stunts and recovery | High-speed collisions and controllable landings |
| 5 | Procedural buildings and vegetation | Believable surroundings at driving speed |
| 6 | Physics objects and vehicle crashes | Interactions and recovery |
| 7 | Destructible sandbox | Openings, simultaneous effects and reset |
| 8 | Godot client prototype | Reuse of the same package across clients |
| 9 | Larger maps and streaming | Continuous driving over longer distances |

Use one short route with a junction, a bend, a crest and a landing. Capture baseline screenshots and frame times, then repeat each run after changes. Keep the viewer playable throughout. Road generation and rendering can proceed independently of gamepad work.

The longer-term opportunity is to use the existing mountains, valleys, winding roads and villages as the foundation for several games. Start by making that first stretch of road worth driving twice.
