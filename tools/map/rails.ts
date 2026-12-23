/**
 * Rail paths: joins the railway lines of swissTLM3D to long paths and puts the stations on them.
 *
 * swissTLM3D has one line for each track (not one for each route), cut at every switch, bridge end and tunnel portal.
 * Its heights are those of the track: beside the terrain model they differ by a few centimetres, on a bridge they are
 * the height of the bridge, in a tunnel that of the tunnel. So the heights come from the lines and are only smoothed.
 *
 * The lines of an OpenStreetMap import have no heights: they get those of the terrain (`layOpenLines`).
 *
 * At a switch the two lines that go on most straight are one path; the third ends there. What a point gets depends
 * only on the lines near it, so two blocks that read the same lines around their border cut the same point there.
 */
import type { Polygon, Rect } from '../lib/geometry.ts';
import { pad, pointsBox, rectsOverlap } from '../lib/geometry.ts';
import { featuresInRect, parseGpkg, type Polyline3 } from './geopackage.ts';
import { readRoads } from './road-rows.ts';
import { SHIFT_REACH } from './road-shift.ts';
import { centreStreets } from './street-shift.ts';
import type { ClassifyOptions, RoadLine } from './roads.ts';
import type { Origin } from './terrain.ts';
import { RAILS_FORMAT, RAILS_VERSION, STREET_RAMP, type RailPath, type RailsFile, type RailSpanKind, type RailStation, type RailStop } from './world/rails-format.ts';

export interface RailLine {
  /** Flat [E, N, H, …]. */
  points: Polyline3;
  on?: RailSpanKind;
  siding: boolean;
  narrow: boolean;
  /** Rails of both gauges: `narrow` says nothing. */
  dual?: true;
  /** From an OpenStreetMap import: without heights, gauge, siding or street. */
  open?: true;
}

export interface RailSource {
  /** Some track or station read comes from an OpenStreetMap import. */
  osm?: boolean;
  lines: RailLine[];
  stops: {
    name: string;
    number?: number;
    e: number;
    n: number;
    /** The gauge of the nearest line. */
    narrow?: boolean;
    /** Its height, where a line near it has about the same: the station is not of the lines far under it. */
    h?: number;
  }[];
  platforms: Polygon[];
  /** The roads near the lines, for the level crossings. */
  roads: Pick<RoadLine, 'points' | 'width' | 'carried' | 'tunnel'>[];
  /** The height of the road surface as it is built, of the road at about the height `h`; without it the roads have the heights of their lines. */
  surface?: (e: number, n: number, h: number) => number | undefined;
}

/** The lines are read this far beyond the area, m: what a point on its edge gets must not depend on where the reading stops. */
export const RAILS_MARGIN = 1000;
/** Longest piece between two points of a path before it is simplified, m. */
const STEP = 8;
/** The heights are smoothed over this far to each side, m. */
const SMOOTH = 40;
/** A point is left out when the track without it is this near, m. */
const TOLERANCE = 0.015;
/** Lines meet at a switch at less than this angle, radians. */
const MAX_TURN = 0.45;
/** The direction of a line at its end is taken over this length, m. */
const TANGENT = 15;
/** How far the curve goes beside a segment of a line because of the bend at one of its ends, m; a tangent of length m at an angle carries it `m · angle / PEAK` aside. */
const BULGE = 0.25;
const PEAK = 27 / 4;
/** A track that joins at a switch comes to the height of the other one over this length, m. */
const BLEND = 60;
/** A station serves the tracks this near, m. */
const STATION_REACH = 45;
/** A stop and its track differ by at most this in height, m, where any of its tracks does. */
const STOP_LEVEL = 7;
/** A platform belongs to a track whose middle is this near to its edge, m; a gap up to `PLATFORM_GAP` is closed. */
const PLATFORM_REACH = 3.2;
const PLATFORM_GAP = 25;
const PLATFORM_SEARCH = 450;
/** A road crosses a track on the level when their lines are this near in height, m, and neither is on a bridge or in a tunnel there. */
const LEVEL = 1.2;
/** Half the width of the ballast, and what stays free beside the road, m. */
const HALF_BED = 1.7;
const CROSSING_EDGE = 0.4;
/** Beside a crossing the track comes back to its own height over this length, m, more where the mean slope would be above `CROSSING_SLOPE`. */
const CROSSING_BACK = 15;
const CROSSING_SLOPE = 0.015;

const OPTIONAL = { optional: true } as const;

