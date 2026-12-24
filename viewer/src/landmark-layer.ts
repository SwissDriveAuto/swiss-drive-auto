/**
 * The landmarks: models in the place of plain buildings of the map. This part reads the list, loads the model of a
 * landmark when the player comes near, and holds it. When a model is shown, and which buildings are not drawn then, is
 * decided by the world, which has the buildings (world-package.ts `showLandmarks`).
 *
 * A landmark never stops the game: one whose files are missing or not good is told on the console once and never asked
 * for again, and the plain buildings stay.
 */
import { Group } from 'three';
import { isSlug } from '../../tools/lib/slug.ts';
import { KINDS, LV95 } from '../../tools/object/standard.ts';
import { inWorld, type BuildingBox } from './landmarks.ts';
import { fetchModel, listModels, messageOf, modelFolder, type ModelSource } from './model-folder.ts';

/** A landmark in the list: its id, and where it stands (LV95 east and north), so that only what is near is loaded. */
export interface LandmarkEntry {
  id: string;
  at: readonly [east: number, north: number];
}

export type LandmarkSource = ModelSource<LandmarkEntry>;

/** Landmarks in a folder of any web server: `index.json` (a list of `LandmarkEntry`), and `<id>/object.json` and `<id>/model.glb` for each. */
export const landmarkFolder = (baseUrl: string): LandmarkSource => modelFolder(baseUrl);

/** The model starts to load this much farther away than the detailed buildings are shown, m, so that it is there when they appear. */
export const LANDMARK_AHEAD = 600;
/** It is let go this much farther away than it starts to load, m. */
const KEEP = 1500;
/** The list may be off by this much from the file, m. */
const LIST_OFF = 50;

/** A landmark whose model is there. */
export interface Landmark {
  id: string;
  root: Group;
  /** The plain buildings that it stands for, in the frame of the world. */
  replaces: readonly BuildingBox[];
}

interface Item extends LandmarkEntry {
  source: LandmarkSource;
  x: number;
  z: number;
  /** Undefined: far away. `failed` stays. */
  state?: 'failed' | AbortController | Landmark;
}

export interface LandmarkLayerOptions {
  sources: readonly LandmarkSource[];
  origin: { e0: number; n0: number };
  /** Gives the model the light, the snow and the haze of the buildings, once, and makes it ready to be drawn without a pause. */
  adopt(root: Group): Promise<void>;
  /** Forgets it and frees its geometries, materials and textures. */
  release(root: Group): void;
  log?(message: string): void;
}

export class LandmarkLayer {
  readonly root = new Group();
  /** The landmarks whose model is there. */
  ready: readonly Landmark[] = [];
  private items: Item[] = [];
  private readonly closed = new AbortController();
  private readonly o: LandmarkLayerOptions;

  constructor(o: LandmarkLayerOptions) {
    this.o = o;
    this.root.name = 'landmarks';
    void listModels(o.sources, entryOf, this.closed.signal, (m) => this.log(m)).then((list) => {
      this.items = list.map((e) => ({ ...e, x: e.at[0] - o.origin.e0, z: o.origin.n0 - e.at[1] }));
    });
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
    }
    // one after the other, the nearest first: each costs a part of a frame when it is read and when it is first drawn
    if (next && !this.items.some((i) => i.state instanceof AbortController)) this.load(next.item);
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
      if (object.id !== item.id || Math.hypot(place.at[0] - item.at[0], place.at[1] - item.at[1]) > LIST_OFF) {
        this.free(root);
        throw new Error('the list and the file do not agree');
      }
      const { e0, n0 } = this.o.origin;
      root.name = `landmark ${item.id}`;
      root.position.set(place.at[0] - e0, place.height, n0 - place.at[1]);
      // the front of a model looks to +z, which is south
      root.rotation.y = Math.PI - (place.heading * Math.PI) / 180;
      root.visible = false;
      root.updateMatrixWorld(true);
      await this.o.adopt(root);
      if (!current()) return this.free(root);
      this.root.add(root);
      const landmark: Landmark = { id: item.id, root, replaces: place.replaces.map((r) => inWorld(r, this.o.origin)) };
      item.state = landmark;
      this.ready = [...this.ready, landmark];
    })().catch((err: unknown) => {
      if (!current()) return;
      item.state = 'failed';
      this.log(`"${item.id}" is not shown, the plain buildings stay: ${messageOf(err)}`);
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
    this.items = [];
    this.root.removeFromParent();
  }
}

function entryOf(raw: unknown): LandmarkEntry | undefined {
  const { id, at } = (raw ?? {}) as Partial<Record<keyof LandmarkEntry, unknown>>;
  if (typeof id !== 'string' || !isSlug(id) || !Array.isArray(at) || at.length !== 2) return undefined;
  const [e, n] = at as unknown[];
  const within = (v: unknown, [min, max]: readonly [number, number]): v is number => typeof v === 'number' && v >= min && v <= max;
  return within(e, LV95.e) && within(n, LV95.n) ? { id, at: [e, n] } : undefined;
}
