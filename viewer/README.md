# Village Twin viewer

Web viewer for a house package (spec §5.3, [house schema](../docs/house-schema.md)) and the village package ([`tools/village`](../tools/village/README.md)): walk through the house, or fly over the village with the house placed in it, on the desktop and in the Meta Quest 2 browser (WebXR). TypeScript, three.js and three-mesh-bvh, served by Vite.

## Start

```
npm install
npm run viewer:dev                                        # the fictional sample house
VT_HOUSE_DIR=data/personal/house npm run viewer:dev       # your own house package
VT_VILLAGE_DIR=data/village npm run viewer:dev            # the village (npm run village:build first)
VT_VILLAGE_DIR=data/village VT_HOUSE_DIR=data/personal/house npm run viewer:dev   # the village with your house in it
```

- `VT_HOUSE_DIR` is the house package folder (relative to the repository root, or absolute). It is served in place at `/house/`; nothing is copied. Only `.json` and `.glb` files (and images under `materials/`) are served, so photos or Sweet Home 3D files kept next to the package never leave the machine.
- If the manifest lists no GLBs or one is missing, the dev server first runs `npm run house -- build <dir>`. After editing `plan.json`, rebuild with `npm run house -- build <dir>` and reload the page.
- `VT_VILLAGE_DIR` is the village package folder, served in place at `/village/` (only `.json` and `.glb`). With a village and no `VT_HOUSE_DIR`, no house is shown (the sample house has a fictional anchor). `/packages.json` tells the page which packages are served.
- The server listens on all interfaces with HTTPS (self-signed certificate from `@vitejs/plugin-basic-ssl`) and prints a `Local` and a `Network` URL, e.g. `https://192.168.1.20:5173/`.
- Vite 8 allows one dev server per checkout; a second one needs `--bypass-lock` (e.g. `npm run viewer:dev -- --port 5174 --bypass-lock`).
- `npm run viewer:build` writes a static viewer to `viewer/dist/` (no house inside). `npm run viewer:preview` serves it with the same `/house/` folder.

URL options: `?colours=finish` starts with the plan's colours instead of the per-kind colours; `?invertY=1` inverts the gamepad's up and down look; `?roads=0` starts with the village roads hidden; `?buildings=plain` starts with the plain building look (default `coloured`); `?fb=0.8` sets the WebXR framebuffer scale (default 1); `?foveation=0..1` sets fixed foveation (default 1, the strongest).

## Desktop

Hold a mouse button and drag to look around. L locks the mouse so it looks without holding a button (Esc releases it).