/** The railways of an extracted swissTLM3D GeoPackage in `rect`: without funiculars and lines out of use. */
export function readRails(gpkg: string, rect: Rect, roadOpts: ClassifyOptions = {}): RailSource {
  const lines: RailLine[] = [];
  const funiculars: Polyline3[] = [];
  for (const r of featuresInRect(gpkg, 'tlm_oev_eisenbahn', ['objektart', 'kunstbaute', 'anschlussgleis', 'auf_strasse', 'ausser_betrieb', 'standseilbahn'], rect, 'geom', OPTIONAL)) {
    if (r.ausser_betrieb === 'Wahr' || !(r.geom instanceof Uint8Array)) continue;
    const parts = parseGpkg(r.geom).lines.filter((l) => l.length >= 6);
    if (r.standseilbahn === 'Wahr') {
      funiculars.push(...parts);
      continue;
    }
    // a tram on a bridge of the road lies in the road; a gallery has a roof that the terrain model shows
    const works = String(r.kunstbaute ?? '');
    const on: RailSpanKind | undefined = works === 'Tunnel' || works === 'Galerie' ? 'tunnel' : r.auf_strasse === 'Wahr' ? 'street' : works === 'Bruecke' || works === 'Gedeckte Bruecke' ? 'bridge' : undefined;
    const gauge = typeof r.objektart === 'string' ? r.objektart : undefined;
    // (the import writes no class)
    const kind = { ...(on ? { on } : {}), siding: r.anschlussgleis === 'Wahr', narrow: gauge === 'Schmalspur' || gauge === 'Kleinbahn', ...(gauge === 'Schmalspur mit Normalspur' ? { dual: true as const } : {}), ...(gauge ? {} : { open: true as const }) };
    for (const points of parts) lines.push({ points, ...kind });
  }
  const stops: RailSource['stops'] = [];
  const boxes = lines.map((l) => pad(pointsBox(l.points), STATION_REACH));
  for (const r of featuresInRect(gpkg, 'tlm_oev_haltestelle', ['objektart', 'name', 'dienststellen_nummer'], rect, 'geom', OPTIONAL)) {
    if (r.objektart !== 'Haltestelle Bahn' || typeof r.name !== 'string' || !(r.geom instanceof Uint8Array)) continue;
    const p = parseGpkg(r.geom).points[0];
    if (!p) continue;
    const [e, n, h] = p;
    const near = lines.flatMap((l, i) => {
      const box = boxes[i]!;
      if (e < box.minE || e > box.maxE || n < box.minN || n > box.maxN) return [];
      const q = nearestOn(l.points, e, n);
      return q.d <= STATION_REACH ? [{ l, ...q }] : [];
    });
    near.sort((a, b) => a.d - b.d);
    // the stop of a funicular beside a railway station
    if (Math.min(Infinity, ...funiculars.map((l) => nearestOn(l, e, n).d)) < (near[0]?.d ?? Infinity)) continue;
    // (not the gauge of a line far under the station)
    const beside = h === undefined ? [] : near.filter((q) => !q.l.open && Math.abs(q.h - h) <= STOP_LEVEL);
    const level = beside.length > 0;
    const own = (level ? beside : near).find((q) => !q.l.dual);
    stops.push({ name: r.name, ...(typeof r.dienststellen_nummer === 'number' ? { number: r.dienststellen_nummer } : {}), e, n, ...(own ? { narrow: own.l.narrow } : {}), ...(level ? { h } : {}) });
  }
  // (the import writes no heights: a station without one is of OpenStreetMap too)
  let osm = lines.some((l) => l.open);
  for (const r of featuresInRect(gpkg, 'tlm_oev_haltestelle', ['objektart'], rect, 'geom', OPTIONAL)) if (r.objektart === 'Haltestelle Bahn' && r.geom instanceof Uint8Array && parseGpkg(r.geom).points.some((p) => p[2] === undefined)) osm = true;
  const platforms = featuresInRect(gpkg, 'tlm_bauten_verkehrsbaute_ply', ['objektart'], rect, 'geom', OPTIONAL).flatMap((r) => (r.objektart === 'Perron' && r.geom instanceof Uint8Array ? parseGpkg(r.geom).polygons : []));
  // (no railway, no crossings); divided streets and ramps where they are drawn, which depends on the roads they go on in
  const roads = lines.length ? centreStreets(readRoads(gpkg, pad(rect, SHIFT_REACH), { ...roadOpts, tunnels: true }).lines).filter((r) => !r.connector && rectsOverlap(pointsBox(r.points), rect)) : [];
  return { osm, lines, stops, platforms, roads };
}

/**
 * Gives the lines of an OpenStreetMap import their heights: on the ground those of the terrain, in a tunnel and on a
 * bridge evenly between its ends. An end that lies on that of a surveyed line takes its place and height, so the track
 * goes on over the border. Lines where the terrain is not known are left out (`skipped`),
 * and bridges and tunnels of which this block sees only one end: the next block would lay them at another height.
 */
export function layOpenLines(lines: readonly RailLine[], heightAt: (e: number, n: number) => number): { lines: RailLine[]; skipped: number } {
  if (!lines.some((l) => l.open)) return { lines: [...lines], skipped: 0 };
  const cell = (e: number, n: number): string => `${Math.floor(e)},${Math.floor(n)}`;
  const surveyed = new Map<string, [number, number, number][]>();
  for (const l of lines) {
    if (l.open) continue;
    for (const p of [pointAt(l.points, 0), pointAt(l.points, 1)]) (surveyed.get(cell(p[0], p[1])) ?? surveyed.set(cell(p[0], p[1]), []).get(cell(p[0], p[1]))!).push(p);
  }
  const meets = (e: number, n: number): [number, number, number] | undefined => {
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const p of surveyed.get(cell(e + i, n + j)) ?? []) if (Math.hypot(p[0] - e, p[1] - n) < 0.5) return p;
    return undefined;
  };
  /** The heights at the ends; those between two bridges or tunnels are not known at first. */
  const nodes = new Map<string, { h: number; links: { to: string; length: number }[] }>();
  const nodeOf = (e: number, n: number): string => `${Math.round(e * 20)},${Math.round(n * 20)}`;
  const open = lines.filter((l) => l.open).map((l) => {
    const p = l.points.slice();
    const ends = ([0, 1] as const).map((end) => {
      const [e, n] = pointAt(p, end);
      const m = meets(e, n);
      const [x, y] = m ?? [e, n];
      p[end ? p.length - 3 : 0] = x;
      p[end ? p.length - 2 : 1] = y;
      const k = nodeOf(x, y);
      const node = nodes.get(k) ?? { h: Number.NaN, links: [] };
      nodes.set(k, node);
      if (m) node.h = m[2];
      else if ((l.on !== 'bridge' && l.on !== 'tunnel') && Number.isNaN(node.h)) node.h = heightAt(x, y);
      return k;
    }) as [string, string];
    return { l, p, ends };
  });
  for (const { l, p, ends } of open) {
    if (l.on !== 'bridge' && l.on !== 'tunnel') continue;
    const length = lengths(Array.from({ length: p.length / 3 }, (_, i) => ({ e: p[3 * i]!, n: p[3 * i + 1]! }))).at(-1)! || 1;
    nodes.get(ends[0])!.links.push({ to: ends[1], length });
    nodes.get(ends[1])!.links.push({ to: ends[0], length });
  }
  const unknown = [...nodes.values()].filter((v) => Number.isNaN(v.h));
  // ends that are joined by bridges and tunnels to fewer than two of known height stay unknown
  const seen = new Set<object>();
  const guessed = new Set<object>();
  for (const v of unknown) {
    if (seen.has(v)) continue;
    const [group, known] = [[v], new Set<object>()];
    seen.add(v);
    for (const a of group)
      for (const { to } of a.links) {
        const b = nodes.get(to)!;
        if (!Number.isNaN(b.h)) known.add(b);
        else if (!seen.has(b)) {
          seen.add(b);
          group.push(b);
        }
      }
    if (known.size < 2) for (const a of group) guessed.add(a);
  }
  for (let round = 0; round < 300 && unknown.length > guessed.size; round++)
    for (const v of unknown) {
      if (guessed.has(v)) continue;
      const known = v.links.filter((k) => !Number.isNaN(nodes.get(k.to)!.h));
      if (known.length) v.h = known.reduce((a, k) => a + nodes.get(k.to)!.h / k.length, 0) / known.reduce((a, k) => a + 1 / k.length, 0);
    }
  let skipped = 0;
  const laid = open.flatMap(({ l, p, ends }): RailLine[] => {
    const v: { e: number; n: number; h: number }[] = [];
    for (let i = 0; i < p.length; i += 3) {
      const [e, n] = [p[i]!, p[i + 1]!];
      const last = v.at(-1);
      const steps = last ? Math.max(1, Math.ceil(Math.hypot(e - last.e, n - last.n) / STEP)) : 1;
      for (let k = 1; k <= steps; k++) {
        const t = k / steps;
        const at = last && k < steps ? { e: last.e + (e - last.e) * t, n: last.n + (n - last.n) * t } : { e, n };
        v.push({ ...at, h: l.on === 'bridge' || l.on === 'tunnel' ? Number.NaN : heightAt(at.e, at.n) });
      }
    }
    v[0]!.h = nodes.get(ends[0])!.h;
    v.at(-1)!.h = nodes.get(ends[1])!.h;
    // what has no height: evenly between those that do, and as the nearest one before the first and after the last
    const s = lengths(v);
    const known = v.flatMap((q, i) => (Number.isNaN(q.h) ? [] : [i]));
    const both = !Number.isNaN(v[0]!.h) && !Number.isNaN(v.at(-1)!.h);
    if (!known.length || ((l.on === 'bridge' || l.on === 'tunnel') && !both)) {
      skipped++;
      return [];
    }
    let k = 0;
    const heights = v.map((_, i) => {
      while (k + 1 < known.length && known[k + 1]! <= i) k++;
      const [a, b] = [known[k]!, known[Math.min(k + 1, known.length - 1)]!];
      if (i <= a || a === b) return v[a]!.h;
      return v[a]!.h + ((v[b]!.h - v[a]!.h) * (s[i]! - s[a]!)) / (s[b]! - s[a]! || 1);
    });
    return [{ ...l, points: v.flatMap((q, i) => [q.e, q.n, heights[i]!]) }];
  });
  return { lines: [...lines.filter((l) => !l.open), ...laid], skipped };
}

