/**
 * OpenStreetMap roads as swissTLM3D road lines: class, surface, direction and
 * structure per line, cut where roads meet, with heights of their own.
 *
 * OpenStreetMap has no heights, only which road runs over which. Each node
 * gets an offset from the ground: a bridge over a road or railway is raised
 * to clear it, a tunnel is lowered, and the offset fades out along the
 * connected roads at a drivable grade (the ramps). Raised lines are carried
 * like bridges; a bridge's deck spans evenly between its ends.
 */
import { STRUCTURE_REACH } from '../map/road-heights.ts';
import { tubeSection } from '../map/tunnels.ts';
import { carriagewayShifts, shiftPoints, type CarriagewayShift } from '../map/road-shift.ts';
import { classifyRoad, type RoadAttributes, type RoadLine } from '../map/roads.ts';
import { isStreet, pavementAreas, type BuiltShare, type StreetAttributes } from '../map/pavements.ts';
import { layerOf, type LocalMap, type Row, type Tables } from './features.ts';
import type { Tags } from './pbf.ts';

type P = readonly [number, number];

const UNPAVED = new Set(['unpaved', 'gravel', 'ground', 'dirt', 'earth', 'grass', 'compacted', 'fine_gravel', 'sand', 'mud', 'pebblestone', 'woodchips']);
const LINKS = new Set(['trunk_link', 'primary_link', 'secondary_link', 'tertiary_link']);
/** Ways along a road that the road's own ribbon covers already. */
const ROADSIDE = new Set(['sidewalk', 'crossing', 'access_aisle', 'traffic_island']);
const MINOR = new Set(['service', 'footway', 'path', 'cycleway', 'pedestrian', 'steps', 'track', 'bridleway']);

export interface RoadClass {
  objektart: string;
  foot: boolean;
  main?: 'Durchgangsstrasse' | 'Verbindungsstrasse';
}

const isRoundabout = (t: Tags): boolean => t.junction === 'roundabout' || t.junction === 'circular';
export const isOneWay = (t: Tags): boolean => t.oneway === 'yes' || t.oneway === '-1' || t.oneway === 'true' || isRoundabout(t) || (t.highway === 'motorway' && t.oneway !== 'no');

/** Whether a road is mapped as a passage through a building or as under a roof. */
const isCovered = (t: Tags): boolean => t.tunnel === 'building_passage' || (!!t.covered && t.covered !== 'no');

/** The swissTLM3D class of a highway, or undefined when it is not drawn. */
export function roadClass(t: Tags): RoadClass | undefined {
  const lanes = Number.parseInt(t.lanes ?? '', 10) || 0;
  const oneWay = isOneWay(t);
  if (t.area === 'yes' || t.indoor === 'yes' || ROADSIDE.has(t.footway ?? '') || ROADSIDE.has(t.path ?? '')) return undefined;
  if (LINKS.has(t.highway ?? '')) return { objektart: 'Verbindung', foot: false };
  const wide = lanes >= (oneWay ? 3 : 4);
  switch (t.highway) {
    case 'motorway':
      return { objektart: 'Autobahn', foot: false, main: 'Durchgangsstrasse' };
    case 'motorway_link':
      return { objektart: 'Ausfahrt', foot: false };
    case 'trunk':
    case 'primary':
      return { objektart: wide ? '10m Strasse' : lanes === 1 ? '4m Strasse' : oneWay ? '6m Strasse' : '8m Strasse', foot: false, main: 'Durchgangsstrasse' };
    case 'secondary':
    case 'tertiary':
      return { objektart: wide ? '10m Strasse' : oneWay && lanes < 2 ? '4m Strasse' : '6m Strasse', foot: false, main: 'Verbindungsstrasse' };
    case 'residential':
    case 'unclassified':
    case 'living_street':
    case 'road':
      return { objektart: lanes >= 3 ? '6m Strasse' : '4m Strasse', foot: false };
    case 'service':
      return { objektart: t.service === 'alley' || t.service === 'driveway' ? '3m Strasse' : 'Zufahrt', foot: false };
    case 'track':
      return { objektart: '3m Strasse', foot: false };
    case 'pedestrian':
      return { objektart: '4m Strasse', foot: true };
    case 'cycleway':
      return { objektart: '2m Weg', foot: true };
    case 'footway':
    case 'path':
    case 'bridleway':
    case 'steps':
      return { objektart: UNPAVED.has(t.surface ?? '') || t.highway === 'steps' ? '1m Weg' : '2m Weg', foot: true };
    default:
      return undefined;
  }
}

