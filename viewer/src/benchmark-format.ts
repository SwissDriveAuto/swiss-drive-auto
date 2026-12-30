/**
 * The file format of the benchmark's frame reports (pure, Node-safe: the user store validates with it): the types and
 * `checkBenchmark`. The recorder, the sweep, the public form and the text tables are in benchmark-report.ts.
 */
import { formatId } from '../../tools/lib/format-id.ts';
import { isIso, isNum, isObj, isSlug, Problems } from './race-model.ts';
import type { FrameSummary } from './stats.ts';

export const BENCHMARK_FORMAT = formatId('benchmark');

/** A run of the three parts, a sweep, a run of an own route, or a recording while playing. */
export type BenchmarkKind = 'run' | 'sweep' | 'route' | 'play';
export const BENCHMARK_KINDS: readonly BenchmarkKind[] = ['run', 'sweep', 'route', 'play'];

/** The flight, the town drive, the fast drive, an own route, free play, a step of the sweep. */
export type PartName = 'fly' | 'town' | 'fast' | 'route' | 'play' | 'sweep';

/** What the sweep switches off, one at a time. */
export const SWEEP_ITEMS = ['trees', 'grass', 'lampsAndCars', 'streetObjects', 'pavements', 'farBuildings', 'facades', 'surfaces', 'shadows', 'haze', 'antialias', 'halfResolution'] as const;
export type SweepItem = (typeof SWEEP_ITEMS)[number];

/** How the player (or the benchmark's camera) moves. */
export type MoveMode = 'walk' | 'fly' | 'drive' | 'race' | 'train';

/** Frame statistics of a part or a second. */
export interface FrameStats extends FrameSummary {
  /** Frames longer than 33 ms and 50 ms. */
  over33: number;
  over50: number;
  /** Mean JavaScript time of a frame, ms. */
  jsMs: number;
  /** Mean GPU time of a frame, ms, where the browser has the timer query. */
  gpuMs?: number;
  /** Mean draw calls and triangles of a frame. */
  calls: number;
  triangles: number;
}

/** Vertical acceleration, m/s²: its 95th percentile and its peak, of the car and of the camera; frames with the car off the ground. */
export interface Shake {
  cameraP95: number;
  cameraPeak: number;
  carP95?: number;
  carPeak?: number;
  airborne?: number;
}

export interface PartReport {
  name: PartName;
  /** Cold: the first pass, which loads the tiles; warm: the second. */
  pass?: 'cold' | 'warm';
  /** A step of the sweep: what was off (none: the baseline). */
  off?: SweepItem;
  seconds: number;
  frames: FrameStats;
  /** How often the car waited for map data (in an automated drive: the camera came where a car would wait). */
  waits: number;
  shake?: Shake;
  /** The route, m; where it starts and ends (world frame; not in a public report). */
  path?: { length: number; start?: [number, number]; end?: [number, number] };
}

/** One second. */
export interface SecondRow {
  /** Seconds since the recording began. */
  t: number;
  /** Index of its part in `parts`. */
  part: number;
  mode: MoveMode;
  frames: number;
  avgMs: number;
  low1Ms: number;
  p99Ms: number;
  maxMs: number;
  over33: number;
  over50: number;
  jsMs: number;
  gpuMs?: number;
  calls: number;
  triangles: number;
  /** Map tiles loaded (ready) and on their way, and the estimated GPU memory of the map, MB. */
  tiles: number;
  loading: number;
  gpuMB: number;
  /** Speed over the ground, km/h. */
  speed: number;
  waits: number;
  /** The camera at the end of the second (world frame, m; not in a public report). */
  x?: number;
  z?: number;
}

/** The cost of one kind of object: the frame time with it on minus with it off (null: not measured). */
export interface SweepRow {
  item: SweepItem;
  frameMs: number | null;
  costMs: number | null;
  jsCostMs: number | null;
  gpuCostMs: number | null;
}

/** Which computer, which settings, which map. No user name and no path. */
export interface BenchmarkHeader {
  /** The graphics card as the browser names it, and whether that is a software renderer. */
  gpu: string;
  software: boolean;
  /** Whether the browser measures GPU time (`EXT_disjoint_timer_query_webgl2`). */
  gpuTimer: boolean;
  browser: string;
  window: { width: number; height: number };
  /** The render pixel ratio (screen ratio × the resolution setting) and the screen's own. */
  pixelRatio: number;
  devicePixelRatio: number;
  /** The quality shown, and every option in effect (settings.ts `Options`). */
  quality: string;
  settings: Record<string, unknown>;
  /**
   * The map: a short id of the build of its blocks in the world (the same map gives the same id; in a folder of blocks,
   * the blocks loaded when the report was written), the number of those blocks and the map's data.
   */
  map: { revision: string; blocks: number; data: string };
  /** The engine's version (`ENGINE_API_VERSION`). */
  game: string;
  /** What the caller adds (the headless start: its browser flags, whether the frame rate is capped). */
  extra?: Record<string, string | number | boolean>;
}

export interface BenchmarkReport {
  format: typeof BENCHMARK_FORMAT;
  version: 1;
  id: string;
  created: string;
  kind: BenchmarkKind;
  /** The own route that was run or recorded (collection `routes`). */
  route?: string;
  header: BenchmarkHeader;
  parts: PartReport[];
  sweep?: SweepRow[];
  rows: SecondRow[];
}

/** A report read from storage or about to be written; throws with every problem found. */
export function checkBenchmark(json: unknown): BenchmarkReport {
  const p = new Problems();
  if (!isObj(json)) throw new Error('invalid benchmark: not an object');
  if (json.format !== BENCHMARK_FORMAT) p.add('format', `not "${BENCHMARK_FORMAT}"`);
  if (json.version !== 1) p.add('version', 'not 1 (this viewer reads version 1)');
  if (typeof json.id !== 'string' || !isSlug(json.id)) p.add('id', 'not a slug (a–z, 0–9 and -, at most 64)');
  if (!isIso(json.created)) p.add('created', 'not a date');
  if (!BENCHMARK_KINDS.includes(json.kind as BenchmarkKind)) p.add('kind', `not one of ${BENCHMARK_KINDS.join(', ')}`);
  if (json.route !== undefined && (typeof json.route !== 'string' || !isSlug(json.route))) p.add('route', 'not a slug');
  const h = json.header;
  if (!isObj(h) || typeof h.gpu !== 'string' || typeof h.browser !== 'string' || !isObj(h.settings) || !isObj(h.map)) p.add('header', 'not a header with gpu, browser, settings and map');
  if (!Array.isArray(json.parts) || !json.parts.every((x) => isObj(x) && typeof x.name === 'string' && isNum(x.seconds, 0) && isObj(x.frames))) p.add('parts', 'not a list of parts');
  if (!Array.isArray(json.rows) || !json.rows.every((x) => isObj(x) && isNum(x.t) && isNum(x.avgMs, 0))) p.add('rows', 'not a list of rows');
  if (json.sweep !== undefined && (!Array.isArray(json.sweep) || !json.sweep.every((x) => isObj(x) && SWEEP_ITEMS.includes(x.item as SweepItem)))) p.add('sweep', 'not a list of sweep rows');
  p.throwIfAny('benchmark');
  return json as unknown as BenchmarkReport;
}