/** The place on a line nearest to a point: its distance, the distance along the line and its height. */
function nearestOn(l: ArrayLike<number>, e: number, n: number): { d: number; s: number; h: number } {
  let best = Infinity;
  let at = 0;
  let h = 0;
  let s = 0;
  for (let i = 3; i < l.length; i += 3) {
    const dx = l[i]! - l[i - 3]!;
    const dy = l[i + 1]! - l[i - 2]!;
    const len = Math.hypot(dx, dy);
    const t = len ? Math.min(1, Math.max(0, ((e - l[i - 3]!) * dx + (n - l[i - 2]!) * dy) / (len * len))) : 0;
    const d = Math.hypot(e - l[i - 3]! - dx * t, n - l[i - 2]! - dy * t);
    if (d < best) {
      best = d;
      at = s + len * t;
      h = l[i - 1]! + (l[i + 2]! - l[i - 1]!) * t;
    }
    s += len;
  }
  return { d: best, s: at, h };
}

/** A line with its direction in a path. */
interface Piece {
  line: number;
  reversed: boolean;
}
/** The end of a line: 0 its first point, 1 its last. */
interface End {
  line: number;
  end: 0 | 1;
}

const pointAt = (l: Polyline3, end: 0 | 1): [number, number, number] => (end ? [l[l.length - 3]!, l[l.length - 2]!, l[l.length - 1]!] : [l[0]!, l[1]!, l[2]!]);

/** The direction from the end of a line into it, over the first `TANGENT` m. */
function inward(l: Polyline3, end: 0 | 1): number {
  const [e0, n0] = pointAt(l, end);
  const n = l.length / 3;
  let i = 1;
  for (; i < n - 1; i++) {
    const k = 3 * (end ? n - 1 - i : i);
    if (Math.hypot(l[k]! - e0, l[k + 1]! - n0) >= TANGENT) break;
  }
  const k = 3 * (end ? n - 1 - i : i);
  return Math.atan2(l[k + 1]! - n0, l[k]! - e0);
}

/** How far two line ends at one point are from going straight on into each other, radians. */
function turn(a: number, b: number): number {
  const d = Math.abs(a - b) % (2 * Math.PI);
  return Math.abs(Math.PI - (d > Math.PI ? 2 * Math.PI - d : d));
}

/** The node of a point: the ends of lines that lie on each other have the same. */
const key = (p: readonly number[]): string => `${Math.round(p[0]! * 20)},${Math.round(p[1]! * 20)},${Math.round(p[2]! / 2)}`;

/** The lines as chains, and the nodes where more than two ends meet (the switches). */
export function joinLines(lines: readonly RailLine[]): { chains: Piece[][]; isSwitch: (p: readonly number[]) => boolean } {
  const nodes = new Map<string, End[]>();
  lines.forEach((l, line) => {
    for (const end of [0, 1] as const) {
      const k = key(pointAt(l.points, end));
      const list = nodes.get(k);
      if (list) list.push({ line, end });
      else nodes.set(k, [{ line, end }]);
    }
  });
  const next = new Map<string, End>();
  const id = (e: End): string => `${e.line}:${e.end}`;
  // a line of both gauges joins either, but what it joins together has one
  const group = lines.map((_, i) => i);
  const gauge = lines.map((l) => (l.dual ? undefined : l.narrow));
  const root = (i: number): number => {
    while (group[i] !== i) i = group[i] = group[group[i]!]!;
    return i;
  };
  for (const ends of nodes.values()) {
    const pairs: { a: End; b: End; cost: number }[] = [];
    for (let i = 0; i < ends.length; i++)
      for (let j = i + 1; j < ends.length; j++) {
        const [a, b] = [ends[i]!, ends[j]!];
        const [la, lb] = [lines[a.line]!, lines[b.line]!];
        if (a.line === b.line || (la.narrow !== lb.narrow && !la.dual && !lb.dual)) continue;
        const t = turn(inward(la.points, a.end), inward(lb.points, b.end));
        // a track of the line goes on in one before it goes into a siding
        if (t < MAX_TURN) pairs.push({ a, b, cost: t + (la.siding !== lb.siding ? 1 : 0) });
      }
    // (equal costs in the order of the places, which is the same in every block)
    const order = (p: { a: End; b: End }): string => [p.a, p.b].map((e) => pointAt(lines[e.line]!.points, e.end ? 0 : 1).join()).sort().join();
    pairs.sort((p, q) => p.cost - q.cost || (order(p) < order(q) ? -1 : 1));
    for (const { a, b } of pairs) {
      if (next.has(id(a)) || next.has(id(b))) continue;
      const [ra, rb] = [root(a.line), root(b.line)];
      if (gauge[ra] !== undefined && gauge[rb] !== undefined && gauge[ra] !== gauge[rb]) continue;
      group[rb] = ra;
      gauge[ra] ??= gauge[rb];
      next.set(id(a), b);
      next.set(id(b), a);
    }
  }
  const used = new Set<number>();
  const chains: Piece[][] = [];
  const walk = (line: number, reversed: boolean): Piece[] => {
    const out: Piece[] = [];
    let at: Piece | undefined = { line, reversed };
    while (at && !used.has(at.line)) {
      used.add(at.line);
      out.push(at);
      const n: End | undefined = next.get(id({ line: at.line, end: at.reversed ? 0 : 1 }));
      at = n && { line: n.line, reversed: n.end === 1 };
    }
    return out;
  };
  // from the open ends first; what is left are rings
  lines.forEach((_, i) => {
    if (!next.has(`${i}:0`)) chains.push(walk(i, false));
    else if (!next.has(`${i}:1`)) chains.push(walk(i, true));
  });
  // (each from its most western place, whatever the order of the data)
  const starts = lines.flatMap((l, line) => (used.has(line) ? [] : ([0, 1] as const).map((end) => ({ line, reversed: end === 1, p: pointAt(l.points, end), dir: inward(l.points, end) }))));
  starts.sort((a, b) => a.p[0] - b.p[0] || a.p[1] - b.p[1] || a.dir - b.dir);
  for (const { line, reversed } of starts) chains.push(walk(line, reversed));
  return { chains: chains.filter((c) => c.length), isSwitch: (p) => (nodes.get(key(p))?.length ?? 0) > 2 };
}

