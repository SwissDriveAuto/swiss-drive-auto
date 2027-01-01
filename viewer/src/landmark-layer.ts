/**
 * The landmarks and the extra objects of a host (extra-objects.ts): models in the place of plain buildings of the map,
 * or on free ground. This part reads the list, loads the model of a landmark when the player comes near, and holds it.
 * When a model in the place of buildings is shown, and which buildings are not drawn then, is decided by the world,
 * which has the buildings (world-package.ts `showLandmarks`).
 *
 * A landmark that replaces nothing is solid from the moment that the list is there, by the shapes in the list
 * (landmark-solid.ts). Vehicles wait for the list (`known`). While its model is not there, the same shapes are drawn:
 * nothing solid is ever invisible.
 *
 * Extra objects can be many: their areas come and go with the players, and only the nearest to one of them are drawn, as many as
 * `BUDGET` allows. A preview is never solid, and `previews = false` hides all of them (races). The player's own objects
 * (`setOwn`, the plugin of try-object.ts) are previews too. One of these can stand for an extra object, which it names
 * (`insteadOf`) or which is a building mostly under it (`hidesBuildings`): while it is drawn, that one is neither drawn
 * nor solid (`covered`). This is asked each time, never kept, so it ends at once when a race begins, and it does not
 * matter which of the two comes first.
 *
 * A landmark never stops the game: one whose files are missing or not good is told on the console once and never asked
 * for again, and the plain buildings or the simple shapes stay.
 */
import { Box3, Group, Mesh, MeshLambertMaterial, Vector3 } from 'three';
import { isSlug } from '../../tools/lib/slug.ts';
import { HEIGHTS, isCollisionShape, KINDS, LV95, MAX_SHAPES, type ClearedPlace, type CollisionShape, type ModelKind, type ObjectFile, type ObjectPlace } from '../../tools/object/standard.ts';
import { garageKey } from '../../tools/object/garage-format.ts';
import type { SeenObject } from './arrive-beside.ts';
import { insideModel } from './building-plans.ts';
import { groundReach, mostlyUnder, type ObjectGround } from './buildings-under.ts';
import type { CollisionWorld } from './collider.ts';
import { LastEyes, nearestEye, type Eye } from './eyes.ts';
import { fetchExtraModel, ObjectAreas, type CheckedObject, type ExtraObject, type ExtraObjects, type PluginObject } from './extra-objects.ts';
import type { ObjectsGarage } from './garages.ts';
import { FOOT, LandmarkSolid, onShapes, shapesGeometry, turnOf } from './landmark-solid.ts';
import { inWorld, type BuildingBox } from './landmarks.ts';
import { garageOf } from './object-garage.ts';
import { fetchModel, listModels, messageOf, modelFolder, patiently, type ModelSource } from './model-folder.ts';
import { CompositeWorld, type WorldPart } from './world.ts';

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
/** The shapes of a large landmark are drawn as far as this many times its reach, m: where its model is not loaded, it stands for itself, as nothing of the map does. */
const SEEN = 40;
/** The simple shapes, until the model is there: a dull stone grey. */
const SHAPES_COLOUR = 0x9a968e;
/** An extra object lower than this is no building that one arrives above, m. */
const LOW = 3;
/** Those of extra objects are drawn up to this far away, m: there can be hundreds. */
const EXTRA_SHAPES = 400;

/** What a model costs to draw: `parts` are its draw calls, `pixels` those of its images. */
export interface ModelCost {
  objects: number;
  triangles: number;
  parts: number;
  pixels: number;
}
/** The most that all extra objects around the players cost together (measured values: tools/object/standard.ts). The nearest come first. */
export const BUDGET: Readonly<ModelCost> = { objects: 100, triangles: 600_000, parts: 300, pixels: 40 * 1024 * 1024 };
/** Extra objects that load at the same time; landmarks load one after the other. */
const EXTRA_LOADS = 3;
/** In the console. */
const EXTRA = 'extra objects';
/** The extra objects that are buildings: an own object that hides the buildings under it hides these too, and no bench, fountain or garden. */
const BUILDINGS: ReadonlySet<ModelKind> = new Set<ModelKind>(['landmark', 'structure']);
/** The area of the player's own objects (no area of a host has this name). */
const OWN = 'own';
/** The extra objects are chosen again when the player has moved this far, m. */
const CHOOSE = 20;
/** One that is drawn counts as this much nearer than it is, so that two do not take turns. */
const STAY = 0.8;
/** An own object that was moved holds the place of the extra object that it stands for this long while its ground is read, ms: without a connection that has no end. */
const HOLD_MS = 3000;

/** A landmark whose model is there. */
export interface Landmark {
  id: string;
  root: Group;
  /** The plain buildings that it stands for, in the frame of the world; none: it stands on free ground. */
  replaces: readonly BuildingBox[];
  /** When two want the same building, the lower one has it: an object of the player's own (-1), a preview (0), a landmark, an extra object, and one that is made up or gone. */
  rank: number;
  /** It is not shown, as the height of the ground under it is not known: `waits` for it, or `lost`: it cannot be read. */
  ground?: 'waits' | 'lost';
  /** It was drawn when it was moved to where it `waits`: until then (`performance.now()`) the extra object that it stands for does not come back. */
  holds?: number;
}

