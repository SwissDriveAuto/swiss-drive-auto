/**
 * Extra objects of a host (viewer/ENGINE.md, "Extra objects"): models that are not in the map and not in this
 * repository, for example those of a release of the workshop. The host gives a list, or a function that is asked for
 * the area around the player. This part asks for the areas, checks what comes back and hands it to the layer that
 * draws all such models (landmark-layer.ts).
 *
 * An entry has the fields of `object.json` (docs/make-an-object.md) and is checked by the same rules. What is solid is
 * in the entry, never in the model, so it is there before the model is, and the same for everybody.
 */
import { isNamedMeasure, KINDS, realityToShow, LICENCES, LV95, type CollisionShape, type ModelKind, type ObjectFile, type ObjectPlace, type ObjectReality } from '../../tools/object/standard.ts';
import { openContentCache, type ContentCache } from './content-cache.ts';
import type { Eye } from './eyes.ts';
import { messageOf, patiently } from './model-folder.ts';
import { readLimited } from './read-limited.ts';
import type { RaceBox } from './race-summary.ts';
import { sha256Hex } from './sha256.ts';
import type { WorkCredit } from './works-credits.ts';

/** An object at a place. The fields of its `object.json` keep their names; others that it has are ignored. */
export interface ExtraObject extends Pick<ObjectFile, 'kind' | 'name' | 'size' | 'author' | 'licence' | 'sources' | 'collision' | 'reality' | 'garage'> {
  /** Of this object at this place: the same model at two places needs two. a to z, 0 to 9 and single dashes. */
  id: string;
  /** Where it stands; only `map: 'lv95'` is shown, others are left out without a note. */
  place: Omit<ObjectPlace, 'clears'>;
  /** The address of `model.glb` (http, https or blob), relative to the page. */
  model: string;
  /** Of `model.glb`, 64 lowercase hex digits. */
  sha256: string;
  /** `preview`: nobody has reviewed it. It stops nobody, says so on the screen, and is gone during a race. Default `normal`. */
  state?: 'normal' | 'preview';
}

/** An object that a plugin shows (`PluginObjects.show`). */
export interface PluginObject extends ExtraObject {
  /** The id of an extra object of the host that this one stands for, for example its older version: that one is gone while this one is drawn. */
  insteadOf?: string;
  /** While it is drawn, the plain buildings of the map that it stands on are not (they stay solid), and an extra object of the host that is a building (`landmark`, `structure`) and mostly under it is gone, as with `insteadOf`. Not for one with `place.replaces`, which names its buildings. */
  hidesBuildings?: boolean;
}

/** The kinds that are buildings: one that hides the buildings under it hides extra objects of these too, and no bench, fountain or garden. */
export const BUILDING_KINDS: ReadonlySet<ModelKind> = new Set<ModelKind>(['landmark', 'structure']);

/** A part of the map in LV95, m. */
export type ObjectArea = RaceBox;

/** All extra objects of a host, or a function that gives those in an area (what lies outside of it is ignored). */
export type ExtraObjects = readonly ExtraObject[] | ((area: ObjectArea, signal: AbortSignal) => Promise<readonly ExtraObject[]>);

/** The areas are squares of this side on the grid of LV95, m: always the same ones, so a host can have a file for each. */
export const OBJECT_AREA = 4000;
/** The most objects in one area. */
export const OBJECTS_IN_AREA = 500;
/** What is solid goes at most this far from the place of its object, m (`MAX_SIDE` and the 5 % that the check allows, across the corner). */
const SOLID_REACH = 750;
/** An area is asked for this much before the first model in it can be needed, m, and forgotten this much later. */
const AHEAD = 1000;
const KEEP = 1500;
/** A model that takes longer is given up, ms. */
const MODEL_TIME = 30_000;

/** An entry that passed the check. */
export interface CheckedObject {
  entry: ExtraObject;
  /** Its solid shapes; undefined: it stops nobody, or the plain buildings that it stands for do. */
  solid?: readonly CollisionShape[];
}

interface Area {
  key: string;
  box: ObjectArea;
  known: boolean;
  abort: AbortController;
}

