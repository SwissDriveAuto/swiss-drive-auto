/** Desktop keyboard and mouse, and Quest controller sticks and buttons. */

export type Action = 'fly' | 'drive' | 'drive-view' | 'drive-reset' | 'drive-run' | 'roof' | 'colours' | 'roads' | 'buildings' | 'measure' | 'help' | 'level-up' | 'level-down' | 'stairs' | 'jump' | 'hud' | 'quality' | `level-${number}`;

const KEY_ACTIONS: Record<string, Action> = {
  KeyF: 'fly',
  KeyR: 'roof',
  KeyC: 'colours',
  KeyP: 'measure',
  KeyH: 'help',
  KeyG: 'stairs',
  KeyT: 'roads',
  KeyB: 'buildings',
  KeyV: 'drive',
  KeyX: 'drive-view',
  KeyU: 'drive-reset',
  KeyN: 'drive-run',
  KeyO: 'quality',
  PageUp: 'level-up',
  PageDown: 'level-down',
};

export class DesktopInput {
  readonly keys = new Set<string>();
  yaw = 0;
  pitch = 0;
  sensitivity = 0.0022;
  private drag: { x: number; y: number } | null = null;
  private readonly onAction: (a: Action) => void;

  constructor(canvas: HTMLCanvasElement, onAction: (a: Action) => void) {
    this.onAction = onAction;
    const look = (dx: number, dy: number): void => {
      this.yaw -= dx * this.sensitivity;
      this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch - dy * this.sensitivity));
    };
    // Hold a mouse button and drag to look. This works everywhere, including remote
    // desktops where pointer lock reports no movement. L toggles pointer lock for
    // looking without holding a button.
    canvas.addEventListener('pointerdown', (e) => {
      if (document.pointerLockElement === canvas) return;
      this.drag = { x: e.clientX, y: e.clientY };
      canvas.setPointerCapture?.(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (document.pointerLockElement === canvas) {
        look(e.movementX, e.movementY);
      } else if (this.drag) {
        look(e.clientX - this.drag.x, e.clientY - this.drag.y);
        this.drag = { x: e.clientX, y: e.clientY };
      }
    });
    const endDrag = (): void => {
      this.drag = null;
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'KeyL' || e.repeat) return;
      if (document.pointerLockElement === canvas) document.exitPointerLock();
      else void canvas.requestPointerLock?.()?.catch?.(() => undefined);
    });
    window.addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (e.repeat) return;
      const digit = /^Digit([1-9])$/.exec(e.code);
      const action = digit ? (`level-${Number(digit[1]) - 1}` as Action) : e.code === 'Space' ? 'jump' : KEY_ACTIONS[e.code];
      if (action) {
        e.preventDefault();
        this.onAction(action);
      }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  /** Whether a mouse button is held to look around. */
  get dragging(): boolean {
    return this.drag !== null;
  }

  /** Tilt the view up (positive) or down by an angle in radians, within the look limits. */
  tilt(angle: number): void {
    this.pitch = Math.max(-1.5, Math.min(1.5, this.pitch + angle));
  }

  axis(neg: string, pos: string): number {
    return (this.keys.has(pos) ? 1 : 0) - (this.keys.has(neg) ? 1 : 0);
  }
}

/** Per-frame state of the two Quest controllers; button presses are edge-detected. */
export class XrInput {
  move = { x: 0, y: 0 };
  turn = 0;
  private readonly pressed = new Map<string, boolean>();
  private readonly onAction: (a: Action) => void;
  deadZone = 0.15;

  constructor(onAction: (a: Action) => void) {
    this.onAction = onAction;
  }

  update(session: XRSession): void {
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
  }

  private edge(id: string, down: boolean | undefined, action: Action): void {
    const was = this.pressed.get(id) ?? false;
    if (down && !was) this.onAction(action);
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
