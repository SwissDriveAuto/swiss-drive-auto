/**
 * What the viewer needs from the scenery around the house: a world package
 * (world-package.ts, tiles loaded and unloaded by distance).
 */
import type { Group } from 'three';
import type { Vec2 } from '../../tools/house/types.ts';
import type { DriveWorld } from './drive.ts';
import type { Extent, RoadNetwork } from './roadnet.ts';
import type { WorldView } from './stream-view.ts';

/** How buildings look: facades (windows, wall materials, roof patterns; building tiles with facade attributes), coloured (vertex colours) or plain. */
export type BuildingStyle = 'facades' | 'coloured' | 'plain';

/** The building looks in the order the B key cycles them (and their code in the settings). */
export const BUILDING_LOOKS: readonly BuildingStyle[] = ['facades', 'coloured', 'plain'];

/** The look after `style` in the cycle facades → coloured → plain, skipping facades where the package has none. */
export function nextBuildingStyle(style: BuildingStyle, hasFacades: boolean): BuildingStyle {
  const looks = BUILDING_LOOKS.filter((l) => hasFacades || l !== 'facades');
  return looks[(looks.indexOf(style) + 1) % looks.length] ?? 'coloured';
}

/** The look named by a URL value (`?buildings=plain`), else the stored code, else facades. */
export function startBuildingStyle(param: string | null, stored: number): BuildingStyle {
  if (param && (BUILDING_LOOKS as readonly string[]).includes(param)) return param as BuildingStyle;
  return BUILDING_LOOKS[Math.round(stored)] ?? 'facades';
}

/**
 * How a world package's ground is drawn: the game look (land cover, textures
 * and trees; the default), or the aerial imagery of the low set (about 2 m) or
 * the high set (the finest downloaded, low where there is none).
 */
export type GroundLookId = 'game' | 'low' | 'high';
export const GROUND_LOOKS: readonly GroundLookId[] = ['game', 'low', 'high'];

/** The look named by a URL value (`?ground=game|low|high`, `imagery` meaning high), else the stored code, else the game look. */
export function startGroundLook(param: string | null, stored: number): GroundLookId {
  if (param === 'imagery') return 'high';
  if (param && (GROUND_LOOKS as readonly string[]).includes(param)) return param as GroundLookId;
  return GROUND_LOOKS[Math.round(stored)] ?? 'game';
}

/** The look after `look` in the cycle game → low → high, skipping what the package does not have (`looks`). */
export function nextGroundLook(look: GroundLookId, looks: readonly GroundLookId[]): GroundLookId {
  const list = GROUND_LOOKS.filter((l) => looks.includes(l));
  return list[(list.indexOf(look) + 1) % list.length] ?? look;
}

/** The road network for driving: all of it (everything loaded), or the tiles around the car (a world). */
export interface DriveRoads {
  roads: RoadNetwork;
  /** Resolves once the road tiles around (x, z) are loaded (a world package). */
  around?(x: number, z: number): Promise<void>;
  collarRoofAt?: DriveWorld['collarRoofAt'];
  barriers?: DriveWorld['barriers'];
  underground?: DriveWorld['underground'];
}

export interface Scenery {
  kind: 'world';
  /** Everything drawn; add it to the scene. */
  root: Group;
  /** The road meshes; toggle its `visible`. */
  roads: Group;
  /** Whether the package has road meshes. */
  hasRoads: boolean;
  /** Site origin (E0, N0), LV95 metres. */
  origin: { e0: number; n0: number };
  /** The extent of the package in the world frame. */
  extent: Extent;
  /** Lowest terrain height, m (the walker's fall limit is below it). */
  lowest: number;
  /** swisstopo buildings left out because the house replaces them (ids). */
  hidden: string[];
  /** Buildings loaded now. */
  readonly buildings: number;
  /** Whether the package has building colours. */
  hasBuildingColours: boolean;
  /** Whether the package can show facades (world packages). */
  readonly hasFacades: boolean;
  buildingStyle: BuildingStyle;
  setBuildingStyle(style: BuildingStyle): BuildingStyle;
  /** Terrain height at world (x, z), or undefined outside; under the house it is the terrain before the cut. */
  terrainHeightAt(x: number, z: number): number | undefined;
  /** Cheap terrain height below (x, z) for the shadow reach (no exact query). */
  groundBelow(x: number, z: number): number | undefined;
  /** Removes the terrain inside the convex ring `outline` (world [x, z]) from view and from collision, instead of the last cut. */
  cutTerrain(outline: readonly Vec2[]): void;
  /** After `cutTerrain`, once the house stands still: plants the trees around it and where it was again. */
  settleCut(): void;
  /** Leaves out the buildings with these EGIDs (the house replaces them), from afar those inside `outline`; call before the first update. */
  hideEgids?(egids: readonly number[], outline?: readonly Vec2[]): void;
  /** Per frame, once for all views together (one for each person at the screen): loads and unloads tiles for them; `worldNow` is the time of the wind and the traffic lights, which stand still in a pause (default `now`). */
  update?(views: readonly WorldView[], now: number, worldNow?: number): void;
  /** For the stats overlay: what is on its way, and what is loaded (one group of numbers per line of the VR panel). */
  stats?(): { load: string; groups: string[][] };
  /** The roads to drive on, or why there are none. */
  driveRoads(): Promise<DriveRoads | string>;
  /** Resolves when the tiles needed around the camera are loaded (start-up, after a teleport). */
  settled?(timeoutMs?: number): Promise<void>;
}
