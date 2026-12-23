/**
 * The benchmark's frame reports (pure, no DOM): the recorder that turns frames into one row per second and a summary
 * per part, the sweep's cost table, the public form without positions, the check of a saved file, and the text tables
 * of `npm run benchmark -- report` (one report, or two compared). See viewer/README.md, "Measuring the frame rate".
 *
 * A report names no user and no path. Its rows and routes hold positions (world frame, m), which show where a person
 * plays: `publicReport` leaves them out, and only a public report goes into an issue or a pull request.
 */
import { formatId } from '../../tools/lib/format-id.ts';
import { isIso, isNum, isObj, isSlug, Problems } from './race-model.ts';
import { summarize, type FrameSummary } from './stats.ts';

export const BENCHMARK_FORMAT = formatId('benchmark');

/** A run of the three parts, a sweep, a run of an own route, or a recording while playing. */
export type BenchmarkKind = 'run' | 'sweep' | 'route' | 'play';
export const BENCHMARK_KINDS: readonly BenchmarkKind[] = ['run', 'sweep', 'route', 'play'];

/** The flight, the town drive, the fast drive, an own route, free play, a step of the sweep. */
export type PartName = 'fly' | 'town' | 'fast' | 'route' | 'play' | 'sweep';

/** What the sweep switches off, one at a time. */
export const SWEEP_ITEMS = ['trees', 'grass', 'lampsAndCars', 'streetObjects', 'farBuildings', 'facades', 'shadows', 'haze', 'antialias', 'halfResolution'] as const;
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
  /** The map: a short id of its build (the same map gives the same id), its blocks and its data. */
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

// ---------------------------------------------------------------- recording

/** What the game tells the recorder about a frame. */
export interface FrameSample {
  /** Time since the frame before, ms. */
  frameMs: number;
  /** JavaScript time of this frame, ms. */
  jsMs: number;
  calls: number;
  triangles: number;
  mode: MoveMode;
  /** The camera (world frame, m). */
  x: number;
  y: number;
  z: number;
  /** The player's vehicle: its height and whether its wheels touch the ground. */
  car?: { y: number; grounded: boolean };
  /** The car waits for map data (or would, at the camera). */
  waiting: boolean;
}

/** Map tiles loaded and on their way, and the map's estimated GPU memory (MB). */
export interface WorldCounts {
  tiles: number;
  loading: number;
  gpuMB: number;
}

/** Vertical accelerations from heights over time; a jump of more than 150 m/s (a teleport) starts again. */
class Accel {
  readonly values: number[] = [];
  private y: number[] = [];
  private dt: number[] = [];

  push(y: number, dt: number): void {
    if (!(dt > 0.001 && dt < 0.1)) return this.reset();
    this.y.push(y);
    this.dt.push(dt);
    if (this.y.length > 3) {
      this.y.shift();
      this.dt.shift();
    }
    if (this.y.length < 3) return;
    const [y0, y1, y2] = this.y as [number, number, number];
    const v0 = (y1 - y0) / this.dt[1]!;
    const v1 = (y2 - y1) / this.dt[2]!;
    if (Math.abs(v0) > 150 || Math.abs(v1) > 150) return this.reset();
    this.values.push(Math.abs(v1 - v0) / ((this.dt[1]! + this.dt[2]!) / 2));
  }

  reset(): void {
    this.y = [];
    this.dt = [];
  }
}

/** The value below which `share` of `values` lie (nearest rank). */
export function percentile(values: readonly number[], share: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(share * sorted.length) - 1))]!;
}

const mean = (v: readonly number[]): number => (v.length ? v.reduce((s, x) => s + x, 0) / v.length : 0);
const round = (v: number, digits = 2): number => Math.round(v * 10 ** digits) / 10 ** digits;