interface Segment {
  id: string;
  tags: Tags;
  cls: RoadClass;
  first: number;
  last: number;
  refs: number[];
  pts: [number, number][];
  length: number;
  bridge: boolean;
  tunnel: boolean;
  layer: number;
}

/** Free height kept over what a bridge crosses, deck included, m. */
export const CLEARANCE = { road: 5.5, rail: 6.5, foot: 3.5 };
/**
 * A tunnel's roadway lies this far under the ground, m: the tube of a two-lane road, the 2 m over its roof
 * from which the build takes it as covered (tunnel-portals.ts; else the ground above is cut open), and a little more.
 */
export const TUNNEL_DEPTH = tubeSection(7, 0.45).height + 2.3;
const GRADE = { road: 0.06, foot: 0.12 };
/** Lines raised more than this are carried at their own heights, m. */
const CARRY_FROM = 0.2;
/** Spacing of the points on a ramp, and on the roads near a bridge or a tunnel, m. */
const RAMP_STEP = 10;

const distance = (a: P, b: P): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Where segments a–b and c–d cross, as the share along a–b; undefined when they do not. */
export function crossing(a: P, b: P, c: P, d: P): number | undefined {
  const re = b[0] - a[0];
  const rn = b[1] - a[1];
  const se = d[0] - c[0];
  const sn = d[1] - c[1];
  const den = re * sn - rn * se;
  if (Math.abs(den) < 1e-9) return undefined;
  const t = ((c[0] - a[0]) * sn - (c[1] - a[1]) * se) / den;
  const u = ((c[0] - a[0]) * rn - (c[1] - a[1]) * re) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : undefined;
}

/** The drawn roads, cut at every node they share. */
function segments(map: LocalMap): Segment[] {
  const ways = [...map.osm.ways.values()].flatMap((w) => {
    const cls = w.tags.highway ? roadClass(w.tags) : undefined;
    const tunnel = !!w.tags.tunnel && w.tags.tunnel !== 'no' && w.tags.tunnel !== 'building_passage';
    // underpasses on foot and garage entries would only open the ground in the street above them
    if (!cls || (tunnel && MINOR.has(w.tags.highway!)) || w.refs.some((r) => !map.at(r))) return [];
    return [{ w, cls, tunnel }];
  });
  const uses = new Map<number, number>();
  for (const { w } of ways) for (const r of w.refs) uses.set(r, (uses.get(r) ?? 0) + 1);
  const out: Segment[] = [];
  for (const { w, cls, tunnel } of ways) {
    const all = w.tags.oneway === '-1' ? [...w.refs].reverse() : w.refs;
    let from = 0;
    for (let i = 1; i < all.length; i++) {
      if (i < all.length - 1 && uses.get(all[i]!)! < 2) continue;
      const refs = all.slice(from, i + 1);
      from = i;
      const pts = refs.map((r) => map.at(r)!);
      const length = pts.reduce((s, p, k) => (k ? s + distance(p, pts[k - 1]!) : 0), 0);
      if (length < 0.05) continue;
      out.push({ id: `w${w.id}-${out.length}`, tags: w.tags, cls, refs, first: refs[0]!, last: refs[refs.length - 1]!, pts, length, bridge: !!w.tags.bridge && w.tags.bridge !== 'no', tunnel, layer: tunnel || w.tags.bridge ? layerOf(w.tags) : Number.parseInt(w.tags.layer ?? '', 10) || 0 });
    }
  }
  return out;
}

