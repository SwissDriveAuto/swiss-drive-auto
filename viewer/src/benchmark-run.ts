/**
 * Runs the benchmark in the game (game.ts gives it the world through `BenchmarkHost`): the three parts of the map
 * (benchmark-route.ts), each twice (cold, then warm), the sweep, an own route, and the recording while playing. The
 * camera moves by time, as the ghost car does; the frame loop asks `pose` for it and gives every frame to `frame`.
 * Reports go to the user store's `benchmarks`, recorded routes to its `routes` (ghost format); a store that keeps
 * nothing (`MemoryUserStore`, a published map without the local server) or refuses them gets the report as a download.
 */
import type { WorldManifest } from '../../tools/map/world/types.ts';
import { BENCHMARK_FORMAT, FrameRecorder, sweepRows, SWEEP_ITEMS, type BenchmarkHeader, type BenchmarkKind, type BenchmarkReport, type FrameSample, type MoveMode, type PartName, type PartOptions, type PartReport, type SweepItem, type WorldCounts } from './benchmark-report.ts';
import { chooseParts, partPose, type BenchPart, type BenchPose } from './benchmark-route.ts';
import { decodeGhost, GHOST_RATE, GhostPlayer, GhostRecorder, makeGhost, type GhostDoc } from './ghost.ts';
import type { PackageStamp } from './race-model.ts';
import type { NavGraph } from './route.ts';
import { MemoryUserStore, type UserStore } from './user-store.ts';

/** What a run does (`GameHandle.benchmark`). */
export interface BenchmarkOptions {
  /** `run` (default): the three parts; `sweep`: one short part with one kind of object off at a time; `route`: an own route. */
  kind?: Exclude<BenchmarkKind, 'play'>;
  /** The own route (`kind: 'route'`): its id in the user store's `routes`. */
  route?: string;
  /** The sweep's kinds of object (default all; `[]`: the baselines only). */
  items?: readonly SweepItem[];
  /** Seconds of each part (default 60; the sweep's steps 20): shorter for a quick check, whose numbers compare only with runs of the same length. */
  seconds?: number;
  /** Save the report (default true). */
  save?: boolean;
  /** Added to the report's header (`header.extra`). */
  extra?: Record<string, string | number | boolean>;
}

/** What the benchmark needs from the game. */
export interface BenchmarkHost {
  /** The world's manifest and its road graph (undefined: no world package). */
  routeData(): Promise<{ manifest: WorldManifest; graph: NavGraph | undefined } | undefined>;
  /** Why no run can start now (a race), or undefined. */
  blocked(): string | undefined;
  /** Before an automated run (out of the car, off a train) and after it. */
  begin(): void;
  end(): void;
  /** Resolves once the tiles around the camera are loaded (at most `ms`). */
  settle(ms: number): Promise<void>;
  counts(): WorldCounts | undefined;
  header(): Omit<BenchmarkHeader, 'extra'>;
  /** Switches a kind of object off (or back); false: it cannot be switched here. */
  sweep(item: SweepItem, off: boolean): boolean;
  stamp(): PackageStamp;
  /** A report is finished (saved or downloaded: `where`). */
  finished(report: BenchmarkReport, where: 'saved' | 'downloaded'): void;
  /** A step of a run begins: `step` of `count`. */
  progress(step: number, count: number): void;
  store: UserStore | undefined;
  gl: WebGL2RenderingContext;
}

/** One step of the sweep, s. */
export const SWEEP_SECONDS = 20;
/** After a kind of object is switched off or on, the frames settle this long before the next step, ms. */
const SWEEP_REST_MS = 2500;
/** At most this long a recording while playing, s (then it stops and is saved). */
const RECORD_MAX_SECONDS = 2 * 3600;

