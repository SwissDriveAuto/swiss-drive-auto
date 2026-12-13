# Village Twin — Project Specification

> Working title. A community-built, walkable 3D twin of a Swiss village: "your own Street View, but as a game".
> Status: concept / v0.2 — 2026-12-13 (added: phone-photo capture, builder mode, facade enrichment, game reuse, open source, area growth)
> Audience: the project owner and Claude Code running on the dev VM ("Skynet", Linux, RTX 3070 8 GB passed through).

---

## 1. Vision

A 3D world of the owner's village (later: region, mountains) that anyone can walk, fly and teleport through in a browser or in VR.

- **Base** is built from free Swisstopo open data (terrain, buildings with roofs, aerial imagery).
- **Detail** is added by community contributions: 360° captures, photos, photogrammetry / Gaussian-splat scans.
- **Private layers** (real interiors, custom models) belong to property owners and **never live on the server**.
- **Time slider**: the same world rendered as it is today, as it looked ~200 years ago, or as a speculative future (e.g. cyberpunk).
- **360° viewer**: original panoramic captures are also browsable on their own (an open alternative to 360cities).

## 2. Who uses it and what they see

| Role | Can see | Can do |
|---|---|---|
| **Visitor** (anonymous) | Public world: terrain, buildings, public facades, public interiors (e.g. church), public 360° panoramas, time-slider themes | Walk, fly, teleport by place name, VR |
| **Contributor** (account) | Same as visitor | Upload 360° video/photos and scans; submissions go through automatic anonymisation + moderation before publishing |
| **Property owner** (verified) | Public world + their own private package, rendered in place, visible only on their device | Load their private house package from a local file; request their facade be replaced (opt-out) |
| **Moderator / admin** | Everything public + moderation queue | Approve/reject contributions, handle removal requests |

Ownership verification (e.g. land-registry / Grundbuch extract) is required for anything that changes how a specific private building appears publicly (opt-out, claiming the building).

## 3. Privacy model (core design principle)

### 3.1 Public layer
- Real facades **as visible from public street level** may be shown (same scope as Street View).
- **Automatic blurring** of faces and licence plates on all published imagery and textures. Extra manual review near sensitive sites (schools, hospitals, courts).
- **No imagery from above head height into private enclosed areas** (gardens behind walls/hedges). Implications:
  - Insta360 pole height limited to roughly eye level in residential streets.
  - No own drone imagery over residential areas; use Swisstopo SWISSIMAGE for top-down. Drone captures only for landmarks/public sites (check restricted-zone layer on map.geo.admin.ch first).
- **Removal "without red tape"**: free online form + postal address. An opted-out building gets a **replacement facade** (historical or generated style) instead of a blur.
- Raw 360° panoramas: published only in public places, **or** private facades masked automatically using the 3D model (project building geometry into the panorama to know which pixels belong to which building).

### 3.2 Private layer — client-side only
- Private house models (interiors, real facade if the owner wants it unpublished) are **never stored on the server**.
- The owner keeps a **house package file** (see §5.3) as the master copy and loads it into the viewer.
- The viewer caches it in **IndexedDB** (not localStorage — too small). Cache can be wiped by the browser at any time; the file stays the source of truth.
- Each device (desktop browser, Quest browser) has separate storage → the owner imports the file on each.
- Optional later: **end-to-end encrypted sync** — server stores an encrypted blob it cannot decrypt (key derived on client). Still zero-knowledge.

### 3.3 Legal
- Swiss data-protection law (revFADP/nDSG) applies directly; "Google shows it" is not a licence.
- Reference: Swiss Federal Supreme Court, 31 May 2012, 1C_230/2011 (Google Street View).
- Before charging money or accepting third-party contributions: consult a Swiss data-protection lawyer. Terms of use, contributor licence (e.g. CC BY-SA), privacy policy required.
- Do **not** use Google Street View imagery or Google Photorealistic 3D Tiles to build/derive content (ToS). Mapillary (CC BY-SA) is usable with attribution.

