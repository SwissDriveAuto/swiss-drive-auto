/**
 * The landmarks: models in the place of plain buildings of the map, or on free ground. This part reads the list, loads
 * the model of a landmark when the player comes near, and holds it. When a model in the place of buildings is shown,
 * and which buildings are not drawn then, is decided by the world, which has the buildings (world-package.ts
 * `showLandmarks`).
 *
 * A landmark that replaces nothing is solid from the moment that the list is there, by the shapes in the list
 * (landmark-solid.ts). Vehicles wait for the list (`known`). While its model is not there, the same shapes are drawn:
 * nothing solid is ever invisible.
 *
 * A landmark never stops the game: one whose files are missing or not good is told on the console once and never asked
 * for again, and the plain buildings or the simple shapes stay.
 */
import { Group, Mesh, MeshLambertMaterial } from 'three';
import { isSlug } from '../../tools/lib/slug.ts';
import { HEIGHTS, isCollisionShape, KINDS, LV95, MAX_SHAPES, type ClearedPlace, type CollisionShape, type ObjectFile } from '../../tools/object/standard.ts';
import { LandmarkSolid, shapesGeometry, turnOf } from './landmark-solid.ts';
import { inWorld, type BuildingBox } from './landmarks.ts';
import { fetchModel, listModels, messageOf, modelFolder, type ModelSource } from './model-folder.ts';
import type { CompositeWorld } from './world.ts';

/**
 * A landmark in the list: its id, and where it stands (LV95 east and north), so that only what is near is loaded.
 *
 * One that replaces no building and is solid also has the fields `heading`, `height` (when it has one) and `collision`
 * of its `object.json` here: what stops people and vehicles must not wait for its files. So does one with `clears`.
 */
export interface LandmarkEntry {
  id: string;
  at: readonly [east: number, north: number];
  heading?: number;
  height?: number;
  collision?: readonly CollisionShape[];
  clears?: ClearedPlace;
}

export type LandmarkSource = ModelSource<LandmarkEntry>;

/** Landmarks in a folder of any web server: `index.json` (a list of `LandmarkEntry`), and `<id>/object.json` and `<id>/model.glb` for each. */
export const landmarkFolder = (baseUrl: string): LandmarkSource => modelFolder(baseUrl);

/** The model starts to load this much farther away than the detailed buildings are shown, m, so that it is there when they appear. */
export const LANDMARK_AHEAD = 600;
/** It is let go this much farther away than it starts to load, m. */
const KEEP = 1500;
/** The list may be off by this much from the file, m; not when it says what is solid. */
const LIST_OFF = 50;
/** A list that does not come is asked for this many times: each gets so long, and so long is waited before the next, ms. */
const LIST_TRIES = 3;
export const LIST_TIMES = { limit: 5000, pause: 1000 };
/** The shapes of a large landmark are drawn as far as this many times its reach, m: where its model is not loaded, it stands for itself, as nothing of the map does. */
const SEEN = 40;
/** The simple shapes, until the model is there: a dull stone grey. */
const SHAPES_COLOUR = 0x9a968e;

/** A landmark whose model is there. */
export interface Landmark {
  id: string;
  root: Group;
  /** The plain buildings that it stands for, in the frame of the world; none: it stands on free ground. */
  replaces: readonly BuildingBox[];
}

interface Item extends LandmarkEntry {
  source: LandmarkSource;
  x: number;
  z: number;
  /** How far what is solid of it goes from its origin, m. */
  reach: number;
  /** Undefined: far away. `failed` stays. */
  state?: 'failed' | AbortController | Landmark;
  /** It replaces nothing: the height 0 of its model in the world; undefined: there is no ground yet. */
  base(): number | undefined;
  /** Its shapes, for as long as it is near. */
  shapes?: Group;
}

