/**
 * Who plays in the split screen and with what: a person joins by pressing a button on a gamepad, or a key of one half of
 * the keyboard. No page here (split-dialog.ts shows it), tested under `node:test`.
 */
import { TWIN_MS } from './box-choice.ts';
import { BUTTON, buttonsDown, type PadState } from './gamepad.ts';
import { HALF_BINDINGS, HALF_KEYS, type InputSource, type KeyHalf } from './input-source.ts';
import type { ChoiceRowId, SplitChoices } from './split-choice.ts';
import { ChooseInput, Choosing, type ChoosePress } from './split-chooser.ts';
import type { VehicleKind } from './vehicle.ts';

export interface SplitPerson {
  source: InputSource;
  vehicle: VehicleKind;
}

/** A person at the split screen as the races know them. */
export interface SplitRacer {
  name: string;
  /** The id of their name (split-people.ts), for the best times; undefined: they have none, and no time is saved. */
  driver: string | undefined;
}

type Pads = readonly (PadState | null)[];
/** What somebody can choose before the start. */
export type JoinChoices = Pick<SplitChoices, 'kind' | 'rows' | 'step' | 'names' | 'who' | 'choose' | 'type'>;

/** The key of each half that takes the next name: the one for the camera, which has nothing to do here. */
export const PLAYER_KEY: Readonly<Record<KeyHalf, string>> = { left: HALF_BINDINGS.left['drive-view'].keys[0]!, right: HALF_BINDINGS.right['drive-view'].keys[0]! };

/** While left or right stays pushed, the next name comes this often, ms. */
const NAMES_MS = 400;

/** The buttons of a gamepad that take the next vehicle, and those that choose the model and the colour too. */
export interface JoinButtons {
  vehicle: readonly number[];
  look: readonly number[];
}

/** What a key of a half does for who chooses their vehicle: the same as while they play. */
function chooseKey(half: KeyHalf, code: string): ChoosePress | undefined {
  const b = HALF_BINDINGS[half];
  if (b.throttle.keys.includes(code)) return 'up';
  if (b.throttle.neg.includes(code)) return 'down';
  if (b.steer.keys.includes(code)) return 'right';
  if (b.steer.neg.includes(code)) return 'left';
  return b.handbrake.keys.includes(code) || b['vehicle-look'].keys.includes(code) ? 'close' : undefined;
}

export class SplitJoin {
  /** The two places, the first one on the left or at the top. */
  readonly people: (SplitPerson | undefined)[] = [undefined, undefined];
  /** The keys of the two halves that are down now, and those that have arrived since the start. */
  readonly down = new Set<string>();
  readonly arrived = new Set<string>();
  /** Counts the changes: who shows this looks at it. */
  version = 0;
  /** Who chooses their vehicle now: up, down, left and right are for that. */
  readonly choosing: (Choosing | undefined)[] = [];
  /** Who has moved to the button "Start" with their gamepad: only there A starts. */
  readonly atStart = new Set<number>();
  /** The ids of the names that were typed here: only the list or typing changes them, no key or stick that somebody tries. */
  private readonly typed = new Set<string>();
  /** The places that went through the names from no name: they can go on to it again. */
  private readonly nameless = new Set<number>();
  /** Left and right of each place's gamepad: the names. */
  private readonly names = [new ChooseInput(NAMES_MS), new ChooseInput(NAMES_MS)];
  private readonly choices: JoinChoices;
  private readonly buttons: JoinButtons;
  /** Somebody has just taken the name of the other one on their way through the names: how to undo it. */
  private swapped: { place: number; back: () => void } | undefined;
  /** The buttons that were down on each gamepad. */
  private readonly held = new Map<number, number[]>();
  /** When a button was last pressed on each gamepad, and which gamepads want to join since when. */
  private readonly pressedAt = new Map<number, number>();
  private readonly wanting = new Map<number, number>();

  /** `pads`: what is down on them at the start does not count. `choices`: who is in each place, and what they drive. */
  constructor(choices: JoinChoices, pads: Pads, buttons: JoinButtons) {
    this.choices = choices;
    this.buttons = buttons;
    this.look(pads);
  }

  get ready(): boolean {
    return this.people.every((p) => p);
  }