| Key | Action |
|---|---|
| W S or ↑ ↓ | Walk forward and back. Shift runs, Space jumps |
| A D or ← → | Turn left and right |
| I K | Look up and down |
| Q E | Step sideways left and right |
| F | Fly / no-clip: moving forward follows where you look; Space up, Z down, Shift five times faster. For drafts with modelling errors, and for flying over the village |
| 1 … 9, PgUp, PgDn | Jump to a level (spawn point of that level); over the village this also lands you in the house |
| G | Autopilot: walk the stair that starts (or ends) on this level |
| R | Hide / show the roof |
| C | Colours by surface kind (walls, floors, ceilings, stairs, roof) or from the plan finishes |
| T | Village: show or hide the roads and paths (to compare with the plain aerial imagery) |
| B | Village buildings: coloured (roofs from the aerial imagery, plaster walls) or plain (one wall and one roof colour) |
| V | Village: get into a car on the nearest road, and out again (see [Driving](#driving)) |
| P | Measure the frame rate for 30 s |
| H | Hide / show the help |

## Gamepad

A gamepad works on the desktop alongside the keyboard and mouse, with nothing to set up: plug it in (or pair it) and press any button. Browsers show a pad to the page only after a button press; that first press only switches the pad on (it does not jump or act), and the overlay says "Gamepad active". Pads with the browser's standard mapping are supported (Xbox, PlayStation and most current pads; others are used with the same button numbers, which may not match). The layout appears beside the help (H, or Menu / Options on the pad) while a pad is active. Keyboard and mouse keep working exactly as before, also at the same time as the pad: their inputs add up.

| Pad (Xbox name; PlayStation) | Walking and flying | Driving |
|---|---|---|
| Left stick | Walk and step sideways (analogue speed); click: run until you let go of the stick; flying: five times faster on / off | Steer (analogue) |
| Right stick | Look around (turn and up / down) | Look around the car; the camera swings back when you let go |
| RT; R2 | Run; flying: up (analogue) | Throttle (analogue) |
| LT; L2 | Flying: down (analogue) | Brake, and reverse once stopped (analogue) |
| RB, LB; R1, L1 | Flying: up, down | |
| A; Cross | Jump | Handbrake (hold) |
| B; Circle | | Chase / hood camera |
| X; Square | Fly / walk | Back onto the nearest road |
| Y; Triangle | Get into the car | Get out |
| View; Share / Create | | New checkpoint run |
| Menu; Options | Help and the pad layout | Help and the pad layout |
| D-pad ↑ ↓ | Next / previous level of the house | |
| D-pad ← → | Roof on / off; walk the stairs | |

- **Sticks:** a radial dead zone of 15 % (no drift), rescaled so the response starts at zero, and a response curve (exponent 1.5 for moving, 2 for looking) for fine control near the centre. Looking turns at up to 150° per second and tilts at up to 100° per second. `?invertY=1` inverts up and down.
- **Triggers** are analogue (5 % dead zone): half throttle gives half the engine force, and the throttle, brake and steering reach the car model as analogue values, as the keyboard's full values do.
- **Rumble:** a short knock when the car runs into a building (stronger at speed), a light pulse at each checkpoint and a longer one at the finish, where the pad and browser support it (Chromium's `vibrationActuator`); elsewhere nothing happens.
- **Disconnecting** the pad, even with a trigger or button held, releases everything at once (no stuck throttle); the overlay says so and the keyboard carries on. A pad plugged back in is switched on again by a button press.
- Not in VR: in a WebXR session the Quest controllers are used as before. The mapping is a pure function of the pad state (`src/gamepad.ts`), tested in `src/gamepad.test.ts` with synthetic pads; it has not been tried with a real pad yet.

## Village

With a village package the viewer starts in fly mode a few hundred metres south of the site centre, looking at it. Flying is 40 m/s (Shift: 200 m/s); walking speeds are unchanged. Press F to land: the walker then falls onto the terrain or a roof and walks on it, and swisstopo buildings stop it like walls.

- **House placement:** the house is placed by its manifest (`anchor`, `rotation_deg`, see the [house schema](../docs/house-schema.md)). When `anchor.height_ln02` is null, the ground floor is set from the terrain under the whole footprint: level with the ground in front of an exterior door of the lowest level, or else 0.15 m above the median ground under the house; `anchor.height_offset` nudges it (see [Placement on the terrain](../docs/house-schema.md#placement-on-the-terrain)). A plain grey plinth fills the space down to below the lowest ground, and the terrain inside the footprint is cut away (not drawn, no collision), so a slope never shows through the ground floor (`src/footprint.ts`). The swisstopo building with the same EGID as the house manifest's `building.egid` is left out.
- **Rendering:** each terrain chunk is one draw call with its aerial image (unlit, since the image has its own light and shadow; anisotropic filtering on); the roads and paths of a chunk are one more (see [Roads](#roads); T hides them); the buildings of a chunk are merged into one wall and one roof mesh (Lambert, two draw calls). The two building looks share those meshes and materials: coloured switches the materials to the package's vertex colours, plain to one colour each, so both cost the same draw calls and triangles (B switches). A 3 km square is 45–100 draw calls and 0.8–1.15 million triangles in view on the desktop, plus up to one draw call per chunk for the roads (about 20 draw calls and 50,000 triangles in the fly-in view) (frustum culling drops the chunks behind you); a house adds one draw call per surface. Fog starts at 0.8 × the square size and the far plane is at 3 × the size. The near plane is 0.5 m while flying and 0.1 m while walking.
- **Collision:** every chunk (terrain, buildings) and the house is its own collision part; a part's BVH is built the first time the walker comes near it, so flying costs nothing.
- **Attribution:** "© swisstopo" with the dataset years is shown bottom right.

### Building looks and roads: measured cost

Reference dev machine, headless Chromium on the RTX 3070 (ANGLE/Vulkan), 1280 × 720, 3 km village with the private house. GPU time is the time per frame of 100 back-to-back renders of the same view, waited for with `gl.finish()` (best of three); the page itself runs at the display's 60 fps in every case.

| View | Roads | Draw calls | Triangles | GPU ms, plain | GPU ms, coloured |
|---|---|---|---|---|---|
| Fly-in, 120 m up | on | 226 | 870,000 | 0.64 | 0.65 |
| Fly-in, 120 m up | off | 208 | 821,000 | 0.59 | 0.62 |
| High, 180 m up | on | 232 | 920,000 | 0.64 | 0.64 |
| High, 180 m up | off | 212 | 864,000 | 0.59 | 0.63 |
| Street level | on | 47 | 500,000 | 0.19 | 0.19 |
| Street level | off | 35 | 470,000 | 0.16 | 0.16 |

Measured with the textured roads of spec v0.12. The coloured look costs nothing measurable (same draw calls and triangles; the differences are noise). The roads add one draw call per chunk in view (12–20) and 30,000–56,000 triangles, about 0.03–0.05 ms here; the earlier unlit vertex-colour roads measured the same in the same session (0.64 ms on, 0.63 ms off in the fly-in view). The road texture is 1.4 MB of GPU memory (512² RGBA8 with mipmaps), made once at load in about 0.4 s. On the Quest 2 the same counts apply; its frame time still has to be measured (press P there).

## Roads

Since spec v0.12 the road meshes carry road coordinates (see `tools/village/README.md`) and are drawn with one lit material (`src/road-material.ts`), a `MeshStandardMaterial` (roughness 0.92) extended in its shader, so they take the scene's lights and receive shadows (they cast none):

- **Surfaces:** one procedural 512 px texture, tiling, made at load time (asphalt grain, gravel, earth in three channels, a macro noise in the fourth), with mipmaps and anisotropic filtering. Asphalt gets darker repairs and worn wheel paths, tracks a grass strip in the middle, paths an earthy tone; the shoulder (0.25–0.45 m beyond the drawn width) fades into the terrain with a ragged edge, so no hard ribbon border shows. Bridge deck sides are concrete.
- **Markings** by class from the package's style code: motorway lanes and hard shoulders, solid or dashed centre lines, edge lines; none on narrow roads, roundabouts, tracks and paths. They are white, slightly worn, box-filtered against the pixel footprint so they do not shimmer at a distance, follow the road coordinates through bends without stretching, and stop at junction patches.
- **Order:** the material is transparent without depth writes and drawn in one pass with a polygon offset; the package orders each chunk's triangles (unpaved, paved by width, junction patches, bridges), so overlaps never flicker. One draw call per chunk, as before.
- **Older packages** without road coordinates keep the plain unlit vertex colours.

## Driving

An optional arcade driving mode over the village (desktop only; it needs a village package with road centrelines, built by `npm run village:build` since spec v0.9). The viewer starts as always; nothing changes until you press V.

- **V** gets into a car on the nearest drivable road (paved, or a track at least 3 m wide, within 500 m of you), on the right-hand half of a two-lane road, facing along the road in the direction closest to where you look. **V** again gets out: you stand on the ground beside the parked car (the first free side), walking; F flies as before. The car stays there until the next V, which brings it to the road nearest you.
- Without a village V shows a short note; in a WebXR session it does nothing (and entering VR gets you out of the car).

| Key (while driving) | Action |
|---|---|
| W or ↑ | Throttle |
| S or ↓ | Brake; once stopped, reverse |
| A D or ← → | Steer |
| Space | Handbrake (the rear lets go: a short slide) |
| Mouse drag | Look around the car; the camera swings back when you let go |
| X | Chase camera / hood view |
| U | Back onto the nearest road (stuck, upside down in a field, lost) |
| N | A new checkpoint run |
| V | Get out |

With a gamepad: RT throttle, LT brake and reverse, left stick steers (all analogue), A handbrake, B camera, X back onto the road, View new run, Y get out (see [Gamepad](#gamepad)). R, C, T, B, P and H work as usual while driving; F, Space (jump), G and the level keys wait until you are out of the car. The keys are shown bottom left while driving.

- **The car:** an arcade model (`src/vehicle.ts`) stepped at a fixed 120 Hz, so it behaves the same at any frame rate: about 0–100 km/h in 6 s and 123 km/h top speed on paved roads; tracks (up to about 75 km/h) and paths (about 57 km/h) are slower and less grippy, open ground (about 46 km/h) slower still, and leaving the road fast slows the car hard. Steering is a bicycle model with less lock at speed and cornering limited by the grip; the four wheels sample the ground, so the car pitches and rolls with the terrain, slows uphill, and leaves the ground over sharp crests at speed. Bridge decks from the centrelines carry the car (within 1.5 m above its wheels, so roads under a bridge stay under it). **Road surface (spec v0.12):** on a road the car drives on the package's smoothed driving profile (height and cross-fall, the same surface the road meshes are built from, so the wheels stay on the drawn road within a few centimetres), on a junction patch on the patch as drawn, and within 2 m beside a road on a blend into the terrain; where ribbons overlap, on the one drawn on top; where the terrain beside a road is too steep to stand on, the road still carries it. Small terrain errors and the 2–8 m terrain grid no longer shake the car: over a 1.1 km test route at about 67 km/h the vertical acceleration fell from 10 to 1.4 m/s² (95th percentile) and from 36 to 7 m/s² (peak), and the car left the ground for 5 frames instead of 192. Older packages without profiles drive on the terrain as before. Buildings and the house stop it: three spheres (0.9 m radius) along the body against the per-chunk collision geometry, reaching down to 1 m above the wheels, so a building whose top the data puts just above a road on a slope does not block it; a hit removes the speed into the wall and part of the rest, so the car stops or slides along. No damage.
- **The goal:** a checkpoint run. A green start gate on the road nearest the site centre and six yellow checkpoints at increasing distance from it, chosen from the drivable roads by a seeded random generator (N picks the next seed). Only the next checkpoint is shown, as a translucent light column that fades out upwards and pulses softly, with a ring on the ground marking its 9 m catch radius; the one after it is a faint blue hint. The beacons fade when the camera is close (so they never hide the road) and with distance, and exist only while driving (`src/beacon.ts`). The clock starts at the gate and stops at the last checkpoint; the best time per run is kept in the browser's `localStorage`. The yellow arrow at the top points to the next checkpoint; the dashboard shows speed, the checkpoint count, the distance, the time and the best time.
- **Minimap:** heading-up, 260 m to the edge, roads by surface (paved light grey, tracks sand, paths brown), the next checkpoint filled (held at the rim when far), later ones as rings, N on the rim.
- **Camera:** the chase camera follows smoothly behind and above, never closer than 0.8 m to the ground under it and never behind the first building between it and the car; X switches to the view over the bonnet.
- **Cost:** the car is 24 small meshes and the beacons at most 4 more (a column and a ring for the next checkpoint and the one after); the minimap is a 2D canvas redrawn each frame from the road grid. Measured on the reference dev machine (headless Chromium on the RTX 3070, 1280 × 720): 60 fps (the display's limit) while driving, about 1.3–1.9 ms of JavaScript per frame including the physics.

## Quest 2

1. Put the Quest and the computer on the same network and start the dev server.
2. In the Quest browser, open the `Network` URL printed by the server (`https://<computer-ip>:5173/`).
3. The certificate is self-signed: choose **Advanced → Proceed to … (unsafe)**. This is expected; WebXR needs HTTPS.
4. Press **Enter VR**.

Alternative without the certificate warning: connect the Quest by USB with developer mode enabled and run `adb reverse tcp:5173 tcp:5173`. Then open `https://localhost:5173/` in the Quest browser (localhost is a secure context; the browser may still ask once about the certificate).

Controls in VR: left stick moves (in the direction you look), right stick snap-turns by 30°. Left **X** hides the roof, left **Y** jumps to the next level, right **A** starts a 30 s frame-rate measurement, right **B** shows or hides the overlay. Height comes from the headset (`local-floor` reference space); physical steps in the room collide with walls like stick movement does.

## Measuring the frame rate

The overlay (top left on the desktop, a small panel below your view in VR) shows fps, frame time, the JavaScript time per frame, draw calls and triangles of the last frame. In VR the draw calls and triangles cover both eyes.

Press **P** (desktop) or right **A** (VR) to record 30 s. The summary — average fps, 1 % low (fps of the slowest 1 % of frames), p99 and worst frame time, draw calls and triangles — appears on the panel and is logged to the browser console as `[viewer] frame-rate measurement`. The spec's budget (§4) is 72 fps stable, about 150 draw calls and 300,000 triangles in view.

From the console: `await vt.measure(30000)` returns the same summary; `vt.stats()` gives the current values.

## How it works

- `src/manifest.ts` reads `manifest.json` and resolves the plan and GLB files.
- `src/village.ts` loads the village chunks (terrain, roads, buildings), merges buildings per chunk, leaves out the one the house replaces and switches the building look; `src/placement.ts` places the house in the world frame; `src/world.ts` combines the collision parts.
- `src/materials.ts` gives every surface node its own `MeshLambertMaterial` (P1b paints single wall sides) and switches between colours by node `kind` and the plan finishes.
- `src/vehicle.ts` is the car model (pure, no rendering); `src/roadnet.ts` indexes the road centrelines and junction patches on a 32 m grid (the driving surface under a point, bridge decks, nearest road); `src/road-material.ts` makes the road texture and material; `src/race.ts` plans and times the checkpoint run; `src/drive.ts` gets in and out, steps the car and places the camera; `src/car.ts` builds the car from primitives; `src/drive-hud.ts` draws the dashboard and the minimap; `src/beacon.ts` draws the checkpoint beacons.
- `src/gamepad.ts` maps a gamepad's state to the same intents as the keyboard (pure, tested with synthetic pads) and polls the browser's gamepads.
- `src/footprint.ts` finds the house footprint, the ground floor height from the terrain under it, the plinth, and cuts the terrain under the house. `src/drive.test.ts` tests them on fictional terrain and roads.
- `src/collider.ts` merges all triangles into one BVH; `src/walker.ts` is a capsule (radius 0.25 m, 1.75 m tall) that collides with walls, steps up to 0.35 m, follows the floor down 0.4 m and otherwise falls with gravity. Eye height on the desktop is 1.6 m.
- `src/spawn.ts` picks the spawn point of each level from `plan.json`: the point on the floor (inside a room when the plan has rooms) farthest from walls and off the stairs, looking where the view is longest. It also derives the autopilot route over each stair.
- Rendering is kept cheap for the Quest: no shadows or post-processing, hemisphere + one directional light, static matrices.
- The page loads no third-party resources and sets a content-security policy that allows connections to its own origin only (spec §3.2).

The `window.vt` object exposes `walker`, `plan`, `village`, `placement`, `collisionParts`, `setLevel`, `teleport`, `setView`, `walk`, `walkStairs`, `measure` and `stats` for debugging and automated tests; for the driving mode also `driving` (car state, ground height under it, the run), `toggleDriving`, `placeCar`, `roadAhead` and `probeObstacles`.

## Limitations

- WebXR code paths are untested on a headset so far; please report Quest 2 numbers with the 30 s measurement.
- No teleport locomotion in VR; no head-bump against ceilings (only walls and sloped surfaces stop the capsule).
- One draw call per surface node: a house with many walls can exceed the draw-call budget. Merging by material for rendering would fix this when needed.
- Without a village the house is shown in its own frame (house-local coordinates).
- The village is loaded completely at start (a 3 km square is about 40 MB); there is no level of detail or loading by distance yet, and it is not tuned for the Quest 2 (see the spec, P2).
- A house without an EGID in its manifest does not hide the swisstopo building it stands in.
- Roads: swissTLM3D has no lane counts, kerbs, sidewalks or pedestrian crossings, so none are drawn and the markings follow the road class; real road widths vary inside a class. Where two lines cross without a shared node (rare; e.g. a path over a road at a different height) both ribbons are drawn and the car takes the wider. The aerial image under the roads still shows the real road, which can peek out beside a ribbon where the data's width or position differs.
- Driving: buildings are the only obstacles (no walls, fences, trees or kerbs in the data), and where swissBUILDINGS3D and the road widths disagree a building can stand on the edge of a road; U gets you out. Off the roads the terrain is the 2–8 m swissALTI3D grid, so steep embankments are driveable. Bridges are driven at the centreline's deck height over the whole road width; there is no bridge railing. Checkpoints are chosen by straight-line distance, so the road between two of them can be long.
