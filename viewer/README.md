# Village Twin viewer

Web viewer for a house package (spec §5.3, [house schema](../docs/house-schema.md)): walk through the house on the desktop and in the Meta Quest 2 browser (WebXR). TypeScript, three.js and three-mesh-bvh, served by Vite.

## Start

```
npm install
npm run viewer:dev                                        # the fictional sample house
VT_HOUSE_DIR=data/personal/house npm run viewer:dev       # your own house package
```

- `VT_HOUSE_DIR` is the house package folder (relative to the repository root, or absolute). It is served in place at `/house/`; nothing is copied. Only `.json` and `.glb` files (and images under `materials/`) are served, so photos or Sweet Home 3D files kept next to the package never leave the machine.
- If the manifest lists no GLBs or one is missing, the dev server first runs `npm run house -- build <dir>`. After editing `plan.json`, rebuild with `npm run house -- build <dir>` and reload the page.
- The server listens on all interfaces with HTTPS (self-signed certificate from `@vitejs/plugin-basic-ssl`) and prints a `Local` and a `Network` URL, e.g. `https://192.168.1.20:5173/`.
- Vite 8 allows one dev server per checkout; a second one needs `--bypass-lock` (e.g. `npm run viewer:dev -- --port 5174 --bypass-lock`).
- `npm run viewer:build` writes a static viewer to `viewer/dist/` (no house inside). `npm run viewer:preview` serves it with the same `/house/` folder.

URL options: `?colours=finish` starts with the plan's colours instead of the per-kind colours; `?fb=0.8` sets the WebXR framebuffer scale (default 1); `?foveation=0..1` sets fixed foveation (default 1, the strongest).

## Desktop

Click the view to capture the mouse (Esc releases it).

| Key | Action |
|---|---|
| W S or ↑ ↓ | Walk forward and back. Shift runs, Space jumps |
| A D or ← → | Turn left and right (the mouse also looks) |
| Q E | Step sideways left and right |
| F | Fly / no-clip: moving forward follows where you look; Space up, Z down, for drafts with modelling errors |
| 1 … 9, PgUp, PgDn | Jump to a level (spawn point of that level) |
| G | Autopilot: walk the stair that starts (or ends) on this level |
| R | Hide / show the roof |
| C | Colours by surface kind (walls, floors, ceilings, stairs, roof) or from the plan finishes |
| P | Measure the frame rate for 30 s |
| H | Hide / show the help |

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
- `src/materials.ts` gives every surface node its own `MeshLambertMaterial` (P1b paints single wall sides) and switches between colours by node `kind` and the plan finishes.
- `src/collider.ts` merges all triangles into one BVH; `src/walker.ts` is a capsule (radius 0.25 m, 1.75 m tall) that collides with walls, steps up to 0.35 m, follows the floor down 0.4 m and otherwise falls with gravity. Eye height on the desktop is 1.6 m.
- `src/spawn.ts` picks the spawn point of each level from `plan.json`: the point on the floor (inside a room when the plan has rooms) farthest from walls and off the stairs, looking where the view is longest. It also derives the autopilot route over each stair.
- Rendering is kept cheap for the Quest: no shadows or post-processing, hemisphere + one directional light, static matrices.
- The page loads no third-party resources and sets a content-security policy that allows connections to its own origin only (spec §3.2).

The `window.vt` object exposes `walker`, `plan`, `setLevel`, `teleport`, `walk`, `walkStairs`, `measure` and `stats` for debugging and automated tests.

## Limitations

- WebXR code paths are untested on a headset so far; please report Quest 2 numbers with the 30 s measurement.
- No teleport locomotion in VR; no head-bump against ceilings (only walls and sloped surfaces stop the capsule).
- One draw call per surface node: a house with many walls can exceed the draw-call budget. Merging by material for rendering would fix this when needed.
- The house is shown in its own frame (house-local coordinates); placement in the swisstopo world comes in P2.
