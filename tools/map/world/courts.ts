/**
 * The sports of a mapped place that have a court of their own: which ones there are, what the ground says about them, and
 * the sizes that the rules give (pure). The build uses it to give a court its floor (pitches.ts), the viewer to draw its
 * lines and its equipment (viewer/src/object-courts.ts). Browser-safe. See tools/map/README.md, "Sports pitches".
 */
import { FOOTBALL, type PitchSurface } from './objects-format.ts';

export const COURTS = ['football', 'handball', 'basketball', 'tennis', 'volleyball', 'beachvolleyball', 'hockey'] as const;
export type Court = (typeof COURTS)[number];

/** By the tag `sport`. */
const COURT_OF: Readonly<Record<string, Court>> = { [FOOTBALL]: 'football', futsal: 'football', handball: 'handball', team_handball: 'handball', basketball: 'basketball', streetball: 'basketball', tennis: 'tennis', volleyball: 'volleyball', beachvolleyball: 'beachvolleyball' };
/** "Several sports", which does not say which ones: on a hard floor it is a court for football and basketball. */
export const MULTI = 'multi';
const HARD: ReadonlySet<PitchSurface | undefined> = new Set(['asphalt', 'concrete', 'tartan'] as const);
/** Hockey on skates or in shoes, on a rink with boards. */
const RINK: ReadonlySet<string> = new Set(['hockey', 'inline_hockey', 'roller_hockey', 'skater_hockey', 'street_hockey', 'ice_hockey']);
/** "Field hockey" on a hard floor is a rink too (on aerial images all of them are): the real one has turf. */
export const FIELD_HOCKEY = 'field_hockey';
/** The largest rink, m (IIHF: 60 × 30 m). */
export const LARGEST_RINK = { length: 62, width: 32 } as const;
export const isRinkSport = (sport: string): boolean => RINK.has(sport);
/** A place for skateboards, which has ramps and no lines. */
export const isSkatepark = (sports: readonly string[]): boolean => sports.includes('skateboard') && !canBeCourt(sports) && !sports.includes(FOOTBALL);

/**
 * The courts whose lines are the same everywhere, length and width between the lines, m. `free`: the floor around them
 * that is usual, `gap`: the least between two side by side.
 *
 * - Tennis: 23.77 × 10.97 m (ITF Rules of Tennis, rule 1 and appendix IX; the free ground is more behind and less beside).
 * - Beach volleyball: 16 × 8 m with a free zone of 3 m (FIVB Official Beach Volleyball Rules, 1.1).
 * - Volleyball: 18 × 9 m with a free zone of 3 m (FIVB Official Volleyball Rules, 1.1).
 */
export const FIXED_COURTS = {
  tennis: { length: 23.77, width: 10.97, free: 3.5, gap: 3 },
  beachvolleyball: { length: 16, width: 8, free: 3, gap: 2.5 },
  volleyball: { length: 18, width: 9, free: 3, gap: 2.5 },
} as const satisfies Partial<Record<Court, { length: number; width: number; free: number; gap: number }>>;
export type FixedCourt = keyof typeof FIXED_COURTS;

/** Whether a place for these sports can be a court, and not only a football pitch. */
export const canBeCourt = (sports: readonly string[]): boolean => sports.some((s) => s === MULTI || s === FIELD_HOCKEY || RINK.has(s) || (s !== FOOTBALL && !!COURT_OF[s]));

/** The sort of a mapped place. `pitch`: a football pitch, whose lines grow with it. */
export type Ground = { sort: 'pitch' } | { sort: 'court'; courts: Court[] } | { sort: 'other' };
/** A place for football wider than this is a football pitch, whatever else is played on it: nobody says where, m. */
const COURT_WIDTH = 31;

/** What a place for these sports is, on this surface; `width` between its lines, m. */
export function groundOf(sports: readonly string[], surface: PitchSurface | undefined, width: number): Ground {
  const found = new Set(sports.flatMap((s) => (s === MULTI && HARD.has(surface) ? (['football', 'basketball'] as const) : COURT_OF[s] ? [COURT_OF[s]] : [])));
  if (surface === 'sand' && found.delete('volleyball')) found.add('beachvolleyball');
  if (sports.includes(FOOTBALL) && (found.size === 1 || width > COURT_WIDTH)) return { sort: 'pitch' };
  // (beside other sports the boards would stand in their way)
  if (!found.size && sports.some((s) => (RINK.has(s) && surface !== 'grass' && surface !== 'artificial') || (s === FIELD_HOCKEY && HARD.has(surface)))) return { sort: 'court', courts: ['hockey'] };
  return found.size ? { sort: 'court', courts: COURTS.filter((c) => found.has(c)) } : { sort: 'other' };
}
