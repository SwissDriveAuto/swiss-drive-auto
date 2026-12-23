/**
 * OpenStreetMap elements in the local metric frame: areas from closed ways
 * and multipolygon relations, and the land cover, traffic areas, railways,
 * streams, places and addresses in the terms of swissTLM3D (the map build
 * reads those; see tools/map/README.md).
 */
import type { Polygon, Rect, Ring } from '../lib/geometry.ts';
import type { Converter } from '../lib/crs.ts';
import type { OsmExtract, OsmRelation, OsmWay, Tags } from './pbf.ts';

export interface AreaFeature {
  /** `w<id>` or `r<id>`. */
  id: string;
  tags: Tags;
  polygons: Polygon[];
}

/** A row of a GeoPackage table: its attributes and at most one kind of geometry. */
export interface Row {
  values: Record<string, string | null>;
  polygons?: Polygon[];
  /** Flat [E, N, H, …]. */
  line?: number[];
  point?: [number, number];
  /** A road raised towards a bridge: it is carried like one, but no deck of its own. */
  ramp?: boolean;
  /** What runs over what: a bridge crosses over the lines of a lower layer. */
  layer?: number;
  /** How cars use a road of the open data: `covered` when it is mapped as a passage or under a roof, `public` on a street open to all, else `service`. None on ways for walkers. */
  pass?: 'covered' | 'public' | 'service';
}

/** Table name to rows. */
export type Tables = Record<string, Row[]>;

type P = readonly [number, number];

/** The layer of a road or a railway: the mapped one, else 1 for a bridge and −1 for a tunnel. */
export const layerOf = (t: Tags): number => Number.parseInt(t.layer ?? '', 10) || (t.bridge && t.bridge !== 'no' ? 1 : t.tunnel && t.tunnel !== 'no' ? -1 : 0);

export const signedArea = (r: readonly P[]): number => {
  let a = 0;
  const o = r[0] ?? [0, 0];
  for (let i = 0; i < r.length; i++) {
    const p = r[i]!;
    const q = r[(i + 1) % r.length]!;
    a += (p[0] - o[0]) * (q[1] - o[1]) - (q[0] - o[0]) * (p[1] - o[1]);
  }
  return a / 2;
};

export const inRing = (p: P, r: readonly P[]): boolean => {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!;
    const b = r[j]!;
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
};

/** Joins ways end to end into closed rings of node ids; what does not close is left out. */
export function joinRings(ways: readonly (readonly number[])[]): number[][] {
  const open = ways.filter((w) => w.length > 1).map((w) => [...w]);
  const out: number[][] = [];
  while (open.length) {
    const ring = open.pop()!;
    while (ring[0] !== ring[ring.length - 1]) {
      const end = ring[ring.length - 1]!;
      const i = open.findIndex((w) => w[0] === end || w[w.length - 1] === end);
      if (i < 0) break;
      const [next] = open.splice(i, 1) as [number[]];
      if (next[0] !== end) next.reverse();
      ring.push(...next.slice(1));
    }
    if (ring.length >= 4 && ring[0] === ring[ring.length - 1]) out.push(ring);
  }
  return out;
}

export class LocalMap {
  readonly osm: OsmExtract;
  readonly grid: Converter;
  private readonly local = new Map<number, [number, number]>();

  constructor(osm: OsmExtract, grid: Converter) {
    this.osm = osm;
    this.grid = grid;
  }

  /** A node's position in the frame, or undefined when the extract lacks it (cut at the country's border). */
  at(node: number): [number, number] | undefined {
    let p = this.local.get(node);
    if (p) return p;
    const g = this.osm.positions.get(node);
    if (!g) return undefined;
    p = this.project(g);
    this.local.set(node, p);
    return p;
  }

  project([lon, lat]: P): [number, number] {
    const { e, n } = this.grid.fromWgs84({ lon, lat });
    return [e, n];
  }

  points(refs: readonly number[]): [number, number][] {
    return refs.flatMap((r) => {
      const p = this.at(r);
      return p ? [p] : [];
    });
  }