interface Vertex {
  e: number;
  n: number;
  h: number;
  /** What the track to the next vertex lies on. */
  on?: RailSpanKind | undefined;
  siding: boolean;
  /** Never left out: a switch, or where what carries the track changes. */
  keep: boolean;
  isSwitch: boolean;
  /** Distance along the whole track, m. */
  at: number;
}

/** The points of a chain, each once. */
function verticesOf(lines: readonly RailLine[], chain: readonly Piece[], isSwitch: (p: readonly number[]) => boolean): Vertex[] {
  const out: Vertex[] = [];
  for (const { line, reversed } of chain) {
    const l = lines[line]!;
    const n = l.points.length / 3;
    for (let k = 0; k < n; k++) {
      const i = 3 * (reversed ? n - 1 - k : k);
      const at = { e: l.points[i]!, n: l.points[i + 1]!, h: l.points[i + 2]!, on: l.on, siding: l.siding, at: 0 };
      const last = out.at(-1);
      if (last && Math.hypot(last.e - at.e, last.n - at.n) < 0.05) {
        // the end of the line before: from here on it is this line
        if (last.on !== l.on) last.keep = true;
        Object.assign(last, { on: l.on, siding: l.siding });
        continue;
      }
      const sw = (k === 0 || k === n - 1) && isSwitch([at.e, at.n, at.h]);
      out.push({ ...at, keep: sw, isSwitch: sw });
    }
  }
  return out;
}

/**
 * Points on a smooth curve through the vertices, at most about `STEP` apart: the lines have a corner of up to a few
 * degrees at each vertex. The curve stays within `BULGE` of a segment of an arc, and nearer to one that is long beside its
 * neighbour: that is a straight.
 */
function curve(v: readonly Vertex[]): Vertex[] {
  const last = v.length - 1;
  const chords = v.slice(0, last).map((a, i) => {
    const b = v[i + 1]!;
    const len = Math.hypot(b.e - a.e, b.n - a.n);
    return { len, dir: Math.atan2(b.n - a.n, b.e - a.e) };
  });
  /** How far the curve may go beside segment `i` because of the vertex at one of its ends, m. */
  const room = (i: number, other: number | undefined): number => BULGE * Math.min(1, (1.5 * (other ?? chords[i]!.len)) / chords[i]!.len) ** 3;
  // the direction at each vertex: between those of the segments on both sides, the shorter one counting more, but not further from the longer one than its room allows
  const tangents = v.map((_, k) => {
    if (k === 0 || k === last) return 0;
    const [p, q] = [chords[k - 1]!, chords[k]!];
    const bend = angle(q.dir - p.dir);
    let share = p.len / (p.len + q.len);
    const [long, short] = p.len > q.len ? [k - 1, k] : [k, k - 1];
    const most = (room(long, chords[short]!.len) * PEAK) / chords[long]!.len / (Math.abs(bend) || 1);
    share = long === k ? Math.max(share, 1 - most) : Math.min(share, most);
    return p.dir + bend * share;
  });
  // at an end the curve goes on bending as at the next vertex
  tangents[0] = last > 1 ? 2 * chords[0]!.dir - tangents[1]! : chords[0]!.dir;
  tangents[last] = last > 1 ? 2 * chords[last - 1]!.dir - tangents[last - 1]! : chords[0]!.dir;
  const out: Vertex[] = [];
  for (let i = 0; i < last; i++) {
    const [a, b, { len, dir }] = [v[i]!, v[i + 1]!, chords[i]!];
    // a shorter tangent where the full one would carry the curve too far
    const pull = (k: number, other: number | undefined): number => Math.min(len, (Math.max(room(i, other), 0.02) * PEAK) / (Math.abs(angle(tangents[k]! - dir)) || 1e-9));
    const [ma, mb] = [pull(i, chords[i - 1]?.len), pull(i + 1, chords[i + 1]?.len)];
    const [ta, tb] = [tangents[i]!, tangents[i + 1]!];
    const n = Math.max(1, Math.ceil(len / STEP));
    out.push(a);
    let before = 0;
    for (let k = 1; k < n; k++) {
      const t = k / n;
      const h00 = (1 + 2 * t) * (1 - t) ** 2;
      const h10 = t * (1 - t) ** 2 * ma;
      const h01 = t * t * (3 - 2 * t);
      const h11 = t * t * (t - 1) * mb;
      const e = h00 * a.e + h10 * Math.cos(ta) + h01 * b.e + h11 * Math.cos(tb);
      const m = h00 * a.n + h10 * Math.sin(ta) + h01 * b.n + h11 * Math.sin(tb);
      const along = ((e - a.e) * (b.e - a.e) + (m - a.n) * (b.n - a.n)) / (len * len);
      if (along <= before || along >= 1) continue;
      before = along;
      out.push({ e, n: m, h: a.h + (b.h - a.h) * along, on: a.on, siding: a.siding, keep: false, isSwitch: false, at: 0 });
    }
  }
  out.push(v.at(-1)!);
  return out;
}

/** An angle between −π and π. */
const angle = (d: number): number => d - 2 * Math.PI * Math.round(d / (2 * Math.PI));

