/**
 * The mapped airports (tools/osm-additions/airports.ts) on the drawn map: each runway with what its markings need, the
 * yellow lines of the taxiways and the paved ground in squares, the holding lines, parked aircraft on the stands with
 * their boarding bridges, the lights, the windsocks and the fence.
 * See tools/map/README.md, "Airports".
 *
 * Everything lies on the terrain as it is: no height changes. The paved ground only says where a car drives as on a road,
 * and the fence stops it.
 */
import { clipHalfPlane, pointInPolygon } from '../../house/geometry.ts';
import { crosses, inFrame, left, overlap, plus, ringOf, type Box, type V } from '../../lib/box.ts';
import { boundingRect, pad, rectsOverlap, signedArea, type Polygon, type Rect } from '../../lib/geometry.ts';
import { distance, footOf, type P } from '../../lib/polyline.ts';
import { noseOf } from '../../osm-additions/airports.ts';
import type { HoldingKind, LightKind, MappedAirport } from '../../osm-additions/format.ts';
import type { NetLine } from '../road-network.ts';
import { fencePieces } from './airport-fence.ts';
import { AIRCRAFT, DOOR, type AircraftSize, type LightColour, type MapObject } from './objects-format.ts';

/** How far around a tile the airports are read, m: a whole airport, as its aircraft make room for each other. */
export const AIRPORT_REACH = 5000;
/** The side of the squares in which the yellow lines are kept, m. A divisor of the side of a tile. */
const SQUARE = 250;
/** From this runway length on, airliners fly there, m. */
const AIRLINERS = 1800;
/** The least length of the yellow line of a stand for an airliner, and for a large one, m. */
const STAND_LINE = { medium: 45, large: 100 } as const;
/** Free space around a parked aircraft, m. */
const CLEAR = 2;
/** A boarding bridge: from the door of the aircraft to the nearest gate above the ground floor, m. It keeps `clear` from the fuselage and the other aircraft, and is at most `inside` in the building. */
const BRIDGE = { least: 6, most: 38, clear: 1.5, inside: 8 } as const;
/** Half the bar across the end of the yellow line of a stand, m. */
const STOP_BAR = 1.5;

/**
 * The lights that are made up where none are mapped, at the spacing of ICAO Annex 14 (volume I, chapter 5.3), m: along
 * the edges of a runway, across its thresholds and ends, along the edges of a taxiway. `beside`: from the edge of the
 * paving. The last part of a runway (`caution`) has yellow lights for who comes from the other end.
 */
const LIGHTS = { edge: 60, threshold: 3, end: 6, taxiway: 30, beside: 1.5, caution: 600 } as const;
/** A runway with this many mapped lights has its own, and so has a taxiway with one this near, m. */
const MAPPED = { edge: 4, taxiway: 1500 } as const;
/** Beside a taxiway its edge is at most this far, m; else it is on an apron, which has no such lights. */
const TAXIWAY_EDGE = 20;
/** Two made-up lights are not nearer to each other than this, m. */
const APART = 12;
/** A lamp stands only where the paving ends at most this far away, m. */
const INSET = 2;
/** The kinds that stand on the ground as small lamps; the others lie in the paving. */
const RAISED: ReadonlySet<string> = new Set<LightKind>(['edge', 'threshold', 'approach', 'taxiway-edge', 'guard']);

export interface AirportCounts {
  runways: number;
  /** The yellow lines, m. */
  lines: number;
  holdings: number;
  aircraft: number;
  /** Boarding bridges. */
  bridges: number;
  lights: number;
  windsocks: number;
  /** m. */
  fence: number;
}

export interface AirportSources {
  /** The tile, whose west and south edges belong to it. */
  rect: Rect;
  origin: { e0: number; n0: number };
  /** What the additions have in the tile and `AIRPORT_REACH` around it. */
  parts: readonly MappedAirport[];
  /** The paved ground of swissTLM3D (runways, taxiways and aprons) that meets the tile. */
  paving?: readonly Polygon[];
  /** The buildings around a place where an aircraft may stand. */
  buildings: (around: Rect) => readonly Polygon[];
  /** The drawn roads in the tile and just beside it: a fence is open there. */
  roads?: readonly NetLine[];
}