  polygonsOf(el: OsmWay | OsmRelation): Polygon[] {
    if ('refs' in el) {
      const r = el.refs;
      if (r.length < 4 || r[0] !== r[r.length - 1]) return [];
      const ring = this.points(r);
      return ring.length === r.length ? [[ring]] : [];
    }
    const rings = (inner: boolean): Ring[] => {
      const ways = el.members.filter((m) => m.type === 'way' && (m.role === 'inner') === inner).flatMap((m) => this.osm.ways.get(m.ref) ?? []);
      return joinRings(ways.map((w) => w.refs))
        .map((r) => this.points(r))
        .filter((r) => r.length >= 4);
    };
    const out: Polygon[] = rings(false).map((r) => [r]);
    for (const hole of rings(true)) out.find((p) => inRing(hole[0]!, p[0]!))?.push(hole);
    return out;
  }

  /** The areas whose tags pass: closed ways and multipolygon relations. */
  *areas(pass: (t: Tags) => boolean): Generator<AreaFeature> {
    for (const w of this.osm.ways.values()) if (pass(w.tags)) yield { id: `w${w.id}`, tags: w.tags, polygons: this.polygonsOf(w) };
    for (const r of this.osm.relations) if (pass(r.tags)) yield { id: `r${r.id}`, tags: r.tags, polygons: this.polygonsOf(r) };
  }
}

/** The land cover class (`tlm_bb_bodenbedeckung.objektart`) of an area, or undefined. */
export function landCover(t: Tags): string | undefined {
  if (t.amenity === 'fountain' || t.water === 'fountain') return undefined;
  if (t.natural === 'water' || t.landuse === 'reservoir' || t.landuse === 'basin' || t.waterway === 'riverbank') {
    if (t.intermittent === 'yes') return undefined;
    return t.water === 'river' || t.waterway === 'riverbank' ? 'Fliessgewaesser' : 'Stehende Gewaesser';
  }
  if (t.natural === 'wood' || t.landuse === 'forest') return 'Wald';
  if (t.natural === 'scrub') return 'Gebueschwald';
  if (t.landuse === 'orchard') return 'Wald offen';
  if (t.natural === 'wetland') return 'Feuchtgebiet';
  if (t.natural === 'bare_rock') return 'Fels';
  if (t.natural === 'scree' || t.natural === 'shingle') return 'Lockergestein';
  if (t.natural === 'glacier') return 'Gletscher';
  return undefined;
}

/** The table and class of a hard or bare area, or undefined. */
export function trafficArea(t: Tags): [string, string] | undefined {
  if (t.amenity === 'parking' && (!t.parking || t.parking === 'surface') && !t.building) return ['tlm_areale_verkehrsareal', 'Oeffentliches Parkplatzareal'];
  if ((t.highway && t.area === 'yes') || t['area:highway'] || t.place === 'square') return ['tlm_areale_verkehrsareal', 'Verkehrsflaeche'];
  if (t.amenity === 'fuel' && !t.building) return ['tlm_areale_verkehrsareal', 'Privates Fahrareal'];
  if (t.landuse === 'railway') return ['tlm_areale_verkehrsareal', 'Gleisareal'];
  if (t.landuse === 'quarry') return ['tlm_areale_nutzungsareal', 'Abbauareal'];
  if (t.landuse === 'landfill') return ['tlm_areale_nutzungsareal', 'Deponieareal'];
  if (t.aeroway === 'apron') return ['tlm_bauten_verkehrsbaute_ply', 'Rollfeld Hartbelag'];
  if (t.railway === 'platform' || t.public_transport === 'platform') return ['tlm_bauten_verkehrsbaute_ply', 'Perron'];
  return undefined;
}

