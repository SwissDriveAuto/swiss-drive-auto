/** Desktop keyboard and mouse, and Quest controller sticks and buttons. */

import { actionSpec, defaultBindings, keyActions, keyHeld, keyValue, placeTakesKey, type Action, type ActionId, type Bindings, type Layer, type Mode } from './bindings.ts';

export type { Action } from './bindings.ts';

/** Mouse look, radians per pixel at the default speed. */
export const MOUSE_SENSITIVITY = 0.0022;
/** A finger's way over a small screen is short: it turns the view this much more than the mouse. */
const TOUCH_LOOK = 2.2;

export class DesktopInput {
  readonly keys = new Set<string>();
  yaw = 0;
  pitch = 0;
  sensitivity = MOUSE_SENSITIVITY;
  /** Moving the mouse up looks down. */
  invertY = false;
  /** The bindings in use (replace them to re-map). */
  bindings: Bindings = defaultBindings();
  /** What the viewer is doing (which actions a shared key triggers). */
  mode: Mode = 'walk';
  /** The tool that is on: its keys win (see `keyActions`). */
  layer: Layer | undefined;
  private paused = false;
  /** The pointer that looks around, the last one put on the picture (several fingers may be on it). */
  private drag: { x: number; y: number; id: number; touch: boolean } | null = null;
  private readonly onAction: (a: Action) => void;
  /** Aborted by `dispose`: removes the window listeners. */
  private readonly listening = new AbortController();

  constructor(canvas: HTMLCanvasElement, onAction: (a: Action) => void) {
    this.onAction = onAction;
    const { signal } = this.listening;
    const look = (dx: number, dy: number): void => {
      this.yaw -= dx * this.sensitivity;
      this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch - (this.invertY ? -dy : dy) * this.sensitivity));
    };
    // Hold a mouse button and drag to look. This works everywhere, including remote
    // desktops where pointer lock reports no movement. L toggles pointer lock for
    // looking without holding a button.
    canvas.addEventListener('pointerdown', (e) => {
      if (this.paused) return;
      if (document.pointerLockElement === canvas) return;
      this.drag = { x: e.clientX, y: e.clientY, id: e.pointerId, touch: e.pointerType === 'touch' };
      canvas.setPointerCapture?.(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (this.paused) return;
      if (document.pointerLockElement === canvas) {
        look(e.movementX, e.movementY);
      } else if (this.drag?.id === e.pointerId) {
        const f = this.drag.touch ? TOUCH_LOOK : 1;
        look((e.clientX - this.drag.x) * f, (e.clientY - this.drag.y) * f);
        this.drag = { ...this.drag, x: e.clientX, y: e.clientY };
      }
    });
    const endDrag = (e: PointerEvent): void => {
      if (this.drag?.id === e.pointerId) this.drag = null;
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => {
      if (this.paused) return;
      // typing in a field of a panel (the race designer's numbers)
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
      // a key still down since a pause (or since the window lost the focus) waits for a new press
      if (e.repeat && !this.keys.has(e.code)) return;
      this.keys.add(e.code);
      // Ctrl, Alt and system-key combinations stay the browser's (Ctrl+R reloads, it does not hide the roof)
      if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
      const actions = keyActions(this.bindings, e.code, this.mode, this.layer);
      if (actions.length) e.preventDefault();
      for (const action of actions) {
        if (action !== 'mouse-lock') this.onAction(action);
        else if (document.pointerLockElement === canvas) document.exitPointerLock();
        else void canvas.requestPointerLock?.()?.catch?.(() => undefined);
      }
    }, { signal });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code), { signal });
    window.addEventListener('blur', () => this.keys.clear(), { signal });
  }

  /** Stops listening to the keyboard (the canvas listeners go with the canvas). */
  dispose(): void {
    this.listening.abort();
  }

  /** Lets go of a finger that looks around (the page was hidden, …); the mouse keeps its drag. */
  endTouch(): void {
    if (this.drag?.touch) this.drag = null;
  }

  /** Whether a mouse button is held, or a finger is down, to look around. */
  get dragging(): boolean {
    return this.drag !== null;
  }

  /** Tilt the view up (positive) or down by an angle in radians, within the look limits. */
  tilt(angle: number): void {
    this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch + angle));
  }

  /** An axis action from the keys held: −2…2 (two keys each way), see `keyValue`. */
  value(id: ActionId): number {
    const { keys, bindings } = this;
    // the tool that places the house takes its keys from the player's own movement
    const down = this.layer === 'place' && actionSpec(id).group !== 'place' ? new Set([...keys].filter((k) => !placeTakesKey(bindings, k))) : keys;
    return keyValue(bindings, id, down);
  }

  /** Whether a key of a held action is down. */
  held(id: ActionId): boolean {
    return keyHeld(this.bindings, id, this.keys);
  }

  /** While paused (the settings page is open, a host holds the input) keys and the mouse do nothing, and nothing stays held. */
  setPaused(paused: boolean): void {
    this.paused = paused;
    this.keys.clear();
    this.drag = null;
  }
}

/** Per-frame state of the two Quest controllers; button presses are edge-detected. */
export class XrInput {
  move = { x: 0, y: 0 };
  turn = 0;
  private readonly pressed = new Map<string, boolean>();
  private readonly onAction: (a: Action) => void;
  private silent = false;
  deadZone = 0.15;

  constructor(onAction: (a: Action) => void) {
    this.onAction = onAction;
  }

  /** `silent` (a host holds the input): the controllers are tracked, and nothing moves or acts. */
  update(session: XRSession, silent = false): void {
    this.silent = silent;
    this.move = { x: 0, y: 0 };
    this.turn = 0;
    for (const source of session.inputSources) {
      const gp = source.gamepad;
      if (!gp) continue;
      // xr-standard mapping: axes 2/3 = thumbstick; buttons 4/5 = A/B (right) or X/Y (left)
      const x = gp.axes[2] ?? 0;
      const y = gp.axes[3] ?? 0;
      if (source.handedness === 'left') {
        this.move = { x: Math.abs(x) > this.deadZone ? x : 0, y: Math.abs(y) > this.deadZone ? y : 0 };
        this.edge('left-4', gp.buttons[4]?.pressed, 'roof');
        this.edge('left-5', gp.buttons[5]?.pressed, 'level-up');
      } else if (source.handedness === 'right') {
        this.turn = x;
        this.edge('right-4', gp.buttons[4]?.pressed, 'measure');
        this.edge('right-5', gp.buttons[5]?.pressed, 'hud');
      }
    }
    if (silent) {
      this.move = { x: 0, y: 0 };
      this.turn = 0;
    }
  }

  private edge(id: string, down: boolean | undefined, action: Action): void {
    const was = this.pressed.get(id) ?? false;
    if (down && !was && !this.silent) this.onAction(action);
    this.pressed.set(id, !!down);
  }
}

/** Snap turn with hysteresis: one turn per stick flick. */
export class SnapTurn {
  private armed = true;
  readonly angle: number;

  constructor(angleDeg = 30) {
    this.angle = (angleDeg * Math.PI) / 180;
  }

  /** Returns the rotation to apply now (radians, counter-clockwise from above) for stick value `x`. */
  update(x: number): number {
    if (this.armed && Math.abs(x) > 0.7) {
      this.armed = false;
      return x > 0 ? -this.angle : this.angle;
    }
    if (Math.abs(x) < 0.3) this.armed = true;
    return 0;
  }
}