export interface LandmarkLayerOptions {
  sources: readonly LandmarkSource[];
  origin: { e0: number; n0: number };
  /** Where the solid shapes go. */
  world: CompositeWorld;
  /** The height of the ground, when it is there. */
  ground(x: number, z: number): number | undefined;
  /** Gives the model the light, the snow and the haze of the buildings, once, and makes it ready to be drawn without a pause. */
  adopt(root: Group): Promise<void>;
  /** Forgets it and frees its geometries, materials and textures. */
  release(root: Group): void;
  /** The list is there: what is gone from the map (`buildings`, `clearsPitch`) is known from now on. */
  onList?(): void;
  log?(message: string): void;
}

export class LandmarkLayer {
  readonly root = new Group();
  /** The landmarks whose model is there. */
  ready: readonly Landmark[] = [];
  /** The list is there, or it will not come: until then nobody knows what is solid. */
  known = false;
  /** The buildings of the map that are gone, whether the model is there or not. */
  cleared: readonly BuildingBox[] = [];
  private pitches: readonly BuildingBox[] = [];
  private items: Item[] = [];
  private readonly closed = new AbortController();
  private readonly o: LandmarkLayerOptions;

  constructor(o: LandmarkLayerOptions) {
    this.o = o;
    this.root.name = 'landmarks';
    void listModels(o.sources.map(patient), entryOf, this.closed.signal, (m) => this.log(m)).then((list) => {
      if (this.closed.signal.aborted) return;
      this.items = list.map((e) => {
        const x = e.at[0] - o.origin.e0;
        const z = o.origin.n0 - e.at[1];
        return { ...e, x, z, reach: Math.max(0, ...(e.collision ?? []).map(reach)), base: () => e.height ?? o.ground(x, z) };
      });
      for (const item of this.items) this.makeSolid(item);
      const gone = (which: 'buildings' | 'pitches'): BuildingBox[] => list.flatMap((e) => (e.clears?.[which] ?? []).map((r) => inWorld(r, o.origin)));
      this.cleared = gone('buildings');
      this.pitches = gone('pitches');
      this.known = true;
      o.onList?.();
    });
  }

  /** Whether the pitch of the map with its middle at (x, z) is gone. */
  clearsPitch(x: number, z: number): boolean {
    return this.pitches.some((p) => Math.abs(x - p.x) <= p.w / 2 && Math.abs(z - p.z) <= p.d / 2);
  }

  private makeSolid(item: Item): void {
    if (!item.collision) return;
    const geometry = shapesGeometry(item.collision, item.x, item.z, item.heading!);
    geometry.computeBoundingBox();
    const { min, max } = geometry.boundingBox!;
    // (its height is that of the ground, which comes later)
    this.o.world.add({ name: partOf(item.id), box: { min: { x: min.x, y: -1e9, z: min.z }, max: { x: max.x, y: 1e9, z: max.z } }, make: () => new LandmarkSolid(geometry, item.base) });
  }

  /** The highest point of what is solid here at (x, z), when `ground` is the highest ground there can be. */
  heightBound(x: number, z: number, ground: (x: number, z: number) => number | undefined): number | undefined {
    let top: number | undefined;
    for (const { collision, reach, x: ix, z: iz, height } of this.items) {
      if (!collision || Math.hypot(ix - x, iz - z) > reach) continue;
      const base = height ?? ground(ix, iz);
      if (base !== undefined) top = Math.max(top ?? -Infinity, base + Math.max(...collision.map((s) => s.height)));
    }
    return top;
  }

  private log(message: string): void {
    (this.o.log ?? ((m: string) => console.warn(m)))(`landmarks: ${message}`);
  }

  /** Loads what is near (x, z) and lets go what is far; `radius`: how far the detailed buildings are shown, m. */
  update(x: number, z: number, radius: number): void {
    const near = radius + LANDMARK_AHEAD;
    let next: { item: Item; d: number } | undefined;
    for (const item of this.items) {
      const d = Math.hypot(item.x - x, item.z - z);
      if (!item.state && d <= near && d < (next?.d ?? Infinity)) next = { item, d };
      else if (item.state && item.state !== 'failed' && d > near + KEEP) {
        if (item.state instanceof AbortController) item.state.abort();
        else this.drop(item.state);
        item.state = undefined;
      }
      this.stand(item, d <= Math.max(near, SEEN * item.reach));
    }
    // one after the other, the nearest first: each costs a part of a frame when it is read and when it is first drawn
    if (next && !this.items.some((i) => i.state instanceof AbortController)) this.load(next.item);
  }