const cm = (v: number): number => Math.round(v * 100) / 100 || 0;
const turn = ([e, n]: V): number => Number((((Math.atan2(e, n) + 2 * Math.PI) % (2 * Math.PI)) % 6.2831).toFixed(4));
const lengthOf = (pts: readonly P[]): number => pts.reduce((s, p, i) => (i ? s + distance(pts[i - 1]!, p) : 0), 0);
const id = (o: MappedAirport): number => Number(o.osm.slice(1));

const runwayBox = ({ line: [a, b], width }: MappedAirport): Box => {
  const l = distance(a!, b!);
  return { at: [(a![0] + b![0]) / 2, (a![1] + b![1]) / 2], dir: [(b![0] - a![0]) / l, (b![1] - a![1]) / l], half: [l / 2, width! / 2] };
};

/** Where a longer paved runway crosses this one: from and to, m from its middle. Only the markings of the longer one go on there. */
function gapsOf(own: Box, others: readonly Box[]): [number, number][] {
  return others.flatMap((o): [number, number][] => {
    if (o.half[0] < own.half[0] || (o.half[0] === own.half[0] && o.at[0] <= own.at[0]) || !overlap(own, o)) return [];
    // along the two edges and the middle of the other one
    const at = [-1, 0, 1].flatMap((k) => {
      const [p, q] = [-1, 1].map((e) => inFrame(own, plus(o.at, o.dir, e * o.half[0], left(o.dir), k * o.half[1]))) as [V, V];
      return [-own.half[1], own.half[1]].flatMap((t) => {
        const f = (t - p[1]) / (q[1] - p[1]);
        return f >= 0 && f <= 1 ? [p[0] + f * (q[0] - p[0])] : [];
      });
    });
    return at.length ? [[cm(Math.max(-own.half[0], Math.min(...at))), cm(Math.min(own.half[0], Math.max(...at)))]] : [];
  }).sort((a, b) => a[0] - b[0]);
}

/** Cuts lines at the edges of the squares, and gives the pieces of each square: its key is its south-west corner. */
function inSquares(lines: readonly { osm: string; pts: readonly P[] }[]): Map<string, { osm: string; pts: P[] }[]> {
  const out = new Map<string, { osm: string; pts: P[] }[]>();
  for (const { osm, pts } of lines) {
    let last: { key: string; pts: P[] } | undefined;
    for (let i = 0; i + 1 < pts.length; i++) {
      const [a, b] = [pts[i]!, pts[i + 1]!];
      const at = (t: number): P => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      const cuts = [0, 1];
      for (const k of [0, 1] as const) {
        const [from, to] = [Math.min(a[k], b[k]), Math.max(a[k], b[k])];
        for (let v = Math.floor(from / SQUARE + 1) * SQUARE; v < to; v += SQUARE) cuts.push((v - a[k]) / (b[k] - a[k]));
      }
      cuts.sort((p, q) => p - q);
      for (let c = 0; c + 1 < cuts.length; c++) {
        if (cuts[c + 1]! - cuts[c]! < 1e-9) continue;
        const [e, n] = at((cuts[c]! + cuts[c + 1]!) / 2);
        const key = `${Math.floor(e / SQUARE) * SQUARE},${Math.floor(n / SQUARE) * SQUARE}`;
        if (last?.key !== key) {
          last = { key, pts: [at(cuts[c]!)] };
          const list = out.get(key);
          if (list) list.push({ osm, pts: last.pts });
          else out.set(key, [{ osm, pts: last.pts }]);
        }
        last.pts.push(at(cuts[c + 1]!));
      }
    }
  }
  return out;
}

