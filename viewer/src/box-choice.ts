/**
 * Choosing a button of a box without the mouse: every gamepad (left stick or D-pad) and the keyboard (W A S D or the
 * arrows) move the golden mark (`chosen`, style.css), one step for each push, and slowly on while it stays pushed. The
 * box says when it opens, and what a press does.
 */
import { buttonName, keyName } from './bindings.ts';
import { BUTTON, buttonsDown, type PadState } from './gamepad.ts';

/** One gamepad can show up as two (a program that translates it): presses on two gamepads within this time are one press, ms. */
export const TWIN_MS = 100;
/** A stick is pushed from `on`, and let go below `off`: near one limit it would count twice. */
export const STICK = { on: 0.6, off: 0.35 };
/** A direction that stays down goes on: after this long, and then this often, ms. */
const REPEAT = { first: 500, next: 250 };
/** The keys that choose: the way they go through the buttons. */
const KEYS: Readonly<Record<string, 1 | -1>> = { KeyW: -1, KeyA: -1, KeyS: 1, KeyD: 1, ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 };

type Pad = PadState & { id?: string };
type Pads = () => readonly (Pad | null)[];

export interface BoxChoiceOptions {
  /** What was pressed for driving does not press a button here: no gamepad counts for this long after the box opened, ms. */
  deaf: number;
  /** After the last button comes the first one. */
  round?: boolean;
  /** The buttons stand in a column: left and right do nothing. */
  column?: boolean;
  /** The browser's gamepads (tests pass their own). */
  pads?: Pads | undefined;
}
type Way = 1 | -1 | 0;

const readPads: Pads = () => {
  try {
    return (navigator.getGamepads?.() ?? []) as readonly (Pad | null)[];
  } catch {
    return []; // blocked by a permissions policy: no pad
  }
};

/** Where the D-pad or the left stick of a gamepad points: to the next button (right, down) or to the one before. */
function wayOf({ buttons, axes }: PadState, before: Way, column: boolean): Way {
  const down = (...list: number[]) => list.some((b) => buttons[b]?.pressed);
  if (down(BUTTON.down, ...(column ? [] : [BUTTON.right]))) return 1;
  if (down(BUTTON.up, ...(column ? [] : [BUTTON.left]))) return -1;
  const [x, y] = [column ? 0 : (axes[0] ?? 0), axes[1] ?? 0];
  const push = Math.abs(x) > Math.abs(y) ? x : y;
  return Math.abs(push) < (before ? STICK.off : STICK.on) ? 0 : push > 0 ? 1 : -1;
}

/** What the A button (Cross) is called on the gamepads that are connected; '' without one. */
export const pressName = (): string => [...new Set(readPads().flatMap((p) => (p?.connected ? [buttonName(BUTTON.south, /054c|playstation|dualshock|dualsense/i.test(p.id ?? ''))] : [])))].join(' / ');

/** The letters that choose, as they are printed on the keys. */
export const chooseLetters = (layout: ReadonlyMap<string, string> | undefined): string => ['KeyW', 'KeyA', 'KeyS', 'KeyD'].map((code) => keyName(code, layout)).join(' ');

export class BoxChoice {
  private readonly options: BoxChoiceOptions;
  private readonly pads: Pads;
  private buttons: readonly HTMLButtonElement[] = [];
  /** The button that a press takes. It has a mark of its own: the browser shows the focus only after a key, and a click beside it takes the focus away. */
  private at = 0;
  private openedAt = 0;
  /** The buttons that are down on each gamepad. */
  private held = new Map<number, number[]>();
  /** Where each gamepad points, and when that acts again. */
  private ways = new Map<number, { way: Way; again: number }>();
  private last = { way: 0 as Way, pad: -1, at: -Infinity };

  constructor(options: BoxChoiceOptions) {
    this.options = options;
    this.pads = options.pads ?? readPads;
  }

  /** The place of the button that has the mark. */
  get index(): number {
    return this.at;
  }

  /** The box opened: what is down now does nothing until it is let go. */
  open(): void {
    this.openedAt = performance.now();
    this.ways.clear();
    this.look();
    this.point();
  }

  /** The buttons that are on the page now; `at` has the mark (without it: the same place as before). */
  show(buttons: readonly HTMLButtonElement[], at = this.at): void {
    this.buttons = buttons;
    buttons.forEach((b, i) => b.addEventListener('focus', () => this.mark(i)));
    if (buttons.length) this.choose(Math.min(at, buttons.length - 1));
  }

  /** Presses the button with the mark. */
  press(): void {
    this.buttons[this.at]?.click();
  }

  private mark(i: number): void {
    this.at = i;
    this.buttons.forEach((b, j) => b.classList.toggle('chosen', j === i));
  }

  /** Puts the mark on the button in place `i`, with the focus. */
  choose(i: number): void {
    this.mark(i);
    this.buttons[i]?.focus();
    this.buttons[i]?.scrollIntoView({ block: 'nearest' });
  }

  private move(by: number): void {
    const n = this.buttons.length;
    if (n) this.choose(this.options.round ? (this.at + by + n) % n : Math.min(n - 1, Math.max(0, this.at + by)));
  }

  /** Takes over what is down on the gamepads; returns what was pressed since the last time, on any of them. */
  private look(): number[] {
    const before = this.held;
    this.held = new Map(this.pads().flatMap((p, i) => (p?.connected ? [[i, buttonsDown(p)] as const] : [])));
    return [...this.held].flatMap(([i, down]) => down.filter((b) => !before.get(i)?.includes(b)));
  }

  /** Takes over where the gamepads point; returns the step of this frame: one for each push, whoever it is. */
  private point(): Way {
    const now = performance.now();
    let step: Way = 0;
    const ways = new Map<number, { way: Way; again: number }>();
    this.pads().forEach((p, i) => {
      if (!p?.connected) return;
      const before = this.ways.get(i);
      const way = wayOf(p, before?.way ?? 0, !!this.options.column);
      const fresh = way !== before?.way;
      // (what is down when the box opens does nothing until it is let go)
      let again = fresh ? (before ? now + REPEAT.first : Infinity) : before.again;
      const goesOn = !fresh && now >= again;
      if (goesOn) again = now + REPEAT.next;
      ways.set(i, { way, again });
      if (!way || !before || !(fresh || goesOn) || step) return;
      // (one gamepad that the browser shows twice would go on by two)
      if (this.last.pad !== i && this.last.way === way && now - this.last.at < TWIN_MS) return;
      this.last = { way, pad: i, at: now };
      step = way;
    });
    this.ways = ways;
    return step;
  }

  /** The box has just opened: a press was meant for something else. */
  get deaf(): boolean {
    return performance.now() - this.openedAt < this.options.deaf;
  }

  /** Per frame: moves the mark, and says what else was pressed: A, Start or B. `covered`: something over the box has the gamepads. */
  update(covered = false): 'press' | 'start' | 'back' | undefined {
    const pressed = this.look();
    const step = this.point();
    if (covered || this.deaf) return undefined;
    for (const b of pressed) {
      if (b === BUTTON.south) return 'press';
      if (b === BUTTON.start) return 'start';
      if (b === BUTTON.east) return 'back';
    }
    if (step) this.move(step);
    return undefined;
  }

  /** A key that moves the mark; true when it is one. */
  key(e: KeyboardEvent): boolean {
    const way = KEYS[e.code];
    if (!way) return false;
    const now = performance.now();
    if (e.repeat && now - this.last.at < REPEAT.next) return true;
    this.last = { way, pad: -1, at: now };
    this.move(way);
    return true;
  }
}
