/** Why the name of a race cannot be public (race-name.ts), in the player's language. */
import { t } from './locale.ts';
import type { NameProblem } from './race-name.ts';

/** A sign that nobody sees is named by its number. */
const shown = (sign: string): string => (/^[\p{C}\p{Z}\p{M}]+$/u.test(sign) ? [...sign].map((c) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`).join(' ') : sign);

export function raceNameProblemText(problem: NameProblem): string {
  if (problem.code === 'sign') return t('races.name.sign', { sign: shown(problem.sign) });
  return t(`races.name.${problem.code}`);
}
