# Changelog of the engine API

The engine's public API is what `viewer/src/engine.ts` exports (the package's `./engine` entry) plus the stylesheets exported next to it; see [viewer/ENGINE.md](viewer/ENGINE.md). Versions follow the `version` in `package.json`. While it is 0.x, a minor version (0.1 → 0.2) may break hosts and a patch version (0.1.0 → 0.1.1) does not. Every breaking change is listed here with what a host has to change.

## Unreleased

Maps outside Switzerland, a livelier picture, race leaderboards and several players on one computer. Breaking for hosts that read result files (see below): the next version is 0.3.0.

- **Breaking:** result files (`ResultDoc`, collection `results`) are version 2: the best runs and last runs are kept per local player, under `players.<player id>`, each in the shape a version 1 file had at its top level (`PlayerResults`). `checkResult` reads a version 1 file as the results of `FIRST_PLAYER` (`player-1`), so files saved before load as player 1's; the game writes version 2 back at the next finish. `raceRow({ results })` takes one player's results. Migration for a host: read a player's results with `playerResults(doc, FIRST_PLAYER)` (or the player you show) where you read `doc.best`, `doc.recent`, `doc.bike` or `doc.classes` before, and pass that to `raceRow` and `boardRow`; a store of your own that hands out stored files unchanged passes them through `checkResult` first; a server that stores results validates with this version's `checkResult` and accepts up to 8 MB per result file (`COLLECTIONS.results.maxBytes`), as an older one rejects version 2.
- A race result names the build of the map it was driven on, so times from before and after a change of the roads can be told apart. A map build writes `raceBuild` into the world manifest: short ids of the roads, the tunnel portals, the terrain, the buildings and the land cover, per block. Each run in a result file (`best`, `recent`) has an optional `build` with the ids of the blocks it went through (`"?": {}` when it was also where the map has none), and a class an optional `buildBest`: its best run on the build driven last, while `best` is of another one. Best times stay and keep their rank; one of another build than the map's now is marked in the races list, the "All times" dialog and the start panel. `raceFinished` gives `build`, `BoardEntry` takes it, `raceRow` takes `build` and gives `otherBuild` and `buildBest`. New exports `compareBuilds`, `mapBuild`, `RACE_GROUPS` and types `RunBuild`, `RaceBuild`, `RaceGroup` (`./engine` and `./user-data`), `isRunBuild` (`./user-data`); icon `history`. Not breaking: results and maps without ids are read as before and mark nothing, and broken ids count as none. Migration for a host that wants the marks: run `npm run blocks -- race-build --yes` on blocks built before and publish them again (only the manifest and the index are new); keep `build` with each time and give it back in the leaderboard's entries. A server that rebuilds result files field by field keeps `build` and `buildBest`.
- Several players on one computer (`features.localPlayers`, off by default for hosts, on in the local app; needs a user store): the race start panel names the driver, a click on it opens the "Players" dialog (choose the driver, add a player, rename, merge two players with their best times and last runs) and P picks the next player. Adding a name close to one already there (without case and accents, or one letter apart) asks "Did you mean …?" first. Each player has their own best times; the race's ghost is the fastest run of all of them. The list is the user store's new collection `players` (one document, `local`); the names are kept there and nowhere else, so turn the feature on only for a store that stays on the player's computer. Without a host's leaderboard, "All times" shows one row per player and category. New key binding `race-driver` (P), icon `merge`.
- Arcade and realistic races. A race is an arcade race by default: parked cars and street lamps are gone from the start line to the finish (with `night` on the lamps are drawn and lit, but do not stop the vehicle). The setting "Realistic races" (`realisticRaces`) keeps them, as obstacles. The choice is part of the race class: `RaceClass` has an optional `realistic` (absent: arcade, so results saved before are arcade runs), its key ends in `-obs` (`car-obs`, `bike-notrees-obs`) in result files and ghost ids, `GhostDoc` has `realistic: true`, `RACE_CLASSES` has eight classes and `classMarker` a 🚧. `raceReady`, `raceStarted` and `raceFinished` give `realistic`, and `physicsModified` is also true for a realistic run. Migration for a host: a leaderboard stores and ranks `realistic` as a third part of the class and gives it back in its `class`es, or counts only runs without it; a server that validates results and ghosts needs this version's checks. `RACE_RULES_VERSION` stays 1: arcade runs drive as in 0.2.10, which had no parked cars and lamps.
- The setting "Motorbike" (`bikeLook`: 0 motocross, the default, 1 a red naked bike whose rider wears a Santa hat) changes how the motorbike, its rider and the ghost look, without a reload. The vehicle stays `bike`, with the same physics, race classes and leaderboards. A host that builds a whole `Options` object itself adds `bikeLook: 0` (or spreads `DEFAULT_OPTIONS`).
- Free drive settings: `parkedCars` (0 many, 1 few, 2 none) and `guardrails` (bridges' guardrails stop the vehicle). Races do not follow them.
- Setting "Xmas Edition" (`xmasEdition` in `Options`, off by default): snow on the ground, the grass, the road edges, the roofs, the trees, parked cars, street lamps and bridge rails in the game look; the aerial imagery stays without snow. Only the picture changes, not the driving, so races and best times are the same. Hosts have nothing to change.
- Setting "Snowing" (`snowing` in `Options`, off by default): a closed grey sky, thicker haze and falling snow instead of the sunny day, at every quality, with and without the Xmas Edition. Only the picture changes, not the driving, so races and best times are the same. A host that builds a whole `Options` object itself adds `snowing: false` (or spreads `DEFAULT_OPTIONS`).
- Setting "Night" (`night` in `Options`, off by default): a night sky with a moon and stars, moonlight, the headlights and rear light of the player's vehicle, lit windows and street lamps, at every quality and together with "Snowing" and the Xmas Edition. Only the picture changes, not the driving, so races and best times are the same. A host that builds a whole `Options` object itself adds `night: false` (or spreads `DEFAULT_OPTIONS`).
- Setting "Season of the trees" (`treeSeason` in `Options`: 0 automatic, the default, 1 summer, 2 winter): broadleaf trees without leaves in the game look. Automatic shows them with `xmasEdition` on. Only the picture changes: places, trunks and collisions of the trees are the same, so races and best times are too. A host that builds a whole `Options` object itself adds `treeSeason: 0` (or spreads `DEFAULT_OPTIONS`).
- A vehicle or a walker on a road over a low underpass that is built as a tunnel stays on that road; before, it dropped into the tunnel or its walls stopped it. The vehicle remembers its level (`level`), in the tunnel or over it, also in jumps, crashes and resets, and the chase camera follows it. Race gates and ramps at such a place are on the upper road. Where two roads cross at different heights without a bridge or a tunnel in the data, the vehicle stays on the one at its wheels; before, the wider one won. `RACE_RULES_VERSION` stays 1: everywhere else the driving is the same. Hosts have nothing to change.
- Low underpasses are concrete boxes with a flat roof that fits under the road above, instead of an arch that stood out of the ground with a hole beside it. The map build writes the optional `roof` (m over the deck) into the `tunnel` of road lines and into tunnel portals; an older engine ignores it and draws the arch, with ground showing inside it: update the engine before you build maps again. Maps already built look as before until their roads and terrain are built again (`tools/map/README.md`, "Rebuilding the roads of built blocks"). A host that makes its own `Driving` passes the optional `collarRoofAt` (from `DriveRoads`), so a jump also ends at the roof of a mouth; others have nothing to change.
- Road tunnels have room for two lanes, and the two bores of a motorway are two. The map build draws a two-way tunnel road of 4 to 6 m with two lanes and a centre line, and the road in front of it widens to it. It writes the optional `walkway` (m between the verge and the wall, absent: 0.9) into the `tunnel` of road lines and into tunnel portals; an older engine ignores it and draws the wide tube of before: update the engine before you build maps again. Maps already built look as before until their roads, terrain and buildings are built again (`tools/map/README.md`). That changes the ids of the roads, the tunnels, the terrain and the buildings in the race build. A walker on a road that crosses both bores no longer drops into the ground between them.
- Where several tunnel tubes meet, the way through is open: before, a wall stood across the entrance at some nodes, an invisible wall pushed the vehicle aside, and the hill stood in the wider tube behind a mouth. The walls that are drawn in the tunnels of one road tile are now the walls that stop. Portals at different heights are no longer merged into one mouth. Trees keep out of a tunnel whatever was loaded first. The meshes of the tunnels are built over several frames instead of in one. Maps already built get this without a new build. `RACE_RULES_VERSION` stays 1: everywhere else the driving is the same. A host has nothing to change, but one with leaderboards should expect that a time through such a tunnel can be a little faster than the old ones on the same map.
- Calm messages while map data is on its way. "Connection lost?" shows only when the browser is offline or a file had 3 network errors in a row, never after a refusal (401, 403, 410, 429, 503); a wait of more than 15 s and a file that is missing for good have their own text ([viewer/ENGINE.md](viewer/ENGINE.md), "Messages while the map loads"). A published file that is missing or broken no longer holds the vehicle for ever: after 3 tries it drives on. New option `dataMessage` for a host's own text, optional `TileSource.joining` (the block being opened near the player) and `TileSource.retry` (Retry, or the browser is online again), new exports `LoadError` and types `LoadFailure`, `LoadFailureReason`, `DataMessage`, `DataMessageKind`. `PublishedError` is now a `LoadError`: its `failure` has the reason. Hosts have nothing to change; a source or resolver of your own should throw `LoadError`s, and a storage on another origin should send CORS headers with its error answers and expose `Retry-After`.
- After a 429 or 503 the engine's sources pause all requests as long as `Retry-After` says, at most 60 s (without it 1 s, doubling to 30 s), then try one first; before, each tile was asked for again on its own. `PublishedStats` has `busy`, the number of such answers.
- Railway tracks in 3D: a map built with the new layer `rails` (`rails/rails.json`, manifest key `rails`, `tools/map/README.md`, "Rail paths") shows ballast, sleepers, rails and bridge decks where the tracks are. Only the picture changes: tracks stop no vehicle, and the race build stays as it is. Maps without the layer load as before, and an older engine ignores it. `npm run blocks -- publish` takes the layer only when it is named with `--layers`.
- Trains on maps with the layer `rails`: a regional train waits at the station nearest the player, a long one at the nearest station with a platform for it. On foot at one of its ends, the drive key (V) starts the train that way and the camera goes with it; the jump key (Space) stops it and lets it go on, V gets off. Trains stop a vehicle and a walker. The setting "Trains" (`trains` in `Options`, on by default) switches them off; there are none during a race, so races and best times are the same. A host that builds a whole `Options` object itself adds `trains: true` (or spreads `DEFAULT_OPTIONS`).
- A host can show the player's own keys and gamepad buttons in its texts, also before `startGame` (a loading screen): `controlText(action, { storage, gamepad, layout })`, `CONTROL_ACTIONS`, `readKeyboardLayout`, `useLocale` and the types `ControlAction` and `ControlTextOptions` ([viewer/ENGINE.md](viewer/ENGINE.md), "The player's keys as text"). Hosts have nothing to change.
- The list of datasets in the credits (`Geodata: …`) names the aerial imagery and the building addresses only when the game loads that layer: the map has it and `features.imagery` or `features.addresses` is on. Every credit of `attribution` and of the source stays, the manifest's `sources` and the race stamps do not change, and maps already built or published need no new build. Hosts have nothing to change.
- New exports: `playerResults`, `FIRST_PLAYER` and type `PlayerResults` (`./engine` and `./user-data`); `checkPlayers`, `PLAYERS_FORMAT`, `PLAYERS_ID` and types `PlayersDoc`, `Player`, `ResultDoc` (`./user-data`).

- A world manifest's `crs` can be a local frame with its `projection` (a transverse Mercator: `lat0`, `lon0`, `e0`, `n0`): the location line and links then show the right latitude and longitude, and the Swiss outline and the national places are left out. Packages in LV95 are read as before. The credits come from the manifest's own datasets.
- A package made from open data can also be in LV95 (`crs` `EPSG:2056`, its `sources` all in the collection `open-data`): the map's credits then name OpenStreetMap, not swissTLM3D. A package across the Swiss border holds both (`sources` of swisstopo and of `open-data`), and the credits name both.
- Facade materials `block` (code 6) and `town` (code 7) in `_FACADE_SHAPE`. An older engine does not know them, so a package that uses them needs this version; packages built from swisstopo data do not use them.
- Medium and high quality: drifting clouds and their shadows, a haze with the sun's glow, moving water with glints, leaves on the 3D trees and a little wind. Low and lowest keep their sky and plain crowns; the game ground's grass is a little less saturated everywhere.
- Trees have natural shapes: broadleaf crowns of several masses of leaves, close to the camera made of twigs that turn towards the eye, and conifers of drooping branch layers; the far tree cards are painted from the same shapes. Where trees stand, their size and their trunks are as before.
- Maps built from swisstopo data have pavements beside the streets of towns (a rule, `tools/map/README.md`, "Pavements"), so kerbs, parked cars, street lamps and crossings stand there as in maps of other open data. The package format is the same and an engine of before reads it; a published map gets them when its ground layer is built again. That changes the `ground` id of the race build: times of races with trees and of realistic races from before are marked. `tools/osm-import` uses the same rule, and it now decides per 100 m square and not per segment: when you import a world again, long roads lose their pavements outside the towns, and some get one inside.
- Maps built with the cadastral survey (`npm run blocks -- build --survey`) have the real pavements, traffic islands, squares and paved yards of a town in their ground layer. The package format is the same. The manifest names the cantons under `survey.ground`, and their credits are in `attribution`: a host shows that text.
- Maps built from swisstopo data have their roundabouts at the real size and place: the ring was drawn along the edge of its island, half over the grass, and is now up to 5 m further out, where the road is (`tools/map/README.md`, "Roundabouts"). The package format is the same; a map gets them when its roads, map, addresses and ground are built again. Build neighbouring blocks again together, and all with the cadastral survey or all without it: else a roundabout at their common edge is twice in the route graph. The race build of the blocks with a roundabout changes, so times from before are marked. Races open as before, but a gate or a start that stood on the old ring can now stand at its inner edge: check these in the race editor.
- Parked cars and street lamps along the streets of towns in the game look, at every quality (nearer on low and lowest) (`viewer/src/street-life.ts`): only beside streets whose land cover is paved, with room for them. They stop the walker and the car while tree collisions are on. They stand with the trees switched off too; in races only when these are realistic.
- Calmer asphalt, paving slabs on paved areas, darker and dirtier feet of walls, felt lanes on flat roofs.
- Facades have depth: windows, doors and open loggias lie back in the wall, with the sun's shadow in them, curtains, reflections of the sky and the clouds, rain pipes, and air conditioners on blocks of flats. Roofs have relief and weather.
- Blades of grass around the camera, kerbs and zebra crossings in towns, and car paint that mirrors the sky, at medium and high in the game look.
- The same picture in less time: the far shadow cascade is drawn again only when needed, flat ground takes fewer triangles, the sky and the ground are drawn after what hides them, and the 3D trees' cells are smaller.
- Slot `menu.pages`: a host's own pages in a menu at the top right. With at least one entry the gear is a menu button with the host's pages, then "Settings"; a page opens in the settings page's panel. `PluginContext` has the optional `openMenuPage(id)`, which opens one from code. On the gamepad, Menu goes from the settings to the menu then, instead of closing them. New icon `menu`. Without an entry nothing changes, and hosts have nothing to change.
- Slot `races.stats`: a host gives plays, the typical time of all players and the last play of the races of one drawn page (one call per page). The races list then has a Plays column and the host's typical time in the time's tooltip; the time column keeps the player's own numbers, and a failing load shows only those.
- An "All times" dialog for each race (an icon in the races list's rows, the start panel and the box after a counted finish): a category filter with plays and last play, one row per player with the best time and runs, the player's own row highlighted with "Jump to me", pages. Without a host it shows the player's own results. Slot `races.leaderboard` gives its `LeaderboardSource` and extra tabs.
- New exports: `raceTable` (the races table for a host's tab, with the host's typical time in the time column), `memoryLeaderboard`, `rankBoard`, `openingClass`, `BOARD_PAGE_SIZE`, `BOARD_MANY_PLAYS` and their types; icon `board`.
- The box after a finish (`race.finished`) shows for every counted finish, with the race's name and its "All times" icon above the plugins' content.
- "Test from here" on a ramp after the finish of a sprint is no longer disabled: the car starts behind the ramp, and the run has no gate left to pass. `raceReady` and `raceStarted` then give `fromGate` equal to the number of run gates (`runGates(race).length`).
- World packages draw the carriageways of expressways beside their survey line, as those of motorways, and bring a carriageway back to its line where a road without that offset goes on. The road styles find both, and still work on packages built before. An older engine draws the new packages correctly, but its road styles miss those stretches.
- World packages keep motorways and their ramps at their surveyed heights where the terrain model is not the road, on bridge decks where the ground is lower. The format is the same; packages built before keep their dips until their roads and terrain are built again. Hosts have nothing to change.
- World packages give a motorway ramp the height and the tilt of the road it joins for as long as the two drawn roads overlap, so there is no step between them. The format is the same; packages built before keep their steps until their roads and terrain are built again; cuts of the cadastral survey must be made again first (cut version 7). Hosts have nothing to change.
- Road style codes `opening` (9) and `opening-motorway` (10): the plain strips where the lines of merging roads stop. The road designer gives them the road's surface. An older engine draws them as plain asphalt.
- New option `gameName` of `startGame`: the name at the top of the help (default "Your Map, Your Rules"). Without a house (no `house` option, or none at its address) the help, the gamepad layout and the flying hint name no house keys (roof, levels, stairs, house colours). Hosts have nothing to change.
- `npm run play -- [name]` starts the game in a map built on this computer, found by its name, and opens the browser; without a name it asks which map.
- The race editor on the map moves through the points with **First**, **Previous**, **Next** and **Last** on one line (`RaceEditor.stepToEnd`).
- The map's search takes a position: a pasted link (`?at=E,N,height,heading`), a copied position or only the coordinates. It centres the map there; the teleport then uses the height (flying) and the heading. Copied links hold the player's height above the terrain below them. A teleport into a gap between blocks waits for the block, or says that there is no map. Hosts have nothing to change.
- An **Edit map** menu to the right of the map's search holds the tools that change the map. Road styles is its first entry; the "Road styles" button in a box of its own is gone. Without a writable `roadStyles` storage there is no menu.
- The map no longer has the "Removed objects" box and does not mark removed trees and buildings on its own, also not while a race is edited. The "Remove object" tool has a checkbox that marks them while it is in use, and the new setting `showRemoved` (off by default, on the "Removed objects" settings page) marks them always. The rows of that page have icon buttons, now with Teleport. New icon `restore`.
- The map's race list opens from a **Races** button to the right of the search (with the number of the player's races) instead of a "Show races" button in a box of its own, and **New** stands directly after the "My races" tab, on every tab. The tab bar now always shows, also without a `races.tabs` entry. Hosts have nothing to change, except tests that look for the "Show races" button. On a narrow screen the search, the races panel and the side panel no longer cover each other.
- The full-screen map and the minimap show the national border, in packages built with it: a new line class `border` in the map tiles, and the optional `map.border` in the world manifest (the files with the line for the minimap). Older packages open as before, and an older engine leaves the line out. Hosts have nothing to change; a publisher rebuilds the map layer of the blocks at the border to get the line.
- **Breaking for publishers of blocks with OpenStreetMap data** (across the Swiss border, or built with `--osm`): `publish` also uploads the source files behind the ODbL layers and names them in the block index, `credits.licences[].data` (new type `SourceDataFile` in `./tools/publish-format`; `.gpkg` and `.zip` objects in the store). It needs the data folder of the build (`--data-dir`; `swisstopoDir` in `publishBlocks`, the fourth argument of `planBlock`) and stops for a block without the new manifest record `osmFiles`: build such a block again. In a `--osm` block `ground` is under the ODbL too where it paints areas of OpenStreetMap, also with the default layers. In a border block `rails` is under it only when it holds tracks or stations of OpenStreetMap (else its manifest entry has `surveyed: true`; build such a block again to get this). Blocks of swisstopo data only publish as before, with the same revision. A host that serves a block with `credits.licences` must: (1) show the whole credit text; (2) let people download, free of charge and without further terms or a technical lock, the layers in `licences[].layers` and the files in `licences[].data` (`fileKey(sha256, name)`; a login is allowed), and link them, for example on its credits page; (3) keep these objects while it serves a revision that names them, also when it cleans up its store or copies blocks into its own; (4) offer its own version of the build tools if it changed them. Publish the blocks of this kind that are online again, so that their index names the data.
- `npm run blocks -- publish` (and `publishBlocks`, `planBlock`) accepts blocks across the Swiss border. Their block index has the credits and terms pages of all sources, and the optional `credits.licences`: the layers under the ODbL as a whole, because they hold OpenStreetMap data. The place overview then has the optional `attribution` and `licences`. A block's result has its `credits`. A block of swisstopo data only is published as before, with the same revision. New types `LayerLicence` and `Credits.licences` in `./tools/publish-format`. A host that serves such a block must show the whole credit text and offer the ODbL layers' data (`tools/blocks/README.md`, "Data sources and credits").
- Maps made with `npm run osm:import` carry the credits of Copernicus DEM GLO-30 and ESA WorldCover in the exact words their terms ask for, so the credits line is longer.
- A package built without roads and ground, but with a map, an address line or terrain fitted to the roads, now names swissTLM3D (across the border also "OpenStreetMap and ESA WorldCover") in its `sources`. Only a new build changes the manifest; races made before stay valid.
- The credits on screen are those of every block of a world, not only of the block it started in, and they are updated when a block joins. `PublishedWorld.credits` changes as blocks open: read it again in a `watch` listener when you show the credits yourself. They stand one per line, and the links to the terms pages are named by their site; the box on the map (`.map-attribution`) scrolls when it is long.
- A world manifest has an optional `survey`: per layer the cantons and dates of the cadastral survey in it. It is not part of the race stamp. `publish` adds the credits and terms of GE, TI and ZH and stops for any other canton. `npm run blocks -- build --survey` writes it for the roads and the ground: the roads then have measured widths (`width` of the road lines, any number instead of one per class, with the one of the class in `classWidth`). Older engines ignore it and draw these widths too.
- A package can have the layer `objects`: pedestrian crossings, street lamps, traffic lights, benches, fountains and bus stops from OpenStreetMap, placed on the drawn roads (`npm run blocks -- osm-cut`, then `build --osm`; off by default). The world manifest then has the optional `objects` and `osm` (the layers with OpenStreetMap data and the days of the extracts), and the credit of OpenStreetMap. Neither is part of the race stamp. Joined blocks move the layer with them. `publish` knows it as a layer that is not in the default ones, and names it in `credits.licences`. Packages without it open as before, and older engines ignore it. Hosts have nothing to change.
- The engine draws the crossings and the lamps of the layer `objects` in the game look: mapped crossings and street lamps take the place of the guessed ones where they are mapped, and no parked car stands on them. The mapped lamps shine by night and stop the vehicle where the guessed ones do (free drive and realistic races, not arcade races). `RaceGroup` and `RACE_GROUPS` have the new group `objects`, which counts in realistic races; a map gets its id with the next build with `--osm` or with `npm run blocks -- race-build --yes`. Maps without the layer look, drive and are named as before. Hosts have nothing to change; a host that has its own list of the groups adds `objects`. A run that drove where the objects could not be loaded has no `objects` id for that block (`build` in `raceFinished`), and compares as another build in realistic races.
- The engine also draws the traffic lights, benches, fountains and bus stops of the layer `objects` (sign, and a shelter and a bench where the map says so), only where they are mapped. The traffic lights change slowly and those of a junction agree; no vehicle has to obey them. All of them stop the vehicle in a free drive and in realistic races and are gone in arcade races (new kind `streetFurniture` in `OBSTACLES`), and no car is parked on them. They now count in the id of the group `objects`: a map that has them gets another id, so times of realistic races driven on it before are marked as from another build. A map with crossings and lamps only keeps its id. A map built with these kinds before this version needs `npm run blocks -- race-build --yes` once. Hosts have nothing to change.
- Parked cars in the street-side parking of OpenStreetMap: the layer `objects` has the kinds `parking-space` (the place of one car) and `parking-street` (a piece of a street whose parking is mapped, where no car is guessed), and squares, pedestrian areas and this parking are paved on the ground. A map gets them when its additions are cut and its `objects` and `ground` layers are built again with `--osm`. That changes the ids `objects` and `ground` of the race build: times of realistic races and of races with trees are marked as from another build. An older engine skips the new kinds and shows its guessed cars. Which guessed parked cars stand is now the same whatever block a player starts in; so they are other ones than before, once, on every map, and the race build ids do not show that. Hosts have nothing to change.
- Pedestrian crossings are yellow in Switzerland and Liechtenstein, white elsewhere, decided for each one by its place. Only the picture changes; no map needs a build and hosts have nothing to change.

## 0.2.10 — 2026-12-19

Review fixes. Not breaking.

- A plugin tab's races (`races.tabs` `races()`) are moved into the map's frame before their flags, routes and estimates are drawn, as `addShared` stores them: a race made from another block of the map no longer shows its flag kilometres away.
- The start turns round by itself only when the start or the gate after it is placed or moved; a rename or a colour keeps a heading set by hand.
- Saving a race whose course changed ends a run of the old course, and says so when its old best times could not be removed instead of saying they restarted.
- A race's name in the races list is reachable with the keyboard (Tab, then Enter or Space opens its box).
- A world without a map layer keeps the data credits over the 3D view.
- `stampDiffers` accepts a dataset listed without years.

## 0.2.9 — 2026-12-19

Not breaking.

- Saving a race whose course no longer races like the saved one (`sameLayout`: another kind or number of laps, other ramps, the start or the finish moved or turned, the road length changed beyond the tolerance) moves the player's own best times and ghosts of that race into the store's trash: the edited race starts with no best time. A rename, new colours or a checkpoint moved a few metres keep them. New `timesRestart(before, after, measure)` in `race-course.ts` (not exported from the engine).

## 0.2.8 — 2026-12-19

Not breaking.

- The races list's row actions always stay on one line; the panel is up to 960 px wide with the table and never narrower than the table at its narrowest, the other columns wrap.
- The map's credits sit under the scale at the bottom right and wrap beside the keys help instead of running under it.
- Race designers: a pencil beside the race's title in the editing box renames it, like a click on the title.
- Race designers: a start that faces away from the gate after it turns round (180°, along its street) when the start or that gate is placed or moved.

## 0.2.7 — 2026-12-19

Not breaking.

- The `race.finished` box hides itself while it is empty, so an entry may remove its element after rendering (for example once it knows it has nothing to say) without leaving an empty box on screen.

## 0.2.6 — 2026-12-19

Races list polish. Not breaking.

- The data credits line shows on the map screen (M) only, with the source's terms links; over the 3D view only when there is no map.
- `stampDiffers` (the races list's "made on other data"): a world of map blocks lists the years of the blocks loaded, so only a new year of a dataset the race was made on counts, not years missing because fewer blocks are loaded.
- The races list's column and counts are "Checkpoints" (what they count), in every language.
- The races panel is wider with the table, never scrolls sideways (the actions wrap when it is narrow) and has thin dark scrollbars.

## 0.2.5 — 2026-12-19

Races list: tabs with the same table, leaderboard columns, filters, actions in the race's box. Not breaking for hosts that use the documented options; a host that switches over every `TimeCell.kind` meets one more kind (`median`).

- `PluginPage.races()` and `first` (`races.tabs`): a tab's races (`TabRace`: `{ doc, owner?, board?, start(), goToStart(), buttons? }`) are shown in the table of "My races", with its search, filters, pages, flags and box; a `first` tab stands before "My races", and the list opens on it while the player has no race of their own.
- `races.board` slot and `BoardClass`: the leaderboard of the player's own published races; the table then has a Best column (the board's best per class). The player's own column is now called "My best".
- The list's time filter (under 2 minutes, 2–4, …, more than 10; the time column: the player's typical time, all players' median or the estimate) and kind filter (a sprint or one lap, 2 laps, 3 laps, more than 3), on the tab line. `inTimeBand`, `inLapBand`, `TIME_BANDS`, `LAP_BANDS`, `boardRow`, `boardBests`.
- A race's row keeps the actions used most (Start, Teleport to start, Route to its start, the plugins' row buttons, Duplicate, Edit); Delete and the buttons with `PluginButton.place: 'box'` are in the race's box, which a click on the race's name opens (also for a race without a start). "Really delete?" has a × that keeps the race.
- `ctx.races.refreshList()`: draws the races list again.
- The map's Teleport, Clear and Centre are icon buttons (new icons `clear`, `centre`), with the same tooltips.