export interface ObjectAreasOptions {
  objects: ExtraObjects;
  origin: { e0: number; n0: number };
  /** The objects of an area are known. */
  add(area: string, objects: readonly CheckedObject[]): void;
  /** The area is far away. */
  remove(area: string): void;
  log(message: string): void;
}

/** Which areas around the players are known. */
export class ObjectAreas {
  private readonly areas = new Map<string, Area>();
  private readonly told = new Set<string>();
  private readonly o: ObjectAreasOptions;

  constructor(o: ObjectAreasOptions) {
    this.o = o;
  }

  /** Asks for the areas that models within `reach` of one of the eyes can be in, and forgets those far away from all. */
  update(eyes: readonly Eye[], reach: number): void {
    for (const a of this.areas.values()) {
      if (this.away(a.box, eyes) <= reach + AHEAD + KEEP) continue;
      a.abort.abort();
      this.areas.delete(a.key);
      if (a.known) this.o.remove(a.key);
    }
    for (let i = 0; i < eyes.length; i++) {
      const { e, n } = this.lv95(eyes[i]!.x, eyes[i]!.z);
      for (const box of areasNear(e, n, reach + AHEAD)) if (!this.areas.has(keyOf(box))) this.ask(box);
    }
  }

  /** How far an area is from the nearest eye, m. */
  private away(box: ObjectArea, eyes: readonly Eye[]): number {
    const { e0, n0 } = this.o.origin;
    let d = Infinity;
    for (let i = 0; i < eyes.length; i++) d = Math.min(d, distance(box, e0 + eyes[i]!.x, n0 - eyes[i]!.z));
    return d;
  }

  /** Whether everything that can be solid at (x, z) is known, or will not come. */
  knownAt(x: number, z: number): boolean {
    const { e, n } = this.lv95(x, z);
    return areasNear(e, n, SOLID_REACH).every((box) => this.areas.get(keyOf(box))?.known);
  }

  dispose(): void {
    for (const a of this.areas.values()) a.abort.abort();
    this.areas.clear();
  }

  private lv95(x: number, z: number): { e: number; n: number } {
    return { e: this.o.origin.e0 + x, n: this.o.origin.n0 - z };
  }

  private ask(box: ObjectArea): void {
    const area: Area = { key: keyOf(box), box, known: false, abort: new AbortController() };
    this.areas.set(area.key, area);
    const { signal } = area.abort;
    void this.read(box, signal)
      .catch((err: unknown) => {
        if (!signal.aborted) this.tell(`the objects of an area did not come: ${messageOf(err)}`);
        return [];
      })
      .then((objects) => {
        if (signal.aborted) return;
        area.known = true;
        this.o.add(area.key, objects);
      });
  }

  private async read(box: ObjectArea, signal: AbortSignal): Promise<CheckedObject[]> {
    const { objects } = this.o;
    const list: unknown = typeof objects === 'function' ? await patiently(async (s) => objects(box, s), signal) : objects;
    if (!Array.isArray(list)) throw new Error('the answer is not a list');
    const here = (list as unknown[]).filter((raw) => isIn(box, raw));
    if (here.length > OBJECTS_IN_AREA) this.tell(`an area has ${here.length} objects; only the first ${OBJECTS_IN_AREA} are used`);
    if (!here.length) return [];
    // only now: who has no extra objects never loads the check
    const { checkExtraObject } = await import('./extra-object-file.ts');
    return here.slice(0, OBJECTS_IN_AREA).flatMap((raw) => {
      const checked = checkExtraObject(raw);
      if (typeof checked !== 'string') return [checked];
      this.tell(checked);
      return [];
    });
  }

  /** Each thing once, also when the player comes back. */
  private tell(message: string): void {
    if (this.told.has(message)) return;
    this.told.add(message);
    this.o.log(message);
  }
}

const keyOf = (b: ObjectArea): string => `${b.minE / 1000}-${b.minN / 1000}`;

