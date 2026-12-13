# House schema and tools

A private house is a folder (a "house package", spec §5.3):

```
myhouse/
├── manifest.json   # georeference and file list
├── plan.json       # canonical parametric source
└── build/          # derived by `build`, never edited by hand
    ├── floor_0.glb # one GLB per level, lowest first
    ├── floor_1.glb
    └── roof.glb
```

The JSON Schemas are the contract: [`tools/house/schema/plan.schema.json`](../tools/house/schema/plan.schema.json) and [`tools/house/schema/manifest.schema.json`](../tools/house/schema/manifest.schema.json). The fictional sample house in [`examples/sample-house/`](../examples/sample-house/) shows every feature.

## Tools

```
npm run house -- import-sh3d <file...> --out <dir> (--site <site.json> | --anchor <E,N>)
npm run house -- validate <dir>
npm run house -- build <dir>
```

- `import-sh3d` reads `Home.xml` from one multi-level `.sh3d` file or from several single-floor files (lowest floor first; a bare `Home.xml` also works) and writes `plan.json` and `manifest.json`. It is one-way and refuses to overwrite an existing `plan.json` without `--force`. Single-floor files are stacked with `--floor-height` (default 2.8 m) and `--slab` (default 0.25 m).
- `validate` runs the JSON Schema and geometry checks: unique ids, references, zero-length walls, openings inside their wall (length and height, after roof clipping), stairs whose total rise equals the level difference, slab holes inside their slab, sane roof parts. Exit code 1 on errors.
- `build` validates, then writes the GLBs and updates `floors` and `roof` in `manifest.json`.

`npm run house -- --help` lists all options.

## Frame and units