/** The distance along the points, m. */
function lengths(v: readonly { e: number; n: number }[]): number[] {
  let s = 0;
  return v.map((p, i) => (i ? (s += Math.hypot(p.e - v[i - 1]!.e, p.n - v[i - 1]!.n)) : 0));
}

/** The heights as weighted means over `SMOOTH` m to each side, less near an end so that it keeps its height. */
export function smoothHeights(v: readonly Vertex[]): number[] {
  const s = lengths(v);
  const total = s.at(-1)!;
  return v.map((p, i) => {
    const reach = Math.min(SMOOTH, s[i]!, total - s[i]!);
    if (reach <= 0) return p.h;
    let sum = 0;
    let weight = 0;
    // each point stands for the track half way to its neighbours; symmetrical, so the direction of the path does not matter
    for (const step of [-1, 1])
      for (let k = step < 0 ? i : i + 1; k >= 0 && k < v.length && Math.abs(s[k]! - s[i]!) < reach; k += step) {
        const w = (1 - Math.abs(s[k]! - s[i]!) / reach) * ((s[Math.min(k + 1, v.length - 1)]! - s[Math.max(k - 1, 0)]!) / 2);
        sum += w * v[k]!.h;
        weight += w;
      }
    return sum / weight;
  });
}

/** Lets the tracks that end at a switch end at the height of the track that goes through it: each was smoothed alone. */
function levelSwitches(chains: readonly { fine: Vertex[]; heights: number[] }[]): void {
  const through = new Map<string, { c: number; i: number }>();
  const ends: { c: number; i: number; node: string }[] = [];
  chains.forEach(({ fine }, c) =>
    fine.forEach((p, i) => {
      if (!p.isSwitch) return;
      const node = key([p.e, p.n, p.h]);
      if (i === 0 || i === fine.length - 1) ends.push({ c, i, node });
      else if (!through.has(node)) through.set(node, { c, i });
    }),
  );
  // (the track through one switch can end at another close by: a few rounds)
  for (let round = 0; round < 4; round++)
    for (const { c, i, node } of ends) {
      const main = through.get(node);
      if (!main || main.c === c) continue;
      const { fine, heights } = chains[c]!;
      const step = chains[main.c]!.heights[main.i]! - heights[i]!;
      if (Math.abs(step) < 0.002) continue;
      const s = lengths(fine);
      const reach = Math.min(BLEND, s.at(-1)!);
      s.forEach((d, k) => {
        const u = Math.min(1, Math.abs(d - s[i]!) / reach);
        heights[k]! += step * (1 - u * u * (3 - 2 * u));
      });
    }
}

const CELL = 1000;
/** The pieces of a path in `area` and in the 1 km cells for which `inside` holds, cut exactly on their edges. */
function clip(v: readonly Vertex[], area: Rect, inside: (e: number, n: number) => boolean): Vertex[][] {
  const edges = { e: [area.minE, area.maxE], n: [area.minN, area.maxN] };
  const out: Vertex[][] = [];
  let cur: Vertex[] | undefined;
  const add = (p: Vertex): void => {
    const last = cur!.at(-1);
    if (last && Math.hypot(last.e - p.e, last.n - p.n) < 0.02) cur!.pop();
    cur!.push(p);
  };
  for (let i = 0; i + 1 < v.length; i++) {
    const [a, b] = [v[i]!, v[i + 1]!];
    const cuts = [0, 1];
    for (const axis of ['e', 'n'] as const) {
      const [lo, hi] = [Math.min(a[axis], b[axis]), Math.max(a[axis], b[axis])];
      if (hi === lo) continue;
      const at = edges[axis].filter((c) => c > lo && c < hi);
      for (let c = Math.ceil(lo / CELL) * CELL; c <= hi; c += CELL) at.push(c);
      cuts.push(...at.map((c) => (c - a[axis]) / (b[axis] - a[axis])));
    }
    cuts.sort((p, q) => p - q);
    for (let k = 0; k + 1 < cuts.length; k++) {
      const [t0, t1] = [cuts[k]!, cuts[k + 1]!];
      if (t1 - t0 < 1e-9) continue;
      const at = (t: number): Vertex => (t <= 0 ? a : t >= 1 ? b : { ...a, e: a.e + (b.e - a.e) * t, n: a.n + (b.n - a.n) * t, h: a.h + (b.h - a.h) * t, at: a.at + (b.at - a.at) * t, keep: false, isSwitch: false });
      const m = at((t0 + t1) / 2);
      if (!inside(m.e, m.n)) {
        cur = undefined;
        continue;
      }
      if (!cur) out.push((cur = [at(t0)]));
      add(at(t1));
    }
  }
  return out.filter((p) => p.length > 1);
}

/** Leaves out the points that the track does not need. */
function simplify(v: readonly Vertex[]): Vertex[] {
  const keep = new Set([0, v.length - 1]);
  v.forEach((p, i) => p.keep && keep.add(i));
  const walk = (a: number, b: number): void => {
    const [p, q] = [v[a]!, v[b]!];
    const [de, dn, dh] = [q.e - p.e, q.n - p.n, q.h - p.h];
    const len2 = de * de + dn * dn || 1e-9;
    let worst = TOLERANCE;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const r = v[i]!;
      const t = Math.min(1, Math.max(0, ((r.e - p.e) * de + (r.n - p.n) * dn) / len2));
      const d = Math.hypot(r.e - p.e - de * t, r.n - p.n - dn * t, r.h - p.h - dh * t);
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (at < 0) return;
    keep.add(at);
    walk(a, at);
    walk(at, b);
  };
  const fixed = [...keep].sort((a, b) => a - b);
  for (let i = 0; i + 1 < fixed.length; i++) walk(fixed[i]!, fixed[i + 1]!);
  return [...keep].sort((a, b) => a - b).map((i) => v[i]!);
}

const round = (v: number): number => Math.round(v * 100) / 100;

/** What to know about the paths of a build: also the steepest 100 m of the tracks of the line, a check of the heights. */
export interface RailsCounts {
  paths: number;
  length: number;
  tunnel: number;
  bridge: number;
  tunnels: number;
  stations: number;
  /** Share of the main standard-gauge track, in the open and in tunnels, whose slope over 100 m is above 3 %, and the steepest one. */
  steep: number;
  steepest: number;
}

/** A path of the file as a part of its chain. */
interface PathPart {
  path: number;
  /** The distance along the chain and along the path, at each point of the path. */
  chain: number[];
  own: number[];
}