/** The part of a closed ring in the square with this south-west corner, closed again; empty when nothing is. */
function ringIn(ring: readonly [number, number][], e: number, n: number): [number, number][] {
  let rest = ring.slice(0, -1);
  for (const f of [(p: readonly [number, number]) => p[0] - e, (p: readonly [number, number]) => e + SQUARE - p[0], (p: readonly [number, number]) => p[1] - n, (p: readonly [number, number]) => n + SQUARE - p[1]]) if (rest.length) rest = clipHalfPlane(rest, f);
  return rest.length > 2 && Math.abs(signedArea([...rest, rest[0]!])) > 0.1 ? rest : [];
}

/** The place of an aircraft whose nose is on the end of the line of its stand. */
const parked = (line: readonly P[], size: AircraftSize): Box => {
  const { at, dir } = noseOf(line);
  const { length, span } = AIRCRAFT[size];
  return { at: plus(at, dir, -length / 2), dir, half: [length / 2, span / 2] };
};
const wider = (b: Box, m: number): Box => ({ ...b, half: [b.half[0] + m, b.half[1] + m] });
/** The body and the wings of an aircraft in its box: a boarding bridge of the data stands beside the nose, before the wings. */
const shapeOf = (b: Box): Box[] => [{ ...b, half: [b.half[0], b.half[1] * 0.12] }, { ...b, at: plus(b.at, b.dir, -b.half[0] * 0.2), half: [b.half[0] * 0.55, b.half[1]] }];

/** Aircraft on three of four stands: the largest that has room between those before it, the buildings and the taxiways. */
function aircraftOn(src: AirportSources): { stand: MappedAirport; size: AircraftSize; box: Box }[] {
  const runways = src.parts.filter((p) => p.kind === 'runway');
  const taxiways = src.parts.filter((p) => p.kind === 'taxiway');
  const out: { stand: MappedAirport; size: AircraftSize; box: Box }[] = [];
  const stands = src.parts.filter((p) => p.kind === 'stand').sort((a, b) => lengthOf(b.line) - lengthOf(a.line) || id(a) - id(b));
  for (const stand of stands) {
    if (id(stand) % 4 === 0) continue;
    const at = stand.line.at(-1)!;
    const length = lengthOf(stand.line);
    const big = length >= STAND_LINE.medium && runways.some((r) => distance(...(r.line as [P, P])) >= AIRLINERS && footOf(r.line, at).d < AIRPORT_REACH / 2);
    // (one in three of the stands with room for it has a large one)
    const sizes: AircraftSize[] = big ? [...(length >= STAND_LINE.large && id(stand) % 3 === 0 ? (['large'] as const) : []), 'medium'] : ['small'];
    for (const size of sizes) {
      const box = parked(stand.line, size);
      const room = wider(box, CLEAR);
      if (out.some((o) => overlap(room, o.box))) continue;
      if (taxiways.some((t) => t.line.some((p, i) => i > 0 && crosses(room, t.line[i - 1]!, p)))) continue;
      const around = boundingRect([[ringOf(room)]]);
      const solid = shapeOf(box).map((b) => wider(b, CLEAR));
      if (src.buildings(around).some(([outer]) => pointInPolygon([...box.at], outer!) || outer!.some((p, i) => i > 0 && solid.some((b) => crosses(b, outer![i - 1]!, p))))) continue;
      out.push({ stand, size, box });
      break;
    }
  }
  return out;
}

interface Bridge {
  door: V;
  /** To the gate. */
  dir: V;
  length: number;
}

