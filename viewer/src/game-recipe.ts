/**
 * Fills in the recipe of a picture (picture-recipe.ts) from the game as it is drawn now: what stands and shows, not what
 * the settings ask for where the two differ (a look or a quality for this visit, the rules of a race).
 */
import type { PerspectiveCamera } from 'three';
import type { makeGameHouse } from './game-house.ts';
import type { makeGameObjects } from './game-objects.ts';
import type { GameSettings } from './game-settings.ts';
import { seatPosition, type Seat } from './game-seat.ts';
import type { GameState } from './game-state.ts';
import { QUALITIES } from './graphics.ts';
import type { Graphics } from './lighting.ts';
import { pathOf } from './object-doc.ts';
import { areasInView, bareObject, bareRoad, nearest, pictureOptions, RECIPE_FORMAT, RECIPE_LIMITS, RECIPE_REACH, RECIPE_VERSION, type PictureRecipe, type RecipeCoordinates, type RecipePlace, type RecipeRoad, type RecipeVehicle, type RecipeWorld } from './picture-recipe.ts';
import type { OpenBlock } from './picture-view.ts';
import { readRaceBuilds } from './race-build.ts';
import type { PackageStamp } from './race-model.ts';
import { placeOn } from './rail-paths.ts';
import { BUILDING_LOOKS, GROUND_LOOKS } from './scenery.ts';
import type { Options } from './settings.ts';
import { ENGINE_API_VERSION } from './version.ts';

/** The longest texts of the placed objects and of the changes to roads, bytes. */
const OBJECT_BYTES = 150_000;
const ROAD_BYTES = 80_000;

export interface GameRecipeHost {
  game: Pick<GameState, 'worldPkg' | 'scenery' | 'seats' | 'walker' | 'races' | 'removals' | 'objectScene' | 'roadEditor'>;
  prefs: Pick<GameSettings, 'options'>;
  /** The options with the vehicles that the person in `seat` chose (game-settings.ts). */
  optionsOf(seat: Seat, options: Options): Options;
  graphics: Pick<Graphics, 'quality' | 'waterTime'>;
  /** Whether the picture has smooth edges (the setting counts from the next start on). */
  antialias: boolean;
  house: Pick<ReturnType<typeof makeGameHouse>, 'house' | 'placement'>;
  objects: Pick<ReturnType<typeof makeGameObjects>, 'ownObjects' | 'shownExtraObjects'>;
  stamp(): PackageStamp | undefined;
  /** The published revisions of the blocks that are open, when the map comes from a published one. */
  revisions(): Readonly<Record<string, { revision: string }>> | undefined;
  gameName: string;
  /** The host's own version. */
  hostVersion: string | undefined;
  /** What the recipe of an opened picture says of the world, as it is drawn now (game-open-picture.ts). */
  opened(): Pick<PictureRecipe, 'player' | 'vehicles' | 'options' | 'moment' | 'world' | 'leftOut'> | undefined;
}

/** What the pause knows of the picture: its format and size, the free camera, and the time of the world, s. */
export interface PictureNow {
  picture: PictureRecipe['picture'];
  camera: PerspectiveCamera;
  distance: number;
  time: number;
}

const degrees = (rad: number): number => (rad * 180) / Math.PI;
/** A yaw as degrees clockwise from north. */
const headingOf = (yaw: number): number => ((degrees(-yaw) % 360) + 360) % 360;
const round = (v: number, digits = 2): number => Number(v.toFixed(digits));
/** One line of at most `max` characters. */
const line = (s: string, max: number): string => s.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim().slice(0, max);

