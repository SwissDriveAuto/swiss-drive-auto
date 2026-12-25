# Licence of community map data

This is not legal advice. It explains, in plain words, which licence applies to what in this project. The texts linked below are the binding ones.

## In short

| What | Licence |
|---|---|
| The code: engine, tools, formats, default app, documentation | [MIT](LICENSE) |
| Community map data: improvements people contribute to the map | [Open Database Licence (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/), with the contents under the [Database Contents Licence (DbCL) 1.0](https://opendatacommons.org/licenses/dbcl/1-0/) |
| swisstopo open government data (terrain, imagery, buildings, roads, addresses) | swisstopo's [terms of use for free geodata](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices); credit "© swisstopo" |
| Cadastral survey of the cantons, in layers made with it | The terms of each canton, with its credit and the date of the extract; the table is in [tools/blocks/README.md](tools/blocks/README.md), "Data sources and credits". Only cantons in that table may be published |
| OpenStreetMap data, in maps made with `tools/osm-import` in blocks across the Swiss border and in the layers `objects` and `ground` of blocks built with `--osm` | Its own licence, the [ODbL](https://www.openstreetmap.org/copyright), with the credit "© OpenStreetMap contributors (ODbL)" |
| Copernicus DEM GLO-30 (heights outside Switzerland) | Its [own licence](https://documentation.dataspace.copernicus.eu/APIs/SentinelHub/Data/DEM/resources/license/License-COPDEM-30.pdf): free, with a fixed notice and a sentence on liability |
| Copernicus Sentinel-2 (aerial look outside Switzerland) | The [legal notice on Sentinel data](https://sentinels.copernicus.eu/documents/247904/690755/Sentinel_Data_Legal_Notice): free, with the credit "Contains modified Copernicus Sentinel data [year]" |
| ESA WorldCover 2021 (tree cover outside Switzerland) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), with the [credit of the project](https://esa-worldcover.org/en/data-access) |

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

## Blocks across the Swiss border

A block across the border holds swisstopo data and the open data of the other side in the same files. If you publish one:

- **Credits:** players must be able to read the whole credit text of the block (`credits.attribution` in its index). It holds the notices of all sources, word for word: do not shorten or translate them. On the map a short line may stand in its place, for example "© swisstopo · © OpenStreetMap contributors · Credits", when it names swisstopo and OpenStreetMap for the data that the map has, links "OpenStreetMap" to its copyright page, and "Credits" opens the whole text with one click. The engine does this ([viewer/ENGINE.md](viewer/ENGINE.md), "The credits").
- **ODbL layers:** a layer that holds any OpenStreetMap data is under the ODbL as a whole. In a block built with `--osm` these are the layers `objects` and, where it paints areas of OpenStreetMap, `ground`. In a block across the Swiss border it is every layer except the aerial imagery and rail paths of surveyed tracks only: the terrain too, because it is fitted to the roads and cleared of the buildings. The block index names these layers (`credits.licences`). Anyone may take these layers and use them under the ODbL.
- **The data behind them:** the ODbL (section 4.6) asks you to offer the derived data, or the changes and the method, free of charge and in a form a machine can read. `npm run blocks -- publish` uploads the source files with OpenStreetMap data and names them in the block index (`credits.licences[].data`); offering them for download, and the layers, is the publisher's job. See [tools/blocks/README.md](tools/blocks/README.md), "Data sources and credits".
- **No further limits:** add no terms and no technical lock that take these rights away (section 4.7).
- **Other sources in an ODbL layer** keep their own notices. We read their terms so that they may be in such a layer; a lawyer should check this (see the end of this page).

A block made only from swisstopo data has none of this: it needs the credit "© swisstopo" only.

## What is not covered

- The code (MIT).
- swisstopo data keeps swisstopo's terms: keep the credit "© swisstopo".
- OpenStreetMap data keeps its own ODbL terms and credit.
- Copernicus and ESA data keep their own terms and credits.
- Anything you do not have the right to contribute. See [CONTRIBUTING.md](CONTRIBUTING.md).

Before the first public service, a lawyer should check how these terms apply to it.