  /** The place of somebody who still chooses their vehicle: nobody starts meanwhile. */
  get chooser(): number | undefined {
    const place = this.choosing.findIndex((c) => c);
    return place < 0 ? undefined : place;
  }

  /** D-pad up goes to "Start"; for who has given it to the vehicle choice, the way is below its last row. */
  get upToStart(): boolean {
    return !this.buttons.look.includes(BUTTON.up);
  }

  /** What each person plays with; undefined until both are there. Who has the keyboard alone has all of it, with their own keys. */
  get chosen(): readonly [SplitPerson, SplitPerson] | undefined {
    const [one, two] = this.people;
    if (!one || !two) return undefined;
    if (one.source.kind === 'keys' && two.source.kind === 'keys') return [one, two];
    const whole = (p: SplitPerson): SplitPerson => (p.source.kind === 'keys' ? { ...p, source: { kind: 'keys', half: 'all' } } : p);
    return [whole(one), whole(two)];
  }

  remove(place: number): void {
    this.people[place] = undefined;
    this.choosing[place] = undefined;
    this.atStart.delete(place);
    this.changed();
  }

  /** The next one of a row of what the person in this place drives. */
  change(place: number, row: ChoiceRowId): void {
    this.choices.step(place, row, 1);
    this.changed();
  }

  /** Two who change places take their vehicles along. */
  private changed(): void {
    this.people.forEach((p, i) => p && (p.vehicle = this.choices.kind(i)));
    this.swapped = undefined;
    this.version++;
  }

  private choose(place: number): void {
    this.choosing[place] = new Choosing(this.choices, place);
    this.version++;
  }

  private press(place: number, what: ChoosePress): void {
    if (this.choosing[place]?.press(what)) this.choosing[place] = undefined;
    this.changed();
  }

  /** The person takes this name (undefined: none). */
  take(place: number, id: string | undefined): void {
    this.nameless.delete(place);
    // (two who change places on purpose: both keep a name)
    if (this.choices.choose(place, id)) this.nameless.clear();
    this.changed();
  }

  /**
   * The person takes the next name (or the one before with `step` −1). Names that were typed here stay where they are, and
   * nobody who came with a name gets to "no name" on this way: one push of the stick would lose it.
   */
  next(place: number, step: 1 | -1 = 1): void {
    if (!this.people[place]) return;
    const own = this.choices.who(place)?.id;
    if (own !== undefined && this.typed.has(own)) return;
    if (own === undefined) this.nameless.add(place);
    // (who has no name cannot swap it for the one of the other)
    const taken = own === undefined ? this.choices.who(1 - place)?.id : undefined;
    const list: (string | undefined)[] = this.choices.names.map(({ id }) => id).filter((id) => !this.typed.has(id) && id !== taken);
    if (this.nameless.has(place)) list.push(undefined);
    const to = list[(list.indexOf(own) + step + list.length) % list.length];
    if (to === own) return;
    // (the name of the other one was only on the way: they get it back)
    if (this.swapped?.place === place) this.swapped.back();
    const back = this.choices.choose(place, to);
    this.changed();
    if (back) this.swapped = { place, back };
  }

  /** The person typed their name; one without a letter changes nothing. */
  type(place: number, name: string): void {
    if (!this.choices.type(place, name)) return;
    this.typed.add(this.choices.who(place)!.id);
    this.nameless.delete(place);
    this.changed();
  }

  private join(source: InputSource): void {
    const free = this.people.indexOf(undefined);
    if (free < 0) return;
    this.names[free]!.wait();
    this.people[free] = { source, vehicle: this.choices.kind(free) };
    this.changed();
  }

  /** A key went down; true when it is one of a half. */
  keyDown(code: string): boolean {
    const half = (['left', 'right'] as const).find((h: KeyHalf) => HALF_KEYS[h].has(code));
    if (!half) return false;
    if (!this.down.has(code)) {
      this.down.add(code);
      this.arrived.add(code);
      this.version++;
      const place = this.people.findIndex((p) => p?.source.kind === 'keys' && p.source.half === half);
      if (place < 0) this.join({ kind: 'keys', half });
      else if (HALF_BINDINGS[half].vehicle.keys.includes(code)) this.change(place, 'vehicle');
      else if (this.choosing[place]) {
        const press = chooseKey(half, code);
        if (press) this.press(place, press);
      } else if (HALF_BINDINGS[half]['vehicle-look'].keys.includes(code)) this.choose(place);
      else if (PLAYER_KEY[half] === code) this.next(place);
    }
    return true;
  }

