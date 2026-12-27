/** How a player on the split screen chooses their vehicle with a gamepad or with keys: up and down select a row, left and right change it. No page here, tested under `node:test`. */
import { keyName, padName, type Bindings } from './bindings.ts';
import { STICK } from './box-choice.ts';
import { BUTTON, type PadState } from './gamepad.ts';
import type { DesktopInput } from './input.ts';
import type { ChoiceRowId, SplitChoices } from './split-choice.ts';

export type ChoosePress = 'up' | 'down' | 'left' | 'right' | 'close';

/** Left and right that stay down repeat: after this long, and then this often, ms. */
const REPEAT = { first: 450, next: 140 };

const PAD: readonly (readonly [number, ChoosePress])[] = [
  [BUTTON.up, 'up'],
  [BUTTON.down, 'down'],
  [BUTTON.left, 'left'],
  [BUTTON.right, 'right'],
  [BUTTON.south, 'close'],
  [BUTTON.east, 'close'],
];

export class ChooseInput {
  /** What is down, and when it acts again; undefined: what is down in the next frame must be let go first. */
  private held: Map<ChoosePress, number> | undefined;
  /** Where the stick is pushed. */
  private push: ChoosePress | undefined;
  private readonly every: number;

  /** `every`: how often left and right repeat, ms. */
  constructor(every = REPEAT.next) {
    this.every = every;
  }

  /** What is down now does nothing until it is pressed again: the box opened, or something else had the input. */
  wait(): void {
    this.held = undefined;
  }

  pad(pad: PadState, now: number): ChoosePress[] {
    const down = new Set(PAD.filter(([b]) => pad.buttons[b]?.pressed).map(([, p]) => p));
    const [x, y] = [pad.axes[0] ?? 0, pad.axes[1] ?? 0];
    // (it stays pushed until it is let go: at the limit, or on a diagonal, one push would be two)
    const by = this.push && { right: x, left: -x, down: y, up: -y, close: 0 }[this.push];
    if (!by || by < STICK.off) this.push = Math.max(Math.abs(x), Math.abs(y)) < STICK.on ? undefined : Math.abs(x) > Math.abs(y) ? (x > 0 ? 'right' : 'left') : y > 0 ? 'down' : 'up';
    if (this.push) down.add(this.push);
    return this.presses(down, now);
  }

  /** The keys that drive select and change, the handbrake is done. */
  keys(d: Pick<DesktopInput, 'value' | 'held'>, now: number): ChoosePress[] {
    const down = new Set<ChoosePress>();
    const [x, y] = [d.value('steer'), d.value('throttle')];
    if (x) down.add(x > 0 ? 'right' : 'left');
    if (y) down.add(y > 0 ? 'up' : 'down');
    if (d.held('handbrake')) down.add('close');
    return this.presses(down, now);
  }

  private presses(down: ReadonlySet<ChoosePress>, now: number): ChoosePress[] {
    const out: ChoosePress[] = [];
    const held = new Map<ChoosePress, number>();
    for (const p of down) {
      const at = this.held ? this.held.get(p) : Infinity;
      const repeats = p === 'left' || p === 'right';
      if (at !== undefined && now < at) held.set(p, at);
      else {
        out.push(p);
        held.set(p, repeats ? now + (at === undefined ? REPEAT.first : this.every) : Infinity);
      }
    }
    this.held = held;
    return out;
  }
}

/** One player who chooses. */
export class Choosing {
  readonly input = new ChooseInput();
  private readonly choices: Pick<SplitChoices, 'rows' | 'step'>;
  private readonly place: number;
  private selected: ChoiceRowId = 'vehicle';

  constructor(choices: Pick<SplitChoices, 'rows' | 'step'>, place: number) {
    this.choices = choices;
    this.place = place;
  }

  /** The row that left and right change (a kind of vehicle can have fewer rows than the one before). */
  get row(): ChoiceRowId {
    return this.choices.rows(this.place).some(({ id }) => id === this.selected) ? this.selected : 'vehicle';
  }

  /** Whether the last row is selected. */
  get atEnd(): boolean {
    return this.choices.rows(this.place).at(-1)?.id === this.row;
  }

  /** True when the player is done. */
  press(p: ChoosePress): boolean {
    if (p === 'close') return true;
    if (p === 'left' || p === 'right') this.choices.step(this.place, this.row, p === 'right' ? 1 : -1);
    else {
      const ids = this.choices.rows(this.place).map(({ id }) => id);
      this.selected = ids[(ids.indexOf(this.row) + (p === 'down' ? 1 : -1) + ids.length) % ids.length]!;
    }
    return false;
  }
}

/** The keys (`b`), or without them the buttons of a gamepad, that choose: for the line under the rows. */
export function chooseKeys(b: Bindings | undefined, layout: ReadonlyMap<string, string> | undefined): { select: string; change: string; close: string } {
  const pad = (...buttons: number[]) => buttons.map((index) => padName({ type: 'button', index })).join(' ');
  if (!b) return { select: pad(BUTTON.up, BUTTON.down), change: pad(BUTTON.left, BUTTON.right), close: pad(BUTTON.south) };
  const keys = (...codes: (string | undefined)[]) => codes.map((code) => (code ? keyName(code, layout, true) : '–')).join(' ');
  return { select: keys(b.throttle.keys[0], b.throttle.neg[0]), change: keys(b.steer.neg[0], b.steer.keys[0]), close: keys(b.handbrake.keys[0]) };
}
