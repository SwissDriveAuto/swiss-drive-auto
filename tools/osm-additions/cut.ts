/**
 * Cuts what the world build takes from OpenStreetMap out of an extract, into
 * one small GeoPackage per map block (format.ts). The extract changes with
 * every edit in the area; this file changes only with what the build uses:
 * its rows have a fixed order and it names no date. The manifest has the date.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { blockRect, type Block } from '../lib/blocks.ts';
import { LV95 } from '../lib/crs.ts';
import { formatBytes } from '../lib/format.ts';
import { featuresChecksum, LOCAL_SRS, LV95_SRS, writePackage, type FeatureRow } from '../lib/geopackage-write.ts';
import { pad, type Rect } from '../lib/geometry.ts';
import { footOf } from '../lib/polyline.ts';
import { featuresInRect } from '../map/geopackage.ts';
import { ROADS_TABLE } from '../map/roads.ts';
import { ADDITIONS_COLLECTION, fingerprint, roadEntries, type SourceFile } from '../map/sources.ts';
import { OBJECT_KINDS, type ObjectKind } from '../map/world/objects-format.ts';
import { extractFirstEntry } from '../map/zip.ts';
import { cutOf } from '../osm-import/cut.ts';
import { LocalMap } from '../osm-import/features.ts';
import { geometryBlob } from '../osm-import/package.ts';
import { readExtract, type Tags } from '../osm-import/pbf.ts';
import { frameBbox } from '../osm-import/rasters.ts';
import { readManifest, replaceEntries, type ManifestEntry } from '../swisstopo-download/manifest.ts';
import { ADDITIONS_FORMAT, ADDITIONS_MARGIN, ADDITIONS_VERSION, OBJECT_COLUMNS, type MappedObject } from './format.ts';
import { forCars, MATCH_COLUMNS, osmRoads, RoadMatcher, SegmentIndex, STATION_STEP, tlmLines, type OsmRoad, type TlmLine } from './match.ts';

export const additionsItem = (area: string): string => `osm-additions_${area}`;

/** A crossing may lie this far from the middle of its road, m (as the build moves it, tools/map/world/objects.ts). */
const CROSSING_REACH = 8;
/** An object with only a tunnel within this distance is in it, m. */
const TUNNEL_REACH = 10;
/** The road of an extract is read this far beyond the area, m. */
const READ_MARGIN = 300;


const inside = (r: Rect, e: number, n: number): boolean => e >= r.minE && e < r.maxE && n >= r.minN && n < r.maxN;

const UNMARKED = new Set(['unmarked', 'informal', 'no']);

/** Whether a crossing is painted. `crossing:markings` says it, else the kind of crossing; without either it counts as painted. */
export function isMarked(t: Tags): boolean {
  const markings = t['crossing:markings'];
  if (markings) return markings !== 'no';
  return !t.crossing || !t.crossing.split(';').every((v) => UNMARKED.has(v.trim()));
}

const POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

/** The compass direction of a `direction` tag, degrees; null for a side of the road, a range or nothing. */
export function compassOf(v: string | undefined): number | null {
  if (!v) return null;
  const point = POINTS.indexOf(v.trim().toUpperCase());
  if (point >= 0) return point * 22.5;
  return /^\d{1,3}(\.\d+)?$/.test(v.trim()) && Number(v) <= 360 ? Number(v) % 360 : null;
}

/** The compass direction of a road at one of its nodes, degrees from 0 to 180: from the point before to the point after it. */
function bearingAt(map: LocalMap, road: OsmRoad, node: number): number | null {
  const i = road.refs.indexOf(node);
  const [a, b] = [map.at(road.refs[Math.max(0, i - 1)]!), map.at(road.refs[Math.min(road.refs.length - 1, i + 1)]!)];
  if (!a || !b || (a[0] === b[0] && a[1] === b[1])) return null;
  return (Math.round((Math.atan2(b[0] - a[0], b[1] - a[1]) * 1800) / Math.PI + 3600) % 1800) / 10;
}

