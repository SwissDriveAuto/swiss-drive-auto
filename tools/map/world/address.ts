/**
 * The address layer of a world package (address-format.ts): per 1 km tile
 * the building addresses from the official directory of building addresses
 * (a national CSV published by swisstopo), and from swissTLM3D the road lines
 * with their street names and route numbers, the motorway exits and the
 * settlement areas. The viewer's location line reads it.
 *
 * The pure parts (route numbers, CSV fields, the tiles) are separate from the
 * file reading at the end, so tests use invented streets and numbers.
 */
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import type { Rect, Ring } from '../../lib/geometry.ts';
import { featuresInRect, parseGpkg, type Polyline3 } from '../geopackage.ts';
import { isNewRoad } from '../newer-roads.ts';
import { roadRowsInRect } from '../road-rows.ts';
import { clipPolyline } from '../roads.ts';
import type { RoadWidth } from '../../survey/format.ts';
import type { Origin } from '../terrain.ts';
import { firstZipEntryStream } from '../zip.ts';
import { ADDRESS_TILE_FORMAT, EXIT_KINDS, type AddressTileFile, type ExitKind } from './address-format.ts';
import { deltaEncode, NAV_CLASSES, type NavClass } from './nav-format.ts';
import { classifyNavRoad, clipRing, hasTables, OPTIONAL, ROADS, simplify, simplifyRing, streetsOfLines, type NavRoadAttributes } from './navmap.ts';

// ------------------------------------------------------------------ inputs

/** One building address: street, house number, "postcode locality", position (LV95). */
export interface RawAddress {
  street: string;
  number: string;
  place: string;
  e: number;
  n: number;
  /** The federal number of its building, where the directory has one. */
  egid?: number;
}

/** One road line: its graph class, street name, route number, municipality and points (E, N, H). */
export interface AddressRoad {
  cls: NavClass;
  name?: string;
  ref?: string;
  area?: string;
  points: Polyline3;
}

export interface RawExit {
  kind: ExitKind;
  number?: string;
  name?: string;
  e: number;
  n: number;
}

/** A settlement area (outer ring, LV95) with its name. */
export interface RawLocality {
  name: string;
  ring: Ring;
}

export interface AddressInput {
  addresses: readonly RawAddress[];
  roads: readonly AddressRoad[];
  exits: readonly RawExit[];
  localities: readonly RawLocality[];
}

// ------------------------------------------------------------------ pure parts

/** A route of swissTLM3D (`tlm_strassen_strassenroute`): its kind and number. */
export interface RouteRow {
  objektart: string;
  routennummer: string | null;
}

/**
 * The signed number of a road from its routes: the motorway or expressway
 * numbers (A2) and the European routes (E35), as "A2 · E35"; else the main
 * road numbers ("13"). The national road numbers (N2) are not signposted and
 * left out. Undefined when the road is on no numbered route.
 */