/** Spreads offsets along the connected roads, less by the grade times the distance; the largest wins. */
function spread(segs: readonly Segment[], sources: ReadonlyMap<number, number>): Map<number, number> {
  const links = new Map<number, { to: number; drop: number }[]>();
  const link = (a: number, b: number, drop: number): void => {
    const l = links.get(a) ?? [];
    l.push({ to: b, drop });
    links.set(a, l);
  };
  for (const s of segs) {
    const drop = s.length * (s.cls.foot ? GRADE.foot : GRADE.road);
    link(s.first, s.last, drop);
    link(s.last, s.first, drop);
  }
  const out = new Map(sources);
  const queue = [...sources.keys()];
  for (let i = 0; i < queue.length; i++) {
    const v = out.get(queue[i]!)!;
    for (const l of links.get(queue[i]!) ?? []) {
      const w = v - l.drop;
      if (w <= (out.get(l.to) ?? 0) + 1e-6) continue;
      out.set(l.to, w);
      queue.push(l.to);
    }
  }
  return out;
}

/**
 * The heights of the nodes of bridges or of tunnels: `start` where one ends
 * (`landed`, or nothing goes on), and even by the length in between, but no
 * higher than `most`.
 */
function evenHeights(lines: readonly Segment[], landed: ReadonlySet<number>, start: (n: number, p: P) => number, most: (p: P) => number = () => Infinity): Map<number, number> {
  const nodes = new Map<number, { z: number; most: number; near: { to: number; w: number }[] }>();
  const at = (n: number, p: P) => {
    let d = nodes.get(n);
    if (!d) nodes.set(n, (d = { z: start(n, p), most: most(p), near: [] }));
    return d;
  };
  for (const s of lines) {
    at(s.first, s.pts[0]!).near.push({ to: s.last, w: 1 / s.length });
    at(s.last, s.pts[s.pts.length - 1]!).near.push({ to: s.first, w: 1 / s.length });
  }
  const free = [...nodes].filter(([n, d]) => !landed.has(n) && d.near.length > 1).map(([, d]) => d);
  for (let pass = 0; pass < 400; pass++)
    for (const d of free) d.z = Math.min(d.most, d.near.reduce((s, x) => s + x.w * nodes.get(x.to)!.z, 0) / d.near.reduce((s, x) => s + x.w, 0));
  return new Map([...nodes].map(([n, d]) => [n, d.z]));
}

/** The nodes where a bridge or a tunnel meets a road that is none. */
const landedOf = (segs: readonly Segment[], kind: 'bridge' | 'tunnel'): Set<number> => new Set(segs.filter((s) => !s[kind]).flatMap((s) => [s.first, s.last]));