  keyUp(code: string): void {
    if (this.down.delete(code)) this.version++;
  }

  /** All keys up (the page lost the focus). */
  releaseKeys(): void {
    if (this.down.size) this.version++;
    this.down.clear();
  }

  /** Only takes over what is down on the gamepads now. */
  look(pads: Pads): void {
    this.held.clear();
    pads.forEach((p, i) => p?.connected && this.held.set(i, buttonsDown(p)));
  }

  /** Something else has the gamepads now: what is down on them then waits for a new press. */
  rest(pads: Pads): void {
    this.look(pads);
    for (const c of this.choosing) c?.input.wait();
    for (const n of this.names) n.wait();
  }

  private placeOf(index: number): number {
    return this.people.findIndex((p) => p?.source.kind === 'pad' && p.source.index === index);
  }

  /** The gamepads of a frame; true when somebody presses "Start" with one, both are there and nobody chooses. */
  pads(pads: readonly (PadState & { id?: string } | null)[], now: number): boolean {
    let start = false;
    // a gamepad that is gone, or whose slot another one has now
    this.people.forEach((p, i) => {
      if (p?.source.kind !== 'pad') return;
      const own = pads[p.source.index];
      if (!own?.connected || (own.id ?? '') !== p.source.id) this.remove(i);
    });
    // (who presses A while the other one is just done has not seen the button free)
    const free = this.ready && this.chooser === undefined;
    const before = new Map(this.held);
    this.look(pads);
    for (const [i, down] of this.held) {
      // (the first sight of a gamepad counts: browsers show one only when a button is pressed)
      const pressed = down.filter((b) => !before.get(i)?.includes(b));
      if (pressed.length) this.pressedAt.set(i, now);
      const place = this.placeOf(i);
      const choosing = this.choosing[place];
      if (choosing) {
        // (their other buttons do nothing meanwhile)
        this.names[place]!.wait();
        for (const p of choosing.input.pad(pads[i]!, now)) {
          if (!this.choosing[place]) break;
          // (below the last row is "Start")
          if (p === 'down' && choosing.atEnd) {
            this.choosing[place] = undefined;
            this.toStart(place, true);
          } else this.press(place, p);
        }
        continue;
      }
      if (place < 0) {
        if (pressed.length) this.wanting.set(i, now);
        continue;
      }
      const way = this.names[place]!.pad(pads[i]!, now);
      if (this.atStart.has(place)) {
        if (pressed.includes(BUTTON.south)) start = true;
        else if (way.includes('down') || pressed.includes(BUTTON.east)) this.toStart(place, false);
        continue;
      }
      if (pressed.includes(BUTTON.east)) this.remove(place);
      // (not with the stick: people push it to try it; before the vehicle button, which can be any)
      else if (this.upToStart && pressed.includes(BUTTON.up)) this.toStart(place, true);
      else if (pressed.some((b) => this.buttons.look.includes(b))) this.choose(place);
      else if (pressed.some((b) => this.buttons.vehicle.includes(b))) this.change(place, 'vehicle');
      else if (way.includes('right')) this.next(place);
      else if (way.includes('left')) this.next(place, -1);
    }
    for (const [i, at] of [...this.wanting].sort(([a], [b]) => a - b)) {
      if (now - at < TWIN_MS) continue;
      this.wanting.delete(i);
      const twin = this.people.some((p) => p?.source.kind === 'pad' && Math.abs((this.pressedAt.get(p.source.index) ?? -Infinity) - at) < TWIN_MS);
      if (!twin && pads[i]?.connected) this.join({ kind: 'pad', index: i, id: pads[i].id ?? '' });
    }
    return start && free && this.ready && this.chooser === undefined;
  }

  private toStart(place: number, on: boolean): void {
    if (on) this.atStart.add(place);
    else this.atStart.delete(place);
    this.version++;
  }
}