export function makeGameRecipe(host: GameRecipeHost) {
  const { game, prefs, graphics } = host;

  /** The recipe of the picture that the camera draws now; undefined without a map. */
  return function recipe({ picture, camera, distance, time }: PictureNow): PictureRecipe | undefined {
    const origin = game.scenery?.origin;
    const { walker, seats, worldPkg } = game;
    if (!origin || !walker) return undefined;
    /** Exact: the camera and the vehicles come back to the very same place. */
    const at = (p: { x: number; y: number; z: number }): RecipePlace => ({ e: origin.e0 + p.x, n: origin.n0 - p.z, height: p.y });
    /** Of all else, to the centimetre. */
    const about = (x: number, y: number, z: number): RecipePlace => ({ e: round(origin.e0 + x), n: round(origin.n0 - z), height: round(y) });

    camera.updateWorldMatrix(true, false);
    const m = camera.matrixWorld.elements;
    const eye = { x: m[12]!, y: m[13]!, z: m[14]! };
    // (the camera looks along its own -z)
    const pitch = degrees(Math.asin(Math.max(-1, Math.min(1, -m[9]! / Math.hypot(m[8]!, m[9]!, m[10]!)))));
    const view = { ...at(eye), heading: headingOf(Math.atan2(m[8]!, m[10]!)), pitch, fov: camera.fov, aspect: camera.aspect, distance };
    const far = (e: number, n: number): number => Math.hypot(e - view.e, n - view.n);
    const farOf = (points: readonly (readonly [number, number, ...number[]])[]): number => Math.min(...points.map(([e, n]) => far(e, n)));

    const crs = worldPkg?.manifest.crs;
    const head = {
      format: RECIPE_FORMAT,
      version: RECIPE_VERSION,
      versions: {
        engine: ENGINE_API_VERSION,
        game: line(host.gameName, 80),
        ...(host.hostVersion ? { host: line(host.hostVersion, 80) } : {}),
        map: mapVersion(host, view),
      },
      coordinates: coordinatesOf(crs),
      picture,
      camera: view,
    } as const;
    // (what is drawn is that of the opened picture, not the player's own)
    const opened = host.opened();
    if (opened) return { ...head, ...opened };

    const options = pictureOptions(prefs.options());
    options.quality = QUALITIES.indexOf(graphics.quality);
    options.antialias = host.antialias;
    if (worldPkg) options.groundLook = GROUND_LOOKS.indexOf(worldPkg.look);
    options.buildingLook = Math.max(0, BUILDING_LOOKS.indexOf(game.scenery!.buildingStyle));

    // what the player changed near the camera
    const removed = game.removals?.applied ?? [];
    const trees = nearest(removed.filter((r) => r.kind === 'tree'), (r) => far(r.e, r.n), RECIPE_LIMITS.trees);
    const buildings = nearest(removed.filter((r) => r.kind === 'building'), (r) => far(r.e, r.n), RECIPE_LIMITS.buildings);
    const objects = nearest(
      (game.objectScene?.drawnItems ?? []).flatMap((i) => bareObject(i) ?? []),
      (o) => (o.kind === 'object' ? far(...o.at) : farOf(pathOf(o.points, true))),
      RECIPE_LIMITS.objects,
      OBJECT_BYTES,
    );
    const roads = nearest(
      (game.roadEditor?.layer.changes ?? []).flatMap((c) => bareRoad(c) ?? []),
      (c: RecipeRoad) => (c.kind === 'style' ? Math.min(...c.parts.map((p) => farOf(p.line))) : farOf(c.at.line)),
      RECIPE_LIMITS.roads,
      ROAD_BYTES,
    );
    const houseNear = !!host.house.house && Math.hypot(host.house.placement.x - eye.x, host.house.placement.z - eye.z) < RECIPE_REACH;
    const own = new Set([...host.objects.ownObjects.values()].flat().map((o) => o.id));
    const models = host.objects.shownExtraObjects(true).filter((o) => own.has(o.id)).length;

    const races = game.races;
    const drawn = races?.scene.drawn;
    const near = <T extends RecipePlace>(things: T[], most: number): T[] => nearest(things, (t) => far(t.e, t.n), most).kept;
    const ghost = races?.scene.ghost.shown;
    const race: RecipeWorld['race'] = {
      rules: races?.obstacleMode ?? 'free',
      gates: near((drawn?.gates ?? []).map(({ gate, y, state }) => ({ ...about(gate.x, y, gate.z), heading: round(headingOf(gate.yaw)), width: gate.width, look: gate.look, state })), RECIPE_LIMITS.gates),
      ramps: near((races?.scene.shownRamps ?? []).map(({ ramp: r, base }) => ({ ...about(r.x, base.foot, r.z), heading: round(headingOf(r.yaw)), length: r.length, width: r.width, angle: r.angle, top: round(base.top), boost: r.boost.mode !== 'off' })), RECIPE_LIMITS.ramps),
      starts: near((drawn?.starts ?? []).map((s) => ({ ...about(s.pose.x, s.y, s.pose.z), heading: round(headingOf(s.pose.yaw)), width: s.width, ...(s.name === undefined ? {} : { name: line(s.name, 80) }), drivable: s.drivable })), RECIPE_LIMITS.starts),
      ...(ghost ? { ghost: { kind: ghost.vehicle, ...at(ghost.pose), heading: headingOf(ghost.pose.yaw), pitch: degrees(ghost.pose.pitch), roll: degrees(ghost.pose.roll) } } : {}),
    };

    const first = seats[0];
    return {
      ...head,
      player: { ...at(seatPosition(first)), mode: first.driving?.active ? 'drive' : first.ride ? 'train' : walker.fly ? 'fly' : 'walk' },
      vehicles: seats.flatMap((s) => vehicleOf(s) ?? []),
      options,
      moment: { lights: time, water: graphics.waterTime },
      world: {
        removed: {
          trees: trees.kept.map((r) => [round(r.e), round(r.n)]),
          buildings: buildings.kept.map((r) => ({ e: round(r.e), n: round(r.n), ...(r.ref === undefined ? {} : { ref: r.ref }) })),
        },
        objects: objects.kept,
        roads: roads.kept,
        trains: worldPkg?.trains.enabled
          ? near(
              worldPkg.trains.list.map((train) => {
                const p = placeOn(train.route, train.s);
                return { kind: train.kind, ...about(p.x, p.y, p.z), heading: round(headingOf(Math.atan2(-p.dx, -p.dz))), speed: round(train.v) };
              }),
              RECIPE_LIMITS.trains,
            )
          : [],
        race,
      },
      leftOut: {
        ...(trees.left ? { trees: trees.left } : {}),
        ...(buildings.left ? { buildings: buildings.left } : {}),
        ...(objects.left ? { objects: objects.left } : {}),
        ...(roads.left ? { roads: roads.left } : {}),
        ...(houseNear ? { house: true } : {}),
        ...(models ? { models } : {}),
      },
    };

    /** The vehicle of a person as it is drawn, also where it was left standing. */
    function vehicleOf(seat: Seat): RecipeVehicle | undefined {
      const { driving } = seat;
      if (!driving?.placed) return undefined;
      const own = host.optionsOf(seat, prefs.options());
      const { kind } = driving;
      const v = driving.vehicle.drawn;
      const bike = kind === 'bike' ? driving.bike.drawn : undefined;
      const crash = bike?.crash;
      return {
        kind,
        ...(kind === 'kart' ? {} : { model: kind === 'car' ? own.carModel : own.bikeModel }),
        paint: kind === 'car' ? own.carPaint : kind === 'bike' ? own.bikePaint : own.kartPaint,
        ...at(v.position),
        heading: headingOf(v.yaw),
        // (after a jump with a turn over the front, more than once round)
        pitch: degrees(v.pitch) % 360,
        roll: degrees(v.roll) % 360,
        driven: driving.active,
        speed: v.speed,
        steer: degrees(v.steer),
        wheels: degrees(v.wheelSpin),
        braking: v.braking,
        grounded: v.grounded,
        ...(bike
          ? {
              bike: {
                wheelie: degrees(bike.wheelie),
                ground: degrees(bike.groundPitch),
                compress: Math.max(0, Math.min(1, bike.compress)),
                ...(crash ? { thrown: { ...at(crash.rider), side: crash.side > 0 ? 'right' : 'left', tumble: degrees(crash.rider.spin) } } : {}),
              },
            }
          : {}),
      };
    }
  };
}