## 0.2.4 — 2026-12-19

Course and layout of a race, for leaderboards that survive small edits. Not breaking: new exports and a new `ctx.races` method.

- `courseOf`, `courseKey`, `withPresentation`, `courseLength`, `drawnLength`, `sameLayout`, `LAYOUT_MOVE_TOLERANCE`, `LAYOUT_LENGTH_TOLERANCE`, `LAYOUT_TURN_TOLERANCE` and their types (`./engine` and `./user-data`): what of a race changes a time (its course) and what does not (its name and colours), its road length, and whether a changed course still races like the old one (start and finish within 10 m, length within 10 m). See "Course, presentation and layouts" in `viewer/ENGINE.md`.
- `ctx.races.courseLength(race)`: a race's road length on the loaded map, once the road graph is there.

## 0.2.3 — 2026-12-19

The races list as a table. Not breaking: new exports.

- The races list on the map is a table: name, kind (with the length), gates and ramps, time, the player's own best per category, actions. The time column shows the player's typical time (the median of the last runs kept) of the category played most, and the estimate, in its own colour, only before the first run. On a narrow screen kind, gates and best fold into a second line.
- While the list shows, only the races of its current page have start flags, and the map fits them on "Show races", a page change and a search.
- `classMarker({ vehicle, trees })` and `RACE_CLASSES`: the category marker (🚗🌲, 🚗, 🏍️🌲, 🏍️) and its label in the game's language.
- `raceRow({ race, results?, estimate? })`, `TYPICAL_RUNS` and the types `RaceRow`, `RaceRowInput`, `ClassTimes`, `TimeCell`, `RaceClass`, `ResultDoc`: the list's row as data, for a host's own lists.