/** GPU time of the frames, where the browser has the timer query; results arrive a few frames later. */
export class GpuTimer {
  private readonly gl: WebGL2RenderingContext;
  private readonly ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private active: WebGLQuery | undefined;
  private readonly pending: WebGLQuery[] = [];

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  }

  get available(): boolean {
    return !!this.ext;
  }

  begin(): void {
    if (!this.ext || this.active || this.pending.length > 6) return;
    const q = this.gl.createQuery();
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.active = q;
  }

  end(): void {
    if (!this.ext || !this.active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(this.active);
    this.active = undefined;
  }

  /** The GPU times that are ready, ms (a disjoint result, after a clock change, is dropped). */
  poll(): number[] {
    const out: number[] = [];
    if (!this.ext) return out;
    const gl = this.gl;
    const disjoint = !!gl.getParameter(this.ext.GPU_DISJOINT_EXT);
    while (this.pending.length && gl.getQueryParameter(this.pending[0]!, gl.QUERY_RESULT_AVAILABLE)) {
      const q = this.pending.shift()!;
      const ns = gl.getQueryParameter(q, gl.QUERY_RESULT) as number;
      gl.deleteQuery(q);
      if (!disjoint) out.push(ns / 1e6);
    }
    return out;
  }
}

/** A part as the camera runs it. */
interface Leg {
  name: PartName;
  mode: MoveMode;
  seconds: number;
  pose(t: number): BenchPose;
  /** The car would wait at the camera (`FrameSample.waiting`): automated drives. */
  waits: boolean;
  path?: PartReport['path'];
}

const pathInfo = (pts: readonly number[], length: number): PartReport['path'] => ({ length: Math.round(length), start: [Math.round(pts[0]!), Math.round(pts[1]!)], end: [Math.round(pts[pts.length - 3]!), Math.round(pts[pts.length - 2]!)] });

function partLeg(p: BenchPart, seconds = p.seconds): Leg {
  seconds = Math.max(1, seconds);
  return { name: p.name, mode: p.mode, seconds, pose: (t) => partPose(p, t), waits: p.mode === 'drive', path: pathInfo(p.path.pts, p.path.length) };
}

/** A report's id: its kind and the time, `run-20261223-140512`. */
const reportId = (kind: BenchmarkKind, now = new Date()): string => `${kind}-${now.toISOString().slice(0, 19).replace(/[-:]/g, '').replace('T', '-')}`;