/** Frame statistics of a list of frames. */
function frameStats(frames: readonly number[], js: readonly number[], gpu: readonly number[], calls: number, triangles: number): FrameStats {
  const s = summarize(frames);
  return {
    frames: s.frames,
    seconds: round(s.seconds),
    avgFps: round(s.avgFps),
    low1Fps: round(s.low1Fps),
    avgFrameMs: round(s.avgFrameMs),
    p99FrameMs: round(s.p99FrameMs),
    maxFrameMs: round(s.maxFrameMs),
    over33: frames.filter((f) => f > 33).length,
    over50: frames.filter((f) => f > 50).length,
    jsMs: round(mean(js)),
    ...(gpu.length ? { gpuMs: round(mean(gpu)) } : {}),
    calls: Math.round(frames.length ? calls / frames.length : 0),
    triangles: Math.round(frames.length ? triangles / frames.length : 0),
  };
}

/** The frames of one part or one second. */
class Span {
  frames: number[] = [];
  js: number[] = [];
  gpu: number[] = [];
  calls = 0;
  triangles = 0;
  waits = 0;
  distance = 0;

  add(s: FrameSample, moved: number, waitBegins: boolean): void {
    this.frames.push(s.frameMs);
    this.js.push(s.jsMs);
    this.calls += s.calls;
    this.triangles += s.triangles;
    this.distance += moved;
    if (waitBegins) this.waits++;
  }

  get ms(): number {
    return this.frames.reduce((a, b) => a + b, 0);
  }

  stats(): FrameStats {
    return frameStats(this.frames, this.js, this.gpu, this.calls, this.triangles);
  }
}

export interface PartOptions {
  pass?: 'cold' | 'warm';
  off?: SweepItem;
  /** Measure the shake (the fast part, own routes, a recorded drive). */
  shake?: boolean;
  path?: PartReport['path'];
}

/**
 * Collects frames into parts (`begin` … `end`) and one row per second of frames. Frames outside a part are not
 * recorded. GPU times come later than their frame (`gpu`): they count for the part and the second they arrive in.
 */
export class FrameRecorder {
  readonly rows: SecondRow[] = [];
  readonly parts: PartReport[] = [];
  private part: { name: PartName; opts: PartOptions; span: Span; camera: Accel; car: Accel; airborne: number; carFrames: number } | undefined;
  private second = new Span();
  private elapsed = 0;
  private last: FrameSample | undefined;
  private wasWaiting = false;
  private readonly counts: () => WorldCounts | undefined;

  constructor(counts: () => WorldCounts | undefined) {
    this.counts = counts;
  }

  get recording(): boolean {
    return !!this.part;
  }

  /** Seconds recorded in the part now. */
  get partSeconds(): number {
    return this.part ? this.part.span.ms / 1000 : 0;
  }

  begin(name: PartName, opts: PartOptions = {}): void {
    this.end();
    this.part = { name, opts, span: new Span(), camera: new Accel(), car: new Accel(), airborne: 0, carFrames: 0 };
    this.second = new Span();
    this.last = undefined;
    this.wasWaiting = false;
  }

  frame(s: FrameSample): void {
    const p = this.part;
    if (!p) return;
    const moved = this.last ? Math.hypot(s.x - this.last.x, s.z - this.last.z) : 0;
    const waitBegins = s.waiting && !this.wasWaiting;
    this.wasWaiting = s.waiting;
    p.span.add(s, moved, waitBegins);
    this.second.add(s, moved, waitBegins);
    this.elapsed += s.frameMs;
    if (p.opts.shake) {
      const dt = s.frameMs / 1000;
      p.camera.push(s.y, dt);
      if (s.car) {
        p.carFrames++;
        p.car.push(s.car.y, dt);
        if (!s.car.grounded) p.airborne++;
      } else p.car.reset();
    }
    this.last = s;
    if (this.second.ms >= 1000) this.closeSecond();
  }

  gpu(ms: number): void {
    if (!this.part) return;
    this.part.span.gpu.push(ms);
    this.second.gpu.push(ms);
  }

