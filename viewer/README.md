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

URL options: `?colours=finish` starts with the plan's colours instead of the per-kind colours; `?roads=0` starts with the village roads hidden; `?buildings=plain` starts with the plain building look (default `coloured`); `?fb=0.8` sets the WebXR framebuffer scale (default 1); `?foveation=0..1` sets fixed foveation (default 1, the strongest).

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
| P | Measure the frame rate for 30 s |
| H | Hide / show the help |

## Village

With a village package the viewer starts in fly mode a few hundred metres south of the site centre, looking at it. Flying is 40 m/s (Shift: 200 m/s); walking speeds are unchanged. Press F to land: the walker then falls onto the terrain or a roof and walks on it, and swisstopo buildings stop it like walls.

- **House placement:** the house is placed by its manifest (`anchor`, `rotation_deg`, see the [house schema](../docs/house-schema.md)). When `anchor.height_ln02` is null, house-local y = 0 (the ground floor) is put at the terrain height under the anchor. The swisstopo building with the same EGID as the house manifest's `building.egid` is left out.
- **Rendering:** each terrain chunk is one draw call with its aerial image (unlit, since the image has its own light and shadow; anisotropic filtering on); the roads and paths of a chunk are one more (unlit vertex colours, one shared material with a polygon offset so they never flicker against the terrain; T hides them); the buildings of a chunk are merged into one wall and one roof mesh (Lambert, two draw calls). The two building looks share those meshes and materials: coloured switches the materials to the package's vertex colours, plain to one colour each, so both cost the same draw calls and triangles (B switches). A 3 km square is 45–100 draw calls and 0.8–1.15 million triangles in view on the desktop, plus up to one draw call per chunk for the roads (about 20 draw calls and 60,000 triangles in the fly-in view) (frustum culling drops the chunks behind you); a house adds one draw call per surface. Fog starts at 0.8 × the square size and the far plane is at 3 × the size. The near plane is 0.5 m while flying and 0.1 m while walking.
- **Collision:** every chunk (terrain, buildings) and the house is its own collision part; a part's BVH is built the first time the walker comes near it, so flying costs nothing.
- **Attribution:** "© swisstopo" with the dataset years is shown bottom right.

### Building looks and roads: measured cost

Reference dev machine, headless Chromium on the RTX 3070 (ANGLE/Vulkan), 1280 × 720, 3 km village with the private house. GPU time is the time per frame of 100 back-to-back renders of the same view, waited for with `gl.finish()` (best of three); the page itself runs at the display's 60 fps in every case.

| View | Roads | Draw calls | Triangles | GPU ms, plain | GPU ms, coloured |
|---|---|---|---|---|---|
| Fly-in, 120 m up | on | 220 | 872,000 | 0.58 | 0.57 |
| Fly-in, 120 m up | off | 202 | 821,000 | 0.55 | 0.53 |
| High, 180 m up | on | 225 | 923,000 | 0.56 | 0.56 |
| High, 180 m up | off | 205 | 864,000 | 0.52 | 0.54 |
| Street level | on | 47 | 494,000 | 0.17 | 0.17 |
| Street level | off | 35 | 470,000 | 0.14 | 0.14 |

The coloured look costs nothing measurable (same draw calls and triangles; the differences are noise). The roads add one draw call per chunk in view (12–20) and 24,000–60,000 triangles, about 0.03 ms here. On the Quest 2 the same counts apply; its frame time still has to be measured (press P there).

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
- `src/collider.ts` merges all triangles into one BVH; `src/walker.ts` is a capsule (radius 0.25 m, 1.75 m tall) that collides with walls, steps up to 0.35 m, follows the floor down 0.4 m and otherwise falls with gravity. Eye height on the desktop is 1.6 m.
- `src/spawn.ts` picks the spawn point of each level from `plan.json`: the point on the floor (inside a room when the plan has rooms) farthest from walls and off the stairs, looking where the view is longest. It also derives the autopilot route over each stair.
- Rendering is kept cheap for the Quest: no shadows or post-processing, hemisphere + one directional light, static matrices.
- The page loads no third-party resources and sets a content-security policy that allows connections to its own origin only (spec §3.2).

The `window.vt` object exposes `walker`, `plan`, `village`, `placement`, `collisionParts`, `setLevel`, `teleport`, `setView`, `walk`, `walkStairs`, `measure` and `stats` for debugging and automated tests.

## Limitations

- WebXR code paths are untested on a headset so far; please report Quest 2 numbers with the 30 s measurement.
- No teleport locomotion in VR; no head-bump against ceilings (only walls and sloped surfaces stop the capsule).
- One draw call per surface node: a house with many walls can exceed the draw-call budget. Merging by material for rendering would fix this when needed.
- Without a village the house is shown in its own frame (house-local coordinates).
- The village is loaded completely at start (a 3 km square is about 40 MB); there is no level of detail or loading by distance yet, and it is not tuned for the Quest 2 (see the spec, P2).
- A house without an EGID in its manifest does not hide the swisstopo building it stands in.