/** The ground at a point: its height, if any of it could be read; `again`: when finer ground, refused by the server now, is worth another try (`performance.now()`). */
export interface FoundGround {
  height: number | undefined;
  again: number | undefined;
}

interface Item extends LandmarkEntry {
  x: number;
  z: number;
  /** How far what is solid of it goes from its origin, m. */
  reach: number;
  /** Loads its model and where it stands. */
  read(signal: AbortSignal): Promise<{ place: ObjectPlace; root: Group; cost?: ModelCost }>;
  /** An extra object: its entry, its area, the most it can cost, and what it costs (once it was read). */
  extra?: { entry: PluginObject; area: string; most: ModelCost; cost?: ModelCost; /** The plain buildings that it stands for. */ replaces: readonly BuildingBox[]; /** The place that it covers: another one after each move. */ ground: ObjectGround; /** Where it was given, before the player moves it. */ given?: ExtraObject['place'] };
  /** Undefined: far away. `failed` stays. */
  state?: 'failed' | AbortController | Landmark;
  /** It replaces nothing: the height 0 of its model in the world; undefined: there is no ground yet. */
  base(): number | undefined;
  /** It replaces buildings and has no height of its own: it stands on the finest ground at its middle. Of a landmark this is known once its file was read. */
  loose?: boolean;
  /** The height of that ground, taken once for each place. */
  foot?: number;
  /** While that ground is read: ends it. */
  asks?: AbortController;
  /** The server refused it, or a finer one than that of `foot`: when it is asked for again. */
  again?: number | undefined;
  /** Its shapes, for as long as it is near. */
  shapes?: Group;
}

export interface LandmarkLayerOptions {
  sources: readonly LandmarkSource[];
  /** The extra objects of the host. */
  extras?: ExtraObjects;
  origin: { e0: number; n0: number };
  /** Where the solid shapes go. */
  world: CompositeWorld;
  /** The height of the ground, when it is there. */
  ground(x: number, z: number): number | undefined;
  /** Whether the map has ground there, loaded or not. A map that grows can have it later. */
  hasGround(x: number, z: number): boolean;
  /** The finest ground that the map has there and that can be read, at once when it is known. */
  finestGround(x: number, z: number, signal: AbortSignal): FoundGround | Promise<FoundGround>;
  /** Gives the model the light, the snow and the haze of the buildings, once, and makes it ready to be drawn without a pause. */
  adopt(root: Group): Promise<void>;
  /** Forgets it and frees its geometries, materials and textures. */
  release(root: Group): void;
  /** What is solid here stops nobody who is in a garage below it. */
  above?(world: CollisionWorld): CollisionWorld;
  /** Extra objects with a garage came or went (`garages`). */
  onGarages?(): void;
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
  /** Whether previews are shown. */
  previews = true;
  /** The garages that the host allows to open, by id or key (garages.ts `allow`). */
  garagesAllowed: 'all' | readonly string[] = 'all';
  /** The buildings of the map that are gone, whether the model is there or not. */
  cleared: readonly BuildingBox[] = [];
  private pitches: readonly BuildingBox[] = [];
  private items: Item[] = [];
  private readonly areas: ObjectAreas | undefined;
  /** The player's own objects that `setOwn` gave, until they are taken over. */
  private nextOwn: readonly PluginObject[] | undefined;
  /** Those of the player's own objects that can stand for an extra object: they name one, or are `hiders`. */
  private standIns: readonly Item[] = [];
  /** Those of the player's own objects that hide the buildings that they stand on. */
  private hiders: ReadonlySet<Item> = new Set();
  /** Whether an extra object is mostly under a hider, by the places of the two: measured once for each pair. */
  private readonly under = new WeakMap<ObjectGround, WeakMap<ObjectGround, boolean>>();
  /** The extra objects whose model could not be shown: not asked for again. */
  private readonly failed = new Set<string>();
  /** Those whose ground could not be read, now or there: told once. */
  private readonly noGround = new Set<string>();
  /** Ids that came twice: told once. */
  private readonly twice = new Set<string>();
  /** The extra objects within the budget, and for which distance and which places of the eyes they were chosen. */
  private chosen: { items: ReadonlySet<Item>; near: number } | undefined;
  private readonly chosenFor = new LastEyes();
  /** The extra objects that have a garage, and these garages, by entry. */
  private withGarage: readonly Item[] = [];
  private readonly made = new WeakMap<PluginObject, ObjectsGarage>();
  private readonly closed = new AbortController();
  private readonly o: LandmarkLayerOptions;

