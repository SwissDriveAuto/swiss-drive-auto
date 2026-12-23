/**
 * A house package from a host's own storage (`house: { resolve }`, viewer/ENGINE.md "A house from your own storage"):
 * every file comes from a URL the host gives for it, for example a signed one, and is downloaded with the published
 * maps' `ObjectFetcher` (a renewed URL after a refusal, a pause for a busy server, the SHA-256).
 *
 * The files are not trusted. Everything is read and checked before the game changes anything for the house, so a
 * failure leaves the game as it is without a house. The errors name the file and the reason, never a URL, and never
 * text from a file or from the host's function, which could hold one. Nothing is stored in the browser.
 */
import type { Mesh, Object3D } from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { INTERIOR_FILES, type Manifest, type Plan } from '../../tools/house/types.ts';
import { houseFootprint } from './footprint.ts';
import { glbJson } from './glb.ts';
import { failureOf, LoadError } from './load-failure.ts';
import { checkPlan, packageFiles, type PackageFiles } from './manifest.ts';
import { ObjectFetcher, PublishedError, type Resolver } from './published-source.ts';
import { computeSpawn } from './spawn.ts';

/** A house package whose files come from URLs the host gives, one for each file. */
export interface HouseSource {
  /**
   * Gives the URL of each file, as for a published map: `key` is the file's path in the package (`manifest.json`,
   * `plan.json`, `build/floor_0.glb`), `sha256` and `size` are the manifest's (empty and 0 when it has none). With
   * `renew` the URLs given before were refused: give new ones.
   */
  resolve: Resolver;
  /** Whether to load the furniture; the name of its file when it is not `interior.glb`. With checksums `true` finds the file in the manifest. */
  interior: boolean | string;
  /** SHA-256 of `manifest.json` (lowercase hex), when the host knows it: then the manifest is checked too. */
  manifestSha256?: string;
}

export interface HousePackage {
  manifest: Manifest;
  /** The package's files, by their path in the package. */
  files: PackageFiles;
  plan: Plan;
  /** The file with the furniture: `interior.glb`, or the `furniture.glb` of the drawing when the manifest lists only that one. */
  interior: string;
  /** Whether the manifest lists checksums; without them only the limits and the form of the files are checked. */
  checked: boolean;
  /** Gives the models of the package by their path, like `GLTFLoader`. */
  loader: { loadAsync(file: string): Promise<GLTF> };
}

const MB = 1024 * 1024;
/** The most a package may hold: bytes of a file and of all of them, and floors. */
export const HOUSE_LIMITS = { manifest: MB, plan: 4 * MB, glb: 64 * MB, total: 256 * MB, floors: 32 } as const;
/** The plan's walls and slabs reach at most this far from the house's origin, and across, m. */
const REACH = 1000;
const WIDTH = 200;
/** Steps the search for a start point in the plan may take (a house takes some millions). */
const SEARCH_STEPS = 1e9;
/** The game does not wait longer than this for the package, ms (and again for the furniture). */
const TIMEOUT_MS = 120_000;