/** Why an object of the extract is not in the additions. */
export type Dropped = 'tunnel' | 'no-road';

export interface KindStats {
  /** In the area, without the margin round it. */
  kept: number;
  /** Of these, on a road that a line of swissTLM3D was found for. */
  matched: number;
  dropped: Partial<Record<Dropped, number>>;
}

export interface Additions {
  objects: MappedObject[];
  stats: Record<ObjectKind, KindStats>;
  /** Per class of swissTLM3D: the stations in the area, and those with an OpenStreetMap road. */
  roads: Record<string, { stations: number; matched: number }>;
}

/** The line of swissTLM3D that a point on one of these OpenStreetMap roads belongs to: the nearest line which has one of them there. */
export function lineOf(p: readonly [number, number], roads: readonly OsmRoad[], lines: SegmentIndex<TlmLine>, matcher: RoadMatcher): TlmLine | undefined {
  const near = new Set<TlmLine>();
  for (const { item } of lines.near(p, CROSSING_REACH + 6)) near.add(item);
  let best: { line: TlmLine; d: number } | undefined;
  for (const line of near) {
    const { s, d: axis } = footOf(line.pts, p);
    // (a motorway line runs along the edge of its road)
    const d = Math.max(0, axis - line.offset);
    if (d > CROSSING_REACH || (best && (d > best.d || (d === best.d && line.uuid >= best.line.uuid)))) continue;
    // also a little before and after it: where a road is cut in two, the point can lie beside the neighbour's piece
    const found = [0, -STATION_STEP / 2, STATION_STEP / 2, -STATION_STEP, STATION_STEP].some((ds) => {
      const at = s + ds;
      const m = at >= 0 && at <= line.length ? matcher.at(line, at) : undefined;
      return !!m && roads.includes(m.road);
    });
    if (found) best = { line, d };
  }
  return best?.line;
}

/** What an area takes from OpenStreetMap: objects also from the margin round it. */
export function additionsOf(map: LocalMap, rows: readonly Record<string, unknown>[], rect: Rect): Additions {
  const roads = osmRoads(map);
  const matcher = new RoadMatcher(roads);
  const tlm = tlmLines(rows);
  const lines = new SegmentIndex(tlm);
  const ways = new SegmentIndex(roads);
  const wide = pad(rect, ADDITIONS_MARGIN);
  const crossings = new Set(map.osm.nodes.filter((x) => x.tags.highway === 'crossing').map((x) => x.id));
  const roadsAt = new Map<number, OsmRoad[]>();
  for (const r of roads) for (const id of new Set(r.refs)) if (crossings.has(id)) roadsAt.set(id, [...(roadsAt.get(id) ?? []), r]);
  const objects: MappedObject[] = [];
  const stats = Object.fromEntries(OBJECT_KINDS.map((k) => [k, { kept: 0, matched: 0, dropped: {} } satisfies KindStats])) as Additions['stats'];
  const ids = new Map<MappedObject, number>();
  for (const x of map.osm.nodes) {
    const kind: ObjectKind | undefined = x.tags.highway === 'crossing' ? 'crossing' : x.tags.highway === 'street_lamp' ? 'street-lamp' : undefined;
    const p = kind && map.at(x.id);
    if (!p || !inside(wide, ...p)) continue;
    const s = stats[kind];
    const counts = inside(rect, ...p);
    let uuid: string | null = null;
    let direction = compassOf(x.tags.direction);
    let dropped: Dropped | undefined;
    if (kind === 'crossing') {
      const on = (roadsAt.get(x.id) ?? []).filter(forCars);
      if (!on.length) dropped = 'no-road';
      else if (on.every((r) => r.level === 'tunnel')) dropped = 'tunnel';
      else uuid = lineOf(p, on, lines, matcher)?.uuid ?? null;
      direction = on[0] ? bearingAt(map, on[0], x.id) : null;
    } else {
      const near = [...ways.near(p, TUNNEL_REACH)];
      if (Number(x.tags.layer) < 0 || Number(x.tags.level) < 0 || x.tags.indoor === 'yes' || x.tags.location === 'underground' || x.tags.location === 'indoor' || (near.length && near.every((r) => r.item.level === 'tunnel'))) dropped = 'tunnel';
    }
    if (dropped) {
      if (counts) s.dropped[dropped] = (s.dropped[dropped] ?? 0) + 1;
      continue;
    }
    if (counts) {
      s.kept++;
      if (uuid !== null) s.matched++;
    }
    const cm = (v: number): number => Math.round(v * 100) / 100;
    const o: MappedObject = { kind, osm: `n${x.id}`, e: cm(p[0]), n: cm(p[1]), uuid, direction, marked: kind === 'crossing' ? isMarked(x.tags) : null };
    objects.push(o);
    ids.set(o, x.id);
  }
  objects.sort((a, b) => OBJECT_KINDS.indexOf(a.kind) - OBJECT_KINDS.indexOf(b.kind) || ids.get(a)! - ids.get(b)!);
  const byKind: Additions['roads'] = {};
  for (const line of tlm) {
    const k = (byKind[line.kind] ??= { stations: 0, matched: 0 });
    const found = matcher.stations(line, (at) => inside(rect, ...at));
    k.stations += found.length;
    k.matched += found.filter(Boolean).length;
  }
  return { objects, stats, roads: byKind };
}