/** The place on a path of a distance along its chain; beyond its ends it goes on. */
function ownAt(p: PathPart, d: number): number {
  const last = p.chain.length - 1;
  if (d <= p.chain[0]!) return d - p.chain[0]!;
  if (d >= p.chain[last]!) return p.own[last]! + d - p.chain[last]!;
  let i = 0;
  while (p.chain[i + 1]! < d) i++;
  return p.own[i]! + ((p.own[i + 1]! - p.own[i]!) * (d - p.chain[i]!)) / (p.chain[i + 1]! - p.chain[i]! || 1);
}

/**
 * The rail paths of `area`, cut where `inside` ends (tested in 1 km cells); undefined without any. The crossings, the
 * stops and the platforms are found on the whole track and cut with it, so the blocks on both sides of a cut agree.
 */
export function buildRails(src: RailSource, area: Rect, origin: Origin, inside: (e: number, n: number) => boolean = () => true): { file: RailsFile; counts: RailsCounts } | undefined {
  const { chains, isSwitch } = joinLines(src.lines);
  // (a track on the edge of two blocks belongs to one of them)
  const within = (e: number, n: number): boolean => e >= area.minE && e < area.maxE && n >= area.minN && n < area.maxN && inside(e, n);
  const corner = { e: area.minE, n: area.maxN };
  const roads = roadIndex(src.roads);
  const paths: RailPath[] = [];
  /** The points of each path as the file has them, in E and N. */
  const drawn: number[][] = [];
  const tracks = chains.flatMap((chain) => {
    const raw = verticesOf(src.lines, chain, isSwitch);
    if (raw.length < 2) return [];
    const fine = curve(raw);
    const own = chain.map((p) => src.lines[p.line]!).find((l) => !l.dual);
    const heights = smoothHeights(fine);
    const s = lengths(fine);
    const carried: RailPath['spans'] = [];
    fine.slice(0, -1).forEach(({ on }, i) => {
      const last = carried.at(-1);
      if (!on) return;
      if (last && last[2] === on && last[1] === s[i]) last[1] = s[i + 1]!;
      else carried.push([s[i]!, s[i + 1]!, on]);
    });
    const crossings = crossingsOf(flat(fine, heights), roads).filter(({ from, to }) => !carried.some(([a, b, on]) => on !== 'street' && a < (from + to) / 2 && b > (from + to) / 2));
    const spans = withCrossings(carried, crossings, s.at(-1)!);
    levelCrossings(fine, heights, s, crossings, src.surface);
    return [{ narrow: !!own?.narrow, fine, heights, s, spans, parts: [] as PathPart[] }];
  });
  levelSwitches(tracks);
  for (const { narrow, fine, heights, s: along, spans, parts } of tracks) {
    for (const piece of clip(fine.map((p, i) => ({ ...p, h: heights[i]!, at: along[i]! })), area, within)) {
      const v = simplify(piece).map((p) => ({ ...p, x: Math.round((p.e - corner.e) * 100), z: Math.round((corner.n - p.n) * 100), y: Math.round(p.h * 100) }));
      const s = lengths(v.map((p) => ({ e: p.x / 100, n: p.z / 100 })));
      const total = s.at(-1)!;
      // (a short piece stays: the track goes on in the next block)
      if (total < 0.02) continue;
      const part: PathPart = { path: paths.length, chain: v.map((p) => p.at), own: s };
      parts.push(part);
      let sidings = 0;
      for (let i = 0; i + 1 < v.length; i++) if (v[i]!.siding) sidings += s[i + 1]! - s[i]!;
      const own = spans.flatMap(([a, b, on]): RailPath['spans'] => {
        // a street just beyond the end counts: the track comes down to it on this side
        const beyond = on === 'street' ? STREET_RAMP : 0;
        const [from, to] = [Math.max(-beyond, ownAt(part, a)), Math.min(total + beyond, ownAt(part, b))].map(round) as [number, number];
        return to > from ? [[from, to, on]] : [];
      });
      paths.push({ points: v.flatMap((p) => [p.x, p.y, p.z]), kind: sidings > total / 2 ? 'siding' : 'main', ...(narrow ? { narrow: true as const } : {}), spans: own, switches: v.flatMap((p, i) => (p.isSwitch ? [round(s[i]!)] : [])) });
      drawn.push(v.flatMap((p) => [corner.e + p.x / 100, corner.n - p.z / 100, p.y / 100]));
    }
  }
  if (!paths.length) return undefined;
  const stations: RailStation[] = [];
  // a stop just beyond the edge too: its tracks can lie on this side
  const reach = pad(area, STATION_REACH + PLATFORM_SEARCH);
  const lines = tracks.filter((t) => t.parts.length).map((t) => ({ ...t, line: flat(t.fine, t.heights), box: pad(pointsBox(flat(t.fine, t.heights)), STATION_REACH) }));
  for (const { name, number, e, n, narrow, h } of src.stops) {
    if (e < reach.minE || e > reach.maxE || n < reach.minN || n > reach.maxN) continue;
    const near = lines
      .filter(({ box: b }) => e >= b.minE && e <= b.maxE && n >= b.minN && n <= b.maxN)
      .map((t) => ({ t, ...nearestOn(t.line, e, n) }))
      .filter((q) => q.d <= STATION_REACH && (h === undefined || Math.abs(q.h - h) <= STOP_LEVEL))
      .sort((a, b) => a.d - b.d);
    // the tracks of the railway the stop belongs to, beside it
    const gauge = narrow ?? near[0]?.t.narrow;
    const all = near.filter((q) => q.t.narrow === gauge).map((q) => {
      const platform = platformAt(q.t.line, q.s, src.platforms);
      return { ...q, platform, ends: !platform && endsBefore(q.t.line, q.s, e, n) };
    });
    // not a track that ends at a switch on the way to the stop, except where the station has no other
    const own = all.filter((q) => !q.ends);
    const stops = (own.length ? own : all.slice(0, 1)).flatMap(({ t, s, platform }) => t.parts.flatMap((p) => stopOn(p, s, platform))).filter((s) => paths[s.path]!.kind === 'main');
    if (stops.length) stations.push({ name, ...(number ? { number } : {}), stops });
  }
  const file: RailsFile = { format: RAILS_FORMAT, version: RAILS_VERSION, x0: corner.e - origin.e0, z0: origin.n0 - corner.n, paths, stations };
  return { file, counts: countRails(file, drawn) };
}

/** Points with other heights as a flat line [E, N, H, …]. */
const flat = (v: readonly Vertex[], heights: readonly number[]): number[] => v.flatMap((p, i) => [p.e, p.n, heights[i]!]);

