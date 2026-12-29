/**
 * Gamepad on the desktop (browser Gamepad API, "standard" mapping: Xbox,
 * PlayStation and similar pads), alongside the keyboard and mouse. A pad
 * becomes active when one of its buttons is pressed (browsers only show a
 * pad to the page after that) or a stick is pushed.
 *
 * `PadMapper` is pure: through the bindings (bindings.ts) it turns one pad
 * state per frame into the same intents the keyboard gives (move, look, run,
 * climb; throttle, steer, handbrake) and edge-detected actions, so tests feed
 * it synthetic states. `GamepadInput` polls `navigator.getGamepads()` and
 * plays rumble effects where the browser supports them. The default layout is
 * in viewer/README.md; the settings page re-maps it.
 */
import { ACTIONS, defaultBindings, LONG_PRESS_MS, padModesOf, parsePad, placeTakesPad, type Action, type ActionId, type Bindings, type Layer, type Mode, type StickCurve } from './bindings.ts';
import type { InputSource } from './input-source.ts';
import { t } from './locale.ts';

/** The parts of a `Gamepad` the mapper reads (a real `Gamepad` fits). */
export interface PadState {
  connected: boolean;
  axes: readonly number[];
  buttons: readonly { pressed: boolean; value: number }[];
}

/** Button indices of the standard mapping (w3c.github.io/gamepad, "Standard Gamepad"). */
export const BUTTON = {
  /** A on Xbox, Cross on PlayStation. */
  south: 0,
  /** B, Circle. */
  east: 1,
  /** X, Square. */
  west: 2,
  /** Y, Triangle. */
  north: 3,
  lb: 4,
  rb: 5,
  lt: 6,
  rt: 7,
  /** View / Back, Share / Create. */
  back: 8,
  /** Menu / Start, Options. */
  start: 9,
  /** Stick clicks. */
  l3: 10,
  r3: 11,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
} as const;

/** What the viewer is doing; the pad layout depends on it. */
export type PadMode = Mode;

export interface PadIntent {
  /** Left stick after the dead zone and the curve: x right, y forward, each −1…1. */
  move: { x: number; y: number };
  /** Right stick: x right (turn right), y up (look up), −1…1; invert-Y already applied. */
  look: { x: number; y: number };
  /** Walking: run (right trigger or a left-stick click, which lasts until the stick is let go). Flying: five times faster (left-stick click). */
  fast: boolean;
  /** Flying: climb (+) or sink (−): right trigger or bumper up, left down, −1…1. */
  climb: number;
  /** Driving: right trigger minus left trigger, −1…1 (analogue). */
  throttle: number;
  /** Driving: left stick x, −1…1 (analogue). */
  steer: number;
  handbrake: boolean;
  /** Driving the motorbike: the look axis's up / down leans, pulled towards the player (down) +1 leans back (wheelie), pushed up −1 forward; never inverted (`invertY` is for looking). */
  lean: number;
  /** Placing the house (only while that tool is on): each axis −1…1, turning to the right and raising positive. */
  place?: PlaceIntent;
}

export interface PlaceIntent {
  forward: number;
  side: number;
  turn: number;
  raise: number;
  fine: boolean;
}

export const NO_PAD_INTENT: PadIntent = Object.freeze({ move: { x: 0, y: 0 }, look: { x: 0, y: 0 }, fast: false, climb: 0, throttle: 0, steer: 0, handbrake: false, lean: 0 }) as PadIntent;

export interface PadOptions {
  /** Radial dead zone of the sticks (fraction of full deflection). */
  deadZone: number;
  /** Response curve exponent of the sticks: small deflections are finer. */
  moveCurve: number;
  lookCurve: number;
  /** Trigger values below this count as released. */
  triggerDeadZone: number;
  /** Pushing the right stick up looks down. */
  invertY: boolean;
  /** Look speed (× the look intent), walking and flying speed (× the move intent). */
  lookSpeed: number;
  moveSpeed: number;
  /** Steering sensitivity: the steering curve is `moveCurve / steerSensitivity`, so lower is gentler near the centre and full stick still gives full lock. */
  steerSensitivity: number;
}

export const DEFAULT_PAD: PadOptions = { deadZone: 0.15, moveCurve: 1.5, lookCurve: 2, triggerDeadZone: 0.05, invertY: false, lookSpeed: 1, moveSpeed: 1, steerSensitivity: 1 };

