/**
 * The player's placed objects of a map while the game runs: read once from a store (`open`), changed at once and then
 * saved whole, with undo and redo for the visit. object-doc.ts has the format.
 */
import { asPlaced, checkObjects, newObjectId, objectsId, OBJECTS_FORMAT, OBJECTS_VERSION, type ObjectItem, type ObjectsDoc, type PlacedObject } from './object-doc.ts';
import type { UserStore } from './user-store.ts';
import type { LocalFrame } from '../../tools/lib/tmerc.ts';

/** Where a host keeps the placed objects (`GameOptions.placedObjects`): a user store, or only its `get` to show them without editing. */
export interface PlacedObjectsStore {
  store: Pick<UserStore, 'get'> & Partial<Pick<UserStore, 'put'>>;
}

/** `failed`: the last save did not work, the next change tries again. `conflict`: another tab saved meanwhile. `unreadable`: nothing is shown or written. */
export type LayerState = 'ok' | 'failed' | 'conflict' | 'unreadable';

const UNDO_LIMIT = 50;

export class ObjectLayer {
  private readonly store: PlacedObjectsStore['store'];
  private readonly id: string;
  /** The document as last read or saved (undefined: there is none yet). */
  private saved: ObjectsDoc | undefined;
  private list: readonly ObjectItem[] = [];
  private readonly undoList: (readonly ObjectItem[])[] = [];
  private readonly redoList: (readonly ObjectItem[])[] = [];
  private saving: Promise<void> | undefined;
  state: LayerState = 'ok';
  /** Called when the objects or the state changed. */
  changed: () => void = () => {};

  private constructor(store: PlacedObjectsStore['store'], id: string) {
    this.store = store;
    this.id = id;
  }

  /** Reads the objects of the map with this projection (none: LV95). Never rejects: a problem is in `state`. */
  static async open({ store }: PlacedObjectsStore, projection?: Pick<LocalFrame, 'lat0' | 'lon0'>): Promise<ObjectLayer> {
    const layer = new ObjectLayer(store, objectsId(projection));
    try {
      layer.saved = await layer.read();
      layer.list = layer.saved?.items ?? [];
    } catch (err) {
      console.warn('[placed objects] could not be read:', err);
      layer.state = 'unreadable';
    }
    return layer;
  }

  private async read(): Promise<ObjectsDoc | undefined> {
    const doc = await this.store.get('objects', this.id);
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

  add(o: PlacedObject): void {
    this.apply([...this.list, o]);
  }

  /** Changes an object; its other fields stay, also those this engine does not know. A field set to undefined is dropped. */
  update(id: string, change: Partial<PlacedObject>): void {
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
    this.saving ??= this.save().finally(() => {
      this.saving = undefined;
      this.changed();
    });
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
    const { replaces: _, ...rest } = this.saved ?? { format: OBJECTS_FORMAT, version: OBJECTS_VERSION, id: this.id };
    const was = this.saved?.revision;
    const doc: ObjectsDoc = { ...rest, revision: newObjectId('r'), ...(was ? { replaces: was } : {}), items: [...items] };
    try {
      // a host's store may not compare the revisions itself
      if ((await this.read())?.revision !== was) return 'conflict';
      await this.store.put!('objects', this.id, doc);
    } catch (err) {
      const there = await this.read().catch(() => undefined);
      // (the same revision: it was written, and only the answer got lost)
      if (there?.revision !== doc.revision) {
        console.warn('[placed objects] not saved:', err);
        return there && there.revision !== was ? 'conflict' : 'failed';
      }
    }
    this.saved = doc;
    return 'ok';
  }
}