  /** A landmark that replaces nothing: puts it on the ground, and draws its shapes while its model is not there. */
  private stand(item: Item, near: boolean): void {
    const model = item.state && item.state !== 'failed' && !(item.state instanceof AbortController) && !item.state.replaces.length ? item.state.root : undefined;
    if (!model && !item.shapes && !(near && item.collision)) return;
    const y = item.base();
    if (model) this.place(model, y);
    if (model || !near) this.dropShapes(item);
    else {
      item.shapes ??= this.drawShapes(item);
      this.place(item.shapes, y);
    }
  }

  private place(root: Group, y: number | undefined): void {
    root.visible = y !== undefined;
    if (y === undefined || root.position.y === y) return;
    root.position.y = y;
    root.updateMatrixWorld(true);
  }

  private drawShapes(item: Item): Group {
    const root = new Group();
    root.name = `shapes ${item.id}`;
    root.add(new Mesh(shapesGeometry(item.collision!, item.x, item.z, item.heading!), new MeshLambertMaterial({ color: SHAPES_COLOUR })));
    void this.o.adopt(root);
    this.root.add(root);
    return root;
  }

  private dropShapes(item: Item): void {
    if (!item.shapes) return;
    item.shapes.removeFromParent();
    this.free(item.shapes);
    delete item.shapes;
  }

  private load(item: Item): void {
    const abort = new AbortController();
    item.state = abort;
    const current = (): boolean => item.state === abort && !this.closed.signal.aborted;
    void (async () => {
      const [json, glb] = await fetchModel(item.source, item.id, KINDS.landmark.bytes, AbortSignal.any([abort.signal, this.closed.signal]));
      // only now: who never comes near a landmark never loads the check
      const { readLandmark } = await import('./landmark-file.ts');
      if (!current()) return;
      const { object, place, root } = await readLandmark(json, glb);
      if (!current()) return this.free(root);
      if (object.id !== item.id || !agrees(item, object)) {
        this.free(root);
        throw new Error('the list and the file do not agree');
      }
      const { e0, n0 } = this.o.origin;
      root.name = `landmark ${item.id}`;
      root.position.set(place.at[0] - e0, place.height ?? 0, n0 - place.at[1]);
      root.rotation.y = turnOf(place.heading);
      root.visible = false;
      root.updateMatrixWorld(true);
      await this.o.adopt(root);
      if (!current()) return this.free(root);
      this.root.add(root);
      const landmark: Landmark = { id: item.id, root, replaces: (place.replaces ?? []).map((r) => inWorld(r, this.o.origin)) };
      item.state = landmark;
      this.ready = [...this.ready, landmark];
    })().catch((err: unknown) => {
      if (!current()) return;
      item.state = 'failed';
      this.log(`"${item.id}" is not shown, ${item.collision ? 'its simple shapes are' : 'what the map has there is'}: ${messageOf(err)}`);
    });
  }

  private drop(landmark: Landmark): void {
    this.ready = this.ready.filter((l) => l !== landmark);
    landmark.root.removeFromParent();
    this.free(landmark.root);
  }

  private free(root: Group): void {
    this.o.release(root);
  }

  /** The landmarks drawn now (tests, the console). */
  get shown(): string[] {
    return this.ready.filter((l) => l.root.visible).map((l) => l.id);
  }

  dispose(): void {
    this.closed.abort();
    for (const l of this.ready) this.drop(l);
    for (const item of this.items) {
      this.dropShapes(item);
      if (item.collision) this.o.world.remove(partOf(item.id));
    }
    this.items = [];
    this.root.removeFromParent();
  }
}

