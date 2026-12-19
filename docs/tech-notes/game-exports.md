# Tech note: exporting a region to other games

Status: ideas, nothing built (2026-12-19). This note collects what each game can import, how much of it our data could fill in automatically, and how to install the games on Fedora. It is not part of the specification. When an exporter is built, its decisions go into `docs/PROJECT_SPEC.md`.

Game formats and tool names below are from memory (mid-2026) unless marked as checked. Check each against the game's current documentation before building an exporter.

## What we already have

Everything an exporter needs is downloaded and read by the map tools already (see `tools/map/README.md`):

| Data | Source | Use in another game |
|---|---|---|
| Terrain heights | swissALTI3D (0.5–2 m), DHM25 / national heights outside | Heightmap |
| Aerial imagery | SWISSIMAGE (10 cm, 2 m) | Ground texture, or a tracing overlay |
| Buildings | swissBUILDINGS3D (3D roofs), plan outlines | Building blocks or meshes |
| Roads and paths | swissTLM3D `tlm_strassen_strasse` (3D lines, class, bridge, tunnel) | Road splines or road objects |
| Water | swissTLM3D lakes and rivers | Water areas, river channels |
| Land cover, trees | swissTLM3D `tlm_bb_bodenbedeckung`, `tlm_bb_einzelbaum` | Forests, single trees |

Rules for every exporter:

- The region is the owner's choice and may be personal. Exports are written under `data/exports/<game>/<name>/` (git-ignored), never into the repository. The exporters themselves are generic and take the area from the command line or `data/personal/site.json`.
- Credit "© swisstopo" (OGD licence: free use, commercial too, with credit). Add "© OpenStreetMap contributors" when OSM data is used.
- Coordinates are LV95. Each game wants its own frame and units: convert in the exporter and write the square (LV95 and WGS84) and the scale into a `README.txt` in the output folder.

## Overview

| Game | Kind | Imports | How much can be automated | First result | Linux |
|---|---|---|---|---|---|
| **BeamNG.drive** | Driving sandbox, soft-body physics | Heightmap, ground textures, roads, objects, forests (level files are JSON) | Most: terrain, imagery, roads, buildings, trees; maps up to about 8 × 8 km (16 × 16 km at most) | About 2 weeks | Native Linux build (Vulkan); Proton as fallback |
| **Arma 3** | Military sim, big open world | Heightmap, satellite image, surface mask, road shapefiles, object lists (Terrain Builder) | Most, but the toolchain is heavy | 2–3 weeks | Game through Proton; the tools are Windows-only |
| **Cities: Skylines 1 / II** | City builder | Heightmap only | Terrain and water; everything else traced by hand over an overlay | 1 day | CS1 native; CS II through Proton |
| **GZDoom / UZDoom** (Doom) | 2.5D shooter | Text map format (UDMF) | All of it: buildings, ground, water, trees, gameplay | 2–4 days | Native (Flathub) |
| **Duke Nukem 3D** (EDuke32) | 2.5D shooter with slopes | Binary `.map` (documented) | All of it, hills better than Doom | 3–5 days | Native (Flathub) |
| **Quake** (LibreQuake) | Full 3D shooter | Text `.map` brushes, compiled | Buildings with roofs, terrain as brushes | 1 week | Native (Flathub) |
| **OpenTTD** | Transport tycoon | Greyscale heightmap (built in) | Terrain only, by the game itself | 1 hour | Native (Fedora) |
| **SuperTux** | 2D platformer | Text level files | A route's height profile as a level | 1–2 days | Native (Fedora) |

Not suitable: **GTA V** (no official map tools; replacing the terrain is a huge, fragile modding project, and mods get you banned online) and **Far Cry** (the map editors sculpt terrain by hand; as far as is known none imports a heightmap).

## BeamNG.drive

The closest to what this project does: free driving with real physics. The built-in World Editor (F11 in the game) is a full level editor: terrain sculpting and painting, road splines, object placement, forest brush, lights and spawn points. It is the place to fix and finish what an exporter generates.

### Linux (checked 2026-12)