const broken = (message: string): PublishedError => new PublishedError(message, { reason: 'broken' });
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A path in the package without `./`; refuses one that leaves the folder or means something else in a URL. The message does not quote it. */
function filePath(file: unknown, where: string): string {
  const path = typeof file === 'string' ? file.replace(/^\.\//, '') : '';
  // control characters, and what a URL reads as a query, a fragment, an escape, a scheme or a folder
  if (path.length > 200 || /[\u0000-\u001f\u007f\\%?#:]/.test(path) || path.split('/').some((p) => p === '' || p === '.' || p === '..')) {
    throw broken(`manifest.json: ${where} is not a path inside the package folder`);
  }
  return path;
}

/** The manifest's parts the game reads, with plain paths as the files' URLs. */
function checkManifest(json: unknown): { manifest: Manifest; files: PackageFiles } {
  if (!isObject(json) || json.schemaVersion !== 1) throw broken('manifest.json: not a house package of schemaVersion 1');
  const { anchor, floors, roof } = json;
  const local = isObject(anchor) ? anchor.local : undefined;
  const optional = (v: unknown) => v === undefined || v === null || isNumber(v);
  if (!isObject(anchor) || !isNumber(anchor.lv95_e) || !isNumber(anchor.lv95_n) || !Array.isArray(local) || !isNumber(local[0]) || !isNumber(local[1]) || !optional(anchor.height_ln02) || !optional(anchor.height_offset) || !isNumber(json.rotation_deg)) {
    throw broken('manifest.json: "anchor" or "rotation_deg" is missing or not a number');
  }
  if (!Array.isArray(floors) || !floors.length) throw broken('manifest.json: "floors" is empty; build the package first');
  if (floors.length > HOUSE_LIMITS.floors) throw broken(`manifest.json: more than ${HOUSE_LIMITS.floors} floors`);
  const clean = {
    ...json,
    plan: filePath(json.plan, '"plan"'),
    floors: floors.map((f: unknown, i) => {
      if (!isObject(f) || typeof f.level !== 'string' || (f.name !== undefined && typeof f.name !== 'string')) throw broken(`manifest.json: floors[${i}] is not valid`);
      return { ...f, glb: filePath(f.glb, `floors[${i}].glb`) };
    }),
    roof: isObject(roof) ? { glb: filePath(roof.glb, 'roof.glb') } : null,
  } as unknown as Manifest;
  const glbs = [...clean.floors.map((f) => f.glb), ...(clean.roof ? [clean.roof.glb] : [])];
  if (new Set(glbs).size < glbs.length) throw broken('manifest.json: two parts of the house name the same file');
  const files = packageFiles(clean, './');
  const plain = (url: string) => url.slice(2);
  return { manifest: clean, files: { plan: plain(files.plan), floors: files.floors.map((f) => ({ ...f, url: plain(f.url) })), ...(files.roof ? { roof: plain(files.roof) } : {}) } };
}

/** The checksums of the manifest by path; undefined when it has none (packages from before them, or without). */
function checkFileList(files: unknown): Map<string, { size: number; sha256: string }> | undefined {
  if (files === undefined) return undefined;
  if (!isObject(files)) throw broken('manifest.json: "files" is not valid');
  return new Map(
    Object.entries(files).map(([name, f]) => {
      const path = filePath(name, 'a name in "files"');
      if (!isObject(f) || !Number.isSafeInteger(f.size) || (f.size as number) < 0 || typeof f.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(f.sha256)) throw broken('manifest.json: an entry of "files" is not valid');
      return [path, { size: f.size as number, sha256: f.sha256 }];
    }),
  );
}

/** Runs what the game computes from the plan, so a plan it cannot use fails here and not in the middle of the start. */
function checkHousePlan(json: unknown, files: PackageFiles): Plan {
  try {
    const plan = checkPlan(json);
    if (!plan.levels.every((l) => typeof l.id === 'string' && isNumber(l.elevation) && isNumber(l.slabThickness))) throw new Error('levels');
    // the start point is searched on a grid over the slabs: a plan as wide as a country would never end
    const points = [...plan.slabs.flatMap((s) => s.outline), ...plan.walls.flatMap((w) => [w.start, w.end])];
    const low = [Infinity, Infinity];
    const high = [-Infinity, -Infinity];
    for (const p of points)
      for (const k of [0, 1] as const) {
        if (!isNumber(p[k]) || Math.abs(p[k]) > REACH) throw new Error('coordinates');
        low[k] = Math.min(low[k]!, p[k]);
        high[k] = Math.max(high[k]!, p[k]);
      }
    if (high[0]! - low[0]! > WIDTH || high[1]! - low[1]! > WIDTH) throw new Error('width');
    if (((high[0]! - low[0]!) * (high[1]! - low[1]!) * plan.slabs.length * points.length) / 0.04 > SEARCH_STEPS) throw new Error('too complex');
    houseFootprint(plan);
    for (const f of files.floors) computeSpawn(plan, f.level);
    return plan;
  } catch {
    throw broken(`${files.plan}: not a plan the game can use, or not the plan of these floors`);
  }
}

/** Parses a model that holds everything it needs: one that names other files would make the page load any address. */
async function parseGlb(bytes: ArrayBuffer, file: string): Promise<GLTF> {
  const refused = (why: string) => broken(`${file}: ${why}`);
  let json: { buffers?: { uri?: unknown }[]; images?: { uri?: unknown }[]; accessors?: { count?: unknown }[] };
  try {
    json = glbJson(bytes) as typeof json;
    if ([...(json.buffers ?? []), ...(json.images ?? [])].some((x) => x.uri !== undefined)) throw refused('the model names files outside itself');
    // an accessor without data is filled with zeros, as many as it says: a small file could ask for any memory
    if ((json.accessors ?? []).some((a) => !Number.isSafeInteger(a.count) || (a.count as number) > bytes.byteLength)) throw refused('the model says it holds more than the file does');
    const gltf = await new GLTFLoader().parseAsync(bytes, '');
    if (!usableMeshes(gltf.scene)) throw refused('the model has a surface without valid points');
    return gltf;
  } catch (err) {
    throw err instanceof PublishedError ? err : refused('not a model (binary glTF) the game can read');
  }
}

/** Whether every surface has finite points and its triangles use only those. */
function usableMeshes(root: Object3D): boolean {
  let ok = true;
  root.traverse((o) => {
    if (!(o as Mesh).isMesh || !ok) return;
    const { attributes, index } = (o as Mesh).geometry;
    const position = attributes.position;
    ok = !!position && position.itemSize === 3;
    for (let i = 0; ok && i < position!.count; i++) ok = Number.isFinite(position!.getX(i) + position!.getY(i) + position!.getZ(i));
    for (let i = 0; ok && index && i < index.count; i++) ok = index.getX(i) < position!.count;
  });
  return ok;
}

/** Ends with `signal` even when `work` (a host's function) does not listen to it. */
function until<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    signal.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/** Reads and checks the whole package but its furniture (`loader` reads that when asked). Throws a `LoadError` that may be shown and logged. */
export async function openHouse(o: HouseSource, opts: { signal?: AbortSignal; fetch?: typeof fetch; timeoutMs?: number } = {}): Promise<HousePackage> {
  const resolve: Resolver = async (objects, signal, options) => {
    try {
      return await o.resolve(objects, signal, options);
    } catch (err) {
      // the reason goes on (a busy server is asked again), the host's text does not
      throw new LoadError('the host gave no URL', failureOf(err));
    }
  };
  const fetcher = new ObjectFetcher({ resolve, ...(opts.fetch ? { fetch: opts.fetch } : {}) }, undefined);
  let total = 0;
  let list: ReturnType<typeof checkFileList>;

  async function read(file: string, max: number, signal: AbortSignal, sha256 = ''): Promise<ArrayBuffer> {
    const listed = list?.get(file);
    if (list && !listed) throw broken(`${file}: not in the "files" of manifest.json; run "house checksums" again`);
    if (listed && listed.size > max) throw broken(`${file}: larger than the ${max} bytes it may have`);
    let bytes: ArrayBuffer;
    try {
      bytes = await until(signal, fetcher.download({ key: file, sha256: listed?.sha256 ?? sha256, size: listed?.size ?? 0 }, '', file, signal, () => 0, listed?.size ?? max));
    } catch (err) {
      if (err instanceof PublishedError) throw err;
      if (opts.signal?.aborted) throw err;
      if (signal.aborted) throw signal.reason instanceof PublishedError ? signal.reason : new PublishedError(`${file}: no answer in time`, { reason: 'network' });
      // an error of the browser or of the host's function: only its kind, its text could hold the URL
      const failure = failureOf(err);
      throw new PublishedError(`${file}: ${failure.reason === 'network' ? 'no connection' : `no URL from the host, or it could not be read (${failure.reason})`}`, failure);
    }
    total += bytes.byteLength;
    if (total > HOUSE_LIMITS.total) throw broken(`the house package is larger than the ${HOUSE_LIMITS.total} bytes it may have`);
    return bytes;
  }
  async function readJson(file: string, max: number, signal: AbortSignal, sha256?: string): Promise<unknown> {
    const bytes = await read(file, max, signal, sha256);
    try {
      return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    } catch {
      throw broken(`${file}: not valid JSON`);
    }
  }
  /** Runs `work` with a signal that ends with the game, after the time limit, and with the first failure. */
  async function limited<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const failed = new AbortController();
    try {
      return await work(AbortSignal.any([failed.signal, AbortSignal.timeout(opts.timeoutMs ?? TIMEOUT_MS), ...(opts.signal ? [opts.signal] : [])]));
    } catch (err) {
      failed.abort(err);
      throw err;
    }
  }
  const model = async (file: string, signal: AbortSignal) => parseGlb(await read(file, HOUSE_LIMITS.glb, signal), file);

  return limited(async (signal) => {
    const json = await readJson('manifest.json', HOUSE_LIMITS.manifest, signal, o.manifestSha256);
    const { manifest, files } = checkManifest(json);
    list = checkFileList(manifest.files);
    const glbs = [...files.floors.map((f) => f.url), ...(files.roof ? [files.roof] : [])];
    const [plan, ...models] = await Promise.all([readJson(files.plan, HOUSE_LIMITS.plan, signal).then((p) => checkHousePlan(p, files)), ...glbs.map((g) => model(g, signal))]);
    const loaded = new Map(glbs.map((g, i) => [g, models[i]!]));
    return { manifest, files, plan, interior: INTERIOR_FILES.find((f) => list?.has(f)) ?? INTERIOR_FILES[0], checked: !!list, loader: { loadAsync: async (file) => loaded.get(file) ?? limited((s) => model(file, s)) } };
  });
}
