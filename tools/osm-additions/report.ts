/**
 * Report on the roads of a map block in swissTLM3D and in OpenStreetMap
 * (compare.ts): counts only, no coordinates, so it can be shared.
 *
 *   node tools/osm-additions/report.ts <block> [--swisstopo-dir dir] [--survey] [--places] [--json]
 *
 * Reads the block's OpenStreetMap extract (`npm run osm:import -- cut`) and
 * matches the roads again, so a change of the matching shows without a cut or
 * a build. `--survey`: with the widths of the block's survey cut, as a build
 * with `--survey --osm`. `--places`: also where the two sources have other
 * roads, which says where something is: not for the surroundings of a home.
 */
import path from 'node:path';
import { parseArgs } from 'node:util';
import { blockRect, parseBlockId } from '../lib/blocks.ts';
import { LV95 } from '../lib/crs.ts';
import { pad, type Rect } from '../lib/geometry.ts';
import { LV95_SRS } from '../lib/geopackage-write.ts';
import { resolveDataDir } from '../lib/site.ts';
import { featuresInRect } from '../map/geopackage.ts';
import { editedRows } from '../map/newer-roads.ts';
import { ROADS_MARGIN } from '../map/road-margins.ts';
import { ROADS_TABLE } from '../map/roads.ts';
import { roadEntries, selectFiles } from '../map/sources.ts';
import { extractFirstEntry } from '../map/zip.ts';
import { cutOf } from '../osm-import/cut.ts';
import { LocalMap } from '../osm-import/features.ts';
import { readExtract } from '../osm-import/pbf.ts';
import { frameBbox } from '../osm-import/rasters.ts';
import { CUT_COLLECTION, readRoadWidths } from '../survey/format.ts';
import { readManifest } from '../swisstopo-download/manifest.ts';
import { compareRoads, DISTANCES, type LaneFault } from './compare.ts';
import { CHANGE_COLUMNS, editsOfCut, newerCutOf, READ_MARGIN, roadCutOf } from './cut.ts';
import { ATTRIBUTES_REACH } from './road-attributes.ts';

const km = (m: number): string => (m / 1000).toFixed(1).padStart(8);

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { 'swisstopo-dir': { type: 'string' }, survey: { type: 'boolean' }, places: { type: 'boolean' }, json: { type: 'boolean' } } });
  if (positionals.length !== 1) throw new Error('usage: node tools/osm-additions/report.ts <block> [--swisstopo-dir dir] [--survey] [--places] [--json]');
  const block = parseBlockId(positionals[0]!);
  const dir = path.resolve(values['swisstopo-dir'] ?? path.join(resolveDataDir(undefined), 'swisstopo'));
  const manifest = await readManifest(dir);
  const extract = cutOf(manifest, block.id);
  const [roads] = roadEntries(manifest?.entries ?? []);
  if (!extract || !roads) throw new Error(`${block.id}: needs swissTLM3D and an OpenStreetMap extract (npm run osm:import -- cut) in ${dir}`);
  const cut = values.survey ? manifest!.entries.find((e) => e.collection === CUT_COLLECTION && e.item.endsWith(block.id)) : undefined;
  if (values.survey && !cut) throw new Error(`${block.id}: no survey cut (npm run blocks -- survey-cut)`);
  const gpkg = await extractFirstEntry(path.resolve(dir, roads.path));
  const rect = blockRect(block);
  const map = new LocalMap(await readExtract(path.resolve(dir, extract.path), frameBbox(LV95, rect, READ_MARGIN), undefined, { dates: true }), LV95);
  const readRows = (r: Rect) => featuresInRect(gpkg, ROADS_TABLE, CHANGE_COLUMNS, r, 'geom', { optional: true });
  const newer = await newerCutOf(map, readRows, rect, selectFiles(manifest!.entries, dir, pad(rect, READ_MARGIN)).terrain);
  const around = pad(rect, ROADS_MARGIN + ATTRIBUTES_REACH);
  const rows = editedRows(readRows(around), editsOfCut(newer, LV95_SRS), CHANGE_COLUMNS, around);
  const attributes = new Map(roadCutOf(map, rows, rect).rows.map((r) => [r.uuid, r]));
  const { classes, lanes } = compareRoads(map, rows, attributes, ([e, n]) => e >= rect.minE && e < rect.maxE && n >= rect.minN && n < rect.maxN, cut && readRoadWidths(path.resolve(dir, cut.path)));
  if (values.json) {
    console.log(JSON.stringify({ block: block.id, dates: { roads: roads.itemDate, osm: extract.itemDate }, classes, lanes, places: newer.groups.map(({ e, n, ...g }) => (values.places ? { e, n, ...g } : g)) }));
    return;
  }
  console.log(`block ${block.id}: swissTLM3D ${roads.itemDate.slice(0, 10)}, OpenStreetMap ${extract.itemDate.slice(0, 10)}`);
  console.log(`\nkm by the distance to the nearest road of the other source\n${'class'.padEnd(20)}${['all', ...DISTANCES.map((d) => `<=${d} m`), 'none'].map((x) => x.padStart(8)).join('')}`);
  for (const c of classes.sort((a, b) => (a.side === b.side ? b.length - a.length : a.side < b.side ? 1 : -1))) console.log(`${`${c.side} ${c.kind}`.padEnd(20)}${km(c.length)}${c.within.map(km).join('')}`);
  const faults = [...new Set(lanes.flatMap((l) => Object.keys(l.faults)))].sort() as LaneFault[];
  console.log(`\nlanes painted, km, against the lanes of OpenStreetMap\n${'class'.padEnd(14)}${['no count', 'counted', 'right', ...faults].map((x) => x.padStart(Math.max(9, x.length + 2))).join('')}`);
  for (const l of lanes.sort((a, b) => b.counted - a.counted)) console.log(`${l.kind.padEnd(14)}${([['no count', l.untagged], ['counted', l.counted], ['right', l.right], ...faults.map((f) => [f, l.faults[f] ?? 0])] as [string, number][]).map(([x, v]) => (v / 1000).toFixed(1).padStart(Math.max(9, x.length + 2))).join('')}`);
  console.log(`\nplaces with other roads in the two sources: ${newer.groups.length || 'none'}`);
  for (const g of newer.groups) console.log(`${values.places ? `${g.e} ${g.n}  ` : ''}${g.size} m wide, ${g.added} m new, ${g.gone} m gone, swissTLM3D ${g.tlm || 'without a date'}, OpenStreetMap ${g.osm}: ${g.kept ?? 'taken from OpenStreetMap'}`);
}

await main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