Metres. House-local, right-handed, **Y up**, with **X = plan x** and **Z = plan y** (Sweet Home 3D's y points down the screen), so a top view matches the drawn plan. Plan points are `[x, z]` pairs. Elevations are Y values; level 0 usually has elevation 0.

## manifest.json

| Field | Meaning |
|---|---|
| `schemaVersion` | `1` |
| `building.egid` | Federal building ID, or `null` |
| `anchor.lv95_e`, `anchor.lv95_n` | LV95 position of the house |
| `anchor.local` | House-local `[x, z]` that sits at that position (the importer uses the centre of the wall footprint) |
| `anchor.height_ln02` | LN02 height of house-local y = 0, or `null` if unknown |
| `rotation_deg` | Rotation about +Y from house-local to world axes, counter-clockwise seen from above. Equals the plan's north direction measured clockwise from plan "up" |
| `plan`, `floors[]`, `roof` | File names, relative to the folder |

World position (spec §4.1, `x` east, `y` up, `z` south) of a house-local point `p`, with θ = `rotation_deg` and site origin (E0, N0):

```
dx = p.x − local.x,  dz = p.z − local.z
x = (E − E0) + dx·cosθ + dz·sinθ
y = height_ln02 + p.y
z = −(N − N0) − dx·sinθ + dz·cosθ
```

Check: with north = plan right (θ = 90°), house-local +X maps to world −Z, which is north.

## plan.json

Every element has a stable `id` (letters, digits, `-`, `_`), unique in the whole plan. Every element may carry `notes` (text) and `assumed` (`true`, or a list of field names) to mark guessed values until they are measured. Colours are `{ "color": "#rrggbb", "material": "plaster" }` finishes; `defaults` sets the finish per surface kind.

**Levels** — `elevation` (finished floor), `ceilingHeight` (clear height), `slabThickness` (floor slab below `elevation`), `hasCeiling` (false when the roof forms the ceiling), `ceilingFinish`.

**Walls** — centre line `start` → `end`, `thickness`, optional `height`, optional `left` / `right` finishes. Left and right are as seen walking from start to end in the top view. Height:
- omitted: up to the underside of the next level's slab, so facades close; on the top level, the ceiling height;
- a number: metres above the level floor;
- `"roof"`: up to the roof underside (gable walls).

Every wall is also clipped to the roof underside wherever a roof part covers it.

**Openings** — attached to a wall: `type` (`door`, `window`, `opening`), `offset` (wall start to the opening's centre, along the wall), `width`, `height`, `sill` (above the level floor). The builder cuts a hole; there are no frames or glass yet.

**Rooms** — optional: `level`, `name`, `outline`. Metadata only for now.

**Slabs** — `level`, `outline`, `holes[]` (each with an `id` and `outline`, e.g. stair openings), `floor` and `underside` finishes. The slab of a level lies below its elevation; its holes are also cut from the ceiling of the level below. The importer creates one rectangular slab per level from the walls' bounding box.

**Stairs** — `fromLevel`, `toLevel`, `riserHeight`, `width`, `thickness` (landings), `finish`, and `parts` from bottom to top:
- `flight`: `from` = centre of the front edge of the lowest step, `to` = centre of the back edge of the highest tread, `risers`. Tread depth = length / risers. Each flight rises `risers × riserHeight`.
- `landing`: a flat `outline` at the height reached so far.

Turns are expressed by placing the next part where the previous one ends: an L stair is flight, landing, flight; a U stair is flight, landing, flight running back. `validate` requires the sum of `risers × riserHeight` to equal the level difference, so the riser height stays an explicit, measurable value. *Why this shape:* flights and landings are what one measures on site (number of steps, riser, tread, landing size), positions are explicit so nothing is inferred, and the rise check catches wrong counts. Winders (triangular steps) are not expressible yet.

**Roof** — one `roof` with `level` (part heights are measured from its floor), `thickness`, `finish`, `undersideFinish`, and `parts`:
- `gable`: rectangle `min`/`max` at the eave lines, `ridgeAxis` (`x` or `z`; the ridge lies in the middle), `eaveHeight` and `ridgeHeight` of the roof **underside**, `overhang` (a number, or per side `-x`, `+x`, `-z`, `+z`).
- `lean-to`: rectangle, `lowSide` (`-x`, `+x`, `-z`, `+z`), `lowHeight`, `highHeight` (underside), `overhang`.

Slopes continue into the overhang. Where parts overlap, walls are clipped to the highest one. *Why this shape:* heights at the walls are what the owner can measure from inside (knee-wall height, ridge height), and a rectangle plus two heights is enough for the gable and lean-to roofs of most houses. Hipped roofs, valleys and non-rectangular parts would need a new part type.

## GLB output

Y up, metres, house-local frame. One root node per file (`level/<id>` or `roof/<id>`), and one child node with its own mesh and material per surface:

| Node name | Surface |
|---|---|
| `wall/<id>/left`, `wall/<id>/right` | Wall sides |
| `wall/<id>/edges` | Wall top, ends and opening reveals |
| `floor/<slabId>` | Top of a slab |
| `slab/<slabId>/underside`, `slab/<slabId>/edge` | Rest of the slab |
| `ceiling/<levelId>` | Flat ceiling of a level |
| `stair/<stairId>/<partId>` | A flight or landing (in the GLB of the stair's lower level) |
| `roof/<partId>/top`, `roof/<partId>/underside` | Roof covering (with edges) and underside |

Node `extras` carry `kind`, `id` (and `side`, `stair`, `material` where relevant), because some loaders rewrite names: three.js's `GLTFLoader` strips `/` from node names, so look nodes up by `userData.kind` and `userData.id`.

## Known limitations

- Wall joins are simple: an end that lies on another wall's centre line is extended by half that wall's thickness, and wall ends inside another wall get no end face. Corners overlap (coplanar tops can z-fight); there are no mitres.
- Openings are plain holes; no frames, glass, doors or sills.
- Curved and sloped Sweet Home 3D walls are imported straight with the higher height; furniture (railings included) is ignored.
- Rooms are not used by `build`; floors and ceilings are per slab, not per room. `validate` does not check that rooms are closed by walls.
- Stairs have no winders, no railings, and no headroom check.
- Roof parts are axis-aligned rectangles (gable or lean-to); the roof underside is the visible ceiling where a level has `hasCeiling: false`.
- The importer's slabs are bounding rectangles of the walls.
