/**
 * Gamepad on the desktop (browser Gamepad API, "standard" mapping: Xbox,
 * PlayStation and similar pads), alongside the keyboard and mouse. Nothing
 * to configure: a pad becomes active when one of its buttons is pressed
 * (browsers only show a pad to the page after that) or a stick is pushed.
 *
 * `PadMapper` is pure: it turns one pad state per frame into the same
 * intents the keyboard gives (move, look, run, climb; throttle, steer,
 * handbrake) and edge-detected actions, so tests feed it synthetic states.
 * `GamepadInput` polls `navigator.getGamepads()` and plays rumble effects
 * where the browser supports them. The button layout is in viewer/README.md.
 */
import type { Action } from './input.ts';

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
export type PadMode = 'walk' | 'fly' | 'drive';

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
}

export const NO_PAD_INTENT: PadIntent = Object.freeze({ move: { x: 0, y: 0 }, look: { x: 0, y: 0 }, fast: false, climb: 0, throttle: 0, steer: 0, handbrake: false }) as PadIntent;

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
}

export const DEFAULT_PAD: PadOptions = { deadZone: 0.15, moveCurve: 1.5, lookCurve: 2, triggerDeadZone: 0.05, invertY: false };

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

/** Edge-triggered buttons per mode. */
const ACTIONS: Record<PadMode, Partial<Record<number, Action>>> = {
  walk: { [BUTTON.south]: 'jump', [BUTTON.west]: 'fly', [BUTTON.north]: 'drive', [BUTTON.start]: 'help', [BUTTON.up]: 'level-up', [BUTTON.down]: 'level-down', [BUTTON.left]: 'roof', [BUTTON.right]: 'stairs', [BUTTON.r3]: 'quality' },
  fly: { [BUTTON.west]: 'fly', [BUTTON.north]: 'drive', [BUTTON.start]: 'help', [BUTTON.up]: 'level-up', [BUTTON.down]: 'level-down', [BUTTON.left]: 'roof', [BUTTON.right]: 'stairs', [BUTTON.r3]: 'quality' },
  drive: { [BUTTON.north]: 'drive', [BUTTON.east]: 'drive-view', [BUTTON.west]: 'drive-reset', [BUTTON.back]: 'drive-run', [BUTTON.start]: 'help', [BUTTON.r3]: 'quality' },
};

export interface PadFrame {
  intent: PadIntent;
  /** Actions of the buttons pressed since the last frame. */
  actions: Action[];
  /** The pad became active this frame (first button press or stick push). */
  activated: boolean;
  /** The active pad disconnected this frame. */
  lost: boolean;
}

export class PadMapper {
  readonly options: PadOptions;
  /** Whether a pad is connected and has been used. */
  active = false;
  private readonly held = new Set<number>();
  private sprint = false;

  constructor(options: Partial<PadOptions> = {}) {
    this.options = { ...DEFAULT_PAD, ...options };
  }

  /** One frame: `pad` is the current state (undefined when none is connected). */
  update(pad: PadState | undefined, mode: PadMode): PadFrame {
    const o = this.options;
    if (!pad || !pad.connected) {
      // nothing stays held: a pad pulled out mid-input leaves no stuck throttle or button
      const lost = this.active;
      this.active = false;
      this.held.clear();
      this.sprint = false;
      return { intent: NO_PAD_INTENT, actions: [], activated: false, lost };
    }
    const button = (i: number) => pad.buttons[i]?.pressed ?? false;
    const value = (i: number) => pad.buttons[i]?.value ?? (button(i) ? 1 : 0);
    const left = shapeStick(pad.axes[0] ?? 0, pad.axes[1] ?? 0, o.deadZone, o.moveCurve);
    const right = shapeStick(pad.axes[2] ?? 0, pad.axes[3] ?? 0, o.deadZone, o.lookCurve);
    let activated = false;
    if (!this.active && (pad.buttons.some((b) => b.pressed) || left.x || left.y || right.x || right.y)) {
      this.active = true;
      activated = true;
    }
    if (!this.active) return { intent: NO_PAD_INTENT, actions: [], activated: false, lost: false };

    const actions: Action[] = [];
    pad.buttons.forEach((_, i) => {
      const down = button(i);
      if (down && !this.held.has(i)) {
        // a button already held when the pad activates does nothing until it is pressed again
        if (!activated) {
          const a = ACTIONS[mode][i];
          if (a) actions.push(a);
          if (i === BUTTON.l3) this.sprint = mode === 'fly' ? !this.sprint : true;
        }
        this.held.add(i);
      } else if (!down) this.held.delete(i);
    });
    // walking sprint lasts while the stick is pushed
    if (mode !== 'fly' && !left.x && !left.y) this.sprint = false;
    const lt = shapeTrigger(value(BUTTON.lt), o.triggerDeadZone);
    const rt = shapeTrigger(value(BUTTON.rt), o.triggerDeadZone);
    const intent: PadIntent = {
      // the stick's y axis points down: forward is −y
      move: { x: left.x, y: -left.y },
      look: { x: right.x, y: o.invertY ? right.y : -right.y },
      fast: mode === 'walk' ? this.sprint || rt > 0.5 : mode === 'fly' && this.sprint,
      climb: mode === 'fly' ? Math.max(-1, Math.min(1, rt - lt + (button(BUTTON.rb) ? 1 : 0) - (button(BUTTON.lb) ? 1 : 0))) : 0,
      throttle: mode === 'drive' ? rt - lt : 0,
      steer: mode === 'drive' ? left.x : 0,
      handbrake: mode === 'drive' && button(BUTTON.south),
    };
    return { intent, actions, activated, lost: false };
  }
}

/** The pad to use among `pads`: the first connected one with the standard mapping, else the first connected one. */
export function choosePad<T extends PadState & { mapping?: string }>(pads: readonly (T | null)[]): T | undefined {
  const connected = pads.filter((p): p is T => !!p && p.connected);
  return connected.find((p) => p.mapping === 'standard') ?? connected[0];
}

interface Rumble {
  playEffect?(type: string, params: { duration: number; strongMagnitude: number; weakMagnitude: number; startDelay?: number }): Promise<unknown>;
}

/** Polls the browser's gamepads once per frame and feeds the mapper; actions go to `onAction`. */
export class GamepadInput {
  readonly mapper: PadMapper;
  intent: PadIntent = NO_PAD_INTENT;
  /** The pad's name, while one is active. */
  name = '';
  private readonly onAction: (a: Action) => void;
  private pad: (PadState & { id?: string; vibrationActuator?: Rumble | null }) | undefined;

  constructor(onAction: (a: Action) => void, options: Partial<PadOptions> = {}) {
    this.onAction = onAction;
    this.mapper = new PadMapper(options);
  }

  get active(): boolean {
    return this.mapper.active;
  }

  /** Reads the pads; returns what changed (activated / lost) for a note on the overlay. */
  poll(mode: PadMode): Pick<PadFrame, 'activated' | 'lost'> {
    let pads: readonly (Gamepad | null)[] = [];
    try {
      pads = navigator.getGamepads?.() ?? [];
    } catch {
      pads = []; // blocked by a permissions policy: no pad
    }
    this.pad = choosePad(pads as readonly ((PadState & { mapping?: string; id?: string }) | null)[]);
    const frame = this.mapper.update(this.pad, mode);
    this.intent = frame.intent;
    this.name = this.mapper.active ? (this.pad?.id ?? 'gamepad') : '';
    for (const a of frame.actions) this.onAction(a);
    return frame;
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