/** Offers a JSON document as a download. */
export function downloadJson(name: string, doc: unknown): void {
  const url = URL.createObjectURL(new Blob([`${JSON.stringify(doc, null, 1)}\n`], { type: 'application/json' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

class Stopped extends Error {}

export class Benchmark {
  readonly gpuTimer: GpuTimer;
  private readonly host: BenchmarkHost;
  private recorder: FrameRecorder | undefined;
  /** The part the camera runs now; `start` once its clock runs (before: held at its start while the tiles load). */
  private leg: { leg: Leg; start?: number; done?: () => void } | undefined;
  /** The camera between the parts of a run. */
  private hold: BenchPose | undefined;
  private stopRun: ((err: Error) => void) | undefined;
  private play: { recorder: FrameRecorder; route: GhostRecorder; t0: number } | undefined;

  constructor(host: BenchmarkHost) {
    this.host = host;
    this.gpuTimer = new GpuTimer(host.gl);
  }

  /** An automated run is on (it moves the camera). */
  get running(): boolean {
    return !!this.stopRun;
  }

  /** A recording while playing is on. */
  get recording(): boolean {
    return !!this.play;
  }

  /** Frames are being recorded: time them on the GPU. */
  get measuring(): boolean {
    return !!this.recorder?.recording || !!this.play;
  }

  /** The automated run's mode now (undefined: none runs). */
  get mode(): MoveMode | undefined {
    return this.running ? (this.leg?.leg.mode ?? 'fly') : undefined;
  }

  /** Whether the car would wait for map data at the camera in this part. */
  get waits(): boolean {
    return !!this.leg?.leg.waits;
  }

  /** The camera of an automated run at `now` (ms, `performance.now()`); undefined when none runs. Ends a part whose time is up. */
  pose(now: number): BenchPose | undefined {
    const l = this.leg;
    if (!l) return this.running ? this.hold : undefined;
    const t = l.start === undefined ? 0 : (now - l.start) / 1000;
    const pose = l.leg.pose(Math.min(t, l.leg.seconds));
    this.hold = pose;
    if (l.start !== undefined && t >= l.leg.seconds) {
      this.leg = undefined;
      l.done?.();
    }
    return pose;
  }

  /** A frame, after it was drawn; `view` is the camera (for a recorded route). */
  frame(sample: FrameSample, view: BenchPose, now: number): void {
    const gpu = this.gpuTimer.poll();
    for (const r of [this.recorder, this.play?.recorder]) {
      if (!r) continue;
      r.frame(sample);
      for (const ms of gpu) r.gpu(ms);
    }
    const p = this.play;
    if (p) {
      const t = (now - p.t0) / 1000;
      p.route.push(t, { x: view.x, y: view.y, z: view.z, yaw: view.yaw, pitch: view.pitch, roll: view.roll ?? 0 });
      if (t > RECORD_MAX_SECONDS) void this.toggleRecording();
    }
  }

  /** Runs the benchmark; resolves with its report (saved unless `save: false`). */
  async run(opts: BenchmarkOptions = {}): Promise<BenchmarkReport> {
    if (this.running || this.play) throw new Error(this.play ? 'a recording is on: stop it first' : 'a benchmark runs already');
    const why = this.host.blocked();
    if (why) throw new Error(why);
    const kind = opts.kind ?? 'run';
    const stopped = new Promise<never>((_, reject) => (this.stopRun = reject));
    stopped.catch(() => undefined);
    const recorder = (this.recorder = new FrameRecorder(() => this.host.counts()));
    const off = new Set<SweepItem>();
    const id = reportId(kind);
    this.host.begin();
    try {
      const legs = await Promise.race([this.legs(opts), stopped]);
      let step = 0;
      const count = legs.reduce((n, l) => n + l.passes.length, 0);
      for (const { leg, passes } of legs)
        for (const pass of passes) {
          this.host.progress(++step, count);
          if (pass.off && !this.host.sweep(pass.off, true)) continue;
          if (pass.off) off.add(pass.off);
          await Promise.race([this.runLeg(leg, pass.record ? pass.opts : undefined, pass.off ? SWEEP_REST_MS : 0), stopped]);
          if (pass.off) {
            this.host.sweep(pass.off, false);
            off.delete(pass.off);
            await Promise.race([new Promise((resolve) => setTimeout(resolve, SWEEP_REST_MS)), stopped]);
          }
        }
      const report: BenchmarkReport = {
        format: BENCHMARK_FORMAT,
        version: 1,
        id,
        created: new Date().toISOString(),
        kind,
        ...(opts.route ? { route: opts.route } : {}),
        header: { ...this.host.header(), ...(opts.extra ? { extra: opts.extra } : {}) },
        parts: recorder.parts,
        ...(kind === 'sweep' ? { sweep: sweepRows(recorder.parts) } : {}),
        rows: recorder.rows,
      };
      if (opts.save ?? true) await this.save(report);
      return report;
    } finally {
      for (const item of off) this.host.sweep(item, false);
      this.leg = undefined;
      this.hold = undefined;
      this.recorder = undefined;
      this.stopRun = undefined;
      this.host.end();
    }
  }

  /** Stops an automated run (its promise rejects). */
  stop(): void {
    this.stopRun?.(new Stopped('the benchmark was stopped'));
  }

  /** What a run does: its parts, each with its passes. */
  private async legs(opts: BenchmarkOptions): Promise<{ leg: Leg; passes: { record: boolean; opts: PartOptions; off?: SweepItem }[] }[]> {
    const twice = (shake: boolean, path: Leg['path']) => (['cold', 'warm'] as const).map((pass) => ({ record: true, opts: { pass, shake, ...(path ? { path } : {}) } }));
    if (opts.kind === 'route') {
      const store = this.host.store;
      const doc = opts.route ? await store?.get<GhostDoc>('routes', opts.route) : undefined;
      if (!doc) throw new Error(`no route "${opts.route ?? ''}" in the user folder`);
      const player = new GhostPlayer(decodeGhost(doc.data, doc.count), doc.rate);
      const s = player.samples;
      let length = 0;
      for (let i = 1; i < s.length; i++) length += Math.hypot(s[i]!.x - s[i - 1]!.x, s[i]!.z - s[i - 1]!.z);
      const pts = [s[0]!.x, s[0]!.z, 0, s[s.length - 1]!.x, s[s.length - 1]!.z, 0];
      const leg: Leg = { name: 'route', mode: 'drive', seconds: player.duration, pose: (t) => player.at(t)!, waits: false, path: pathInfo(pts, length) };
      return [{ leg, passes: twice(true, leg.path) }];
    }
    const data = await this.host.routeData();
    if (!data) throw new Error('the benchmark needs a map');
    const { parts, missing } = chooseParts(data.manifest, data.graph);
    if (missing.length) console.warn(`[viewer] benchmark: ${missing.join('; ')}`);
    if (!parts.length) throw new Error(missing.join('; '));
    if (opts.kind !== 'sweep') return parts.map((p) => partLeg(p, opts.seconds)).map((leg) => ({ leg, passes: twice(leg.name === 'fast', leg.path) }));
    const part = parts.find((p) => p.name === 'town') ?? parts[0]!;
    const leg: Leg = { ...partLeg(part, opts.seconds ?? SWEEP_SECONDS), name: 'sweep' };
    const step = (off?: SweepItem) => ({ record: true, opts: { ...(off ? { off } : {}), path: leg.path }, ...(off ? { off } : {}) });
    const items = (opts.items ?? SWEEP_ITEMS).filter((i) => i !== 'antialias');
    // a pass that loads the tiles, the baseline, each kind off, the baseline again
    return [{ leg, passes: [{ record: false, opts: {} }, step(), ...items.map((i) => step(i)), step()] }];
  }

  /** Runs one part: the camera at its start until the tiles are loaded (and `rest` ms more), then along it by time. */
  private async runLeg(leg: Leg, record: PartOptions | undefined, rest: number): Promise<void> {
    this.leg = { leg };
    await this.host.settle(30_000);
    if (rest) await new Promise((resolve) => setTimeout(resolve, rest));
    if (record) this.recorder!.begin(leg.name, record);
    await new Promise<void>((resolve) => (this.leg = { leg, start: performance.now(), done: resolve }));
    this.recorder!.end();
  }

  /** Starts a recording while playing, or stops it and saves the report and the route. */
  async toggleRecording(): Promise<BenchmarkReport | undefined> {
    if (this.running) return undefined;
    const p = this.play;
    if (!p) {
      const recorder = new FrameRecorder(() => this.host.counts());
      recorder.begin('play', { shake: true });
      this.play = { recorder, route: new GhostRecorder(), t0: performance.now() };
      return undefined;
    }
    this.play = undefined;
    p.recorder.end();
    const id = reportId('play');
    const samples = p.route.samples;
    const store = this.keeps();
    let route: string | undefined;
    if (store && samples.length >= 2) {
      try {
        await store.put('routes', id, makeGhost(id, (samples.length - 1) / GHOST_RATE, samples, this.host.stamp()));
        route = id;
      } catch (err) {
        console.warn('[viewer] the recorded route could not be saved', err);
      }
    }
    const report: BenchmarkReport = { format: BENCHMARK_FORMAT, version: 1, id, created: new Date().toISOString(), kind: 'play', ...(route ? { route } : {}), header: this.host.header(), parts: p.recorder.parts, rows: p.recorder.rows };
    await this.save(report);
    return report;
  }

  /** The store, when it keeps files. */
  private keeps(): UserStore | undefined {
    const s = this.host.store;
    return s && !(s instanceof MemoryUserStore) ? s : undefined;
  }

  private async save(report: BenchmarkReport): Promise<void> {
    const store = this.keeps();
    if (store) {
      try {
        await store.put('benchmarks', report.id, report);
        console.info(`[viewer] benchmark report saved: benchmarks/${report.id}.json in the user folder`);
        return this.host.finished(report, 'saved');
      } catch (err) {
        console.warn('[viewer] the benchmark report could not be saved; it is offered as a download', err);
      }
    }
    downloadJson(`${report.id}.json`, report);
    this.host.finished(report, 'downloaded');
  }
}