/** The stop on one path of a track: where the stop or a part of its platform lies on it. */
function stopOn(p: PathPart, at: number, platform: [number, number] | undefined): RailStop[] {
  const total = p.own.at(-1)!;
  const clamp = (d: number): number => Math.min(total, Math.max(0, ownAt(p, d)));
  const own = platform && ([clamp(platform[0]), clamp(platform[1])] as const);
  const long = !!own && own[1] - own[0] >= 1;
  if ((at < p.chain[0]! || at > p.chain.at(-1)!) && !long) return [];
  return [{ path: p.path, at: round(clamp(at)), ...(long ? { platform: [round(own[0]), round(own[1])] as [number, number] } : {}) }];
}

/** A piece of a road's line, with half its width. */
interface RoadPiece {
  a: [number, number, number];
  b: [number, number, number];
  half: number;
}
const ROAD_CELL = 100;

/** The pieces of the roads on the ground, by the squares of `ROAD_CELL` m that they meet. */
function roadIndex(roads: RailSource['roads']): Map<string, RoadPiece[]> {
  const out = new Map<string, RoadPiece[]>();
  for (const { points: p, width, carried, tunnel } of roads) {
    if (carried || tunnel) continue;
    for (let i = 3; i < p.length; i += 3) {
      const piece: RoadPiece = { a: [p[i - 3]!, p[i - 2]!, p[i - 1]!], b: [p[i]!, p[i + 1]!, p[i + 2]!], half: width / 2 };
      for (const k of cellsOf(piece.a, piece.b)) (out.get(k) ?? out.set(k, []).get(k)!).push(piece);
    }
  }
  return out;
}

function* cellsOf(a: readonly number[], b: readonly number[]): Generator<string> {
  const at = (v: number): number => Math.floor(v / ROAD_CELL);
  for (let x = at(Math.min(a[0]!, b[0]!)); x <= at(Math.max(a[0]!, b[0]!)); x++) for (let y = at(Math.min(a[1]!, b[1]!)); y <= at(Math.max(a[1]!, b[1]!)); y++) yield `${x},${y}`;
}

/** A road that crosses a track on the level: the part of the track that lies in the road, with the corners of its ballast. */
interface Crossing {
  from: number;
  to: number;
  /** The height of the road's line at the ends of that part, m. */
  h: [number, number];
}

function crossingsOf(line: readonly number[], roads: ReadonlyMap<string, RoadPiece[]>): Crossing[] {
  const out: Crossing[] = [];
  let s = 0;
  for (let i = 3; i < line.length; i += 3) {
    const [a, b] = [line.slice(i - 3, i), line.slice(i, i + 3)];
    const [dx, dy] = [b[0]! - a[0]!, b[1]! - a[1]!];
    const len = Math.hypot(dx, dy);
    for (const r of new Set([...cellsOf(a, b)].flatMap((k) => roads.get(k) ?? []))) {
      const [rx, ry] = [r.b[0] - r.a[0], r.b[1] - r.a[1]];
      const cross = dx * ry - dy * rx;
      const sin = Math.abs(cross) / (len * Math.hypot(rx, ry) || 1);
      if (sin < 0.17) continue;
      const [ox, oy] = [r.a[0] - a[0]!, r.a[1] - a[1]!];
      const t = (ox * ry - oy * rx) / cross;
      const u = (ox * dy - oy * dx) / cross;
      if (t < 0 || t > 1 || u < 0 || u > 1) continue;
      const h = r.a[2] + (r.b[2] - r.a[2]) * u;
      if (Math.abs(a[2]! + (b[2]! - a[2]!) * t - h) > LEVEL) continue;
      const half = (r.half + CROSSING_EDGE + HALF_BED * Math.sqrt(1 - sin * sin)) / sin;
      // a road is level across: along the track it rises by its own slope
      const rise = (((r.b[2] - r.a[2]) / (rx * rx + ry * ry)) * (rx * dx + ry * dy)) / len;
      out.push({ from: s + len * t - half, to: s + len * t + half, h: [h - rise * half, h + rise * half] });
    }
    s += len;
  }
  return out.sort((p, q) => p.from - q.from);
}

/** What carries a track, with the level crossings as `street` where it is on the ground; crossings that touch are one. */
function withCrossings(carried: RailPath['spans'], crossings: readonly Crossing[], total: number): RailPath['spans'] {
  const joined: [number, number][] = [];
  for (const c of crossings) {
    const [a, b] = [Math.max(0, c.from), Math.min(total, c.to)];
    const last = joined.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else joined.push([a, b]);
  }
  const spans = [...carried];
  for (const [a, b] of joined) {
    // what is left of the crossing beside the bridges, tunnels and streets of the track
    let from = a;
    for (const [p, q] of carried) {
      if (q <= from || p >= b) continue;
      if (p > from) spans.push([from, p, 'street']);
      from = q;
    }
    if (from < b - 0.1) spans.push([from, b, 'street']);
  }
  return spans.sort((p, q) => p[0] - q[0]);
}

/** Brings a track to the height of the roads that cross it on the level, and evenly back on both sides. */
function levelCrossings(fine: Vertex[], heights: number[], s: number[], crossings: readonly Crossing[], surface: RailSource['surface']): void {
  if (!crossings.length) return;
  /** The point at `d`, which becomes one of the track. */
  const at = (d: number): { e: number; n: number; h: number } => {
    let i = 0;
    while (i < s.length - 2 && s[i + 1]! < d) i++;
    const t = Math.min(1, Math.max(0, (d - s[i]!) / (s[i + 1]! - s[i]! || 1)));
    const [a, b] = [fine[i]!, fine[i + 1]!];
    const p = { e: a.e + (b.e - a.e) * t, n: a.n + (b.n - a.n) * t, h: heights[i]! + (heights[i + 1]! - heights[i]!) * t };
    if (d - s[i]! > 0.05 && s[i + 1]! - d > 0.05) {
      fine.splice(i + 1, 0, { ...a, ...p, keep: false, isSwitch: false });
      heights.splice(i + 1, 0, p.h);
      s.splice(i + 1, 0, d);
    }
    return p;
  };
  // how much higher the road is, at the ends of each crossing
  const marks = crossings
    .flatMap((c) => ([0, 1] as const).map((k) => {
      const d = Math.min(s.at(-1)!, Math.max(0, k ? c.to : c.from));
      const p = at(d);
      return { d, off: (surface?.(p.e, p.n, c.h[k]) ?? c.h[k]) - p.h };
    }))
    .sort((a, b) => a.d - b.d);
  const back = (off: number, gap: number): number => Math.min(gap, Math.max(CROSSING_BACK, Math.abs(off) / CROSSING_SLOPE));
  const share = (d: number, reach: number): number => {
    const u = Math.min(1, d / (reach || 1e-9));
    return 1 - u * u * (3 - 2 * u);
  };
  let k = 0;
  const inside = (d: number): boolean => crossings.some((c) => d >= c.from && d <= c.to);
  s.forEach((d, i) => {
    while (k < marks.length && marks[k]!.d < d) k++;
    const [p, q] = [marks[k - 1], marks[k]];
    const gap = p && q ? q.d - p.d : Infinity;
    if (p && q && inside(d)) heights[i]! += p.off + ((q.off - p.off) * (d - p.d)) / (gap || 1);
    else heights[i]! += (p ? p.off * share(d - p.d, back(p.off, gap)) : 0) + (q ? q.off * share(q.d - d, back(q.off, gap)) : 0);
  });
}

