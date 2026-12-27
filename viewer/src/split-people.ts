/**
 * Who plays on the split screen: the names that were typed, what each of them drives, and who was on each side last. All
 * of it stays in this browser (`localStorage`), for every host. No page here, tested under `node:test`.
 */
import { cleanName, nameKey } from './players.ts';
import type { SettingsStorage } from './settings.ts';
import type { VehicleChoice } from './split-choice.ts';
import { SPLIT_PEOPLE_KEY, SPLIT_VEHICLES_KEY } from './storage-keys.ts';

const VERSION = 1;

export interface SplitName {
  /** `n<number>`: a name keeps it when its spelling changes. */
  id: string;
  name: string;
}

interface Known extends SplitName {
  /** What they drive, as it was read: who uses it checks it. */
  vehicles: unknown;
}

interface Side {
  /** The id of who is there; undefined: nobody with a name. */
  who?: string;
  /** What somebody without a name drives there, once they have chosen it. */
  vehicles?: unknown;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export class SplitPeople {
  private readonly storage: SettingsStorage | undefined;
  private known: Known[] = [];
  private sides: Side[] = [];

  constructor(storage: SettingsStorage | undefined) {
    this.storage = storage;
    if (!this.read(this.stored(SPLIT_PEOPLE_KEY))) this.takeOver(this.stored(SPLIT_VEHICLES_KEY));
  }

  get names(): readonly SplitName[] {
    return this.known;
  }

  who(side: number): SplitName | undefined {
    return this.find(this.sides[side]?.who);
  }

  /** What is saved for who is on this side; undefined when they have chosen nothing. */
  vehicles(side: number): unknown {
    const { who, vehicles } = this.sides[side] ?? {};
    return who ? this.find(who)?.vehicles : vehicles;
  }

  setVehicles(side: number, vehicles: VehicleChoice): void {
    const known = this.find(this.sides[side]?.who);
    if (known) known.vehicles = vehicles;
    else this.side(side).vehicles = vehicles;
    this.save();
  }

  /**
   * Puts a name (undefined: none) on a side. Who takes the name of another side changes places with them; `drives`, the
   * vehicles of this side now, go along also without a name. Returns how to undo such a change of places.
   */
  choose(side: number, id: string | undefined, drives: VehicleChoice): (() => void) | undefined {
    if (id !== undefined && !this.find(id)) return undefined;
    const before = structuredClone(this.sides);
    const own = this.side(side);
    const other = id === undefined ? undefined : this.sides.find((s) => s !== own && s.who === id);
    if (other) {
      other.who = own.who;
      if (!own.who) other.vehicles = drives;
    }
    own.who = id;
    this.save();
    return other && (() => {
      this.sides = before;
      this.save();
    });
  }

  /**
   * The name that somebody typed. One that is known is chosen; else who has a name gets a new one and stays the same
   * person, and who has none is a new person, who starts with `drives`. False when it has no letter.
   */
  type(side: number, text: string, drives: VehicleChoice): boolean {
    const name = cleanName(text);
    if (!/\p{L}/u.test(name)) return false;
    let known = this.known.find((k) => nameKey(k.name) === nameKey(name));
    const own = this.find(this.sides[side]?.who);
    if (own && (!known || known === own)) {
      own.name = name;
      known = own;
    }
    if (!known) {
      known = { id: `n${Math.max(0, ...this.known.map((k) => Number(k.id.slice(1)))) + 1}`, name, vehicles: drives };
      this.known.push(known);
    }
    this.choose(side, known.id, drives);
    return true;
  }

  private find(id: string | undefined): Known | undefined {
    return id === undefined ? undefined : this.known.find((k) => k.id === id);
  }

  private side(side: number): Side {
    while (this.sides.length <= side) this.sides.push({});
    return this.sides[side]!;
  }

  private stored(key: string): Record<string, unknown> | undefined {
    try {
      const data: unknown = JSON.parse(this.storage?.getItem(key) ?? 'null');
      return isRecord(data) && data.version === VERSION ? data : undefined;
    } catch {
      return undefined; // not readable, or the browser blocks it
    }
  }

  /** Takes what can be read of it; false when there is nothing. */
  private read(data: Record<string, unknown> | undefined): boolean {
    if (!data) return false;
    for (const k of Array.isArray(data.names) ? data.names : []) {
      if (!isRecord(k) || typeof k.id !== 'string' || !/^n\d{1,9}$/.test(k.id) || typeof k.name !== 'string') continue;
      const name = cleanName(k.name);
      if (/\p{L}/u.test(name) && !this.known.some((o) => o.id === k.id || nameKey(o.name) === nameKey(name))) this.known.push({ id: k.id, name, vehicles: k.vehicles });
    }
    for (const s of Array.isArray(data.sides) ? data.sides.slice(0, 9) : []) {
      const who = isRecord(s) && typeof s.who === 'string' && this.find(s.who) && !this.sides.some((o) => o.who === s.who) ? s.who : undefined;
      this.sides.push({ ...(who ? { who } : {}), ...(isRecord(s) && s.vehicles !== undefined ? { vehicles: s.vehicles } : {}) });
    }
    return true;
  }

  /** Before the names, only the second person had vehicles of their own. */
  private takeOver(old: Record<string, unknown> | undefined): void {
    const second = isRecord(old?.players) ? old.players['2'] : undefined;
    if (second !== undefined) this.side(1).vehicles = second;
  }

  private save(): void {
    try {
      this.storage?.setItem(SPLIT_PEOPLE_KEY, JSON.stringify({ version: VERSION, names: this.known, sides: this.sides }));
    } catch {
      // storage full or blocked: it holds for this visit
    }
  }
}
