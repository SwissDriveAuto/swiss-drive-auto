/**
 * The objects in the game: those that the player placed on the map, the sports pitches and the airports of the map, and
 * the objects that plugins show and let the player move. Placing the house is not here.
 */
import type { Group, Scene, WebGLRenderer } from 'three';
import type { ActionId } from './bindings.ts';
import { rayGround } from './design-pick.ts';
import type { ExtraObject, PluginObject } from './extra-objects.ts';
import type { GameMenu } from './game-menu.ts';
import type { GamePlacer } from './game-placer.ts';
import type { GameState } from './game-state.ts';
import type { GameTeleport } from './game-teleport.ts';
import { fromObjectPlace, toObjectPlace } from './house-place.ts';
import { HousePlacer } from './house-placer.ts';
import type { Hud } from './hud.ts';
import type { DesktopInput } from './input.ts';
import type { Graphics } from './lighting.ts';
import { t } from './locale.ts';
import { headingOf, lv95Of } from './location.ts';
import { MappedAirports } from './mapped-airports.ts';
import { MappedPitches } from './mapped-pitches.ts';
import { shownItems, type ObjectItem } from './object-doc.ts';
import { ObjectEditor } from './object-editor.ts';
import { ObjectLayer, type PlacedObjectsStore } from './object-layer.ts';
import { ObjectScene } from './object-scene.ts';
import type { SettingsPage } from './settings-page.ts';
import { projectionOf, type WorldStreamer } from './world-package.ts';

export interface GameObjectsHost extends GamePlacer {
  container: HTMLElement;
  game: Pick<GameState, 'disposed' | 'worldPkg' | 'walker' | 'driving' | 'nav' | 'races' | 'raceMap' | 'designer' | 'roadEditor'>;
  signal: AbortSignal;
  renderer: WebGLRenderer;
  scene: Scene;
  /** At the feet of the player. */
  rig: Group;
  desktop: DesktopInput;
  graphics: Graphics;
  hud: Hud;
  /** The line on the screen that says that an object nobody has reviewed is drawn. */
  previewEl: HTMLElement;
  menu: Pick<GameMenu, 'close'>;
  settingsPage: Pick<SettingsPage, 'isOpen' | 'close'>;
  boardDialog: { close(): void };
  playersDialog: { close(): void } | undefined;
  jumps: GameTeleport;
  /** The key of an action for a note: the sign on a touch screen, else the key. */
  keys(id: ActionId): string;
  askConfirm(question: string, onYes: () => void): void;
  /** Throws when the game was disposed of meanwhile. */
  alive(): void;
  /** Whether something (the map, a page, a dialog) is over the view and takes the keys. */
  viewCovered(): boolean;
  /** Whether the house or an object is placed by hand now; `placingHouse` also says that this must end first. */
  placing(): boolean;
  placingHouse(): boolean;
  leaveCar(): void;
  leaveTrain(): void;
}

