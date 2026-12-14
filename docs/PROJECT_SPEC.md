# Village Twin — Project Specification

> Working title. A community-built, walkable 3D twin of a Swiss village: "your own Street View, but as a game".
> Status: concept / v0.22 — 2026-12-14 (a national base around a canton package: the rest of Switzerland in coarse terrain (levels 0–2, DHM25 25 m heights blended into the canton's swissALTI3D with a correction faded over 400 m, no cracks at the border) and game-look ground cover from the national swissTLM3D, without trees, buildings or addresses outside the canton; motorways and main roads driveable nationwide with the terrain fitted under them (tunnels left out); route graph, places, map and the location line's road numbers for the whole country; `--base national|none` and `--dry-run` for the build and setup; the viewer streams it within the existing budgets, with the game ground where a tile has no imagery; §12). v0.21 — 2026-12-14 (the game look becomes the default ground and the aerial imagery a reference layer in two qualities: world format 2 keeps the imagery apart from the terrain, whose tiles become compact heights, with a `low` set from SWISSIMAGE 2 m everywhere and a `high` set from the 10 cm imagery where downloaded; Y cycles game, imagery low and imagery high; a whole canton as one world package with full detail inside its outline; downloader `--imagery` and `--heights`; `npm run setup` for a fresh clone; streaming of imagery beyond the download not built after checking the terms; §12). v0.20 — 2026-12-14 (trees in the game look: generated trees kept clear of roads, tracks, bridges and buildings by a clearance plane baked into the ground layer from the exact road lines, mapped trees moved out of carriageways, a hook for designer tree edits; tree trunks stop the walker and the car, with a switch on the settings page; no tree popping in motion: planting ahead along the motion and per-cell fades; §12). v0.19 (three HUD options in the viewer, each switched on the settings page and remembered: the frame-rate box (` key), coordinates in WGS84 and LV95 with the height, and a location line saying where the player is (address with house number, street, motorway number and exit, or locality) from a new `address` layer of the world package built from the official directory of building addresses and swissTLM3D; §12). v0.18 — 2026-12-13 (vegetation by distance in the game look: far trees as camera-facing cards with tree pictures made in code, from the end of the 3D trees out to 2.5 / 4.5 / 7 km, the same trees in both steps by nested ranks; cheaper tree updates and simpler far 3D trees; §12). v0.17 (procedural facades on the buildings of world packages: windows by storey, doors, shutters, plinths and wall materials in the wall shader from per-vertex facade attributes baked by the buildings layer, and tile, slate or sheet patterns on the roofs; B cycles facades, coloured and plain; §12). v0.16 (a game look for the ground of world packages, switched with Y against the aerial imagery: textures from the swissTLM3D land cover baked per terrain tile by a new `ground` layer, and instanced trees in the forests; §12). v0.15 (optional furnished house in the desktop and village viewers, §12; a full-screen map on M with place search and routes by car or on foot for world packages, from a new `map` layer, §12). v0.14 (loading by distance and level of detail: a world package for large areas (e.g. 40 × 40 km) as a quadtree of terrain and imagery tiles from 16 km down to 500 m, building tiles with boxes far away, road tiles with seamless edges, built incrementally and in parallel; the viewer streams it by screen-space error and distance within memory budgets; village packages still load; see §12). v0.13: shorter walking body, toggle crouch and crouched jumps (§12). v0.12: roads rebuilt as a network: textured, lit road material with painted markings by class, soft shoulders, junction patches instead of overlapping ribbons, and a smoothed driving profile per line in `roads/lines.json` that the car and the road meshes share, the terrain fitted just under the roads; older packages still load; see §12). v0.11: graphics step 1 on the desktop: a fixed sun matching the shadows in the aerial imagery, cascaded real-time shadows from buildings, the house and the car onto the terrain, roads and each other, the unlit aerial image darkened only by the new shadows, a gradient sky with haze and an edge fade, and a graphics quality switch, O and `?quality=`, whose low level is the old look and is forced in WebXR; see §12). v0.10: driving checkpoints shown as soft beacons, only the next one and a hint of the one after, only while driving; the house's height set from the terrain under its whole footprint, with a plinth below and the terrain cut away inside, and an optional `anchor.height_offset`; gamepad support on the desktop for walking, flying and driving; see §12). v0.9: an optional desktop driving mode, pulled forward from the P8 game modes at the owner's request: V gets into an arcade car on the nearest road and out again, walking and flying unchanged; one checkpoint run as the only goal; the village package gains the road centrelines; see §12). v0.8: village buildings get a coloured look, switchable with B against the plain one at the same draw calls: roof colours sampled from SWISSIMAGE, deterministic plaster walls, vertex colours; see §12). v0.7: roads and paths from swissTLM3D as draped ribbon surfaces in the village package, one draw call per chunk, toggled with T in the viewer; see §12). v0.6: first P2 village slice, see §12: `tools/village` builds terrain, aerial imagery and buildings of the site square as chunked GLB files plus a JSON manifest, 3D Tiles deferred; the viewer flies over the village with the private house placed by its anchor; swissBUILDINGS3D 3.0 carries EGIDs for about 93 % of the buildings in the site square. v0.5: web viewer for P1a defined, see `viewer/README.md`: Vite dev server over HTTPS on the LAN serving the house package in place, first-person walk with capsule collision and stairs, WebXR with smooth locomotion and snap turn, teleport deferred, frame-rate overlay for the Quest 2 measurement). v0.4: house schema and the `import-sh3d`, `validate` and `build` tools defined, see `docs/house-schema.md`; the roof is built as its own GLB. v0.3: architecture review applied: committed scope narrowed to P1–P2, privacy model tightened, agent-driven house workflow, Sweet Home 3D import, rebuilt facades as the public default, coordinate frame and tile delivery clarified.
> Audience: the project owner, contributors, and their coding agents. Reference dev machine: a Linux VM with an 8 GB GPU.

**How to read this document.** P1 and P2 are the committed plan and are specified concretely. P3 and later are the vision: they set direction and constrain early decisions, but they are not a commitment and will be re-specified when they come up. Sections that are vision-only are marked *(vision)*.

---

## 1. Vision

A 3D world of the owner's village (later: region, mountains) that anyone can walk, fly and teleport through in a browser or in VR.

- **Base** is built from free swisstopo open data (terrain, buildings with roofs, aerial imagery).
- **Detail** is added by contributions: phone photos, 360° captures, photogrammetry / Gaussian-splat scans.
- **Private layers** (real interiors, custom models) belong to property owners and **are never stored on or sent to project servers**.
- **Time slider** *(vision)*: the same world rendered as it is today, as it looked historically, or as a speculative future (e.g. cyberpunk).
- **360° viewer** *(vision)*: original panoramic captures of public places are also browsable on their own.

The project is private (owner, family, friends) until the removal and opt-out process of P5 exists. There is no public URL before that.

## 2. Who uses it and what they see

| Role | Can see | Can do |
|---|---|---|
| **Visitor** (anonymous) | Public world: terrain, buildings with rebuilt facades, public buildings (e.g. church) with real exteriors and interiors, public 360° panoramas, themes | Walk, fly, teleport by place name, VR |
| **House owner or resident** (no account needed) | Public world + their own private house, rendered in place, on their own device only | Build and edit their house locally with the project tools and their own coding agent; load it into the viewer |
| **Contributor** (account) *(vision)* | Same as visitor | Submit photos and scans; submissions pass anonymisation and moderation before anything is published |
| **Verified owner** *(vision)* | Same as visitor | Claim their building: opt in to a photo-real facade, or publish chosen parts of their model |
| **Moderator / admin** *(vision)* | Everything public + moderation queue | Approve or reject contributions, handle removal requests |

Rules that follow from the table:

- **Loading a private house needs no verification.** It only changes what that person sees on their own device.
- **Opt-out needs no proof.** Anyone living in or owning a building can ask for it to be shown in the neutral default look; honouring a wrong request costs nothing. Residents have the same right as owners.
- **Claiming needs verification.** Anything that makes a specific private building *more* detailed or more real in public (photo-real facade, published interior) requires proof of ownership.

## 3. Privacy model (core design principle)

### 3.1 Public layer

- **Private houses are shown with rebuilt facades, not photos.** The public representation is derived data: wall colour, material class, positions and sizes of openings, parts from the catalog (§5.5). The source photos are inputs; they are not published.
- **Photo-real exteriors and interiors** only for public buildings (church, town hall, station) and for owners who opt in (verified, §2).
- **Opt-out** returns a building to the **neutral default look**: plain swisstopo volume with a generic material, identical to buildings nobody has worked on yet, so an opt-out is not visible as such.
- **Removal "without red tape"**: free online form + postal address, no proof required.
- **Generated interiors of real private homes** never appear in the `today` theme. They are allowed only in historic and fictional themes and game modes, or when the owner opts in. They are generated from register data and a random seed, never from real data, and are visibly marked "generated".
- **Imagery that is published** (panoramas, landmark scans): automatic blurring of faces and licence plates, manual review near sensitive sites (schools, hospitals, courts).
- **No imagery from above head height into private enclosed areas** (gardens behind walls or hedges):
  - 360° pole height limited to roughly eye level in residential streets.
  - No own drone imagery over residential areas; use SWISSIMAGE for top-down. Drone captures only for landmarks and public sites (check the restricted-zone layer on map.geo.admin.ch first).
- **Raw 360° panoramas**: published only in public places, with private facades masked automatically using the 3D model.
- **Raw contributions** *(vision)*: stored unpublished, access-restricted, stripped of metadata that identifies the contributor's device, and deleted once the derived data has been accepted. The retention period is set before P6.

### 3.2 Private layer

**The guarantee:** a private house (plans, model, photos, edits) is never stored on, or transmitted to, any server operated by the project.

What makes it hold:

- The viewer reads the house from the owner's own machine or from a local file. It never sends house content over the network.
- The viewer page loads no third-party scripts and no analytics, and ships a content-security policy that restricts where it may connect. The code is open so this can be checked.
- No language model is built into the application (§4.3).

What is outside the guarantee, and the owner's own choice:

- Using a cloud coding agent on their own house files sends those files to that agent's provider.
- Where they keep and back up their files.

Practicalities:

- **P1:** the house is served to the browser and to the headset from the owner's own machine over the local network. WebXR requires HTTPS, so the dev server needs a certificate or a local tunnel.
- **Later:** load a house package file in the browser and cache it in browser storage (OPFS / IndexedDB). The cache can be wiped by the browser at any time; the file stays the source of truth, and each device imports it separately.
- **Optional, much later:** end-to-end encrypted sync, where the server stores a blob it cannot decrypt.

### 3.3 Legal

- Swiss data-protection law (revFADP/nDSG) applies; "Google shows it" is not a licence.
- Reference: Swiss Federal Supreme Court, 31 May 2012, 1C_230/2011 (Google Street View).
- **Private phase:** use by the owner, family and friends, with no public URL.
- **The gate is the first public URL showing other people's houses**, not the first payment or the first contribution. Before that gate: consult a Swiss data-protection lawyer; have terms of use, contributor licence and privacy policy; have the removal process of P5 working.
- **Controller:** the owner personally during the private phase. Before going public the controller becomes an organisation (likely an association). Design everything that names a controller (forms, notices, contact address) so that it can be an organisation.
- Do **not** use Google Street View imagery or Google Photorealistic 3D Tiles to build or derive content (terms of service). Mapillary (CC BY-SA) is usable with attribution, and its share-alike terms then apply to what is derived from it.

### 3.4 The repository stays generic

The code repository contains no personal information: no names, no place narrower than the canton, no coordinates or EGID of a private house, no floor plans or photos. Personal inputs live in a git-ignored `data/personal/` folder. Tests and examples use a fictional sample house. The binding rule is in `AGENTS.md`.

## 4. Architecture

```
            ┌──────────────────── Shared world data ────────────────────┐
            │  Terrain + imagery tiles   Building tiles (3D Tiles/glTF) │
            │  Landmark scans (mesh / Gaussian splats)                  │
            │  360° panoramas (equirect)   Theme/style sets (time)      │
            │  Index: building id ↔ EGID, place-name search             │
            └───────────────────────────┬───────────────────────────────┘
                                        │ HTTPS (static)
                                        ▼
                         Web viewer (three.js + WebXR)
                  desktop · mobile · Quest 2 browser (minimum spec)
                                        ▲
                                        │ local network or local file (never a project server)
              Private house: plan.json ──build──▶ GLB per floor
                             ▲
                             │ import-sh3d · apply-edit · validate   (CLI tools)
              Owner + their coding agent, on their own machine
```

**Key decision:** one web client. It covers desktop (WebGL/WebGPU), phones, and Quest 2 VR through the headset's browser (WebXR).

**Quest 2 is the minimum spec, with a budget.** Starting budget, to be confirmed by measurement (§10, P2 spike):

- 72 fps stable in VR.
- About 150 draw calls and 300,000 triangles in view.
- GPU-compressed textures (KTX2); no real-time shadows or post-processing in VR.
- Gaussian splats are not assumed to work on the headset. Every splat landmark needs a mesh fallback.

**Not part of the plan:** PC VR through Quest Link is optional and needs a Windows machine. A native Unreal or Godot client *(vision)* would consume an **export** of the world data, not the same tiles (§4.1).

### 4.1 Coordinate system

- **Source of truth:** LV95 (EPSG:2056) for position, **LN02** for heights (the height system of the swisstopo products used). Metres.
- **World frame:** LV95 minus a fixed site origin, treated as flat: `x = E − E0` (east), `y = H` (up), `z = −(N − N0)` (south). No geodesy in the client. This is exact enough for a village and gives an acceptable flat-map world at canton scale.
- The site origin comes from the site configuration, never from code.
- Inputs in other systems (phone GPS in WGS84) are converted to LV95 when they are ingested.
- Earth-centred coordinates (ECEF), which Cesium-based engines expect, are produced only by an export step.
- Every asset carries its georeference so layers line up automatically.

### 4.2 Building identity

- Every building has an **internal building id** taken from the source geometry.
- The federal building ID **EGID** is an attribute linking to the building register, opt-out status and private houses. The relation is many-to-many: outbuildings often have no EGID, and one volume can cover several EGIDs.
- Checked in P2 (§12): swissBUILDINGS3D 3.0 (still Beta) carries the EGID as a generic attribute; in the site square about 93 % of the buildings have one (the rest are mostly outbuildings). Fallback for the others: join register points to footprints.

### 4.3 Agent-driven house workflow

There is no prompt box and no language-model integration in Village Twin. "Edit by prompt" means: the owner asks their own coding agent, which runs the project's tools on the owner's machine.

Design consequences:

- **A documented house schema** (`plan.json`, with a JSON Schema) is the contract.
- **Command-line tools do the real work**; agents call them and never hand-edit 3D files:
  - `import-sh3d` — Sweet Home 3D file(s) → `plan.json`.
  - `validate` — schema and geometry checks (references, openings inside walls, stairs that reach the next floor; closed rooms once rooms are used by the builder).
  - `apply-edit` — one edit operation (e.g. set a wall's colour, add a window) → updated `plan.json`.
  - `build` — `plan.json` → one GLB per floor, plus one for the roof.
- **`AGENTS.md`** describes the workflow so that any contributor can clone the repository and build their own house with their own agent.
- **A fictional sample house** in the repository serves as example, test fixture and documentation.
- The tools are written in TypeScript so that the same builder runs on the command line and, later, in the browser.

## 5. Data & formats

### 5.1 Base layer (swisstopo, free OGD)

| Dataset | Use |
|---|---|
| swissALTI3D | Terrain (DTM) |
| SWISSIMAGE | Ground texture / aerial view. Low resolution everywhere; 10 cm only on demand (see below) |
| swissBUILDINGS3D 3.0 (Beta; 2.0 as fallback) | Buildings, LOD2 roofs |
| swissTLM3D | Road network (widths, classes), paths, railways |
| swissSURFACE3D (optional) | Vegetation / surface detail |
| Federal building register (GWR) | Floors, construction period, number of dwellings. Check the public-access level of each attribute before use |
| Swiss place-name search (geo.admin.ch API) | Teleport-by-name |
| Official directory of building addresses (Federal Statistical Office, published by swisstopo) | Street, house number, postcode and locality of the place where the player is (v0.19, §12) |
| Historical maps (Dufour, Siegfried) | Extent of settlement over time (not individual buildings; see §5.4) |

**Download:** through the public swisstopo STAC API, into `data/swisstopo/` (git-ignored). Swisstopo also hosts ready-made 3D Tiles for buildings and vegetation and a terrain service; these are useful for experiments, but fair-use limits apply, so anything beyond private use is served from our own copy.

**Licence:** swisstopo OGD — free for any use including commercial and redistribution, with the source credit "© swisstopo".

**Delivery format**

- **P2:** a hand-rolled, minimal tileset for the 3 × 3 km site: terrain and buildings as a small number of GLB chunks in the world frame (§4.1), wrapped in a 3D Tiles 1.1 tileset so the viewer can load by distance. Only the imagery needs a real resolution pyramid. *First slice (§12): the GLB chunks are listed by a plain JSON manifest instead of a 3D Tiles tileset, and the viewer loads them all.*
- **Later (P7):** a proper tiling pipeline, when the area outgrows hand-rolled chunks.

**Known weakness:** aerial imagery is not a walkable ground. At eye height 10 cm pixels are a smear with cars and shadows baked in. Road and path surfaces generated from swissTLM3D, vegetation, and rebuilt facades have to carry the ground-level look; how well this works is an open risk to check in P2.

**Area growth and detail levels**

- Start: 3 × 3 km around the village → 9 × 9 km → eventually the whole canton (~2,800 km²).
- Terrain (2 m) and buildings: whole area (comparatively small).
- Aerial imagery: low resolution everywhere.
- **"Initialise neighbourhood"** command: downloads 10 cm SWISSIMAGE and 0.5 m terrain **only for the chosen neighbourhood**, as the reference for placing detail (driveways, gates, garden walls, roof features). Full-resolution data for the whole canton would be hundreds of GB — avoid.

### 5.2 Detail layers

- **Rebuilt facades** for private houses (§5.5).
- **Landmark scans** *(vision)*: Gaussian splats (.ply/.spz) with a textured-mesh fallback (glTF), aligned to LV95. Processed on the dev machine with tools that run on Linux (nerfstudio / gsplat; Metashape is commercial; Postshot would need a Windows machine). 8 GB VRAM → capture and train in chunks (one building or street segment at a time).
- **360° panoramas** *(vision)*: equirectangular JPEG + pose (position, heading), also viewable standalone. Public places only.

### 5.3 Private house (owner-held)

The **source** is canonical; meshes are derived and can always be rebuilt. The schema, the frame of `plan.json` and the GLB node names are documented in `docs/house-schema.md`; the tools live in `tools/house/`.

```
myhouse/                 # a folder now; zipped as myhouse.vtpkg later
├── manifest.json        # schema version, building ref (EGID optional), LV95 anchor, rotation, floors[]
├── plan.json            # canonical parametric source: levels, walls, openings, rooms, stairs, roof, materials
├── materials/           # optional textures
└── build/               # derived, never edited by hand
    ├── floor_0.glb      # one GLB per floor, Y-up, metres
    ├── floor_1.glb
    ├── roof.glb         # the roof, shared by all floors
    └── exterior.glb     # optional real exterior
```

- **Parametric:** the model is built from measured plans (walls, openings, slabs, stairs, roof), so it stays editable: "paint wall X sage green" changes one value in `plan.json` and rebuilds the affected mesh.
- **Sweet Home 3D is an import format, not the source of truth.** `import-sh3d` reads the `Home.xml` inside a `.sh3d` file (walls, openings, levels, colours), one way, into `plan.json`. It accepts one multi-level file or one file per floor. It reads the file format only and reuses no Sweet Home 3D code, which keeps the licence choice open.
- What Sweet Home 3D does not express well (floor-to-floor heights when floors are separate files, stairs, roofs, sloped ceilings) is added to `plan.json` after import.
- **Edit history** is the owner's own version control of their house folder. There is no separate edit-history file.
- When a house is loaded, the viewer replaces the public building it refers to.

### 5.4 Themes (time slider) *(vision)*

- `today` (default) · `historic` · `future-cyberpunk` · …
- A theme = per-building style assignment + material/decoration set.
- **Limits of the sources:** the Dufour map (1845–65, 1:100,000) and the Siegfried map (from 1870, 1:50,000 in the Alps) show the extent of settlement, not individual buildings, and nothing before 1845. The building register's construction period is coarse for old buildings. A building-accurate historic theme therefore needs cadastral maps, local archives or manual work, and its period is chosen by what those sources support.
- Style references: ETH Library e-pics, cantonal archives, local history societies, old postcards.

### 5.5 Facade rebuilding *(vision; the public default for private houses)*

Goal: swisstopo buildings stop being grey blocks without publishing photos of private homes.

1. Match photo to building (phone GPS + heading, or the user picks the building).
2. **Rectify** each facade photo onto the matching wall (straightened, metric facade image).
3. **Find openings and features**: doors, windows (incl. shutters), garage doors, gates, balconies.
4. Replace the flat wall with real geometry: cut openings at measured positions, insert the best-matching components from the parts catalog (§7).
5. Extract **wall colour and material class** (plaster / brick / stone / wood) → material from the library, not a raw photo.

Start manual or semi-manual (the user marks openings on the rectified image, tools do the geometry). Automate steps 3 and 5 with segmentation models only once the manual path works; each automated step is a research task in its own right on an 8 GB GPU.

Output per building: an edit layer (`building_edits/<building-id>.json` + any custom meshes), not a modified base tile. Source photos stay with the contributor or are deleted after derivation (§3.1).

## 6. Capture guidelines

### 6.1 Phone photos (default, minimum effort)

A normal phone is enough to model a house exterior well. Per house:

- **One photo straight on per visible facade**, plus **one from each corner at ~45°** (each corner shot shows two facades and helps geometry).
- Whole wall in frame incl. roofline and ground line; step back across the street rather than tilting the phone up.
- Wide mode (0.5×) is fine — lens distortion is corrected; avoid panorama mode (it bends straight lines).
- Overcast light is best (no hard shadows hiding colours); avoid people and cars in frame.
- Keep location services on so photos carry GPS; otherwise note the house number.
- Optional: a close-up of the wall surface (≈1 m²) for material capture.

### 6.2 Other sources *(vision)*

- 360° camera: faster for whole streets; slow walking pace, pole at ~eye height, overlapping passes.
- Landmarks: orbit at several heights; interiors only where public and permitted.
- Drone: landmarks only, follow FOCA rules, check restricted zones.
- All uploads → auto face/plate blur → moderation → publish.

## 7. Builder mode ("Minecraft creative" for real architecture)

Walk or fly freely and edit the world with tools instead of blocks, like a home-designer app inside the twin.

**P1b (desktop only):**

- **Paint**: click a wall, floor or ceiling of your own house → pick a colour.
- **Materials**: pick from a small library seeded with CC0 PBR sets (e.g. ambientCG, Poly Haven).
- **One edit model:** a click with the paint tool and `apply-edit` on the command line produce the same edit operation on `plan.json`. The viewer hands the operation to the local tools; undo in the viewer is an in-memory stack.

**Later *(vision)*:**

- Contributors add materials from their own wall photos → converted into seamless tileable PBR textures.
- **Parts catalog**: windows, doors, garage doors, gates, fences, shutters, balconies, roof elements — parametric glTF components that resize to fit an opening.
- **Interiors**: walls, furniture placement, floor materials.
- Editing in VR.
- Public buildings: proposed edit → moderation → public layer. Contributed materials and parts carry a licence (CC BY-SA or CC0).
- Inspiration for UX: Sweet Home 3D, Minecraft creative mode, The Sims build mode.

## 8. Reuse as game worlds *(vision)*

The world uses standard formats so it can be exported as levels for Unreal or Godot.

- **FPS / zombie mode**: needs collision meshes and navmesh generated from building models. Gaussian splats are visual only → interactive objects must be meshes.
- **Destruction**: pre-fractured simplified building meshes; buildings with generated interiors make it far more interesting.
- **Driving**: road network from swissTLM3D → drivable road meshes. A first small desktop driving mode exists since v0.9 (§12).
- **Flight sim**: terrain + imagery at large scale — the most natural fit; could also export as scenery for existing sims.
- **Rule**: game modes use **fictional or historic facades only** — never real, recognisable private houses being attacked or destroyed.

## 9. Open source & licensing

- **The repository is designed to be cloned:** anyone can build their own house and site locally with their own coding agent, using the documented schema, the tools and `AGENTS.md` (§4.3).
- Swisstopo data may be redistributed and modified, with "© swisstopo" credited.
- **Code**: MIT (simplest) or AGPL (forces hosted forks to stay open) — to decide. Avoid depending on GPL code (e.g. Sweet Home 3D's own libraries) while this is open.
- **Contributed content** *(vision)*: CC BY-SA (or CC0 for textures), contributor agreement at upload.
- **Storage**: code on GitHub; data (tiles, scans, imagery) on separate object storage — Git is unsuitable for bulk geodata.
- **Open data releases** *(vision)*: a released dataset cannot be recalled, so an opt-out cannot reach copies already downloaded. Therefore only derived, non-photographic data about private houses is ever released, opt-outs are applied before each release, and photos of private houses are never released. Private houses are never in any repository or release.

## 10. Roadmap

**Committed**

| Phase | Deliverable | Done when |
|---|---|---|
| **P1a** | House schema, `import-sh3d`, `validate`, `build`; web viewer with first-person walk on desktop and in WebXR; fictional sample house; `AGENTS.md` workflow | The owner's house, imported from Sweet Home 3D, can be walked on all floors including stairs, on desktop and in the Quest 2 browser at a stable 72 fps |
| **P1b** | `apply-edit`; desktop paint and material tools sharing the same edit operations | A wall is repainted by tool and by asking the agent, with the same result in `plan.json` |
| **P2** | Quest 2 spike first (load swisstopo's hosted building tiles for the site and measure against the §4 budget); then the swisstopo base for 3 × 3 km, house placed by its anchor; "initialise neighbourhood" with 10 cm aerial | Walk and fly the village with the private house loaded locally, within budget on Quest 2 |

**Vision (not committed; re-specified when reached)**

| Phase | Deliverable |
|---|---|
| **P3** | Facade rebuilding from phone photos for neighbouring houses (local only); material library + parts catalog v1 |
| **P4** | Landmarks: church exterior + public interior; public 360° panoramas (local only) |
| **P5** | Accounts, opt-out and removal process, verified claiming, organisation as controller, legal review. **First public URL only after this phase** |
| **P6** | Community contributions + moderation; open data release rules |
| **P7** | Grow to 9 × 9 km → canton; tiling pipeline; mountains, flying, teleport by name; themes; generated interiors |
| **P8** | Game modes (a small desktop driving mode was pulled forward in v0.9, §12); native client / PC VR; end-to-end encrypted private sync; possibly paid owner features |

## 11. P1a — immediate next steps

1. Define the house schema (`plan.json` + JSON Schema) and a fictional sample house.
2. `import-sh3d`: read `Home.xml` from one file per floor or one multi-level file → `plan.json`.
3. Add what the import cannot provide (floor-to-floor heights, stairs, roof) to the owner's `plan.json`, starting from estimates and corrected as measurements arrive.
4. `validate` and `build`: `plan.json` → one GLB per floor and one for the roof.
5. Web viewer (`viewer/`, three.js + three-mesh-bvh, Vite): first-person walk (keyboard and mouse), stairs, WebXR mode with smooth locomotion and snap turn; served over HTTPS on the local network so the headset can load it. Teleport locomotion is deferred until smooth locomotion has been tried on the headset.
6. Measure frame rate on the Quest 2 and record it against the budget (the viewer's 30 s measurement: average fps, 1 % low, draw calls, triangles).

**Viewer decisions (P1a)**

- The dev server serves one house package folder chosen at start-up (`VT_HOUSE_DIR`, default the fictional sample house) at `/house/`, read in place. It serves only the files the viewer needs (`.json`, `.glb`, images under `materials/`), so other files kept next to the package never leave the machine. The built viewer contains no house.
- Furnishings (v0.15). A private house package can include a self-contained `interior.glb` in house coordinates. The package server advertises it in `packages.json`. The viewer preserves its materials, hides it beyond 100 m and opens marked hinges on approach. Only marked static meshes block walking and floor arrival. The [house schema](house-schema.md#optional-furnishings) describes the node metadata.
- Desktop posture: C or gamepad B/Circle toggles crouch while walking. The camera sits 0.12 m below the top of the capsule. Jump works in either posture. Overhead contact stops a jump or prevents standing. The colour toggle moves to M.
- Collision: one BVH over all house triangles; the body is a vertical capsule (radius 0.25 m, 1.60 m standing, 0.90 m crouched) that is pushed out of walls horizontally, steps up to 0.35 m and follows the floor down. Stairs therefore need no special handling, but a draft with too little headroom over a stair blocks the walk. Fly / no-clip mode is the escape hatch for drafts.
- Spawn points are computed from `plan.json` (the floor point farthest from walls, inside a room when rooms exist, off the stairs); the schema gets no spawn field.
- Rendering: one Lambert material per surface node (kept separate for P1b painting), hemisphere + one directional light, no shadows or post-processing. Surfaces are coloured by kind by default; the plan finishes are one key away. In VR: `local-floor`, framebuffer scale 1, fixed foveation 1.
- The house is shown in its house-local frame; placing it in the world frame comes with the swisstopo base in P2.
- Input bindings: one table of actions (`viewer/src/bindings.ts`: id, label, group on foot and flying / driving / general, kind button / held / axis, default keys and gamepad input) is the only source for reading the keyboard and the gamepad, for the on-screen help, the pad layout and the driving hints, and for a settings page (comma key, a gear button, or holding Menu on the pad) that re-maps keys (up to two per action) and pad buttons, stick axes and triggers (with invert), and sets the mouse and stick look speed, steering sensitivity, dead zone and stick curves. A key or button may mean one thing on foot and another in the car; a conflict is only between actions that act in the same mode (general ones in all). The settings are kept in the browser's `localStorage` (`vt.settings.v1`, only the differences from the defaults, validated on load), can be exported and imported as a JSON file, and URL options set for a visit win over them. The defaults reproduce the earlier fixed layout exactly (characterisation tests); WebXR controllers keep their fixed layout.

The owner provides, in `data/personal/`: the Sweet Home 3D files, missing height, stair and roof measurements, the house location, and photos.

## 12. P2 — first village slice

The smallest useful step of P2: fly over the site square on the desktop with terrain, aerial imagery (streets are visible in it) and buildings, with the private house placed in it. Tool: `tools/village` (`npm run village:build`, see its README); viewer: `VT_VILLAGE_DIR` (see `viewer/README.md`).

**Village decisions (P2, first slice)**

- **Format: chunked GLB files plus a JSON manifest, not 3D Tiles yet.** *(For large areas superseded by the world package, v0.14, below; the village package stays as it is.)* A 3 × 3 km square is 36 chunks of 500 m and about 40 MB, which a desktop browser loads whole in about a second, so loading by distance is not needed yet. A 3D Tiles tileset would also need a tile loader in the viewer (e.g. `3d-tiles-renderer`) and a level-of-detail hierarchy to be useful. The manifest already lists each chunk's square and bounding box, so a `tileset.json` can be generated from it when the area grows or the Quest needs loading by distance.
- **Origin** (E0, N0) is the site centre from `site.json`, rounded to whole metres, and is stored in the (private, git-ignored) package manifest.
- **Terrain:** swissALTI3D, a regular grid per chunk with detail by distance from the centre: 2 m posts within 500 m, 4 m within 1 km, 8 m beyond; a 20 m skirt on every chunk edge hides cracks between levels. Budget for 3 × 3 km: about 1.1 million triangles.
- **Imagery:** SWISSIMAGE resampled to one JPEG per chunk, embedded in the terrain GLB: 2048 px (≈ 24 cm per pixel) within 500 m, 1024 px (≈ 49 cm) within 1 km, 512 px (≈ 98 cm) beyond, read from the 10 cm tiles' overviews. Shown unlit (`KHR_materials_unlit`), since the image has its own light and shadow. Budget: about 11 MB of JPEG, about 185 MB of GPU memory as RGBA8 with mipmaps. KTX2 compression comes with the Quest work.
- **Buildings:** swissBUILDINGS3D 3.0 LOD2 wall and roof surfaces, one GLB node per building with its EGID in `extras`, two plain materials (walls, roofs). **Coloured look (v0.8):** each building also carries vertex colours: the roof colour sampled from SWISSIMAGE over its roof polygons (median, vegetation pixels dropped, slightly desaturated) and a light plaster wall colour picked deterministically from its id, nudged towards the roof, with a darker wall foot as a cheap shading cue. These are aerial-imagery-derived plain colours per roof and generic walls, which the privacy model allows (§3.1: no photos of private facades); no photographic textures. The viewer switches between the plain and the coloured look at run time (B, `?buildings=plain`) on the same merged meshes, so both cost the same draw calls; measured on the dev machine, the GPU time is the same within noise. The viewer merges each chunk's buildings into one wall and one roof mesh.
- **Roads and paths (v0.7):** swissTLM3D road lines (`tlm_strassen_strasse`) as ribbons draped on the terrain mesh, one mesh per chunk with vertex colours in one unlit material, so a chunk's roads are one draw call. Width from the road class (a typical value inside each class's width range, e.g. 5 m for "4m Strasse"), plain colours by surface: paved (asphalt grey), track (gravel), path (earth). Bridges, footbridges and dams use the line's own 3D heights and get 0.8 m deck sides; tunnels are left out. The ribbon follows the terrain mesh within 8 cm and floats 10–16 cm above it (wider and paved roads higher, so they win where ribbons overlap); the viewer adds a polygon offset against flicker. Mitred joins, discs at sharp bends and round caps at line ends close the junctions. Budget for 3 × 3 km: about 90,000 triangles and 2 MB. The national GeoPackage (4.8 GB zipped, 10.8 GB unzipped) is extracted next to its zip once and read with Node's built-in `node:sqlite` through its R-tree index; road names are never read. No collision of their own (the terrain collides).
- **House in the world:** placed by its manifest anchor and rotation (§5.3). *v0.10:* when `anchor.height_ln02` is null, the ground floor is set from the terrain under the whole footprint (the convex hull of the lowest level, turned with the house): 0.15 m above the highest ground in front of the lowest level's exterior doors, so one walks in level, or without such doors 0.15 m above the median ground under the footprint, so on a slope the house is cut into the hill about as much as it stands out of it. A plain plinth under the lowest level reaches 0.5 m below the lowest ground, so no air shows beneath the house, and the terrain inside the footprint is cut away from view and collision, so no slope pokes through the ground floor. The new optional `anchor.height_offset` nudges either height. Before v0.10 the ground floor was put at the terrain under the anchor, which on sloped ground left the downhill side floating and the uphill terrain inside the house. The swisstopo building with the house's EGID is not shown.
- **Viewer:** starts in fly mode over the site centre; 40 m/s, Shift ×5; fog and a far plane scaled to the square; one collision BVH per chunk, built on first approach.
- **Road centrelines (v0.9):** the package also has `roads/lines.json`: every drawn road and path line clipped to the square, in the world frame, with its class, surface, width and whether it is carried (bridge points carry the deck heights). About 1,000 lines and 360 kB for 3 × 3 km. The manifest's `roads.lines` points to it; older packages without it stay valid (the viewer then cannot drive).
- **Road surfaces and driving profiles (v0.12, P8 graphics step 2):** the road lines become a network before anything is drawn. Lines are split where another line ends on them and at bends over 60°; their ends meet at nodes (2 cm grid): a dead end, a tunnel mouth, a join (two lines continuing within 60°, ending with one mitred edge) or a junction. At a junction every arm is trimmed back to where its edges meet the neighbouring arms' edges (at most 0.45 of its length and 3 × the widest half-width + 2 m), and the hole is filled with one patch polygon (arm ends, corner points, arcs where arms leave more than 210° free), so no ribbons overlap or z-fight; the patch and the arms share their vertices. Motorway lines (`richtungsgetrennt`), which run along the inner edge of their carriageway, are moved by half their width less 0.5 m to the carriageway's centre. **Profile:** per line, the terrain under the centreline every ≤ 2 m from a 2 m height grid (so the chunks' post spacing does not matter), continued past each end by a straight-line fit of the line's own last 2σ, smoothed with a Gaussian (σ 4–8 m by width); the cross-fall is the terrain's own slope across the road, smoothed and limited to 5 %. Bridges keep their own heights (σ 2 m) and no cross-fall. At a node the lines get one height: a bridge's own where one ends there, else the mean weighted by width² (short stubs weigh less), with a smoothstep correction fading over 15–24 m; a junction is one plane sloped like its main roads (the widest, paved first), which the arms follow up to their trim, so the patch is flat and a steep side path does not warp it. The profile is thinned to knots within 1 cm and written to `roads/lines.json` (`profile` as `[s, h, b, …]`, `shoulder`, and `junctions` with each patch as drawn; format version unchanged, all additions optional). **Terrain under the roads:** the chunk's terrain posts within the road's width plus half a post spacing are set 4 cm + 1 cm per metre of spacing below the road plane, posts up to 1.5 spacings further out only lowered to it, and past a dead end lowered with the end's grade; under bridges nothing is changed. That is cheap (part of the existing post grid) and needed: without it the 2–8 m terrain cut through the smoothed road. **Drawing:** one mesh per chunk in one material (still one draw call per chunk): road coordinates per vertex (across the road ± its half-width with shoulder, along it in metres from the line start, continuous over chunk edges and joins), the half-width and a style code; the ribbons are subdivided where the cross-fall changes enough to twist a quad by more than 1 cm. The viewer draws them with a lit `MeshStandardMaterial` (shadows received, none cast; no lights of its own) extended in its shader: a procedural 512 px texture made at load time (asphalt, gravel and earth in three channels, macro noise in the fourth; 1.4 MB with mipmaps, anisotropic filtering), repairs and wheel paths on asphalt, a grass strip on tracks, and a soft ragged edge over the shoulder (0.45 m paved, 0.35 m track, 0.25 m path). **Markings** by class, box-filtered so they do not shimmer, slightly worn, following the uvs through bends without stretching and stopping at junction patches: motorway carriageways (`richtungsgetrennt`) lane and hard-shoulder lines, other motorways and expressways a solid centre and edge lines, ramps edge lines; paved roads of 7 m drawn width and more ("6m Strasse" and up) a dashed centre and edge lines (lane lines when one-way); 5 m roads a dashed centre only on through routes (`verkehrsbedeutung`); narrower roads, roundabouts (`kreisel`), tracks and paths none. swissTLM3D has no lane counts, kerbs, sidewalks or crossings, so none are drawn. **Driving:** the car's ground is the road profile plus cross-fall within the drawn width and shoulder, the junction patch inside one, and a 2 m blend into the terrain beside the road; where ribbons overlap, the one drawn on top. Packages without profiles keep the earlier behaviour (terrain and bridge decks) and the plain road colours. Over a 1.1 km test route with junctions, a bend, a crest and a bridge at about 67 km/h, the car's vertical acceleration (50 ms second difference) went from 10.4 / 18.4 / 35.9 m/s² (95th / 99th percentile / peak) to 1.4 / 3.2 / 7.4, and its airborne frames from 192 to 5.
- **Driving mode (v0.9, pulled forward from P8 at the owner's request):** optional and desktop only; the viewer starts and walks and flies exactly as before. V gets into a car on the nearest drivable road (paved, or a track of 3 m or more, within 500 m), facing along it, and out again on foot beside the car, walking. Scope, deliberately small: an original arcade car built from primitives in code (no external assets, no brand resemblance), a pure fixed-step vehicle model (120 Hz: bicycle steering with less lock at speed, grip-limited cornering, handbrake slide, rolling resistance and drag, slope gravity, leaving the ground over crests, about 120 km/h on paved roads, 55–75 km/h on paths and tracks, about 45 km/h off-road), the terrain and bridge decks as ground, buildings and the house as obstacles through the existing per-chunk collision (the car stops or slides along walls, without damage), a chase camera and a hood view, a speedometer, a heading-up minimap drawn from the centrelines, and one goal: a checkpoint run (a start gate on the road nearest the site centre and six checkpoints at increasing distance, chosen by a seed, with a timer and the best time kept in the browser's local storage). *v0.10:* the checkpoints are shown only while driving, and only the next one (plus a faint hint of the one after) as a translucent, softly pulsing light column with a ring on the ground at the catch radius, fading near the camera and with distance; the earlier 90 m additive columns for every checkpoint read as solid white cylinders against the sky. Not in scope: traffic, pedestrians, missions, weapons, damage, sound, VR (V does nothing in a WebXR session), and house-only mode (V shows a note). *v0.10:* a gamepad (browser Gamepad API, standard mapping) works on the desktop beside the keyboard and mouse with nothing to configure: walking, flying and driving, with analogue sticks and triggers (dead zone and response curve; throttle, brake and steering reach the car model as analogue values), invert-Y as a URL option, and rumble on collisions and checkpoints where the browser supports it; the layout is in `viewer/README.md`. It follows §8: buildings are obstacles only, nothing is attacked or destroyed. See `viewer/README.md`.
- **Lighting, shadows and atmosphere (v0.11, desktop only):** three levels, switched with O (or the pad's right-stick click) and set with `?quality=low|medium|high` (default high), shown on the overlay. *Low* is the look before v0.11 unchanged (hemisphere and a weak directional light, no shadows, flat sky colour, unlit imagery) and is always used in a WebXR session, so the Quest 2 budget of §4 is unchanged. *Medium* and *high* add: a sun at a fixed bearing of 130° and 48° elevation, read from the shadows in SWISSIMAGE (they point north-west, about as long as their objects are high), so new shadows fall where the photo already has them; real-time shadows with three.js `SunLight` (two cascaded shadow maps fitted to the view and snapped to the texel grid, 1024² to 200 m or 2048² to 320 m from a camera near the ground, reaching further when flying high); buildings, the house and the car cast, the terrain does not; the terrain and roads stay unlit and are only multiplied by the sun's shadow term, towards a skylight tint and less where the photo is already dark, so photo shadows are not darkened twice; any unlit road material is swapped centrally for such a shadow-receiving copy, so road work needs no lighting code; a gradient sky with a sun glow, exponential haze, and an edge fade that turns the last 350 m of the square into the horizon colour; neutral tone mapping; inside the house the hemisphere fill rises to the old bright one so rooms stay readable. No ambient occlusion and no post-processing chain. Measured on the reference dev machine: about 0.5–0.9 ms more GPU time per frame than low and about three times the draw calls near the house (shadow passes; the house is one draw call per surface), at 60 fps. See `viewer/README.md`.
- **Libraries:** `geotiff` (MIT) reads the cloud-optimised GeoTIFFs (LZW float heights, JPEG imagery); `jpeg-js` (BSD-3-Clause) encodes the textures. `sharp` was not used: its prebuilt libvips binaries are LGPL.

Measured on the reference dev machine (desktop Chromium): the village alone is 45–100 draw calls (one per terrain chunk, two per building chunk) and 0.8–1.15 million triangles in view; the roads add one draw call per chunk in view (about 20 and 50,000 triangles in the fly-in view, about 0.05 ms of GPU time with the textured material since v0.12), at 60 fps (the display's limit); the private house adds about 150 draw calls (one per surface node) when it is in view. The whole package loads in about a second from the local dev server. This is over the Quest 2 budget of §4 (150 draw calls, 300,000 triangles); the Quest spike still has to be done. What the Quest needs: KTX2 textures, a coarser terrain away from the viewer (e.g. 8–16 m posts beyond 300 m, or a proper level-of-detail tree), loading chunks by distance (3D Tiles), and fewer house draw calls (merge by material).

**World package: loading by distance and level of detail (v0.14)**

The village package loads whole; a 40 × 40 km area cannot. The world package (`npm run world:build`, `tools/village/README.md` "World package") is the same data in a level-of-detail tree that the viewer streams (`viewer/README.md` "World packages").

- **Format: still GLB tiles plus a JSON manifest, not 3D Tiles.** The manifest (`format: "village-twin-world"`) lists the quadtree grid, the levels with their post spacing, pixel size and geometric error, and every built tile with its height range and flags, consistent with the village manifest (origin, frame, sources, attribution). A 3D Tiles 1.1 tileset can still be written from it (tile boxes and geometric errors are there); a hand-written loader was chosen over `3d-tiles-renderer` because the viewer needs things a generic loader does not do: the house cut and its hidden building, road surfaces only over terrain fitted to them, far boxes hidden per cell, height-field collision, the lighting's per-tile adoption.
- **Terrain quadtree:** roots of 16 km on a grid snapped to whole kilometres, 6 levels down to 500 m leaves; every tile has 250 × 250 posts and a 2048 px JPEG (roots 1024 px), so the post spacing runs 64, 32, 16, 8, 4, 2 m and the pixel 15.6 m down to 24 cm, the leaves matching the centre of the village package wherever 0.5 m terrain and 10 cm imagery exist. Per 1 km cell the best source resolution that is fine enough is read (a mosaic of mixed resolutions), 2 m data elsewhere. Every tile keeps a skirt (at least 20 m, 3 × its post spacing) against cracks between levels. The terrain of the 8 m levels and finer is fitted under the roads.
- **No data:** a tile exists where it or its parent has terrain data inside the area, so the tree ends one level below the data. Heights without data come from a 32 m fill field (holes filled outwards from the data and smoothed), the image from an artificial ground pattern (grey-beige with 10 m and 100 m grid lines, so it is never taken for imagery); the data edge is blended into it. Beyond the area nothing is built; the viewer holds the walker inside the area with a note, gives an invisible floor at the edge height, and fades the edge into the haze.
- **Buildings in two levels:** per 1 km tile all buildings merged into one wall and one roof mesh with the coloured look's vertex colours and an index (id, EGIDs, triangle ranges, 250 m collision groups) in `extras`, so the viewer can hide the building the house replaces without merging anything at run time. Per 4 km tile every building as a coloured box (smallest rectangle around its plan, up to the middle of its roof, 10 triangles), which the viewer shows from 2.5 to 14 km (at high) and hides per 1 km cell where the detailed tile is shown. For the 40 km test area: about 120,000 buildings, about 6.3 million triangles in detail (0.37 MB per 1 km tile) and 1.2 million as boxes.
- **Roads:** one road network for the whole area (profiles on 2 m heights read in parallel), cut into shards of the lines near each 1 km tile; each road tile's mesh and centreline file come from its shard, the files mark which line ends are real and carry the mitre offsets at tile edges, so neighbouring tiles join without a seam and the car drives across them as on one network. No national file is loaded per tile and there is no single huge `lines.json`: the viewer loads the centreline tiles within 1.5 km of the player (driving, nearest road, minimap, checkpoint runs). Road surfaces are drawn within 0.8–1.5 km, only over fitted terrain; farther away the roads are what the aerial image shows.
- **Build:** a plan of jobs (fill field, heights, road network, building sheets, terrain tiles, building, far and road tiles) with dependencies; each job's hash covers its parameters, the sha256 of the source files it reads and its dependencies' hashes, and `build-state.json` keeps the hashes and results, so a run skips what is unchanged, rebuilds what a changed source touches, and continues after an interruption or its `--max-minutes`. Jobs run in worker threads (cores − 2, at most 1.5 GB each), coarse levels first, then outward from the site centre; the manifest is rewritten every 20 s, so a partly built package is viewable. `--radius`, `--only`, `--levels` and `--layers` build parts. Measured for 40 × 40 km on the reference machine (16 cores, 14 workers): 37.8 min from scratch for 9,542 jobs (about 8.8 CPU hours: building sheets 44 %, 500 m terrain tiles 27 %, building tiles 13 %), 19.9 GB (terrain 18 GB in 6,150 tiles, about 3.1 MB each), plus a 1–3 GB cache; a run with nothing to do takes 2 s; after a change to the edge rule 913 jobs were rebuilt in 2.1 min.
- **Viewer budgets:** terrain chosen by screen-space error (one image pixel may cover 3 / 2 / 1.5 screen pixels at low / medium / high, 4 × that out of view, 1.2 × hysteresis), within 600 MB / 900 MB / 1.2 GB of GPU memory for terrain (the error threshold rises when needed); at most 4–6 loads at once; one or two texture uploads per frame; tiles unloaded least recently used once everything loaded passes 1.5 × the terrain budget + 600 MB (1.5 / 2.0 / 2.4 GB, of the reference machine's 8 GB) or after 20 s unused. A tile stands in for its children until all four are ready, and only fully built children are used, so there are no holes. Collision: a height field of the finest loaded terrain tile and building parts of 250 m near the player. Haze and edge fade scale with the area; the far plane is 60 km with a reversed floating-point depth buffer.
- **Ground: game look (v0.16).** The aerial imagery can be switched off for a game look of the ground (Y in the viewer, `?ground=game|imagery`, remembered with the settings; default the imagery, since v0.21 the game look; roadmap "imagery layer can be switched on and off"). *Build:* a new, additive layer `ground` of `world:build`: per terrain tile at every level a 256 × 256 land-cover mask (gzip, `ground/<level>/<x>_<y>.bin`) with the share of eight classes per pixel (forest, rock, scree, snow and ice, water, wetland, gravel, asphalt; grass is the rest, so unclassified ground is grass), painted with 4 × 4 supersampling from swissTLM3D (land cover, traffic and use areas, streams, road lines by surface, narrow forest paths as trails) and the buildings' plan rectangles widened by 3 m as gravel; the 500 m leaves also carry the single trees. It reads only vector data, so adding it rebuilds no terrain tile. *Viewer:* the terrain gets a lit material (sun, shadows and haze as on the buildings, at every quality) shaded from the mask with procedural detail textures made in code (no downloaded assets), soft borders that sharpen into ragged edges near the camera, rock on slopes over about 45°, snow above about 2,650 m, macro colour variation and fields against tiling, and flat water reflecting the sky. Instanced low-poly broadleaf and conifer trees (conifers higher up) are planted deterministically in the forests near the camera, never on roads, yards, water or rock, thinning with distance by a per-tree rank in the vertex shader; budgets by quality (trees within 0.7 / 1.1 / 1.5 km, all within 160 / 260 / 360 m, shadows within 0 / 220 / 340 m); far forest is the canopy tone of the ground. Trees have no collision yet. In the game look the terrain tiles are loaded without their images, which saves their decoding and most of the GPU memory. Village packages and world packages without the layer keep the imagery (Y shows a note). Outside Switzerland swissTLM3D has no data, so the ground there is plain grass. Measured: see `viewer/README.md` "Ground: game look".
- **Vegetation by distance (v0.18).** Three steps in the game look, each with budgets per quality: far away the canopy tone of the ground; at middle distance cards (impostors); close up the 3D trees. *Ranks:* the planting grid's points get nested ranks: blocks of 2 × 2, 4 × 4, … 256 × 256 points each have one representative chosen from their four sub-blocks' ones, and a point's rank band is the largest block it represents, so the trees under any rank are an evenly spread jittered grid, and a cell far away plants only those (visiting one point per block). Density by distance: all trees within `full`, then (full / d)² to the 3D radius, then (radius / d) for the cards, to nothing at the card radius; the remaining trees grow with distance so the canopy keeps its cover. *Cards:* camera-facing quads per 1 km cell, planted from the finest land cover loaded over the cell (the 500 m masks where all four are loaded, else the 1 km or a coarser one), one draw per cell for both species; the picture is one 2 × 2 atlas of 128 px cells painted in code at first use (about 0.2 s): broadleaf and conifer from the side and from above, ray-cast from the 3D trees' shapes, colour plus a normal and occlusion map, mipmaps that keep each picture's coverage; the side picture turns into the top one as the view looks down. They are lit by the sun and sky like the 3D trees (Lambert, the card's normal from the map), fog and edge fade included, drawn with alpha to coverage. *Transitions:* the same trees (position, size, turn, tint, rank) in both steps; over the last 15 % of the 3D radius the 3D trees dither out while the cards fade in; the cards thin out by rank to their radius. *Budgets* (low / medium / high): 3D trees within 0.6 / 0.9 / 1.2 km (all within 160 / 260 / 360 m, shadows within 0 / 200 / 300 m, simpler shapes beyond 400 m), cards to 2.5 / 4.5 / 7 km. *Updates:* a tree instance is 24 bytes (position, size, turn, rank; the shader turns, scales and tints), so building a cell does no work per tree; cells are looked up again only after the camera moved 20 m or a tile was loaded, planting shares 2 ms per frame. The haze fade at the package's edge now uses each tree's own position (it took the instanced mesh's origin, so far from the origin trees were drawn in the sky colour). Close-up ground detail (grass tufts, bushes) is not built. Measured: see `viewer/README.md` "Ground: game look".
- **Buildings: procedural facades (v0.17).** World building tiles get a facade look, the new default of B (facades → coloured → plain, `?buildings=facades|coloured|plain`, remembered with the settings); roadmap "Procedural facades". It is privacy-safe: generic windows and materials chosen from simple cues, not the real openings of any house (§3.1). *Build:* the buildings layer (job version 2) groups each building's wall triangles into facades (coplanar vertical planes, split at gaps), samples each facade's top and bottom and fits eaves, a ridge or a flat top and a ground line, and stores per wall vertex `_FACADE` (position along the facade, height above the building base, the ground there, the facade length) and `_FACADE_SHAPE` (eave and ridge, a style packing material, storey height and seed), int16 in 2 cm units, 16 bytes per wall vertex. The material (plaster, stone, wood, industrial, modern, shed) and the storey height (2.5–3.55 m, whole storeys filling the eave height) are chosen deterministically from the building id, its plan area, eave height, flat roof share, altitude and roof colour. The far boxes (far job version 2) carry `_TONE`, the average facade tone and the patterned roof tone, so that far and near match. *Viewer:* one patch of the existing wall and roof materials, so no extra draw calls and no textures but one 256² tiling detail texture made in code (stone, plaster, wood grain, noise). The wall shader draws in facade coordinates: storey rows with a taller ground floor, windows in bays with margins so walls' edges never cut them, none on tiny walls, skipped under the roof line and the gable, frames, mullions, sills, shutters on older houses, the odd door and hall gates, a plinth and an eave band, antialiased by screen-space width and faded to the facade's average tone in the distance; glass is dark with a sky reflection by Fresnel. The roof shader puts a slope-aligned pattern (clay tiles, slate or stone slabs, metal seams, gravel on flat roofs) over the roof colour from the imagery. On low quality the reflection and the roof pattern are left out. Tiles built before v0.17 load with the coloured look; village packages keep theirs; the owner's house is unchanged. Measured: see `viewer/README.md` "Facades".
- **Tile sources:** the viewer reads tiles through a pluggable source; a fallback source may supply files and terrain tiles the package does not have. It is the hook for streaming swisstopo imagery beyond the downloaded area later (not built, see v0.21 below).

**Game look by default, imagery in two qualities, whole cantons (v0.21)**

The game look (ground textures from the land cover, trees) is the default ground; the aerial imagery stays as a reference layer for comparison. A new user's setup is a whole canton with the low-quality imagery (SWISSIMAGE 2 m); the 10 cm imagery is optional, downloaded per area. Tools: `npm run setup`, `world:build --canton`, the downloader's `--imagery` and `--heights` (`tools/village/README.md`, `tools/swisstopo-download/README.md`); viewer: `viewer/README.md` "Ground looks".

- **World format 2: imagery apart from the terrain.** A terrain tile is its heights only: `terrain/<level>/<x>_<y>.bin`, gzip, a 24-byte header (magic `VTTH`, version, posts per side, lowest height as float64, step and skirt depth as float32) and 250 × 250 heights quantised to 16 bits over the tile's range and delta-coded per row; about 80 kB per tile against about 3 MB for a version 1 GLB, whose geometry (positions, texture coordinates and indices, about 2 MB) and not the image was most of the 40 km package. The viewer makes the mesh: positions per tile, the texture coordinates and the triangles (the same layout as before, skirts included) shared by every tile on the GPU. Job version: terrain 2.
- **Imagery layer** `imagery/<set>/<level>/<x>_<y>.jpg` (job `imagery:<set>`, its own hash), in two sets so no pixel is stored twice: `low` holds the levels whose pixel is 2 m or coarser (16, 8 and 4 km tiles: 15.6, 3.9 and 1.95 m), read from the 2 m imagery everywhere; `high` holds the finer levels (2 km to 500 m: 0.98 to 0.24 m), only for tiles that meet imagery finer than 2 m. Tile flags 256 and 512 mark which tiles have an image in each set; the manifest's `imagery` key lists the files pattern and per set the levels, tile count and bytes. A tile without an image of its own shows its nearest ancestor's (a part of it, through the texture's offset and scale, sharing the GPU texture), so the low look over a leaf shows its 4 km ancestor's image and the high look outside the 10 cm area the low set. Roof colours of the buildings come from the best imagery at build time, as before.
- **Viewer: three ground looks** on the existing `ground` action: game (default), imagery low, imagery high; Y cycles them, the settings page has a choice for it (remembered as `groundLook`; the old `gameGround` switch is dropped, so everyone starts in the game look once), and `?ground=game|low|high` (`imagery` means high) sets it for one visit. Switching never reloads terrain: in an imagery look the images of the shown tiles (or their owners) are loaded as files of their own, a coarser loaded one standing in while a finer one loads; in the game look none are loaded. Memory estimates for the budget follow the look (images counted on the tile that owns them). Version 1 packages still load: one imagery set, shown as high (low falls back to it), and the game look works as before.
- **Whole canton:** `world:build --canton <code>` takes the canton's outline from swissBOUNDARIES3D (`tlm_kantonsgebiet`), builds the quadtree over its bounding box and refines only tiles that meet the outline (as 1 km cells), always to all four children so the mixed levels have no cracks (the skirts hide the level steps as before). Per 1 km cell the best heights (0.5 m where downloaded, else 2 m) and imagery are used. Building, road, ground-cover and address tiles exist inside the outline only; the road network, route graph and map are clipped to it; outside the canton and outside Switzerland the existing coarse fill stays. The package goes to `data/world-<code>`; the origin is the site centre if `site.json` is filled in, else the centre of the area.
- **Downloader:** `--imagery low|high|none` and `--heights 2m|0.5m` swap the imagery and heights datasets of a profile; `--area <file>` takes a site-format square instead of the canton or the site. Still a dry run without `--yes`.
- **Setup:** `npm run setup -- --canton <code>` (or `--area <file>`) checks Node, runs the downloader with low imagery and 2 m heights (flags for the high ones) and builds `data/world-<name>`, then prints its sizes; without `--yes` it shows the dry run (with what is already on disk) and stops.
- **Streaming beyond the download: not built.** The geo.admin.ch WMTS is free and sends CORS headers, but the federal terms (General terms of use FSDI) ask to avoid automated querying at high intensity and to get data outside the context of the web services through the download service, and the request limits per time unit could not be confirmed; a relay that fetches 10 cm tiles for the viewer would be such use. Only imagery could be streamed this way in any case: terrain, buildings and roads have no tile service in a form the package uses and must be downloaded and built.

**National base around a canton (v0.22)**

A canton package no longer ends at the canton border: the rest of Switzerland is added in simplified form, in the game look, and the motorways and main roads can be driven into the neighbouring cantons. Tool: `world:build --base national|none` (default national when the national heights and boundaries are downloaded; `npm run setup` passes it on), `--dry-run` to see which jobs would build (`tools/village/README.md` "National base"); viewer: `viewer/README.md`.

- **Heights: DHM25** (`ch.swisstopo.digitales-hoehenmodell_25`, the national 25 m elevation model, ASCII grid in LV95/LN02, one zip of about 269 MB; open government data under the swisstopo terms, credited as "DHM25"), downloaded as a dataset of its own (`--datasets heights-national`, in every profile). Converted once to a 25 m float grid in the build cache. Where the canton's swissALTI3D exists it wins; elsewhere DHM25 plus a correction: the difference ALTI3D − DHM25 on a 32 m grid inside the canton, holes filled, faded to zero by a smoothstep over 400 m from the canton's data (chamfer distance). So the two models meet without a step or crack at the border (measured on the canton: up to 76 m of correction at the edge, mostly in steep terrain).
- **Extent and grid:** the quadtree grid of the canton is extended to cover Switzerland's outline (swissBOUNDARIES3D) with optional negative origins `x0`/`y0`, so every existing tile keeps its id and file. Outside the canton tiles exist only at levels 0–2 (16, 8 and 4 km; 64, 32 and 16 m posts) and only where they meet the country (as 1 km cells); outside Switzerland only the coarse fill. National terrain tiles are stored with a 10 cm height step (the canton's stay at 1 cm).
- **Ground cover:** the `ground` layer for the new tiles from the national swissTLM3D, the same classes as inside; forest is the canopy tone, no 3D trees or cards outside the 500 m–2 km levels, which exist only inside the canton. No buildings, addresses of houses or imagery outside the canton (tile flag 2048, no imagery: the imagery looks show the game ground there).
- **Roads: motorways and main roads nationwide.** All lines of importance `Hochleistungsstrasse` and `Durchgangsstrasse` and the classes motorway, expressway and ramps, plus short paved connectors (under 2 km) that join a dead end of them to the rest: 75,671 lines, about 9,200 km. Built as one network job (`roads-national`, the same network code as the canton: junctions, smoothed profiles with a 10 cm tolerance instead of 1 cm) cut into 1 km shards, outside the canton and 2 km into it so the two meet. *Terrain fitting:* the national road profiles are sampled from the best heights at hand (the canton's 2 m cache where it exists, else DHM25 plus the correction); the terrain tiles of levels whose posts are 16 m or finer (level 2 outside the canton) are cut under the roads like the canton's (flag 1024), and the viewer draws roads over those tiles, so a coarse 64 m post never rises through the carriageway. Fitting the 4 km tile is enough because the roads are drawn only within 1.5 km, where that level is the finest outside the canton. *Tunnels* are left out as inside the canton: 902 tunnel lines, about 616 km counting each bore, 38 longer than 3 km (the longest 16.5 km); so the motorways leaving the canton northwards end at the portals of a 16.5 km and a 6.6 km tunnel; the pass roads over the same mountains are main roads and driveable. Without tunnels the network falls into 536 parts, the largest with 71 % of the length.
- **Route graph, places, map and location line nationwide:** the route graph adds the national road lines (by uuid, no duplicates with the canton's), so routes run across the country (A* about 50 ms over 190 km); places gain every settlement and locality of the country (no streets or stops outside the canton); the map gets a country level `map/n/<x>_<y>.json` of 32 km tiles (motorways, expressways, ramps, major and main roads, railways, water, forest and rock over 40 ha, simplified to 20 m; 66 tiles, 13 MB), and the viewer falls back to a coarser level where a finer one has no tile and zooms out to 700 m per pixel; the `address` layer adds the national road lines with their route numbers and the motorway exits (one job, no house addresses), so the location line names "A2 · exit …" outside the canton too.
- **Incremental:** everything is additive jobs with their own hashes: DHM25, the fill, `roads-national`, the national road and ground tiles, the map's country level, `address-national`. Adding the base to a built canton rebuilds no imagery, building, canton road, canton map or address tile; terrain tiles are rebuilt only where the fill or the road fit changed (the non-full tiles near the border and the coarse levels). Measured on canton TI: 16,107 jobs built and 43,690 skipped in 8.2 min (12 jobs, `nice`); the package grows by 1.0 GB (terrain +237 MB, roads +152 MB, ground +118 MB, nav +17 MB, map +13 MB, cache +477 MB).
- **Viewer:** terrain roots are visited only within a 45 km horizon of the camera (the existing screen-space error and memory budgets do the rest), fog and the edge fade follow the larger extent, the walker and car stop at the extent's edge. Measured: see `viewer/README.md`.
- **Not done:** buildings, trees and imagery outside the canton; tunnels; a layer size other than 1 km with the national base (the build refuses it).

**Map, places and routes (v0.15)**

A full-screen map on M in the viewer, with a place search and routes by car or on foot, for world packages. Tool: the `map` layer of `npm run world:build` (`tools/village/README.md`); viewer: `viewer/README.md` "Map and routes".

- **Data: one more layer of the world package,** built from swissTLM3D like the roads and added without rebuilding anything else (`--layers map`; its jobs have their own hashes in `build-state.json`, and the manifest gets a `map` key, written by re-reading the manifest and replacing only that key, atomically). Three parts, in `map/` and `nav/`:
  - **Map tiles** (`map/<size>/<x>_<y>.json`): vector JSON in three levels, 8 km tiles for the overview (simplified to 6 m, areas over 3 ha), 2 km tiles (1.5 m, areas over 0.15 ha) and 1 km tiles with everything, buildings included (0.3 m), each clipped to its square and quantised (2 m, 0.5 m, 0.1 m) with delta-encoded integers. Lines: roads in classes from motorway to trail, tunnels, railways and railway tunnels, cable cars and lifts, streams; areas: land cover (forest, scrub, rock, water) and building footprints. For 40 × 40 km: 24 + 301 + 1,148 tiles, 36 MB, built in about 11 s with the rest of the layer.
  - **Road graph** (`nav/graph.json`): every swissTLM3D road and path line over the area plus 500 m, tunnels included, with nodes where lines meet (5 cm grid) and per edge the class, length, flags (cars allowed: not a path class, not closed to traffic, not stairs; one way: carriageways of dual roads (`richtungsgetrennt`) and roundabouts (`kreisel`), in digitising direction, which matches the data at all 287 checked nodes; walkers: everything but motorways, expressways and ramps; tunnel, bridge, roundabout), the street name's index and the line simplified to 1 m with its heights. For 40 × 40 km: 54,035 nodes, 65,876 edges, 8.1 MB; the largest connected part holds 99 % of the edges.
  - **Place index** (`nav/places.json`): settlements and localities (`tlm_namen_siedlungsname_zentrum`, with a size rank from the population class), stations, stops, boat piers and lifts (`tlm_oev_haltestelle`) and streets (a point on each named street, with its municipality) in the world frame, duplicates within 50 m merged. About 8,300 names, 370 kB. Names exist only in this private package, never in the repository.
- **Viewer map:** an overlay that pauses the game (no input reaches the walker or car, the 3D view is not drawn). North up, dragged to pan, zoomed with the wheel, + / − or the pad's triggers from 80 m to 0.15 m per pixel. The tiles are drawn with the 2D canvas into cached 512 px bitmaps per zoom step (twice finer steps than shown), so panning copies bitmaps and new detail is painted within a time budget per frame; the level follows the zoom. Dark land, coloured land cover, roads by class with casings, railways, settlement, station and stop labels by zoom without overlaps, the player's arrow, the house and the destination. Without a `map` key (village packages, older world packages) M shows a note and nothing else changes.
- **Destination and search:** a click (or the pad's A at the cross) sets the destination, named after a place within 40 px; the search box finds places by whole name, prefix, word prefix, then anywhere in the name, ignoring case, accents and punctuation, ranked by kind, size and distance.
- **Routes:** A* over the graph in the main thread (fastest route; cars at a speed per road class on drivable edges, against no one-way; walkers at 4.5 km/h on everything but motorways), from and to the nearest point of the largest connected part, with partial first and last edges. Measured on the reference machine: about 15–35 ms for a 50 km route across the area, 1 ms for a few kilometres. Turns are found where another usable road meets and the route bends by 30° or more (bear, turn, sharp, turn round), a roundabout as one turn with its exit number; with the street name where there is one. The route follows the way one travels (car while driving, else on foot); leaving it by more than 40 m (car) or 30 m (foot) for 2 s while a road is nearer than the route gives a new route (at most every 4 s), and within 25 m of the destination or of the route's end an arrival note.
- **On the way:** a panel over the 3D view with the next turn ("in 300 m turn left onto …"), the distance and time left; the route on the driving minimap; and a translucent ribbon 0.35 m over the ground (or on the road's own height on bridges) for the next 600 m. Measured while driving with and without a route: no difference (60 fps).

**Location line and coordinates (v0.19)**

Three display options of the viewer, each on the settings page (General → Display) and remembered with the settings (`vt.settings.v1`): the frame-rate box (default on; the backquote key), the coordinates (default off) and the location line (default on; world packages with the `address` layer). Coordinates and location line share a small panel under the frame-rate box (in its place when it is hidden); they can be given keys on the settings page (none by default). The 30 s measurement works with the box hidden and shows its result as a message. Desktop only; the VR panel is unchanged. Tool: the `address` layer of `npm run world:build` (`tools/village/README.md`); viewer: `viewer/README.md` "Location and coordinates".

- **Coordinates:** WGS84 latitude and longitude (5 decimals) from swisstopo's approximate formulas (about 1 m; tested against the document's published numerical example), LV95 east and north and the height (LN02) of the feet or the car, from the world frame and the package origin. Village and world packages.
- **Address data: the official directory of building addresses** (Amtliches Verzeichnis der Gebäudeadressen, the Federal Statistical Office's register of every official building address, published by swisstopo on data.geo.admin.ch, STAC collection `ch.swisstopo.amtliches-gebaeudeadressverzeichnis`). Open government data under the swisstopo terms of use: free use, also commercial, redistribution and processing, with the source credited ("© swisstopo"); the viewer's credit line names it as "Building addresses" with its year. It is published for the whole country only (one zipped CSV in LV95, about 144 MB; also FileGDB and INTERLIS, and Liechtenstein separately) and updated daily under the same file name, so the downloader stores it in a folder of its dataset date (`--datasets addresses` of the canton profile) and never replaces an older release. Only built addresses (status `real`) with a number are used: street, number, "postcode locality" and position; EGIDs are not read. swissTLM3D has no house numbers.
- **Data: a new additive layer `address`** (`--layers address`, its own job and hash in the build state and its own manifest key, nothing else rebuilt): per 1 km tile `nav/address/<x>_<y>.json` with the addresses, the road lines of the route graph with their street name, municipality and signed route number (motorway A and European E numbers from `tlm_strassen_strassenroute`, else main road numbers; the national N numbers are left out), the motorway exits and junctions with their number and name (`tlm_strassen_aus_einfahrt`; entries have no name), and the settlement areas (`tlm_namen_siedlungsname`, villages and their parts). Built from the national CSV streamed out of its zip and swissTLM3D in one job (about 10 s for 40 × 40 km: 999 tiles, 9 MB). Without the CSV the layer names streets without house numbers. Names and addresses live only in the private package.
- **The line:** on a street, the street with the nearest number on that street within 80 m and its postcode and locality; on a street without a house near, the street and the settlement or municipality; on a motorway, expressway or ramp its numbers and the exit or junction within 600 m ("A2 · exit 49 Name"); on a numbered road without a name "Road 13"; elsewhere the nearest address within 50 m, else the settlement area one is in, else nothing; more than 60 m above the ground only the settlement. One is on a road within 20 m; the road one is on is kept while another is no more than 4 m nearer. Tiles load around the player on demand (at most 36 kept); a lookup reads only the tiles within 600 m, four times a second (about 0.2 ms on the densest tiles), and a new line shows only when two lookups agree. The map's side panel shows the same line. Measured: 60 fps with the line on and off.

**Trees: roads, collisions, pop-in (v0.20)**

- **Clear of roads:** no generated tree stands closer to a road, track or bridge 2 m wide or more, or to a building's plan rectangle, than its crown radius (species × size × spread) plus 0.5 m; on paths narrower than 2 m only the trunk plus 0.5 m must stay off (the canopy may close over a footpath, as in the forest-trail design of v0.16). Tunnels do not exclude; water, rock and the other land-cover rules stay. *Where it runs:* the build bakes a clearance plane into each ground file of the 500 m, 1 km and 2 km levels (per pixel, two bytes: the signed distance to the nearest edge of a wide road or building and of a narrow path, −8 to +23.9 m in 12.5 cm steps; header flag 1, older readers ignore it), from the same road widths and shoulders as the road layer, lines up to 40 m outside the tile included; the viewer tests each tree against it when planting. Doing it in the viewer from the road tiles was rejected: they load only within 1.5 km while cards reach 7 km, and all road lines of 40 × 40 km are 91 MB. Mapped single trees stay; the build moves one whose trunk is inside a carriageway to 0.6 m beyond the edge, or drops it when that is more than 2 m away. *Edits:* the planting takes `TreeEdits` (removals by point, 1.5 m; placed trees that no rule removes) as the hook for the designer tool; no editor or storage yet. Measured on 400 random 500 m cells of the 40 km area: generated trees with the crown over a road 28,865 → 0, trunks on narrow paths 8,814 → 0, 2.8 % fewer trees; the ground layer grows from 70 to 204 MB and rebuilds alone (`--layers ground`, 1.7 min).
- **Collisions:** in the game look a tree's trunk is a vertical cylinder (radius 0.2–0.5 m by its size; 5.5 m high for broadleaf trees, 4 m for conifers) for the walker and the car, pushed out like the building walls; only trees drawn in 3D at that distance collide; per 500 m cell a spatial hash of 8 m squares (no BVH). The chase camera ignores trunks, flying never collides. A "Tree collisions" option (settings page, Display; default on; remembered in `vt.settings.v1`) and an unbound action switch them; off, buildings still collide.
- **Pop-in:** cells are planted before they are needed, within the radius plus 60 m and round a point 1.5 s ahead along the motion (at most 600 m), nearest first within the per-frame budget; new cells fade in over 0.7 s per cell (a vertex attribute: an instance attribute with a large divisor doubled the frame time on ANGLE/Vulkan), a replanting with more trees fades in only the new ones, a replanting from finer land cover crossfades; tree shadows fade over the last fifth of their distance. Measured in motion (a tracked sample of the trees' shader visibility, counting a tree that goes from under 0.15 to over 0.85 within two frames): flying at 250 m/s over forest 15 → 0 pops in 12 s, driving at 120 km/h along a forest road 26 → 0 in 30 s.

Next steps of P2: streaming imagery beyond the downloaded area through the fallback hook, if swisstopo confirms the use; KTX2 textures and Quest 2 budgets for the world package; the Quest 2 measurement.

## 13. Open questions

- Final project name and domain.
- Hosting for public tiles (static CDN vs. self-hosted), and the monthly budget for it.
- Code licence: MIT or AGPL. Content licence: CC BY-SA vs CC0 for textures.
- Whether swissBUILDINGS3D 3.0 carries EGIDs across the whole canton (about 93 % of the buildings in the site square have one; §12).
- Whether a Windows machine with a GPU is available (only matters for optional PC VR and Windows-only scan tools).
- Monetisation: possible paid owner features much later; deliberately not designed in.