/** The bridge from the front left door of an aircraft to a free gate; the gate is not free any more. */
function bridgeOf({ size, box }: { size: AircraftSize; box: Box }, gates: Set<P>, others: readonly Box[], src: AirportSources): Bridge | undefined {
  if (size === 'small') return undefined;
  const { behind, beside } = DOOR[size];
  const door = plus(box.at, box.dir, box.half[0] - behind, left(box.dir), beside);
  const fuselage: Box = { ...box, half: [box.half[0], beside + 0.1] };
  // (a gate on the other side of a pier is not the one)
  const through = (at: P, d: number): boolean => {
    const [e, n] = plus(at, [(door[0] - at[0]) / d, (door[1] - at[1]) / d], Math.min(BRIDGE.inside, d));
    return src.buildings(pad({ minE: e, minN: n, maxE: e, maxN: n }, 1)).some(([outer]) => pointInPolygon([e, n], outer!));
  };
  const found = [...gates].map((at) => ({ at, d: distance(at, door) })).filter(({ d }) => d >= BRIDGE.least && d <= BRIDGE.most).sort((a, b) => a.d - b.d)
    // (it comes from the left or from ahead, and not over the nose)
    .find(({ at, d }) => !crosses(fuselage, plus(door, [(at[0] - door[0]) / d, (at[1] - door[1]) / d], BRIDGE.clear), at) && !others.some((o) => crosses(o, door, at, BRIDGE.clear)) && !through(at, d));
  if (!found) return undefined;
  gates.delete(found.at);
  return { door, dir: [(found.at[0] - door[0]) / found.d, (found.at[1] - door[1]) / found.d], length: found.d };
}

interface Light {
  at: V;
  colour: LightColour;
  /** Where its beam goes; without it, all round. */
  beam?: V;
  raised: boolean;
}

/** The lights that are mapped. */
function mappedLight({ line: [at, to], detail }: MappedAirport): Light {
  const [kind, colour] = detail!.split(' ') as [LightKind, LightColour];
  const l = distance(at!, to!);
  return { at: at!, colour, raised: RAISED.has(kind), ...(l > 0.5 ? { beam: [(to![0] - at![0]) / l, (to![1] - at![1]) / l] as V } : {}) };
}

/** The lights of a runway without mapped ones. */
function runwayLights({ line: [a, b], width, displaced }: MappedAirport): Light[] {
  const length = distance(a!, b!);
  const dir: V = [(b![0] - a![0]) / length, (b![1] - a![1]) / length];
  const back: V = [-dir[0], -dir[1]];
  const out: Light[] = [];
  const at = (s: number, side: number): V => plus(a!, dir, s, left(dir), side);
  const half = width! / 2 + LIGHTS.beside;
  const n = Math.max(1, Math.round(length / LIGHTS.edge));
  const caution = Math.min(LIGHTS.caution, length / 3);
  for (let i = 0; i <= n; i++) {
    const s = (i * length) / n;
    for (const side of [half, -half])
      // (who flies along `dir` sees the beams that go back)
      for (const [beam, rest] of [[back, length - s], [dir, s]] as const) out.push({ at: at(s, side), colour: rest < caution ? 'yellow' : 'white', beam, raised: true });
  }
  const across = (s: number, every: number, colour: LightColour, beam: V): void => {
    const k = Math.max(1, Math.round(width! / every));
    for (let i = 0; i <= k; i++) out.push({ at: at(s, -width! / 2 + (i * width!) / k), colour, beam, raised: true });
  };
  across(displaced![0], LIGHTS.threshold, 'green', back);
  across(length - displaced![1], LIGHTS.threshold, 'green', dir);
  across(length + LIGHTS.beside, LIGHTS.end, 'red', back);
  across(-LIGHTS.beside, LIGHTS.end, 'red', dir);
  return out;
}