## 0.2.2 — 2026-12-19

The races list's actions as icons. Not breaking: a new optional field.

- `PluginButton.icon`: a plugin's race action may be a small icon button (an engine icon name, or an `<svg>` string), shown with the engine's own on the right of each race's row; without it the button stays a text button.
- The races list has no Rename button and no name field any more: a race is renamed by clicking its name in the editor, and names are unique per player (a taken name gets the next free number).

## 0.2.1 — 2026-12-19

Race designer fixes. Not breaking.

- A test drive can start from behind a ramp (the designer's "Test from here" with a ramp selected): `raceReady` and `raceStarted` then carry `fromGate`, the run gate after the ramp, as for a test drive from a gate.
- A test drive from a gate always faces the way the race goes there (within 45° of the gate's heading, behind its line); before, a route or line arriving from beyond the gate could turn the car round.

## 0.2.0 — 2026-12-19

The game in thirteen languages. Breaking: one export renamed (below).

- Every player-visible text comes from a catalog in English (`en`, the default and the fallback), Italian, French, German, Spanish, European Portuguese, Romanian, Romansh, Russian, Albanian, Serbian in Latin script (`sr-Latn`), Lithuanian and Turkish; `viewer/src/i18n/README.md` says how texts are written and a language is added, `GLOSSARY.md` holds the terms.
- `startGame({ locale })`: the language of the game's texts, fixed by the host (no picker then); undefined: the player's choice, else the browser's first supported language, else English. The settings page has a language picker (with a `settingsStorage` and no `locale`): an edited race's pending draft is written first, the choice is stored under `LANGUAGE_KEY` (`yourmap.language`) and the page reloads; when either cannot be saved nothing changes and the page says why. English is bundled; another language loads as one chunk when chosen.
- `PluginContext.locale`: the language a plugin shows its own texts in.
- `raceProblemText(race)`: why a race cannot be driven, in the game's language, for a host's screens (`playable` stays English, for servers).
- New exports from `./engine`: `LOCALES`, `LOCALE_NAMES`, `DEFAULT_LOCALE`, `isLocale`, `gameLocale`, `storedLanguage`, `saveLanguage`, `activeLocale`, `LANGUAGE_KEY`, and for a host's own catalogs `translator`, `format`, `formatList`, `matchLocale`, `acceptLanguages` with the types `Locale`, `Messages`, `Plural`, `Message`, `Catalog`, `Params`, `Translate`. The pure ones are also the package export `./i18n` (no DOM), for a server.
- **Breaking:** `SAVED_MAPS_NOTES` (a string array) is now `savedMapsNotes()`, returning the notes in the active language. Migration: call the function where the constant was read.
- `SavedMapsError.message` and `SaveProgress.error` are player texts in the active language (the English wording is unchanged).
- Distances use the language's decimal mark ("4,3 km"); units stay.

## 0.1.12 — 2026-12-19

The whole country's towns in the map's search and on the map. Not breaking: a new option and fields.

- `startGame({ countryPlaces })`: the URL of a places file with an LV95 `origin`; the engine's own `ch-places.json` (package export `./engine/ch-places.json`, written by `npm run blocks -- overview`) holds every municipality as a town ranked by its population, the settlements and localities of at least 20 inhabitants, stations, boat piers and cable cars of Switzerland (about 13,000 places, 172 KB gzip). The search finds the places neither the loaded area nor the place overview lists (by name, within 1.5 km): where the world can reach them (`TileSource.reaches`, or inside its extent) choosing one teleports there; elsewhere the hit is `noMap`, listed as "no map yet", and choosing it shows the place on the map's outline with a message, without a destination. Their names are drawn on the map like the loaded area's (the biggest towns from the farthest zoom). The local app passes its `ch-places.json`.
- A teleport more than `TELEPORT.noMapBeyond` (1 km) beyond the extent of a world that says what it reaches, to a point it cannot reach, is refused with "No map there yet" instead of being kept at the edge.
- `readStops` (tools): the public transport stops of a GeoPackage, split out of `readPlaces`.

## 0.1.11 — 2026-12-18

Search the whole published map, see the whole country on the map, and teleport to blocks not open yet. Not breaking: new optional fields, options and methods.

- Catalog `places` (`./tools/publish-format`): the place overview of the active blocks, an `IndexedFile` (`files/<aa>/<sha256>.json`) holding a places file with an LV95 `origin` (x east, z south of the block grid's north-west corner) and the revisions it was made from (`blocks`). It keeps settlements, localities, stations, boat piers and cable cars, not stops or streets. `publishBlocks` writes it after the blocks when the active revisions changed (`placeOverview: false` skips it), reading the blocks' published place indexes from the store; `publishPlaceOverview(store, active)` does the same for a host that decides the active revisions itself (and keeps its own catalog). `buildPlaceOverview` and `placesInFrame` are exported from `./tools/publish`. A block whose place index cannot be read is left out.
- `PlacesFile.origin` (optional): the LV95 point a places file's x and z count from; a package's own `nav/places.json` has none.
- `TileSource.reaches?(e, n)` and `TileSource.overviewPlaces?(signal)`: a world that grows says whether it can grow to a point, and gives places beyond the loaded area in the world frame. `PublishedWorld` implements both from the catalog (`reaches`: an open block, or an active block of the catalog or the pinned release that was not left out and is not waiting to be retried; the overview keeps only such places).
- The map's search lists the overview's places no joined block lists, marked "not loaded yet"; choosing one teleports there. A teleport to a point the world can reach beyond its extent is no longer kept inside it: the player (flying too) is held there up to `TELEPORT.farHoldMs` (60 s) while the block opens and loads, and put back where they were if it never does.
- `startGame({ outline })`: the URL of an overview map file (`yourmap-overview`; the engine's own `ch-overview.json` is exported as `./engine/ch-overview.json`). The full-screen map draws its canton outlines, lakes, motorways and main roads outside the loaded area, may be panned and zoomed over the whole country, and a point chosen there can be the destination and a teleport target. `TileSource.loadedAreas?()` gives the loaded areas as LV95 rectangles (`PublishedWorld`: its open blocks); without it the world's extent counts as loaded. The local app passes its `ch-overview.json`.
- The resolver is asked for the place overview without `block` and `revision` (it belongs to no block), never in the same call as a block's objects, so a resolver that refuses it fails only the overview. `PublishedWorld.open` starts reading it at once, in the background lane, so a URL handed out with the catalog (as the index URLs of a hosted catalog) is still fresh. A resolver that signs per block revision must resolve it another way; if it leaves it out or refuses it, the search covers the loaded area only, as before.

## 0.1.10 — 2026-12-18

The race rules version, for leaderboards. Not breaking: new exports.

- `RACE_RULES_VERSION` (1): exported from `./engine` and `./user-data`. A change that alters how fast a run can be (physics, the race top speed, tree collision, gate crossing, the race clock) raises it, so a host that keeps leaderboards ranks only times made under the same rules and old times stay on their own board. Version 1 is the rules since 0.1.5.
- `runGates(race)` is also exported from `./user-data`: a server counts the gate crossings a finished run must report (laps included) without browser code.

## 0.1.9 — 2026-12-18

Shared races, a hold before a counted run, and the course corridor. Not breaking: everything is new.

- `PluginContext.races` (`PluginRaces`): `addShared(race)` makes another player's race playable read-only (start flag, start panel and Start like an own race's; never saved, edited, renamed or deleted; not in "My races" and not flagged on the map; its best times and ghosts are the player's own, kept in the user store under the race's `id`, which the plugin sets as a slug that cannot be one of the player's own), `removeShared(id)`, `goToStart(id)` (teleport to a start and show its start panel) and `start(id)` (the Start button's flow). Until the game has a user store and its world, `addShared` answers why not. `RaceSummary.shared` marks them in `Races.list()`.
- `PluginContext.beforeRun(hook)` (`BeforeRunHook`, `BeforeRunEvent`): hooks asked before every counted run (not a test drive, not a restart) is put on the start line; the run waits, and a hook resolving `false` cancels it. For loading what the course needs first. A hook that throws is logged and the run goes on.
- `GameOptions.start` may be a function: called once, after the world's manifest has been read, it returns the start point (or undefined for the default). A host whose source opens on its first read, after a sign-in, decides the start from what it learned meanwhile (a link to a race starts next to it).
- `raceCorridor(race, margin = CORRIDOR_MARGIN)`: circles in LV95 covering the course (start, checkpoints, finish; a circuit back to its start) widened by a margin, for `PublishedWorld.preload`.

## 0.1.8 — 2026-12-18

User data formats for servers. Not breaking: a new package entry and a clearer error message.

- New package entry `your-map-your-rules/user-data` (`viewer/src/user-data.ts`): `COLLECTIONS`, `isCollection`, `validateDoc`, `checkRace`, `checkResult`, `playable`, `isSlug`, `LIMITS`, `RACE_FORMAT` and the types `Collection`, `StoredEntry`, `RaceDoc`, `PackageStamp`, without the browser code of `./engine`. A server that stores races for players imports it to accept exactly what the game writes.
- `HttpUserStore` errors carry the server's message also when it answers `{ error: { code, message } }`, not only `{ error: "text" }`.

## 0.1.7 — 2026-12-18

- Optional `GameOptions.roadStyles` loads a per-user road style layer. Hosts grant editing by supplying a storage writer. Existing hosts keep their current behaviour.

## 0.1.6 — 2026-12-18

Resolver objects name their block revision. Not breaking: two optional fields.

- `PublishedObject.block` and `PublishedObject.revision`: the block revision whose index lists the object the resolver is asked for. A hosted service that signs URLs per revision needs them, because a world of several blocks shares one resolver and a file's key does not say which block it belongs to. `baseUrlResolver` ignores them.

## 0.1.5 — 2026-12-17

Race classes. Not breaking: a new payload field, and the existing fields keep their types.

- `RaceStartedEvent.trees` and `RaceFinishedEvent.trees`: the trees stand (drawn, their trunks stop the vehicle). With `vehicle` they are the run's class: best times and ghosts are kept per class. In `raceFinished`, `trees` is true only when the trees stood from the clock's start to the finish.
- Races ignore the top speed and tree collision settings: `physics` in race events always has both top speeds at 300 km/h (`RACE_TOP_SPEED_KMH`, exported) and `treeCollisions` equal to `trees`; `physicsModified` is now `!trees`. A leaderboard that counted only `!physicsModified` runs keeps working and can now rank the class without trees too.
- In races every building stands: buildings removed from the map no longer hide there, and the race designers no longer remove buildings.

## 0.1.4 — 2026-12-17

Saved maps (Download Map / Manage Maps). Not breaking: everything is new or optional.

- `SavedMaps` over a `PublishedWorld`: `download(block, revision?)` saves a block revision completely (quota checked first, persistent storage asked for, every file checked against its hash, in the background lane), `pause`, `remove`, `clear`, `blocks({ check })` (area, size, saved revisions, progress, updates available, eviction found), `estimate()`, `onChange`. Records in IndexedDB (`indexedDbSaved`, `memorySaved`); `SavedMapsError` with a `reason`; helpers `revisionObjects`, `unreferenced`, `formatBytes`.
- `savedMapsPlugin(saved)`: the "Saved maps" settings page; `SAVED_MAPS_NOTES`, the notes it shows players.
- `ContentCache.delete` (optional): `openContentCache` and `memoryContentCache` have it; a cache without it keeps removed maps' files.
- `PublishedSource.fill(paths, onProgress?, { signal, verify })` (loads files into the cache in the background lane; `verify` reads back and checks cached copies) and `keepIndex()`; `preload` uses `fill`. `PublishedWorld.catalog`, `storeId`, `sourceFor(block, revision?, indexSha256?)` (a revision on the world's queue and cache without joining it), `opened(block)` and `remember(block, revision, indexSha256)` (the revision that plays offline). Offline, `PublishedSource.open` prefers the revision saved complete (`savedRecordKey`) to the one opened last.
- `idbStore` writes resolve once their transaction has committed.

## 0.1.3 — 2026-12-17

Neighbouring blocks in the browser. Not breaking: everything is new or optional.

- `PublishedWorld` (a `TileSource`): a published map of several blocks played as one world, in the frame of the start block. `PublishedWorld.open({ catalog, resolve, start?, release?, neighbours?, reach?, runner?, cache?, records?, … })`. A block joins when the player comes within `reach` (default 10 km) of its square: its index and manifest are read ahead in the background lane, and the engine adds its tiles without a restart. Files in a block's own frame are shifted, and the road graph and places merged, in a Web Worker (`defaultRunner`; `inlineRunner` runs them on the calling thread; `workerRunner(make)` takes your own worker). `release` pins the revisions of the blocks played (a shared race's), and only those blocks join. `revisions` gives the revisions played, `blocks` the state of each block tried, `preload` opens the blocks an area reaches into first, `stats` counts all blocks' reads.
- `TileSource.near(e, n)` and `TileSource.watch(listener)` (optional): a source whose world grows; a listener added after the world grew hears its manifest at once (the engine adds only what it does not have). The engine tells it where the player is every half second and adds the tiles of the grown manifest it hears (terrain, buildings, roads, road lines, tunnels; the map, routes and address lookup cover the larger area).
- The engine draws the edge of the world's data: a translucent curtain on each side of a block with no block next to it (not published, not reachable, or on another grid), with an invisible floor beyond it, also in a gap between blocks.
- `PublishedSource.open` takes `share` (another source of the same store: one download queue, cache and counters), `offline` (the caller could not reach the catalog) and `background` (the index in the background lane); `indexSha256` and `worldManifest()` are public.

## 0.1.2 — 2026-12-17

Streaming published maps. Not breaking: everything is new or optional.

- `PublishedSource` (a `TileSource`): plays a block published by `npm run blocks -- publish` from any storage. `PublishedSource.open({ catalog, block, resolve, revision?, indexSha256?, cache?, records?, batchWindowMs?, batchSize?, concurrency? })`; `resolve(objects, signal, { renew })` gives the URLs (`baseUrlResolver(base)` for a static server or a public bucket; a hosted service passes its signing API). `preload(areas, onProgress, { signal, kinds })` loads LV95 circles into the cache; `stats` counts cache hits, downloads, bytes, renewals and hash failures. Files are kept in Cache Storage by their SHA-256 (`openContentCache`, `CONTENT_CACHE_NAME`, `memoryContentCache`), the index seen in IndexedDB (`indexedDbRecords`, `memoryRecords`).
- `TileSource.credits` (optional, `SourceCredits`): a source that knows its data's credits; the engine shows the text and links to the terms pages.
- The engine retries tiles that failed to load (2 s, doubling up to 30 s); a vehicle whose terrain or roads are not loaded waits with a note, and Retry once a file failed.
- Performance marks `yourmap:first-frame` and `yourmap:drivable` (measurements).
- After review, the same day: `PublishedSource.open` plays the cache only when the catalog cannot be reached (no connection, 5xx); a refused (401, 403) or missing catalog and an active revision without `indexSha256` are errors. Cached files are checked against their hash, `preload` counts a file as done once it is kept in the cache, and hashing works without Web Crypto (plain http on a LAN).

## 0.1.1 — 2026-12-17

- `GameFeatures.addresses` (optional, default on): off, the engine ignores the package's address layer (location line, building addresses as map destinations, removal labels). Not breaking: hosts that pass no value keep the layer.

## 0.1.0 — 2026-12-17

First versioned API.

- `startGame(options)` with the options of the engine split (container, tile source, house, user store, settings storage, features, start point, visit options, loading screen) and `plugins`.
- Plugins: `GamePlugin` with `setup(ctx)` returning an optional dispose; the context gives events, slots, the user store, the settings and notes.
- Slots: `beforeStart`, `settings.sections`, `races.tabs`, `races.raceActions`, `race.startPanel`, `race.finished`, `hud.corner`.
- Events: `worldReady`, `raceReady` (on the start line), `raceStarted` (drove off, the clock started), `raceFinished`, `teleported`, `settingsChanged`.
- Package exports: `./engine`, `./engine/style.css`, `./engine/map.css`.
- Breaking against the unversioned engine split: `GameFeatures.blockPicker` is removed; the local app adds the block picker link with a plugin (`viewer/src/local-plugins.ts`).