/** A strip `width` wide along a line, one quadrilateral per segment, lengthened by half the width at the joints. */
export function strips(pts: readonly P[], width: number): Polygon[] {
  const out: Polygon[] = [];
  const h = width / 2;
  for (let i = 0; i + 1 < pts.length; i++) {
    const [a, b] = [pts[i]!, pts[i + 1]!];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 1e-6) continue;
    const ue = ((b[0] - a[0]) / l) * h;
    const un = ((b[1] - a[1]) / l) * h;
    const c: Ring = [
      [a[0] - ue - un, a[1] - un + ue],
      [b[0] + ue - un, b[1] + un + ue],
      [b[0] + ue + un, b[1] + un - ue],
      [a[0] - ue + un, a[1] - un - ue],
    ];
    out.push([[...c, c[0]!]]);
  }
  return out;
}

/** The population class of swissTLM3D (`einwohnerkategorie`); without a number, by the kind of place. */
export function populationClass(t: Tags): string {
  const typical: Record<string, number> = { city: 100000, town: 20000, village: 1500, suburb: 2000 };
  const n = Number((t.population ?? '').replace(/[^\d]/g, '')) || (typical[t.place ?? ''] ?? 50);
  const steps: [number, string][] = [
    [100000, '>= 100000'],
    [50000, "50'000 bis 99'999"],
    [10000, "10'000 bis 49'999"],
    [2000, "2'000 bis 9'999"],
    [1000, "1'000 bis 1'999"],
    [100, '100 bis 999'],
    [50, '50 bis 99'],
    [20, '20 bis 49'],
  ];
  return steps.find(([min]) => n >= min)?.[1] ?? '< 20';
}

const PLACE_KIND: Readonly<Record<string, string>> = { city: 'Ort', town: 'Ort', village: 'Ort', hamlet: 'Ort', suburb: 'Ortsteil', quarter: 'Ortsteil', neighbourhood: 'Quartierteil', locality: 'Flurname' };
const STREAMS = new Set(['river', 'stream', 'canal', 'ditch', 'drain']);
const RAILS = new Set(['rail', 'light_rail', 'narrow_gauge', 'tram']);
const PAVED_LINE: Readonly<Record<string, number>> = { runway: 45, taxiway: 15, taxilane: 12 };
/** Smallest water area drawn without a kind of its own, m². */
const SMALLEST_POND = 150;
/** Trees along a mapped row stand this far apart, m. */
const ROW_SPACING = 8;

