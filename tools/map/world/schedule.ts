/**
 * The incremental, resumable job runner of the world build.
 *
 * Every job has a key (its parameters and the fingerprints of its input
 * files) and dependencies; its hash is the hash of its key and of its
 * dependencies' hashes, so a changed input rebuilds everything downstream
 * and nothing else. The build state (`build-state.json` in the package)
 * keeps per job the hash it was built from and its result; a job whose hash
 * is unchanged and whose output files are all there is skipped. What a job
 * wrote for other jobs into the cache only counts when a job that runs reads
 * it: a missing cache file then runs its job again (`planJobs`). Jobs run in
 * order of priority as soon as their dependencies are done, several at once,
 * and the state is saved as it goes, so an interrupted build (or one stopped
 * by its time limit) continues where it stopped.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { JobDef, JobResult } from './jobs.ts';

export const STATE_FILE = 'build-state.json';
export const STATE_VERSION = 1;

export interface JobState {
  hash: string;
  result: JobResult;
  /** When it was built. */
  at: string;
  /** How long it took, ms. */
  ms: number;
}

export interface BuildState {
  version: number;
  jobs: Record<string, JobState>;
}

export interface Job {
  id: string;
  /** For progress and time estimates, e.g. `terrain:5`. */
  kind: string;
  /** Parameters and input fingerprints (anything that changes the output). */
  key: string;
  deps: string[];
  /** Jobs that must finish first without changing this job's hash; it can read their cache files, like those of `deps`. */
  after?: string[];
  /** The files that it left in the cache for other jobs, by its result: those that it can have written, and how many of them it wrote (default: all). */
  cache?: (result: JobResult) => { files: string[]; written?: number };
  /** Set when the run does not build this job's layer (its name): the job only runs to make missing cache files again, else the run takes what the state has of it. */
  spare?: string;
  priority: number;
  /** What its result says about inputs that do not change the output (so they are not in the key): a result that is used again gets it too. */
  notes?: Record<string, unknown>;
  /** The job's definition, made when its dependencies are done (from their results). */
  def: (results: (id: string) => JobResult | undefined) => JobDef;
}

export const hashOf = (...parts: string[]): string => {
  const h = createHash('sha256');
  for (const p of parts) h.update(p).update('\0');
  return h.digest('hex').slice(0, 24);
};

export async function readState(dir: string): Promise<BuildState> {
  try {
    const s = JSON.parse(await readFile(path.join(dir, STATE_FILE), 'utf8')) as BuildState;
    if (s.version === STATE_VERSION && s.jobs) return s;
  } catch {
    // none yet
  }
  return { version: STATE_VERSION, jobs: {} };
}

/**
 * Saves the state atomically. Jobs another build of the same package saved in
 * the meantime (another layer built at the same time) are kept: the file's
 * jobs are merged in, this build's own entries win.
 */
export async function writeState(dir: string, state: BuildState): Promise<void> {
  const onDisk = await readState(dir);
  for (const [id, s] of Object.entries(onDisk.jobs)) if (!(id in state.jobs)) state.jobs[id] = s;
  await replaceState(dir, state);
}

async function replaceState(dir: string, state: BuildState): Promise<void> {
  const file = path.join(dir, STATE_FILE);
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(tmp, JSON.stringify(state));
  await rename(tmp, file);
}

/**
 * Forgets jobs whose output is no longer part of the package, also in the file (`writeState` keeps what it finds there).
 * Returns the files they had written.
 */
export async function dropJobs(dir: string, state: BuildState, drop: (id: string) => boolean): Promise<string[]> {
  const ids = Object.keys(state.jobs).filter(drop);
  if (!ids.length) return [];
  const files = ids.flatMap((id) => state.jobs[id]!.result.files);
  for (const id of ids) delete state.jobs[id];
  await replaceState(dir, state);
  return files;
}

/** Whether a job must be built: no state, a different hash, or an output file missing. */
export function needsBuild(state: BuildState, id: string, hash: string, outDir: string, exists: (file: string) => boolean = existsSync): boolean {
  const s = state.jobs[id];
  if (!s || s.hash !== hash) return true;
  return s.result.files.some((f) => !exists(path.join(outDir, f)));
}

export interface JobPlan {
  /** The jobs of the run: all but the spare ones that nothing needs. */
  jobs: Job[];
  /** Those of them that must be built. */
  build: ReadonlySet<string>;
  /** Spare jobs that must be built, but would not give what the package was made from: their inputs or the program changed. */
  changed: Job[];
}

/**
 * Which jobs a run builds (a job's hash depends only on keys, so it is known
 * before its dependencies run). A job is built when it is not up to date
 * (`needsBuild`), or when a job that is built can read its cache files and
 * one of them is missing; so a missing file that nobody reads builds nothing.
 */
