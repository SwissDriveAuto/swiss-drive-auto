# Village Twin — instructions for coding agents

These rules apply to any coding agent (and any human) working in this repository.

## 1. Keep the repository generic: no personal information (hard rule)

This is an open-source project that anyone can clone to build their own house and village. Nothing that identifies a real person or a real private home may be committed.

Never commit:

- Names, e-mail addresses, phone numbers or postal addresses of the owner or any private person.
- The owner's municipality, village, street, or any place name narrower than the canton.
- Coordinates, EGID, parcel number or footprint of a specific private house.
- Floor plans, measurements, photos, Sweet Home 3D files, house packages or models of a real house.

This covers code, documentation, tests, fixtures, sample data, comments, file names, branch names and commit messages. Canton-level scope and the names of public datasets are fine.

How to work with personal data instead:

- Personal inputs live in `data/personal/`, which is git-ignored (as is all of `data/`). Read them in place; never copy them into a tracked path.
- Tools take the site (area of interest, house anchor, EGID) from `data/personal/site.json` or from command-line arguments. Never hard-code a location.
- Tests, examples and documentation use a fictional sample house, never the real one.
- Before every commit, read `git diff --cached` and check it for personal information.
- Send external services only what the task needs (a bounding box to download tiles is fine; a name or address is not).

If personal information is found in the history, stop and tell the owner; do not try to rewrite history unasked.

## 2. Repository layout

| Path | Tracked | Contents |
|---|---|---|
| `docs/` | yes | Specification and design documents. `docs/PROJECT_SPEC.md` is the source of truth. |
| `tools/house/` | yes | House tools (`import-sh3d`, `validate`, `build`) and the house JSON Schemas. See `docs/house-schema.md`. |
| `tools/village/` | yes | Village build: terrain, aerial imagery and buildings for the site square from the swisstopo data. See `tools/village/README.md`. |
| `viewer/` | yes | Web viewer (three.js, WebXR, Vite) for the house and village packages. See `viewer/README.md`. |
| `examples/sample-house/` | yes | Fictional sample house; the only house tests and docs may use. |
| `data/personal/` | no | The owner's private inputs: house files, measurements, photos, `site.json`. |
| `data/swisstopo/` | no | Downloaded swisstopo geodata. |
| `data/village/` | no | The village package built by `npm run village:build` (it shows the site, so it stays private). |
| `.worktrees/` | no | Git worktrees for parallel work. |

## 3. Working rules

- The specification leads. When a decision changes, update `docs/PROJECT_SPEC.md` (version and status line included) in the same change.
- Tools do the real work. House models are built and edited through the project's command-line tools and the documented house schema, not by hand-editing 3D files.
- Coordinates are LV95 (EPSG:2056) with LN02 heights, in metres. See the spec, §4.1.
- Do not use Google Street View or Google Photorealistic 3D Tiles as a source for anything.
