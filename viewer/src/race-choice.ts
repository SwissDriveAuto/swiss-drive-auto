/**
 * The race that the player chose, for the setting "Show race starts" (settings.ts `showRaceStarts`): while the setting is
 * off, only this race has its start in the world and on the minimap, and its start panel; else nobody could start it.
 * (The race that the route on the map leads to shows too, as long as it is the destination: navigation.ts `raceTo`.)
 *
 * The choice ends when another race is chosen, when its run is put on the line (races.ts `arm`), or when the player goes
 * away: `CHOICE_LEFT` farther from the start than the nearest they were to it since they chose it.
 */
import type { Pose } from './race-model.ts';

/** This much farther away than the player was before: they left the start of the chosen race, m. */
export const CHOICE_LEFT = 200;

export class RaceChoice {
  private chosen: { id: string; nearest: number } | undefined;

  get id(): string | undefined {
    return this.chosen?.id;
  }

  /** The player chose race `id`; undefined: none any more. */
  choose(id: string | undefined): void {
    this.chosen = id === undefined ? undefined : { id, nearest: Infinity };
  }

  /** Per frame: where the player is, and the start of the chosen race (undefined while it is not known). */
  follow(player: { x: number; z: number }, start: Pick<Pose, 'x' | 'z'> | undefined): void {
    const c = this.chosen;
    if (!c || !start) return;
    const d = Math.hypot(start.x - player.x, start.z - player.z);
    c.nearest = Math.min(c.nearest, d);
    if (d > c.nearest + CHOICE_LEFT) this.chosen = undefined;
  }
}
