/**
 * ONLY FOR THE TEST OF THE LITTLE HILL, NOT FOR THE MERGE: five strengths to compare in the game. `&hill=1` to `5` in the address,
 * and the keys 1 to 5 while driving.
 *
 * To take it out: write the numbers of the chosen strength into `JUMP_HILL` (jump-hill.ts), delete this file and its lines in game.ts and
 * jump-hill.test.ts (both marked "hill tryout").
 */
import { JUMP_HILL } from './jump-hill.ts';

type Strength = Record<'boost' | 'boostAtSpeed' | 'angle' | 'angleFast' | 'jumpHeight', number>;

/** What `JUMP_HILL` says about each of these numbers holds here too. */
export const STRENGTHS: readonly (Strength & { name: string })[] = [
  { name: 'strong', boost: 50, boostAtSpeed: 30, angle: 20, angleFast: 15, jumpHeight: 3.4 },
  { name: 'very strong', boost: 62, boostAtSpeed: 35, angle: 23, angleFast: 18, jumpHeight: 5 },
  { name: 'crazy', boost: 75, boostAtSpeed: 40, angle: 27, angleFast: 22, jumpHeight: 8 },
  { name: 'huge', boost: 90, boostAtSpeed: 50, angle: 32, angleFast: 28, jumpHeight: 14 },
  { name: 'insane', boost: 110, boostAtSpeed: 60, angle: 38, angleFast: 33, jumpHeight: 30 },
];

let used = 2;
/** Which one it is, for a note. */
export const strengthNote = (): string => `Hill ${used}: ${STRENGTHS[used - 1]!.name}`;
/** Every hill, also one that stands already, has strength `n` (1 to 5) from now on. */
export function useStrength(n: number): void {
  used = n;
  const { name: _, ...numbers } = STRENGTHS[n - 1]!;
  Object.assign(JUMP_HILL, numbers);
}

/** The address and the keys; `driving`: whether the keys count now (on foot they are the levels of the house). */
export function tryStrengths(driving: () => boolean, say: (text: string) => void, signal: AbortSignal): void {
  const asked = Number(new URLSearchParams(location.search).get('hill'));
  if (STRENGTHS[asked - 1]) useStrength(asked);
  addEventListener(
    'keydown',
    (e) => {
      const n = Number(/^(?:Digit|Numpad)([1-5])$/.exec(e.code)?.[1]);
      if (!n || e.repeat || e.ctrlKey || e.altKey || e.metaKey || !driving() || (e.target instanceof HTMLElement && e.target.matches('input, textarea, select'))) return;
      useStrength(n);
      say(strengthNote());
    },
    { signal },
  );
}