export function makeGameObjects(host: GameObjectsHost) {
  const { container, game, signal, renderer, scene, rig, desktop, graphics, hud, previewEl, menu, settingsPage, boardDialog, playersDialog, jumps } = host;
  const { keys, askConfirm, alive, viewCovered, placing, placingHouse, rayAt, aheadOf, placerView, leaveCar, leaveTrain } = host;
  /** The objects placed on the map: their tool there, and what is drawn of them; and the pitches that the map has. */
  let editor: ObjectEditor | undefined;
  let objectScene: ObjectScene | undefined;
  let mappedPitches: MappedPitches | undefined;
  let mappedAirports: MappedAirports | undefined;
  /** The tool that places an object of a plugin's own, while it is open. */
  let placer: HousePlacer | undefined;
  /** The id of that object. */
  let placedObject = '';
  /** The objects of the plugins' own, by plugin. */
  const ownObjects = new Map<object, readonly PluginObject[]>();

  /** The sports pitches and the airports of the map; no grass grows on them nor on the placed objects. */
  function drawMapped(w: WorldStreamer): void {
    const { scene: drawn } = (mappedPitches = new MappedPitches((m) => graphics.fadeAtEdge(m)));
    const { scene: airports } = (mappedAirports = new MappedAirports((m) => graphics.fadeAtEdge(m)));
    scene.add(drawn.root, airports.root);
    w.grassMask = {
      bare: (x, z) => drawn.bare(x, z) || airports.bare(x, z) || !!objectScene?.bare(x, z),
      get version() {
        return drawn.version + airports.version + (objectScene?.version ?? 0);
      },
    };
  }

  /** What draws the placed objects. */
  function drawPlaced(w: WorldStreamer): ObjectScene {
    if (objectScene) return objectScene;
    const drawn = (objectScene = new ObjectScene((m) => graphics.fadeAtEdge(m), graphics.night.vtStreetLight));
    scene.add(drawn.root);
    w.grassMask ??= drawn;
    w.placed = drawn;
    return drawn;
  }

  /** Whether the objects of an opened picture are drawn, and what draws the player's own ones again. */
  let inPicture = false;
  let showAgain = (): void => objectScene?.set([], { e0: 0, n0: 0 });

  /** Draws the objects of a picture that is opened in place of the player's, or those again (undefined). The saved ones stay as they are. Returns how many this engine cannot draw. */
  function showPicture(items: readonly ObjectItem[] | undefined): number {
    inPicture = !!items;
    const w = game.worldPkg;
    if (!w) return 0;
    if (!items) {
      showAgain();
      return 0;
    }
    if (!items.length && !objectScene) return 0;
    const drawn = drawPlaced(w);
    drawn.set(items, w.origin);
    return items.length - drawn.count.objects;
  }

  /** The objects placed on the map: read, drawn and changed with the tool "Objects". */
  async function setup(w: WorldStreamer, store: PlacedObjectsStore): Promise<void> {
    const layer = await ObjectLayer.open(store, projectionOf(w.manifest));
    alive();
    const drawn = drawPlaced(w);
    editor = new ObjectEditor({
      layer,
      origin: w.origin,
      busy: () => !!game.races?.editor || !!game.races?.racing,
      opening() {
        game.raceMap?.toggleList(false);
        game.roadEditor?.close();
      },
      confirm: askConfirm,
      roadsAt: (x, z, reach, each) => w.roadLinesAt(x, z, reach, each),
      wallsNear: async (x, z, reach) => (await game.nav?.mapScreen?.data.wallsNear(x, z, reach)) ?? [],
    });
    let shown: typeof layer.items | undefined;
    const show = () => {
      // (behind an opened picture they wait)
      if (game.disposed || inPicture || shown === layer.items) return;
      shown = layer.items;
      drawn.set(shownItems(layer.items), w.origin);
    };
    show();
    showAgain = () => {
      shown = undefined;
      show();
    };
    // seen over the game and over the map, with the tool open or closed, until it is saved
    const problem = document.createElement('div');
    problem.className = 'panel save-problem';
    problem.setAttribute('role', 'alert');
    problem.hidden = true;
    container.append(problem);
    layer.changed = () => {
      show();
      editor?.layerChanged();
      problem.textContent = layer.state === 'failed' ? t('edit.object.saveFailed') : layer.state === 'conflict' ? t('edit.object.conflict') : '';
      problem.hidden = !problem.textContent;
    };
    window.addEventListener('online', () => layer.retry(), { signal });
    signal.addEventListener('abort', () => layer.close());
  }

  /** `own`: with those that plugins show. */
  function shownExtraObjects(own = false): ExtraObject[] {
    const p = game.driving?.active ? game.driving.vehicle.position : (game.walker?.position ?? rig.position);
    return game.worldPkg?.landmarks?.extrasShown(p.x, p.z, own) ?? [];
  }

  /** Says on the screen that an object that nobody has reviewed is drawn: the nearest one. */
  function markPreview(): void {
    const name = shownExtraObjects(true).find((o) => o.state === 'preview')?.name;
    const text = name === undefined ? '' : t('game.preview', { name });
    if (previewEl.textContent !== text) previewEl.textContent = text;
    previewEl.hidden = !text;
  }

  /** Hands what the plugins show to the world. */
  async function showOwnObjects(): Promise<void> {
    if (!game.worldPkg?.landmarks) return;
    const all = [...ownObjects.values()].flat();
    // only now: without such objects the check is never loaded
    const { checkPluginObject } = all.length ? await import('./extra-object-file.ts') : {};
    if (game.disposed || !game.worldPkg?.landmarks) return;
    // (a newer list has come meanwhile, and its own call shows it)
    const now = [...ownObjects.values()].flat();
    if (now.length !== all.length || now.some((o, i) => o !== all[i])) return;
    game.worldPkg.landmarks.setOwn(
      all.flatMap((raw) => {
        const checked = checkPluginObject!(raw);
        if (typeof checked !== 'string') return [checked];
        console.warn(`own objects: ${checked}`);
        return [];
      }),
    );
  }

  function groundPlace(at?: { x: number; y: number }, reach = 0): ExtraObject['place'] | undefined {
    const w = game.worldPkg;
    if (!w?.landmarks || !game.walker) return undefined;
    const terrain = (x: number, z: number): number | undefined => w.terrainHeightAt(x, z);
    const ray = at && !viewCovered() ? rayAt(at.x, at.y).ray : undefined;
    const hit = ray && rayGround(ray.origin, ray.direction, terrain, 500);
    const p = game.driving?.active ? game.driving.vehicle.position : game.walker.position;
    // (a large object is put as far away as it needs)
    const far = hit ? Math.hypot(hit.x - p.x, hit.z - p.z) : 0;
    const away = far > 0.1 ? Math.max(1, (reach + 3) / far) : 1;
    const { e, n } = hit && far > 0.1 ? lv95Of(w.origin, p.x + (hit.x - p.x) * away, p.z + (hit.z - p.z) * away) : aheadOf(reach);
    // (its front looks at the player)
    return { map: 'lv95', at: [Math.round(e * 1000) / 1000, Math.round(n * 1000) / 1000], heading: (headingOf(game.driving?.active ? game.driving.vehicle.yaw : desktop.yaw) + 180) % 360 };
  }

  /** Opens the tool for an object that is shown: `PluginObjects.move`. */
  async function moveOwnObject(id: string, save: (place: ExtraObject['place']) => Promise<void>): Promise<boolean> {
    const find = (): ExtraObject | undefined => [...ownObjects.values()].flat().find((o) => o.id === id);
    const object = find();
    const w = game.worldPkg;
    if (!object || !w?.landmarks || !game.walker || renderer.xr.isPresenting || placingHouse()) return false;
    if (game.races?.racing) {
      hud.setNote(t('edit.own.racing', { keys: keys('race-abort') }));
      return false;
    }
    menu.close(false);
    if (settingsPage.isOpen) settingsPage.close();
    boardDialog.close();
    playersDialog?.close();
    if (game.designer?.on) await game.designer.toggle(false);
    if (game.disposed || game.designer?.on) return false;
    if (game.nav?.mapOpen) game.nav.toggleMap();
    if (game.driving?.active) leaveCar();
    leaveTrain();
    const x = object.place.at[0] - w.origin.e0;
    const z = w.origin.n0 - object.place.at[1];
    const reach = Math.hypot(object.size.width, object.size.length) / 2;
    const p = game.walker.position;
    const high = p.y - (w.terrainHeightAt(x, z) ?? p.y);
    // too far away to see how it stands: the player goes near, also down from high up
    if (Math.hypot(p.x - x, p.z - z, high) > reach * 6 + 40) {
      const above = object.size.height * 0.7 + 2;
      if (!(await jumps.go(x, z + reach + 6, { yaw: 0, above, label: object.name })) || game.disposed || placing() || !find()) return false;
      desktop.pitch = game.walker.fly ? -Math.atan2(above - object.size.height / 2, reach + 6) : 0;
    }
    // near, but not in view: the player turns to it
    const yaw = Math.atan2(p.x - x, p.z - z);
    if (Math.cos(yaw - desktop.yaw) < 0.8) desktop.yaw = yaw;
    const layer = w.landmarks;
    return new Promise<boolean>((resolve) => {
      const tool = new HousePlacer(
        {
          ...placerView(),
          kind: 'own',
          title: object.name,
          async save(place) {
            await save(toObjectPlace(place));
            hud.setNote(t('edit.own.saved'));
          },
          show: (place) => void layer.moveOwn(id, toObjectPlace(place)),
          settle: () => undefined,
          hit(px, py) {
            const root = layer.ownRoot(id);
            return root && rayAt(px, py).intersectObject(root, true)[0]?.distance;
          },
          ahead: () => aheadOf(reach),
          closed() {
            placer = undefined;
            tool.dispose();
            resolve(true);
          },
        },
        fromObjectPlace(object.place),
      );
      placer = tool;
      placedObject = id;
      tool.open();
    });
  }

  /** What plugins do with objects of their own (plugins.ts `PluginObjects`). */
  const forPlugins = {
    get available() {
      return !!game.worldPkg?.landmarks;
    },
    show(objects: readonly PluginObject[], owner: object) {
      if (objects.length) ownObjects.set(owner, [...objects]);
      else ownObjects.delete(owner);
      if (placer && ![...ownObjects.values()].flat().some((o) => o.id === placedObject)) placer.drop();
      void showOwnObjects();
    },
    ground: groundPlace,
    heightAt([e, n]: ExtraObject['place']['at']) {
      const w = game.worldPkg;
      return w?.terrainHeightAt(e - w.origin.e0, w.origin.n0 - n);
    },
    move: moveOwnObject,
    buildingsUnder: (id: string) => game.worldPkg?.buildingsUnder(id),
  };

  return {
    /** What is drawn of the placed objects. */
    get scene() { return objectScene; },
    /** The tool "Objects" on the map. */
    get editor() { return editor; },
    get mappedPitches() { return mappedPitches; },
    get mappedAirports() { return mappedAirports; },
    /** The tool that places an object of a plugin's own, while it is open. */
    get placer() { return placer; },
    ownObjects: ownObjects as ReadonlyMap<object, readonly ExtraObject[]>,
    drawMapped,
    showPicture,
    setup,
    shownExtraObjects,
    markPreview,
    showOwnObjects,
    forPlugins,
  };
}