  /** Ends the part (a last second of at least a quarter second becomes a row); returns its report. */
  end(): PartReport | undefined {
    const p = this.part;
    if (!p) return undefined;
    if (this.second.ms >= 250) this.closeSecond();
    this.part = undefined;
    const report: PartReport = {
      name: p.name,
      ...(p.opts.pass ? { pass: p.opts.pass } : {}),
      ...(p.opts.off ? { off: p.opts.off } : {}),
      seconds: round(p.span.ms / 1000),
      frames: p.span.stats(),
      waits: p.span.waits,
      ...(p.opts.shake
        ? {
            shake: {
              cameraP95: round(percentile(p.camera.values, 0.95)),
              cameraPeak: round(Math.max(0, ...p.camera.values)),
              ...(p.carFrames ? { carP95: round(percentile(p.car.values, 0.95)), carPeak: round(Math.max(0, ...p.car.values)), airborne: p.airborne } : {}),
            },
          }
        : {}),
      ...(p.opts.path ? { path: p.opts.path } : {}),
    };
    this.parts.push(report);
    return report;
  }

  private closeSecond(): void {
    const s = this.second;
    const st = s.stats();
    const c = this.counts();
    const last = this.last;
    this.rows.push({
      t: round(this.elapsed / 1000, 1),
      part: this.parts.length,
      mode: last?.mode ?? 'walk',
      frames: st.frames,
      avgMs: st.avgFrameMs,
      low1Ms: round(st.low1Fps ? 1000 / st.low1Fps : 0),
      p99Ms: st.p99FrameMs,
      maxMs: st.maxFrameMs,
      over33: st.over33,
      over50: st.over50,
      jsMs: st.jsMs,
      ...(st.gpuMs !== undefined ? { gpuMs: st.gpuMs } : {}),
      calls: st.calls,
      triangles: st.triangles,
      tiles: c?.tiles ?? 0,
      loading: c?.loading ?? 0,
      gpuMB: c?.gpuMB ?? 0,
      speed: round((s.distance / (s.ms / 1000)) * 3.6, 1),
      waits: s.waits,
      ...(last ? { x: round(last.x, 1), z: round(last.z, 1) } : {}),
    });
    this.second = new Span();
  }
}

// ---------------------------------------------------------------- sweep

/** The cost of each kind of object from the sweep's parts: the mean of the baselines minus the step with it off. */
export function sweepRows(parts: readonly PartReport[]): SweepRow[] {
  const sweep = parts.filter((p) => p.name === 'sweep');
  const base = sweep.filter((p) => !p.off);
  const avg = (f: (p: PartReport) => number | undefined): number | undefined => {
    const v = base.map(f).filter((x): x is number => x !== undefined);
    return v.length === base.length && v.length ? mean(v) : undefined;
  };
  const bFrame = avg((p) => p.frames.avgFrameMs);
  const bJs = avg((p) => p.frames.jsMs);
  const bGpu = avg((p) => p.frames.gpuMs);
  return SWEEP_ITEMS.map((item) => {
    const off = sweep.find((p) => p.off === item);
    const diff = (b: number | undefined, v: number | undefined) => (off && b !== undefined && v !== undefined ? round(b - v) : null);
    return { item, frameMs: off ? off.frames.avgFrameMs : null, costMs: diff(bFrame, off?.frames.avgFrameMs), jsCostMs: diff(bJs, off?.frames.jsMs), gpuCostMs: diff(bGpu, off?.frames.gpuMs) };
  });
}

// ---------------------------------------------------------------- public form, check