/** A stick (x, y) after a radial, rescaled dead zone and a response curve on its length; the result stays within the unit circle. */
export function shapeStick(x: number, y: number, deadZone: number, curve: number): { x: number; y: number } {
  const len = Math.hypot(x, y);
  if (!(len > deadZone)) return { x: 0, y: 0 };
  const t = Math.min(1, (len - deadZone) / (1 - deadZone)) ** curve;
  return { x: (x / len) * t, y: (y / len) * t };
}

/** A trigger value 0…1 with a dead zone, rescaled. */
export function shapeTrigger(v: number, deadZone: number): number {
  if (!(v > deadZone)) return 0;
  return Math.min(1, (v - deadZone) / (1 - deadZone));
}

export interface PadFrame {
  intent: PadIntent;
  /** Actions of the buttons pressed since the last frame (and of buttons held long enough for a long-press action). */
  actions: Action[];
  /** The pad became active this frame (first button press or stick push). */
  activated: boolean;
  /** The active pad disconnected this frame. */
  lost: boolean;
}

/** The inputs that are down: pressed buttons (`b3`) and axes pushed past half way (`a1-`), buttons first. */
export function padInputsDown(pad: PadState): string[] {
  const out: string[] = [];
  pad.buttons.forEach((b, i) => b.pressed && out.push(`b${i}`));
  pad.axes.forEach((v, i) => {
    if (v > 0.5) out.push(`a${i}+`);
    else if (v < -0.5) out.push(`a${i}-`);
  });
  return out;
}

const BUTTON_ACTIONS = ACTIONS.filter((a) => a.kind === 'button');

export class PadMapper {
  readonly options: PadOptions;
  /** The bindings in use (replace them to re-map). */
  bindings: Bindings;
  /** Whether a pad is connected and has been used. */
  active = false;
  /** Inputs down, with when they went down (ms). */
  private readonly held = new Map<string, number>();
  /** Inputs that do nothing until released: down when the pad activated, or while the mapper was silent, or done with their long press. */
  private readonly spent = new Set<string>();
  /** Inputs down while the mapper was silent (A on a page's button): no held or analogue action either until released. */
  private readonly quiet = new Set<string>();
  private sprint = false;
  /** Inputs whose short press sprints once they are released (see `fire`). */
  private readonly sprintOnRelease = new Set<string>();

  constructor(options: Partial<PadOptions> = {}, bindings: Bindings = defaultBindings()) {
    this.options = { ...DEFAULT_PAD, ...options };
    this.bindings = bindings;
  }