## 4. Architecture

```
            ┌──────────────────── Shared world data ────────────────────┐
            │  Terrain + imagery tiles   Building tiles (3D Tiles/glTF) │
            │  Landmark scans (mesh / Gaussian splats)                  │
            │  360° panoramas (equirect)   Theme/style sets (time)      │
            │  Index: EGID → building, place-name search                │
            └───────────────────────────┬───────────────────────────────┘
                                        │ HTTPS (static/CDN)
        ┌───────────────────────────────┼───────────────────────────┐
        ▼                               ▼                           ▼
  Web viewer (v1)               Native PC app (later)        Quest standalone (later)
  Three.js + 3d-tiles-renderer  Unreal + Cesium for Unreal   only if WebXR perf is
  + splat renderer + WebXR      PC VR via Quest Link          insufficient
  → desktop, mobile, Quest 2 browser
        ▲
        │ local file / IndexedDB (never uploaded)
  Private house package (.zip: glTF + manifest)
```

**Key decision:** build **one web client first**. It covers Windows/Linux/Mac (GPU via WebGL/WebGPU), phones, and **Quest 2 VR via the Quest browser (WebXR)**. A native Unreal client is optional later and reads the same data.

### 4.1 Coordinate system
- Everything georeferenced in **LV95 (EPSG:2056)** + LN02/LHN95 heights. Render in a local ENU frame centred on the village to avoid float precision issues.
- Every asset carries its georeference so layers line up automatically.

### 4.2 Building identity
- Use the federal building ID **EGID** as the key linking Swisstopo geometry, facade overrides, opt-out status, and private packages.

## 5. Data & formats

### 5.1 Base layer (Swisstopo, free OGD)
| Dataset | Use |
|---|---|
| swissALTI3D | Terrain (DTM) |
| SWISSIMAGE | Ground texture / aerial view. **Streamed at lower resolution by default; 10 cm tiles downloaded only on demand** (see below) |
| swissBUILDINGS3D 3.0 | Buildings, LOD2 roofs |
| swissTLM3D | Road network (widths, classes), paths, railways — needed for driving / navigation |
| swissSURFACE3D (optional) | Vegetation / surface detail |
| Federal building register (GWR), keyed by EGID | Floors, construction period, number of dwellings → plausible generated interiors, time-slider filtering |
| Swiss place-name search (geo.admin.ch API) | Teleport-by-name |
| Historical maps ("Zeitreise": Dufour, Siegfried) | Which buildings existed when (time slider) |

Output as **OGC 3D Tiles** (terrain + buildings) for streaming; glTF/GLB for individual models.

**Licence:** swisstopo OGD — free for any use incl. commercial and redistribution; the only condition is the source credit "© swisstopo". Fair-use limits apply to their live services, so heavy public traffic must be served from our own copy.

**Area growth and detail levels**
- Start: 3 × 3 km around the village → 9 × 9 km → eventually the whole Canton of Ticino (~2,800 km²).
- Terrain + buildings: whole area (comparatively small).
- Aerial imagery: lower resolution everywhere (streamed or coarse download).
- **"Initialise neighbourhood"** command: downloads 10 cm SWISSIMAGE (+ high-res terrain) **only for the chosen neighbourhood**, used as the reference for placing detail (driveways, gates, garden walls, roof features). Full 10 cm for all of Ticino would be hundreds of GB — avoid.

### 5.2 Detail layers
- **Facade textures**: street photos projected onto LOD2 walls.
- **Landmark scans**: Gaussian splats (.ply/.spz) or textured meshes (glTF), aligned to LV95. Processed on the VM (Postshot / nerfstudio / Metashape). 8 GB VRAM → capture and train in chunks (one building / street segment at a time).
- **360° panoramas**: equirectangular JPEG + pose (position, heading) → also viewable standalone.

