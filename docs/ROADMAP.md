# Roadmap and progress

A checklist of what is done and what is planned. The specification (`PROJECT_SPEC.md`) stays the source of truth for decisions; this file only tracks progress. Tick an item in the same change that completes it.

## Done

- [x] Project specification reviewed and updated (now v0.10)
- [x] Repository rules that keep personal data out of the repo (`AGENTS.md`)
- [x] swisstopo downloader: canton and site profiles, resumable, checksum-verified
- [x] Free disk space: `swisstopo:download -- --prune` removes downloads outside a keep list, dry run by default (v0.54)
- [x] House schema (`plan.json`, `manifest.json`) with documentation
- [x] House tools: `import-sh3d`, `validate`, `build`
- [x] Fictional sample house for tests and documentation
- [x] Web viewer: walk and fly on the desktop, stairs, collision
- [x] Viewer served over HTTPS on the local network
- [x] Frame-rate overlay and 30-second measurement
- [x] Keyboard and mouse controls: turn, step sideways, drag to look
- [x] Single-square build: terrain, aerial imagery and buildings for the site square (the first package format; replaced by the world package and removed in the rename below)
- [x] Viewer map mode with the house placed at its anchor
- [x] Roads and paths as surfaces on the terrain (toggle `T`)
- [x] Building colours from the aerial imagery (toggle `B`)
- [x] Optional driving mode (toggle `V`): car, chase camera, speedometer, minimap, checkpoint run
- [x] Checkpoint markers: shown only during a run, and better looking
- [x] House sits on the terrain instead of floating on sloped ground (footprint rule, plinth, terrain cut)
- [x] Gamepad support (walking, flying and driving), not yet tried with a real pad
- [x] Settings page: re-map keyboard and gamepad, saved in the browser
- [x] Frame-rate box can be hidden (backquote key, settings page), remembered with the settings
- [x] Coordinates on screen: WGS84 latitude and longitude, LV95 east and north, height above sea level (settings page)
- [x] Location line: address with house number, street, motorway number and exit, or locality, from the official address register and swissTLM3D (settings page; also in the map's side panel)
- [x] Speed settings: flying speed with faster / slower keys (up to 2000 km/h) and the car's top speed (up to 400 km/h)
- [x] Graphics settings for slow computers: saved quality with a lowest level, render resolution, switches for trees, distant buildings, shadows and antialiasing

## In progress

- [ ] Map blocks (spec v0.34): Switzerland in 16 km blocks on a fixed grid, each built once and loaded together
  - [x] Block grid, selection by canton, block or radius, `blocks download` and `blocks build` (tools)
  - [x] Overview map of Switzerland for the block picker: cantons, lakes, motorways, main roads
  - [x] Viewer: load every block in `MAP_DIR`, cross between blocks without a visible step, `MAP_START`
  - [ ] Shared national base package (`data/ch/base`)
  - [ ] Map, search and routes across blocks; races and the house in a world of blocks
  - [ ] Block picker page: select blocks on the map, see what is downloaded and built, get or remove extras with one click
  - [ ] `npm run setup` by blocks

## Open engine

The game becomes an engine that other apps start, without forking it (spec §4.4, v0.42). The local game stays as it is.

- [x] Rename the old "village" / "village-twin" names in code, files, scripts, URLs and storage keys; new format ids written, old ids still read (built packages, saved settings and races keep loading); the legacy single-village package format removed
- [x] One reader for all world files, so every tile and index load goes through the same source
- [x] Engine split: the game starts from one function with options; `viewer/src/main.ts` becomes a small local bootstrap
- [x] Plugins, UI slots, events and feature switches; package exports, an API document and an example app proving a second app works

## Published maps

Built blocks published to static or S3-compatible storage and streamed by the viewer (spec §4.4, [hosting notes](HOSTING.md)).

- [x] Object storage adapter for any S3-compatible store (`tools/storage`; the live provider check is run per provider)
- [x] Publisher: content-addressed upload of the playable files of chosen blocks, a versioned index per block revision, only new files uploaded, private inputs excluded; play without imagery and addresses
- [x] Streaming published blocks in the viewer through a tile source: by distance, verified, cached in the browser
- [x] Neighbouring blocks joined in the browser, published independently (v0.51)
- [x] Download a map for offline play and manage saved maps in the browser (v0.52)

## Next: the map and the game

- [x] Whole canton around the site square (horizon, no hard edge): `map:world --canton <code>`, full detail inside the canton's outline with 2 m heights and imagery where nothing finer is downloaded (v0.21)
- [x] National base: the rest of Switzerland around the canton, coarse (DHM25 heights, 16 m posts at the finest), with its ground cover and driveable motorways and main roads into the neighbouring cantons, the map zoomed out to the country and routes beyond the canton (`--base national`, v0.22)
- [x] Loading by distance and level of detail (also the base for 3D Tiles)
- [x] Driving: engine and tyre sounds
- [ ] Driving: checkpoints chosen along the road network, route line on the minimap
- [x] Driving: ghost car of the best run (user-made races, v0.23)
- [x] Driving: a motocross motorbike as a second vehicle, with wheelies, jumps with air control, crashes, best times and ghosts per vehicle (v0.26)
- [x] Obstacles besides buildings, trees: the game look's tree trunks stop the walker and the car (spatial hash, switch on the settings page)
- [x] Bridge railings protect cars and motorbikes in free driving and races (v0.56)
- [ ] Obstacles besides buildings: walls and fences
- [ ] Real junctions and measured road widths
- [x] Road tunnels (v0.27): tunnel lines at their own smoothed heights in the world packages and on the national roads, a tube with walls, arch and lamps, collars and head walls, the terrain opened at the portals, the car, the walker, the chase camera and flying following the tunnel, routes through. Left: galleries (open on one side) as their own structure, caverns where roads meet inside a tunnel, the tube's rock showing above shallow tunnels
- [ ] Gotthard road tunnel as it looks: the swissTLM3D line gives it the generic tube, which is far too small at the Göschenen portal; model its real cross-section, portal buildings and lighting from reference footage
- [x] Vegetation by distance, three steps: far away only the ground colour, at middle distance tree pictures on camera-facing cards (impostors) so forests keep their shape from the air, close up the full 3D trees; budgets per quality level
- [ ] Close-up ground detail in the game look: grass tufts and bushes within a few tens of metres
- [ ] Optional mixed ground look: aerial imagery far away, game textures and trees near the player, with a soft blend between them
- [ ] Fewer long frames when driving in the game look: planting is now cheap (nested ranks, under 0.1 ms per frame) and ground decoding was never the cause; the remaining stutter follows GPU time while tiles stream in (spread uploads, fewer tree triangles), and the game look still has more frames over 20 ms than the imagery at medium and high

## Imagery: download, toggle and streaming

- [x] High-resolution imagery downloaded only for a zone of interest: `swisstopo:download -- --imagery high --area <file>` (or the site profile); the package's high imagery set covers only where it exists (v0.21)
- [x] Aerial imagery in two qualities, low (2 m, everywhere) and high (10 cm where downloaded), switched in the viewer (Y: game, imagery low, imagery high; the game look is the default) (v0.21)
- [x] Imagery layer can be switched on and off in the viewer, so the ground can show game textures or builder content (forest, lake) instead of the aerial photo (Y: game textures from the swissTLM3D land cover, with trees)
- [ ] When imagery is on and the player leaves the downloaded area, the missing imagery is streamed from swisstopo and cached locally
- [x] Check the swisstopo terms of use and attribution rules for streamed tiles before this is built: checked in v0.21, not clearly allowed for a caching relay (see the specification §12), so streaming is not built

## Designer tool: build the map without the imagery

Player contributions that define the ground, vegetation, walls and roads, so the map does not depend on the swisstopo imagery. Not started; the imagery toggle and textured ground come first.

- [ ] Forest area: the player clicks points on the terrain (slopes included) to outline an area, and the inside is filled with forest
- [ ] Forest mix: choose the tree species for an area, or a mixed forest with a percentage per species
- [x] Remove buildings and trees in the race designers (buildings no longer since v0.55: in races every building stands): a building from the map, a tree in the races (every race) or from the map, saved in the user folder with the first removal date; restore and remove again on the settings page and the map
- [ ] Tree edits in the designer: place trees by hand (removing single trees is done, see above)
- [ ] Tree catalogue: start with the best-known trees of the canton of Ticino (for example chestnut, beech, birch, larch, spruce, palm)
- [ ] Single trees: place one tree and set its species, height and crown width
- [ ] Lights: place street lamps and other lights
- [ ] Walls: pick the texture or material and the colour of a wall with a few clicks
- [ ] Roads: pick the material and the kind of street or road
- [ ] Private streets: a material choice applies to the whole stretch from one junction or corner to the next
- [ ] Contributions are saved (separate from the swisstopo data) and loaded by the viewer in place of the imagery
- [x] Roads on a slope are bumpy at junctions: the build makes each junction level over a few metres, so a steep road gets a flat step at every side road (seen as slopes of 13–20 % dropping to 0 % and back within about 10 m); let the junction follow the slope of the through road, and check the side tilt that flips between neighbouring profile points
- [ ] Edit a stretch of road in the race designers: click where it starts and where it ends on the map, the route search finds the stretch between, and it is shown highlighted before any change
- [ ] Road stretch, smooth: replace the heights of the stretch with an even slope between its two ends (no bumps), or a gently smoothed profile; the road surface, the car's driving line and the terrain beside it all follow, with no gap or step at either end
- [ ] Road stretch, properties: width, road class (for example a main road with its markings) and surface
- [ ] Road stretch, scope: ask whether a change applies only in this race or to the map everywhere; saved as records in the user folder with dates, restored and applied again like removed objects
- [ ] Slow zone for races: a pad placed like a ramp that slows the car to a set speed or by a percentage (the opposite of a boost), for example before a hairpin

## Distribution: clone and set up

[Hosting, storage and distribution considerations](HOSTING.md)

- [ ] World build without imagery: terrain geometry only, roof colours from defaults, so the game look needs no imagery download (v0.21: terrain tiles are geometry only and the imagery a separate layer; the default setup downloads only the small 2 m imagery, about 0.5 GB for a canton; a build with no imagery at all is not tested)
- [x] Setup command: `npm run setup -- --canton <code>` (or `--area <file>`) checks Node, downloads the base swisstopo data (low imagery, 2 m heights) and builds the package (v0.21)
- [ ] Imagery streamed from swisstopo at runtime when it is switched on, cached locally (after the terms check above)
- [x] User-generated data saved as JSON files through the viewer's server (races, drafts, results and ghosts, v0.23); a database only when files are no longer enough
- [ ] Decorations and map edits in the user folder
- [x] Ready for a public repository: name "Your Map, Your Rules", MIT licence, README with the steps for a fresh clone (v0.29)

## Map, navigation and public transport

- [x] Full-screen map on `M`: roads, buildings outline, water, the player's position and heading
- [x] Place search on the map: stops, stations, settlements and street names from the swisstopo data (names stay in the private package, never in the repo)
- [x] Route to a destination along the road network, drawn on the map and the minimap, with distance and a next-turn hint
- [x] Building addresses (street and house number) from the official address register, if its terms allow (open government data with source credit: downloaded as the `addresses` dataset, shown in the location line; not yet searchable on the map)
- [ ] Railway tracks from the swisstopo data: ballast, rails, bridges, tunnel portals (drawn on the 2D map already)
- [ ] Stations and stops shown as labelled markers in 3D (labelled on the 2D map already)
- [ ] Cable cars and funiculars (lines on the 2D map already)

## Game experiments (proposals for P8)

[Full game proposal and development plan](GAME_PROPOSAL.md)

- [ ] Driving test route and performance baseline
- [x] Road textures, markings and smooth driving surfaces
- [x] Lighting, shadows and atmosphere
- [ ] Selectable cars, handling and camera
- [ ] Turbo, ramps, jumps and stunt records (ramps with boosts and jumps are done, v0.23; turbo and stunt records open)
- [x] User-made races: a designer on the map and in the world, sprints and circuits, start markers, HUD, best times (v0.23)
- [x] Race length and estimated time in the races list and both designers (v0.38)
- [x] Fair race classes: races ignore the top speed and tree collision settings (both vehicles at 300 km/h, trunks always collide), best times and ghosts per vehicle and per trees, every building stands in races (v0.55)
- [ ] Moderation of removed trees for a hosted, shared version: an admin approves a removal before it changes other players' races, above all near existing circuits
- [ ] Record a race by driving it (checkpoints dropped along the driven line)
- [ ] Share races: export and import a race file, and a list of races made on another package
- [x] Starting a race is obvious: start icon and name on the road, a start panel with the key and pad glyph (also on foot), the reason when it cannot start, Start in the races list and on the map's flags (v0.28)
- [x] Teleport to a point chosen on the map (road while driving, above roofs while flying, outside buildings while walking), with the destination named by its address (v0.28)
- [ ] Drivable roofs and other surfaces than the road, terrain, bridges and ramps
- [x] Procedural facades (windows, doors, shutters and wall materials in the wall shader, roof patterns; B. The vegetation part is done too: textured ground from the land cover and instanced trees in the game look, Y)
- [ ] Physics objects, crashes and recovery
- [ ] Resettable on-foot destruction sandbox
- [ ] Game modes and separate world saves
- [ ] Godot prototype using the shared map package

## Next: the owner's house (waiting for measurements)

- [ ] Doors between the stairs and the floors
- [ ] Measured heights, stairs and roof
- [ ] Exact rotation and height of the house on the terrain
- [ ] Room names
- [ ] `apply-edit` tool and desktop paint and material tools (P1b)

## Postponed: Quest 2

- [ ] Try the sample house in the headset (WebXR code is untested on a device)
- [ ] Frame-rate measurement on the headset against the 72 fps target
- [ ] Compressed textures, fewer draw calls for the house
- [ ] Teleport locomotion

## Later (vision phases in the spec)

- [ ] Sharing house packages privately with family and friends
- [ ] Historic and fictional themes
- [ ] Community contributions to the map: edits as records, review, history, and a licence for contributed data (ODbL or CC BY 4.0, open, spec §13)
- [x] OpenStreetMap as a further data source: a square outside Switzerland (`tools/osm-import`, experimental)
- [ ] OpenStreetMap: streaming several squares as one world, finer terrain where a country publishes it
- [ ] 3D Tiles export of the world for other engines (for example Cesium for Unreal or Unity)
- [ ] Public release, after the privacy and legal review