/** The report without positions (rows and routes): what may go into an issue or a pull request. */
export function publicReport(r: BenchmarkReport): BenchmarkReport {
  return {
    ...r,
    parts: r.parts.map((p) => (p.path ? { ...p, path: { length: p.path.length } } : p)),
    rows: r.rows.map(({ x: _x, z: _z, ...row }) => row),
  };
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

// ---------------------------------------------------------------- text tables (npm run benchmark -- report)

const partLabel = (p: PartReport): string => `${p.name}${p.off ? ` -${p.off}` : ''}${p.pass ? ` ${p.pass}` : ''}`;
const fixed = (v: number | null | undefined, d = 1): string => (v === null || v === undefined ? '–' : v.toFixed(d));

/** Columns padded to their widest cell, the first left-aligned. */
export function table(rows: readonly (readonly string[])[]): string[] {
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => (r[i] ?? '').length)));
  return rows.map((r) => r.map((c, i) => (i === 0 ? c.padEnd(widths[i]!) : c.padStart(widths[i]!))).join('  ').trimEnd());
}

/** The frame time of all frames of the parts with this pass (all parts without one when undefined), ms. */
export function overallFrameMs(r: BenchmarkReport, pass?: 'cold' | 'warm'): number {
  const parts = r.parts.filter((p) => p.name !== 'sweep' && p.pass === pass);
  const frames = parts.reduce((s, p) => s + p.frames.frames, 0);
  return frames ? round(parts.reduce((s, p) => s + p.frames.avgFrameMs * p.frames.frames, 0) / frames) : 0;
}

/** A report as text: the header, the parts, the sweep; `positions` adds where each route starts. */
export function reportText(r: BenchmarkReport, positions = false): string[] {
  const h = r.header;
  const out = [
    `${r.kind} ${r.id} (${r.created})${r.route ? `, route ${r.route}` : ''}`,
    `gpu: ${h.gpu}${h.software ? '  (SOFTWARE RENDERER: the numbers are not those of the graphics card)' : ''}${h.gpuTimer ? '' : '  (no GPU timer)'}`,
    `browser: ${h.browser}`,
    `window: ${h.window.width}×${h.window.height}, pixel ratio ${h.pixelRatio} (screen ${h.devicePixelRatio}), quality ${h.quality}`,
    `map: ${h.map.revision}, ${h.map.blocks} block(s); game ${h.game}`,
    ...(h.extra ? [`extra: ${Object.entries(h.extra).map(([k, v]) => `${k}=${String(v)}`).join(', ')}`] : []),
    '',
  ];
  const head = ['part', 's', 'fps', 'ms', '1% low fps', 'p99 ms', 'max ms', '>33', '>50', 'js ms', 'gpu ms', 'calls', 'k tris', 'waits', 'route m'];
  const shaky = r.parts.some((p) => p.shake);
  if (shaky) head.push('cam p95/peak m/s²', 'car p95/peak m/s²', 'air');
  if (positions) head.push('start x,z');
  const rows = r.parts.map((p) => {
    const f = p.frames;
    const row = [partLabel(p), fixed(p.seconds, 0), fixed(f.avgFps), fixed(f.avgFrameMs, 2), fixed(f.low1Fps), fixed(f.p99FrameMs), fixed(f.maxFrameMs), String(f.over33), String(f.over50), fixed(f.jsMs, 2), fixed(f.gpuMs, 2), String(f.calls), fixed(f.triangles / 1000, 0), String(p.waits), p.path ? fixed(p.path.length, 0) : ''];
    if (shaky) row.push(p.shake ? `${fixed(p.shake.cameraP95)}/${fixed(p.shake.cameraPeak)}` : '', p.shake?.carP95 !== undefined ? `${fixed(p.shake.carP95)}/${fixed(p.shake.carPeak)}` : '', p.shake?.airborne !== undefined ? String(p.shake.airborne) : '');
    if (positions) row.push(p.path?.start ? p.path.start.map((v) => v.toFixed(0)).join(',') : '');
    return row;
  });
  out.push(...table([head, ...rows]));
  if (r.parts.some((p) => p.pass === 'warm')) out.push('', `all warm frames: ${fixed(overallFrameMs(r, 'warm'), 2)} ms, all cold: ${fixed(overallFrameMs(r, 'cold'), 2)} ms`);
  if (r.sweep?.length) {
    out.push('', 'sweep: cost of each kind of object (frame time with it minus without it, ms per frame)');
    out.push(...table([['off', 'frame ms', 'cost ms', 'js ms', 'gpu ms'], ...r.sweep.map((s) => [s.item, fixed(s.frameMs, 2), fixed(s.costMs, 2), fixed(s.jsCostMs, 2), fixed(s.gpuCostMs, 2)])]));
  }
  return out;
}

