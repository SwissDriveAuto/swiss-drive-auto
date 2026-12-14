# Your Map, Your Rules viewer

Web viewer for a house package (spec §5.3, [house schema](../docs/house-schema.md)) and the village package ([`tools/village`](../tools/village/README.md)): walk through the house, or fly over the village with the house placed in it, on the desktop and in the Meta Quest 2 browser (WebXR). TypeScript, three.js and three-mesh-bvh, served by Vite.

## Start

```
npm install
npm run viewer:dev                                        # the fictional sample house
HOUSE_DIR=data/personal/house npm run viewer:dev       # your own house package
MAP_DIR=data/village npm run viewer:dev            # the village (npm run village:build first)
MAP_DIR=data/village HOUSE_DIR=data/personal/house npm run viewer:dev   # the village with your house in it
```

- `HOUSE_DIR` is the house package folder (relative to the repository root, or absolute). It is served in place at `/house/`; nothing is copied. Only `.json` and `.glb` files (and images under `materials/`) are served, so photos or Sweet Home 3D files kept next to the package never leave the machine.
- If the manifest lists no GLBs or one is missing, the dev server first runs `npm run house -- build <dir>`. After editing `plan.json`, rebuild with `npm run house -- build <dir>` and reload the page.
- `MAP_DIR` is the map package folder (a world package, or a village package), served in place at `/village/` (only its package files). With a map and no `HOUSE_DIR`, no house is shown (the sample house has a fictional anchor). `/packages.json` tells the page which packages are served.
- The server listens on all interfaces with HTTPS (self-signed certificate from `@vitejs/plugin-basic-ssl`) and prints a `Local` and a `Network` URL, e.g. `https://192.168.1.20:5173/`.
- Vite 8 allows one dev server per checkout; a second one needs `--bypass-lock` (e.g. `npm run viewer:dev -- --port 5174 --bypass-lock`).
- `USER_DIR` is the folder for user-made data (races, drafts, results, ghosts), default `data/user` (git-ignored). The dev and preview servers create it on the first save; see [Races](#races).
- `npm run viewer:build` writes a static viewer to `viewer/dist/` (no house inside). `npm run viewer:preview` serves it with the same `/house/` folder.

URL options: `?colours=finish` starts with the plan's colours instead of the per-kind colours; `?invertY=1` (or `0`) inverts the gamepad's up and down look; `?padLook=0.5`, `?padSteer=0.5`, `?deadZone=0.2` and `?mouseLook=1.5` set the right-stick look speed, the steering sensitivity, the stick dead zone and the mouse look speed (these win over the [settings](#settings) for that visit and are not saved); `?roads=0` starts with the village roads hidden; `?buildings=facades|coloured|plain` starts with that building look (default: the last choice made with B, at first `facades`; village packages show `facades` as `coloured`); `?ground=game|low|high` starts a world package with the game look of the ground or the aerial imagery in the low or high set (`imagery` means `high`; default: the last choice made with Y or on the settings page, at first the game look); `?quality=low|medium|high` sets the starting graphics quality (default `high`, see [Graphics quality](#graphics-quality)); `?at=E,N[,height[,heading]]` starts a world flying over that LV95 point (height above the ground in metres, default 180; heading in degrees from north, default 0); `?fb=0.8` sets the WebXR framebuffer scale (default 1); `?foveation=0..1` sets fixed foveation (default 1, the strongest).

If the house folder contains [optional furnishings](../docs/house-schema.md#optional-furnishings), the dev and preview servers advertise them automatically. Refresh after replacing the file. Use `?interior=0` to load just the structure. The village keeps its own lighting and controls.

## Desktop

Hold a mouse button and drag to look around. L locks the mouse so it looks without holding a button (Esc releases it). These are the default keys; the [settings page](#settings) re-maps them, and the on-screen help shows the keys in use.

| Key | Action |
|---|---|
| W S or ↑ ↓ | Walk forward and back. Shift runs, Space jumps |
| A D or ← → | Turn left and right |
| I K | Look up and down |
| Q E | Step sideways left and right |
| F | Fly / no-clip: moving forward follows where you look; Space up, Z down, Shift five times faster. For drafts with modelling errors, and for flying over the village |
| = / - | Flying over a village or world: faster / slower, in steps from 20 to 2000 km/h (144 by default; Shift still flies five times faster, up to 2000 km/h). The speed is remembered and is also a slider on the settings page, next to the car's top speed (120 km/h by default, up to 400) |
| 1 … 9, PgUp, PgDn | Jump to a level (spawn point of that level); over the village this also lands you in the house |
| G | Autopilot: walk the stair that starts (or ends) on this level |
| R | Hide / show the roof |
| C | Toggle crouch while walking. Space jumps while crouched. Stand again once clear of the opening |
| M | World package: the full-screen map with place search and routes (see [Map and routes](#map-and-routes)) |
| J | Colours by surface kind (walls, floors, ceilings, stairs, roof) or from the plan finishes (was M before the map) |
| T | Village: show or hide the roads and paths (to compare with the plain aerial imagery) |
| B | Buildings: facades (world packages: windows, doors, wall materials and roof tiles, see [Facades](#facades)), coloured (roofs from the aerial imagery, plaster walls) or plain (one wall and one roof colour); remembered with the settings |
| Y | World packages: cycles the ground: game textures with trees (default), aerial imagery low, aerial imagery high (see [Ground looks](#ground-looks)) |
| V | Village: get into a car on the nearest road, and out again (see [Driving](#driving)) |
| O | Graphics quality: low (the plain look without shadows, as in VR), medium, high (see [Graphics quality](#graphics-quality)) |
| P | Measure the frame rate for 30 s |
| \` (backquote) | Hide / show the frame-rate box at the top left (remembered with the settings; P still measures with it hidden and shows the result as a message) |
| H | Hide / show the help |
| , (comma) | Settings: re-map keys and gamepad, look speed (also the ⚙ button top right) |

## Gamepad

A gamepad works on the desktop alongside the keyboard and mouse, with nothing to set up: plug it in (or pair it) and press any button. Browsers show a pad to the page only after a button press; that first press only switches the pad on (it does not jump or act), and the overlay says "Gamepad active". Pads with the browser's standard mapping are supported (Xbox, PlayStation and most current pads; others are used with the same button numbers, which may not match). The layout appears beside the help (H, or Menu / Options on the pad) while a pad is active. Keyboard and mouse keep working exactly as before, also at the same time as the pad: their inputs add up.

| Pad (Xbox name; PlayStation) | Walking and flying | Driving |
|---|---|---|
| Left stick | Walk and step sideways (analogue speed); click: run until you let go of the stick; flying: five times faster on / off | Steer (analogue) |
| Right stick | Look around (turn and up / down) | Look around the car; the camera swings back when you let go. On the motorbike up / down leans (down: lean back, wheelie) and the stick only looks sideways |
| RT; R2 | Run; flying: up (analogue) | Throttle (analogue) |
| LT; L2 | Flying: down (analogue) | Brake, and reverse once stopped (analogue) |
| RB, LB; R1, L1 | Flying: up, down; walking: LB car / motorbike | LB: car / motorbike |
| A; Cross | Jump | Handbrake (hold) |
| B; Circle | Toggle crouch while walking | Chase / hood camera |
| X; Square | Fly / walk | Back onto the nearest road |
| Y; Triangle | Get into the car; at a race start: get in and start it | Get out; at a race start: start the race |
| View; Share / Create | The map | New checkpoint run; in a race: restart it (hold: abort) |
| Menu; Options | Help and the pad layout; hold it for the settings | Help and the pad layout; hold it for the settings |
| D-pad ↑ ↓ | Next / previous level of the house | |
| D-pad ← → | Roof on / off; walk the stairs | |
| Right-stick click; R3 | Graphics quality | Graphics quality |

- **Sticks:** a radial dead zone of 15 % (no drift), rescaled so the response starts at zero, and a response curve (exponent 1.5 for moving, 2 for looking) for fine control near the centre. Looking turns at up to 150° per second and tilts at up to 100° per second. `?invertY=1` inverts up and down. All of these can be changed on the [settings page](#settings).
- **Re-mapping:** this is the default layout; the settings page re-maps buttons, sticks and triggers, also for pads without the standard mapping.
- **Triggers** are analogue (5 % dead zone): half throttle gives half the engine force, and the throttle, brake and steering reach the car model as analogue values, as the keyboard's full values do.
- **Rumble:** a short knock when the car runs into a building (stronger at speed), a light pulse at each checkpoint and a longer one at the finish, where the pad and browser support it (Chromium's `vibrationActuator`); elsewhere nothing happens.
- **Disconnecting** the pad, even with a trigger or button held, releases everything at once (no stuck throttle); the overlay says so and the keyboard carries on. A pad plugged back in is switched on again by a button press.
- Not in VR: in a WebXR session the Quest controllers are used as before. The mapping is a pure function of the pad state (`src/gamepad.ts`), tested in `src/gamepad.test.ts` with synthetic pads; it has not been tried with a real pad yet.

## Map and routes

A world package built with the `map` layer (`tools/village/README.md`) has a full-screen map: M opens and closes it (also Esc, or View on the pad while walking or flying). Village packages and world packages without the layer show a note instead; nothing else changes. The game is paused while the map is open: no key, mouse or pad input reaches the walker or the car, and the 3D view is not drawn.

- **Moving the map:** north is up. Drag to pan, the wheel or + / − to zoom (from 80 m to 0.15 m per pixel), the arrow keys or W A S D pan, C or Space centres on you. The map shows land cover, water, roads by class, railways, cable cars, buildings when zoomed in, settlement, station and stop names by zoom, your position and heading, the house and the destination, with a scale bar and the attribution.
- **Destination:** click the map (named after a nearby place if there is one), or search: / or F (or a click) in the search box, type part of a name (case, accents and punctuation do not matter; whole names first, then names and words that start with it, then the rest), ↑ ↓ and Enter or a click choose. Delete or the "Clear destination" button clears it.
- **Pad on the map:** left stick pans, RT / LT or the right stick zoom, A sets the destination at the cross in the middle, X clears it, RB teleports to it, Y centres on you, B or View closes the map.
- **Destination label:** a clicked point is named by the address layer: the nearest building address within 30 m ("Street 12, 1234 Locality"), else the street, else the locality, else "Point on the map"; coordinates are never shown. The address tile is fetched when needed and the label updated when it arrives (`src/place-label.ts`). A place from the search keeps its name with the locality added. The label shows in the map panel, the route banner and the arrival message.
- **Teleport:** "Teleport here" in the map panel, T (rebindable, settings group "Map") or pad RB moves you to the destination and closes the map; the flag box and the removal tool's box have "Teleport there". Refused during a race. The point is kept 5 m inside the package. Driving: onto the nearest road within 60 m, facing along it (keeping right), else the nearest free spot on the ground (never inside a building), else a road within 500 m. Flying: your altitude, but at least 5 m above the highest thing at the point (roofs, tree tops, bridge decks and the terrain within 4 m); if the tiles there are not loaded yet you are placed at the safe height known from the tile boxes and lowered to the 5 m rule once they are, unless you move. Walking: on the ground; a point inside a building moves to just outside its nearest wall, facing it, else onto a road within 500 m. While the area loads (up to 12 s) you are held in place with a note; the frame loop does not wait (`src/teleport.ts`, `src/teleport-world.ts`). It works on the national base too, where roads exist.
- **Route:** the fastest route from where you are, by car while driving and on foot otherwise (walkers use paths and never motorways; cars keep to drivable roads and one-way rules), drawn on the map with the distance and time left, and dashed lines from you to the road and from the road's end to the destination. Over the 3D view a panel shows the next turn ("In 300 m turn left onto …", roundabouts with their exit) and the distance and time left; the driving minimap shows the route; a translucent ribbon lies over the road for the next 600 m. Getting into or out of the car gives a route for the new way of travelling; leaving the route (more than 40 m by car, 30 m on foot, 150 m flying, for 2 s, while another road is nearer) gives a new one; near the destination or the end of the road to it the route ends with "You have arrived".
- **Cost:** the road graph and place index load when the map is first opened (8 MB and 0.4 MB for 40 × 40 km, ready in under a second from the local server); a route across the whole area takes about 15–35 ms, a few kilometres about 1 ms; map tiles load as needed. No measurable frame-rate cost while driving with a route.

**Saved key bindings and the new M.** The map took M from the colour toggle, which moved to J. Saved bindings (`vt.settings.v1`) keep the keys their owner chose: when a saved binding of one action uses a key or pad input that another action has only by default (someone who had put M on another action, for example), the action with the default loses it and the browser console says so; the map is then reached with a key set on the settings page.

## Location and coordinates

Below the frame-rate box (or in its place when it is hidden) a small panel can show where you are. Both lines are switched on and off on the settings page (General → Display) and remembered with the settings; both actions can also be given a key there (none by default).

- **Location line** (on by default; world packages built with the `address` layer, see `tools/village/README.md`): on a street, the street with the nearest house number on that street within 80 m and its postcode and locality ("Street Name 37, 9999 Town"); on a street with no house of its own near, the street and the settlement (or its municipality); on a motorway, expressway or ramp its signed numbers ("A2 · E35") and the exit or junction within 600 m ("exit 49 Name"); on a numbered main road without a street name "Road 13"; elsewhere the nearest address within 50 m, else the settlement you are in, else nothing; more than 60 m above the ground (flying) only the settlement. You are on a road within 20 m of its centreline; the road you are on is kept while another is at most 4 m nearer, so the line does not jump between two streets at a corner. The map's side panel shows the same line. Village packages and world packages without the layer show no line.
- **Coordinates** (off by default): WGS84 latitude and longitude (5 decimals, from swisstopo's approximate formulas, about 1 m), LV95 east and north and the height above sea level (LN02) of your feet, or of the car while driving. Works in village and world packages.
- **Cost:** the address tiles (1 km, 10–40 kB each) load around you as needed, at most 36 kept; a lookup reads only the tiles within 600 m, four times a second, and takes about 0.2 ms on the densest tiles of the 40 × 40 km package (decoding a tile about 1.5 ms). A new line is shown only when two lookups in a row agree (so it changes at most twice a second). Measured with the line on and off while walking in a village: 60 fps both ways.
- Desktop only: the VR panel shows the frame-rate box and messages as before.

## Settings

The settings page re-maps the keyboard and the gamepad and sets the look and stick options. Open it with the comma key, the ⚙ button top right (mouse or touch), or by holding Menu / Options on the pad for 0.8 s (a short press still toggles the help, so a long press also toggles it once). It is an overlay over the viewer: walking, flying and driving input pauses while it is open (a car coasts). Close it with Esc, the comma key, Close, a click beside it, or B or Menu on the pad. Every change applies at once and is saved.

- **Keyboard:** each action, grouped as on foot and flying, driving and general; an axis (walk, turn, look, step, fly up and down, throttle, steer) has a row per direction. Choose a key button, then press the new key (6 s, Esc cancels); × removes a key; up to two keys per action. Esc, Tab, F5, F11, F12, Ctrl, Alt, the system key, combinations with them, and the comma key (fixed, so the page is always reachable) are refused with the reason.
- **Gamepad:** the connected pad's name and a live view of what the browser reports (lit buttons, axis bars with values), useful for pads without the standard mapping. A button action takes one button, or a stick pushed one way. An axis takes up to four sources that add up, each a stick axis or a trigger (analogue) with ⇅ to invert it: choose "add: forward" (or the other direction) and move the stick or pull the trigger that way. The pad layout beside the help and the driving hints follow the bindings.
- **Conflicts:** a key or button may mean one thing on foot and another in the car (W walks and throttles); it conflicts only with an action that acts in the same mode, or with a general one. The page then offers to swap (the other action gets the old key), replace (the other action loses it) or cancel.
- **General:** the display (frame-rate box, coordinates, location line; see [Location and coordinates](#location-and-coordinates)); mouse look speed and invert; right-stick look speed (20–150 %, for turning and looking up and down, also around the car), left-stick walking and flying speed (20–100 %), steering sensitivity (20–150 %: lower makes the steering exponent larger, so the response is gentler around the centre while full stick still gives full lock), stick dead zone, the two stick response curves and invert-Y. 100 % is the built-in behaviour. A line below shows, live, what the current stick position gives with these values.
- **Reset:** the keyboard, the gamepad, or everything back to the defaults, each after a confirmation; each option has its own default button.
- **Saving:** in the browser's `localStorage` under `vt.settings.v1`: `{ "version": 1, "bindings": { "<action>": { "keys": [...], "neg": [...], "pad": [...] } }, "options": { ... } }`, with only what differs from the defaults (keys are `KeyboardEvent.code` values, so W A S D stay in place on any layout; pad inputs are `b7` for button 7, `a1-` for axis 1 pushed past half way one way, and axis sources `a0`, `-a1`, `b7`, `-b6`). Unknown actions and malformed entries are ignored on load; data of another version gives the defaults. Where the browser does not allow storage (some private modes) the page says so and changes last until the page is reloaded. Export and Import save and load the same JSON as a file.
- Key names follow the keyboard layout where the browser tells it (Chromium); elsewhere US names.
- Not covered: the VR controllers (Quest) keep their fixed layout; touch controls. Nothing has been tried with a real gamepad yet.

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

**Graphics quality** (same machine and method, coloured buildings, roads on, the house shown; draw calls and triangles include the shadow passes):

| View | Low: draws / triangles / GPU ms | Medium | High |
|---|---|---|---|
| Fly-in, 180 m up | 232 / 929,000 / 0.70 | 615 / 1,075,000 / 1.50 | 615 / 1,075,000 / 1.59 |
| High, 300 m up | 222 / 872,000 / 0.67 | 613 / 1,026,000 / 1.46 | 613 / 1,026,000 / 1.47 |
| Street level, open road | 58 / 703,000 / 0.22 | 403 / 824,000 / 0.84 | 403 / 824,000 / 0.86 |
| Street level, slope | 47 / 494,000 / 0.22 | 222 / 575,000 / 0.59 | 382 / 586,000 / 0.87 |
| House from outside, 12 m up | 212 / 817,000 / 0.63 | 570 / 940,000 / 1.41 | 567 / 932,000 / 1.40 |
| Inside, ground floor | 112 / 860,000 / 0.39 | 441 / 950,000 / 1.02 | 449 / 962,000 / 1.04 |
| Driving, chase camera | 179 / 830,000 / 0.60 | 555 / 925,000 / 1.53 | 556 / 929,000 / 1.50 |

Low is the old rendering (the same counts as before). Medium and high cost about 0.5–0.9 ms more per frame here, mostly the two shadow passes: each cascade draws the shadow casters in it again, and the house's one draw call per surface (about 150) counts twice more, so the draw calls roughly triple near the house. The bigger shadow maps of high cost little over medium on this GPU. The page stays at the display's 60 fps at every level. The roads add one draw call per chunk in view (12–20) and 24,000–60,000 triangles, about 0.03 ms here. On the Quest 2 the same counts apply; its frame time still has to be measured (press P there).

## World packages (loaded by distance)

`MAP_DIR` may also point at a folder of map blocks (`data/ch`, built with `npm run blocks -- build`): the server then shows every built block as one world, in the frame of the block `MAP_START` (default the first), see `viewer/stitch.ts` and the spec's "Map blocks". Blocks built while the server runs appear after a reload.

```bash
MAP_DIR=data/ch MAP_START=2688-1168 npm run viewer:dev
```

`MAP_DIR` may also point at a world package (`npm run world:build`, see [`tools/village`](../tools/village/README.md#world-package-large-areas-loaded-by-distance)); the viewer tells the two apart by the manifest's `format`, and village packages load exactly as before.

```sh
MAP_DIR=data/world HOUSE_DIR=data/personal/house npm run viewer:dev
```

At start the viewer loads the tiles under the house first, places the house on them (anchor, terrain cut, plinth; the building with the house's EGID is left out of the tile that holds it), then flies in as with a village. From then on `src/world-package.ts` streams the tiles every frame:

- **Terrain by screen-space error:** a tile is refined into its four children while one pixel of its aerial image would cover more than τ screen pixels at its nearest point (τ = 3 at low, 2 at medium, 1.5 at high); tiles out of view refine only at 4 × that error, and a refined tile merges again only below τ / 1.2 (hysteresis, no flicker). Within the road radius the terrain is kept at the levels fitted under the roads (8 m posts or finer). A tile is drawn in place of its children until all four are loaded and uploaded, and only tiles whose children were all built are refined, so there are never holes; the roots are always loaded.
- **Layers by distance:** detailed buildings within 1.2 / 2 / 2.5 km (low / medium / high), far boxes within 6 / 10 / 14 km (hidden per 1 km cell where the detailed tile is shown), road surfaces within 0.8 / 1.2 / 1.5 km and only over fitted terrain, road centrelines (driving, minimap, nearest road) within 1.5 km of the player. Loaded tiles stay loaded up to 1.2 × these distances.
- **Budgets:** terrain GPU memory 600 MB / 900 MB / 1.2 GB (textures as RGBA8 with mipmaps plus geometry; on the reference view at the house the wanted terrain is 0.56 / 0.75 / 1.05 GB; when the wanted tiles would need more, τ is raised step by step, and after four steps the radius of the levels kept fitted under the roads shrinks too, and the overlay says "detail cut: budget"); at most 4 / 6 / 6 tile loads at once; 1 / 1 / 2 textures uploaded per frame (`renderer.initTexture`, so no frame uploads many at once); JPEG decoding happens off the main thread (`createImageBitmap` through GLTFLoader). Tiles that are no longer wanted are kept as a cache and unloaded least recently used first (farthest first among equals) once everything loaded (terrain, buildings, roads, cache included) passes 1.5 × the terrain budget + 600 MB (1.5 / 2.0 / 2.4 GB), and after 20 s unused regardless; their geometries, textures and materials are disposed. Loads that are no longer wanted are cancelled.
- **Collision:** the terrain is a height field of the finest loaded tile under a point (no triangle BVH; the cut under the house has no ground); buildings are collision parts of about 250 m, each with its BVH built when the walker or the car first comes near, and removed with their tile. Beyond the area the ground continues at the height of the nearest edge point (an invisible floor), and on foot the walker is held 2 m inside the area with the note "Edge of the world package: there is no data beyond".
- **Look:** each tile is adopted by the lighting when it is loaded and released when it goes (`Graphics.adoptTerrain`, `adoptBuildings`, `release`); far boxes do not cast shadows. The haze thins with the area's size (exponential, about 40 % at 10 km on a 40 km area) and the edge fade widens with it (2 km at 40 km); the far plane is 60 km and the depth buffer is reversed (floating point) so distant buildings and terrain do not fight; `?depth=standard` turns that off. Beyond the area the coarse tiles' terrain continues to the end of their roots and fades into the haze.
- **Overlay:** two more lines: loaded terrain tiles per level (and how many are drawn), detailed + far building tiles, road surface / centreline tiles, loads in flight, tiles waiting for upload, and the estimated GPU memory of the loaded tiles.
- **Ground look:** Y cycles the ground between the game look and the aerial imagery low and high, see [Ground looks](#ground-looks).
- **National base (v0.22):** a canton package built with the national base (`tools/village` "National base") covers Switzerland at levels 0–2 around the canton. Terrain roots are visited only within 45 km of the camera (`TERRAIN_HORIZON`), so the country costs no more than a canton at any one place; screen-space error and the budgets above do the rest. Tiles flagged without imagery (2048) show the game ground in the imagery looks too (`imageryOwner` returns none); a coarse tile that straddles the canton border has an image whose part outside the canton is the neutral "no data" pattern, so in the imagery looks that strip shows grey until a finer tile takes over (game look: no difference). Roads are drawn over tiles flagged as fitted (1024) at their own level, so national roads (fitted at the 4 km level) show within the usual road radius. No 3D trees or cards outside the canton (the ground files that carry trees exist only at the finer levels inside it); forest is the canopy tone. Fog, edge fade and the stop at the edge of the world follow the manifest's area, which is Switzerland's extent. The map shows the country level (32 km tiles) when zoomed out to 700 m per pixel and falls back to a coarser level where a finer one has no tile. *Measured* (canton package with the national base, 1600 × 900, headless Chromium, high, game look): air views outside the canton (a lake, the high Alps, the country's corners, outside the border) 60 fps median with 76–210 MB estimated GPU memory and 35–55 terrain tiles shown; inside the canton 58–60 fps median, 250–400 MB; a tile settles within about 9 s after a jump across the country. A 60 s flight at 2,000 km/h across the plateau kept the terrain estimate between 88 and 161 MB and the JavaScript heap under 370 MB, with tiles unloaded as it went and no failed loads. Driving the motorway out of the canton for 10.7 km at up to 108 km/h (one tunnel hopped): the car stays on the road surface (0 to −0.15 m from the road under it), the location line shows the motorway number and the next exit, 55–60 fps. No console errors.
- **Tile sources:** tiles are fetched through a `TileSource` (`PackageSource` reads the served package). A `TileFallback` can be passed to `WorldStreamer`: it is asked for any file the package does not have and may add terrain tiles beyond the package's area (`terrainTiles(manifest)`, as manifest tuples). This is the hook for streaming swisstopo imagery beyond the downloaded area later; this version has no such source: the terms of the geo.admin.ch tile service were checked and do not clearly allow a caching relay (spec §12, v0.21). Terrain, buildings and roads cannot be streamed at all: they must be downloaded and built.

## Ground looks

Three looks of a world package's ground on the `ground` action (Y, the settings page's Display list, `?ground=`): **game** (the default: textures and trees from the land cover, see below), **imagery low** (SWISSIMAGE 2 m: the low set of the package, about 2 m per pixel at best) and **imagery high** (the high set: 10 cm imagery where it was downloaded, the low set elsewhere). The aerial imagery is a reference to compare the game look with.

- **Format version 2** (`tools/village` "Format version 2"): a terrain tile is its heights (`terrain/<level>/<x>_<y>.bin`, gzip, about 80 kB); the viewer decodes it (`DecompressionStream`, `tools/village/world/terrain-format.ts`) and makes the mesh: positions per tile, and texture coordinates and triangles shared by every tile (one GPU buffer each). The images are files of their own (`imagery/<set>/<level>/<x>_<y>.jpg`), decoded off the main thread (`createImageBitmap`).
- **Which image a tile shows** (`imageryOwner` in `src/tiles.ts`): its own in the look's set, else its nearest ancestor's (in the high look the low set where there is no high image), as the part of the ancestor's texture under the tile: the texture shares the ancestor's GPU texture (same source, no upload) with an offset and scale. While a finer image loads, the nearest loaded coarser one stands in, so a tile is never blank. An image stays loaded while a shown tile uses it.
- **Switching** never reloads terrain: entering an imagery look loads the images of the shown tiles; the game look loads none and drops them least recently used like any tile. Memory estimates for the budget count each image on the tile that owns it.
- **Measured** (reference dev machine, whole-canton package, 1600 × 900, headless Chromium, quality high; estimated GPU memory wanted for terrain and images in game / low / high): air view inside the 10 cm area 152 / 611 / 1,145 MB (high reaches the 1.2 GB budget and raises τ a little); air view outside it 134 / 695 / 695 MB (high shows the low set there); at the canton's edge 107–143 / 395–453 / 395–542 MB. 60 fps median in every look and place; a 70 km flight across the canton in the game look at 600 m/s, 60 fps median (95th percentile 33 ms, 16 frames over 50 ms), no failed loads, no console errors.
- **Version 1 packages** (terrain GLBs with the image inside, e.g. an older `data/world`) still load: their one imagery set is shown as high (Y skips low, and the note says so), and the game look loads them without the image as before.

## Ground: game look

The default look of a world package's ground (see [Ground looks](#ground-looks)): textures and trees made from the swissTLM3D land cover that the build bakes per terrain tile (`ground/`, see [`tools/village`](../tools/village/README.md#layout)). The choice is remembered with the settings; `?ground=` sets it for one visit. A village package, or a world package built without the ground layer, shows a note instead. Buildings, roads and the house are unchanged (the roofs keep their colours from the imagery).

- **Ground material** (`src/ground-material.ts`): the terrain gets a lit Lambert material (so the sun, the shadows and the haze work as on the buildings, at every quality) whose colour comes from the tile's land-cover mask (two 256 px textures per tile, the shares of eight classes; grass is the rest) and two 256 px detail textures made in code at start (about 0.3 s; no downloaded assets): grass with tufts and a finer sample close up, forest floor and canopy, rock, pebbles, scree, fields, and two noise scales. Borders between classes are blended softly from afar and sharpened into a ragged edge near the camera; steep slopes (over about 45°) turn to rock projected from the sides, ground above about 2,650 m to snow; colour noise at 730 m and 3 km and fields of a few hundred metres hide the tiling. Water is flat (its normal points up), with a little ripple and the sky reflected by a Fresnel term. Normals are computed from the tile's height grid when it is loaded.
- **Trees, three steps by distance** (`src/trees.ts`, `src/tree-impostors.ts`): close up, low-poly broadleaf trees (a trunk and a bumpy icosahedron crown, about 13 m) and conifers (a trunk and three stacked cones, about 18 m), each turned, scaled and tinted on its own in the vertex shader, one instanced mesh per species per 500 m ground tile, with simpler shapes in cells beyond 400 m; at middle distance, cards (impostors): camera-facing pictures of the same two trees, painted in code at first use (side and top views ray-cast from the 3D shapes, with a normal map so the sun and sky light them like the 3D trees, and the haze), one instanced mesh per 1 km cell, turning from the side picture to the top picture as the view looks down; far away, the canopy tone of the ground. Trees are planted deterministically on a 6.3 m jittered grid where the mask has forest (kept with the forest's share), never on rock, snow, water, gravel (roads, paths, yards round buildings) or asphalt, nor where the house stands, and at the single trees of the mask; conifers become more common from 750 m to 1,450 m above sea level. Each tree has a rank, nested in blocks of grid points so the trees under any rank are spread evenly and a far cell plants only those; the shaders show a tree while its rank is under the density at its distance (all within `full`, then (full / distance)² to the 3D radius, then (radius / distance) for the cards), growing it in and making the remaining trees larger with distance, so density falls off without popping. A tree keeps its place, size and colour when it changes step: the 3D trees dither out over the last 15 % of their radius while the cards fade in. Budgets (low / medium / high): 3D trees within 600 / 900 / 1,200 m, all of them within 160 / 260 / 360 m, casting shadows within 0 / 200 / 300 m; cards to 2.5 / 4.5 / 7 km. Planting shares 2 ms per frame, nearest cells first; cells are looked up again only after the camera moved 20 m or a tile was loaded.
- **Clear of roads and buildings (v0.20):** a generated tree stands only where its crown (the species' crown radius times its size and spread) plus 0.5 m stays off every drawn road, track and bridge 2 m wide or more and every building's plan rectangle, and its trunk plus 0.5 m off narrower paths (the canopy may close over a footpath, not over a road). The test reads the clearance plane of the tile's ground file (the distance to the nearest road or building edge, baked by the build from the exact road lines, neighbouring tiles included, see [`tools/village`](../tools/village/README.md#layout)), so the cards 7 km away obey it as well as the 3D trees, without loading any road data; tunnels do not count, water and rock still exclude as before. Mapped single trees are kept where the data has them (the build moves one out of a carriageway). On 400 random 500 m cells of the 40 km test area the generated trees whose crown overlaps a road fell from 28,865 of 1,762,915 (1.6 %; 2,765 trunks on the road, 462 crowns over a bridge) to 0 of 1,713,381, trunks on narrow paths from 8,814 to 0; 2.8 % fewer trees in all. *Edits:* `TreeEdits` (`src/trees.ts`) holds a designer's removals (a point: the generated or mapped tree within 1.5 m goes) and placed trees (position, species, size, turn; no rule removes them), passed to `plantTrees` and to the world package through `setTreeEdits`; there is no editor or storage for them yet.
- **Collisions (v0.20):** in the game look the walker and the car hit tree trunks: a vertical cylinder per tree (0.2–0.5 m radius by the trunk's size, 5.5 m high for broadleaf trees, 4 m for conifers), pushed out like a building wall, so the car stops or slides along and the walker steps round. Only trees drawn as 3D trees at that distance collide (the same rank test as the shader), looked up per 500 m cell in a hash of 8 m squares made at first use, so a collision test costs a few comparisons. The chase camera ignores trunks. Flying never collides, the imagery look has no trees and no tree collisions. The "Tree collisions" option on the settings page (Display, default on) and the unbound "Tree collisions on / off" action switch them; off, the car and the walker pass through trees and buildings still stop them.
- **No popping in motion (v0.20):** cells are planted ahead of need: within the radius plus 60 m, and round a point 1.5 s ahead along the motion (at most 600 m; the speed smoothed over 0.3 s, a teleport resets it), nearest to either first, sharing the same 2 ms per frame; the 500 m ground files are fetched for that ring too. A new cell fades in over 0.7 s (dithered, per cell: a two-float vertex attribute), a cell planted again with more trees fades in only the new ones, and a cell planted again from finer land cover crossfades with the old planting, so a forest never jumps. Tree shadows fade over the last fifth of the shadow distance instead of switching off. Measured in motion (high, 1600 × 900; a sample of every eighth tree's shader visibility, a pop being a tree in view that goes from under 0.15 to over 0.85 within two frames): flying at 250 m/s over forest 15 → 0 pops in 12 s (visibility jumps of 0.5 or more 52 → 13), driving a forest road at 120 km/h 26 → 0 in 30 s. Static views keep the same draws, triangles and 16.7 ms median frame; driving 1.8 km of forest road at high, four interleaved pairs on a GPU shared with other work, gave median frames of 28–44 ms before and 26–43 ms after, with no consistent difference.
- **Loading:** version 2 terrain tiles carry no image, so the game look loads only the tile's ground file. For version 1, in the game look a terrain tile is loaded with its image stripped from the GLB before parsing (`src/glb.ts`), so the JPEG is neither decoded nor uploaded; the tile's ground file (gzip, about 11 kB, at most 77 kB) comes with it. Tiles already loaded with their image keep it, so switching back is instant; tiles loaded without one are reloaded in the background when switching to the imagery and show the game look meanwhile. Trees exist only in the game look.
- **Measured** (reference dev machine, 40 × 40 km package, 1600 × 900, headless Chromium; imagery → game, with the cards): air view over the forest at low 29 → 55 draws, 1.2 → 2.0 million triangles; medium 358 → 418 draws, 1.9 → 4.1 million; high 485 → 588 draws, 3.2 → 8.1 million (about 41,000 3D trees and 76,000 cards); 60 fps in both looks at every level. Estimated GPU memory there: 705 → 146 MB (low), 750 → 200 MB (medium), 1,179 → 290 MB (high); the cards' atlas is 0.3 MB. Driving 2 km at 120 km/h (the car moved along the roads each frame, two runs each, frames over 20 ms of about 3,000): imagery 300–530 (low), 600–610 (medium), 620–640 (high); game 345–500 (low), 785–790 (medium), 1,000 (high). The median frame stays at 16.7 ms. Profiling showed that the long frames follow GPU time spikes while tiles stream in (headless Chromium reads every frame back, so a slow GPU frame is a long frame); script time is about 5–7 ms per frame in both looks, tree planting stays under 0.1 ms per frame on average (it was up to 17 ms per cell before the nested ranks) and decoding the ground files under 1 ms. The game look still has more long frames than the imagery at medium and high; the numbers vary by about ±50 % between runs on a shared GPU.
- **Limits:** swissTLM3D covers Switzerland only, so the ground beyond the border is plain grass; there are no fields, vineyards or gardens in the land cover, so open ground in the valleys is grass with procedural field patches; tree collisions are trunks only (crowns and branches let you through, a fallen tree or a hedge is not in the data); the game look is desktop only like the rest of the world package.

## Facades

B cycles a world package's buildings through three looks: facades (the default), coloured and plain. The choice is remembered with the settings; `?buildings=facades|coloured|plain` sets it for one visit. Building tiles built before v0.17 have no facade attributes and show the coloured look in their place (B then notes that the buildings layer needs a rebuild with `npm run world:build -- --layers buildings,far`). Village packages and the owner's house keep their own looks.

- **How:** the build stores two small vertex attributes on every wall vertex (see [`tools/village`](../tools/village/README.md#world-package-large-areas-loaded-by-distance): the position along its facade and above the building's base, the ground line, the facade's length, eaves, ridge and a style with material, storey height and seed). `src/facade-material.ts` patches the existing wall and roof materials, so the facades cost no extra draw calls and no textures beyond one 256 px tiling detail texture made in code (stone courses, plaster, wood grain, noise). The wall shader lays out storeys (a taller ground floor), bays and windows in facade coordinates, so windows never slide round corners or stretch on slopes; it keeps margins at the facade's ends, leaves out windows that do not fit under the eaves or the gable or would sit below the ground line, and draws frames, mullions, sills, shutters (older plaster, stone and wood houses), curtains, a door here and there, hall gates and ribbon windows, cladding on halls and sheds, a plinth and an eave band. Glass is dark and reflects the sky by a Fresnel term. Detail is antialiased by its screen size and fades to the facade's average tone at a distance, which the far boxes also use, so near and far match. Roofs get a pattern aligned to their slope over the colour from the aerial imagery: clay tiles, slate or stone slabs higher up, metal seams on grey roofs, gravel on flat roofs, and faint weathering. On low quality the glass reflection and the roof pattern are left out.
- **Measured** (reference dev machine, 40 × 40 km package, 1600 × 900; render = GPU time of one frame, coloured → facades): start view at low 0.75 → 0.83 ms, medium 1.75 → 2.02 ms, high 2.05 → 1.99 ms; in a street at low 0.43 → 0.46 ms, medium 2.70 → 2.70 ms, high 3.09 → 2.82 ms; the same draw calls (212 / 618 / 655 at the start view, 84 / 1,192 / 1,229 in the street) and triangles in both looks; 60 fps (median 16.7 ms) at every level at the start view, in the street and driving 2 km at 120 km/h. Frames over 20 ms while tiles stream in during the drive vary from run to run (coloured 311 / 342 / 350, facades 61 / 241 / 107 of about 3,300). The facade attributes add 16 bytes per wall vertex and are uploaded in every look: the building tiles grew from 564 MB to 763 MB on disk and the far tiles from 94 MB to 104 MB; the viewer's GPU estimate counts the extra bytes. The detail texture is about 340 KB on the GPU with its mipmaps.
- **Limits:** the facades are generic, not the real openings of any building (which is also what the privacy model asks for); windows follow storeys guessed from the eave height, so split-level and very irregular buildings get a regular grid; walls that swissBUILDINGS3D splits into small pieces or that lean get no windows; balconies, dormers and roof windows are not modelled; there is no wall relief, so frames and shutters are flat paint.

## Graphics quality

O (or the right-stick click on a pad) cycles the graphics quality; `?quality=low|medium|high` sets the start (default high). The overlay shows the level (`gfx high`). In a WebXR session the viewer always uses low (spec §4: no real-time shadows on the Quest 2), and returns to the chosen level afterwards.

| Level | What it does |
|---|---|
| low | The look before graphics step 1, pixel for pixel: flat sky colour, linear fog, a bright hemisphere light and a weak directional light, no shadows, no tone mapping, the aerial image unlit. |
| medium | A sun with real-time shadows: three.js `SunLight`, two cascaded shadow maps of 1024² fitted to the view (to 200 m from the camera near the ground, further when flying high, up to 1.2 km), filtered softly; a gradient sky with a sun glow, exponential haze, an edge fade of the village square into the horizon colour, a hemisphere fill in the sky's colours, neutral tone mapping. |
| high | As medium with 2048² cascades reaching 320 m near the ground (up to 2 km when flying). |

- **The sun** stands at a fixed bearing of 130° (south-east) and 48° above the horizon: the shadows baked into the SWISSIMAGE imagery (seen from straight above, north up) point north-west, about as long as the trees and houses casting them are high, i.e. a summer late-morning sun. New shadows therefore fall where the photo already has them; an afternoon sun would have drawn a second set of shadows in the other direction.
- **Shadows:** buildings, the house and the car cast; the terrain does not (the photo already has its shading), so the ground never shows shadow acne. The cascades are bounding spheres snapped to the shadow-map texel grid, so they do not shimmer when the camera moves or turns; the shadow distance changes only in quarter-doubling steps of the camera's height. Village buildings cast with the faces turned away from the sun (no acne on lit walls and roofs); the house's roof sheets cast with both faces, so no sun leaks in where the roof does not meet the walls.
- **Terrain and roads** keep their unlit look (the photo or the road colour as it is) and are only darkened by the sun's shadow, towards a bluish skylight tint and less where the photo is already dark, so a building's new shadow over its shadow in the photo is not twice as dark. They have no shadow-lookup offset, so shadows touch the walls that cast them. This is done centrally in `Graphics.adoptVillage`: every unlit (`MeshBasicMaterial`) terrain or road material is swapped for a Lambert copy (same map, colour, vertex colours, side, polygon offset, transparency and `onBeforeCompile` patch) that outputs the colour times the shadow term; a lit road material simply receives shadows.
- **Buildings and the house** are lit by the sun and the hemisphere; the vertex colours and the B switch are unchanged. Inside the house the hemisphere fill turns into the old look's bright one within about half a second (like eyes adapting), so rooms the sun does not reach stay as readable as before; sunlight falls through the openings onto the floors. No ambient-occlusion pass: screen-space AO would need a post-processing chain, and the coloured buildings already have a darker wall foot in their vertex colours.
- **Haze and the edge:** fog `FogExp2` of the horizon colour (density 0.00036 per metre, about 12 % at 1 km and 40 % at 2 km); within the last 350 m of the village square terrain, roads and buildings fade into the same colour, which is also the sky below the horizon, so the square's edge disappears.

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

With a gamepad: RT throttle, LT brake and reverse, left stick steers (all analogue), A handbrake, B camera, X back onto the road, View new run, Y get out (see [Gamepad](#gamepad)). R, C, T, B, O, P and H work as usual while driving; F, Space (jump), G and the level keys wait until you are out of the car. The keys are shown bottom left while driving.

- **The car:** an arcade model (`src/vehicle.ts`) stepped at a fixed 120 Hz, so it behaves the same at any frame rate: about 0–100 km/h in 6 s and 123 km/h top speed on paved roads; tracks (up to about 75 km/h) and paths (about 57 km/h) are slower and less grippy, open ground (about 46 km/h) slower still, and leaving the road fast slows the car hard. Steering is a bicycle model with less lock at speed and cornering limited by the grip; the four wheels sample the ground, so the car pitches and rolls with the terrain, slows uphill, and leaves the ground over sharp crests at speed. Bridge decks from the centrelines carry the car (within 1.5 m above its wheels, so roads under a bridge stay under it). **Road surface (spec v0.12):** on a road the car drives on the package's smoothed driving profile (height and cross-fall, the same surface the road meshes are built from, so the wheels stay on the drawn road within a few centimetres), on a junction patch on the patch as drawn, and within 2 m beside a road on a blend into the terrain; where ribbons overlap, on the one drawn on top; where the terrain beside a road is too steep to stand on, the road still carries it. Small terrain errors and the 2–8 m terrain grid no longer shake the car: over a 1.1 km test route at about 67 km/h the vertical acceleration fell from 10 to 1.4 m/s² (95th percentile) and from 36 to 7 m/s² (peak), and the car left the ground for 5 frames instead of 192. Older packages without profiles drive on the terrain as before. Buildings and the house stop it: three spheres (0.9 m radius) along the body against the per-chunk collision geometry, reaching down to 1 m above the wheels, so a building whose top the data puts just above a road on a slope does not block it; a hit removes the speed into the wall and part of the rest, so the car stops or slides along. No damage.
- **The goal:** a checkpoint run. A green start gate on the road nearest the site centre and six yellow checkpoints at increasing distance from it, chosen from the drivable roads by a seeded random generator (N picks the next seed). Only the next checkpoint is shown, as a translucent light column that fades out upwards and pulses softly, with a ring on the ground marking its 9 m catch radius; the one after it is a faint blue hint. The beacons fade when the camera is close (so they never hide the road) and with distance, and exist only while driving (`src/beacon.ts`). The clock starts at the gate and stops at the last checkpoint; the best time per run is kept in the browser's `localStorage`. A chevron with the distance over the next checkpoint (or, off screen, an arrow at the screen edge) points to it, as in races; the dashboard shows speed, the checkpoint count, the distance, the time and the best time.
- **Minimap:** heading-up, 260 m to the edge, roads by surface (paved light grey, tracks sand, paths brown), the next checkpoint filled (held at the rim when far) with a dashed line from the car and a pulsing ring, later ones as rings, N on the rim.
- **Camera:** the chase camera follows smoothly behind and above, never closer than 0.8 m to the ground under it and never behind the first building between it and the car; X switches to the view over the bonnet.
- **Cost:** the car is 24 small meshes and the beacons at most 4 more (a column and a ring for the next checkpoint and the one after); the minimap is a 2D canvas redrawn each frame from the road grid. Measured on the reference dev machine (headless Chromium on the RTX 3070, 1280 × 720): 60 fps (the display's limit) while driving, about 1.3–1.9 ms of JavaScript per frame including the physics.

### Motorbike

A motocross bike is the second vehicle (spec §12, v0.26; `src/bike.ts`, `src/bike-model.ts`). **F3** (pad **LB**, walking or driving) switches between the car and the bike, in place and at the same speed; before getting in it picks the vehicle V gives you. The choice is remembered (settings page, "Vehicles and speed": vehicle and the top speeds of the car and the motorbike, both 300 km/h by default since spec v0.32; 120 and 100 km/h are the built-in models' own).

| Key (on the bike) | Pad | Action |
|---|---|---|
| W S A D, Space, X, U, N, V | as for the car | as for the car; X switches the chase camera and the view over the bars |
| Q | Right stick down (pull it towards you) | Lean back: with throttle, a wheelie; in the air, nose up |
| E | Right stick up | Lean forward: with hard braking, a stoppie; in the air, nose down |
| F3 | LB | Car / motorbike |

On the bike the right stick's up / down is the lean (analogue, never inverted), so the camera only looks sideways with it (left / right as before). Q and E ramp in over about half a second, so a tap is a small lean. Both keys can be re-mapped on the settings page.

- **Riding:** it accelerates faster and turns tighter than the car and leans into corners; the top speed is lower (about 100 km/h on paved roads). It is narrow, so it slips through gaps, and lighter in the air, so ramps throw it further.
- **Wheelies:** lean back with throttle. The front rises towards an angle set by how far you lean and how hard you accelerate (less at speed). The bar under the speed shows the pitch: the mark is the balance point (49°); past it the bar turns red and the bike keeps going over unless you ease off the lean or the throttle, or touch the brake. At 74° it loops out. With full lean and full throttle it loops out below about 65 km/h and holds about 36° above it, so start a long wheelie at speed and feather it. Steering is weak on the rear wheel. The meter counts the current wheelie (time and metres), the last and the best.
- **Jumps:** in the air lean back / forward pitches the bike, and steering turns the bike and its flight together (arcade air control, v0.32), so steering in the air never lands it sideways. Let go of the lean and the bike settles towards its flight path but never nose-down, so a jump without input lands on both wheels, however long. Land on both wheels or the rear wheel, straight and level, and the speed is kept (landing on the rear wheel rolls straight into a wheelie); nose-first (leant forward), thrown sideways or tilted it crashes.
- **Crashes:** a loop-out, going over the bars, a bad landing or a wall at more than 25 km/h throw the rider off; the bike slides and falls over, and after about 2 s it is put upright where it fell. A slower knock only stops it. The pad rumbles.

### Road tunnels

World packages built since spec v0.27 have road tunnels (manifest key `tunnels`); older packages load as before, without them.

- **Look:** each tunnel line of a loaded centreline tile becomes a tube (`tunnel-mesh.ts`): concrete walls and an arch, a dirty base, a lamp every 12 m on the crown with pools of light on the walls and on the road (the road shader darkens tunnel roads), rock outside. At each portal a collar and a head wall. One unlit material, no light sources; the tubes cast the sun's shadow, so the car inside is in the dark.
- **Opening the hill** (`tunnels.ts`): the terrain materials discard what lies in the opening boxes of the portals nearest the camera (at most 32 boxes within 2 km, only where the tube is loaded), the same test at every level of detail. Trees and tree cards are not planted in an opening or in front of a head wall, and the terrain does not collide where it is not drawn.
- **Car:** the deck is the ground while the wheels are in the tube, whatever the terrain above; the walls, arch, collars and head walls stop it (the `tunnels` collision part). The chase camera stays under the roof and the walls stop it like a building; the hood camera is unchanged. U puts the car into a tunnel only from inside it; random checkpoints are never in a tunnel.
- **Walking and flying:** the walker walks in on the deck; flying inside a tube stops at its deck, not at the hilltop. The location line starts with the tunnel's name. Routes go through tunnels and their ribbon follows the road down into them.

## Races

Races are made in the viewer and saved as JSON files in the user folder (`USER_DIR`, default `data/user`). They need a world or village package with roads. Spec: §12 "User-made races (v0.23)".

**Playing.** Each race with a start shows a magenta light column with a green arch at its start (grey, without the arch, when the race cannot be driven yet), a round chequered icon draped on the road with a chevron pointing the way the race goes, and its name floating above, readable from about 80 m and hidden beyond 450 m (`src/start-marker.ts`, one shared texture and two shared materials for all starts). The map shows a flag per start (magenta when it can be started) and the minimap a dot. Within 25 m of a start (and 60 m in height) a panel in the lower middle of the screen shows the race's name, kind and laps, length and best time for the current vehicle, with a button that has the key cap and the pad glyph (Enter / Y); click it or press the key (`src/race-prompt.ts`). It also shows on foot or flying ("Get in and start"). When the race cannot start it says why and offers the remedy: still open in the editor ("Close editor and start"), unsaved changes in a draft ("Save and start"), not drivable ("Edit on the map"). Closing the editor says how to start the race. The map's Races panel (M) lists the races with Start (it routes the start and, more than 200 m away, teleports there first), Route, Edit and the rest; clicking a start flag on the map opens a box with the name, best times, why it cannot start, and Start, Route there, Teleport there and Edit. Starting puts the car on the start line, stopped; the clock starts when the car moves. Drive through the yellow arches in order, in their direction: the next arch is bright with a tall light column, the one after faint. A chevron with the distance floats over the next gate while it is on screen (it shows through trees and stays readable from far); when the gate is off screen an arrow at the screen edge points to it (left, right, or down at the bottom when it is behind), and the minimap draws a dashed line to it with a pulsing ring (`src/guide.ts`, `src/drive-hud.ts`; the same guide serves the random checkpoint run). The dashboard shows the time, gate i/n, the lap, the split against your best and hints (missed gate, wrong way); the finish shows a summary and saves a new best with its ghost. N (pad View) restarts, Backspace (pad: hold View) aborts. While a race is on, the random checkpoint run is hidden.

**Ghost car.** The best run is replayed as a translucent car from the moment the clock starts; it does not collide. Settings → Display → Ghost car (default on).

**Car or motorbike.** Either vehicle can drive any race. Best times and ghosts are kept per vehicle: the result file keeps the car's at its top level (older files are the car's) and the bike's under `bike`; the bike's ghost is saved as `ghosts/<race id>-bike.json`. The ghost is drawn as the vehicle that set it, and the list, the map and the HUD say "best (motorbike)" for the bike. Switching vehicle (F3) during a race restarts it with that vehicle's best and ghost.

**Designer on the map.** In the Races panel: name a race and press New, or Edit, Rename, Duplicate, Delete (twice; the file goes to the trash folder). While editing:

| Input | Action |
|---|---|
| Click on the map | Add the current tool's item on the nearest road, facing along the road the way the race goes (a checkpoint after the selected one, else at the end) |
| Shift + click, drag | Place it freely; the drag sets its heading |
| Drag an item | Move it (it snaps to the road again; with Shift it does not) |
| Drag the round handle | Turn the selection |
| 1 2 3 4 5 | Tool: checkpoint, start, finish, ramp, remove object |
| 0 | Select / move |
| [ ] | Select the previous / next item |
| ; ' or Shift + wheel | Narrower / wider by 0.5 m |
| \ | The race default width again |
| Delete | Delete the selection |
| Ctrl+Z, Ctrl+Y | Undo, redo |
| Ctrl+S | Save |
| Pad A | Select the item at the cross, or add one there |

The panel has the race settings (point to point or circuit with laps, default gate width, "always show its ramps"), the selection's fields (width with "Use race default", heading in degrees from north, then the buttons test from here, insert after, delete, earlier, later; a finish has test from here too; for a ramp length, width, angle and boost), the length along the roads, Undo, Redo, Save, Edit in 3D, Test drive and Close. The number fields change with the wheel. A new checkpoint takes the width of the checkpoint made before it, custom or default; "Use race default" makes later ones follow the default again. Unsaved changes are kept in a draft after 3 s without changes and offered again on the next Edit.

**Test from here.** The button on a selected checkpoint or finish (F9 in the world designer) closes the map and puts the car, stopped, about 32 m before that gate on its approach (along the road route from the gate before when the map's road graph is loaded, else on the line from the gate before snapped to the road, else back along the gate's heading), facing it, so its arch is ahead; that gate is next and the ones before count as passed. When the gate before is nearer than 40 m the car starts 6 m after it (checkpoint 1: on the start line). A spot inside a building puts the car on the nearest road instead (`src/race-approach.ts`).

**Designer in the world.** F2 (or Edit in 3D) turns it on, walking, flying or driving; F2 again turns it off. A panel shows the selection with number fields. These keys work only while it is on (and win over the same keys elsewhere):

| Key | Pad | Action |
|---|---|---|
| Insert | R3 | Add a checkpoint here (in the car exactly where it stands; on foot on the road beside) |
| Home | | Add a ramp 4 m ahead |
| [ ] | D-pad ← → | Previous / next item |
| / | | The nearest item |
| ; ' | D-pad ↑ ↓ | Narrower / wider |
| \ | | Race default width |
| . | | Move the selection here |
| Numpad 8 2 4 6 | | Nudge it 0.5 m forward, back, left, right (as you look) |
| Numpad 7 9 | | Turn it 5° left / right |
| Delete | L3 | Delete (press twice) |
| End | View | Save |
| F9 | | Test drive from the selected checkpoint or finish, else from the start (not counted) |
| F4, Numpad 0 | | Remove the building or tree at the crosshair (press twice; a tree: only in this race) |
| F8, Numpad . | | Remove the tree at the crosshair from the map (after F4 has picked it, or press it twice) |
| Ctrl+Z, Ctrl+Y | | Undo, redo |

All of these can be re-mapped on the settings page (group "Race designer").

**Removing buildings and trees.** While a race is edited, a building or a tree that is in the way can be taken out. In the world, aim the crosshair at it and press F4: it gets a red outline and the panel asks; F4 again removes it (a building from the map, a tree only in this race), F8 removes a tree from the map, Cancel or a new aim forgets it. On the map, tool 5 (Remove object) asks about the building under a click, or a tree near the player (trees are only planted around the player; farther away remove them in 3D); click again or press a button to remove it. "Undo removal" in the panel takes the last removal back for 60 s. A building is gone everywhere: walls, roof, far box, collision and shadow; a race-only tree only while that race is edited or run.

Removed objects are drawn on the map while a race is edited (box "Removed objects" bottom right, "Also the restored ones" for the grey dashed restored markers): a building's outline with a cross, a tree as a circle with a cross, red from the map and orange only in a race. Click a marker for its details, Restore and Remove again. Settings → Removed objects lists them all, filtered by kind (all, buildings, trees) and state (removed, restored), with Restore, Remove again and Show on map.

They are saved in the user folder as `removals/buildings.json` and `removals/trees.json` (collection `removals`, one document per kind): `{ format: "village-twin-removals", version: 1, id, kind, records: [{ id, kind, scope: "map"|"race", race?, e, n, ref?, building?: {w, d, ring?}, tree?: {species, scale, rank, grid}, label, deletedAt, restoredAt?, history: [{action: "delete"|"restore"|"redo", at}] }] }` with LV95 positions. `deletedAt` is the first removal and never changes; Restore sets `restoredAt`, Remove again clears it, both add to the history. A record finds its object by the swissBUILDINGS3D id first, else by the nearest one (3 m for buildings, 0.75 m for trees). A duplicated race gets copies of its race-only removals; a deleted race keeps them without effect. Code: `src/removals.ts` (records), `src/removal-tool.ts` (designers, map, settings), `src/world-package.ts` (hiding in the tiles).

**Ramps.** A wedge with chevrons that the car drives up and jumps off; the walker walks up it too, and its sides stop both. At 0° (Steepness 0) a ramp is a flat boost pad on the road: no jump, only its boost when driven over in its direction. Boost modes: percent (default +50 %), target (to 100 km/h) and add (+50 km/h), applied once per pass over 0.25 s, capped at 2000 km/h (each up to 2000), and above the car's top speed. At such speeds the vehicles cut each physics step into parts of at most about 0.3 m of travel, so they do not pass through walls or gates; the world's tiles cannot load as fast. Ramps are in the world while their race is run or edited, or always if the race says so.

**Storage.** `GET /api/user/<collection>` lists, `GET`, `PUT` (JSON) and `DELETE` on `/api/user/<collection>/<id>` read, write and trash a document; collections `races`, `drafts`, `results`, `ghosts`, `removals`; ids are slugs. Files are `<USER_DIR>/<collection>/<id>.json`; the previous version of each is kept as `<id>.json.bak`, and a delete moves both to `trash/<collection>/<id>.<time>.json`. Every document has `format` (`village-twin-race`, `village-twin-race-result`, `village-twin-ghost`), `version` (1), `created`, `updated` and `package` (the world package's format, origin and build time). A race is `{ id, name, kind: "sprint"|"circuit", laps, gateWidth, start?, finish?, checkpoints: [{x, z, yaw, width?}], ramps: [{x, z, yaw, length, width, angle, boost: {mode, value}}], showRamps }` in the world frame of its package (metres from the package origin, x east, z south, yaw anticlockwise from north). A ghost is base64 of 18 bytes per sample at 10 Hz. Back up or share races by copying the folder.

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
- `src/scenery.ts` is what the viewer needs from a village or world package; `src/tiles.ts` chooses the world tiles to draw, load and unload (pure, tested); `src/world-package.ts` streams them (loads, uploads, visibility, disposal, collision, house cut).
- `src/village.ts` loads the village chunks (terrain, roads, buildings), merges buildings per chunk, leaves out the one the house replaces and switches the building look; `src/placement.ts` places the house in the world frame; `src/world.ts` combines the collision parts.
- `src/materials.ts` gives every surface node its own `MeshLambertMaterial` (P1b paints single wall sides) and switches between colours by node `kind` and the plan finishes.
- `src/vehicle.ts` is the car model (pure, no rendering); `src/roadnet.ts` indexes the road centrelines and junction patches on a 32 m grid (the driving surface under a point, bridge decks, nearest road); `src/road-material.ts` makes the road texture and material; `src/race.ts` plans and times the checkpoint run; `src/drive.ts` gets in and out, steps the car and places the camera; `src/car.ts` builds the car from primitives; `src/drive-hud.ts` draws the dashboard and the minimap; `src/beacon.ts` draws the checkpoint beacons.
- `src/bindings.ts` is the table of every bindable action with its default keys and pad input, and the pure functions to read, re-map and name them; `src/settings.ts` stores the bindings and options; `src/settings-page.ts` is the settings page; `src/controls-help.ts` builds the help, the pad layout and the driving hints from the bindings. `src/controls.test.ts` checks that the default bindings reproduce the earlier fixed layout (every key combination, and a recorded pad sequence).
- `src/gamepad.ts` maps a gamepad's state through the bindings to the same intents as the keyboard (pure, tested with synthetic pads) and polls the browser's gamepads.
- `src/footprint.ts` finds the house footprint, the ground floor height from the terrain under it, the plinth, and cuts the terrain under the house. `src/drive.test.ts` tests them on fictional terrain and roads.
- `src/collider.ts` merges all triangles into one BVH; `src/walker.ts` is a capsule (radius 0.25 m, 1.60 m standing, 0.90 m crouched) that collides with walls, steps up to 0.35 m, follows the floor down 0.4 m and otherwise falls with gravity. Desktop eye height is 1.48 m standing and 0.78 m crouched.
- `src/spawn.ts` picks the spawn point of each level from `plan.json`: the point on the floor (inside a room when the plan has rooms) farthest from walls and off the stairs, looking where the view is longest. It also derives the autopilot route over each stair.
- `src/graphics.ts` holds the quality levels and the pure lighting maths (sun direction, shadow distance); `src/lighting.ts` applies them: lights, sky dome, fog, edge fade, tone mapping, the sun's cascaded shadows, and the material patches that let the terrain and roads receive shadows. In VR and at quality low the rendering stays as cheap as before: no shadows or post-processing, hemisphere + one directional light, static matrices.
- The page loads no third-party resources and sets a content-security policy that allows connections to its own origin only (spec §3.2).

The `window.vt` object exposes `walker`, `plan`, `village`, `world` (tile counts and memory of a world package) and `worldLevelAt(x, z)`, `placement`, `collisionParts`, `setLevel`, `teleport`, `setView`, `walk`, `walkStairs`, `measure` and `stats` for debugging and automated tests; for the driving mode also `driving` (car state, ground height under it, the run), `toggleDriving`, `placeCar`, `roadAhead` and `probeObstacles`; and `settings` (the stored bindings and options, and whether the settings page is open).

## Limitations

- Graphics: the sun is fixed (no time of day); the sky is a gradient, not a physical atmosphere; there is no ambient occlusion. Trees and other objects that are only in the photo cast no new shadows on the buildings, the house or the car.
- WebXR code paths are untested on a headset so far; please report Quest 2 numbers with the 30 s measurement.
- No teleport locomotion in VR; no head-bump against ceilings (only walls and sloped surfaces stop the capsule).
- One draw call per surface node: a house with many walls can exceed the draw-call budget. Merging by material for rendering would fix this when needed.
- Without a village the house is shown in its own frame (house-local coordinates).
- A village package is loaded completely at start (a 3 km square is about 40 MB); large areas need a world package (loaded by distance, above). Neither is tuned for the Quest 2 yet (see the spec, P2): world tiles are not compressed (KTX2) and the budgets are for a desktop GPU.
- World packages: far buildings are boxes (no roof shapes); road surfaces are drawn within 1.5 km only; beyond the downloaded area the terrain is artificial ground (or nothing past the roots), not streamed.
- A house without an EGID in its manifest does not hide the swisstopo building it stands in.
- Roads: swissTLM3D has no lane counts, kerbs, sidewalks or pedestrian crossings, so none are drawn and the markings follow the road class; real road widths vary inside a class. Where two lines cross without a shared node (rare; e.g. a path over a road at a different height) both ribbons are drawn and the car takes the wider. The aerial image under the roads still shows the real road, which can peek out beside a ribbon where the data's width or position differs.
- Driving: buildings (and in the game look of a world package, tree trunks) are the only obstacles (no walls, fences or kerbs in the data), and where swissBUILDINGS3D and the road widths disagree a building can stand on the edge of a road; U gets you out. Off the roads the terrain is the 2–8 m swissALTI3D grid, so steep embankments are driveable. Bridges are driven at the centreline's deck height over the whole road width; there is no bridge railing. Checkpoints are chosen by straight-line distance, so the road between two of them can be long.