/** Blue lights at both edges of the taxiways in or near the tile, where the paving ends beside them. */
function taxiwayLights(taxiways: readonly MappedAirport[], paving: readonly { p: Polygon; r: Rect }[], near: Rect, runways: readonly MappedAirport[]): Light[] {
  const out: Light[] = [];
  const within = (r: Rect, [e, n]: P): boolean => e >= r.minE && e <= r.maxE && n >= r.minN && n <= r.maxN;
  const paved = (q: P): boolean => paving.some(({ p: [outer, ...holes], r }) => within(r, q) && pointInPolygon([q[0], q[1]], outer!) && !holes.some((h) => pointInPolygon([q[0], q[1]], h)));
  const onRunway = (q: P): boolean => runways.some((r) => footOf(r.line, q).d < r.width! / 2 + LIGHTS.beside + 1);
  for (const { line } of taxiways)
    for (let i = 0; i + 1 < line.length; i++) {
      const [a, b] = [line[i]!, line[i + 1]!];
      const l = distance(a, b);
      if (l < 1) continue;
      const dir: V = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
      const n = Math.max(1, Math.round(l / LIGHTS.taxiway));
      for (let k = 0; k < n; k++) {
        const at = plus(a, dir, ((k + 0.5) * l) / n);
        if (!within(near, at) || !paved(at)) continue;
        for (const side of [1, -1]) {
          let d = 0.5;
          while (d <= TAXIWAY_EDGE && paved(plus(at, left(dir), side * d))) d += 0.5;
          if (d > TAXIWAY_EDGE) continue;
          const q = plus(at, left(dir), side * (d + 0.5));
          if (!onRunway(q) && !out.some((o) => distance(o.at, q) < APART)) out.push({ at: q, colour: 'blue', raised: true });
        }
      }
    }
  return out;
}