const metres = (v: string | undefined): number | undefined => {
  const n = Number.parseFloat(v ?? '');
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

/** Everything but roads and buildings, as swissTLM3D tables. */
export function landTables(map: LocalMap): Tables {
  const tables: Tables = Object.fromEntries(
    [
      'tlm_bb_bodenbedeckung',
      'tlm_areale_verkehrsareal',
      'tlm_areale_nutzungsareal',
      'tlm_bauten_verkehrsbaute_ply',
      'tlm_gewaesser_fliessgewaesser',
      'tlm_oev_eisenbahn',
      'tlm_oev_haltestelle',
      'tlm_bb_einzelbaum',
      'tlm_namen_siedlungsname_zentrum',
      'tlm_namen_siedlungsname',
      'tlm_strassen_aus_einfahrt',
    ].map((t) => [t, []]),
  );
  const put = (table: string, row: Row): void => void tables[table]!.push(row);
  // small basins without a kind are the fountains of a square, not ponds
  const basin = (a: AreaFeature): boolean => a.tags.natural === 'water' && !a.tags.water && a.polygons.reduce((s, p) => s + Math.abs(signedArea(p[0]!)), 0) < SMALLEST_POND;
  for (const a of map.areas((t) => !!landCover(t))) if (a.polygons.length && !basin(a)) put('tlm_bb_bodenbedeckung', { values: { objektart: landCover(a.tags)! }, polygons: a.polygons });
  for (const a of map.areas((t) => !!trafficArea(t))) {
    const [table, cls] = trafficArea(a.tags)!;
    if (a.polygons.length) put(table, { values: { objektart: cls }, polygons: a.polygons });
  }
  for (const a of map.areas((t) => t.boundary === 'administrative' && t.admin_level === '8' && !!t.name)) if (a.polygons.length) put('tlm_namen_siedlungsname', { values: { objektart: 'Ort', name: a.tags.name! }, polygons: a.polygons });

  for (const w of map.osm.ways.values()) {
    const t = w.tags;
    const rail = RAILS.has(t.railway ?? '');
    const stream = STREAMS.has(t.waterway ?? '');
    const paved = t.surface === 'grass' ? undefined : PAVED_LINE[t.aeroway ?? ''];
    if (!rail && !stream && !paved && t.natural !== 'tree_row') continue;
    const pts = map.points(w.refs);
    if (pts.length < 2) continue;
    const line = pts.flatMap(([e, n]) => [e, n, 0]);
    if (stream) put('tlm_gewaesser_fliessgewaesser', { values: { objektart: 'Fliessgewaesser', verlauf: t.tunnel ? 'Unterirdisch' : 'Oberirdisch', name: t.name ?? null }, line });
    if (rail) {
      put('tlm_oev_eisenbahn', { values: { kunstbaute: t.tunnel ? 'Tunnel' : t.bridge ? 'Bruecke' : 'Keine', ausser_betrieb: 'Falsch' }, line, layer: layerOf(t) });
      if (!t.tunnel && !t.bridge) for (const p of strips(pts, t.railway === 'tram' ? 3 : 4.5)) put('tlm_areale_verkehrsareal', { values: { objektart: 'Gleisareal' }, polygons: [p] });
    }
    if (paved) for (const p of strips(pts, metres(t.width) ?? paved)) put('tlm_bauten_verkehrsbaute_ply', { values: { objektart: t.aeroway === 'runway' ? 'Hartbelagpiste' : 'Rollfeld Hartbelag' }, polygons: [p] });
    if (t.natural === 'tree_row') {
      let next = 0;
      for (let i = 0; i + 1 < pts.length; i++) {
        const [a, b] = [pts[i]!, pts[i + 1]!];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (; next <= l && l > 0; next += ROW_SPACING) put('tlm_bb_einzelbaum', { values: { objektart: 'Einzelbaum' }, point: [a[0] + ((b[0] - a[0]) * next) / l, a[1] + ((b[1] - a[1]) * next) / l] });
        next -= l;
      }
    }
  }

  const stops: { name: string; kind: string; p: [number, number] }[] = [];
  for (const x of map.osm.nodes) {
    const t = x.tags;
    const p = map.project([x.lon, x.lat]);
    if (t.natural === 'tree') put('tlm_bb_einzelbaum', { values: { objektart: 'Einzelbaum' }, point: p });
    const place = PLACE_KIND[t.place ?? ''];
    if (place && t.name) put('tlm_namen_siedlungsname_zentrum', { values: { objektart: place, name: t.name, einwohnerkategorie: populationClass(t) }, point: p });
    if (t.highway === 'motorway_junction') put('tlm_strassen_aus_einfahrt', { values: { objektart: 'Ausfahrt', name: t.name ?? null, nummer: t.ref ?? null }, point: p });
    const kind = t.railway === 'station' || t.railway === 'halt' ? 'Haltestelle Bahn' : t.railway === 'tram_stop' || t.highway === 'bus_stop' ? 'Haltestelle Bus' : undefined;
    // the two directions of a stop are one place
    if (kind && t.name && !stops.some((s) => s.name === t.name && s.kind === kind && Math.hypot(s.p[0] - p[0], s.p[1] - p[1]) < 150)) stops.push({ name: t.name, kind, p });
  }
  for (const s of stops) put('tlm_oev_haltestelle', { values: { objektart: s.kind, name: s.name }, point: s.p });
  return tables;
}

export interface Address {
  street: string;
  number: string;
  place: string;
  e: number;
  n: number;
}

/** Every numbered address: of nodes, and of buildings and other areas at their middle. Without a town of its own it takes the municipality's. */
export function addresses(map: LocalMap, municipality: (p: P) => string | undefined): Address[] {
  const out: Address[] = [];
  const add = (t: Tags, p: P): void => {
    const town = t['addr:city'] ?? municipality(p) ?? '';
    out.push({ street: t['addr:street'] ?? t['addr:place'] ?? '', number: t['addr:housenumber']!, place: [t['addr:postcode'], town].filter(Boolean).join(' '), e: p[0], n: p[1] });
  };
  for (const x of map.osm.nodes) if (x.tags['addr:housenumber']) add(x.tags, map.project([x.lon, x.lat]));
  for (const a of map.areas((t) => !!t['addr:housenumber'])) {
    const ring = a.polygons[0]?.[0];
    if (ring) add(a.tags, [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length]);
  }
  return out;
}

/** A lookup of the municipality (`tlm_namen_siedlungsname`) at a point. */
export function municipalities(tables: Tables): (p: P) => string | undefined {
  const list = (tables.tlm_namen_siedlungsname ?? []).map((r) => ({ name: r.values.name!, polygons: r.polygons! }));
  return (p) => list.find((m) => m.polygons.some((poly) => inRing(p, poly[0]!) && !poly.slice(1).some((h) => inRing(p, h))))?.name;
}

/** Rings from `maskRings` as polygons: every outline with the holes that lie in it. */
export function maskPolygons(rings: readonly Ring[]): Polygon[] {
  // outlines run clockwise, holes the other way
  const out: Polygon[] = rings.filter((r) => signedArea(r) < 0).map((r) => [r]);
  const bySize = [...out].sort((a, b) => Math.abs(signedArea(a[0]!)) - Math.abs(signedArea(b[0]!)));
  for (const hole of rings.filter((r) => signedArea(r) > 0)) {
    const mid: P = [(hole[0]![0] + hole[1]![0]) / 2, (hole[0]![1] + hole[1]![1]) / 2];
    bySize.find((p) => inRing(mid, p[0]!))?.push(hole);
  }
  return out;
}

/**
 * The outlines of a 0/1 mask (row 0 north) as closed rings in metres, holes
 * included (fill them even–odd). Corners are cut off half-way so the pixels
 * do not show; points on the mask's border stay, so neighbouring masks meet.
 */
export function maskRings(mask: Uint8Array, size: number, rect: Rect): Ring[] {
  const at = (c: number, r: number): number => (c < 0 || r < 0 || c >= size || r >= size ? 0 : mask[r * size + c]!);
  const next = new Map<number, number[]>();
  const edge = (c0: number, r0: number, c1: number, r1: number): void => {
    const from = r0 * (size + 1) + c0;
    const list = next.get(from) ?? [];
    list.push(r1 * (size + 1) + c1);
    next.set(from, list);
  };
  for (let r = 0; r < size; r++)
    for (let c = 0; c < size; c++) {
      if (!at(c, r)) continue;
      if (!at(c, r - 1)) edge(c, r, c + 1, r);
      if (!at(c + 1, r)) edge(c + 1, r, c + 1, r + 1);
      if (!at(c, r + 1)) edge(c + 1, r + 1, c, r + 1);
      if (!at(c - 1, r)) edge(c, r + 1, c, r);
    }
  const step = (rect.maxE - rect.minE) / size;
  const out: Ring[] = [];
  for (const [start, list] of next)
    while (list.length) {
      const keys = [start];
      for (let k = list.pop()!; k !== start; k = next.get(k)!.pop()!) keys.push(k);
      const cells = keys.map((k) => [k % (size + 1), Math.floor(k / (size + 1))] as const);
      const ring: Ring = [];
      const put = (c: number, r: number): void => void ring.push([rect.minE + c * step, rect.maxN - r * step]);
      cells.forEach(([c, r], i) => {
        const a = cells[(i + cells.length - 1) % cells.length]!;
        const b = cells[(i + 1) % cells.length]!;
        if ((a[0] === c && b[0] === c) || (a[1] === r && b[1] === r)) return;
        if (c === 0 || r === 0 || c === size || r === size) return put(c, r);
        put(c + (a[0] - c) / 2, r + (a[1] - r) / 2);
        put(c + (b[0] - c) / 2, r + (b[1] - r) / 2);
      });
      ring.push(ring[0]!);
      out.push(ring);
    }
  return out;
}