/** How much the ends of each bridge must rise so it clears what it crosses. */
function bridgeRise(map: LocalMap, segs: readonly Segment[], decks: ReadonlyMap<number, number>, ground: (p: P) => number): Map<number, number> {
  const CELL = 100;
  interface Below {
    a: P;
    b: P;
    layer: number;
    clear: number;
    refs: readonly number[];
  }
  const grid = new Map<string, Below[]>();
  const cells = function* (a: P, b: P): Generator<string> {
    for (let x = Math.floor(Math.min(a[0], b[0]) / CELL); x <= Math.floor(Math.max(a[0], b[0]) / CELL); x++) for (let y = Math.floor(Math.min(a[1], b[1]) / CELL); y <= Math.floor(Math.max(a[1], b[1]) / CELL); y++) yield `${x},${y}`;
  };
  const index = (pts: readonly P[], layer: number, clear: number, refs: readonly number[]): void => {
    for (let i = 0; i + 1 < pts.length; i++)
      for (const k of cells(pts[i]!, pts[i + 1]!)) {
        const l = grid.get(k) ?? [];
        l.push({ a: pts[i]!, b: pts[i + 1]!, layer, clear, refs });
        grid.set(k, l);
      }
  };
  for (const s of segs) if (!s.tunnel) index(s.pts, s.layer, s.cls.foot ? CLEARANCE.foot : CLEARANCE.road, s.refs);
  for (const w of map.osm.ways.values()) if ((w.tags.railway === 'rail' || w.tags.railway === 'tram') && !w.tags.tunnel) index(map.points(w.refs), layerOf(w.tags), CLEARANCE.rail, w.refs);
  const rise = new Map<number, number>();
  for (const s of segs) {
    if (!s.bridge) continue;
    const [z0, z1] = [decks.get(s.first)!, decks.get(s.last)!];
    let need = 0;
    let along = 0;
    for (let i = 0; i + 1 < s.pts.length; i++) {
      const [a, b] = [s.pts[i]!, s.pts[i + 1]!];
      const l = distance(a, b);
      for (const k of cells(a, b))
        for (const o of grid.get(k) ?? []) {
          if (o.layer >= s.layer || o.refs.some((r) => s.refs.includes(r))) continue;
          const t = crossing(a, b, o.a, o.b);
          if (t === undefined) continue;
          const share = (along + l * t) / s.length;
          // a bridge over another bridge: a storey more per layer
          need = Math.max(need, ground([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]) + o.clear * Math.max(1, o.layer + 1) - (z0 + (z1 - z0) * share));
        }
      along += l;
    }
    if (need > 0) for (const n of [s.first, s.last]) rise.set(n, Math.max(rise.get(n) ?? 0, need));
  }
  return rise;
}

export interface RoadStats {
  segments: number;
  bridges: number;
  raised: number;
  tunnels: number;
}

/** The pavements along the streets of towns (tools/map/pavements.ts), as paved areas under the streets. */
export function pavements(roads: readonly Row[], built: BuiltShare): Row[] {
  const out: Row[] = [];
  for (const { values, line } of roads) {
    if (!line || !isStreet(values as unknown as StreetAttributes)) continue;
    const c = classifyRoad(values as unknown as RoadAttributes);
    if (typeof c === 'string') continue;
    for (const p of pavementAreas(line, c.width, built)) out.push({ values: { objektart: 'Verkehrsflaeche' }, polygons: [p] });
  }
  return out;
}

const isCarriageway = (s: Segment): boolean => s.cls.objektart === 'Autobahn' && isOneWay(s.tags) && !isRoundabout(s.tags);
/** How far to the right of its line the build draws a motorway's carriageway, m. */
const CARRIAGEWAY_OFFSET = (classifyRoad({ objektart: 'Autobahn', belagsart: 'Hart', kunstbaute: null, richtungsgetrennt: 'Wahr' }) as RoadLine).axisOffset;

/**
 * swissTLM3D draws a motorway's line on the inner edge of its carriageway and
 * the build moves it to the middle (road-shift.ts); OpenStreetMap's line is
 * the middle, so it is moved to the inner edge first, by exactly what the
 * build moves it back: where a slip road goes on, not at all.
 */
function carriagewayShiftsOf(segs: readonly Segment[]): (CarriagewayShift | undefined)[] {
  // nodes by their place, as in the build
  return carriagewayShifts(segs.map((s) => ({ points: s.pts.flatMap(([e, n]) => [e, n, 0]), axisOffset: isCarriageway(s) ? CARRIAGEWAY_OFFSET : 0 })));
}

/** Where each node at the end of a carriageway moves with it, so the lines that meet there (an exit) keep meeting and the road graph stays joined. */
function carriagewayEnds(segs: readonly Segment[], shifts: readonly (CarriagewayShift | undefined)[]): Map<number, P> {
  const out = new Map<number, P>();
  segs.forEach((s, i) => {
    const shift = shifts[i];
    if (!shift) return;
    const line = shiftPoints(s.pts.flatMap(([e, n]) => [e, n, 0]), shift, -1);
    const last = s.pts.length - 1;
    // where several meet, one that goes on in another decides
    if (!out.has(s.first) || shift.normals[0]) out.set(s.first, [line[0]! - s.pts[0]![0], line[1]! - s.pts[0]![1]]);
    if (!out.has(s.last) || shift.normals[1]) out.set(s.last, [line[line.length - 3]! - s.pts[last]![0], line[line.length - 2]! - s.pts[last]![1]]);
  });
  return out;
}