/** The system of the places on a map. */
export const coordinatesOf = (crs: NonNullable<GameState['worldPkg']>['manifest']['crs'] | undefined): RecipeCoordinates =>
  crs?.horizontal === 'local' ? { horizontal: 'local', vertical: crs.vertical, projection: crs.projection } : { horizontal: 'EPSG:2056', vertical: 'LN02' };

/** The blocks that the camera sees: their revisions in a published map, and the ids of their layers. */
function blocksInView({ game, revisions: published }: { game: Pick<GameState, 'worldPkg'> } & Pick<GameRecipeHost, 'revisions'>, from: PictureRecipe['camera']): PictureRecipe['versions']['map']['blocks'] {
  const revisions = published() ?? {};
  const builds = readRaceBuilds(game.worldPkg?.manifest.raceBuild);
  const seen = areasInView(from, builds.map((b) => ({ ...b.area, id: b.id, groups: b.groups })));
  const out: PictureRecipe['versions']['map']['blocks'] = {};
  for (const b of seen.slice(0, RECIPE_LIMITS.blocks)) out[b.id] = { ...(Object.hasOwn(revisions, b.id) ? { revision: revisions[b.id]!.revision } : {}), layers: { ...b.groups } };
  // (a block built before there were ids of layers does not say where it is)
  for (const [id, { revision }] of Object.entries(revisions)) if (!builds.some((b) => b.id === id) && Object.keys(out).length < RECIPE_LIMITS.blocks) out[id] = { revision };
  return out;
}

/** The blocks that are open now, in the view or not. */
export function openBlocks({ game, revisions }: Parameters<typeof blocksInView>[0]): OpenBlock[] {
  const builds = readRaceBuilds(game.worldPkg?.manifest.raceBuild);
  return [...builds, ...Object.keys(revisions() ?? {}).flatMap((id) => (builds.some((b) => b.id === id) ? [] : [{ id }]))];
}

/** The version of the map that is open, as a recipe says it. */
export const mapVersion = (host: Parameters<typeof blocksInView>[0] & Pick<GameRecipeHost, 'stamp'>, from: PictureRecipe['camera']): PictureRecipe['versions']['map'] => ({ data: line(host.stamp()?.data ?? '', 2000), blocks: blocksInView(host, from) });

export type GameRecipe = ReturnType<typeof makeGameRecipe>;
