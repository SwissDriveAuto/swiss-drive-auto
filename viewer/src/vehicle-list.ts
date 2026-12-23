/**
 * The vehicles from model files that the player can choose (docs/make-a-vehicle.md): where they come from, their list,
 * and the look of the chosen one. A file is read only when its vehicle is chosen, checked before anything else sees it
 * (vehicle-file.ts), and never stops the game: what cannot be shown leaves the built-in vehicle in its place.
 */
import { KINDS, MODEL_GLB, OBJECT_JSON, PACKAGE_LIMITS } from '../../tools/object/standard.ts';
import { isSlug } from '../../tools/lib/slug.ts';
import type { BikeDesign } from './bike-model.ts';
import type { CarDesign } from './car.ts';
import { readLimited } from './read-limited.ts';
import { BIKE_LOOKS, CAR_LOOKS } from './settings.ts';
import type { VehicleKind } from './vehicle.ts';
import type { VehicleLook } from './vehicle-file.ts';

/** A vehicle in the list. Its `id` is what the settings keep. */
export interface VehicleEntry {
  id: string;
  kind: VehicleKind;
  name: string;
}

/** Where vehicles come from. */
export interface VehicleSource {
  list(signal: AbortSignal): Promise<readonly VehicleEntry[]>;
  /** One of the two files of a vehicle. */
  fetch(id: string, file: typeof OBJECT_JSON | typeof MODEL_GLB, signal: AbortSignal): Promise<Response>;
}

/** The list of a folder of vehicles, beside their folders. */
export const VEHICLES_INDEX = 'index.json';
/** The largest list that is read, bytes, and the most vehicles of one source. */
const INDEX_BYTES = 256 * 1024;
const MOST = 500;

/** Vehicles in a folder of any web server: `index.json` (a list of `VehicleEntry`), and `<id>/object.json` and `<id>/model.glb` for each. */
export function vehicleFolder(baseUrl: string): VehicleSource {
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  return {
    async list(signal) {
      const res = await fetch(base + VEHICLES_INDEX, { signal, cache: 'no-cache' });
      if (!res.ok) throw new Error(`${base}${VEHICLES_INDEX}: HTTP ${res.status}`);
      const bytes = await readLimited(res, INDEX_BYTES);
      if (!bytes) throw new Error(`${base}${VEHICLES_INDEX}: too large`);
      return JSON.parse(new TextDecoder().decode(bytes)) as VehicleEntry[];
    },
    fetch: (id, file, signal) => fetch(`${base}${id}/${file}`, { signal, cache: 'no-cache' }),
  };
}

/** The ids of the vehicles that the game has itself. */
const BUILT_IN: ReadonlySet<string> = new Set([...CAR_LOOKS, ...BIKE_LOOKS]);

interface Item extends VehicleEntry {
  source: VehicleSource;
  /** Undefined until the vehicle was chosen; then loading, its look, or why it cannot be shown. */
  state?: 'loading' | VehicleLook | Error;
}

export interface VehicleListOptions {
  /** The first source that has an id wins. */
  sources: readonly VehicleSource[];
  signal: AbortSignal;
  /** The list, or the look of a vehicle, became known. */
  onChange(): void;
  log?(message: string): void;
}

export class VehicleList {
  private readonly items = new Map<string, Item>();
  private readonly o: VehicleListOptions;
  private listed = false;
  /** Vehicles that the player has been told about. */
  private readonly told = new Set<string>();

  constructor(o: VehicleListOptions) {
    this.o = o;
  }

  private log(message: string): void {
    (this.o.log ?? ((m: string) => console.warn(m)))(`vehicles: ${message}`);
  }

