# Map blocks

Switzerland cut into blocks of 16 km on a fixed LV95 grid, built and loaded one at a time (spec §12, "Map blocks"). A block's id is its south-west corner in km, for example `2592-1200`; its package goes to `data/ch/<id>`.

```sh
npm run blocks -- list --canton UR,SZ                 # the blocks and cells of a selection, and what is built
npm run blocks -- download --canton UR,SZ             # dry run: what would be downloaded
npm run blocks -- download --canton UR,SZ --yes       # download, one block at a time
npm run blocks -- build --blocks 2592-1200 --yes      # build into data/ch/2592-1200
npm run blocks -- overview                            # rewrite viewer/public/ch-overview.json
```

Selection (combine freely):

- `--canton <A,B>`: the cantons' 1 km cells plus a margin of 1 km (`--margin <km>`), over the blocks they touch.
- `--blocks <ids>`: whole blocks.
- `--around site` or `--around E,N` with `--radius <m>` (default 8000): whole blocks of the square around a point.

Base and extras:

- The base is the 2 m heights, buildings, roads, addresses and the 2 m imagery for the roof colours. `download --imagery none` leaves the imagery out (all roofs one plain colour); `--imagery high` adds the 10 cm imagery (58 MB/km²).
- `build --aerial` also builds the aerial imagery tiles for the Y key. A block built with them keeps them in later builds.
- A later build of a block adds cells and never removes them (`block.json` in the block folder).

Files: `tools/lib/blocks.ts` (grid), `select.ts` (selection to blocks and cells), `build.ts` (one block as a world package), `overview.ts` (overview map), `main.ts` (commands).