  constructor(o: LandmarkLayerOptions) {
    this.o = o;
    this.root.name = 'landmarks';
    this.areas = o.extras && new ObjectAreas({ objects: o.extras, origin: o.origin, add: (area, objects) => this.addExtras(area, objects), remove: (area) => this.removeExtras(area), log: (m) => this.log(m, EXTRA) });
    void listModels(o.sources.map(patient), entryOf, this.closed.signal, (m) => this.log(m)).then((list) => {
      if (this.closed.signal.aborted) return;
      this.items = list.map(({ source, ...e }) => ({ ...e, ...this.standing(e), read: (signal) => this.readLandmark(e, source, signal) }));
      for (const item of this.items) {
        const part = this.solidPart(item);
        if (part) o.world.add(part);
      }
      const gone = (which: 'buildings' | 'pitches'): BuildingBox[] => list.flatMap((e) => (e.clears?.[which] ?? []).map((r) => inWorld(r, o.origin)));
      this.cleared = gone('buildings');
      this.pitches = gone('pitches');
      this.known = true;
      o.onList?.();
    });
  }

  /** Whether the pitch of the map with its middle at (x, z) is gone. */
  clearsPitch(x: number, z: number): boolean {
    return this.pitches.some((p) => inBox(p, x, z));
  }

  private standing({ at, height, collision }: Pick<LandmarkEntry, 'at' | 'height' | 'collision'>): Pick<Item, 'x' | 'z' | 'reach' | 'base'> {
    const x = at[0] - this.o.origin.e0;
    const z = this.o.origin.n0 - at[1];
    return { x, z, reach: Math.max(0, ...(collision ?? []).map(reach)), base: () => height ?? this.o.ground(x, z) };
  }

  /** What is solid of a landmark, for the collision world. */
  private solidPart(item: Item): WorldPart | undefined {
    const { collision, reach: r, x, z } = item;
    if (!collision) return undefined;
    // (its height is that of the ground, which comes later)
    return { name: partOf(item.id), box: { min: { x: x - r, y: -1e9, z: z - r }, max: { x: x + r, y: 1e9, z: z + r } }, make: () => {
      const solid = new LandmarkSolid(shapesGeometry(collision, x, z, item.heading!), () => (this.covered(item) ? undefined : item.base()));
      return this.o.above?.(solid) ?? solid;
    } };
  }

  private addExtras(area: string, objects: readonly CheckedObject[]): void {
    const taken = new Set(this.items.map((i) => i.id));
    const items: Item[] = [];
    for (const { entry, solid } of objects) {
      const { id, place } = entry;
      if (taken.has(id)) {
        if (!this.twice.has(id)) this.log(`"${id}" is there twice; the first one is used`, EXTRA);
        this.twice.add(id);
        continue;
      }
      taken.add(id);
      const { triangles, materials, images, imageSide } = KINDS[entry.kind];
      const listed: LandmarkEntry = { id, at: place.at, heading: place.heading, ...(place.height === undefined ? {} : { height: place.height }), ...(solid ? { collision: solid } : {}) };
      items.push({
        ...listed, ...this.standing(listed),
        read: (signal) => readExtra(entry, signal),
        extra: { entry, area, most: { objects: 1, triangles, parts: materials, pixels: images * imageSide ** 2 }, replaces: (place.replaces ?? []).map((r) => inWorld(r, this.o.origin)), ground: this.groundOf(entry), given: place },
        loose: !!place.replaces && place.height === undefined,
        ...(this.failed.has(id) ? { state: 'failed' } : {}),
      });
    }
    this.items = [...this.items, ...items];
    this.chosen = undefined;
    this.findGarages();
    // one part for the whole area: who is far away asks only once
    const parts = items.flatMap((i) => this.solidPart(i) ?? []);
    if (!parts.length) return;
    const side = (pick: (...v: number[]) => number, end: 'min' | 'max', axis: 'x' | 'z'): number => parts.reduce((v, p) => pick(v, p.box[end][axis]), parts[0]!.box[end][axis]);
    this.o.world.add({
      name: partOf(areaPart(area)),
      box: { min: { x: side(Math.min, 'min', 'x'), y: -1e9, z: side(Math.min, 'min', 'z') }, max: { x: side(Math.max, 'max', 'x'), y: 1e9, z: side(Math.max, 'max', 'z') } },
      make: () => new CompositeWorld(parts),
    });
  }

  /**
   * The objects of the player's own, all as previews, in place of those given before. One whose model is the same stays
   * loaded, also when it stands somewhere else now.
   */
  setOwn(objects: readonly PluginObject[]): void {
    this.nextOwn = objects;
  }

  /** (once the list is there: a landmark wins over an own object with its id) */
  private takeOwn(): void {
    const next = new Map((this.nextOwn ?? []).map((entry) => [entry.id, { ...entry, state: 'preview' as const }]));
    this.nextOwn = undefined;
    this.items = this.items.filter((item) => {
      if (item.extra?.area !== OWN) return true;
      const entry = next.get(item.id);
      if (entry && entry.sha256 === item.extra.entry.sha256) {
        next.delete(item.id);
        this.renewReplaces(item, entry);
        this.putOwn(item, entry);
        item.extra.given = entry.place;
        return true;
      }
      this.forget(item);
      return false;
    });
    this.addExtras(OWN, [...next.values()].map((entry) => ({ entry })));
    this.hiders = new Set(this.items.filter((i) => i.extra?.area === OWN && i.extra.entry.hidesBuildings && !i.extra.replaces.length));
    this.standIns = this.items.filter((i) => i.extra?.area === OWN && (i.extra.entry.insteadOf !== undefined || this.hiders.has(i)));
  }

