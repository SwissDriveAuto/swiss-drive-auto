# House schema and tools

A private house is a folder (a "house package"):

```
myhouse/
├── manifest.json   # georeference and file list
├── plan.json       # canonical parametric source
├── furniture.glb   # furniture of the drawing, made by `import-sh3d`
├── interior.glb    # optional: furnishings that you made; shown instead of furniture.glb
└── build/          # derived by `build`, never edited by hand
    ├── floor_0.glb # one GLB per level, lowest first
    ├── floor_1.glb
    └── roof.glb
```

The JSON Schemas are the contract: [`tools/house/schema/plan.schema.json`](../tools/house/schema/plan.schema.json) and [`tools/house/schema/manifest.schema.json`](../tools/house/schema/manifest.schema.json). The fictional sample house in [`examples/sample-house/`](../examples/sample-house/) shows every feature.

## Tools

```
npm run house -- import-sh3d <file...> --out <dir> (--site <site.json> | --anchor <E,N>)
npm run house -- import-sh3d <file...> --out <dir> --furniture-only
npm run house -- validate <dir>
npm run house -- build <dir>
npm run house -- checksums <dir>
```

- `import-sh3d` reads `Home.xml` from one multi-level `.sh3d` file or from several single-floor files (lowest floor first; a bare `Home.xml` also works) and writes `plan.json`, `manifest.json` and, when the drawing has furniture, `furniture.glb` (see [Furniture](#furniture)). It is one-way and refuses to overwrite an existing `plan.json` without `--force`. Single-floor files are stacked with `--floor-height` (default 2.8 m) and `--slab` (default 0.25 m). Doors and windows keep their colour, their number of leaves, and the hinge and side of a door; a "door frame" gets no leaf. The name says which is a door (the words for door and window in English, German, French, Italian and Spanish; a word for window wins). One that reaches into a corner is moved out of it. A straight staircase becomes a stair with its hole in the floor above; it climbs from the front of the piece to its back, and the number of steps is a guess from the height, so check both. Curved staircases, and pieces that do not go from one floor to the next (half flights, garden steps), are left out with a warning. Sweet Home 3D has no roofs of its own: a piece of furniture at least 2 m wide and deep whose name says roof (roof, Dach, toit, tetto, tejado) becomes a roof part from its box, hipped, flat, lean-to or gabled by its name (gabled when it says nothing), and the walls of the highest level then reach up to it. A warning names each piece taken as a roof. Roofs below the highest level (a porch) are left out with a warning, and roof windows, roof terraces and the like are no roofs. The heights are guesses from the box: check them.
- `validate` runs the JSON Schema and geometry checks: unique ids, references, zero-length walls, openings inside their wall (length and height, after roof clipping), stairs whose total rise equals the level difference, slab holes inside their slab, sane roof parts. It warns of openings in corners and joints, twin walls and roofs that start below their floor. Exit code 1 on errors.
- `build` validates, then writes the GLBs and updates `floors` and `roof` in `manifest.json`.
- `checksums` writes the size and SHA-256 of the package's files into `manifest.json` (see [Checksums](#checksums)).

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
| `anchor.height_ln02` | LN02 height of house-local y = 0, or `null` to set it from the terrain (see [Placement on the terrain](#placement-on-the-terrain)) |
| `anchor.height_offset` | Optional, metres (−10 to 10, default 0): added to the height of house-local y = 0, whether it comes from `height_ln02` or from the terrain. The simplest way to nudge the house up or down; `validate` warns above 3 m |
| `rotation_deg` | Rotation about +Y from house-local to world axes, counter-clockwise seen from above. Equals the plan's north direction measured clockwise from plan "up" |
| `plan`, `floors[]`, `roof` | File names, relative to the folder |
| `files` | Optional: `{ size, sha256 }` of each file a viewer reads, by its path in the folder (see [Checksums](#checksums)) |

World position (`x` east, `y` up, `z` south; see "Frame" in [`tools/map/README.md`](../tools/map/README.md)) of a house-local point `p`, with θ = `rotation_deg` and site origin (E0, N0):

```
dx = p.x − local.x,  dz = p.z − local.z
x = (E − E0) + dx·cosθ + dz·sinθ
y = height_ln02 + height_offset + p.y
z = −(N − N0) − dx·sinθ + dz·cosθ
```

Check: with north = plan right (θ = 90°), house-local +X maps to world −Z, which is north.

### Checksums

A viewer that gets the package from somewhere else (a host's `house: { resolve }`, [viewer/ENGINE.md](../viewer/ENGINE.md), "A house from your own storage") checks every file against `files`. `npm run house -- checksums <dir>` writes it for the plan, the floors, the roof and the furniture that a viewer shows: `interior.glb`, or else `furniture.glb`. It is the last step before you upload the package: run it again when you change `plan.json` or `interior.glb` by hand, and after an import. A manifest that has `files` gets it updated by every `build`.

A package without `files` still loads; then only the limits on the size and the form of the files are checked, not that they are the files you built.

### Placement on the terrain

When `height_ln02` is null, the viewer sets the height of house-local y = 0 (the ground floor) from the terrain under the whole house, not just under the anchor:

- **Footprint:** the convex hull of the lowest level's slab outlines (or of its wall rectangles when it has no slab), turned and moved into the world like the house.
- **Rule:** if the lowest level has exterior doors (a `door` with sill 0 on a wall that lies on the footprint outline), the ground floor is put 0.15 m above the highest ground 0.8 m in front of those doors, so one walks in level. Otherwise it is put 0.15 m above the **median** terrain height under the footprint (sampled every 0.5 m on the outline and inside it): on a slope the house is cut into the hill on the uphill side about as much as it stands out of it downhill, as real houses on slopes are. `height_offset` is added to the result.
- **Plinth:** the viewer adds a plain grey base under the lowest level, from inside its slab down to 0.5 m below the lowest terrain under the footprint, so the house never shows air beneath it. It collides like the house.
- **Terrain under the house:** the terrain inside the footprint is cut away, from view and from collision, so an uphill slope never pokes through the ground floor.

The player can also place the house by hand in the game ([`viewer/README.md`](../viewer/README.md#map-and-house)). That place is saved in the user folder and is used instead of `anchor` (all but `local`) and `rotation_deg`; the manifest does not change.

A house with an L-shaped plan gets the hull as its footprint, so its inner corner becomes a terrace at floor level. With `height_ln02` set, the plinth and the terrain cut are made the same way.

## plan.json

Every element has a stable `id` (letters, digits, `-`, `_`), unique in the whole plan. Every element may carry `notes` (text) and `assumed` (`true`, or a list of field names) to mark guessed values until they are measured. Colours are `{ "color": "#rrggbb", "material": "plaster" }` finishes; `defaults` sets the finish per surface kind.

**Levels** — `elevation` (finished floor), `ceilingHeight` (clear height), `slabThickness` (floor slab below `elevation`), `hasCeiling` (false when the roof forms the ceiling), `ceilingFinish`.

**Walls** — centre line `start` → `end`, `thickness`, optional `height`, optional `left` / `right` finishes. Left and right are as seen walking from start to end in the top view. Height:
- omitted: up to the underside of the next level's slab, so facades close; on the top level, the ceiling height;
- a number: metres above the level floor;
- `"roof"`: up to the roof underside (gable walls).

Every wall is also clipped to the roof underside wherever a roof part covers it.

Walls join without overlaps: ends that meet at one point (or lie inside each other's thickness) are mitred, whatever their angle and thickness, and an end that runs into the side of another wall stops at its face. Only where a wall is too short for its corners (a small jog, a tight curve) do it and its neighbours end square and overlap. Do not draw two walls between the same two points: `validate` warns, because their corners stay open.

The outlines of slabs, holes, landings, rooms and roofs may repeat a point, for example the first one at the end.

**Openings** — attached to a wall: `type` (`door`, `window`, `opening`), `offset` (wall start to the opening's centre, along the wall), `width`, `height`, `sill` (above the level floor). The builder cuts a hole and fills it: a frame, sashes and glass for a `window`, a frame and leaves for a `door`, nothing for an `opening`. A `window` whose sill is at most 0.25 m and whose top is at least 1.7 m above the floor becomes a glass door that one walks through. Keep openings free of the corners (up to the inner face of the next wall) and of joints with other walls; `validate` warns of those that are not. Optional fields:
- `leaves`: door leaves (0 = only the frame, at most 2) or window sashes (0 = one fixed pane, at most 4). Default 1, from 1.3 m width 2.
- `hinge`: the end of the wall (`start` or `end`) that the only leaf of a door hangs on. Default `start`.
- `opensTo`: the side of the wall (`left` or `right`) a door opens to. Default: into the house, for a door between two rooms `left`.
- `finish`: colour of the leaf and frame, or of the window frame. The defaults for all are `defaults.door` and `defaults.window`.

`"fillOpenings": false` at the top of the plan leaves all holes empty, `true` always fills them. Without it `build` fills them, except when your `interior.glb` has doors of its own (`door` extras): then all holes stay empty, and `build` says so. A package built before keeps its empty holes until it is built again.

**Rooms** — optional: `level`, `name`, `outline`. The viewer shows the name of the room one is in (the location line, [`viewer/README.md`](../viewer/README.md#location-and-coordinates)); `build` does not use rooms.

**Slabs** — `level`, `outline`, `holes[]` (each with an `id` and `outline`, e.g. stair openings), `floor` and `underside` finishes. The slab of a level lies below its elevation; its holes are also cut from the ceiling of the level below. The importer creates one rectangular slab per level from the walls' bounding box.

**Stairs** — `fromLevel`, `toLevel`, `riserHeight`, `width`, `thickness` (landings), `finish`, `railing`, and `parts` from bottom to top:
- `flight`: `from` = centre of the front edge of the lowest step, `to` = centre of the back edge of the highest tread, `risers`. Tread depth = length / risers. Each flight rises `risers × riserHeight`.
- `landing`: a flat `outline` at the height reached so far.

Turns are expressed by placing the next part where the previous one ends: an L stair is flight, landing, flight; a U stair is flight, landing, flight running back. `validate` requires the sum of `risers × riserHeight` to equal the level difference, so the riser height stays an explicit, measurable value. *Why this shape:* flights and landings are what one measures on site (number of steps, riser, tread, landing size), positions are explicit so nothing is inferred, and the rise check catches wrong counts. Winders (triangular steps) are not expressible yet.

`build` puts railings where one could fall: on the sides of flights and landings that have no wall within 0.3 m, and around the slab hole the stair comes up through, except where it arrives (a stair may end up to 0.3 m before the edge of its hole). Beside a stair less than 0.7 m wide the railings stand further out, so that one can pass between them. Next to the upper floor (less than 0.75 m below it) only the railing on that floor stands. The handrail is 0.95 m above the steps and 1 m above flat floor. `"railing": false` on the stair leaves all of them out; `defaults.railing` sets their colour.

**Roof** — one `roof` with `level` (part heights are measured from its floor), `thickness`, `finish`, `undersideFinish`, and `parts`:
- `gable`: rectangle `min`/`max` at the eave lines, `ridgeAxis` (`x` or `z`; the ridge lies in the middle), `eaveHeight` and `ridgeHeight` of the roof **underside**, `overhang` (a number, or per side `-x`, `+x`, `-z`, `+z`).
- `lean-to`: rectangle, `lowSide` (`-x`, `+x`, `-z`, `+z`), `lowHeight`, `highHeight` (underside), `overhang`.

- `sloped`: any convex `outline`, at any angle, whose edges rise to one `ridgeHeight` from one `eaveHeight` (underside). `gables` lists the edges that do not slope, by the number of the corner they start at. `overhang` is one number for all sides. Without `gables` it is a hipped roof (a pyramid over a square); with the two short edges of a rectangle a gable roof; with all edges but one a lean-to; with equal heights a flat roof.

Slopes continue into the overhang. Where parts overlap, the higher one is built, so two crossing parts make an L- or T-shaped roof with its valleys; walls are clipped to the highest one whose eave lines they stand in. Inside its eave lines a part takes the place of what is lower there; under its overhang a lower roof goes on up to the wall. *Why this shape:* heights at the walls are what the owner can measure from inside (knee-wall height, ridge height), and one or two parts with two heights each are enough for the roofs of most houses.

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
| `stair/<stairId>/rail`, `stair/<stairId>/balusters` | Handrail with its posts, and the balusters, of a stair |
| `railing/<holeId>/rail`, `railing/<holeId>/balusters` | The same around a stairwell (in the GLB of the upper level) |
| `window-frame/<levelId>/<n>`, `window-glass/<levelId>/<n>` | All window frames with their sashes, and all panes (see-through), of a level; one node per finish, `n` from 1 |
| `door-frame/<levelId>/<n>` | All door frames of a level, one node per finish |
| `door/<id>/leaf-<n>` | One node per door leaf at its hinge, with the children `handle` and, for a glass door, `glass` |
| `roof/<partId>/top`, `roof/<partId>/underside` | Roof covering (with edges) and underside; none for a part that lies wholly under others |

Node `extras` carry `kind`, `id` (and `side`, `stair`, `material` where relevant), because some loaders rewrite names: three.js's `GLTFLoader` strips `/` from node names, so look nodes up by `userData.kind` and `userData.id`. `solid: false` marks what the player walks through (door frames and leaves, and the balusters under a handrail that does stop; the viewer opens the leaves when somebody comes near), and a door leaf has the `door` extras described under [Optional furnishings](#optional-furnishings).

## Known limitations

- Walls that cross in the middle still overlap: split them where they meet. Corners sharper than about 20° are cut square.
- Doors and windows are plain: no window sills or shutters, every door leaf turns (sliding doors too), windows stay closed, and round openings are imported as rectangles.
- Curved and sloped Sweet Home 3D walls are imported straight with the higher height; stairs of a shape that the import cannot read are left out (a warning names them), also as furniture.
- Rooms are not used by `build` (only the viewer reads them, for their names); floors and ceilings are per slab, not per room. `validate` does not check that rooms are closed by walls.
- Stairs have no winders and no headroom check. Slab holes without a stair get no railing.
- Each roof part has a convex outline with one eave height and one ridge height: no kinked slopes (mansard, bell-cast eaves), no chimneys, windows or gutters. The roof underside is the visible ceiling where a level has `hasCeiling: false`.
- The importer's slabs are bounding rectangles of the walls.

## Furniture

`import-sh3d` writes the furniture of the drawing to `furniture.glb`, next to the manifest. `build` does not read or change it, so it stays when you edit `plan.json` and build again. Import again when the furniture of the drawing changes; `--furniture-only` then keeps `plan.json` and `manifest.json` (and puts the pieces on the floors of your `plan.json`). When the drawing has no furniture any more, the import removes the file. It replaces or removes only a file that it made itself.

An `interior.glb` that you made (see [Optional furnishings](#optional-furnishings)) always wins: the viewer then shows only that one. No tool changes it.

**What is read.** Pieces, lights and shelves, also in groups. Doors, windows, staircases and roofs are parts of the house and do not come twice. Hidden pieces and those on a floor that is switched off are left out. A bare `Home.xml` works too, with the model files in folders beside it, as in `examples/sample-house/sweet-home/`.

**Place.** The rules are those of Sweet Home 3D, in this order: the model is centred, turned by `modelRotation`, stretched to the width, depth and height of the piece, mirrored, tilted (`pitch`, then `roll`), turned by `angle` (clockwise on the plan), and put on its elevation above the floor. The pieces of a group have their own place in the house; the group only adds its floor.

**Looks.** The colour or the image of the piece, or of a single material, else the materials of the model. `d` in the material file and window panes are see-through. An image has at most 512 pixels on its longer side in the file: a JPEG, or a PNG when it is see-through. Shine, the light of lamps and lines are not taken over. Parts that were moved in Sweet Home 3D (an opened drawer) stand in their first position, and the import says so.

**Models.** OBJ with MTL files, with JPEG and PNG images. Sweet Home 3D saves a model that one imports as OBJ. Collada (DAE), 3DS, LWS and KMZ are left out: each needs a large reader of its own for files from strangers. To get such a piece, import its model again in Sweet Home 3D, or convert it to OBJ first.

**What stops the player.** A piece whose top is more than 0.35 m above its floor and whose bottom is less than 1.6 m above it. So the player walks over carpets and under lamps. A piece that leaves less than 0.6 m of a doorway free does not stop the player either, so nobody is locked in. The start point of a floor keeps clear of the pieces that stop.

**Limits.** A drawing of 512 MB with 50 000 files, 64 MB for `Home.xml` or one model, 1 GB unpacked in all; 200 000 triangles and 500 000 points for a model; 2000 pieces, 1 000 000 triangles, 40 MB of models and 12 MB of images for the whole house; images up to 32 MB and 40 million pixels. What is over a limit is left out and named, the models with the most triangles first. A model that stands several times is stored once.

In the file, each piece is a node (one for each material) with its name, a `matrix`, and the extras `kind: "furniture"`, `level` and `solid`.

## Optional furnishings

Place a self-contained `interior.glb` next to the house manifest. It uses the same local axes, scale and origin as the floor meshes. The viewer loads it separately so a normal house build can replace the structural meshes without removing furniture. Regenerate this file when the layout changes. Keep it private with the house package.

The following glTF node extras are optional.

- `solid: true` on an ordinary static mesh adds its triangles to walking collision. Decorations and hinged parts are excluded by default.
- `door: { "center": [2, 0, 3], "radius": 1.2, "angle": 1.57 }` on a pivot opens its children around local Y. The example trigger is at floor height in house coordinates. Radius is horizontal distance in metres, with 0.75 m vertical tolerance. Angle is the signed rotation in radians relative to the closed pose. Add `"axis": "z"` for a lifting panel.
- `roofDetail: true` makes the node follow roof visibility.