/** The name of its part of the collision world: as solid as a building, for whoever asks for the buildings. */
const partOf = (id: string): string => `buildings/landmark/${id}`;

/** How far a shape goes from the origin of the model at most, m. */
const reach = (s: CollisionShape): number => Math.hypot(...s.at) + (s.shape === 'cylinder' ? s.radius : Math.hypot(s.width, s.length) / 2);

/** The same source, but a list that does not come is asked for again a few times: a vehicle waits for it, though not for ever. */
const patient = (source: LandmarkSource): LandmarkSource => ({
  fetch: (id, file, signal) => source.fetch(id, file, signal),
  async list(signal) {
    for (let n = 1; ; n++) {
      const limit = AbortSignal.timeout(LIST_TIMES.limit);
      const late = new Promise<never>((_, no) => limit.addEventListener('abort', () => no(new Error('the list did not come in time'))));
      try {
        return await Promise.race([source.list(AbortSignal.any([signal, limit])), late]);
      } catch (err) {
        if (signal.aborted || n === LIST_TRIES) throw err;
        await new Promise((r) => setTimeout(r, LIST_TIMES.pause));
      }
    }
  },
});

/** What is solid by a list or a file, to compare them. */
const solidOf = (shapes: ObjectFile['collision'] | undefined): string =>
  typeof shapes === 'object' ? shapes.map((s) => [s.shape, ...s.at, ...(s.shape === 'cylinder' ? [s.radius] : [s.width, s.length]), ...(s.shape === 'ramp' ? [s.low, s.up] : []), s.height].join(' ')).join() : '';

/** What is gone by a list or a file, to compare them. */
const goneOf = (clears: ClearedPlace | undefined): string => JSON.stringify([clears?.buildings?.map((b) => [b.id, b.at, b.size]), clears?.pitches?.map((p) => [p.at, p.size])]);

/** Whether the list says the same as the file: about where it stands, and exactly what is solid and what is gone. */
export function agrees(entry: LandmarkEntry, { place, collision }: Pick<ObjectFile, 'place' | 'collision'>): boolean {
  if (!place || solidOf(entry.collision) !== solidOf(collision) || goneOf(entry.clears) !== goneOf(place.clears)) return false;
  const off = Math.hypot(place.at[0] - entry.at[0], place.at[1] - entry.at[1]);
  return entry.collision ? off === 0 && entry.heading === place.heading && entry.height === place.height : off <= LIST_OFF;
}

const isCleared = (v: unknown): v is ClearedPlace => {
  const { buildings = [], pitches = [] } = (v ?? {}) as Record<string, unknown>;
  const pair = (p: unknown): boolean => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
  const box = (b: Partial<Record<string, unknown>> | null): boolean => pair(b?.at) && pair(b?.size);
  return Array.isArray(buildings) && buildings.every((b) => box(b) && typeof b.id === 'string') && Array.isArray(pitches) && pitches.every(box);
};

function entryOf(raw: unknown): LandmarkEntry | undefined {
  const { id, at, heading, height, collision, clears } = (raw ?? {}) as Partial<Record<keyof LandmarkEntry, unknown>>;
  if (typeof id !== 'string' || !isSlug(id) || !Array.isArray(at) || at.length !== 2) return undefined;
  const [e, n] = at as unknown[];
  const within = (v: unknown, [min, max]: readonly [number, number]): v is number => typeof v === 'number' && v >= min && v <= max;
  if (!within(e, LV95.e) || !within(n, LV95.n)) return undefined;
  if (clears !== undefined && !isCleared(clears)) return undefined;
  const entry: LandmarkEntry = { id, at: [e, n], ...(clears ? { clears } : {}) };
  if (collision === undefined) return entry;
  if (!Array.isArray(collision) || !collision.length || collision.length > MAX_SHAPES || !collision.every(isCollisionShape) || !within(heading, [0, 360])) return undefined;
  if (height !== undefined && !within(height, HEIGHTS)) return undefined;
  return { ...entry, heading, ...(height === undefined ? {} : { height }), collision };
}