/** What one tile has of airports. A runway is in every tile that it reaches into, all else in one. */
export function placeAirports(src: AirportSources): { objects: MapObject[]; counts: AirportCounts } {
  const { rect, origin, parts } = src;
  const inside = ([e, n]: P): boolean => e >= rect.minE && e < rect.maxE && n >= rect.minN && n < rect.maxN;
  const place = ([e, n]: P): { x: number; z: number } => ({ x: cm(e - origin.e0), z: cm(origin.n0 - n) });
  const counts: AirportCounts = { runways: 0, lines: 0, holdings: 0, aircraft: 0, bridges: 0, lights: 0, windsocks: 0, fence: 0 };
  const objects: MapObject[] = [];
  const runways = parts.filter((p) => p.kind === 'runway');
  const hard = runways.filter((r) => r.detail !== 'grass').map((r) => ({ r, box: runwayBox(r) }));
  const tile: Box = { at: [(rect.minE + rect.maxE) / 2, (rect.minN + rect.maxN) / 2], dir: [1, 0], half: [(rect.maxE - rect.minE) / 2, (rect.maxN - rect.minN) / 2] };
  for (const r of runways) {
    const box = runwayBox(r);
    const [first, second] = r.stopway!;
    // with the paving beyond its ends
    if (!overlap(tile, { ...box, at: plus(box.at, box.dir, (second - first) / 2), half: [box.half[0] + (first + second) / 2, box.half[1]] })) continue;
    if (inside(box.at)) counts.runways++;
    const gaps = r.detail === 'grass' ? [] : gapsOf(box, hard.filter((o) => o.r !== r).map((o) => o.box));
    objects.push({
      kind: 'runway', osm: r.osm, ...place(box.at), heading: turn(box.dir), length: cm(2 * box.half[0]), width: cm(r.width!), surface: r.detail === 'grass' ? 'grass' : 'asphalt',
      names: r.names!.split('/') as [string, string], displaced: r.displaced!.map(cm) as [number, number], stopway: r.stopway!.map(cm) as [number, number], ...(gaps.length ? { gaps } : {}),
    });
  }
  const near = pad(rect, SQUARE);
  const stands = parts.filter((p) => p.kind === 'stand' && p.detail === 'line').flatMap(({ osm, line }) => {
    const { at, dir } = noseOf(line);
    return [{ osm, pts: line }, { osm, pts: [plus(at, left(dir), STOP_BAR), plus(at, left(dir), -STOP_BAR)] }];
  });
  const lines = [...parts.filter((p) => p.kind === 'taxiway').map(({ osm, line }) => ({ osm, pts: line })), ...stands].filter((l) => rectsOverlap(boundingRect([[l.pts.map(([e, n]): [number, number] => [e, n])]]), near));
  for (const [key, pieces] of [...inSquares(lines)].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const [e, n] = key.split(',').map((v) => Number(v) + SQUARE / 2) as [number, number];
    if (!inside([e, n])) continue;
    counts.lines += pieces.reduce((s, p) => s + lengthOf(p.pts), 0);
    objects.push({ kind: 'taxi-lines', osm: pieces[0]!.osm, ...place([e, n]), paths: pieces.map((p) => p.pts.flatMap((q) => [cm(q[0] - e), cm(n - q[1])])) });
  }
  // (the rings of a square together, holes too: a place is on it when it is in an odd number of them)
  const paved = (src.paving ?? []).map((p) => ({ p, r: boundingRect([p]) })).filter(({ r }) => rectsOverlap(r, rect));
  if (paved.length)
    for (let e = rect.minE; e < rect.maxE; e += SQUARE)
      for (let n = rect.minN; n < rect.maxN; n += SQUARE) {
        const square = { minE: e, minN: n, maxE: e + SQUARE, maxN: n + SQUARE };
        for (const { p } of paved.filter(({ r }) => rectsOverlap(r, square))) {
          const rings = p.map((ring) => ringIn(ring, e, n)).filter((r) => r.length);
          const at: P = [e + SQUARE / 2, n + SQUARE / 2];
          if (rings.length) objects.push({ kind: 'paving', ...place(at), paths: rings.map((r) => r.flatMap((q) => [cm(q[0] - at[0]), cm(at[1] - q[1])])) });
        }
      }
  for (const { osm, line, detail } of parts.filter((p) => p.kind === 'holding')) {
    const [a, b] = line as [P, P];
    const at: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    if (!inside(at)) continue;
    counts.holdings++;
    const width = distance(a, b);
    objects.push({ kind: 'holding-line', osm, ...place(at), heading: turn(left([(b[0] - a[0]) / width, (b[1] - a[1]) / width])), width: cm(width), holding: detail as HoldingKind });
  }
  if (parts.some((p) => p.kind === 'stand' && inside(p.line.at(-1)!))) {
    const all = aircraftOn(src);
    const gates = new Set(parts.filter((p) => p.kind === 'gate' && p.detail === 'upper').map((p) => p.line[0]!));
    for (const { stand, size, box } of all) {
      const bridge = bridgeOf({ size, box }, gates, all.flatMap((o) => (o.box === box ? [] : shapeOf(o.box))), src);
      // (in the tile of its nose, as the stand)
      if (!inside(stand.line.at(-1)!)) continue;
      counts.aircraft++;
      objects.push({ kind: 'aircraft', osm: stand.osm, ...place(box.at), heading: turn(box.dir), size });
      if (!bridge) continue;
      counts.bridges++;
      objects.push({ kind: 'boarding-bridge', osm: stand.osm, ...place(bridge.door), heading: turn(bridge.dir), length: cm(bridge.length), size });
    }
  }
  // ---- the lights: mapped ones, else at the usual places beside a long paved runway and the taxiways around it
  const mapped = parts.filter((p) => p.kind === 'light');
  const [edges, taxi] = ['edge ', 'taxiway-'].map((k) => mapped.filter((p) => p.detail!.startsWith(k)));
  const long = hard.map(({ r }) => r).filter((r) => distance(r.line[0]!, r.line[1]!) >= AIRLINERS);
  const reach = pad(rect, TAXIWAY_EDGE + LIGHTS.taxiway);
  const lights = [
    ...mapped.map(mappedLight),
    ...long.filter((r) => edges!.filter((l) => footOf(r.line, l.line[0]!).d < r.width! / 2 + 15).length < MAPPED.edge).flatMap((r) => runwayLights(r).filter((l) => !hard.some((o) => o.r !== r && footOf(o.r.line, l.at).d < o.r.width! / 2))),
    ...taxiwayLights(parts.filter((p) => p.kind === 'taxiway' && rectsOverlap(boundingRect([[p.line.map(([e, n]): [number, number] => [e, n])]]), reach) && long.some((r) => footOf(r.line, p.line[0]!).d < MAPPED.taxiway) && !taxi!.some((l) => distance(l.line[0]!, p.line[0]!) < MAPPED.taxiway)), paved, reach, runways),
  ];
  const groups = new Map<string, { at: P; light: Light; points: V[] }>();
  // (in the middle of the paving no lamp stands: it lies in it)
  const amid = ([e, n]: V): boolean => [[INSET, 0], [-INSET, 0], [0, INSET], [0, -INSET]].every(([x, y]) => paved.some(({ p: [outer, ...holes] }) => pointInPolygon([e + x!, n + y!], outer!) && !holes.some((h) => pointInPolygon([e + x!, n + y!], h))));
  for (const found of lights) {
    if (!inside(found.at)) continue;
    counts.lights++;
    const light = found.raised && amid(found.at) ? { ...found, raised: false } : found;
    const [e, n] = light.at.map((v) => (Math.floor(v / SQUARE) + 0.5) * SQUARE) as [number, number];
    const key = [e, n, light.colour, light.beam ? turn(light.beam).toFixed(2) : '', light.raised].join();
    const group = groups.get(key);
    if (group) group.points.push(light.at);
    else groups.set(key, { at: [e, n], light, points: [light.at] });
  }
  for (const [, { at, light, points }] of [...groups].sort(([a], [b]) => (a < b ? -1 : 1)))
    objects.push({ kind: 'airport-lights', ...place(at), ...(light.beam ? { heading: turn(light.beam) } : {}), paths: [points.flatMap(([e, n]) => [cm(e - at[0]), cm(at[1] - n)])], colour: light.colour, ...(light.raised ? { raised: true as const } : {}) });
  for (const { osm, line } of parts.filter((p) => p.kind === 'windsock')) {
    if (!inside(line[0]!)) continue;
    counts.windsocks++;
    objects.push({ kind: 'windsock', osm, ...place(line[0]!) });
  }
  // ---- the fence: open where a road goes through
  const beside = pad(rect, 2);
  const byHeight = new Map<number, { osm: string; pts: P[] }[]>();
  for (const { osm, line, height } of parts.filter((p) => p.kind === 'fence' && rectsOverlap(boundingRect([[p.line.map(([e, n]): [number, number] => [e, n])]]), beside)))
    byHeight.set(height!, [...(byHeight.get(height!) ?? []), ...fencePieces(line, src.roads ?? [], beside).map((pts) => ({ osm, pts }))]);
  for (const [height, pieces] of [...byHeight].sort(([a], [b]) => a - b))
    for (const [key, own] of [...inSquares(pieces)].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const [e, n] = key.split(',').map((v) => Number(v) + SQUARE / 2) as [number, number];
      if (!inside([e, n])) continue;
      counts.fence += own.reduce((s, p) => s + lengthOf(p.pts), 0);
      objects.push({ kind: 'airport-fence', osm: own[0]!.osm, ...place([e, n]), height, paths: own.map((p) => p.pts.flatMap((q) => [cm(q[0] - e), cm(n - q[1])])) });
    }
  return { objects, counts };
}

/** The counts of several tiles in words, for the build log. */
export function airportsLine(list: readonly AirportCounts[]): string | undefined {
  const sum = (k: keyof AirportCounts): number => list.reduce((s, c) => s + c[k], 0);
  return list.length ? `objects: ${sum('runways')} runways, ${(sum('lines') / 1000).toFixed(1)} km of yellow lines, ${sum('holdings')} holding lines, ${sum('aircraft')} parked aircraft, ${sum('bridges')} boarding bridges, ${sum('lights')} lights, ${sum('windsocks')} windsocks, ${(sum('fence') / 1000).toFixed(1)} km of fence` : undefined;
}