export function planJobs(all: readonly Job[], state: BuildState, outDir: string, exists: (file: string) => boolean = existsSync): JobPlan {
  const byId = new Map(all.map((j) => [j.id, j]));
  const hashes = new Map<string, string>();
  const ownHash = (j: Job): string => hashOf(j.key, ...j.deps.map(hash));
  const hash = (id: string): string => {
    const known = hashes.get(id);
    if (known) return known;
    const j = byId.get(id);
    const h = j && !j.spare ? ownHash(j) : (state.jobs[id]?.hash ?? 'missing');
    hashes.set(id, h);
    return h;
  };
  const readers = new Map<string, string[]>();
  for (const j of all)
    for (const d of [...j.deps, ...(j.after ?? [])]) {
      const list = readers.get(d);
      if (list) list.push(j.id);
      else readers.set(d, [j.id]);
    }
  const cacheMissing = (j: Job): boolean => {
    const result = state.jobs[j.id]?.result;
    const cache = result && j.cache?.(result);
    if (!cache) return false;
    return cache.files.filter((f) => exists(f)).length < (cache.written ?? cache.files.length);
  };
  const known = new Map<string, boolean>();
  const builds = (id: string): boolean => {
    let b = known.get(id);
    if (b === undefined) {
      const j = byId.get(id)!;
      b = (!j.spare && needsBuild(state, id, hash(id), outDir, exists)) || ((readers.get(id) ?? []).some(builds) && cacheMissing(j));
      known.set(id, b);
    }
    return b;
  };
  const build = new Set(all.filter((j) => builds(j.id)).map((j) => j.id));
  return {
    jobs: all.filter((j) => !j.spare || build.has(j.id)),
    build,
    changed: all.filter((j) => j.spare && build.has(j.id) && ownHash(j) !== state.jobs[j.id]!.hash),
  };
}

/**
 * What a run of `jobs` would do, without running anything: per kind, the
 * jobs to build and to skip.
 */
export function previewJobs(jobs: readonly Job[], state: BuildState, outDir: string): Record<string, { build: number; skip: number }> {
  const plan = planJobs(jobs, state, outDir);
  const out: Record<string, { build: number; skip: number }> = {};
  for (const j of plan.jobs) {
    const k = (out[j.kind] ??= { build: 0, skip: 0 });
    if (plan.build.has(j.id)) k.build++;
    else k.skip++;
  }
  return out;
}

export type Executor = (id: string, def: JobDef) => Promise<{ result: JobResult; ms: number }>;

export interface RunOptions {
  /** Jobs run at once. */
  concurrency: number;
  /** Stop starting new jobs after this time (ms since the start); running ones finish. */
  deadlineMs?: number;
  /** Called with a progress line about every `progressMs`. */
  log?: (line: string) => void;
  progressMs?: number;
  /** Saves the state (called every `saveMs` and at the end). */
  save?: () => Promise<void>;
  saveMs?: number;
  now?: () => number;
}

export interface RunSummary {
  built: number;
  skipped: number;
  failed: { id: string; error: string }[];
  /** Jobs not run (time limit, or a dependency failed). */
  left: number;
  ms: number;
  /** Mean time per built job by kind, ms. */
  perKind: Record<string, { built: number; meanMs: number; left: number }>;
}

/**
 * Runs `jobs` (whose dependencies are other jobs of the list or earlier
 * builds in `state`) with `exec`, skipping those that `planJobs` does not
 * build. Updates `state` in place.
 */