  /** Reads the lists of all sources; one that fails has no vehicles. */
  async load(): Promise<void> {
    const { sources, signal } = this.o;
    const lists = await Promise.all(
      sources.map(async (source) => {
        try {
          const list: unknown = await source.list(signal);
          if (!Array.isArray(list)) throw new Error('the list is not a list');
          return list.slice(0, MOST) as unknown[];
        } catch (err) {
          if (!signal.aborted) this.log(messageOf(err));
          return [];
        }
      }),
    );
    if (signal.aborted) return;
    lists.forEach((list, i) => {
      for (const raw of list) {
        const e = entryOf(raw);
        if (!e) this.log('an entry of a list is not valid');
        else if (BUILT_IN.has(e.id) || this.items.has(e.id)) this.log(`"${e.id}" is there twice; the first one is used`);
        else this.items.set(e.id, { ...e, source: sources[i]! });
      }
    });
    this.listed = true;
    this.o.onChange();
  }

  /** The vehicles of a kind that can be chosen, by name. */
  of(kind: VehicleKind): VehicleEntry[] {
    return [...this.items.values()].filter((v) => v.kind === kind && !(v.state instanceof Error)).map(({ id, name }) => ({ id, kind, name })).sort((a, b) => a.name.localeCompare(b.name));
  }

  car(id: string): CarDesign | undefined {
    const look = this.look('car', id);
    return look?.kind === 'car' ? look.design : undefined;
  }

  bike(id: string): BikeDesign | undefined {
    const look = this.look('bike', id);
    return look?.kind === 'bike' ? look.design : undefined;
  }

  /** The look of a chosen vehicle; undefined while it loads (`onChange` tells) and for one that cannot be shown. */
  private look(kind: VehicleKind, id: string): VehicleLook | undefined {
    const item = this.items.get(id);
    if (!item || item.kind !== kind || item.state === 'loading' || item.state instanceof Error) return undefined;
    if (item.state) return item.state;
    item.state = 'loading';
    void this.read(item).then(
      (look) => (item.state = look),
      (err: unknown) => {
        item.state = err instanceof Error ? err : new Error(String(err));
        if (!this.o.signal.aborted) this.log(`"${id}" cannot be shown: ${messageOf(err)}`);
      },
    ).then(() => !this.o.signal.aborted && this.o.onChange());
    return undefined;
  }

  private async read({ id, kind, source }: Item): Promise<VehicleLook> {
    const { signal } = this.o;
    const file = async (name: typeof OBJECT_JSON | typeof MODEL_GLB, max: number): Promise<Uint8Array> => {
      const res = await source.fetch(id, name, signal);
      if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
      const bytes = await readLimited(res, max);
      if (!bytes) throw new Error(`${name}: more than ${max} bytes`);
      return bytes;
    };
    const [json, glb] = await Promise.all([file(OBJECT_JSON, PACKAGE_LIMITS.json), file(MODEL_GLB, KINDS.vehicle.bytes)]);
    // only now: a player who keeps the built-in vehicles never loads the check
    const { readVehicle } = await import('./vehicle-file.ts');
    const { look } = await readVehicle(json, glb);
    if (look.kind !== kind) throw new Error(`the list says ${kind}, the file ${look.kind}`);
    return look;
  }

  /** The name of the chosen vehicle when it cannot be shown, once for each: the player reads it one time. */
  problemOf(kind: VehicleKind, id: string): string | undefined {
    if (!this.listed || BUILT_IN.has(id) || this.told.has(id)) return undefined;
    const item = this.items.get(id);
    if (item && item.kind === kind && !(item.state instanceof Error)) return undefined;
    this.told.add(id);
    return item?.name ?? id;
  }
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

function entryOf(raw: unknown): VehicleEntry | undefined {
  const { id, kind, name } = (raw ?? {}) as Partial<Record<keyof VehicleEntry, unknown>>;
  if (typeof id !== 'string' || !isSlug(id) || (kind !== 'car' && kind !== 'bike') || typeof name !== 'string' || !name.trim()) return undefined;
  return { id, kind, name: name.trim().slice(0, 80) };
}
