/**
 * Who plays in the split screen and with what: a person joins by pressing a button on a gamepad, or a key of one half of
 * the keyboard. No page here (split-dialog.ts shows it), tested under `node:test`.
 */
import { BUTTON, buttonsDown, type PadState } from './gamepad.ts';
import { HALF_BINDINGS, HALF_KEYS, type InputSource, type KeyHalf } from './input-source.ts';
import type { Player } from './players.ts';
import type { ChoiceRowId, SplitChoices } from './split-choice.ts';
import { Choosing, type ChoosePress } from './split-chooser.ts';
import type { VehicleKind } from './vehicle.ts';

export interface SplitPerson {
  source: InputSource;
  vehicle: VehicleKind;
  /** Whose times are saved; undefined: a guest. */
  player?: Player | undefined;
}

/** A person at the split screen as the races know them. */
export interface SplitRacer {
  name: string;
  /** The id of the player whose best times count; undefined: a guest, whose times are not saved. */
  driver: string | undefined;
}

type Pads = readonly (PadState | null)[];

/** The key of each half that changes who the person is: the one for the camera, which has nothing to do here. */
export const PLAYER_KEY: Readonly<Record<KeyHalf, string>> = { left: HALF_BINDINGS.left['drive-view'].keys[0]!, right: HALF_BINDINGS.right['drive-view'].keys[0]! };

/** One gamepad can show up as two (a program that translates it): presses on two gamepads within this time are one press, ms. */
const TWIN_MS = 100;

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
  private readonly choices: Pick<SplitChoices, 'kind' | 'rows' | 'step'>;
  private readonly buttons: JoinButtons;
  /** The players of this computer, the one who drives now first. */
  private readonly players: readonly Player[];
  /** The buttons that were down on each gamepad. */
  private readonly held = new Map<number, number[]>();
  /** When a button was last pressed on each gamepad, and which gamepads want to join since when. */
  private readonly pressedAt = new Map<number, number>();
  private readonly wanting = new Map<number, number>();

  /** `pads`: what is down on them at the start does not count. `choices`: what each place drives. `players`: whom they can be, in this order. */
  constructor(choices: Pick<SplitChoices, 'kind' | 'rows' | 'step'>, pads: Pads, buttons: JoinButtons, players: readonly Player[] = []) {
    this.choices = choices;
    this.buttons = buttons;
    this.players = players;
    this.look(pads);
  }

  get ready(): boolean {
    return this.people.every((p) => p);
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
    this.version++;
  }

  /** The next one of a row of what the person in this place drives. */
  change(place: number, row: ChoiceRowId): void {
    this.choices.step(place, row, 1);
    this.changed(place);
  }

  private changed(place: number): void {
    const p = this.people[place];
    if (p) p.vehicle = this.choices.kind(place);
    this.version++;
  }

  private choose(place: number): void {
    this.choosing[place] = new Choosing(this.choices, place);
    this.version++;
  }

  private press(place: number, what: ChoosePress): void {
    if (this.choosing[place]?.press(what)) this.choosing[place] = undefined;
    this.changed(place);
  }

  /** Who is not taken by somebody else at the screen. */
  private free(place: number): Player[] {
    return this.players.filter((p) => !this.people.some((other, i) => i !== place && other?.player?.id === p.id));
  }

  /** The person is the next player (or the one before with `step` −1) who is not taken, then a guest. */
  changePlayer(place: number, step: 1 | -1 = 1): void {
    const p = this.people[place];
    if (!p) return;
    const list = [...this.free(place), undefined];
    const at = list.findIndex((x) => x?.id === p.player?.id);
    p.player = list[(at + step + list.length) % list.length];
    this.version++;
  }

  private join(source: InputSource): void {
    const free = this.people.indexOf(undefined);
    if (free < 0) return;
    this.people[free] = { source, vehicle: this.choices.kind(free), player: this.free(free)[0] };
    this.version++;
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
      else if (PLAYER_KEY[half] === code) this.changePlayer(place);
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
  }

  private placeOf(index: number): number {
    return this.people.findIndex((p) => p?.source.kind === 'pad' && p.source.index === index);
  }

  /** The gamepads of a frame; true when somebody asks to start with one, and both are there. */
  pads(pads: readonly (PadState & { id?: string } | null)[], now: number): boolean {
    let start = false;
    // a gamepad that is gone, or whose slot another one has now
    this.people.forEach((p, i) => {
      if (p?.source.kind !== 'pad') return;
      const own = pads[p.source.index];
      if (!own?.connected || (own.id ?? '') !== p.source.id) this.remove(i);
    });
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
        for (const p of choosing.input.pad(pads[i]!, now)) if (this.choosing[place]) this.press(place, p);
      } else if (!pressed.length) continue;
      else if (place < 0) this.wanting.set(i, now);
      else if (pressed.includes(BUTTON.east)) this.remove(place);
      else if (pressed.some((b) => this.buttons.vehicle.includes(b))) this.change(place, 'vehicle');
      else if (pressed.some((b) => this.buttons.look.includes(b))) this.choose(place);
      else if (pressed.includes(BUTTON.right)) this.changePlayer(place);
      else if (pressed.includes(BUTTON.left)) this.changePlayer(place, -1);
      else if (this.ready && pressed.some((b) => b === BUTTON.south || b === BUTTON.start)) start = true;
    }
    for (const [i, at] of [...this.wanting].sort(([a], [b]) => a - b)) {
      if (now - at < TWIN_MS) continue;
      this.wanting.delete(i);
      const twin = this.people.some((p) => p?.source.kind === 'pad' && Math.abs((this.pressedAt.get(p.source.index) ?? -Infinity) - at) < TWIN_MS);
      if (!twin && pads[i]?.connected) this.join({ kind: 'pad', index: i, id: pads[i].id ?? '' });
    }
    return start;
  }
}