  private findGarages(): void {
    const had = this.withGarage.length;
    this.withGarage = this.items.filter((i) => i.extra?.entry.garage);
    if (had || this.withGarage.length) this.o.onGarages?.();
  }

  /**
   * The garages that are there now: of the extra objects of the host from the moment that they are in the list, as what is
   * solid of them, and of the player's own ones while they are drawn. One that is being moved has none. That of an extra
   * object under a hider goes only when the one of the hider can open in its place.
   */
  garages(): readonly ObjectsGarage[] {
    return this.withGarage.length ? this.withGarage.flatMap((item) => (this.hidden(item, true) || (item.extra!.area === OWN && !isDrawn(item)) ? [] : (this.garageAt(item) ?? []))) : NONE;
  }

  /** The garage of an object where it stands; undefined: it has none, or none now, because it is being moved. */
  private garageAt({ id, extra }: Item): ObjectsGarage | undefined {
    const { entry, area, given } = extra!;
    if (!entry.garage || entry.place.height === undefined || (area === OWN && given && !samePlace(given, entry.place))) return undefined;
    let made = this.made.get(entry);
    if (!made) this.made.set(entry, (made = { id, key: garageKey(entry)!, garage: garageOf(id, entry.garage, entry.place) }));
    return made;
  }

  /** Whether the garage of this object can be open now: also the host allows it. */
  private opensGarage(item: Item): boolean {
    const garage = this.garageAt(item);
    return !!garage && (this.garagesAllowed === 'all' || this.garagesAllowed.includes(garage.id) || this.garagesAllowed.includes(garage.key));
  }

  /** Whether this own object takes the place of an extra object while it is drawn; `garage`: also of its garage. */
  private standsFor(own: Item, { id, extra }: Item, garage: boolean): boolean {
    const { entry, ground } = own.extra!;
    if (entry.insteadOf === id) return true;
    const there = extra!.ground;
    if (!BUILDINGS.has(extra!.entry.kind) || !this.hiders.has(own) || Math.hypot(there.x - ground.x, there.z - ground.z) >= groundReach(there) + groundReach(ground)) return false;
    let known = this.under.get(ground);
    if (!known) this.under.set(ground, (known = new WeakMap()));
    let under = known.get(there);
    if (under === undefined) known.set(there, (under = mostlyUnder(there, ground)));
    return under && (!garage || this.opensGarage(own));
  }

  /** Whether an object of the player's own is drawn in the place of this extra object, or is about to be again: then it is neither drawn nor solid. `garage`: whether its garage is gone too. */
  private covered(item: Item, garage = false, among = this.standIns): boolean {
    return this.previews && !!item.extra && item.extra.area !== OWN && among.some((s) => holdsPlace(s) && this.standsFor(s, item, garage));
  }

  /**
   * Hides the extra objects that another one stands for now, for the world, which has decided which models in the place
   * of buildings are drawn. Returns the plain buildings of each: they stay out of the picture, as with its own model.
   */
  hideCovered(): (readonly BuildingBox[])[] {
    const active = this.standIns.filter(holdsPlace);
    if (!active.length) return [];
    const covered = this.items.filter((i) => this.covered(i, false, active));
    for (const { state, shapes } of covered) {
      if (isModel(state)) state.root.visible = false;
      if (shapes) shapes.visible = false;
    }
    return covered.flatMap((i) => (i.extra!.replaces.length ? [i.extra!.replaces] : []));
  }

  /** Whether this model is that of an extra object that another one stands for now. */
  isCovered(landmark: Landmark): boolean {
    return this.standIns.length > 0 && this.items.some((i) => i.state === landmark && this.covered(i));
  }

  /** The places where the plain buildings are not drawn now, because an own object that hides them is. */
  hidingGrounds(): readonly ObjectGround[] {
    return [...this.hiders].filter(isDrawn).map((i) => i.extra!.ground);
  }

  /** The place that an own object covers; undefined: it is not drawn now. */
  ownGround(id: string): ObjectGround | undefined {
    // (a race that has just begun: the picture follows with the next frame)
    if (!this.previews) return undefined;
    const item = this.items.find((i) => i.id === id && i.extra?.area === OWN);
    return item && isModel(item.state) && item.state.root.visible ? item.extra!.ground : undefined;
  }

  private groundOf({ place, size }: PluginObject): ObjectGround {
    return { x: place.at[0] - this.o.origin.e0, z: this.o.origin.n0 - place.at[1], width: size.width, length: size.length, heading: place.heading };
  }