/** The road tables of the GeoPackage. `groundAt(e, n)` is the terrain height. */
export function roadTables(map: LocalMap, groundAt: (e: number, n: number) => number, municipality: (p: P) => string | undefined): { tables: Tables; stats: RoadStats } {
  const segs = segments(map);
  const ground = (p: P): number => groundAt(p[0], p[1]);
  const bridges = segs.filter((s) => s.bridge);
  // the deck at each end of the bridges, without any rise: the ground where one lands
  const decks = evenHeights(bridges, landedOf(segs, 'bridge'), (_, p) => ground(p));
  const up = spread(segs, bridgeRise(map, segs, decks, ground));
  // a tunnel lies deep under the ground at its mouths, and goes evenly from one to the other, however many lines it has; deeper
  // where the ground comes down between them
  const tunnels = segs.filter((s) => s.tunnel);
  const mouths = landedOf(segs, 'tunnel');
  const tubes = evenHeights(tunnels, mouths, (n, p) => ground(p) + (up.get(n) ?? 0) - TUNNEL_DEPTH, (p) => ground(p) - TUNNEL_DEPTH);
  const down = spread(segs, new Map(tunnels.flatMap((s) => [s.first, s.last]).filter((n) => mouths.has(n)).map((n) => [n, TUNNEL_DEPTH] as const)));
  // near a structure the build takes the lines' own heights, not the terrain's: they follow the ground there, not just at the way's
  // nodes, which may lie far apart (the value that spreads is the length left; a footpath's falls faster, so it is enough for both)
  const structures = segs.filter((s) => s.bridge || s.tunnel || (up.get(s.first) ?? 0) > CARRY_FROM || (up.get(s.last) ?? 0) > CARRY_FROM);
  const near = spread(segs, new Map(structures.flatMap((s) => [s.first, s.last].map((n) => [n, STRUCTURE_REACH * GRADE.foot] as const))));
  const shifts = carriagewayShiftsOf(segs);
  const shifted = carriagewayEnds(segs, shifts);

  const tables: Tables = { tlm_strassen_strasse: [], tlm_strassen_strassenname: [], tlm_strassen_strassenname_strasse: [], tlm_strassen_strassenroute: [], tlm_strassen_strassenroute_strasse: [] };
  const stats: RoadStats = { segments: segs.length, bridges: bridges.length, raised: 0, tunnels: tunnels.length };
  const streets = new Map<string, string>();
  const routes = new Map<string, string>();
  for (const [index, s] of segs.entries()) {
    const t = s.tags;
    const offset = (n: number): number => (s.tunnel ? 0 : (up.get(n) ?? 0) - (down.get(n) ?? 0));
    const [o0, o1] = [offset(s.first), offset(s.last)];
    const raised = !s.tunnel && !s.bridge && !down.has(s.first) && !down.has(s.last) && Math.max(o0, o1) > CARRY_FROM;
    if (raised) stats.raised++;
    const even = s.bridge || s.tunnel;
    const own = s.tunnel ? tubes : s.bridge ? decks : undefined;
    const z0 = own ? own.get(s.first)! : ground(s.pts[0]!);
    const z1 = own ? own.get(s.last)! : ground(s.pts[s.pts.length - 1]!);
    const moved = (i: number): P => {
      const d = i === 0 ? shifted.get(s.first) : i === s.pts.length - 1 ? shifted.get(s.last) : undefined;
      return d ? [s.pts[i]![0] + d[0], s.pts[i]![1] + d[1]] : s.pts[i]!;
    };
    // the ends at a carriageway's node move with it, whatever the line; the points in between lie on the moved line, with the height of the way itself
    const drawn = isCarriageway(s) ? s.pts : s.pts.map((_, i) => moved(i));
    let line: number[] = [];
    const add = (i: number, f: number, along: number): void => {
      const on = (pts: readonly P[]): P => (f === 0 ? pts[i]! : [pts[i]![0] + (pts[i + 1]![0] - pts[i]![0]) * f, pts[i]![1] + (pts[i + 1]![1] - pts[i]![1]) * f]);
      const share = along / s.length;
      line.push(...on(drawn), (even ? z0 + (z1 - z0) * share : ground(on(s.pts))) + o0 + (o1 - o0) * share);
    };
    let along = 0;
    for (let i = 0; i + 1 < s.pts.length; i++) {
      const l = distance(s.pts[i]!, s.pts[i + 1]!);
      const steps = raised || even || near.has(s.first) || near.has(s.last) ? Math.max(1, Math.ceil(l / RAMP_STEP)) : 1;
      for (let k = 0; k < steps; k++) add(i, k / steps, along + (l * k) / steps);
      along += l;
    }
    const last = s.pts.length - 1;
    add(last, 0, along);
    const shift = shifts[index];
    // (carriageways of one way of travel share their place at a node already; the other way's may share the node, and moves to its own side)
    if (shift) line = shiftPoints(line, shift, -1);
    const closed = s.cls.foot || t.access === 'no' || t.motor_vehicle === 'no' || t.vehicle === 'no';
    const natural = t.surface ? UNPAVED.has(t.surface) : t.highway === 'track' || t.highway === 'path' || t.highway === 'bridleway';
    tables.tlm_strassen_strasse!.push({
      values: {
        uuid: s.id,
        objektart: s.cls.objektart,
        belagsart: natural ? 'Natur' : 'Hart',
        kunstbaute: s.tunnel ? 'Tunnel' : s.bridge ? (s.cls.foot ? 'Steg' : 'Bruecke') : raised ? 'Bruecke' : t.highway === 'steps' ? 'Treppe' : 'Keine',
        richtungsgetrennt: isOneWay(t) && !isRoundabout(t) ? 'Wahr' : 'Falsch',
        kreisel: isRoundabout(t) ? 'Wahr' : 'Falsch',
        verkehrsbedeutung: s.cls.main ?? 'k_W',
        befahrbarkeit: 'Wahr',
        verkehrsbeschraenkung: closed ? 'Allgemeines Fahrverbot' : 'Keine',
        strassenname: t.name ?? null,
        name: s.tunnel ? (t['tunnel:name'] ?? t.name ?? null) : null,
      },
      line,
      layer: s.layer,
      ...(s.cls.foot ? { foot: true } : { pass: t.tunnel === 'building_passage' ? 'passage' as const : isCovered(t) ? 'covered' as const : !closed && !MINOR.has(t.highway!) ? 'public' as const : 'service' as const }),
      ...(raised ? { ramp: true } : {}),
    });
    if (t.name) {
      const area = municipality(s.pts[0]!) ?? null;
      const key = `${t.name}|${area}`;
      let id = streets.get(key);
      if (!id) {
        id = `s${streets.size}`;
        streets.set(key, id);
        tables.tlm_strassen_strassenname!.push({ values: { uuid: id, name: t.name, gdename: area } });
      }
      tables.tlm_strassen_strassenname_strasse!.push({ values: { tlm_strasse_uuid: s.id, tlm_strassenname_uuid: id } });
    }
    if (s.cls.foot) continue;
    for (const ref of [t.ref, t.int_ref].flatMap((r) => r?.split(';') ?? []).map((r) => r.trim())) {
      if (!ref) continue;
      let id = routes.get(ref);
      if (!id) {
        id = `r${routes.size}`;
        routes.set(ref, id);
        tables.tlm_strassen_strassenroute!.push({ values: { uuid: id, objektart: /^A\s?\d/.test(ref) ? 'HLS Bund' : 'Hauptstrasse A', routennummer: ref } });
      }
      tables.tlm_strassen_strassenroute_strasse!.push({ values: { tlm_strasse_uuid: s.id, tlm_strassenroute_uuid: id } });
    }
  }
  return { tables, stats };
}