  /**
   * One frame: `pad` is the current state (undefined when none is connected),
   * `now` the time in ms (for long presses). `silent` (the settings page is
   * open) keeps track of the buttons but acts on nothing and gives no intent.
   * `layer`: the tool that is on, its buttons win over the mode's.
   */
  update(pad: PadState | undefined, mode: PadMode, now = 0, silent = false, layer?: Layer): PadFrame {
    const o = this.options;
    if (!pad || !pad.connected) {
      // nothing stays held: a pad pulled out mid-input leaves no stuck throttle or button
      const lost = this.active;
      this.active = false;
      this.held.clear();
      this.spent.clear();
      this.quiet.clear();
      this.sprintOnRelease.clear();
      this.sprint = false;
      return { intent: NO_PAD_INTENT, actions: [], activated: false, lost };
    }
    const ax = (i: number) => pad.axes[i] ?? 0;
    let activated = false;
    if (!this.active && (pad.buttons.some((b) => b.pressed) || Math.hypot(ax(0), ax(1)) > o.deadZone || Math.hypot(ax(2), ax(3)) > o.deadZone)) {
      this.active = true;
      activated = true;
    }
    if (!this.active) return { intent: NO_PAD_INTENT, actions: [], activated: false, lost: false };

    const b = this.bindings;
    const actions: Action[] = [];
    /** What `input` does here: the tool's buttons win over the mode's. */
    const targets = (input: string, longPress: boolean) => {
      const bound = BUTTON_ACTIONS.filter((a) => !!('longPress' in a && a.longPress) === longPress && b[a.id].pad.includes(input));
      const own = layer ? bound.filter((a) => padModesOf(a).includes(layer)) : [];
      if (layer === 'place' && placeTakesPad(b, parsePad('button', input)!)) return own;
      return own.length ? own : bound.filter((a) => padModesOf(a).includes(mode));
    };
    const sprint = () => (this.sprint = mode === 'fly' ? !this.sprint : true);
    const fire = (input: string, longPress: boolean) => {
      for (const a of targets(input, longPress)) {
        if (a.id !== 'sprint') actions.push(a.id);
        // a hold of the same button does something else (the designer's delete): sprint on a short press, at the release
        else if (targets(input, true).length) this.sprintOnRelease.add(input);
        else sprint();
      }
    };
    const down = padInputsDown(pad);
    for (const input of down) {
      // what is down while the mapper is silent does nothing until it is pressed again, however long it was down before
      if (silent) {
        this.quiet.add(input);
        this.spent.add(input);
      }
      if (this.held.has(input)) continue;
      this.held.set(input, now);
      // a button already held when the pad activates does nothing until it is pressed again
      if (activated) this.spent.add(input);
      else if (!silent) fire(input, false);
    }
    for (const [input, since] of this.held) {
      if (!down.includes(input)) {
        if (this.sprintOnRelease.delete(input) && !this.spent.has(input) && !silent) sprint();
        this.held.delete(input);
        this.spent.delete(input);
        this.quiet.delete(input);
      } else if (!silent && !this.spent.has(input) && now - since >= LONG_PRESS_MS) {
        this.spent.add(input);
        fire(input, true);
      }
    }
    if (silent) return { intent: NO_PAD_INTENT, actions: [], activated, lost: false };

    const value = (id: ActionId) => this.axis(pad, id, mode, layer);
    // walking sprint lasts while the stick is pushed
    if (mode !== 'fly' && !this.axis(pad, 'forward') && !this.axis(pad, 'strafe')) this.sprint = false;
    const rawLook = value('look');
    const look = o.invertY ? -rawLook : rawLook;
    const intent: PadIntent = {
      move: { x: value('strafe') * o.moveSpeed, y: value('forward') * o.moveSpeed },
      look: { x: value('turn') * o.lookSpeed, y: look * o.lookSpeed },
      fast: mode !== 'drive' && (this.sprint || this.isHeld(pad, 'run', mode)),
      climb: value('climb'),
      throttle: value('throttle'),
      steer: value('steer'),
      handbrake: this.isHeld(pad, 'handbrake', mode),
      lean: mode === 'drive' ? -rawLook : 0,
      ...(layer === 'place'
        ? { place: { forward: this.axis(pad, 'place-forward'), side: this.axis(pad, 'place-side'), turn: this.axis(pad, 'place-turn'), raise: this.axis(pad, 'place-raise'), fine: this.isHeld(pad, 'place-fine', 'place') } }
        : {}),
    };
    return { intent, actions, activated, lost: false };
  }

  /** An analogue button's value 0…1 after the trigger dead zone. */
  private buttonValue(pad: PadState, i: number): number {
    const b = pad.buttons[i];
    return shapeTrigger(b ? (b.value > 0 ? b.value : b.pressed ? 1 : 0) : 0, this.options.triggerDeadZone);
  }

  private curve(c: StickCurve | undefined): number {
    const o = this.options;
    return c === 'look' ? o.lookCurve : c === 'steer' ? o.moveCurve / o.steerSensitivity : o.moveCurve;
  }

  /** An axis action's value −1…1 from its pad sources; 0 outside `mode` (any mode when undefined). */
  private axis(pad: PadState, id: ActionId, mode?: PadMode, layer?: Layer): number {
    const spec = ACTIONS.find((a) => a.id === id)!;
    if (mode && !padModesOf(spec).includes(mode)) return 0;
    let v = 0;
    for (const s of this.bindings[id].pad) {
      const r = parsePad('axis', s);
      if (!r || (layer === 'place' && placeTakesPad(this.bindings, r))) continue;
      // still down since the mapper was silent
      if (r.type === 'button' ? this.quiet.has(`b${r.index}`) : this.quiet.has(`a${r.index}+`) || this.quiet.has(`a${r.index}-`)) continue;
      let x: number;
      if (r.type === 'button') x = this.buttonValue(pad, r.index);
      else {
        // sticks are pairs of axes (0 and 1, 2 and 3, …) with a radial dead zone and the action's response curve
        const pair = r.index - (r.index % 2);
        const shaped = shapeStick(pad.axes[pair] ?? 0, pad.axes[pair + 1] ?? 0, this.options.deadZone, this.curve('curve' in spec ? spec.curve : undefined));
        x = r.index % 2 ? shaped.y : shaped.x;
      }
      v += r.invert ? -x : x;
    }
    return Math.max(-1, Math.min(1, v));
  }

  /** Whether a held action's pad input is down in `mode` (an analogue button past half way). */
  private isHeld(pad: PadState, id: ActionId, mode: PadMode): boolean {
    const spec = ACTIONS.find((a) => a.id === id)!;
    if (!padModesOf(spec).includes(mode)) return false;
    return this.bindings[id].pad.some((s) => {
      if (this.quiet.has(s)) return false;
      const r = parsePad('held', s);
      if (!r) return false;
      if (r.type === 'button') return this.buttonValue(pad, r.index) > 0.5;
      return (pad.axes[r.index] ?? 0) * r.dir! > 0.5;
    });
  }
}

