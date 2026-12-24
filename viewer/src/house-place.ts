/**
 * Where the player put the house by hand (pure: no DOM, no three.js): the
 * saved document, the small steps of the placement tool (house-placer.ts) and
 * its undo history.
 *
 * The document is private: it holds the position of a real house. It goes to
 * the user store (collection `houses`) and nowhere else; the house package
 * stays as it is, and without the document the house stands at the package's
 * own place. Its fields have the names and the meaning of the package's
 * `manifest.json` (docs/house-schema.md).
 */
import type { Manifest } from '../../tools/house/types.ts';
import type { ObjectPlace } from '../../tools/object/standard.ts';
import { formatId, isFormat } from '../../tools/lib/format-id.ts';

export const HOUSE_PLACE_FORMAT = formatId('house-place');
export const HOUSE_PLACE_VERSION = 1;

export interface HousePlace {
  /** `height_ln02` null: the height follows the ground; `height_offset` is added to either. */
  anchor: { lv95_e: number; lv95_n: number; height_ln02: number | null; height_offset: number };
  /** Counter-clockwise seen from above, 0 up to 360. */
  rotation_deg: number;
}

export interface HousePlaceDoc extends HousePlace {
  format: typeof HOUSE_PLACE_FORMAT;
  version: number;
  /** `houseId` of the package. */
  id: string;
}

type Placed = Pick<Manifest, 'anchor' | 'rotation_deg'>;

/** The limits of `height_offset` in the manifest's schema, m. */
export const OFFSET_LIMIT = 10;

const round = (v: number, step: number): number => Math.round(v / step) * step;
/** Millimetres and hundredths of a degree, without the tail of the binary fraction. */
const mm = (v: number): number => Number(round(v, 0.001).toFixed(3));
const turn = (deg: number): number => Number(((((deg % 360) + 360) % 360)).toFixed(2)) % 360;
const clampOffset = (v: number): number => mm(Math.min(OFFSET_LIMIT, Math.max(-OFFSET_LIMIT, v)));

/** The place in a house package's manifest. */
export function placeOf(m: Placed): HousePlace {
  const a = m.anchor;
  return { anchor: { lv95_e: a.lv95_e, lv95_n: a.lv95_n, height_ln02: a.height_ln02 ?? null, height_offset: a.height_offset ?? 0 }, rotation_deg: turn(m.rotation_deg ?? 0) };
}

/** A manifest with the house at `place` (`anchor.local`, the point that sits there, stays the package's). */
export const withPlace = <M extends Placed>(m: M, place: HousePlace): M => ({ ...m, anchor: { ...m.anchor, ...place.anchor }, rotation_deg: place.rotation_deg });

/**
 * The id of a package's document: from its name and its own anchor, so another
 * house, or a package that got a new anchor, starts at its own place.
 */
export function houseId(m: Placed & Pick<Manifest, 'name'>): string {
  let h = 0x811c9dc5;
  for (const c of `${m.name ?? ''}|${m.anchor.lv95_e}|${m.anchor.lv95_n}`) h = Math.imul(h ^ c.codePointAt(0)!, 0x01000193) >>> 0;
  return `house-${h.toString(16).padStart(8, '0')}`;
}

export const placeDoc = (id: string, place: HousePlace): HousePlaceDoc => ({ format: HOUSE_PLACE_FORMAT, version: HOUSE_PLACE_VERSION, id, ...place });

/** Checks a stored or received document; throws what is wrong. */
export function checkHousePlace(v: unknown): HousePlaceDoc {
  const d = v as Partial<HousePlaceDoc> | null;
  if (typeof d !== 'object' || d === null || !isFormat(d.format, HOUSE_PLACE_FORMAT)) throw new Error('not a house place');
  if (d.version !== HOUSE_PLACE_VERSION) throw new Error(`house place: unsupported version ${String(d.version)}`);
  if (typeof d.id !== 'string') throw new Error('house place: "id" is missing');
  const a = d.anchor as Partial<HousePlace['anchor']> | undefined;
  const num = (name: string, x: unknown, limit: number): number => {
    if (typeof x !== 'number' || !Number.isFinite(x) || Math.abs(x) > limit) throw new Error(`house place: "${name}" must be a number of at most ±${limit}`);
    return x;
  };
  return placeDoc(d.id, {
    anchor: {
      lv95_e: num('lv95_e', a?.lv95_e, 1e8),
      lv95_n: num('lv95_n', a?.lv95_n, 1e8),
      height_ln02: a?.height_ln02 === null ? null : num('height_ln02', a?.height_ln02, 1e4),
      height_offset: num('height_offset', a?.height_offset, OFFSET_LIMIT),
    },
    rotation_deg: num('rotation_deg', d.rotation_deg, 360),
  });
}