  /** Puts an own object somewhere else, at once; false: there is none with this id. */
  moveOwn(id: string, place: ExtraObject['place']): boolean {
    const item = this.items.find((i) => i.id === id && i.extra?.area === OWN);
    if (!item) return false;
    const { entry, replaces, given } = item.extra!;
    // (one in the place of buildings keeps its height, one on free ground takes that of the ground; where it was given, it is as it was)
    const back = given && samePlace(given, place) ? given.height : replaces.length ? entry.place.height : undefined;
    this.putOwn(item, { ...entry, place: { ...(back === undefined ? {} : { height: back }), ...place } });
    return true;
  }

  /** The model of an own object, once it is drawn. */
  ownRoot(id: string): Group | undefined {
    const item = this.items.find((i) => i.id === id && i.extra?.area === OWN);
    return item && isModel(item.state) ? item.state.root : undefined;
  }

  /** An own object whose model stays, but that names other plain buildings than before, or none any more. */
  private renewReplaces({ extra, state }: Item, { place }: PluginObject): void {
    const replaces = (place.replaces ?? []).map((r) => inWorld(r, this.o.origin));
    // (the same list stays the same array: what was found for it is kept by it)
    if (JSON.stringify(replaces) === JSON.stringify(extra!.replaces)) return;
    extra!.replaces = replaces;
    if (isModel(state)) state.replaces = replaces;
  }

  private putOwn(item: Item, entry: PluginObject): void {
    const { at, heading, height } = entry.place;
    item.extra!.entry = entry;
    item.extra!.ground = this.groundOf(entry);
    if (at[0] !== item.at[0] || at[1] !== item.at[1]) {
      delete item.foot;
      delete item.again;
    }
    item.loose = item.extra!.replaces.length > 0 && height === undefined;
    Object.assign(item, { at, heading, height }, this.standing({ at, ...(height === undefined ? {} : { height }) }));
    this.chosen = undefined;
    if (!isModel(item.state)) return;
    this.turnTo(item.state.root, entry.place);
    // (on free ground the height comes in `stand`)
    this.settle(item, item.state);
  }

  /** Puts the root of a model over its place; its height comes in `stand`. */
  private turnTo(root: Group, place: ExtraObject['place']): void {
    const { e0, n0 } = this.o.origin;
    root.position.x = place.at[0] - e0;
    root.position.z = n0 - place.at[1];
    root.rotation.y = turnOf(place.heading);
    root.updateMatrixWorld(true);
  }

  private removeExtras(area: string): void {
    for (const item of this.items) if (item.extra?.area === area) this.forget(item);
    this.items = this.items.filter((i) => i.extra?.area !== area);
    this.chosen = undefined;
    this.findGarages();
    this.o.world.remove(partOf(areaPart(area)));
  }

  /** Where the landmark or the extra object of the host with this id stands; undefined: it is not in a list. */
  placeOf(id: string): { x: number; z: number } | undefined {
    const item = this.items.find((i) => i.id === id && i.extra?.area !== OWN);
    return item && { x: item.x, z: item.z };
  }

  /** The size of an extra object of the host, to arrive beside it; undefined: no such object, or a landmark. */
  seenObject(id: string): SeenObject | undefined {
    const item = this.items.find((i) => i.id === id && i.extra && i.extra.area !== OWN);
    const entry = item?.extra?.entry;
    return entry && { ...entry.size, heading: entry.place.heading, ...(entry.place.height === undefined ? {} : { foot: entry.place.height }) };
  }

  /** Whether everything that can be solid at (x, z) is known, or will not come. */
  knownAt(x: number, z: number): boolean {
    return this.known && (this.areas?.knownAt(x, z) ?? true);
  }

  /**
   * The highest point of the whole object that stands at (x, z), over all of its shapes, or of its model and of all plain
   * buildings that it stands for (`plainTop`); undefined: none, or there is no ground yet. Its origin counts too, which can
   * lie in a yard. Low extra objects (a bench) do not count.
   */
  topAt(x: number, z: number, plainTop: (x: number, z: number) => number | undefined): number | undefined {
    const tops: number[] = [];
    const originOf = (id: string): boolean => this.items.some((i) => i.id === id && Math.hypot(i.x - x, i.z - z) < 0.5);
    for (const item of this.items) {
      const { collision, reach, heading, base, extra, x: ix, z: iz } = item;
      const off = Math.hypot(ix - x, iz - z);
      if (!collision || this.covered(item) || off > reach || !(off < 0.5 || onShapes(collision, x - ix, z - iz, heading!))) continue;
      const [y, height] = [base(), Math.max(...collision.map((s) => s.height))];
      if (y !== undefined && !(extra && height < LOW)) tops.push(y + height);
    }
    for (const l of this.ready) {
      const { id, root, replaces, ground } = l;
      // (of one that another one stands for now only the plain buildings count: they stay solid)
      if (replaces.length && !ground && (replaces.some((b) => inBox(b, x, z)) || originOf(id))) tops.push(...(this.isCovered(l) ? [] : [new Box3().setFromObject(root).max.y]), ...replaces.flatMap((b) => plainTop(b.x, b.z) ?? []));
    }
    return tops.length ? Math.max(...tops) : undefined;
  }

