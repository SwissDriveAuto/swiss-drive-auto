/**
 * Smoothness report of the driving profiles in a built package: walks the
 * through routes across every node (the pair of paved road ends that continue
 * each other within 60°, as the build pairs them) and the lines between, and
 * counts grade breaks, the vertical curvature a car feels (as vertical
 * acceleration at a speed), side-tilt flips and zero-length profile segments.
 * In a package with the road widths of the cadastral survey, also how much of
 * each class was measured and how the widths changed; in one with the lanes of
 * OpenStreetMap, how much of each class was matched, in both directions, and
 * what it got. The output has counts
 * and maxima only, no coordinates, so it can be shared; but for `--unmatched`,
 * which names the longest roads without a match.
 *
 *   node tools/map/road-report.ts <package dir> [--radius m] [--threshold pp] [--within m] [--speed km/h] [--min-width m] [--unmatched n] [--json]
 *
 * `--radius` keeps the lines with a point within that many metres of the
 * package origin (world packages: only the road tiles that reach it are
 * read). `--threshold` (default 5) is the grade change in percentage points
 * between neighbouring 2 m stretches that counts as a break, `--within`
 * (default 10 m) how far from a node a break counts as the node's,
 * `--min-width` (default 3 m) the narrowest paved road that counts.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { RoadCentreline, RoadJunction } from './types.ts';
import { classWidthOf } from './roads.ts';
import type { MatchStats, UnmatchedRoad } from '../osm-additions/format.ts';
import type { LaneWidthStats, WidthStats } from './width-stats.ts';
import { STATE_FILE, type BuildState } from './world/schedule.ts';

export interface ReportOptions {
  /** Grade change between neighbouring 2 m stretches that counts as a break, as a slope (0.05 = 5 percentage points). */
  threshold?: number;
  /** Distance from a node within which the route across it is checked, m. */
  within?: number;
  /** Speed for the vertical acceleration, m/s. */
  speed?: number;
  /** Only paved roads at least this wide (drawn width) count, m (default 3: the roads the viewer puts a car on). */
  minWidth?: number;
}

export interface RoadReport {
  lines: number;
  /** Profile segments of zero length (two knots at the same station). */
  zeroSegments: number;
  /** Nodes crossed by a through route: at junction patches and at joins (two lines, including those cut at a tile edge). */
  crossings: { junction: number; join: number };
  /** Crossings with a grade change above the threshold within `within` m of the node. */
  breaks: { junction: number; join: number };
  /** Crossings levelled on a slope: the route climbs or falls at 8 % or more 8–10 m before and after the node in the same direction, but at less than half that over the 4 m across the node. */
  levelled: { junction: number; join: number };
  /** Vertical curvature (1/m, over 2 m): per crossing its peak within `within` m of the node (largest, 95th percentile, crossings over 1/50 m), and inside the lines farther from their ends (largest, 99th percentile of the samples). */
  curvature: { crossing: number; crossingP95: number; crossingOver: number; inside: number; insideP99: number };
  /** Largest vertical acceleration at `speed` (curvature × speed²), m/s². */
  acceleration: { crossing: number; inside: number };
  /** Side tilt: changes of sign (from −2 % or less to +2 % or more, or back, within 10 m) along the lines and across the crossings (in the direction of travel), the largest jump at a join (at a junction the car is on the patch) and the steepest change per metre. */
  bank: { flipsInside: number; flipsCrossing: number; nodeJump: number; rate: number };
  /** Paved roads whose middle lies on the surface of another one that is APART higher or lower: a car on the one is lifted or dropped onto the other. How many pairs of lines, over how many metres, and the largest difference, m. */
  apart: { pairs: number; length: number; largest: number };
}

/** Two roads on one place lie apart from the first of these differences in height on, m; from the second on, one is a bridge over the other. */
const APART = [0.5, 3] as const;

interface Line {
  c: RoadCentreline;
  length: number;
  s: number[];
  h: number[];
  b: number[];
  /** Unit directions leaving the line at its start and at its end. */
  out: [[number, number], [number, number]];
}

const key = (x: number, z: number): string => `${Math.round(x * 50)},${Math.round(z * 50)}`;

