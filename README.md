# Village Twin

> Working title. A walkable 3D twin of a Swiss village, built on open swisstopo data and viewable in a browser or in VR.

## Status

Early development. The project is defined by its specification, which is still under review.

- [Project specification](docs/PROJECT_SPEC.md) (currently v0.4)
- [House schema and tools](docs/house-schema.md)

## Repository layout

| Path | Contents |
|---|---|
| `docs/` | Specification and design documents |
| `tools/` | Command-line tools (TypeScript, run directly with Node ≥ 22.18): `tools/house/` for the house package |
| `examples/sample-house/` | Fictional sample house: documentation example and test fixture |
| `AGENTS.md` | Rules for coding agents and contributors (`CLAUDE.md` points to it) |
| `data/` | Git-ignored. `data/personal/` for your private house inputs, `data/swisstopo/` for downloaded geodata |

## Private data

This repository is kept generic: no names, locations, coordinates, floor plans or photos of a real house are ever committed. Put your own house files, measurements, photos and site coordinates in `data/personal/`. All of `data/` is git-ignored, and `*.sh3d` and `*.vtpkg` are ignored everywhere as a safeguard. See `AGENTS.md` for the full rule.

## Data credits

Base geodata: © swisstopo (open government data).

## Licence

Not decided yet; see the open questions in the specification.
