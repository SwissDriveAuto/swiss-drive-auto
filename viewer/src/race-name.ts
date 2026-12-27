/**
 * Which names a race may have when other players see it (pure, no DOM): letters of the country, digits and a few signs. A
 * host's server refuses a public race with `raceNameProblem`; the name field of the editor says it at once
 * (race-name-text.ts has the sentences). A race that only its player sees may have any name.
 */
import { countriesAt } from './country-at.ts';
import { lv95ToWgs84 } from '../../tools/lib/lv95.ts';
import type { RaceDoc } from './race-model.ts';

/** German, French, Italian and Romansh: neighbours share them, as places on both sides of a border have names in several. */
const ALPINE = 'àáâäæçèéêëìíîïòóôöœùúûüÿß';

/**
 * The letters of each country beside A–Z, small ones only. A new country is one line here, and then
 * `npm run blocks -- countries` for its border. With letters of another alphabet a word has either those or A–Z.
 */
export const COUNTRY_LETTERS = {
  CH: ALPINE,
  LI: ALPINE,
  IT: ALPINE,
  FR: ALPINE,
  DE: ALPINE,
  AT: ALPINE,
  PL: 'ąćęłńóśźż',
  LT: 'ąčęėįšųūž',
} as const;
export type Country = keyof typeof COUNTRY_LETTERS;

const SIGNS = "-_–()'’.,&+/:!?#°%";

/** Why a name cannot be public. `sign`: the first one that is not allowed; `empty`: no letter and no digit; `signs`: too many in a row; `mixed`: two alphabets in one word. */
export type NameProblem = { code: 'sign'; sign: string } | { code: 'empty' | 'signs' | 'address' | 'mixed' };

/** The name as it is checked and shown to others: accents in one character, one normal space between words, the usual dashes and apostrophe. */
export const tidyRaceName = (name: string): string =>
  name
    .normalize('NFC')
    .replace(/[\u2010\u2011\u2012\u2212]/g, '-')
    .replace(/[\u2014\u2015]/g, '–')
    .replace(/[\u2018\u02bc]/g, '’')
    .replace(/\p{Zs}+/gu, ' ')
    .trim();

/** Ends of web addresses with more than two letters; each country has one of two. */
const ENDINGS = 'com|net|org|info|biz|app|dev|xyz|site|online|shop|store|club|link|live|page|blog|web|swiss|top|vip|pro|games?';
/** Those that count after one letter or after digits, where others are abbreviations and units ("S.ta Maria", "12.km"). */
const SHORT_ENDINGS = `ch|li|it|fr|de|at|pl|lt|eu|uk|us|me|io|co|tv|ly|gg|cc|ws|ai|${ENDINGS}`;
const ADDRESS = new RegExp(
  [
    '(?<![\\p{L}\\d])www\\.|\\bhttps?:|:/',
    `\\p{L}[\\p{L}\\d-]+\\.(?:[a-z]{2}|${ENDINGS})(?![\\p{L}\\d])`,
    `(?<![\\p{L}\\d])(?:\\p{L}|\\d[\\p{L}\\d-]+)\\.(?:${SHORT_ENDINGS})(?![\\p{L}\\d])`,
    `(?<![\\p{L}\\d])\\d\\.(?:${ENDINGS})(?![\\p{L}\\d])`,
  ].join('|'),
  'iu',
);
/** Any ending with a path. After a short word it must be in small letters: "St.Gallen/Chur" is two places. */
const ADDRESS_PATH = /(?:\p{L}[\p{L}\d-]{3,}\.[A-Za-z]{2,}|\p{L}[\d-]*\.[a-z]{2,})\/\S/u;

/** What stops `name` (as `tidyRaceName` leaves it) from being public where these letters are used; undefined: nothing. */
export function nameProblem(name: string, letters: string): NameProblem | undefined {
  const own = new Set(letters);
  const allowed = (c: string): boolean => /^[A-Za-z0-9 ]$/.test(c) || SIGNS.includes(c) || own.has(c.toLowerCase());
  // (a sign as people see it can be several characters)
  for (const { segment } of new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(name)) if (![...segment].every(allowed)) return { code: 'sign', sign: segment };
  if (!/[\p{L}\d]/u.test(name)) return { code: 'empty' };
  if (ADDRESS.test(name) || ADDRESS_PATH.test(name)) return { code: 'address' };
  if (/[^\p{L}\d ]{4}/u.test(name)) return { code: 'signs' };
  if (name.split(/[^\p{L}]+/u).some((word) => /\p{Script=Latin}/u.test(word) && /\P{Script=Latin}/u.test(word))) return { code: 'mixed' };
  return undefined;
}

type Course = Pick<RaceDoc, 'package' | 'start' | 'checkpoints' | 'finish'>;

/**
 * The countries where the start, the checkpoints and the finish stand, by their coordinates alone. Undefined: nobody can
 * know, as nothing is placed yet or the map has a frame of its own (not LV95).
 */
export function raceCountries({ package: { origin }, start, checkpoints, finish }: Course): Set<Country> | undefined {
  const poses = [start, ...checkpoints, finish].filter((p) => p !== undefined);
  // (the formulas of LV95 are right to a few km as far as the Baltic; the frames of other maps begin far beyond)
  if (!origin || !poses.length || Math.hypot(origin.e0 - 2_600_000, origin.n0 - 1_200_000) > 2_000_000) return undefined;
  return new Set(poses.flatMap((p) => countriesAt(lv95ToWgs84({ e: origin.e0 + p.x, n: origin.n0 - p.z }))));
}

/** The letters that the name of this race may have beside A–Z; `otherwise` when nobody can know its countries. */
export const raceLetters = (race: Course, otherwise = ''): string => {
  const countries = raceCountries(race);
  return countries ? [...countries].map((c) => COUNTRY_LETTERS[c]).join('') : otherwise;
};

/** What stops the name of `race` from being public; undefined: nothing. Compare and store the name as `tidyRaceName` gives it. */
export const raceNameProblem = (race: Course & Pick<RaceDoc, 'name'>): NameProblem | undefined => nameProblem(tidyRaceName(race.name), raceLetters(race));