export function routeRef(routes: readonly RouteRow[]): string | undefined {
  const nums = (kinds: readonly string[]) => [...new Set(routes.filter((r) => kinds.includes(r.objektart) && r.routennummer && r.routennummer !== 'k_W').map((r) => r.routennummer!.trim()))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const motorway = [...nums(['HLS Bund', 'HLS Kanton']), ...nums(['Europastrasse'])];
  if (motorway.length) return motorway.join(' · ');
  const main = nums(['Hauptstrasse A', 'Hauptstrasse B', 'Hauptstrasse C']);
  return main.length ? main.join(' · ') : undefined;
}

/** Splits one line of a semicolon-separated file; fields may be quoted ("…", with "" for a quote). */
export function splitCsvLine(line: string, sep = ';'): string[] {
  const out: string[] = [];
  let i = 0;
  for (;;) {
    let field = '';
    if (line[i] === '"') {
      i++;
      for (;;) {
        const q = line.indexOf('"', i);
        if (q < 0) {
          field += line.slice(i);
          i = line.length;
          break;
        }
        field += line.slice(i, q);
        i = q + 1;
        if (line[i] === '"') {
          field += '"';
          i++;
        } else break;
      }
      const next = line.indexOf(sep, i);
      i = next < 0 ? line.length : next;
    } else {
      const next = line.indexOf(sep, i);
      field = line.slice(i, next < 0 ? line.length : next);
      i = next < 0 ? line.length : next;
    }
    out.push(field);
    if (i >= line.length) return out;
    i++; // the separator
  }
}

/** The columns of the address directory's CSV this layer reads. */
export const ADDRESS_COLUMNS = { street: 'STN_LABEL', number: 'ADR_NUMBER', place: 'ZIP_LABEL', status: 'ADR_STATUS', e: 'ADR_EASTING', n: 'ADR_NORTHING' } as const;

/**
 * A reader of the CSV's data lines from its header: the address of a line, or
 * undefined when it is not a built ("real") address with a position and a
 * number, or lies outside `rect`.
 */
export function addressParser(header: string, rect: Rect): (line: string) => RawAddress | undefined {
  const cols = splitCsvLine(header.replace(/^﻿/, ''));
  const at = Object.fromEntries(Object.entries(ADDRESS_COLUMNS).map(([k, name]) => [k, cols.indexOf(name)])) as Record<keyof typeof ADDRESS_COLUMNS, number>;
  const missing = Object.entries(at).filter(([, i]) => i < 0);
  if (missing.length) throw new Error(`address CSV: columns ${missing.map(([k]) => ADDRESS_COLUMNS[k as keyof typeof ADDRESS_COLUMNS]).join(', ')} missing`);
  const building = cols.indexOf('BDG_EGID');
  return (line) => {
    const f = splitCsvLine(line);
    const e = Number(f[at.e]);
    const n = Number(f[at.n]);
    if (!(e >= rect.minE && e <= rect.maxE && n >= rect.minN && n <= rect.maxN)) return undefined;
    const number = f[at.number]?.trim();
    if (f[at.status] !== 'real' || !number) return undefined;
    const egid = Number(f[building]);
    return { street: f[at.street]?.trim() ?? '', number, place: f[at.place]?.trim() ?? '', e, n, ...(egid > 0 ? { egid } : {}) };
  };
}

/** The tile grid: north-west corner (LV95) and tile side, m; tile (x, y) covers E originE + x·size …, N originN − y·size downwards. */
export interface AddressGrid {
  originE: number;
  originN: number;
  size: number;
}

/** Simplification of road lines and settlement rings, m. */
const ROAD_TOLERANCE = 1;
const LOCALITY_TOLERANCE = 5;

/**
 * The address tiles of an area: every input sorted into the tiles of `grid`
 * that overlap `area` (roads and settlement rings clipped to each tile), in
 * the world frame relative to each tile's corner, decimetres. Tiles without
 * anything are left out.
 */
export function buildAddressTiles(input: AddressInput, grid: AddressGrid, area: Rect, origin: Origin): Map<string, { x: number; y: number; tile: AddressTileFile }> {
  const out = new Map<string, { x: number; y: number; tile: AddressTileFile; ids: Map<string, number> }>();
  const tx = (e: number) => Math.floor((e - grid.originE) / grid.size);
  const ty = (n: number) => Math.floor((grid.originN - n) / grid.size);
  const rectOf = (x: number, y: number): Rect => ({ minE: grid.originE + x * grid.size, maxE: grid.originE + (x + 1) * grid.size, maxN: grid.originN - y * grid.size, minN: grid.originN - (y + 1) * grid.size });
  const [x0, x1, y0, y1] = [tx(area.minE), tx(area.maxE - 1e-6), ty(area.maxN - 1e-6), ty(area.minN)];
  const tile = (x: number, y: number) => {
    if (x < x0 || x > x1 || y < y0 || y > y1) return undefined;
    const k = `${x}_${y}`;
    let t = out.get(k);
    if (!t) {
      const r = rectOf(x, y);
      t = { x, y, ids: new Map(), tile: { format: ADDRESS_TILE_FORMAT, version: 1, x0: r.minE - origin.e0, z0: origin.n0 - r.maxN, names: [], addresses: [], roads: [], roadGeom: [], exits: [], localities: [] } };
      out.set(k, t);
    }
    return t;
  };
  const name = (t: NonNullable<ReturnType<typeof tile>>, s: string | undefined): number => {
    if (!s) return -1;
    let i = t.ids.get(s);
    if (i === undefined) {
      i = t.tile.names.push(s) - 1;
      t.ids.set(s, i);
    }
    return i;
  };
  // decimetres from the tile's north-west corner
  const dx = (t: AddressTileFile, e: number) => Math.round((e - origin.e0 - t.x0) * 10);
  const dz = (t: AddressTileFile, n: number) => Math.round((origin.n0 - n - t.z0) * 10);
  const inArea = (e: number, n: number) => e >= area.minE && e <= area.maxE && n >= area.minN && n <= area.maxN;

  for (const a of input.addresses) {
    if (!inArea(a.e, a.n)) continue;
    const t = tile(tx(a.e), ty(a.n));
    if (t) t.tile.addresses.push(dx(t.tile, a.e), dz(t.tile, a.n), name(t, a.street), name(t, a.number), name(t, a.place));
  }
  for (const x of input.exits) {
    if (!inArea(x.e, x.n)) continue;
    const t = tile(tx(x.e), ty(x.n));
    if (t) t.tile.exits.push(dx(t.tile, x.e), dz(t.tile, x.n), EXIT_KINDS.indexOf(x.kind), name(t, x.number), name(t, x.name));
  }
  for (const r of input.roads) {
    const s = simplify(r.points, 3, ROAD_TOLERANCE);
    if (s.length < 6) continue;
    let [minE, minN, maxE, maxN] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < s.length; i += 3) {
      minE = Math.min(minE, s[i]!);
      maxE = Math.max(maxE, s[i]!);
      minN = Math.min(minN, s[i + 1]!);
      maxN = Math.max(maxN, s[i + 1]!);
    }
    for (let y = ty(maxN); y <= ty(minN); y++)
      for (let x = tx(minE); x <= tx(maxE); x++) {
        const t = tile(x, y);
        if (!t) continue;
        for (const piece of clipPolyline(s, rectOf(x, y))) {
          const pts: number[] = [];
          for (let i = 0; i < piece.points.length; i += 3) {
            const px = dx(t.tile, piece.points[i]!);
            const pz = dz(t.tile, piece.points[i + 1]!);
            if (pts.length && pts[pts.length - 2] === px && pts[pts.length - 1] === pz) continue;
            pts.push(px, pz);
          }
          if (pts.length < 4) continue;
          t.tile.roads.push(NAV_CLASSES.indexOf(r.cls), name(t, r.name), name(t, r.ref), name(t, r.area), pts.length / 2);
          for (const v of deltaEncode(pts, 2)) t.tile.roadGeom.push(v);
        }
      }
  }
  for (const l of input.localities) {
    const ring = simplifyRing(l.ring, LOCALITY_TOLERANCE);
    if (!ring) continue;
    let [minE, minN, maxE, maxN] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [e, n] of ring) {
      minE = Math.min(minE, e);
      maxE = Math.max(maxE, e);
      minN = Math.min(minN, n);
      maxN = Math.max(maxN, n);
    }
    for (let y = ty(maxN); y <= ty(minN); y++)
      for (let x = tx(minE); x <= tx(maxE); x++) {
        const t = tile(x, y);
        if (!t) continue;
        const c = clipRing(ring, rectOf(x, y));
        if (c.length < 3) continue;
        const pts: number[] = [];
        for (const [e, n] of c) pts.push(dx(t.tile, e), dz(t.tile, n));
        t.tile.localities.push([name(t, l.name), ...deltaEncode(pts, 2)]);
      }
  }
  const result = new Map<string, { x: number; y: number; tile: AddressTileFile }>();
  for (const [k, t] of out) {
    const f = t.tile;
    if (f.addresses.length || f.roads.length || f.exits.length || f.localities.length) result.set(k, { x: t.x, y: t.y, tile: f });
  }
  return result;
}