  /**
   * Whether a point is in an object here: in one of its shapes, without low extra objects and ramps, or in the drawn model
   * of one that stands for plain buildings (it has no shapes).
   */
  solidAt(x: number, y: number, z: number): boolean {
    const p = new Vector3(x, y, z);
    if (this.ready.some(({ root, replaces }) => replaces.length && root.visible && new Box3().setFromObject(root).containsPoint(p) && insideModel(p, root))) return true;
    return this.items.some((item) => {
      const { collision, reach, heading, extra, x: ix, z: iz } = item;
      if (!collision || this.covered(item) || Math.hypot(ix - x, iz - z) > reach) return false;
      const base = item.base();
      const over = collision.filter((s) => s.shape !== 'ramp' && base !== undefined && y >= base - FOOT && y < base + s.height && !(extra && s.height < LOW));
      return onShapes(over, x - ix, z - iz, heading!);
    });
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

  private log(message: string, about = 'landmarks'): void {
    (this.o.log ?? ((m: string) => console.warn(m)))(`${about}: ${message}`);
  }

  /** Loads what is near one of the eyes and lets go what is far from all; `radius`: how far the detailed buildings are shown, m. */
  update(eyes: readonly Eye[], radius: number): void {
    const near = radius + LANDMARK_AHEAD;
    // (after the list: a landmark wins over an extra object with its id)
    if (this.known) this.areas?.update(eyes, near);
    if (this.known && this.nextOwn) this.takeOwn();
    const chosen = this.choose(eyes, near);
    const now = performance.now();
    let next: { item: Item; d: number } | undefined;
    for (const item of this.items) {
      if (item.loose && isModel(item.state) && !item.asks && (waitsForGround(item) || (item.again ?? Infinity) <= now) && !this.groundless(item)) this.askGround(item, item.state);
      const d = nearestEye(eyes, item.x, item.z);
      if (item.extra) {
        if (!chosen.has(item)) this.letGo(item);
        this.stand(item, d <= Math.min(near, EXTRA_SHAPES));
        continue;
      }
      if (!item.state && !this.groundless(item) && d <= near && d < (next?.d ?? Infinity)) next = { item, d };
      else if (d > near + KEEP) this.letGo(item);
      this.stand(item, d <= Math.max(near, SEEN * item.reach));
    }
    for (const item of chosen) {
      if (item.state || this.groundless(item)) continue;
      if (this.loading(true) >= EXTRA_LOADS) break;
      this.load(item);
    }
    // one after the other, the nearest first: each costs a part of a frame when it is read and when it is first drawn
    if (next && !this.loading(false)) this.load(next.item);
  }

  /** Asks at once for all ground that could not be read (a player's "Retry"). */
  retryGround(): void {
    for (const item of this.items) if (item.loose && isModel(item.state) && (item.asks || item.again !== undefined || item.state.ground === 'lost')) this.askGround(item, item.state);
  }

  /** It stands on the ground, and the map has none there (it ends beside it, or that part is not there yet): what the map has stays, and nothing waits for it. */
  private groundless({ loose, x, z }: Item): boolean {
    return !!loose && !this.o.hasGround(x, z);
  }

  /** A model whose place reaches within `within` m of (x, z) is on its way, or waits for its turn or its ground. */
  comingNear(x: number, z: number, within: number): boolean {
    return this.items.some((i) => (i.state instanceof AbortController || (((!i.state && !i.extra) || waitsForGround(i)) && !this.groundless(i))) && Math.hypot(i.x - x, i.z - z) - i.reach <= within);
  }

  private loading(extra: boolean): number {
    return this.items.filter((i) => i.state instanceof AbortController && !!i.extra === extra).length;
  }

  /**
   * The extra objects that are drawn or may load now, the nearest first: together they stay within the budget.
   * What one costs is known once it was read; until then it only loads when there is room for the most that its kind allows.
   */
  private choose(eyes: readonly Eye[], near: number): ReadonlySet<Item> {
    const c = this.chosen;
    if (c && c.near === near && !this.chosenFor.moved(eyes, CHOOSE)) return c.items;
    const items = new Set<Item>();
    const sum = { objects: 0, triangles: 0, parts: 0, pixels: 0 };
    const keys = Object.keys(sum) as (keyof ModelCost)[];
    const byDistance = this.items
      .filter((i) => i.extra && i.state !== 'failed')
      .map((item) => ({ item, d: nearestEye(eyes, item.x, item.z) * (item.state ? STAY : 1) }))
      .filter(({ d }) => d <= near)
      .sort((a, b) => a.d - b.d || rankOf(a.item) - rankOf(b.item));
    for (const { item } of byDistance) {
      const { cost, most } = item.extra!;
      if (keys.some((k) => sum[k] + (cost ?? most)[k] > BUDGET[k])) continue;
      items.add(item);
      // (one without ground is not drawn, perhaps for long; one that waits for it keeps its room)
      if (cost && !(isModel(item.state) && item.state.ground === 'lost')) for (const k of keys) sum[k] += cost[k];
      // (one that loads counts as one object at least)
      else sum.objects++;
    }
    this.chosen = { items, near };
    this.chosenFor.take(eyes);
    return items;
  }

  /** The model goes; its shapes, and that it failed, stay. */
  private letGo(item: Item): void {
    if (!item.state || item.state === 'failed') return;
    item.asks?.abort();
    delete item.asks;
    if (item.state instanceof AbortController) item.state.abort();
    else this.drop(item.state);
    item.state = undefined;
  }

  private forget(item: Item): void {
    this.letGo(item);
    this.dropShapes(item);
  }

  private hidden(item: Item, garage = false): boolean {
    return (!this.previews && item.extra?.entry.state === 'preview') || this.covered(item, garage);
  }

  /** A landmark that replaces nothing: puts it on the ground, and draws its shapes while its model is not there. */
  private stand(item: Item, near: boolean): void {
    const model = isModel(item.state) && !item.state.replaces.length ? item.state.root : undefined;
    if (!model && !item.shapes && !(near && item.collision)) return;
    const y = this.hidden(item) ? undefined : item.base();
    if (model) this.place(model, y);
    if (model || !near) this.dropShapes(item);
    else {
      item.shapes ??= this.drawShapes(item);
      this.place(item.shapes, y);
    }
  }

  /**
   * The height of a model in the place of buildings. One that has none of its own stands on the finest ground at its middle.
   * That is read once for each place, and apart from the ground that is drawn and driven on: that one gets coarser with the
   * distance, and the plain buildings beside the model do not move with it. The foot of the buildings that it stands for says
   * less: walls go into the ground, as deep as each map has them. Until it is known, the model is not shown.
   */
  private settle(item: Item, state: Landmark): void {
    const holds = state.root.visible ? performance.now() + HOLD_MS : state.holds;
    item.asks?.abort();
    delete item.asks;
    delete state.ground;
    delete state.holds;
    const y = item.loose ? item.foot : item.height;
    if (y !== undefined) return this.lift(state.root, y);
    if (!item.loose) return;
    state.ground = 'waits';
    if (holds !== undefined) state.holds = holds;
    // (the map can get ground there: `update` asks again)
    if (!this.groundless(item)) this.askGround(item, state);
  }

  /** Reads the ground under it, also once more when the server refused it: until that is there, all stays as it is. */
  private askGround(item: Item, state: Landmark): void {
    item.asks?.abort();
    // (`again` stays until there is an answer: who is let go meanwhile asks when it comes back)
    const asks = (item.asks = new AbortController());
    const take = ({ height, again }: FoundGround): void => {
      // (moved meanwhile, or let go)
      if (asks.signal.aborted) return;
      delete item.asks;
      item.again = again;
      if (height === undefined) return item.foot === undefined ? this.lostGround(item, state) : undefined;
      item.foot = height;
      if (state.ground === 'lost') this.chosen = undefined;
      delete state.ground;
      delete state.holds;
      this.lift(state.root, height);
    };
    const found = this.o.finestGround(item.x, item.z, AbortSignal.any([asks.signal, this.closed.signal]));
    if (found instanceof Promise) void found.then(take, () => take({ height: undefined, again: undefined }));
    else take(found);
  }

  /** The ground under it cannot be read. It stays loaded when that can change: the server may give it later, and an own object can be moved. */
  private lostGround(item: Item, state: Landmark): void {
    const err = new Error('the ground under it cannot be read');
    if (item.again === undefined && item.extra?.area !== OWN) {
      this.letGo(item);
      return this.fail(item, err);
    }
    state.ground = 'lost';
    delete state.holds;
    this.chosen = undefined;
    if (!this.noGround.has(item.id)) this.tellMissing(item, err);
    this.noGround.add(item.id);
  }

  private lift(root: Group, y: number): void {
    if (root.position.y === y) return;
    root.position.y = y;
    root.updateMatrixWorld(true);
  }

  private place(root: Group, y: number | undefined): void {
    root.visible = y !== undefined;
    if (y !== undefined) this.lift(root, y);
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
      const signal = AbortSignal.any([abort.signal, this.closed.signal]);
      const { place, root, cost } = await item.read(signal);
      if (!current()) return this.free(root);
      if (!item.extra && place.replaces && place.height === undefined) {
        item.loose = true;
        // (the list says only about where it stands)
        Object.assign(item, { x: place.at[0] - this.o.origin.e0, z: this.o.origin.n0 - place.at[1] });
      }
      if (cost) item.extra!.cost = cost;
      this.chosen = undefined;
      root.name = `landmark ${item.id}`;
      root.visible = false;
      this.turnTo(root, place);
      await this.o.adopt(root);
      if (!current()) return this.free(root);
      // (an own object can stand somewhere else since it was first given, also higher)
      const last = item.extra?.entry.place ?? place;
      root.position.y = last.height ?? 0;
      this.turnTo(root, last);
      this.root.add(root);
      const landmark: Landmark = { id: item.id, root, rank: rankOf(item), replaces: item.extra?.replaces ?? (place.replaces ?? []).map((r) => inWorld(r, this.o.origin)) };
      item.state = landmark;
      this.ready = [...this.ready, landmark].sort((a, b) => a.rank - b.rank || (a.id < b.id ? -1 : 1));
      // (the ground is read only now: who waits for it holds back no other model)
      if (item.loose) this.settle(item, landmark);
    })().catch((err: unknown) => {
      if (current()) this.fail(item, err);
    });
  }

  private fail(item: Item, err: unknown): void {
    item.state = 'failed';
    if (item.extra) this.failed.add(item.id);
    this.chosen = undefined;
    this.tellMissing(item, err);
  }

  private tellMissing(item: Item, err: unknown): void {
    this.log(`"${item.id}" is not shown, ${item.collision ? 'its simple shapes are' : 'what the map has there is'}: ${messageOf(err)}`, item.extra && EXTRA);
  }

  private async readLandmark(entry: LandmarkEntry, source: LandmarkSource, signal: AbortSignal): Promise<{ place: ObjectPlace; root: Group }> {
    const [json, glb] = await fetchModel(source, entry.id, KINDS.landmark.bytes, signal);
    // only now: who never comes near a landmark never loads the check
    const { readLandmark } = await import('./landmark-file.ts');
    signal.throwIfAborted();
    const { object, place, root } = await readLandmark(json, glb);
    if (object.id === entry.id && agrees(entry, object)) return { place, root };
    this.free(root);
    throw new Error('the list and the file do not agree');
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

  /** The extra objects drawn now, the nearest to (x, z) first; `own`: with the player's own ones. */
  extrasShown(x: number, z: number, own = false): ExtraObject[] {
    const far = (i: Item): number => Math.hypot(i.x - x, i.z - z);
    return this.items.filter((i) => i.extra && (own || i.extra.area !== OWN) && isModel(i.state) && i.state.root.visible).sort((a, b) => far(a) - far(b)).map((i) => i.extra!.entry);
  }

  dispose(): void {
    this.closed.abort();
    this.areas?.dispose();
    for (const item of this.items) {
      this.forget(item);
      this.o.world.remove(partOf(item.extra ? areaPart(item.extra.area) : item.id));
    }
    this.items = [];
    this.standIns = [];
    this.hiders = new Set();
    this.root.removeFromParent();
  }
}

