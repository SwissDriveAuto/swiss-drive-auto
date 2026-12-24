/**
 * Models that somebody made for the game after the object standard (docs/make-an-object.md), in a folder of any web
 * server or wherever a host keeps them: a list, and the two files of each. Vehicles (vehicle-list.ts) and landmarks
 * (landmark-layer.ts) come this way.
 */
import { MODEL_GLB, OBJECT_JSON, PACKAGE_LIMITS } from '../../tools/object/standard.ts';
import { readLimited } from './read-limited.ts';

export type ModelFile = typeof OBJECT_JSON | typeof MODEL_GLB;

/** Where models come from; `Entry` is a line of the list. */
export interface ModelSource<Entry> {
  list(signal: AbortSignal): Promise<readonly Entry[]>;
  /** One of the two files of a model. */
  fetch(id: string, file: ModelFile, signal: AbortSignal): Promise<Response>;
}

/** The list of a folder of models, beside their folders. */
export const MODELS_INDEX = 'index.json';
/** The largest list that is read, bytes, and the most models of one source. */
const INDEX_BYTES = 256 * 1024;
const MOST = 500;

/** Models in a folder of any web server: `index.json` (the list), and `<id>/object.json` and `<id>/model.glb` for each. */
export function modelFolder<Entry>(baseUrl: string): ModelSource<Entry> {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return {
    async list(signal) {
      const res = await fetch(base + MODELS_INDEX, { signal, cache: 'no-cache' });
      if (!res.ok) throw new Error(`${base}${MODELS_INDEX}: HTTP ${res.status}`);
      const bytes = await readLimited(res, INDEX_BYTES);
      if (!bytes) throw new Error(`${base}${MODELS_INDEX}: too large`);
      return JSON.parse(new TextDecoder().decode(bytes)) as Entry[];
    },
    fetch: (id, file, signal) => fetch(`${base}${id}/${file}`, { signal, cache: 'no-cache' }),
  };
}

/**
 * The entries of all sources, each with its source; the first source that has an id wins. `entryOf` reads a line of a
 * list (undefined: not valid). A source that fails has no models.
 */
export async function listModels<Entry extends { id: string }>(sources: readonly ModelSource<Entry>[], entryOf: (raw: unknown) => Entry | undefined, signal: AbortSignal, log: (message: string) => void, taken: ReadonlySet<string> = new Set()): Promise<(Entry & { source: ModelSource<Entry> })[]> {
  const lists = await Promise.all(
    sources.map(async (source) => {
      try {
        const list: unknown = await source.list(signal);
        if (!Array.isArray(list)) throw new Error('the list is not a list');
        return list.slice(0, MOST) as unknown[];
      } catch (err) {
        if (!signal.aborted) log(messageOf(err));
        return [];
      }
    }),
  );
  const out = new Map<string, Entry & { source: ModelSource<Entry> }>();
  if (signal.aborted) return [];
  lists.forEach((list, i) => {
    for (const raw of list) {
      const e = entryOf(raw);
      if (!e) log('an entry of a list is not valid');
      else if (taken.has(e.id) || out.has(e.id)) log(`"${e.id}" is there twice; the first one is used`);
      else out.set(e.id, { ...e, source: sources[i]! });
    }
  });
  return [...out.values()];
}

/** The two files of a model, the model at most `bytes` long. */
export async function fetchModel(source: ModelSource<unknown>, id: string, bytes: number, signal: AbortSignal): Promise<[json: Uint8Array, glb: Uint8Array]> {
  const file = async (name: ModelFile, max: number): Promise<Uint8Array> => {
    const res = await source.fetch(id, name, signal);
    if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
    const read = await readLimited(res, max);
    if (!read) throw new Error(`${name}: more than ${max} bytes`);
    return read;
  };
  return Promise.all([file(OBJECT_JSON, PACKAGE_LIMITS.json), file(MODEL_GLB, bytes)]);
}

/** Something that does not come is asked for this many times: each gets so long, and so long is waited before the next, ms. */
const TRIES = 3;
export const LIST_TIMES = { limit: 5000, pause: 1000 };

/** Asks a few times when no answer comes: a vehicle waits for it, though not for ever. */
export async function patiently<T>(ask: (signal: AbortSignal) => Promise<T>, signal: AbortSignal): Promise<T> {
  for (let n = 1; ; n++) {
    const limit = AbortSignal.timeout(LIST_TIMES.limit);
    const late = new Promise<never>((_, no) => limit.addEventListener('abort', () => no(new Error('the list did not come in time'))));
    try {
      return await Promise.race([ask(AbortSignal.any([signal, limit])), late]);
    } catch (err) {
      if (signal.aborted || n === TRIES) throw err;
      await new Promise((r) => setTimeout(r, LIST_TIMES.pause));
    }
  }
}

export const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));
