/**
 * What one person at the screen plays with. One player has `any`: the keyboard with their own keys, and the gamepad that
 * was used last. In a split screen each person has a fixed source, so that nobody moves the vehicle of the other one.
 *
 * Two people can share a keyboard: each half is a fixed set of keys, by position, so they are the same on every layout
 * (`keyName` gives the letters of the layout). They have no Shift, Ctrl, Alt, Tab or system key: those make browser and
 * system commands out of the keys of the other person.
 */
import { ACTIONS, type ActionId, type Binding, type Bindings } from './bindings.ts';

export type KeyHalf = 'left' | 'right';

export type InputSource =
  | { readonly kind: 'any' }
  /** One gamepad: its slot in `navigator.getGamepads()`, and its `id`, since the slot can go to another gamepad. */
  | { readonly kind: 'pad'; readonly index: number; readonly id: string }
  /** The keyboard: `all` with the person's own keys, or a half of it. */
  | { readonly kind: 'keys'; readonly half: KeyHalf | 'all' };

export const ANY_INPUT: InputSource = { kind: 'any' };

/** The button of the gamepad that changes between the vehicle and the air on the split screen (R3): Y starts a race there, and L3 is faster in the air. */
export const FLY_BUTTON = 11;

/** Bindings with only these keys. */
function onlyKeys(own: Partial<Record<ActionId, Partial<Binding>>>): Bindings {
  return Object.fromEntries(ACTIONS.map(({ id }) => [id, { keys: [], neg: [], pad: [], ...own[id] }])) as unknown as Bindings;
}

/** The keys of each half of the keyboard. */
export const HALF_BINDINGS: Readonly<Record<KeyHalf, Bindings>> = {
  left: onlyKeys({
    throttle: { keys: ['KeyW'], neg: ['KeyS'] },
    steer: { keys: ['KeyD'], neg: ['KeyA'] },
    handbrake: { keys: ['Space'] },
    lean: { keys: ['KeyQ'], neg: ['KeyE'] },
    'drive-view': { keys: ['KeyX'] },
    'drive-reset': { keys: ['KeyR'] },
    'jump-hill': { keys: ['KeyG'] },
    'hill-strength': { keys: ['KeyT'] },
    vehicle: { keys: ['KeyF'] },
    'vehicle-look': { keys: ['KeyV'] },
    'drive-map': { keys: ['KeyC'] },
    // gets out of the vehicle to fly, and in again
    drive: { keys: ['Digit1'] },
    // in the air (never at the same time as the vehicle: some keys are in both)
    forward: { keys: ['KeyW'], neg: ['KeyS'] },
    turn: { keys: ['KeyD'], neg: ['KeyA'] },
    strafe: { keys: ['KeyE'], neg: ['KeyQ'] },
    climb: { keys: ['Space'], neg: ['KeyZ'] },
    look: { keys: ['KeyR'], neg: ['KeyF'] },
    run: { keys: ['KeyX'] },
    // on a train: stop and go on
    jump: { keys: ['Space'] },
  }),
  right: onlyKeys({
    throttle: { keys: ['ArrowUp'], neg: ['ArrowDown'] },
    steer: { keys: ['ArrowRight'], neg: ['ArrowLeft'] },
    // (Slash is the key left of the right Shift, on US and on ISO keyboards)
    handbrake: { keys: ['Slash', 'Numpad0'] },
    lean: { keys: ['Comma'], neg: ['Period'] },
    'drive-view': { keys: ['KeyL'] },
    'drive-reset': { keys: ['KeyP'] },
    'jump-hill': { keys: ['KeyK'] },
    'hill-strength': { keys: ['KeyI'] },
    vehicle: { keys: ['KeyO'] },
    'vehicle-look': { keys: ['KeyU'] },
    'drive-map': { keys: ['KeyM'] },
    drive: { keys: ['Digit0'] },
    forward: { keys: ['ArrowUp'], neg: ['ArrowDown'] },
    turn: { keys: ['ArrowRight'], neg: ['ArrowLeft'] },
    strafe: { keys: ['Period'], neg: ['Comma'] },
    // (one above the other)
    climb: { keys: ['Semicolon', 'Numpad1'], neg: ['Slash', 'Numpad0'] },
    look: { keys: ['KeyO'], neg: ['KeyL'] },
    run: { keys: ['KeyP'] },
    jump: { keys: ['Slash', 'Numpad0'] },
  }),
};

const codes = (b: Bindings): ReadonlySet<string> => new Set(Object.values(b).flatMap((x) => [...x.keys, ...x.neg]));
/** Every key (`KeyboardEvent.code`) of each half. */
export const HALF_KEYS: Readonly<Record<KeyHalf, ReadonlySet<string>>> = { left: codes(HALF_BINDINGS.left), right: codes(HALF_BINDINGS.right) };