/** Height and bank at s of a profile (linear between knots, held beyond its ends; robust to repeated stations). */
function at(l: Line, s: number): { h: number; b: number } {
  const n = l.s.length;
  if (s <= l.s[0]!) return { h: l.h[0]!, b: l.b[0]! };
  if (s >= l.s[n - 1]!) return { h: l.h[n - 1]!, b: l.b[n - 1]! };
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (l.s[mid]! <= s) lo = mid;
    else hi = mid;
  }
  const d = l.s[hi]! - l.s[lo]!;
  const t = d > 0 ? (s - l.s[lo]!) / d : 0;
  return { h: l.h[lo]! + (l.h[hi]! - l.h[lo]!) * t, b: l.b[lo]! + (l.b[hi]! - l.b[lo]!) * t };
}

function toLine(c: RoadCentreline): Line | undefined {
  const p = c.points;
  const prof = c.profile;
  if (!prof || prof.length < 6 || p.length < 6) return undefined;
  const dir = (i: number, j: number): [number, number] => {
    const dx = p[j * 3]! - p[i * 3]!;
    const dz = p[j * 3 + 2]! - p[i * 3 + 2]!;
    const l = Math.hypot(dx, dz) || 1;
    return [dx / l, dz / l];
  };
  const n = p.length / 3;
  let length = 0;
  for (let i = 1; i < n; i++) length += Math.hypot(p[i * 3]! - p[i * 3 - 3]!, p[i * 3 + 2]! - p[i * 3 - 1]!);
  const end = dir(n - 1, n - 2);
  return { c, length, s: prof.filter((_, i) => i % 3 === 0), h: prof.filter((_, i) => i % 3 === 1), b: prof.filter((_, i) => i % 3 === 2), out: [dir(0, 1), end] };
}

const percentile = (v: number[], q: number): number => {
  if (!v.length) return 0;
  const s = [...v].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))]!;
};

/** The largest value, 0 without any (a whole block has too many samples to spread into Math.max). */
const largest = (v: readonly number[]): number => v.reduce((a, b) => (b > a ? b : a), 0);

/** Counts sign flips of the bank (in one frame) sampled every `step` m: from ≤ −2 % to ≥ +2 % or back within 10 m. */
function flips(b: number[], step: number): number {
  let count = 0;
  const span = Math.round(10 / step);
  for (let i = 0; i < b.length; i++) {
    if (Math.abs(b[i]!) < 0.02) continue;
    for (let j = i + 1; j <= Math.min(b.length - 1, i + span); j++)
      if (Math.abs(b[j]!) >= 0.02 && Math.sign(b[j]!) !== Math.sign(b[i]!)) {
        count++;
        i = j - 1;
        break;
      }
  }
  return count;
}