- BeamNG.drive has a native Linux build, the default on Steam since January 2026. It runs on Vulkan only. It is not fully officially supported yet, and the BeamNG launcher is not available on Linux.
- If the native build gives trouble, force Proton Experimental in the game's Steam properties (Compatibility). Players report that Proton uses 2–3 times more memory; HDR and DirectX 12 work only under Proton.

### How big a map can be (checked 2026-12, from player reports)

BeamNG does not publish an official maximum. The terrain is one square heightmap; its width in metres is the heightmap size in pixels × the metres per pixel (`squareSize`) set at import.

| Map size | Terrain | Notes |
|---|---|---|
| 4 × 4 km | 4096 px at 1 m | Very fine (from our 0.5 m data) |
| **8 × 8 km (recommended)** | 4096 px at 2 m | Our native resolution (swissALTI3D 2 m); safe in every game version |
| About 16 × 16 km (maximum) | 4096 px at 4 m, or 8192 px at 2 m | Coarser hillsides at 4 m (roads stay sharp, they are our own meshes); reports on whether 8192 px works conflict |
| Larger | Possible, not advised | Floating-point precision: camera shaking and flickering (z-fighting) beyond about 8 km from the map centre |

8 × 8 km holds a valley with several villages, the main road and a stretch of motorway; 16 × 16 km most of a district. Tiling several terrain blocks side by side is reported to give no collisions on the extra blocks, so one terrain per map. One forum post mentions a limit of about 4096 objects of one kind; check it before exporting every building of a large area as separate objects (merge buildings per tile if needed).

### Level files

A level is a folder `levels/<name>/` (zipped into a mod for sharing):

- `info.json`: title, description, preview images, spawn points shown in the menu.
- `main/items.level.json`, with subfolders per `SimGroup` (`main/MissionGroup/<group>/items.level.json`): the objects, one JSON object per line.
- The terrain: a `TerrainBlock` object pointing to a `.ter` file (made by importing the heightmap), and terrain materials.
- `forest/*.forest4.json`: tree instances, with their types in `art/forest/managedItemData.json`.
- Art: meshes (`.dae`), textures, materials (`*.materials.json`).

### What an exporter can do

| Part | From our data | Automated |
|---|---|---|
| Terrain | Our terrain already fitted under the roads → 16-bit PNG heightmap | Yes |
| Ground | Our 8 land-cover classes → terrain material layers (masks); optional SWISSIMAGE as base colour | Yes |
| Water | Lakes as water planes, rivers as river objects | Yes |
| Roads | Our road meshes (bridges and widths included) as static meshes, plus `DecalRoad` splines along the centrelines so the AI traffic and navigation have a road network | Yes; check junctions by hand |
| Bridges, tunnels | Bridge and tunnel tube meshes; terrain holes at tunnel mouths | Mostly |
| Buildings | Our GLB → `.dae` with collision. Our facade shader does not carry over: plain wall and roof materials, or textures baked from the facade data | Yes (plain), more work for textures |
| Trees | Forest items from `tlm_bb_einzelbaum` and forest areas, with BeamNG's own tree models | Yes |
| Spawn points, minimap | Start at the owner's chosen point; minimap from our map layer | Yes |
| Races | Our races as time trials (checkpoints) | Yes |
| Details | Signs, guard rails, lamps, fences | By hand in the World Editor |

BeamNG.tech (the research edition) documents a "Terrain and Road Importer"; whether the consumer game ships it is not checked. The exporter above does not need it.

### Plan

1. Terrain, ground layers and water: a drivable empty valley (2–3 days).
2. Roads, bridges and tunnels, with the AI road network (3–5 days).
3. Buildings and trees (3–5 days).
4. Spawn points, minimap, races, packaging as a mod (1–2 days).

About two weeks in all. A possible command: `npm run export:beamng -- --center E,N --size 8km`, writing to `data/exports/beamng/<name>/`.

## Arma 3

The classic way to build real-world terrains (many community maps are real places). Arma 3 Tools (free on Steam) include **Terrain Builder**.