const objectRow = (o: MappedObject, srs: number): FeatureRow => ({ values: [o.kind, o.osm, o.uuid, o.direction, o.marked === null ? null : Number(o.marked)], ...geometryBlob({ values: {}, point: [o.e, o.n] }, srs)! });

/** An area to cut and where its OpenStreetMap data is. */
export interface CutArea {
  /** The id of the block, or a name. */
  name: string;
  rect: Rect;
  read: () => Promise<{ map: LocalMap; date: string }>;
}

export interface CutAdditionsOptions {
  swisstopoDir: string;
  areas: readonly CutArea[];
  /** The swissTLM3D file, or the tables an import wrote in its place. */
  roads: SourceFile;
  /** Whether the coordinates are LV95. */
  lv95: boolean;
  /** Whether a finished file is still the one to record, by the manifest as it is then (default: yes). */
  isCurrent?: (area: string, current: readonly ManifestEntry[]) => boolean;
  log: (line: string) => void;
}

/**
 * Cuts the areas and records the files. A file is named after its contents,
 * so a new one never replaces an older one, and the manifest names it only
 * when it is complete: a build that runs meanwhile reads the bytes it started with.
 */
export async function cutAdditions(o: CutAdditionsOptions): Promise<ManifestEntry[]> {
  const { swisstopoDir, log } = o;
  const before = (await readManifest(swisstopoDir))?.entries ?? [];
  const gpkg = await extractFirstEntry(o.roads.file, log);
  const target = path.join(swisstopoDir, ADDITIONS_COLLECTION);
  await mkdir(target, { recursive: true });
  // in the same folder, so a finished file is only renamed
  const tmp = await mkdtemp(path.join(target, 'cut-'));
  const done: ManifestEntry[] = [];
  let recorded: ManifestEntry[] = [];
  try {
    for (const { name, rect, read } of o.areas) {
      const t0 = performance.now();
      const { map, date } = await read();
      const cut = additionsOf(map, featuresInRect(gpkg, ROADS_TABLE, MATCH_COLUMNS, pad(rect, ADDITIONS_MARGIN + CROSSING_REACH), 'geom', { optional: true }), rect);
      const srs = o.lv95 ? LV95_SRS : LOCAL_SRS;
      const rows = cut.objects.map((x) => objectRow(x, srs));
      const file = path.join(tmp, `${name}.gpkg`);
      writePackage(file, { rect: pad(rect, ADDITIONS_MARGIN), srs, features: [{ name: 'object', columns: OBJECT_COLUMNS, geometry: 'POINT', rows }], meta: { format: ADDITIONS_FORMAT, version: String(ADDITIONS_VERSION), roads: fingerprint(o.roads) } });
      const bytes = await readFile(file);
      const sha256 = createHash('sha256').update(bytes).digest('hex');
      const asset = `${name}-${sha256.slice(0, 12)}.gpkg`;
      if (!existsSync(path.join(target, asset))) await rename(file, path.join(target, asset));
      done.push({ dataset: 'osm-additions', collection: ADDITIONS_COLLECTION, item: additionsItem(name), itemDate: date, asset, size: bytes.length, sha256, path: `${ADDITIONS_COLLECTION}/${asset}`, href: '', additions: { version: ADDITIONS_VERSION, rect: [rect.minE, rect.minN, rect.maxE, rect.maxN], tables: { object: featuresChecksum(rows) } } });
      const old = before.find((e) => e.collection === ADDITIONS_COLLECTION && e.item === additionsItem(name));
      log(`${name}: ${summary(cut)}, ${formatBytes(bytes.length)}, ${((performance.now() - t0) / 1000).toFixed(1)} s${old?.sha256 === sha256 ? ', unchanged' : ''}`);
    }
  } finally {
    await rm(tmp, { recursive: true, force: true });
    // also what was cut before an error
    if (done.length) {
      await replaceEntries(
        swisstopoDir,
        (current) => {
          recorded = done.filter((e) => o.isCurrent?.(e.item.slice(additionsItem('').length), current) ?? true);
          return recorded;
        },
        'osm-additions',
      );
      for (const e of done) if (!recorded.includes(e)) log(`${e.asset}: not recorded, its extract or swissTLM3D was replaced meanwhile; cut it again`);
    }
  }
  return recorded;
}