const NONE: readonly ObjectsGarage[] = [];
/** The same place, as near as the tool that moves an object keeps it. */
const samePlace = (a: ExtraObject['place'], b: ExtraObject['place']): boolean => Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]) < 0.005 && Math.abs(((a.heading - b.heading + 540) % 360) - 180) < 0.02;

/** See `Landmark.rank`. */
function rankOf({ extra }: Item): number {
  if (!extra) return 1;
  if (extra.area === OWN) return -1;
  if (extra.entry.state === 'preview') return 0;
  return (extra.entry.reality?.outside ?? 'real') === 'real' ? 2 : 3;
}
const isModel = (state: Item['state']): state is Landmark => !!state && state !== 'failed' && !(state instanceof AbortController);
const isDrawn = ({ state }: Item): boolean => isModel(state) && state.root.visible;
/** An own object is drawn, or it was moved and is about to be again. */
const holdsPlace = (i: Item): boolean => isDrawn(i) || (isModel(i.state) && !!i.asks && (i.state.holds ?? 0) > performance.now());
const waitsForGround = ({ state }: Item): boolean => isModel(state) && state.ground === 'waits';

async function readExtra(entry: ExtraObject, signal: AbortSignal): Promise<{ place: ObjectPlace; root: Group; cost: ModelCost }> {
  const glb = await fetchExtraModel(entry, signal);
  const { readExtraModel } = await import('./extra-object-file.ts');
  signal.throwIfAborted();
  return { place: entry.place, ...(await readExtraModel(entry, glb)) };
}

/** The name of its part of the collision world: as solid as a building, for whoever asks for the buildings. */
const inBox = (b: BuildingBox, x: number, z: number): boolean => Math.abs(x - b.x) <= b.w / 2 && Math.abs(z - b.z) <= b.d / 2;
const partOf = (id: string): string => `buildings/landmark/${id}`;
/** In its place for the extra objects of an area (no id has a slash). */
const areaPart = (area: string): string => `area/${area}`;

/** How far a shape goes from the origin of the model at most, m. */
const reach = (s: CollisionShape): number => Math.hypot(...s.at) + (s.shape === 'cylinder' ? s.radius : Math.hypot(s.width, s.length) / 2);

/** The same source, but a list that does not come is asked for again a few times. */
const patient = (source: LandmarkSource): LandmarkSource => ({
  fetch: (id, file, signal) => source.fetch(id, file, signal),
  list: (signal) => patiently((s) => source.list(s), signal),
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