/**
 * Picks the pad to use and sticks with it: the pad whose input last changed (a
 * button or a stick moved), so a second pad that never sends anything (a dead
 * or ghost device in an earlier slot, or one with a stuck stick) cannot take
 * over from the one in the player's hands. Before any pad has been used, or
 * when the used one goes away: the first connected pad with the standard
 * mapping, else the first connected one.
 */
export class PadPicker {
  /** Last frame's held inputs per slot, to see which pad changed. */
  private readonly seen = new Map<number, string>();
  private used: number | undefined;

  pick<T extends PadState & { mapping?: string }>(pads: readonly (T | null)[]): T | undefined {
    pads.forEach((p, i) => {
      if (!p?.connected) {
        this.seen.delete(i);
        return;
      }
      const now = padInputsDown(p).join(' ');
      const before = this.seen.get(i);
      // a pad's first sight does not count: a stuck stick would otherwise claim it
      if (before !== undefined && before !== now && now !== '') this.used = i;
      this.seen.set(i, now);
    });
    const used = this.used === undefined ? undefined : pads[this.used];
    if (used?.connected) return used;
    this.used = undefined;
    const connected = pads.filter((p): p is T => !!p && p.connected);
    return connected.find((p) => p.mapping === 'standard') ?? connected[0];
  }
}

const sharedPicker = new PadPicker();

/** The pad to use among `pads` (see `PadPicker`); the viewer's screens share one picker. */
export function choosePad<T extends PadState & { mapping?: string }>(pads: readonly (T | null)[], picker = sharedPicker): T | undefined {
  return picker.pick(pads);
}

export const buttonsDown = (pad: PadState): number[] => pad.buttons.flatMap((b, i) => (b.pressed ? [i] : []));

/**
 * The gamepad of one person in a split screen: always the one they joined with. When it is gone, the person waits
 * (`waiting`) until somebody presses a button on a gamepad that nobody else has: the same one again, in this slot or in
 * another one, or a new one.
 */
export class FixedPad {
  waiting = false;
  index: number;
  private id: string;
  /** While waiting: the buttons that were down on each gamepad (a stuck one does not count as a press). */
  private readonly seen = new Map<number, number[]>();

  constructor(index: number, id: string) {
    this.index = index;
    this.id = id;
  }

  /** `taken`: the slots of the others. */
  pick<T extends PadState & { id?: string }>(pads: readonly (T | null)[], taken: readonly number[] = []): T | undefined {
    if (!this.waiting) {
      const own = pads[this.index];
      // (the browser can give the slot to another gamepad)
      if (own?.connected && own.id === this.id) return own;
      this.waiting = true;
      this.seen.clear();
      pads.forEach((p, i) => p?.connected && this.seen.set(i, buttonsDown(p)));
      return undefined;
    }
    let found: number | undefined;
    pads.forEach((p, i) => {
      if (!p?.connected) {
        this.seen.delete(i);
        return;
      }
      // the first sight of a gamepad counts: browsers show one only when a button is pressed
      const before = this.seen.get(i) ?? [];
      const now = buttonsDown(p);
      this.seen.set(i, now);
      if (found === undefined && !taken.includes(i) && now.some((b) => !before.includes(b))) found = i;
    });
    if (found === undefined) return undefined;
    const pad = pads[found]!;
    this.index = found;
    this.id = pad.id ?? '';
    this.waiting = false;
    return pad;
  }
}

interface Rumble {
  playEffect?(type: string, params: { duration: number; strongMagnitude: number; weakMagnitude: number; startDelay?: number }): Promise<unknown>;
}

/** Polls the browser's gamepads once per frame and feeds the mapper; actions go to `onAction`. */
/** A stick pushed this far is in use: more than one that does not stand quite in its middle. */
const USED_STICK = 0.4;
/** Whether a button is down or a stick pushed. */
export const inUse = (pad: PadState): boolean => pad.buttons.some((b) => b.pressed) || pad.axes.slice(0, 4).some((a) => Math.abs(a) > USED_STICK);

/** A stick that moved this far is touched: a pad that lies still trembles less. One pushed as far as `HELD` is held by a hand. */
const MOVED = 0.1;
const HELD = 0.7;

