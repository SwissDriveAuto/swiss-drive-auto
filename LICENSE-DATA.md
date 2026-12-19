# Licence of community map data

This is not legal advice. It explains, in plain words, which licence applies to what in this project. The texts linked below are the binding ones.

## In short

| What | Licence |
|---|---|
| The code: engine, tools, formats, default app, documentation | [MIT](LICENSE) |
| Community map data: improvements people contribute to the map | [Open Database Licence (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/), with the contents under the [Database Contents Licence (DbCL) 1.0](https://opendatacommons.org/licenses/dbcl/1-0/) |
| swisstopo open government data (terrain, imagery, buildings, roads, addresses) | swisstopo's [terms of use for free geodata](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices); credit "© swisstopo" |
| OpenStreetMap data, in maps made with `tools/osm-import` | Its own licence, the ODbL, with the credit "© OpenStreetMap contributors" |

`LICENSE` (MIT) is unchanged and covers code only.

## What counts as community map data

Improvements to the map that a person contributes and that go beyond the swisstopo base data: corrected or added buildings, roads, places, addresses and similar features, in the project's formats. It does not include code, and it does not include the swisstopo base data itself.

Private houses are never community map data: no floor plans, measurements, photos or models of a private home are contributed or published (see `AGENTS.md`).

## What you may do with it (ODbL, in short)

- Use, copy, share and adapt the data, including commercially, in games, apps and other clients.
- **Attribution:** keep the credit "Contains community map data from Your Map, Your Rules, ODbL" (or a clear equivalent) next to the map, beside "© swisstopo".
- **Share-alike:** if you publish a database derived from the community data, you offer it under the ODbL too.
- A closed product, such as a hosted game, may use the data. It must keep the contributed data **separable** from its own proprietary content, so that the open part can be shared on its own. A service that publishes derived community map data follows this licence; running the MIT engine alone carries no such duty beyond keeping the MIT notice.
- Because the ODbL is the same licence as OpenStreetMap's, OpenStreetMap data can be combined with community map data.

## What is not covered

- The code (MIT).
- swisstopo data keeps swisstopo's terms: keep the credit "© swisstopo".
- OpenStreetMap data keeps its own ODbL terms and credit.
- Anything you do not have the right to contribute. See [CONTRIBUTING.md](CONTRIBUTING.md).

Before the first public service, a lawyer should check how these terms apply to it.
