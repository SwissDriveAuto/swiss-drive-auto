/**
 * Race names (pure): unique per player, compared trimmed and without case; a
 * name already taken gets the next free number ("Bern – Thun 1", "Bern – Thun 2").
 * A new race left unnamed is named after the town of its start, plus the
 * finish's town when a sprint ends in another one ("Bern – Thun").
 */
import { LIMITS } from './race-model.ts';

const key = (s: string) => s.trim().toLocaleLowerCase();

/** `name` made unique among `taken` (other races' names): itself when free, else the base with the next free number. */
export function uniqueName(name: string, taken: Iterable<string>): string {
  const n = name.trim().slice(0, LIMITS.name);
  const used = new Set([...taken].map(key));
  if (!used.has(key(n))) return n;
  // "X 1" taken: the next is "X 2", not "X 1 1"
  const base = n.replace(/ \d+$/, '');
  for (let i = 1; ; i++) {
    const suffix = ` ${i}`;
    const candidate = base.slice(0, LIMITS.name - suffix.length) + suffix;
    if (!used.has(key(candidate))) return candidate;
  }
}

/** The automatic name: the start's town, with the finish's town after a dash when it differs; '' without a start town. */
export function autoRaceName(startTown: string, finishTown = ''): string {
  const a = startTown.trim();
  const b = finishTown.trim();
  if (!a) return '';
  return b && key(b) !== key(a) ? `${a} – ${b}` : a;
}

/** Whether `name` is the placeholder of a race not named yet ("New race", "New race 2"). */
export function isPlaceholderName(name: string, placeholder: string): boolean {
  return key(name.replace(/ \d+$/, '')) === key(placeholder);
}
