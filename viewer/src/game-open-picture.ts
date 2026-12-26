/**
 * Opens a picture again from its recipe (picture-recipe.ts): the world as it was, in a pause, with the camera exactly
 * where it stood. The player can choose how good it is drawn and change parts of the view.
 *
 * All of it lies over the game and nothing under it moves: the vehicles, the player and a race stand still where they
 * are (game-pause.ts), and the settings, the removals, the placed objects and the roads of the player are neither changed
 * nor saved. So there is nothing to put back from a storage: closing the picture, a reload and a crash all end at the
 * player's own game.
 */
import type { PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import { BLOCK_SIZE, parseBlockId, type Block } from '../../tools/lib/blocks.ts';
import type { makeGameObjects } from './game-objects.ts';
import type { GamePause, PauseView } from './game-pause.ts';
import { windowSize } from './game-picture.ts';
import { coordinatesOf, mapVersion, type GameRecipeHost } from './game-recipe.ts';
import type { GameSettings, makeGameSettings } from './game-settings.ts';
import type { GameState } from './game-state.ts';
import type { GameTeleport } from './game-teleport.ts';
import { QUALITIES } from './graphics.ts';
import type { HeadlightPose } from './headlights.ts';
import type { Hud } from './hud.ts';
import type { Graphics } from './lighting.ts';
import { t } from './locale.ts';
import type { MapAt } from './map-screen.ts';
import type { ObjectItem } from './object-doc.ts';
import { OpenPictureBox } from './open-picture-box.ts';
import { otherShape, windowFov } from './pause-picture.ts';
import { checkRecipe, pictureOptions, readRecipe, RecipeError, type PictureOptions, type PictureRecipe, type RecipeProblem, type RecipeVehicle } from './picture-recipe.ts';
import { PictureScene, placeIn } from './picture-scene.ts';
import { mapDifferences, mustMove, onGround, sameCoordinates, viewOptions, type PictureGraphics, type SceneChanges } from './picture-view.ts';
import { applyRemovals, type AppliedRemoval } from './removal-tool.ts';
import type { RoadChange } from './road-changes.ts';
import { GROUND_LOOKS } from './scenery.ts';
import type { TreeRemoval } from './trees.ts';
import type { VehicleList } from './vehicle-list.ts';

/** What in the view is not as it was in the picture. */
export type PictureDifferenceKind =
  /** The map is another version there, or a part of the view is not on this map. */
  | 'map' | 'place'
  /** A model of a vehicle is not there; a vehicle was put on the ground. */
  | 'vehicle-model' | 'vehicle-moved'
  /** The camera stands below the ground or inside a building now. */
  | 'camera-below-ground' | 'camera-in-building'
  /** Things that this game or this map cannot show. */
  | 'objects' | 'roads' | 'trains' | 'ground-look' | 'smooth-edges'
  /** What was never in the file: over the limits, the private house, models of plugins. */
  | 'left-out' | 'house' | 'models';

export interface PictureDifference {
  what: PictureDifferenceKind;
  /** A sentence for the player, in the language of the game: plain text. */
  text: string;
}

/**
 * Why a picture was not opened: a problem of the file; `other-map`: its places are not those of this map; `outside`: this
 * map does not have the place; `busy`: the game cannot pause now; `closed`: the player went on, or another picture was
 * opened, before it was there.
 */
export type OpenPictureProblem = RecipeProblem | 'other-map' | 'outside' | 'busy' | 'closed';

/** What `openPicture` did. A problem changes nothing in the game. */
export type OpenPictureResult = { opened: true; differences: PictureDifference[] } | { opened: false; problem: OpenPictureProblem; text: string };

/** Something that is not there in time does not hold the picture, ms. */
const WAIT_MS = 15_000;

export interface GameOpenPictureHost {
  container: HTMLElement;
  game: Pick<GameState, 'disposed' | 'worldPkg' | 'scenery' | 'seats' | 'nav' | 'races' | 'removals' | 'roadEditor'>;
  renderer: WebGLRenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  graphics: Graphics;
  hud: Hud;
  prefs: GameSettings;
  applied: Pick<ReturnType<typeof makeGameSettings>, 'showPicture'>;
  vehicles: VehicleList;
  jumps: Pick<GameTeleport, 'lookThere'>;
  objects: Pick<ReturnType<typeof makeGameObjects>, 'showPicture'>;
  pause: Pick<GamePause, 'on' | 'show' | 'end' | 'fov' | 'picture'>;
  revisions: GameRecipeHost['revisions'];
  stamp: GameRecipeHost['stamp'];
  /** Whether the picture has smooth edges (the setting counts from the next start on). */
  antialias: boolean;
  imagery: boolean;
  mapAt(x: number, z: number): MapAt;
  /** The game runs, and nothing else has the view for itself: no headset, no benchmark, no jump, nothing that is being placed. */
  free(): boolean;
  /** Closes what lies over the game: the menu, the settings, the map, the lists. */
  clear(): void;
  signal: AbortSignal;
}

interface OpenView {
  recipe: PictureRecipe;
  graphics: PictureGraphics;
  changes: SceneChanges;
  scene: PictureScene;
  differences: PictureDifference[];
  box: OpenPictureBox;
  /** The angle of the window that shows the frame of the picture. */
  fov: number;
}

/** What the game showed before the picture and is not under it: numbers that the picture changes in place. */
interface Own {
  options: PictureOptions;
  near: number;
  water: number;
}

export function makeGameOpenPicture(host: GameOpenPictureHost) {
  const { container, game, camera, graphics, prefs, applied, vehicles, jumps, objects, pause, signal } = host;
  let view: OpenView | undefined;
  let own: Own | undefined;
  /** The trees that are out of the world for the picture, where the game has no tool for removals. */
  let trees: TreeRemoval[] = [];
  /** The picture asked for last. */
  let turn = 0;

  const refuse = (problem: OpenPictureProblem): OpenPictureResult => ({ opened: false, problem, text: t(`game.opened.problem.${problem}`) });

  // ---------------------------------------------------------------- opening

  /** Opens a picture: a file that a player saved, or its recipe. */
  async function open(source: Blob | PictureRecipe): Promise<OpenPictureResult> {
    let recipe: PictureRecipe;
    try {
      recipe = source instanceof Blob ? await readRecipe(source) : checkRecipe(source);
    } catch (err) {
      if (!(err instanceof RecipeError)) throw err;
      console.warn(`the picture was not opened: ${err.message}`);
      return refuse(err.problem);
    }
    if (game.disposed || !host.free()) return refuse('busy');
    const w = game.worldPkg;
    if (!w || !sameCoordinates(recipe.coordinates, coordinatesOf(w.manifest.crs))) return refuse('other-map');
    const eye = placeIn(w.origin, recipe.camera);
    const person = placeIn(w.origin, recipe.player);
    const [eyeAt, personAt] = [host.mapAt(eye.x, eye.z), host.mapAt(person.x, person.z)];
    if (eyeAt === 'none' && personAt === 'none') return refuse('outside');

    host.clear();
    pause.picture.close();
    const { format, width, height } = recipe.picture;
    const shape = otherShape({ format, width, height }, windowSize());
    const fov = windowFov(format, recipe.camera.fov, windowSize(), shape);
    const radians = (degrees: number) => (degrees * Math.PI) / 180;
    const shown = pause.show({
      camera: { x: eye.x, y: eye.y, z: eye.z, yaw: -radians(recipe.camera.heading), pitch: radians(recipe.camera.pitch) },
      fov,
      distance: recipe.camera.distance,
      time: recipe.moment.lights * 1000,
      close,
    });
    if (!shown) return refuse('busy');

    // from here on it shows
    const mine = ++turn;
    const isOpen = () => mine === turn && !game.disposed;
    if (!own) own = { options: ownOptions(), near: camera.near, water: graphics.waterTime };
    view?.scene.dispose();
    view?.box.remove();
    const scene = new PictureScene({ scene: host.scene, graphics, vehicles, origin: w.origin, groundAt: (x, z, y) => groundAt(x, z, y) });
    const v: OpenView = (view = {
      recipe,
      graphics: 'picture',
      changes: {},
      scene,
      differences: [],
      fov,
      box: new OpenPictureBox(container, {
        close: pause.end,
        graphics(choice) {
          v.graphics = choice;
          useOptions(v);
        },
        change(changes) {
          Object.assign(v.changes, changes);
          useOptions(v);
        },
      }),
    });
    const seat = game.seats[0];
    // (the world is loaded around the person; one who is not on this map is where the camera is)
    seat.view = { position: personAt === 'none' ? eye : person, mode: recipe.player.mode };
    camera.near = { fly: 0.5, train: 0.5, drive: 0.2, walk: 0.1 }[recipe.player.mode];
    camera.updateProjectionMatrix();
    graphics.waterTime = recipe.moment.water;
    for (const { driving } of game.seats) if (driving) driving.hidden = true;
    if (game.races) game.races.scene.root.visible = false;
    useOptions(v);
    const unknown = showWorld(recipe);
    pause.picture.useShape({ format, screen: shape });
    pause.picture.open();

    const models = Promise.all(recipe.vehicles.map(({ kind, model }) => (kind === 'kart' || model === undefined ? true : vehicles.available(kind, model))));
    const roads = recipe.world.roads.length && !game.nav?.roads ? game.nav?.load() : undefined;
    const [found] = await Promise.all([inTime(models), inTime(roads?.catch(() => undefined)), jumps.lookThere()]);
    if (!isOpen()) return refuse('closed');

    scene.setRace(recipe.world.race);
    const [standing, moved] = stand(recipe.vehicles);
    scene.setVehicles(standing);
    scene.dress({ ...prefs.options(), bikeModel: recipe.options.bikeModel ?? '' });
    v.differences = differences();
    v.box.differences = v.differences;
    return { opened: true, differences: structuredClone(v.differences) };

    function differences(): PictureDifference[] {
      const out: PictureDifference[] = [];
      const say = (what: PictureDifferenceKind, text: string) => void out.push({ what, text });
      const blocks = mapDifferences(recipe.versions.map, mapVersion(host, recipe.camera), reaches);
      if (blocks.other) say('map', t('game.opened.different.map'));
      if (blocks.gone || eyeAt === 'none' || personAt === 'none') say('place', t('game.opened.different.place'));
      recipe.vehicles.forEach(({ model }, i) => {
        // (not told in time is not there)
        if (!(found?.[i] ?? model === undefined)) say('vehicle-model', t('game.opened.different.vehicleModel', { name: model! }));
      });
      if (moved) say('vehicle-moved', t('game.opened.different.vehicleMoved'));
      const inside = cameraIn(eye);
      if (inside === 'ground') say('camera-below-ground', t('game.opened.different.cameraBelowGround'));
      if (inside === 'building') say('camera-in-building', t('game.opened.different.cameraInBuilding'));
      if (unknown) say('objects', t('game.opened.different.objects'));
      if (recipe.world.roads.length && (!game.roadEditor || !game.nav?.roads || game.roadEditor.goneCount)) say('roads', t('game.opened.different.roads'));
      const trains = w!.trains.pictureMissing;
      if (trains && w!.trains.enabled) say('trains', t('game.opened.different.trains'));
      const look = recipe.options.groundLook === undefined ? undefined : GROUND_LOOKS[recipe.options.groundLook];
      if (look && look !== w!.look) say('ground-look', t('game.opened.different.groundLook'));
      if (recipe.options.antialias !== undefined && recipe.options.antialias !== host.antialias) say('smooth-edges', t('game.opened.different.smoothEdges'));
      const { trees: t0, buildings, objects: o, roads: r, house, models: m } = recipe.leftOut;
      if (t0 || buildings || o || r) say('left-out', t('game.opened.different.leftOut'));
      if (house) say('house', t('game.opened.different.house'));
      if (m) say('models', t('game.opened.different.models'));
      return out;
    }
  }

  /** Whether this map has a block, open or not. */
  function reaches(id: string): boolean {
    let block: Block;
    try {
      block = parseBlockId(id);
    } catch {
      // (not of the Swiss grid: nobody knows where it is)
      return false;
    }
    const { x, z } = placeIn(game.worldPkg!.origin, { e: block.e + BLOCK_SIZE / 2, n: block.n + BLOCK_SIZE / 2, height: 0 });
    return host.mapAt(x, z) !== 'none';
  }

  /** What comes in time; undefined for what does not. */
  const inTime = <T>(work: Promise<T> | undefined): Promise<T | undefined> => Promise.race([work, new Promise<undefined>((r) => setTimeout(r, WAIT_MS))]);

  /** The options as they are in effect without a picture (the quality can be one for this visit). */
  function ownOptions(): PictureOptions {
    return { ...pictureOptions(prefs.options()), quality: QUALITIES.indexOf(graphics.quality) };
  }

  function useOptions(v: OpenView): void {
    applied.showPicture({ options: viewOptions(v.recipe.options, own!.options, v.graphics, v.changes), rules: v.recipe.world.race.rules });
    const o = prefs.options();
    v.scene.dress({ ...o, bikeModel: v.recipe.options.bikeModel ?? '' });
    v.box.show(v.graphics, o, { ground: host.imagery ? GROUND_LOOKS.flatMap((look, i) => (game.worldPkg?.looks.includes(look) ? [i] : [])) : [], buildings: !!game.scenery?.hasBuildingColours });
  }

  /** The changes to the world of the picture in place of the player's; undefined: the player's own again. Returns how many placed objects cannot be drawn. */
  function showWorld(recipe: PictureRecipe | undefined): number {
    const w = game.worldPkg!;
    const world = recipe?.world;
    const records: AppliedRemoval[] | undefined = world && [
      ...world.removed.trees.map(([e, n], i) => ({ id: `picture-tree-${i}`, kind: 'tree' as const, e, n })),
      ...world.removed.buildings.map((b, i) => ({ ...b, id: `picture-building-${i}`, kind: 'building' as const })),
    ];
    const racing = !!world && world.race.rules !== 'free';
    if (game.removals) game.removals.showPicture(records && { records, racing });
    else trees = applyRemovals(w, records ?? [], racing, trees);
    game.roadEditor?.showPicture(world?.roads.map((r, i) => ({ ...r, id: `picture-${i}` }) as RoadChange));
    w.trains.showPicture(
      world?.trains.map((train) => {
        const { x, y, z } = placeIn(w.origin, train);
        const heading = (train.heading * Math.PI) / 180;
        return { kind: train.kind, x, y, z, dx: Math.sin(heading), dz: -Math.cos(heading), speed: train.speed };
      }),
    );
    return objects.showPicture(world?.objects.map((o, i) => ({ ...o, id: `picture-${i}` }) as ObjectItem));
  }

  // ---------------------------------------------------------------- the ground there

  /** The road, a ramp of the race or the ground for something at a height; `airborne`: it does not stand there. */
  function groundAt(x: number, z: number, y: number, airborne = false): number | undefined {
    const w = game.worldPkg;
    if (!w) return undefined;
    const terrain = w.terrainHeightAt(x, z);
    const ground = w.network.groundAt(x, z, y, terrain, undefined, w.network.levelAt(x, z, y, terrain, undefined, airborne), airborne) ?? terrain;
    const ramp = view?.scene.rampAt(x, z, y);
    return ramp === undefined ? ground : Math.max(ramp, ground ?? ramp);
  }

  /** The vehicles, those on the ground that are in it or over it now, and whether there was one. */
  function stand(list: readonly RecipeVehicle[]): [RecipeVehicle[], boolean] {
    const { origin } = game.worldPkg!;
    let moved = false;
    const out = list.map((v) => {
      const { x, y, z } = placeIn(origin, v);
      const ground = groundAt(x, z, y, !v.grounded);
      if (!mustMove(v, ground)) return v;
      moved = true;
      return onGround(v, (e, n) => groundAt(x + e, z - n, ground!));
    });
    return [out, moved];
  }

  /** What the camera is in now. */
  function cameraIn({ x, y, z }: { x: number; y: number; z: number }): 'ground' | 'building' | undefined {
    const w = game.worldPkg!;
    const terrain = w.terrainHeightAt(x, z);
    if (terrain !== undefined && y < terrain) return w.network.tubeAt(x, z, y, 1.5, true) ? undefined : 'ground';
    const top = w.objectTopAt(x, z);
    return top !== undefined && y < top ? 'building' : undefined;
  }

  // ---------------------------------------------------------------- closing

  /** The player's own game again, as it was. */
  function close(gone: boolean): ReturnType<PauseView['close']> {
    turn++;
    if (!view || !own) return () => false;
    view.scene.dispose();
    view.box.remove();
    view = undefined;
    const before = own;
    own = undefined;
    game.seats[0].view = undefined;
    camera.near = before.near;
    camera.updateProjectionMatrix();
    graphics.waterTime = before.water;
    for (const { driving } of game.seats) if (driving) driving.hidden = false;
    if (game.races) game.races.scene.root.visible = true;
    applied.showPicture(undefined);
    showWorld(undefined);
    pause.picture.useShape(undefined);
    // (what took the view loads its own place)
    if (gone) return () => false;
    let waiting = true;
    void jumps.lookThere().finally(() => (waiting = false));
    return () => waiting && !game.disposed;
  }

  // ---------------------------------------------------------------- a file of the player

  /** Opens a file for the player, and tells them when that is not possible. */
  async function openFile(file: Blob): Promise<void> {
    const result = await open(file);
    if (result.opened || result.problem === 'closed' || game.disposed) return;
    if (pause.on) pause.picture.tell(result.text);
    else host.hud.setNote(result.text);
  }

  function choose(): void {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/png' });
    input.addEventListener('change', () => input.files?.[0] && void openFile(input.files[0]));
    input.click();
  }

  // a picture dropped on the game; other files are for the plugins
  const imageOf = (e: DragEvent): boolean => !e.defaultPrevented && [...(e.dataTransfer?.items ?? [])].some((i) => i.kind === 'file' && i.type.startsWith('image/'));
  container.addEventListener('dragover', (e) => {
    if (!imageOf(e)) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = 'copy';
  }, { signal });
  container.addEventListener('drop', (e) => {
    const file = imageOf(e) && [...e.dataTransfer!.files].find((f) => f.type.startsWith('image/'));
    if (!file) return;
    // (else the browser would open it in place of the game)
    e.preventDefault();
    void openFile(file);
  }, { signal });

  window.addEventListener('resize', () => {
    if (!view) return;
    const { picture, camera: c } = view.recipe;
    const shape = otherShape(picture, windowSize());
    const fov = windowFov(picture.format, c.fov, windowSize(), shape);
    // (a zoom of the player stays)
    if (pause.fov === view.fov) pause.fov = fov;
    view.fov = fov;
    pause.picture.useShape({ format: picture.format, screen: shape });
  }, { signal });

  return {
    open,
    choose,
    /** A picture is opened: what it shows takes the place of the race and the vehicles. Per frame; `now`: the time of the world, s. */
    update(now: number, eye: { x: number; y: number; z: number }): boolean {
      view?.scene.update(now, eye, performance.now() / 1000);
      return !!view;
    },
    /** The light of the vehicle in the picture, in place of the player's; undefined: no picture is opened. */
    light(): { headlights?: HeadlightPose; inTunnel?: boolean } | undefined {
      if (!view) return undefined;
      const headlights = view.scene.headlights;
      return headlights ? { headlights, inTunnel: !!game.worldPkg?.network.tubeAt(headlights.x, headlights.z, headlights.y + 0.5) } : {};
    },
    /** What a recipe of the picture says now, when it is saved again. */
    recipe(): ReturnType<GameRecipeHost['opened']> {
      if (!view) return undefined;
      const { player, moment, world, leftOut, options, vehicles: saved } = view.recipe;
      const now = pictureOptions(prefs.options());
      const quality = QUALITIES.indexOf(graphics.quality);
      const shown = view.scene.vehicles;
      // (what this game cannot show stays in the recipe: another map may have it)
      return { player, vehicles: [...(shown.length ? shown : saved)], options: { ...now, ...options, ...viewOptions(options, own!.options, view.graphics, view.changes), quality, antialias: host.antialias }, moment, world, leftOut };
    },
    get view() {
      return view;
    },
  };
}

export type GameOpenPicture = ReturnType<typeof makeGameOpenPicture>;