export const samePlace = (a: HousePlace, b: HousePlace): boolean =>
  a.rotation_deg === b.rotation_deg && (['lv95_e', 'lv95_n', 'height_ln02', 'height_offset'] as const).every((k) => a.anchor[k] === b.anchor[k]);

/** Moved by `dx` m east and `dz` m south (the world frame's axes). */
export const moved = (p: HousePlace, dx: number, dz: number): HousePlace => ({ ...p, anchor: { ...p.anchor, lv95_e: mm(p.anchor.lv95_e + dx), lv95_n: mm(p.anchor.lv95_n - dz) } });
/** Turned clockwise seen from above, about the anchor. */
export const turned = (p: HousePlace, degrees: number): HousePlace => ({ ...p, rotation_deg: turn(p.rotation_deg - degrees) });
/** Raised (or lowered) over the ground, or over its fixed height. */
export const raised = (p: HousePlace, dy: number): HousePlace => ({ ...p, anchor: { ...p.anchor, height_offset: clampOffset(p.anchor.height_offset + dy) } });
/** On the ground where it stands. */
export const grounded = (p: HousePlace): HousePlace => ({ ...p, anchor: { ...p.anchor, height_ln02: null, height_offset: 0 } });
/** On the ground at an LV95 point. */
export const broughtTo = (p: HousePlace, e: number, n: number): HousePlace => grounded({ ...p, anchor: { ...p.anchor, lv95_e: mm(e), lv95_n: mm(n) } });
export const distanceBetween = (a: HousePlace, b: HousePlace): number => Math.hypot(a.anchor.lv95_e - b.anchor.lv95_e, a.anchor.lv95_n - b.anchor.lv95_n);

/** The place of an object on the ground as a place of this tool, and back. */
export const fromObjectPlace = ({ at, heading }: Pick<ObjectPlace, 'at' | 'heading'>): HousePlace => ({ anchor: { lv95_e: at[0], lv95_n: at[1], height_ln02: null, height_offset: 0 }, rotation_deg: turn(-heading) });
export const toObjectPlace = ({ anchor, rotation_deg }: HousePlace): Pick<ObjectPlace, 'map' | 'at' | 'heading'> => ({ map: 'lv95', at: [anchor.lv95_e, anchor.lv95_n], heading: turn(-rotation_deg) });

/** One step of each kind, and with the fine key held: m, degrees, m. */
export const STEPS = { move: 0.5, turn: 5, raise: 0.1 } as const;
export const FINE_STEPS = { move: 0.05, turn: 0.5, raise: 0.01 } as const;

/** A held key or button as steps: one at once, then, held on, several a second. */
export class HoldSteps {
  private sign = 0;
  private next = 0;

  /** The steps since the last call (0, 1 or −1) for the axis `value` now; `now` in ms. */
  update(value: number, now: number): number {
    const sign = Math.sign(Math.round(value));
    if (sign !== this.sign) {
      this.sign = sign;
      this.next = now + 350;
      return sign;
    }
    if (!sign || now < this.next) return 0;
    this.next = now + 70;
    return sign;
  }
}

/** The place now, the saved one, and the way back. A drag or a held key is one step of the history. */
export class PlaceHistory {
  now: HousePlace;
  saved: HousePlace;
  private readonly past: HousePlace[] = [];
  private future: HousePlace[] = [];
  private gesture: unknown;

  constructor(saved: HousePlace) {
    this.now = this.saved = saved;
  }

  get dirty(): boolean {
    return !samePlace(this.now, this.saved);
  }

  /** Changes the place; changes of the same `gesture` one after the other are undone together. Whether anything changed. */
  set(next: HousePlace, gesture?: unknown): boolean {
    if (samePlace(next, this.now)) return false;
    if (gesture === undefined || gesture !== this.gesture) this.past.push(this.now);
    this.gesture = gesture;
    this.future = [];
    this.now = next;
    return true;
  }

  /** The next change is a step of its own. */
  endGesture(): void {
    this.gesture = undefined;
  }

  undo(): boolean {
    return this.step(this.past, this.future);
  }

  redo(): boolean {
    return this.step(this.future, this.past);
  }

  /** Forgets the steps: the saved place is shown (the tool closed). */
  reset(): void {
    this.now = this.saved;
    this.past.length = 0;
    this.future = [];
    this.endGesture();
  }

  private step(from: HousePlace[], to: HousePlace[]): boolean {
    const place = from.pop();
    if (!place) return false;
    to.push(this.now);
    this.now = place;
    this.endGesture();
    return true;
  }
}
