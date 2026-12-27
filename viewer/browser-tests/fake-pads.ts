/** Gamepads that only a test has. */
import type { Game } from './game.ts';

interface FakePad {
  axes: number[];
  buttons: { pressed: boolean; touched: boolean; value: number }[];
}
type PadWindow = Window & { fakePads: (FakePad | null)[] };

export const BUTTON = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, rt: 7, start: 9, rightStick: 11, up: 12, down: 13, left: 14, right: 15 } as const;

/** Gamepads that only this test has: `plug` puts one into a slot. */
export async function pads(game: Game): Promise<void> {
  await game.page.addInitScript(() => {
    const w = window as unknown as PadWindow;
    w.fakePads = [null, null, null, null];
    navigator.getGamepads = () => w.fakePads as unknown as Gamepad[];
  });
}
export const plug = (game: Game, slot: number): Promise<void> =>
  game.page.evaluate((index) => {
    (window as unknown as PadWindow).fakePads[index] = { id: `Pad ${index + 1}`, index, connected: true, mapping: 'standard', timestamp: 1, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })) } as unknown as FakePad;
  }, slot);
export const unplug = (game: Game, slot: number): Promise<void> => game.page.evaluate((i) => void ((window as unknown as PadWindow).fakePads[i] = null), slot);
export const hold = (game: Game, slot: number, button: number, value: number): Promise<void> =>
  game.page.evaluate(([i, b, v]) => void ((window as unknown as PadWindow).fakePads[i!]!.buttons[b!] = { pressed: v! > 0, touched: v! > 0, value: v! }), [slot, button, value]);
export const stick = (game: Game, slot: number, x: number): Promise<void> => game.page.evaluate(([i, v]) => void ((window as unknown as PadWindow).fakePads[i!]!.axes[0] = v!), [slot, x]);
/** Two frames with the button and two without it. */
export async function tap(game: Game, slot: number, button: number): Promise<void> {
  const frames = () => game.page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await hold(game, slot, button, 1);
  await frames();
  await hold(game, slot, button, 0);
  await frames();
}
/** The button "Start" of the dialog before the split screen: up to it, then A. */
export async function pressStart(game: Game, slot: number): Promise<void> {
  await tap(game, slot, BUTTON.up);
  await tap(game, slot, BUTTON.a);
}
