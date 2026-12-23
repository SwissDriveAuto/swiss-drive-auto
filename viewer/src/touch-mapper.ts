/**
 * What the fingers on the touch controls mean (pure, no DOM; touch-controls.ts feeds it): the same intents as a gamepad
 * gives (gamepad.ts `PadIntent`), so walking, the vehicles and the races know no difference. It does not go through the
 * gamepad's bindings: the controls on the screen say what they do, whatever the player set for a real pad.
 *
 * Each finger belongs to the control it was put on, until it is lifted: a pedal stays down when the finger slides off it.
 */
import { DEFAULT_PAD, NO_PAD_INTENT, shapeStick, type PadIntent } from './gamepad.ts';

/** The controls that are held; the buttons act once (touch-controls.ts). */
export type TouchControl = 'stick' | 'throttle' | 'brake' | 'handbrake';
/** What the player does: on a train there is only the way out. */
export type TouchMode = 'walk' | 'fly' | 'drive' | 'ride';

/** The finger this far from the stick's middle (in radii of the stick) runs. */
const RUN_AT = 1.3;

export class TouchMapper {
  private readonly fingers = new Map<number, TouchControl>();
  /** The stick's finger from its middle, in radii: x right, y up. */
  private at = { x: 0, y: 0 };

  /** A finger is put on a control; false when it does nothing there (the stick follows its first finger only). */
  press(finger: number, control: TouchControl): boolean {
    if (control === 'stick' && this.held('stick')) return false;
    this.fingers.set(finger, control);
    return true;
  }

  /** The stick's finger moved to (x, y), in radii from the middle, y up; false for every other finger. */
  move(finger: number, x: number, y: number): boolean {
    if (this.fingers.get(finger) !== 'stick') return false;
    this.at = { x, y };
    return true;
  }

  /** A finger is lifted, or the browser took it away. */
  release(finger: number): void {
    if (this.fingers.get(finger) === 'stick') this.at = { x: 0, y: 0 };
    this.fingers.delete(finger);
  }

  /** Lets go of everything: a finger that is still down does nothing until it is put down again. */
  releaseAll(): void {
    this.fingers.clear();
    this.at = { x: 0, y: 0 };
  }

  held(control: TouchControl): boolean {
    for (const c of this.fingers.values()) if (c === control) return true;
    return false;
  }

  /** Where to draw the knob, in radii from the middle, y up: the finger's place, at most on the rim. */
  get knob(): { x: number; y: number } {
    const f = 1 / Math.max(1, Math.hypot(this.at.x, this.at.y));
    return { x: this.at.x * f, y: this.at.y * f };
  }

  /** What the fingers want in `mode`. */
  intent(mode: TouchMode): PadIntent {
    if (!this.fingers.size || mode === 'ride') return NO_PAD_INTENT;
    const { deadZone, moveCurve } = DEFAULT_PAD;
    if (mode === 'drive')
      return {
        ...NO_PAD_INTENT,
        // only left and right count: a thumb that also slips up steers as much
        steer: shapeStick(this.at.x, 0, deadZone, moveCurve).x,
        throttle: Number(this.held('throttle')) - Number(this.held('brake')),
        handbrake: this.held('handbrake'),
      };
    return { ...NO_PAD_INTENT, move: shapeStick(this.at.x, this.at.y, deadZone, moveCurve), fast: mode === 'walk' && Math.hypot(this.at.x, this.at.y) > RUN_AT };
  }
}

const sum = (a: number, b: number): number => Math.max(-1, Math.min(1, a + b));

/** The gamepad's intent and the touch controls' as one. */
export function addTouch(pad: PadIntent, touch: PadIntent): PadIntent {
  if (touch === NO_PAD_INTENT) return pad;
  return {
    ...pad,
    move: { x: sum(pad.move.x, touch.move.x), y: sum(pad.move.y, touch.move.y) },
    fast: pad.fast || touch.fast,
    throttle: sum(pad.throttle, touch.throttle),
    steer: sum(pad.steer, touch.steer),
    handbrake: pad.handbrake || touch.handbrake,
  };
}

interface Point {
  x: number;
  y: number;
}

/** Two fingers on the map went from a and b to a1 and b1: the move of their middle, the new middle, and how much the map zooms out (< 1: in). */
export function pinch(a: Point, b: Point, a1: Point, b1: Point): { dx: number; dy: number; x: number; y: number; factor: number } {
  const x = (a1.x + b1.x) / 2;
  const y = (a1.y + b1.y) / 2;
  // two fingers in one place have no distance to compare
  const factor = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)) / Math.max(1, Math.hypot(b1.x - a1.x, b1.y - a1.y));
  return { dx: x - (a.x + b.x) / 2, dy: y - (a.y + b.y) / 2, x, y, factor };
}