- **Inputs:** heightmap as an ASCII grid (`.asc`), satellite image, surface mask (colours for grass, forest, asphalt, rock), road network as shapefiles, objects (buildings, trees, fences) as text lists of model + position + rotation.
- Everything except the object models can come from our data. Buildings and trees are matched to Arma 3's model library by size and type (a house, a barn, a church, a conifer), not imported as our own meshes.
- The tools are Windows-only and need a set-up work drive (`P:`). On Linux, use a Windows machine or VM for the tools; the game itself runs through Proton.
- Community helpers exist (Mikero's tools, terrain processors); check what is current.

## Cities: Skylines 1 and II

City builder. Only the terrain is imported; roads, zones and trees are traced by hand over the aerial image shown through an image-overlay mod, which is then switched off. Start with CS1.

| | Cities: Skylines 1 | Cities: Skylines II |
|---|---|---|
| Heightmap | 1081 × 1081 px, 16-bit greyscale PNG | 4096 × 4096 px, 16-bit greyscale PNG or TIFF |
| Area | about 17.28 × 17.28 km (16 m per pixel) | 14.336 km playable (3.5 m per pixel); optional world map 4096 × 4096 px of 57.344 km around it (14 m per pixel) |
| Height range | 0–1024 m (white = 1024 m) | default 4096 m, can be changed in the editor |
| Import | `Addons/MapEditor/Heightmaps`, then import in the map editor | Map editor, import heightmap (and world map) |

The Paradox wiki page (https://skylines.paradoxwikis.com/Heightmap) blocks automated reading; check these values there. Heightmap websites for comparison: terrain.party was down (503) on 2026-12-19; heightmap.skydark.pl (CS1 and CS2) and tangrams.github.io/heightmapper work, but use about 30 m worldwide terrain against our 0.5–2 m.

The exporter (about a day, no mods; `npm run export:skylines -- --center E,N --game cs1|cs2`) would write:

1. **Heightmap** from swissALTI3D, resampled to the game's size. For CS II the world map comes from the coarser national heights.
2. **Water cut in:** lakes lowered below the game's water level, rivers and streams cut as channels down to the lake. The main lake of the square becomes the game's water level and fills by itself.
3. **Height fit:**
   - CS II: the 4096 m range fits; set the base so the lake is at water level.
   - CS1: 0–1024 m is too little for a valley lake at 400 m and peaks at 2,700 m. Offset to the lake, then one of:
     - `clip`: true scale up to the limit, everything above flat (table mountains);
     - `scale`: everything squeezed by one factor (about 0.4 here); real shapes, but all slopes flatter and buildings look big against the mountains;
     - `soft` (default): true scale up to a knee about 600–700 m above the lake, where towns and roads are, then the peaks compressed smoothly into the rest. Report the knee, the factor above it and the highest point before and after.
4. **Aerial overlay** from SWISSIMAGE for exactly the same square and pixel grid.
5. **Drawn map overlay** (optional): motorways, main roads, railways, tunnels, water, forest edges in distinct colours, and a marker at each river's upstream end, where the game needs a water source.
6. **Road guides** (optional): motorways and main roads pressed 0.5–1 m into the heightmap.
7. `README.txt` with the import steps, the square, the height offset and scale, and the credit.

Things to watch: overlay mods usually draw a flat sheet at one height, which floats over valleys in hilly regions; the game has one water level, so higher lakes need their own water sources; a square across the national border has no swisstopo data on the far side (fill from coarse heights and say so).

Later, only if tracing by hand is too much: a C# road-import mod (1–2 weeks, needs the game to test, real networks need cleanup; check existing OSM import mods first) and a tree mod (easier).

## GZDoom / UZDoom (Doom)

Doom maps are 2D outlines with a floor and ceiling height per area ("sector"), which is what a town is in our data: building outlines with heights, and ground heights.

- **Engine:** GZDoom, or **UZDoom**, the community fork that continues it since late 2025. Both play the same maps. Game data: **Freedoom** (free), so no Doom copy is needed.
- **Format:** UDMF, a plain-text map (`TEXTMAP`) inside a WAD file between a `MAP01` and an `ENDMAP` lump. GZDoom builds the BSP nodes itself when they are missing, so no node builder is needed.
- **Scale:** about 32 map units per metre (the player is 56 units tall). Keep a map within about ±32,000 units, so about 1.5–2 km across; a neighbourhood of 500 × 500 m is comfortable.
- **Mapping:**
  - buildings: solid sectors with the ceiling at the roof height (or one step per roof part);
  - ground: outdoor sectors with sky ceilings, floor heights stepped from the terrain (8 units = 25 cm steps), or GZDoom slopes for smooth hills;
  - water: lakes and streams with water flats; trees as tree things;
  - gameplay by rules: player start, keys at landmarks (church, station), monsters by area, the exit somewhere fitting.
- **The hard part:** a valid map has no overlapping lines, so all outlines (buildings, roads, height bands, water) must be cut into one planar arrangement. A polygon library (clipper2 or similar) does it.
- **Editing by hand afterwards:** Ultimate Doom Builder (Windows, Linux build from source), SLADE or Eureka (both on Linux).
- The original 1993 engine has hard limits (visible planes, segments); a real town needs GZDoom/UZDoom.

## Duke Nukem 3D (EDuke32)

Build engine: sectors like Doom, but **sloped floors and ceilings** built in, and rooms over rooms, so hilly towns and bridges look better.

- **Engine:** EDuke32. Game data: the shareware episode (`DUKE3D.GRP`, free) is enough to test; the full game from a store for all textures and monsters.
- **Format:** binary `.map` (version 7), documented and simple: sectors, walls, sprites. Editor: Mapster32, which comes with EDuke32.
- **Scale:** about 512 units per metre horizontally, heights in units of 1/16 of that; maps can be large.
- Same pipeline as Doom, with slopes from the terrain instead of steps.

## Quake (LibreQuake)

Full 3D: buildings with real roofs, arches, bridges over roads.

- **Engine:** Quakespasm (or vkQuake / Ironwail). Game data: **LibreQuake** (free).
- **Format:** text `.map` of convex brushes, compiled to `.bsp` with ericw-tools (`qbsp`, `vis`, `light`). Editor: TrenchBroom.
- **Mapping:** each building is extruded to brushes (walls, roof planes); terrain becomes a mesh of triangular brushes; a 1–2 km area is the practical limit for one map.
- More work than Doom (brushes must be convex and sealed), but the result looks like the real town.

## OpenTTD

Transport tycoon, free and open source. It **imports greyscale heightmaps itself**: Scenario Editor or the main menu → Play heightmap.

- An 8-bit greyscale PNG, any size (it is scaled to the map size chosen, e.g. 512 × 512 or 1024 × 1024 tiles). Black = sea level.
- Export: swissALTI3D or the national heights of the chosen square, rescaled to 0–255 with the main lake as black. OpenTTD's terrain is coarse (height levels), so a region of 30–100 km works better than a small town.
- Towns, industries and the rest are generated by the game, or placed by hand in the scenario editor at their real positions.

## SuperTux

2D platformer, open source. Idea: the **height profile of a route** (a street, a hike up a hill) becomes the ground line of a level.

- **Format:** text level files (`.stl`, S-expressions) with tilemaps, objects and enemies. The built-in level editor can open them afterwards.
- Export: sample the terrain along a route (from our road lines or a GPX track) every few metres, scale it to tiles (e.g. 1 tile = 4–8 m horizontally, heights exaggerated), add platforms, coins and enemies by rule, trees from the land cover as background.

## Installing on Fedora

Checked on Fedora 45 (2026-12-19). Fedora's Flathub remote is filtered. Use `flatpak search` to see what it offers, or `sudo flatpak remote-modify --no-filter flathub` to see all of Flathub.

```sh
# OpenTTD with free graphics, SuperTux, Freedoom and the Eureka Doom editor (Fedora packages)
sudo dnf install openttd openttd-opengfx supertux freedoom freedoom2 eureka

# Doom engine: UZDoom (maintained fork) or GZDoom, plus the SLADE editor
flatpak install flathub org.zdoom.UZDoom       # or org.zdoom.GZDoom
flatpak install flathub net.mancubus.SLADE

# Duke Nukem 3D engine (put DUKE3D.GRP where it asks)
flatpak install flathub com.eduke32.EDuke32

# Quake: engine, free game data and the map editor
flatpak install flathub net.sourceforge.quakespasm.Quakespasm
flatpak install flathub io.github.lavenderdotpet.LibreQuake
flatpak install flathub com.kristianduske.TrenchBroom
```

- **Freedoom:** `freedoom` installs `/usr/share/doom/freedoom1.wad` (Doom 1 style, Phase 1) and `freedoom2` installs `/usr/share/doom/freedoom2.wad` (Doom II style, Phase 2, which most maps are made for). See "Doom on Fedora, step by step" below.
- **BeamNG.drive, Arma 3, Cities: Skylines:** through Steam (`sudo dnf install steam` from RPM Fusion nonfree, or the Steam Flatpak `com.valvesoftware.Steam`). Turn on Steam Play (Proton) for Windows-only games, and check ProtonDB for each game. Arma 3 Tools (Terrain Builder) need Windows; see the Arma 3 section.

### Doom on Fedora, step by step

Checked on Fedora 45 (2026-12-20) with UZDoom 5.0.4 from Flathub.

1. **Install** (as a user with sudo). Flathub is a system-wide remote, so UZDoom is installed for every user on the machine:

   ```sh
   sudo dnf install freedoom freedoom2
   flatpak install flathub org.zdoom.UZDoom
   ```

2. **Set up, as the user who plays.** The game opens on that user's desktop, and the override below is per user. The Flatpak sandbox can't see the host's `/usr/share/doom`, so copy the WADs into a folder of your own and let UZDoom read it:

   ```sh
   mkdir -p ~/Games/doom && cp /usr/share/doom/freedoom1.wad /usr/share/doom/freedoom2.wad ~/Games/doom/
   flatpak override --user --filesystem=~/Games/doom:ro org.zdoom.UZDoom
   ```

   `flatpak override --user --show org.zdoom.UZDoom` shows the folder it may read.

3. **Play:**

   ```sh
   flatpak run org.zdoom.UZDoom -iwad ~/Games/doom/freedoom2.wad   # Freedoom Phase 2 (Doom II style)
   flatpak run org.zdoom.UZDoom -iwad ~/Games/doom/freedoom1.wad   # Freedoom Phase 1 (Doom style)
   ```

4. **Play an exported map** (a PWAD on top of Freedoom): copy it into `~/Games/doom/`, or allow the export folder too, then add `-file`:

   ```sh
   flatpak override --user --filesystem=<checkout>/data/exports/doom:ro org.zdoom.UZDoom
   flatpak run org.zdoom.UZDoom -iwad ~/Games/doom/freedoom2.wad -file <checkout>/data/exports/doom/<name>/<name>.wad
   ```

5. **For an idea of the look** a village export can reach: *Wolfenstein: Blade of Agony*, a free standalone game made with GZDoom, with its own textures and European towns and villages (`flatpak install flathub com.realm667.Wolfenstein_Blade_of_Agony`, then start it from the app menu).

Which engine: only the GZDoom family (UZDoom, GZDoom) has the sloped floors and PNG textures a village export needs. Chocolate Doom and Crispy Doom (the original 1993 limits), DSDA-Doom and Woof! (classic maps) can't show it. Zandronum and Odamex are for online multiplayer.

Freedoom against the original game files: UZDoom is only the engine, and any IWAD works, either Freedoom or an original `doom.wad`/`doom2.wad` (for example from the DOOM + DOOM II pack on Steam). Freedoom has the same monster, weapon and item types, with the same internal numbers and the same texture names, but its own art, sounds, music and levels. It is free to share. An exported map uses its own textures, so it plays the same on either; with Freedoom the whole package can be shared, with the originals only the map file.

## Suggested order

1. **OpenTTD**: an hour, only a heightmap.
2. **BeamNG.drive**: the terrain with the aerial texture, then roads; the biggest reward for driving.
3. **GZDoom / UZDoom**: a neighbourhood as a Doom level.
4. **Cities: Skylines 1**: heightmap, water and overlays.
5. Then Arma 3, Duke Nukem 3D, Quake or SuperTux as interest goes.
