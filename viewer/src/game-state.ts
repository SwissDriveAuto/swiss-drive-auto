/**
 * What the areas of the game (`game-<area>.ts`) can read of the running game. An area asks for the fields it uses
 * (`Pick<GameState, …>`) and reads them when it needs them: most are there only after the load, and they can change.
 */
import type { Driving } from './drive.ts';
import type { Navigation } from './navigation.ts';
import type { Races } from './races.ts';
import type { Scenery } from './scenery.ts';
import type { Walker } from './walker.ts';
import type { WorldStreamer } from './world-package.ts';

export interface GameState {
  readonly disposed: boolean;
  /** The first picture is there and the game can be played. */
  readonly loaded: boolean;
  /** The map package, when the game has one. */
  readonly worldPkg: WorldStreamer | undefined;
  readonly scenery: Scenery | undefined;
  readonly walker: Walker | undefined;
  readonly driving: Driving | undefined;
  readonly nav: Navigation | undefined;
  readonly races: Races | undefined;
}