const percent = (part: number, all: number): string => `${all ? Math.round((part / all) * 100) : 0}%`;

/** The counts of a cut in words, for the log. */
function summary({ stats, roads }: Additions): string {
  const { crossing: c, 'street-lamp': l } = stats;
  const why = (d: KindStats['dropped']): string => [d['no-road'] ? `${d['no-road']} on no street` : '', d.tunnel ? `${d.tunnel} in a tunnel` : ''].filter(Boolean).join(', ');
  const left = (s: KindStats): string => (why(s.dropped) ? `; left out: ${why(s.dropped)}` : '');
  const all = Object.values(roads).reduce((a, r) => ({ stations: a.stations + r.stations, matched: a.matched + r.matched }), { stations: 0, matched: 0 });
  return `${c.kept} crossings (${percent(c.matched, c.kept)} with their road${left(c)}), ${l.kept} street lamps${why(l.dropped) ? ` (left out: ${why(l.dropped)})` : ''}, ${percent(all.matched, all.stations)} of the roads and paths matched`;
}

/** Cuts blocks of the Swiss grid out of their extracts (`osm-import cut`). */
export async function cutBlockAdditions(o: { swisstopoDir: string; blocks: readonly Block[]; roads: SourceFile; log: (line: string) => void }): Promise<ManifestEntry[]> {
  const manifest = await readManifest(o.swisstopoDir);
  const areas = o.blocks.flatMap((b): CutArea[] => {
    const extract = cutOf(manifest, b.id);
    if (!extract) {
      o.log(`${b.id}: no OpenStreetMap extract, not cut (npm run osm:import -- cut)`);
      return [];
    }
    const rect = blockRect(b);
    return [{ name: b.id, rect, read: async () => ({ map: new LocalMap(await readExtract(path.resolve(o.swisstopoDir, extract.path), frameBbox(LV95, rect, READ_MARGIN)), LV95), date: extract.itemDate }) }];
  });
  const roadsNow = (current: readonly ManifestEntry[]): boolean => {
    // the release that a build would read now, not only one that is still listed
    const [newest] = roadEntries(current);
    return newest?.path === o.roads.entry.path && newest.sha256 === o.roads.entry.sha256;
  };
  return cutAdditions({ ...o, areas, lv95: true, isCurrent: (block, current) => cutOf({ entries: [...current] }, block)?.sha256 === cutOf(manifest, block)?.sha256 && roadsNow(current) });
}