export async function runJobs(all: readonly Job[], state: BuildState, outDir: string, exec: Executor, opts: RunOptions): Promise<RunSummary> {
  const { jobs, build } = planJobs(all, state, outDir);
  const now = opts.now ?? (() => performance.now());
  const t0 = now();
  const byId = new Map(jobs.map((j) => [j.id, j]));
  const hashes = new Map<string, string>();
  const done = new Set<string>();
  const failed = new Map<string, string>();
  const result = (id: string): JobResult | undefined => state.jobs[id]?.result;
  /** The hash of a dependency: from this run, or from the state when it is not part of this run. */
  const depHash = (id: string): string => hashes.get(id) ?? state.jobs[id]?.hash ?? 'missing';
  const pending = new Set(jobs.map((j) => j.id));
  const running = new Set<string>();
  const summary: RunSummary = { built: 0, skipped: 0, failed: [], left: 0, ms: 0, perKind: {} };
  const kind = (k: string) => (summary.perKind[k] ??= { built: 0, meanMs: 0, left: 0 });
  for (const j of jobs) kind(j.kind).left++;
  let lastLog = t0;
  let lastSave = t0;
  let saving: Promise<void> = Promise.resolve();
  const finishedOrAbsent = (d: string) => !byId.has(d) || done.has(d) || failed.has(d);
  const ready = (j: Job) => j.deps.every(finishedOrAbsent) && (j.after ?? []).every(finishedOrAbsent);
  const progress = (): string => {
    const elapsed = (now() - t0) / 1000;
    // kinds not measured yet: the mean of the measured jobs
    const measured = Object.values(summary.perKind).filter((k) => k.built > 0);
    const fallback = measured.reduce((t, k) => t + k.meanMs * k.built, 0) / Math.max(1, measured.reduce((t, k) => t + k.built, 0));
    let etaMs = 0;
    for (const k of Object.values(summary.perKind)) etaMs += k.left * (k.built ? k.meanMs : fallback);
    const eta = etaMs / Math.max(1, opts.concurrency) / 1000;
    const kinds = Object.entries(summary.perKind)
      .filter(([, k]) => k.built + k.left > 0)
      .map(([name, k]) => `${name} ${k.built}${k.left ? `+${k.left}` : ''}`)
      .join(', ');
    return `${(elapsed / 60).toFixed(1)} min: built ${summary.built}, skipped ${summary.skipped}, left ${pending.size + running.size}${summary.failed.length ? `, failed ${summary.failed.length}` : ''} (${kinds}); about ${(eta / 60).toFixed(0)} min to go`;
  };

  const order = [...jobs].sort((a, b) => a.priority - b.priority);
  await new Promise<void>((resolve) => {
    let finished = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    const end = (): void => {
      finished = true;
      clearInterval(timer);
      resolve();
    };
    const pump = (): void => {
      if (finished) return;
      const t = now();
      if (opts.log && t - lastLog >= (opts.progressMs ?? 15000)) {
        lastLog = t;
        opts.log(progress());
      }
      if (opts.save && t - lastSave >= (opts.saveMs ?? 20000)) {
        lastSave = t;
        saving = saving.then(opts.save);
      }
      const late = opts.deadlineMs !== undefined && t - t0 > opts.deadlineMs;
      // skip what is unchanged (cheap, no slot needed), then start the most urgent ready jobs
      let progressed = true;
      while (progressed) {
        progressed = false;
        for (const j of order) {
          if (!pending.has(j.id) || !ready(j)) continue;
          const depFailed = [...j.deps, ...(j.after ?? [])].find((d) => failed.has(d));
          if (depFailed) {
            pending.delete(j.id);
            failed.set(j.id, `dependency ${depFailed} failed`);
            summary.failed.push({ id: j.id, error: `dependency ${depFailed} failed` });
            kind(j.kind).left--;
            progressed = true;
            continue;
          }
          const hash = hashOf(j.key, ...j.deps.map(depHash));
          if (!build.has(j.id)) {
            pending.delete(j.id);
            hashes.set(j.id, hash);
            done.add(j.id);
            if (j.notes) Object.assign(state.jobs[j.id]!.result, j.notes);
            summary.skipped++;
            kind(j.kind).left--;
            progressed = true;
            continue;
          }
          if (late || running.size >= opts.concurrency) continue;
          pending.delete(j.id);
          running.add(j.id);
          let def: JobDef;
          try {
            def = j.def(result);
          } catch (err) {
            running.delete(j.id);
            failed.set(j.id, String(err));
            summary.failed.push({ id: j.id, error: String(err) });
            kind(j.kind).left--;
            progressed = true;
            continue;
          }
          exec(j.id, def).then(
            ({ result: r, ms }) => {
              running.delete(j.id);
              hashes.set(j.id, hash);
              done.add(j.id);
              state.jobs[j.id] = { hash, result: j.notes ? { ...r, ...j.notes } : r, at: new Date().toISOString(), ms: Math.round(ms) };
              summary.built++;
              const k = kind(j.kind);
              k.meanMs = (k.meanMs * k.built + ms) / (k.built + 1);
              k.built++;
              k.left--;
              pump();
            },
            (err: unknown) => {
              running.delete(j.id);
              const msg = err instanceof Error ? err.message : String(err);
              failed.set(j.id, msg);
              summary.failed.push({ id: j.id, error: msg });
              kind(j.kind).left--;
              opts.log?.(`job ${j.id} failed: ${msg}`);
              pump();
            },
          );
        }
      }
      if (running.size === 0 && (late || ![...pending].some((id) => ready(byId.get(id)!)))) end();
    };
    // progress lines also while every slot is busy with long jobs
    timer = setInterval(pump, 5000);
    pump();
  });
  summary.left = pending.size;
  summary.ms = now() - t0;
  opts.log?.(progress());
  // a save that is still running must not write after the last one
  await saving;
  await opts.save?.();
  return summary;
}
