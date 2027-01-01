/**
 * What opening a picture (game-open-picture.ts) decides, without the game: which options show with each choice of the
 * graphics, whether the map is another version, and where a vehicle stands when the ground under it has changed. Pure.
 */
import { BLOCK_SIZE, parseBlockId, type Block } from '../../tools/lib/blocks.ts';
import { QUALITIES } from './graphics.ts';
import type { MapAt } from './map-screen.ts';
import type { PictureOption, PictureOptions, PictureRecipe, RecipeCoordinates, RecipeVehicle } from './picture-recipe.ts';

// ---------------------------------------------------------------- the options

/** How good the picture is drawn: as it was saved, as the player's own settings say, or as well as the engine can. */
export type PictureGraphics = 'picture' | 'mine' | 'best';
export const PICTURE_GRAPHICS: readonly PictureGraphics[] = ['picture', 'mine', 'best'];

/** The best of each option that is about the quality only. */
const BEST = { quality: QUALITIES.indexOf('high'), resolution: 1, treeDetail: 0, grassDetail: 0, surfaces: true, photoLeaves: true, pavements: true, streetDetails: true, softShade: true, farBuildings: true, shadows: true, sky: true, photoSky: true, waterMirror: true, antialias: true } as const satisfies Partial<PictureOptions>;
const GRAPHICS = Object.keys(BEST) as (keyof typeof BEST)[];

/** The parts of the view that the player can change in an opened picture. */
export const SCENE_OPTIONS = ['night', 'evening', 'snowing', 'xmasEdition', 'treeSeason', 'trees', 'parkedCars', 'groundLook', 'buildingLook'] as const satisfies readonly PictureOption[];
export type SceneOption = (typeof SCENE_OPTIONS)[number];
export type SceneChanges = Partial<Pick<PictureOptions, SceneOption>>;

/** What is drawn of the recipe itself, not of these options (the vehicles), and what only a race reads: the player's own stay. */
const NOT_SHOWN: readonly PictureOption[] = ['vehicle', 'carModel', 'bikeModel', 'carPaint', 'bikePaint', 'kartPaint', 'realisticRaces', 'ghostCar', 'showRaceStarts', 'raceStarts', 'raceStartsRange'];

const only = (o: Partial<PictureOptions>, keep: (k: PictureOption) => boolean): Partial<PictureOptions> => Object.fromEntries(Object.entries(o).filter(([k]) => keep(k as PictureOption)));

/** The options that show, over the player's own (`mine`). */
export function viewOptions(recipe: Partial<PictureOptions>, mine: PictureOptions, graphics: PictureGraphics, changes: SceneChanges): Partial<PictureOptions> {
  const isGraphics = (k: PictureOption): boolean => (GRAPHICS as readonly PictureOption[]).includes(k);
  return {
    // (a picture from before this option says nothing about it, and has no evening light)
    evening: false,
    ...only(recipe, (k) => !NOT_SHOWN.includes(k)),
    ...(graphics === 'mine' ? only(mine, isGraphics) : graphics === 'best' ? BEST : {}),
    ...changes,
  };
}

// ---------------------------------------------------------------- the map

/** Whether both count their places in the same way. */
export function sameCoordinates(a: RecipeCoordinates, b: RecipeCoordinates): boolean {
  if (a.horizontal !== 'local' || b.horizontal !== 'local') return a.horizontal === b.horizontal;
  const [p, q] = [a.projection, b.projection];
  return p.kind === q.kind && p.lat0 === q.lat0 && p.lon0 === q.lon0 && p.e0 === q.e0 && p.n0 === q.n0 && (p.k0 ?? 1) === (q.k0 ?? 1);
}

type MapVersion = PictureRecipe['versions']['map'];

/** A block that the open map has now, in the view or not; `area`: where its race build says that it is. */
export interface OpenBlock {
  id: string;
  area?: { minE: number; minN: number; maxE: number; maxN: number };
}

/**
 * Why a block of the picture is not among those in the view now: `other`: the map there has another id; `gone`: there is
 * no map. Undefined: it is open behind the camera, not open yet, or nobody can tell (a map without ids).
 */