### 5.3 Private house package (owner-held)
```
myhouse.vtpkg  (zip)
├── manifest.json     # egid, lv95 anchor, rotation, floors[], version, license
├── exterior.glb      # optional real facade / exterior override
├── floor_0.glb       # one GLB per floor, Y-up, metres
├── floor_1.glb
├── materials/        # optional textures
└── edits.json        # optional: parametric edit history (wall colours, furniture, windows)
```
- Model built **parametrically** from measured floor plans (walls, openings, slabs, stairs) so it stays editable by prompt ("paint wall X sage green", "add 120 cm window on east wall").
- Viewer replaces the public building with EGID = manifest.egid when a package is loaded.

### 5.4 Themes (time slider)
- `today` (default) · `historic-1820s` · `future-cyberpunk` · …
- A theme = per-building style assignment + material/decoration set; buildings absent in the period are hidden (from historical maps).
- Style references: ETH Library e-pics, cantonal archives, local history societies, old postcards.
- Historical/generated facades double as the **opt-out replacement facade**.

### 5.5 Facade enrichment & generated interiors
Goal: Swisstopo buildings stop being grey blocks.
1. Match photo to building (phone GPS + heading in EXIF, or user picks the building).
2. **Rectify** each facade photo onto the matching LOD2 wall (footprint + height known from Swisstopo → straightened, metric facade image).
3. **Detect openings and features** with AI segmentation: doors, windows (incl. shutters), garage doors, gates, balconies, fences, downpipes.
4. Replace flat texture with real geometry: cut openings at measured positions, insert components from the parts catalog (§7) that best match.
5. Extract **wall colour and material** (plaster / brick / stone / wood) → material from the library, not a raw photo.
6. Optional **generated interior** so any house can be entered: layout procedurally generated from GWR data (floors, dwellings, construction period) and a random seed — never from real data. Marked visibly as "generated". Opted-out houses also get randomised openings.

Output per building: an edit layer (`building_edits/<EGID>.json` + any custom meshes), not a modified base tile.

## 6. Capture guidelines (contributors)

### 6.1 Phone photos (default, minimum effort)
A normal phone is enough to model a house exterior well. Per house:
- **One photo straight on per visible facade**, plus **one from each corner at ~45°** (each corner shot shows two facades and helps geometry).
- Whole wall in frame incl. roofline and ground line; step back across the street rather than tilting the phone up.
- Wide mode (0.5×) is fine — lens distortion is corrected; avoid panorama mode (it bends straight lines).
- Overcast light is best (no hard shadows hiding colours); avoid people and cars in frame.
- Keep location services on so photos carry GPS; otherwise note the house number.
- Optional: a close-up of the wall surface (≈1 m²) for material/texture capture.

### 6.2 Other sources
- Insta360: faster for whole streets; slow walking pace, pole at ~eye height, overlapping passes.
- Landmarks: orbit at several heights; interiors only where public and permitted.
- Drone: landmarks only, follow FOCA rules, check restricted zones.
- All uploads → auto face/plate blur → moderation → publish.

## 7. Builder mode ("Minecraft creative" for real architecture)
Walk or fly freely and edit the world with tools instead of blocks, like a home-designer app inside the twin.
- **Paint**: click a wall/roof/surface → pick a colour.
- **Materials**: pick from a library (brick, natural stone, plaster, wood cladding, roof tiles, paving…). Seeded with CC0 PBR sets (e.g. ambientCG, Poly Haven); contributors add more from their own wall photos → AI converts a photo into a **seamless tileable PBR texture** (colour, normal, roughness).
- **Parts catalog**: windows, doors, garage doors, gates, fences, shutters, balconies, roof elements — parametric glTF components that resize to fit an opening and snap to the wall grid.
- **Interiors** (own house / generated ones): walls, furniture placement, floor materials.
- **Prompts and tools share one edit model**: "paint the facade ochre" and clicking with the paint tool produce the same entry in the building's edit layer; both are undoable.
- Where edits go: private house → owner's package (`edits.json`, never uploaded); public buildings → proposed edit → moderation → public layer. Community-contributed materials and parts also go through moderation and carry a licence (CC BY-SA or CC0).
- Inspiration for UX: Sweet Home 3D (open-source home designer), Minecraft creative mode, The Sims build mode.

