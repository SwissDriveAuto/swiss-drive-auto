/**
 * What the areas of the game (`game-<area>.ts`) can read of the running game. An area asks for the fields it uses
 * (`Pick<GameState, …>`) and reads them when it needs them: most are there only after the load, and they can change.
 */
import type { Driving } from './drive.ts';
import type { AddressTiles } from './location.ts';
import type { Navigation } from './navigation.ts';
import type { ObjectEditor } from './object-editor.ts';
import type { ObjectScene } from './object-scene.ts';
import type { Designer3d } from './race-design.ts';
import type { RaceMap } from './race-map.ts';
import type { Races } from './races.ts';
import type { RemovalTool } from './removal-tool.ts';
import type { RoadEditor } from './road-editor.ts';
import type { Scenery } from './scenery.ts';
import type { TrainRide } from './train-ride.ts';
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
  readonly raceMap: RaceMap | undefined;
  /** The designer of races in the world. */
  readonly designer: Designer3d | undefined;
  /** Removed trees and buildings. */
  readonly removals: RemovalTool | undefined;
  readonly roadEditor: RoadEditor | undefined;
  readonly objectEditor: ObjectEditor | undefined;
  /** What is drawn of the objects placed on the map. */
  readonly objectScene: ObjectScene | undefined;
  /** The addresses of the map, when it has them. */
  readonly addressTiles: AddressTiles | undefined;
  /** The train the player goes with. */
  readonly ride: TrainRide | undefined;
}