/** The areas within `reach` of a point. */
function areasNear(e: number, n: number, reach: number): ObjectArea[] {
  const out: ObjectArea[] = [];
  const first = (v: number): number => Math.floor((v - reach) / OBJECT_AREA) * OBJECT_AREA;
  for (let minE = first(e); minE <= e + reach; minE += OBJECT_AREA)
    for (let minN = first(n); minN <= n + reach; minN += OBJECT_AREA) {
      const box = { minE, minN, maxE: minE + OBJECT_AREA, maxN: minN + OBJECT_AREA };
      // (nothing can be asked for outside of LV95)
      const outside = box.maxE <= LV95.e[0] || box.minE > LV95.e[1] || box.maxN <= LV95.n[0] || box.minN > LV95.n[1];
      if (!outside && distance(box, e, n) <= reach) out.push(box);
    }
  return out;
}

const distance = (b: ObjectArea, e: number, n: number): number => Math.hypot(Math.max(b.minE - e, 0, e - b.maxE), Math.max(b.minN - n, 0, n - b.maxN));

/** Whether the entry stands in the area; an entry without a place that can be read is in all, so that it is told. */
function isIn(b: ObjectArea, raw: unknown): boolean {
  const place = (raw as Partial<ExtraObject> | null | undefined)?.place as Partial<ObjectPlace> | undefined;
  if (typeof place?.map === 'string' && place.map !== 'lv95') return false;
  const [e, n] = Array.isArray(place?.at) ? (place.at as unknown[]) : [];
  if (typeof e !== 'number' || typeof n !== 'number') return true;
  return e >= b.minE && e < b.maxE && n >= b.minN && n < b.maxN;
}

/** The credits of these objects, each work once: the object, and the works of others that are in it or, for OpenStreetMap, that it was measured with. */
export function objectCredits(objects: readonly ExtraObject[]): WorkCredit[] {
  const out = new Map<string, WorkCredit>();
  const add = (title: string, author: string, id: string, url?: string, object?: string, reality?: ObjectReality): void => {
    const name = LICENCES[id]!.name;
    // (the terms of open data are not on the list of licences)
    const licence = id.startsWith('LicenseRef-') ? { licence: name } : { licence: name, licenceUrl: `https://spdx.org/licenses/${id}.html` };
    // (a real and a made-up one can have the same name)
    const key = [title, author, id, ...(reality ? [JSON.stringify(reality)] : [])].join('\n');
    // (the nearest of several is the one to go to)
    const at = out.get(key)?.object ?? object;
    const link = url ?? out.get(key)?.url;
    out.set(key, { title, author, ...licence, ...(link ? { url: link } : {}), ...(at ? { object: at } : {}), ...(reality ? { reality } : {}) });
  };
  for (const { id, name, author, licence, sources, reality } of objects) {
    add(name, author, licence, undefined, id, realityToShow({ reality }));
    for (const s of sources) if (s.use !== 'measure' || isNamedMeasure(s)) add(s.title, s.author ?? s.title, s.licence!, s.url);
  }
  return [...out.values()];
}

/** The browser's store of files by their hash, opened once: the models of a release never change. */
let store: Promise<ContentCache | undefined> | undefined;

/** The bytes of the model of an entry, with the right hash: from the browser's store, else from its address. */
export async function fetchExtraModel({ model, sha256, kind, state }: ExtraObject, stop: AbortSignal): Promise<Uint8Array> {
  const signal = AbortSignal.any([stop, AbortSignal.timeout(MODEL_TIME)]);
  const cache = await (store ??= openContentCache());
  const stored = await cache?.get(sha256);
  if (stored && (await sha256Hex(stored)) === sha256) return new Uint8Array(stored);
  const res = await fetch(model, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const bytes = await readLimited(res, KINDS[kind].bytes);
  if (!bytes) throw new Error(`the model has more than ${KINDS[kind].bytes} bytes`);
  if ((await sha256Hex(bytes.buffer)) !== sha256) throw new Error('the model has another SHA-256 than the list says');
  // (a preview changes often: it is not kept)
  if (state !== 'preview') void cache?.put(sha256, bytes.buffer, 'model/gltf-binary').catch(() => undefined);
  return bytes;
}