// ------------------------------------------------------------------ reading the files

/** The built addresses in `rect` from the zipped CSV of the official directory of building addresses (streamed, about 5 s for the whole country). */
export async function readAddresses(zipFile: string, rect: Rect): Promise<RawAddress[]> {
  const out: RawAddress[] = [];
  let parse: ((line: string) => RawAddress | undefined) | undefined;
  let pending = '';
  for await (const raw of createInterface({ input: await firstZipEntryStream(zipFile), crlfDelay: Infinity })) {
    // a quoted field may hold a line break: join until the quotes are balanced
    const line = pending ? `${pending}\n${raw}` : raw;
    if ((line.match(/"/g)?.length ?? 0) % 2) {
      pending = line;
      continue;
    }
    pending = '';
    if (!parse) {
      parse = addressParser(line, rect);
      continue;
    }
    if (!line) continue;
    const a = parse(line);
    if (a) out.push(a);
  }
  return out;
}

/** Route kinds whose numbers `routeRef` uses. */
const NUMBERED_ROUTES = ['HLS Bund', 'HLS Kanton', 'Europastrasse', 'Hauptstrasse A', 'Hauptstrasse B', 'Hauptstrasse C'];

/**
 * The road lines in `rect` (those of the route graph) with their street name
 * (`strassenname`), municipality (from the official street,
 * `tlm_strassen_strassenname`) and route number (`tlm_strassen_strassenroute`
 * through its link table). Link tables a GeoPackage lacks are skipped.
 */
export function readAddressRoads(gpkg: string, rect: Rect, widths?: ReadonlyMap<string, RoadWidth>): AddressRoad[] {
  return addressRoadsOf(gpkg, roadRowsInRect(gpkg, ['uuid', 'objektart', 'belagsart', 'kunstbaute', 'richtungsgetrennt', 'kreisel', 'befahrbarkeit', 'verkehrsbeschraenkung', 'verkehrsbedeutung', 'strassenname', 'nummer'], rect, { ...OPTIONAL, ...(widths ? { widths } : {}) }));
}

/** `readAddressRoads` for road rows read already (with `uuid`, the graph's attributes, `strassenname` and `geom`). */
export function addressRoadsOf(gpkg: string, rows: readonly Record<string, unknown>[]): AddressRoad[] {
  const db = new DatabaseSync(gpkg, { readOnly: true });
  let streets: ReturnType<typeof streetsOfLines>;
  const routesOf = new Map<unknown, RouteRow[]>();
  try {
    const wanted = new Set(rows.map((r) => r.uuid));
    streets = streetsOfLines(db, new Set(rows.filter((r) => r.strassenname).map((r) => r.uuid)));
    if (hasTables(db, 'tlm_strassen_strassenroute', 'tlm_strassen_strassenroute_strasse')) {
      const routes = new Map<unknown, RouteRow>();
      for (const r of db.prepare('SELECT uuid, objektart, routennummer FROM tlm_strassen_strassenroute').iterate() as Iterable<Record<string, unknown>>)
        if (NUMBERED_ROUTES.includes(String(r.objektart))) routes.set(r.uuid, { objektart: String(r.objektart), routennummer: typeof r.routennummer === 'string' ? r.routennummer : null });
      for (const l of db.prepare('SELECT tlm_strasse_uuid AS a, tlm_strassenroute_uuid AS b FROM tlm_strassen_strassenroute_strasse').iterate() as Iterable<Record<string, unknown>>) {
        const route = wanted.has(l.a) ? routes.get(l.b) : undefined;
        if (!route) continue;
        const list = routesOf.get(l.a);
        if (list) list.push(route);
        else routesOf.set(l.a, [route]);
      }
    }
  } finally {
    db.close();
  }
  const out: AddressRoad[] = [];
  for (const row of rows) {
    const c = classifyNavRoad(row as unknown as NavRoadAttributes);
    if (!c || !(row.geom instanceof Uint8Array)) continue;
    const name = typeof row.strassenname === 'string' && row.strassenname.trim() ? row.strassenname.trim() : undefined;
    // (a road that comes from OpenStreetMap has its number with it)
    const ref = routeRef(routesOf.get(row.uuid) ?? []) ?? (isNewRoad(String(row.uuid)) && typeof row.nummer === 'string' ? row.nummer : undefined);
    const area = streets.get(row.uuid)?.area;
    for (const points of parseGpkg(row.geom).lines) out.push({ cls: c.cls, ...(name ? { name } : {}), ...(ref ? { ref } : {}), ...(area ? { area } : {}), points });
  }
  return out;
}

const EXIT_KIND_OF: Readonly<Record<string, ExitKind>> = { Ausfahrt: 'exit', 'Ein- und Ausfahrt': 'exit', Verzweigung: 'junction' };
/** A value swissTLM3D uses for "no value". */
const clean = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() && v !== 'k_W' ? v.trim() : undefined);

/** The motorway exits and junctions in `rect` (`tlm_strassen_aus_einfahrt`; entries, which have no name, are left out). */
export function readExits(gpkg: string, rect: Rect): RawExit[] {
  const out: RawExit[] = [];
  for (const row of featuresInRect(gpkg, 'tlm_strassen_aus_einfahrt', ['objektart', 'name', 'nummer'], rect, 'geom', OPTIONAL)) {
    const kind = EXIT_KIND_OF[String(row.objektart)];
    const number = clean(row.nummer);
    const name = clean(row.name);
    if (!kind || (!number && !name) || !(row.geom instanceof Uint8Array)) continue;
    const p = parseGpkg(row.geom).points[0];
    if (p) out.push({ kind, ...(number ? { number } : {}), ...(name ? { name } : {}), e: p[0], n: p[1] });
  }
  return out;
}

/** The settlement areas in `rect` (`tlm_namen_siedlungsname`, villages and their parts: Ort, Ortsteil). */
export function readLocalities(gpkg: string, rect: Rect): RawLocality[] {
  const out: RawLocality[] = [];
  for (const row of featuresInRect(gpkg, 'tlm_namen_siedlungsname', ['objektart', 'name'], rect, 'geom', OPTIONAL)) {
    const name = clean(row.name);
    if (!name || (row.objektart !== 'Ort' && row.objektart !== 'Ortsteil') || !(row.geom instanceof Uint8Array)) continue;
    for (const polygon of parseGpkg(row.geom).polygons) if (polygon[0]) out.push({ name, ring: polygon[0] });
  }
  return out;
}