export function missingBlock(id: string, open: readonly OpenBlock[], mapAt: (e: number, n: number) => MapAt): 'other' | 'gone' | undefined {
  if (open.some((b) => b.id === id)) return undefined;
  let block: Block;
  try {
    block = parseBlockId(id);
  } catch {
    // a package of its own, not a block of the grid
    return open.length ? 'other' : undefined;
  }
  const [e, n] = [block.e + BLOCK_SIZE / 2, block.n + BLOCK_SIZE / 2];
  if (open.some(({ area: a }) => a && e >= a.minE && e < a.maxE && n >= a.minN && n < a.maxN)) return 'other';
  return mapAt(e, n) === 'none' ? 'gone' : undefined;
}

/**
 * How the blocks in the view differ from those of the picture: `other`: at least one is another version, or the map there
 * has another id; `gone`: this map does not have one of them. `missing`: why a block is not in the view (`missingBlock`).
 */
export function mapDifferences({ blocks: then, data }: MapVersion, { blocks: now, data: dataNow }: MapVersion, missing: (id: string) => ReturnType<typeof missingBlock>): { other: boolean; gone: boolean } {
  // (a map without any ids: only the years of its data tell something)
  if (!Object.keys(then).length && !Object.keys(now).length) return { other: data !== dataNow, gone: false };
  let [other, gone] = [false, false];
  for (const [id, a] of Object.entries(then)) {
    const b = now[id];
    if (!b) {
      const why = missing(id);
      gone ||= why === 'gone';
      other ||= why === 'other';
    }
    // (the ids of the layers say more than a revision: a block that was only published again is the same)
    else if (a.layers && b.layers) other ||= [...new Set([...Object.keys(a.layers), ...Object.keys(b.layers)])].some((k) => a.layers![k] !== b.layers![k]);
    else if (a.revision && b.revision) other ||= a.revision !== b.revision;
  }
  return { other, gone };
}

// ---------------------------------------------------------------- the vehicles

/** A vehicle may be this much below or above the ground of the map before it is moved, m: the wheels sink in and lift a little. */
export const VEHICLE_ROOM = { below: 0.25, above: 0.4 } as const;

/** Whether a vehicle must be put on the ground, which is at the height `ground` there now: it is in it, or in the air although it stood on it. */
export function mustMove({ height, grounded, bike }: Pick<RecipeVehicle, 'height' | 'grounded' | 'bike'>, ground: number | undefined): boolean {
  if (ground === undefined) return false;
  // (a fallen motorbike lies on it)
  return height < ground - VEHICLE_ROOM.below || ((grounded || !!bike?.thrown) && height > ground + VEHICLE_ROOM.above);
}

const degrees = (rad: number): number => (rad * 180) / Math.PI;
/** Half the way between the points where the slope is read, m. */
const HALF = { along: 1.2, across: 0.7 } as const;

/** The vehicle on the ground of the map, in its slope; all else of it stays. `ground`: the height at a point, m east and north of it. */
export function onGround(v: RecipeVehicle, ground: (e: number, n: number) => number | undefined): RecipeVehicle {
  const height = ground(0, 0) ?? v.height;
  const [sin, cos] = [Math.sin((v.heading * Math.PI) / 180), Math.cos((v.heading * Math.PI) / 180)];
  const at = (ahead: number, right: number): number => ground(sin * ahead + cos * right, cos * ahead - sin * right) ?? height;
  const slope = degrees(Math.atan2(at(HALF.along, 0) - at(-HALF.along, 0), 2 * HALF.along));
  const lean = degrees(Math.atan2(at(0, -HALF.across) - at(0, HALF.across), 2 * HALF.across));
  const thrown = v.bike?.thrown;
  return {
    ...v,
    height,
    grounded: true,
    pitch: slope + (v.bike?.wheelie ?? 0),
    // (a motorbike leans by itself)
    roll: v.bike ? v.roll : lean,
    ...(v.bike ? { bike: { ...v.bike, ground: slope, ...(thrown ? { thrown: { ...thrown, height: thrown.height + height - v.height } } : {}) } } : {}),
  };
}