## 8. Reuse as game worlds (later extension)
The world uses standard formats so it can be exported as levels for Unreal or Godot.
- **FPS / zombie mode**: needs collision meshes and navmesh generated from building models. Gaussian splats are visual only (no collision, not destructible) → interactive objects must be meshes.
- **Destruction** (e.g. bazooka): Unreal Chaos pre-fractured simplified building meshes; buildings with (generated) interiors make it far more interesting.
- **Driving**: road network from swissTLM3D (widths, classes, junctions) → drivable road meshes.
- **Flight sim**: terrain + imagery at large scale — the most natural fit; could also export as scenery for existing sims.
- **Rule**: game modes use **fictional/historic facades only** — never real, recognisable private houses being attacked or destroyed.

## 9. Open source & licensing
- Swisstopo data may be redistributed and modified, with "© swisstopo" credited.
- **Code**: MIT (simplest) or AGPL (forces hosted forks to stay open) — to decide.
- **Contributed content** (photos, scans, textures, parts): CC BY-SA (or CC0 for textures), contributor agreement at upload.
- **Storage**: code on GitHub; data (tiles, scans, imagery) on separate object storage / downloads — Git is unsuitable for hundreds of GB.
- **Privacy constraint**: once data is released openly, forks keep it forever and an opt-out cannot recall it. Opt-outs, blurring and masking must be applied **before** any public data release. Private house packages are never in any repo or release.

## 10. Roadmap

| Phase | Deliverable | Done when |
|---|---|---|
| **P1** | Owner's house as private package + web viewer (walk, fly, edit by prompt) + basic builder tools (paint, materials) | Walk through all floors on desktop and in Quest 2 browser; repaint a wall by tool and by prompt |
| **P2** | Swisstopo base 3 × 3 km, house placed by EGID; "initialise neighbourhood" with 10 cm aerial | Walk/fly the village with the private house loaded locally |
| **P3** | Facade pipeline from phone photos for neighbour houses; material library + parts catalog v1 | Neighbour houses show correct openings, colours, materials |
| **P4** | Landmarks: church exterior + public interior; public 360° panoramas | Church scan aligned; panoramas browsable in-world and standalone |
| **P5** | Accounts, ownership verification, opt-out + replacement facades | Opt-out request → building swapped |
| **P6** | Community contributions + moderation (photos, scans, textures, parts, edits); open-source release | External contributor upload published end to end |
| **P7** | Grow to 9 × 9 km → Ticino; mountains, flying, teleport by name; time-slider themes; generated interiors | Historic 1820s theme for the village |
| **P8** (opt.) | Game modes (FPS, driving, flight); native Unreal client / PC VR; E2E-encrypted private sync | — |

## 11. P1 — immediate next steps
1. Owner provides: floor plans with measurements, ceiling heights, wall thickness, door/window sizes + sill heights, stairs, north direction, room photos.
2. Encode plans as structured data (`plan.json`: walls, openings, rooms per floor).
3. Generator script: `plan.json` → `floor_N.glb` (Blender Python or three.js/glTF-transform).
4. Web viewer: first-person walk (WASD/mouse), WebXR mode, load `.vtpkg` from file → IndexedDB.
5. Prompt-driven edits and builder tools (paint, material) write to `edits.json` and regenerate affected meshes.

## 12. Open questions
- Final project name and domain.
- Hosting for public tiles (static CDN vs. self-hosted on VM).
- Monetisation model for owner features, given private data stays client-side (what exactly is paid for: modelling service, verification, hosting of encrypted sync?).
- Code licence: MIT or AGPL. Content licence: CC BY-SA vs CC0 for textures.
