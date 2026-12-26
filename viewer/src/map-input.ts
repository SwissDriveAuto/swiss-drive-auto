/** What one person does on their own map (half-map.ts), from their gamepad or their keys. No page here, tested under `node:test`. */
import { buttonsDown, type PadState } from './gamepad.ts';
import type { DesktopInput } from './input.ts';

export type MapPress = 'pick' | 'clear' | 'centre' | 'teleport' | 'close';

export interface MapMove {
  /** To the right and down, −1 to 1. */
  x: number;
  y: number;
  /** Nearer, −1 to 1. */
  nearer: number;
  presses: MapPress[];
}

const clamp = (v: number): number => Math.max(-1, Math.min(1, v));
const DEAD = 0.18;
const stick = (v: number | undefined): number => (v === undefined || Math.abs(v) < DEAD ? 0 : (v - Math.sign(v) * DEAD) / (1 - DEAD));

/** The buttons of the large map: A chooses, X clears, Y centres, B and View close. */
const BUTTONS: readonly (readonly [number, MapPress])[] = [[0, 'pick'], [2, 'clear'], [3, 'centre'], [1, 'close'], [8, 'close']];

export class MapInput {
  /** The buttons, and the key that chooses, that are down: each acts once. */
  private down = new Set<number>();
  private key = true;

  /** What is down now must be let go before it acts: the map opened, or something else had the input. */
  wait(pad: PadState | undefined): void {
    this.down = new Set(pad ? buttonsDown(pad) : []);
    this.key = true;
  }

  /** `teleport` and `close`: the buttons that the person set for these. */
  pad(pad: PadState, teleport: number | undefined, close: readonly number[]): MapMove {
    const now = new Set(buttonsDown(pad));
    const presses = [...BUTTONS, ...(teleport === undefined ? [] : [[teleport, 'teleport'] as const]), ...close.map((b) => [b, 'close'] as const)].filter(([b]) => now.has(b) && !this.down.has(b)).map(([, press]) => press);
    this.down = now;
    const nearer = (pad.buttons[7]?.value ?? 0) - (pad.buttons[6]?.value ?? 0) - stick(pad.axes[3]);
    return { x: stick(pad.axes[0]), y: stick(pad.axes[1]), nearer: Math.abs(nearer) > 0.05 ? clamp(nearer) : 0, presses: [...new Set(presses)] };
  }

  /** The keys that drive move the map, those that lean zoom, the handbrake chooses. (The other keys come as actions.) */
  keys(d: Pick<DesktopInput, 'value' | 'held'>): MapMove {
    const held = d.held('handbrake');
    const presses: MapPress[] = held && !this.key ? ['pick'] : [];
    this.key = held;
    return { x: clamp(d.value('steer')), y: -clamp(d.value('throttle')), nearer: clamp(d.value('lean')), presses };
  }
}