/** The places where the middle of a road lies on another one at another height (`RoadReport.apart`). */
function roadsApart(roads: readonly Line[]): RoadReport['apart'] {
  const CELL = 50;
  const STEP = 2;
  interface Piece { road: number; a: [number, number]; d: [number, number]; from: number; length: number }
  const pieces = new Map<string, Piece[]>();
  roads.forEach(({ c: { points: p, width } }, road) => {
    let from = 0;
    for (let i = 3; i < p.length; i += 3) {
      const [ax, az, bx, bz] = [p[i - 3]!, p[i - 1]!, p[i]!, p[i + 2]!];
      const length = Math.hypot(bx - ax, bz - az);
      if (!length) continue;
      const piece: Piece = { road, a: [ax, az], d: [(bx - ax) / length, (bz - az) / length], from, length };
      from += length;
      const cells = (a: number, b: number): number[] => Array.from({ length: Math.floor((Math.max(a, b) + width / 2) / CELL) - Math.floor((Math.min(a, b) - width / 2) / CELL) + 1 }, (_, k) => Math.floor((Math.min(a, b) - width / 2) / CELL) + k);
      for (const x of cells(ax, bx)) for (const z of cells(az, bz)) (pieces.get(`${x},${z}`) ?? pieces.set(`${x},${z}`, []).get(`${x},${z}`)!).push(piece);
    }
  });
  const pairs = new Set<string>();
  const out = { pairs: 0, length: 0, largest: 0 };
  const own = new Set([...pieces.values()].flat());
  for (const piece of own) {
    // stations at even distances along the line, whatever its segments
    for (let s = Math.ceil(piece.from / STEP) * STEP; s < piece.from + piece.length; s += STEP) {
      const [x, z] = [0, 1].map((k) => piece.a[k]! + piece.d[k]! * (s - piece.from)) as [number, number];
      const { h } = at(roads[piece.road]!, s);
      let most = 0;
      for (const o of pieces.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`) ?? []) {
        if (o.road === piece.road) continue;
        const [dx, dz] = [x - o.a[0], z - o.a[1]];
        const t = dx * o.d[0] + dz * o.d[1];
        // (left of a direction (dx, dz) in the world frame is (dz, −dx))
        const u = dx * o.d[1] - dz * o.d[0];
        if (t < 0 || t > o.length || Math.abs(u) > roads[o.road]!.c.width / 2) continue;
        const there = at(roads[o.road]!, o.from + t);
        const by = Math.abs(there.h + there.b * u - h);
        if (by < APART[0] || by > APART[1]) continue;
        pairs.add([piece.road, o.road].sort((a, b) => a - b).join());
        most = Math.max(most, by);
      }
      if (!most) continue;
      out.length += STEP;
      out.largest = Math.max(out.largest, most);
    }
  }
  out.pairs = pairs.size;
  return out;
}

/** The report over the road lines and junction patches of a package. */
export function roadReport(lines: readonly RoadCentreline[], junctions: readonly RoadJunction[], opts: ReportOptions = {}): RoadReport {
  const threshold = opts.threshold ?? 0.05;
  const within = opts.within ?? 10;
  const v2 = (opts.speed ?? 50 / 3.6) ** 2;
  const all = lines.map(toLine).filter((l): l is Line => !!l);
  const minWidth = opts.minWidth ?? 3;
  const drivable = all.filter((l) => l.c.surface === 'paved' && l.c.width >= minWidth && !l.c.carried && !l.c.tunnel);
  const patches = new Set(junctions.map((j) => key(j.points[0]!, j.points[2]!)));
  const report: RoadReport = {
    lines: all.length,
    zeroSegments: 0,
    crossings: { junction: 0, join: 0 },
    breaks: { junction: 0, join: 0 },
    levelled: { junction: 0, join: 0 },
    curvature: { crossing: 0, crossingP95: 0, crossingOver: 0, inside: 0, insideP99: 0 },
    acceleration: { crossing: 0, inside: 0 },
    bank: { flipsInside: 0, flipsCrossing: 0, nodeJump: 0, rate: 0 },
    apart: roadsApart(all.filter((l) => l.c.surface === 'paved' && l.c.width >= minWidth && !l.c.tunnel)),
  };
  for (const l of all) for (let i = 1; i < l.s.length; i++) if (l.s[i]! <= l.s[i - 1]!) report.zeroSegments++;

  const step = 0.5;
  // inside the lines: farther than `within` from both ends
  const inside: number[] = [];
  for (const l of drivable) {
    const bs: number[] = [];
    for (let s = 0; s <= l.length; s += step) bs.push(at(l, s).b);
    report.bank.flipsInside += flips(bs, step);
    for (let s = 0; s + 1 <= l.length; s += step) report.bank.rate = Math.max(report.bank.rate, Math.abs(at(l, s + 1).b - at(l, s).b));
    for (let s = within; s <= l.length - within; s += step) inside.push(Math.abs(at(l, s + 2).h - 2 * at(l, s).h + at(l, s - 2).h) / 4);
  }

  // the nodes: ends of drivable lines at the same point
  const ends = new Map<string, { l: Line; atStart: boolean }[]>();
  for (const l of drivable) {
    const p = l.c.points;
    for (const [atStart, k] of [
      [true, 0],
      [false, p.length - 3],
    ] as const) {
      const id = key(p[k]!, p[k + 2]!);
      ends.set(id, [...(ends.get(id) ?? []), { l, atStart }]);
    }
  }
  const crossing: number[] = [];
  for (const [id, list] of ends) {
    if (list.length < 2) continue;
    const kind = patches.has(id) ? 'junction' : 'join';
    // through pairs: within 60° of straight on, the wider first, then the straighter
    const cands: { i: number; j: number; rank: number; turn: number }[] = [];
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!;
        const b = list[j]!;
        const da = a.l.out[a.atStart ? 0 : 1];
        const db = b.l.out[b.atStart ? 0 : 1];
        const turn = Math.acos(Math.max(-1, Math.min(1, -(da[0] * db[0] + da[1] * db[1]))));
        if (turn <= Math.PI / 3) cands.push({ i, j, rank: Math.min(classWidthOf(a.l.c), classWidthOf(b.l.c)), turn });
      }
    cands.sort((x, y) => y.rank - x.rank || x.turn - y.turn);
    const used = new Set<number>();
    for (const c of cands) {
      if (used.has(c.i) || used.has(c.j)) continue;
      used.add(c.i);
      used.add(c.j);
      const a = list[c.i]!;
      const b = list[c.j]!;
      // the route from a's line into the node and out along b's: x < 0 on a, x > 0 on b; bank to the left of travel
      const route = (x: number): { h: number; b: number } | undefined => {
        const [e, d] = x < 0 ? [a, -x] : [b, x];
        if (d > e.l.length) return undefined;
        const k = at(e.l, e.atStart ? d : e.l.length - d);
        // travel leaves the node along b (its direction if it starts there) and comes in along a (its direction if it ends there)
        const same = x < 0 ? !e.atStart : e.atStart;
        return { h: k.h, b: same ? k.b : -k.b };
      };
      report.crossings[kind]++;
      let broke = false;
      let peak = 0;
      const bs: number[] = [];
      for (let x = -within - 2; x <= within + 2; x += step) {
        const p = [x - 2, x - 1, x, x + 1, x + 2].map(route);
        if (p.some((q) => !q)) continue;
        const [m2, m1, z, p1, p2] = p as { h: number; b: number }[];
        if (Math.abs(x) <= within) {
          peak = Math.max(peak, Math.abs(p2!.h - 2 * z!.h + m2!.h) / 4);
          if (Math.abs(p2!.h - z!.h - (z!.h - m2!.h)) / 2 > threshold) broke = true;
        }
        bs.push(z!.b);
        report.bank.rate = Math.max(report.bank.rate, Math.abs(p1!.b - m1!.b) / 2);
      }
      crossing.push(peak);
      if (broke) report.breaks[kind]++;
      const grade = (x0: number, x1: number): number | undefined => {
        const p = route(x0);
        const q = route(x1);
        return p && q ? (q.h - p.h) / (x1 - x0) : undefined;
      };
      const before = grade(-10, -8);
      const across = grade(-2, 2);
      const after = grade(8, 10);
      if (before !== undefined && after !== undefined && across !== undefined && Math.sign(before) === Math.sign(after) && Math.min(Math.abs(before), Math.abs(after)) >= 0.08 && Math.abs(across) < 0.5 * Math.min(Math.abs(before), Math.abs(after))) report.levelled[kind]++;
      report.bank.flipsCrossing += flips(bs, step);
      const near = route(-0.01);
      const far = route(0.01);
      if (near && far && kind === 'join') report.bank.nodeJump = Math.max(report.bank.nodeJump, Math.abs(near.b - far.b));
    }
  }
  report.curvature = { crossing: largest(crossing), crossingP95: percentile(crossing, 0.95), crossingOver: crossing.filter((k) => k > 0.02).length, inside: largest(inside), insideP99: percentile(inside, 0.99) };
  report.acceleration = { crossing: report.curvature.crossing * v2, inside: report.curvature.inside * v2 };
  return report;
}

/** Reads the road lines of a world package (`roads/lines/*.json`), keeping lines within `radius` of the origin. */
export function readPackageRoads(dir: string, radius = Infinity): { lines: RoadCentreline[]; junctions: RoadJunction[] } {
  const files: string[] = [];
  const tiles = path.join(dir, 'roads', 'lines');
  if (existsSync(tiles)) {
    const manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8')) as { origin: { e0: number; n0: number }; grid: { originE: number; originN: number } };
    const size = 1000;
    for (const f of readdirSync(tiles)) {
      const m = /^(-?\d+)_(-?\d+)\.json$/.exec(f);
      if (!m) continue;
      // the tile's square in the world frame (x east, z south), to skip tiles far from the origin
      const x0 = manifest.grid.originE + Number(m[1]) * size - manifest.origin.e0;
      const z0 = manifest.origin.n0 - (manifest.grid.originN - Number(m[2]) * size);
      const dx = Math.max(0, x0 - 0, 0 - (x0 + size));
      const dz = Math.max(0, z0 - 0, 0 - (z0 + size));
      if (Math.max(dx, dz) <= radius) files.push(path.join(tiles, f));
    }
  }
  const lines: RoadCentreline[] = [];
  const junctions: RoadJunction[] = [];
  const near = (p: number[]) => {
    for (let i = 0; i < p.length; i += 3) if (Math.max(Math.abs(p[i]!), Math.abs(p[i + 2]!)) <= radius) return true;
    return false;
  };
  for (const f of files) {
    const file = JSON.parse(readFileSync(f, 'utf8')) as { lines: RoadCentreline[]; junctions?: RoadJunction[] };
    for (const l of file.lines) if (near(l.points)) lines.push(l);
    for (const j of file.junctions ?? []) if (near(j.points.slice(0, 3))) junctions.push(j);
  }
  return { lines, junctions };
}

/** The measured widths of a package, from the state of its build; undefined without the survey. */
export function readWidthStats(dir: string): WidthStats[] | undefined {
  const file = path.join(dir, STATE_FILE);
  if (!existsSync(file)) return undefined;
  return (JSON.parse(readFileSync(file, 'utf8')) as BuildState).jobs.roads?.result.widths as WidthStats[] | undefined;
}

export interface LaneReport {
  /** Per file of additions. */
  matching: { classes: MatchStats[]; unmatched: UnmatchedRoad[] }[];
  widths: LaneWidthStats[];
}

/** The lanes of a package and how its roads were matched with OpenStreetMap, from the state of its build; undefined without them. */
export function readLaneReport(dir: string): LaneReport | undefined {
  const file = path.join(dir, STATE_FILE);
  if (!existsSync(file)) return undefined;
  const roads = (JSON.parse(readFileSync(file, 'utf8')) as BuildState).jobs.roads?.result;
  return roads?.lanes ? { matching: roads.matching as LaneReport['matching'], widths: roads.laneWidths as LaneWidthStats[] } : undefined;
}

function printLanes({ matching, widths }: LaneReport, unmatched: number): void {
  const km = (m: number): string => (m / 1000).toFixed(1);
  const share = (m: number, of: number): string => `${Math.round((100 * m) / (of || 1))} %`;
  for (const { classes, unmatched: list } of matching)
    for (const side of ['tlm', 'osm'] as const) {
      console.log(side === 'tlm' ? 'roads of swissTLM3D that found their road in OpenStreetMap:' : 'roads of OpenStreetMap that a line of swissTLM3D found:');
      for (const c of classes.filter((x) => x.side === side).sort((a, b) => b.length - a.length)) console.log(`  ${c.kind}: ${c.foundLines} of ${c.lines} lines, ${share(c.foundLength, c.length)} of ${km(c.length)} km; without a match ${c.lines - c.foundLines} lines, ${km(c.length - c.foundLength)} km; with lanes ${share(c.lanesLength, c.length)}${c.besideLength ? ` (${share(c.besideLength, c.length)} from the road before and after)` : ''}`);
      if (unmatched) for (const u of list.filter((x) => x.side === side).slice(0, unmatched)) console.log(`    without a match: ${u.id} ${u.kind} ${u.length} m`);
    }
  console.log('lanes and widths from OpenStreetMap, as drawn (lanes in the direction of the line + against it):');
  for (const w of widths) console.log(`  ${w.kind} (${w.width} m): lanes known ${share(w.lanes, w.length)} of ${km(w.length)} km, width as tagged ${share(w.tagged, w.length)}, width by the lanes ${share(w.byLanes, w.length)}; ${Object.entries(w.layouts).map(([k, v]) => `${k}: ${km(v)} km`).join(', ')}`);
}

function main(argv: string[]): void {
  const dir = argv.find((a, i) => !a.startsWith('--') && !argv[i - 1]?.startsWith('--'));
  if (!dir) {
    console.log('usage: node tools/map/road-report.ts <package dir> [--radius m] [--threshold pp] [--within m] [--speed km/h] [--min-width m] [--unmatched n] [--json]');
    process.exitCode = 1;
    return;
  }
  const opt = (name: string, def: number): number => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 ? Number(argv[i + 1]) : def;
  };
  const speed = opt('speed', 50);
  const { lines, junctions } = readPackageRoads(dir, opt('radius', Infinity));
  const r = roadReport(lines, junctions, { threshold: opt('threshold', 5) / 100, within: opt('within', 10), speed: speed / 3.6, minWidth: opt('min-width', 3) });
  const widths = readWidthStats(dir);
  const lanes = readLaneReport(dir);
  if (argv.includes('--json')) {
    console.log(JSON.stringify({ ...r, ...(widths ? { widths } : {}), ...(lanes ? { lanes } : {}) }, null, 2));
    return;
  }
  const f = (v: number, d = 1) => v.toFixed(d);
  console.log(`${r.lines} lines, ${r.zeroSegments} zero-length profile segments; paved roads from ${opt('min-width', 3)} m wide:`);
  console.log(`through routes across ${r.crossings.junction} junctions and ${r.crossings.join} joins: grade breaks over ${opt('threshold', 5)} pp within ${opt('within', 10)} m at ${r.breaks.junction} junctions and ${r.breaks.join} joins; levelled on a slope: ${r.levelled.junction} junctions, ${r.levelled.join} joins`);
  console.log(`vertical curvature (1/m over 2 m): per crossing max ${f(r.curvature.crossing, 4)} (p95 ${f(r.curvature.crossingP95, 4)}, ${r.curvature.crossingOver} crossings over 1/50 m), inside lines max ${f(r.curvature.inside, 4)} (p99 ${f(r.curvature.insideP99, 4)})`);
  console.log(`vertical acceleration at ${speed} km/h: across nodes max ${f(r.acceleration.crossing)} m/s², inside lines max ${f(r.acceleration.inside)} m/s²`);
  console.log(`side tilt: ${r.bank.flipsInside} sign flips inside lines, ${r.bank.flipsCrossing} across nodes; largest jump at a join ${f(r.bank.nodeJump * 100, 2)} %, steepest change ${f(r.bank.rate * 100, 2)} %/m`);
  console.log(`roads that lie on each other ${APART[0]} to ${APART[1]} m apart in height: ${r.apart.pairs} pairs of lines, over ${r.apart.length} m, up to ${f(r.apart.largest)} m`);
  if (lanes) printLanes(lanes, opt('unmatched', 0));
  if (!widths) return;
  console.log('road widths from the cadastral survey (whole package; change against the class at 5, 25, 50, 75 and 95 % of the length):');
  for (const w of widths) {
    const share = (m: number) => `${Math.round((100 * m) / (w.length || 1))} %`;
    console.log(`  ${w.kind} (${w.width} m): ${w.lines} lines, ${f(w.length / 1000)} km: measured ${share(w.measured)}, at a limit ${share(w.limit)}, from the roads beside ${share(w.beside)}, not measured ${share(w.length - w.measured - w.limit - w.beside)}; change ${w.change.map((c) => `${c > 0 ? '+' : ''}${f(c)}`).join(' / ') || '-'} m`);
  }
  const divided = widths.flatMap((w) => (w.divided ? [{ kind: w.kind, ...w.divided }] : []));
  if (!divided.length) return;
  const all = { kind: 'all', length: 0, known: 0, checked: 0, close: 0 };
  for (const d of divided) for (const k of ['length', 'known', 'checked', 'close'] as const) all[k] += d[k];
  console.log('of them the carriageways of divided roads (drawn from their line, the inner edge, to the measured outer edge):');
  for (const d of [...divided, all]) console.log(`  ${d.kind}: ${f(d.length / 1000)} km, with a width of the survey ${Math.round((100 * d.known) / (d.length || 1))} %; of ${f(d.checked / 1000)} km measured there, within 0.5 m of the survey ${Math.round((100 * d.close) / (d.checked || 1))} %`);
}

if (import.meta.main) main(process.argv.slice(2));