export class GamepadInput {
  readonly mapper: PadMapper;
  intent: PadIntent = NO_PAD_INTENT;
  /** When a button was last down or a stick pushed (`usesPad` in game-seat.ts). */
  usedAt = 0;
  /** When it was last touched at all: a button, or a stick that moves the person or the view. One that only drifts does not count. */
  activeAt = 0;
  /** Where the sticks were then. */
  private readonly sticks = [0, 0, 0, 0];
  /** The pad's name, while one is active. */
  name = '';
  private readonly onAction: (a: Action) => void;
  private pad: (PadState & { id?: string; mapping?: string; vibrationActuator?: Rumble | null }) | undefined;
  private source: InputSource['kind'] = 'any';
  /** The person's own gamepad, with the source `pad`. */
  private fixed: FixedPad | undefined;
  /** The source is new: the next frame only looks what is down. */
  private fresh = false;

  constructor(onAction: (a: Action) => void, options: Partial<PadOptions> = {}, bindings?: Bindings) {
    this.onAction = onAction;
    this.mapper = new PadMapper(options, bindings);
  }

  /** Which gamepad is the person's from now on. What is down on it waits for a new press. */
  use(source: InputSource): void {
    this.source = source.kind;
    this.fixed = source.kind === 'pad' ? new FixedPad(source.index, source.id) : undefined;
    this.fresh = true;
  }

  /** The slot of the person's own gamepad: nobody else may take it. */
  get slot(): number | undefined {
    return this.fixed && !this.fixed.waiting ? this.fixed.index : undefined;
  }

  /** The person's own gamepad is gone; a button on it, or on a free one, brings it back. */
  get waiting(): boolean {
    return !!this.fixed?.waiting;
  }

  /** The connected pad's state this frame, active or not (the settings page shows it). */
  get raw(): (PadState & { id?: string; mapping?: string }) | undefined {
    return this.pad;
  }

  get active(): boolean {
    return this.mapper.active;
  }

  /** Reads the pads; returns what changed (activated / lost) for a note on the overlay. `silent`: track the pad but act on nothing (the settings page is open). `taken`: the slots of the other people. */
  poll(mode: PadMode, silent = false, layer?: Layer, taken: readonly number[] = []): Pick<PadFrame, 'activated' | 'lost'> {
    let pads: readonly (Gamepad | null)[] = [];
    try {
      pads = navigator.getGamepads?.() ?? [];
    } catch {
      pads = []; // blocked by a permissions policy: no pad
    }
    const { fixed, waiting: waited } = this;
    const states = pads as readonly ((PadState & { mapping?: string; id?: string }) | null)[];
    this.pad = fixed ? fixed.pick(states, taken) : this.source === 'any' ? choosePad(states) : undefined;
    const fresh = this.fresh || (waited && !this.waiting);
    this.fresh = false;
    // the person pressed a button to get this gamepad: it is in use
    const joined = fresh && !!fixed && !!this.pad;
    if (joined) this.mapper.active = true;
    if (this.pad && (joined || inUse(this.pad))) this.usedAt = performance.now();
    if (this.pad && (joined || this.touched(this.pad))) this.activeAt = performance.now();
    const frame = this.mapper.update(this.pad, mode, performance.now(), silent || fresh, layer);
    this.intent = frame.intent;
    this.name = this.mapper.active ? (this.pad?.id ?? t('bindings.pad.gamepad')) : '';
    for (const a of frame.actions) this.onAction(a);
    return { activated: frame.activated || joined, lost: fixed ? this.waiting && !waited : frame.lost && !fresh };
  }

  private touched({ axes, buttons }: PadState): boolean {
    let touched = buttons.some((b) => b.pressed);
    for (const i of [0, 2]) {
      const [x = 0, y = 0] = [axes[i], axes[i + 1]];
      const [wasX, wasY] = [this.sticks[i]!, this.sticks[i + 1]!];
      const far = Math.hypot(x, y);
      if (far > HELD) touched = true;
      if (Math.hypot(x - wasX, y - wasY) <= MOVED) continue;
      this.sticks[i] = x;
      this.sticks[i + 1] = y;
      // (also when it is let go)
      if (Math.max(far, Math.hypot(wasX, wasY)) > this.mapper.options.deadZone) touched = true;
    }
    return touched;
  }

  /** A short rumble (strengths 0…1), where the pad and browser support it; fails silently otherwise. */
  rumble(strong: number, weak: number, ms: number): void {
    if (!this.mapper.active) return;
    try {
      void this.pad?.vibrationActuator?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: Math.min(1, strong), weakMagnitude: Math.min(1, weak) })?.catch(() => undefined);
    } catch {
      // no rumble here
    }
  }
}
