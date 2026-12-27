/**
 * The vehicles from model files that the player can choose (docs/make-a-vehicle.md): where they come from, their list,
 * and the look of the chosen one. A file is read only when its vehicle is chosen, checked before anything else sees it
 * (vehicle-file.ts), and never stops the game: what cannot be shown leaves the built-in vehicle in its place.
 */
import { KINDS, type VehicleType } from '../../tools/object/standard.ts';
import { isSlug } from '../../tools/lib/slug.ts';
import type { BikeDesign } from './bike-model.ts';
import type { CarDesign } from './car.ts';
import { fetchModel, listModels, messageOf, modelFolder, type ModelSource } from './model-folder.ts';
import { BIKE_LOOKS, CAR_LOOKS, type Options } from './settings.ts';
import type { VehicleLook } from './vehicle-file.ts';
import type { PaintOption } from './vehicle-paint.ts';

/** A vehicle in the list. Its `id` is what the settings keep. */
export interface VehicleEntry {
  id: string;
  kind: VehicleType;
  name: string;
}

/** Where vehicles come from. */
export type VehicleSource = ModelSource<VehicleEntry>;

/** Vehicles in a folder of any web server: `index.json` (a list of `VehicleEntry`), and `<id>/object.json` and `<id>/model.glb` for each. */
export const vehicleFolder = (baseUrl: string): VehicleSource => modelFolder(baseUrl);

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
  private lists: Promise<void> | undefined;
  /** The files that are read, or were: they never reject. */
  private readonly reads = new Map<string, Promise<unknown>>();
  /** Vehicles that the player has been told about. */
  private readonly told = new Set<string>();

  constructor(o: VehicleListOptions) {
    this.o = o;
  }

  private log(message: string): void {
    (this.o.log ?? ((m: string) => console.warn(m)))(`vehicles: ${message}`);
  }

  /** Reads the lists of all sources; one that fails has no vehicles. */
  load(): Promise<void> {
    return (this.lists ??= this.readLists());
  }

  /** Whether a vehicle can be shown, once it is read. */
  async available(kind: VehicleType, id: string): Promise<boolean> {
    if (BUILT_IN.has(id)) return true;
    await this.load();
    const look = this.look(kind, id);
    await this.reads.get(id);
    return !!(look ?? this.look(kind, id));
  }

  private async readLists(): Promise<void> {
    const { sources, signal } = this.o;
    const list = await listModels(sources, entryOf, signal, (m) => this.log(m), BUILT_IN);
    if (signal.aborted) return;
    for (const item of list) this.items.set(item.id, item);
    this.listed = true;
    this.o.onChange();
  }

  /** The vehicles of a kind that can be chosen, by name. */
  of(kind: VehicleType): VehicleEntry[] {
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

  /** The colour that the chosen model has itself, when it comes from a file and is loaded. */
  paint(key: PaintOption, o: Pick<Options, 'carModel' | 'bikeModel'>): number | undefined {
    return (key === 'carPaint' ? this.car(o.carModel) : key === 'bikePaint' ? this.bike(o.bikeModel) : undefined)?.paint;
  }

  /** The look of a chosen vehicle; undefined while it loads (`onChange` tells) and for one that cannot be shown. */
  private look(kind: VehicleType, id: string): VehicleLook | undefined {
    const item = this.items.get(id);
    if (!item || item.kind !== kind || item.state === 'loading' || item.state instanceof Error) return undefined;
    if (item.state) return item.state;
    item.state = 'loading';
    const read = this.read(item).then(
      (look) => (item.state = look),
      (err: unknown) => {
        item.state = err instanceof Error ? err : new Error(String(err));
        if (!this.o.signal.aborted) this.log(`"${id}" cannot be shown: ${messageOf(err)}`);
      },
    );
    this.reads.set(id, read);
    void read.then(() => !this.o.signal.aborted && this.o.onChange());
    return undefined;
  }

  private async read({ id, kind, source }: Item): Promise<VehicleLook> {
    const [json, glb] = await fetchModel(source, id, KINDS.vehicle.bytes, this.o.signal);
    // only now: a player who keeps the built-in vehicles never loads the check
    const { readVehicle } = await import('./vehicle-file.ts');
    const { look } = await readVehicle(json, glb);
    if (look.kind !== kind) throw new Error(`the list says ${kind}, the file ${look.kind}`);
    return look;
  }

  /** The name of the chosen vehicle when it cannot be shown, once for each: the player reads it one time. */
  problemOf(kind: VehicleType, id: string): string | undefined {
    if (!this.listed || BUILT_IN.has(id) || this.told.has(id)) return undefined;
    const item = this.items.get(id);
    if (item && item.kind === kind && !(item.state instanceof Error)) return undefined;
    this.told.add(id);
    return item?.name ?? id;
  }
}

function entryOf(raw: unknown): VehicleEntry | undefined {
  const { id, kind, name } = (raw ?? {}) as Partial<Record<keyof VehicleEntry, unknown>>;
  if (typeof id !== 'string' || !isSlug(id) || (kind !== 'car' && kind !== 'bike') || typeof name !== 'string' || !name.trim()) return undefined;
  return { id, kind, name: name.trim().slice(0, 80) };
}