/** The per-second frame times of a part: their mean's standard error, ms. */
function standardError(r: BenchmarkReport, part: number): number {
  const v = r.rows.filter((row) => row.part === part).map((row) => row.avgMs);
  if (v.length < 2) return Infinity;
  const m = mean(v);
  return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / (v.length - 1) / v.length);
}

/** How a part differs between two reports: the change of its frame time, and whether it is larger than the noise. */
export interface PartChange {
  part: string;
  a: number;
  b: number;
  /** b − a, ms, and as a share of a. */
  diff: number;
  share: number;
  /** Twice the combined standard error of the two means, at least 1 % of a. */
  noise: number;
  significant: boolean;
}

/** The parts both reports have, compared by their mean frame time. */
export function compareReports(a: BenchmarkReport, b: BenchmarkReport): PartChange[] {
  const out: PartChange[] = [];
  a.parts.forEach((pa, ia) => {
    const ib = b.parts.findIndex((pb) => partLabel(pb) === partLabel(pa));
    if (ib < 0) return;
    const fa = pa.frames.avgFrameMs;
    const fb = b.parts[ib]!.frames.avgFrameMs;
    const noise = Math.max(0.01 * fa, 2 * Math.hypot(standardError(a, ia), standardError(b, ib)));
    out.push({ part: partLabel(pa), a: fa, b: fb, diff: round(fb - fa), share: fa ? (fb - fa) / fa : 0, noise: round(noise), significant: Math.abs(fb - fa) > noise });
  });
  return out;
}

/** Two reports compared as text; `*` marks a change larger than the noise. */
export function compareText(a: BenchmarkReport, b: BenchmarkReport): string[] {
  const changes = compareReports(a, b);
  const settings = Object.keys({ ...a.header.settings, ...b.header.settings }).filter((k) => JSON.stringify(a.header.settings[k]) !== JSON.stringify(b.header.settings[k]));
  const out = [`a: ${a.kind} ${a.id}`, `b: ${b.kind} ${b.id}`];
  if (a.header.gpu !== b.header.gpu) out.push(`different graphics: a ${a.header.gpu}, b ${b.header.gpu}`);
  if (a.header.map.revision !== b.header.map.revision) out.push(`different maps: a ${a.header.map.revision}, b ${b.header.map.revision}`);
  if (settings.length) out.push(`different settings: ${settings.map((k) => `${k} ${JSON.stringify(a.header.settings[k])} → ${JSON.stringify(b.header.settings[k])}`).join(', ')}`);
  out.push('', ...table([['part', 'a ms', 'b ms', 'b − a', '%', 'noise', ''], ...changes.map((c) => [c.part, fixed(c.a, 2), fixed(c.b, 2), fixed(c.diff, 2), `${c.share >= 0 ? '+' : ''}${(c.share * 100).toFixed(1)}`, fixed(c.noise, 2), c.significant ? '*' : ''])]));
  for (const pass of ['warm', 'cold'] as const) {
    const fa = overallFrameMs(a, pass);
    const fb = overallFrameMs(b, pass);
    if (fa && fb) out.push(`all ${pass} frames: a ${fa.toFixed(2)} ms, b ${fb.toFixed(2)} ms (${fb >= fa ? '+' : ''}${(((fb - fa) / fa) * 100).toFixed(1)} %)`);
  }
  out.push('', '* larger than the noise (twice the standard error of the per-second frame times, at least 1 %)');
  return out;
}