/** Whether a track ends at `s` and the point (e, n) lies beyond that end. */
function endsBefore(line: readonly number[], s: number, e: number, n: number): boolean {
  const total = lengths(Array.from({ length: line.length / 3 }, (_, i) => ({ e: line[3 * i]!, n: line[3 * i + 1]! }))).at(-1)!;
  const last = s > total / 2;
  if (last ? s < total - 0.05 : s > 0.05) return false;
  const [p, q] = last ? [line.length - 3, line.length - 6] : [0, 3];
  const [de, dn] = [line[p]! - line[q]!, line[p + 1]! - line[q + 1]!];
  return ((e - line[p]!) * de + (n - line[p + 1]!) * dn) / (Math.hypot(de, dn) || 1) > 2;
}

/** Distance from a point to a polygon (0 inside). */
function polygonDistance(poly: Polygon, e: number, n: number): number {
  let inside = false;
  let best = Infinity;
  for (const ring of poly)
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[j]!;
      const [bx, by] = ring[i]!;
      if (ay > n !== by > n && e < ((bx - ax) * (n - ay)) / (by - ay) + ax) inside = !inside;
      const len2 = (bx - ax) ** 2 + (by - ay) ** 2;
      const t = len2 ? Math.min(1, Math.max(0, ((e - ax) * (bx - ax) + (n - ay) * (by - ay)) / len2)) : 0;
      best = Math.min(best, Math.hypot(e - ax - (bx - ax) * t, n - ay - (by - ay) * t));
    }
  return inside ? 0 : best;
}

/** The point at `at` m along a line. */
function pointOn(line: readonly number[], at: number): [number, number] {
  let s = 0;
  for (let i = 3; i < line.length; i += 3) {
    const len = Math.hypot(line[i]! - line[i - 3]!, line[i + 1]! - line[i - 2]!);
    if (s + len >= at) {
      const t = len ? (at - s) / len : 0;
      return [line[i - 3]! + (line[i]! - line[i - 3]!) * t, line[i - 2]! + (line[i + 1]! - line[i - 2]!) * t];
    }
    s += len;
  }
  return [line.at(-3)!, line.at(-2)!];
}

/** The part of a track around `s` that lies beside a platform. */
function platformAt(line: readonly number[], at: number, platforms: readonly Polygon[]): [number, number] | undefined {
  const step = 5;
  const [ce, cn] = pointOn(line, at);
  const near = platforms.filter((p) => p[0]!.some(([e, n]) => Math.hypot(e - ce, n - cn) < 2 * PLATFORM_SEARCH));
  const runs: [number, number][] = [];
  let s = 0;
  for (let i = 3; i < line.length; i += 3) {
    const [ax, ay, bx, by] = [line[i - 3]!, line[i - 2]!, line[i]!, line[i + 1]!];
    const len = Math.hypot(bx - ax, by - ay);
    for (let q = Math.ceil(s / step) * step; q < s + len; q += step) {
      if (Math.abs(q - at) > PLATFORM_SEARCH) continue;
      const t = (q - s) / len;
      const [e, n] = [ax + (bx - ax) * t, ay + (by - ay) * t];
      if (!near.some((p) => polygonDistance(p, e, n) <= PLATFORM_REACH)) continue;
      const last = runs.at(-1);
      if (last && q - last[1] <= PLATFORM_GAP) last[1] = q;
      else runs.push([q, q]);
    }
    s += len;
  }
  const away = (r: [number, number]): number => Math.max(0, r[0] - at, at - r[1]);
  const best = runs.filter((r) => r[1] - r[0] >= 20 && away(r) < 150).sort((a, b) => away(a) - away(b))[0];
  return best;
}

function countRails(file: RailsFile, drawn: readonly (readonly number[])[]): RailsCounts {
  const c: RailsCounts = { paths: file.paths.length, length: 0, tunnel: 0, bridge: 0, tunnels: 0, stations: file.stations.length, steep: 0, steepest: 0 };
  let checked = 0;
  file.paths.forEach((p, k) => {
    const line = drawn[k]!;
    const v = Array.from({ length: line.length / 3 }, (_, i) => ({ e: line[3 * i]!, n: line[3 * i + 1]!, h: line[3 * i + 2]! }));
    const s = lengths(v);
    c.length += s.at(-1)!;
    for (const [from, to, on] of p.spans) {
      if (on === 'tunnel') c.tunnels++;
      if (on !== 'street') c[on] += to - from;
    }
    if (p.kind !== 'main' || p.narrow) return;
    for (let i = 0, j = 0; i < v.length; i++) {
      while (j < v.length - 1 && s[j]! - s[i]! < 100) j++;
      if (s[j]! - s[i]! < 100) break;
      const slope = Math.abs(v[j]!.h - v[i]!.h) / (s[j]! - s[i]!);
      const len = s[i + 1]! - s[i]!;
      checked += len;
      if (slope > 0.03) c.steep += len;
      c.steepest = Math.max(c.steepest, slope);
    }
  });
  c.steep = checked ? c.steep / checked : 0;
  return c;
}

/** The rails of an area read from the GeoPackage. */
export async function railsOf(gpkg: string, area: Rect, origin: Origin, opts: { inside?: (e: number, n: number) => boolean; roads?: ClassifyOptions; heights?: () => Promise<(e: number, n: number) => number>; surface?: RailSource['surface'] } = {}): Promise<{ file: RailsFile; counts: RailsCounts; skipped: number; osm: boolean } | undefined> {
  const src = readRails(gpkg, pad(area, RAILS_MARGIN), opts.roads);
  // (the terrain is read only for lines without heights)
  const { lines, skipped } = layOpenLines(src.lines, src.lines.some((l) => l.open) && opts.heights ? await opts.heights() : () => Number.NaN);
  const built = buildRails({ ...src, lines, ...(opts.surface ? { surface: opts.surface } : {}) }, area, origin, opts.inside);
  return built && { ...built, skipped, osm: !!src.osm };
}
