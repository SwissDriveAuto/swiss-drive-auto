/**
 * The player's placed objects of a map while the game runs: read once from a store (`open`), changed at once and then
 * saved whole, with undo and redo for the visit. object-doc.ts has the format.
 */
import { mapDocId, Revisions } from './map-doc.ts';
import { asArea, asLine, asPlaced, checkObjects, OBJECTS_FORMAT, OBJECTS_VERSION, type ObjectItem, type ObjectsDoc, type PlacedArea, type PlacedLine, type PlacedObject } from './object-doc.ts';
import { getListed, type UserStore } from './user-store.ts';
import type { LocalFrame } from '../../tools/lib/tmerc.ts';

/** Where a host keeps the placed objects (`GameOptions.placedObjects`): a user store, or only its `get` to show them without editing. */
export interface PlacedObjectsStore {
  store: Pick<UserStore, 'get'> & Partial<Pick<UserStore, 'put' | 'list'>>;
}

/** `failed`: the last save did not work and is tried again (`retry`). `conflict`: another tab saved meanwhile. `unreadable`: nothing is shown or written. */
export type LayerState = 'ok' | 'failed' | 'conflict' | 'unreadable';

const UNDO_LIMIT = 50;
/** After a failed save the next tries come after these times, then each time after the last one, s. */
const RETRY = [5, 15, 60] as const;

export class ObjectLayer {
  private readonly store: PlacedObjectsStore['store'];
  private readonly id: string;
  /** The document as last read or saved (undefined: there is none yet). */
  private saved: ObjectsDoc | undefined;
  private list: readonly ObjectItem[] = [];
  private readonly undoList: (readonly ObjectItem[])[] = [];
  private readonly redoList: (readonly ObjectItem[])[] = [];
  private readonly saves: Revisions<ObjectsDoc>;
  private saving: Promise<void> | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** Saves that failed one after the other. */
  private failures = 0;
  private closed = false;
  state: LayerState = 'ok';
  /** Called when the objects or the state changed. */
  changed: () => void = () => {};

  private constructor(store: PlacedObjectsStore['store'], id: string) {
    this.store = store;
    this.id = id;
    this.saves = new Revisions({ read: () => this.read(), write: (doc) => store.put!('objects', id, doc) }, '[placed objects]');
  }

  /** Reads the objects of the map with this projection (none: LV95). Never rejects: a problem is in `state`. */
  static async open({ store }: PlacedObjectsStore, projection?: Pick<LocalFrame, 'lat0' | 'lon0'>): Promise<ObjectLayer> {
    const layer = new ObjectLayer(store, mapDocId(projection));
    try {
      layer.saved = await layer.saves.read();
      layer.list = layer.saved?.items ?? [];
    } catch (err) {
      console.warn('[placed objects] could not be read:', err);
      layer.state = 'unreadable';
    }
    return layer;
  }

  private async read(): Promise<ObjectsDoc | undefined> {
    const doc = await getListed(this.store, 'objects', this.id);
    if (doc === undefined) return undefined;
    const checked = checkObjects(doc);
    if (checked.id !== this.id) throw new Error(`the objects of ${checked.id}, not of ${this.id}`);
    return checked;
  }

  /** Everything in the document, also what this engine cannot draw. */
  get items(): readonly ObjectItem[] {
    return this.list;
  }
  /** The single objects, those of unknown types too. */
  get objects(): PlacedObject[] {
    return this.list.flatMap((i) => asPlaced(i) ?? []);
  }
  /** The lines, those of unknown types too. */
  get lines(): PlacedLine[] {
    return this.list.flatMap((i) => asLine(i) ?? []);
  }
  /** The filled areas, those of unknown types too. */
  get areas(): PlacedArea[] {
    return this.list.flatMap((i) => asArea(i) ?? []);
  }
  /** The host lets the player change them (the store may still be unreadable). */
  get editable(): boolean {
    return !!this.store.put;
  }
  get writable(): boolean {
    return this.editable && this.state !== 'unreadable' && this.state !== 'conflict';
  }
  get canUndo(): boolean {
    return this.writable && this.undoList.length > 0;
  }
  get canRedo(): boolean {
    return this.writable && this.redoList.length > 0;
  }

  add(item: PlacedObject | PlacedLine | PlacedArea): void {
    this.apply([...this.list, item]);
  }

  /** Changes an item; its other fields stay, also those this engine does not know. A field set to undefined is dropped. */
  update(id: string, change: Partial<PlacedObject> | Partial<PlacedLine> | Partial<PlacedArea>): void {
    this.apply(this.list.map((i) => (i.id === id ? (Object.fromEntries(Object.entries({ ...i, ...change }).filter(([, v]) => v !== undefined)) as unknown as ObjectItem) : i)));
  }

  remove(id: string): void {
    this.apply(this.list.filter((i) => i.id !== id));
  }

  private apply(next: readonly ObjectItem[]): void {
    if (!this.writable) return;
    this.undoList.push(this.list);
    if (this.undoList.length > UNDO_LIMIT) this.undoList.shift();
    this.redoList.length = 0;
    this.show(next);
  }

  undo(): void {
    this.step(this.undoList, this.redoList);
  }
  redo(): void {
    this.step(this.redoList, this.undoList);
  }
  private step(from: (readonly ObjectItem[])[], to: (readonly ObjectItem[])[]): void {
    const next = this.writable ? from.pop() : undefined;
    if (!next) return;
    to.push(this.list);
    this.show(next);
  }

  private show(next: readonly ObjectItem[]): void {
    this.list = next;
    this.changed();
    this.start();
  }

  private start(): void {
    clearTimeout(this.timer);
    this.saving ??= this.save().finally(() => {
      this.saving = undefined;
      this.failures = this.state === 'failed' ? this.failures + 1 : 0;
      if (this.failures && !this.closed) this.timer = setTimeout(() => this.retry(), RETRY[Math.min(this.failures, RETRY.length) - 1]! * 1000);
      this.changed();
    });
  }

  /** Saves again now what could not be saved: the network is back, the tool opens. */
  retry(): void {
    if (this.state === 'failed' && !this.closed) this.start();
  }

  /** No more tries. */
  close(): void {
    this.closed = true;
    clearTimeout(this.timer);
  }

  /** Resolves when no save is under way. */
  async settled(): Promise<void> {
    while (this.saving) await this.saving;
  }

  /** Writes the objects as they are now, again while they changed meanwhile. */
  private async save(): Promise<void> {
    let done: readonly ObjectItem[] | undefined;
    while (done !== this.list) {
      const items = this.list;
      this.state = await this.write(items);
      if (this.state !== 'ok') return;
      done = items;
    }
  }

  private async write(items: readonly ObjectItem[]): Promise<LayerState> {
    const doc = await this.saves.write({ ...(this.saved ?? { format: OBJECTS_FORMAT, version: OBJECTS_VERSION, id: this.id }), items: [...items] });
    if (typeof doc === 'string') return doc;
    this.saved = doc;
    return 'ok';
  }
}
