/**
 * The house in the game: its package, where it stands on the terrain, its plinth, walls, doors and furniture, the start
 * point of each level, and the tool that places it by hand.
 */
import { Box3, BufferAttribute, BufferGeometry, Group, Mesh, MeshLambertMaterial, PlaneGeometry, Vector3, type Object3D, type Scene, type WebGLRenderer } from 'three';
import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { INTERIOR_FILES, type Manifest, type Plan, type Vec2 } from '../../tools/house/types.ts';
import type { OpeningBox } from '../../tools/map/tunnels.ts';
import { Collider } from './collider.ts';
import { houseFootprint, insetConvex, insideConvex, plinthGeometry, type Footprint } from './footprint.ts';
import type { GameOptions } from './game.ts';
import type { GamePlacer } from './game-placer.ts';
import type { GameState } from './game-state.ts';
import type { GameTeleport } from './game-teleport.ts';
import { openHouse, type HousePackage, type HouseSource } from './house-package.ts';
import { checkHousePlace, houseId, placeDoc, placeOf, samePlace, withPlace, type HousePlace } from './house-place.ts';
import { HousePlacer } from './house-placer.ts';
import type { Hud } from './hud.ts';
import type { DesktopInput } from './input.ts';
import { mergeFurniture, prepareHinges, prepareInterior } from './interior.ts';
import type { Graphics } from './lighting.ts';
import { t } from './locale.ts';
import { checkPlan, type PackageFiles } from './manifest.ts';
import { prepareSurfaces, setColourMode, type ColourMode } from './materials.ts';
import { houseBox, IDENTITY, placeHouse, toLocal, toWorld, type HousePlacement } from './placement.ts';
import { computeSpawn, type Spawn } from './spawn.ts';
import { getListed, type UserStore } from './user-store.ts';
import { disposeObject, type WorldStreamer } from './world-package.ts';
import type { CompositeWorld } from './world.ts';

export interface GameHouseHost extends GamePlacer {
  options: Pick<GameOptions, 'house' | 'userStore'>;
  /** Where the house package is served (its files are relative to it). */
  houseUrl: string;
  /** The colours at the start. */
  colours: ColourMode;
  game: Pick<GameState, 'disposed' | 'worldPkg' | 'scenery' | 'walker' | 'driving' | 'nav'>;
  signal: AbortSignal;
  renderer: WebGLRenderer;
  scene: Scene;
  desktop: DesktopInput;
  graphics: Graphics;
  world: CompositeWorld;
  hud: Hud;
  jumps: GameTeleport;
  /** Throws when the game was disposed of meanwhile. */
  alive(): void;
  /** Whether an error is the one that `alive` throws. */
  isDisposal(error: unknown): boolean;
  /** Whether the visit starts at a point of its own, not at the house. */
  startsElsewhere(): boolean;
  /** The tool that places an object of a plugin's own, while it is open. */
  objectPlacer(): HousePlacer | undefined;
  /** Whether the world has a block with ground at (x, z). */
  covers(x: number, z: number): boolean;
  leaveCar(): void;
  leaveTrain(): void;
}

interface Floor {
  level: string;
  name: string;
  root: Object3D;
}

export function makeGameHouse(host: GameHouseHost) {
  const { options, houseUrl, colours, game, signal, renderer, scene, desktop, graphics, world, hud, jumps } = host;
  const { alive, isDisposal, startsElsewhere, objectPlacer, rayAt, aheadOf, placerView, covers, leaveCar, leaveTrain } = host;
  const { userStore } = options;

  let plan: Plan | undefined;
  let floors: Floor[] = [];
  let roof: Object3D | undefined;
  let house: Group | undefined;
  /** Whether the house loaded to the end: only then the help names its keys (a failed load leaves `house` half built). */
  let houseReady = false;
  /** Where the house-local frame sits in the world (identity without a map). */
  let placement: HousePlacement = IDENTITY;
  /** The house's lowest-level outline and door fronts (house-local), for its height on the terrain and its plinth. */
  let footprint: Footprint | undefined;
  let spawns: Spawn[] = [];
  let colourMode: ColourMode = colours;
  /** Placing the house by hand (house-placer.ts); with a house, a world package and a user store only. */
  let housePlacer: HousePlacer | undefined;
  let houseTop: number | undefined;
  let houseInside: OpeningBox | undefined;

  async function fetchJson(url: string): Promise<unknown> {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return res.json();
  }

  /** The plinth's sides stand this far inside the footprint, and the terrain is cut this far inside it, m (so the plinth always covers the cut edge). */
  const PLINTH_INSET = 0.02;
  const CUT_INSET = 0.05;
  /** The plinth reaches this far below the lowest ground under the footprint, m. */
  const PLINTH_DEPTH = 0.5;

  /** A plain base under the lowest level, from inside its slab down below the lowest ground under the house (house-local). */
  function shapePlinth(mesh: Mesh, fp: Footprint, groundMin: number | undefined): void {
    const top = fp.floor - fp.slab / 2;
    const bottom = (groundMin ?? Infinity) - PLINTH_DEPTH - placement.y;
    mesh.geometry.dispose();
    // no ground below the floor (a house in the air has ground, one off the map has none): nothing to stand on
    mesh.geometry = bottom < top ? plinthGeometry(insetConvex(fp.outline, PLINTH_INSET), top, bottom) : new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(0), 3));
  }

  /** The package's manifest (its own place), for placing the house again. */
  let housePackage: Manifest | undefined;
  let plinth: Mesh | undefined;
  /** What of the house collides, as one part of the world (its furniture is another). */
  let houseRoots: Object3D[] = [];

  /** The placement of the house at `place`, on the terrain as it is loaded now; the terrain is cut there. */
  function placeOnTerrain(w: WorldStreamer, m: Manifest): void {
    placement = placeHouse(m, w.origin, (x, z) => w.terrainHeightAt(x, z), footprint);
    if (footprint) w.cutTerrain(outlineInWorld(footprint, placement));
  }

  const outlineInWorld = (fp: Footprint, at: HousePlacement): Vec2[] =>
    insetConvex(fp.outline, CUT_INSET).map(([x, z]) => {
      const p = toWorld(at, x, 0, z);
      return [p.x, p.z];
    });

  /** Moves the house to a place at once: what one sees of it. Its walls stop nobody until `settleHouse`. */
  function showHouse(place: HousePlace): void {
    if (!house || !game.worldPkg || !housePackage) return;
    placeOnTerrain(game.worldPkg, withPlace(housePackage, place));
    if (plinth && footprint) shapePlinth(plinth, footprint, placement.ground?.min);
    house.position.set(placement.x, placement.y, placement.z);
    house.rotation.y = placement.yaw;
    house.updateMatrix();
    house.updateMatrixWorld(true);
    graphics.renewShadows(true);
    houseTop = houseInside = undefined;
    world.remove('house');
    world.remove('interior');
  }

  /** The house stands still at its new place: its walls, its furniture and doors, the levels' start points and the trees around it. */
  function settleHouse(): void {
    interior?.placed();
    addHouseCollision();
    placeSpawns();
    game.worldPkg?.settleCut();
    if (!startsElsewhere()) game.walker?.respawnTo.set(placement.x, (game.worldPkg?.terrainHeightAt(placement.x, placement.z) ?? placement.y) + 2, placement.z);
  }

  /** The collision parts of the house where it stands now, each built the first time someone comes near. */
  function addHouseCollision(): void {
    const box = new Box3();
    for (const r of houseRoots) box.expandByObject(r);
    world.add({ name: 'house', box: box.expandByScalar(1), make: () => Collider.fromObjects(houseRoots) });
    const furniture = interior?.collider;
    if (interior && furniture) world.add({ name: 'interior', box: interior.bounds, make: () => furniture });
  }

  /** The start point of every level: computed in the house frame and placed in the world. */
  function placeSpawns(): void {
    const room = interior;
    const point = new Vector3();
    const clear = room ? (x: number, y: number, z: number) => room.spawnClear(house!.localToWorld(point.set(x, y, z))) : undefined;
    spawns = floors.map((f) => {
      const s = computeSpawn(plan!, f.level, 0.2, clear);
      const p = toWorld(placement, s.x, s.y, s.z);
      return { ...s, ...p, yaw: s.yaw + placement.yaw };
    });
  }

  let interior: ReturnType<typeof prepareInterior> | undefined;
  /** The doors of the house itself. */
  let houseDoors: ReturnType<typeof prepareHinges> | undefined;

  async function loadHouse(files: PackageFiles, housePlan: Plan, loader: Pick<GLTFLoader, 'loadAsync'>, interiorFile: string | undefined): Promise<number> {
    const [floorScenes, roofScene] = await Promise.all([Promise.all(files.floors.map((f) => loader.loadAsync(f.url))), files.roof ? loader.loadAsync(files.roof) : undefined]);
    if (game.disposed) {
      for (const g of [...floorScenes, roofScene]) if (g) disposeObject(g.scene);
      alive();
    }
    house = new Group();
    house.name = 'house';
    floors = files.floors.map((f, i) => ({ level: f.level, name: f.name, root: floorScenes[i]!.scene }));
    for (const f of floors) house.add(f.root);
    if (roofScene) {
      roof = roofScene.scene;
      house.add(roof);
    }
    const structure = [...house.children];
    if (game.scenery && footprint) {
      plinth = new Mesh(new BufferGeometry(), new MeshLambertMaterial({ color: 0x9a968d }));
      plinth.name = plinth.userData.kind = 'plinth';
      shapePlinth(plinth, footprint, placement.ground?.min);
      structure.push(plinth);
      house.add(plinth);
    }
    const surfaces = prepareSurfaces(house);
    setColourMode(house, colourMode);
    house.position.set(placement.x, placement.y, placement.z);
    house.rotation.y = placement.yaw;
    const roots: Object3D[] = [house];
    if (!game.scenery) {
      // A ground plane just below the lowest floor, so one can walk out of the door.
      const lowest = Math.min(...housePlan.levels.map((l) => l.elevation));
      const ground = new Mesh(new PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new MeshLambertMaterial({ color: 0x7d9468 }));
      ground.position.y = lowest - 0.02;
      ground.name = 'ground';
      roots.push(ground);
    }
    for (const r of roots) graphics.adopt(r, { cast: r.name !== 'ground', ...(r.name === 'ground' ? {} : { lamps: 'rooms' }) });
    scene.add(...roots);
    // The house is static: compute matrices once.
    for (const root of roots) {
      root.updateMatrixWorld(true);
      root.traverse((o) => (o.matrixAutoUpdate = false));
    }
    houseDoors = prepareHinges(house);
    // the furniture has its own collision part; the doors are not solid
    houseRoots = [...structure, ...roots.slice(1)];
    // Attach after the static pass. Door hinges need live transforms.
    if (interiorFile) {
      try {
        const model = (await loader.loadAsync(houseUrl + interiorFile)).scene;
        if (game.disposed) {
          disposeObject(model);
          alive();
        }
        model.name = 'interior';
        house.add(model);
        interior = prepareInterior(model);
        mergeFurniture(model);
        graphics.adopt(model, { lamps: 'rooms' });
      } catch (error) {
        if (isDisposal(error)) throw error;
        house.getObjectByName('interior')?.removeFromParent();
        interior = undefined;
        console.warn('[viewer] Could not load optional house interior', error);
      }
    }
    addHouseCollision();
    placeSpawns();
    return surfaces;
  }

  /** Why the host's house (`house: { resolve }`) could not be loaded; the game then runs without it. */
  let houseError: unknown;

  /** The host's house, read and checked; undefined, with the reason in the console, when that fails. */
  async function readCheckedHouse(source: HouseSource): Promise<HousePackage | undefined> {
    try {
      const pkg = await openHouse(source, { signal });
      if (!pkg.checked) console.info('[viewer] house: its manifest has no checksums, so the content of its files is not checked (npm run house -- checksums <dir>)');
      return pkg;
    } catch (err) {
      houseError = err;
      if (!game.disposed) console.warn(`[viewer] the house could not be loaded, starting without it: ${err instanceof Error ? err.message : 'unknown error'}`);
      return undefined;
    }
  }

  /** Where the player put this package's house, if they did (undefined also when it cannot be read: a note says so). */
  async function readHousePlace(m: Manifest): Promise<HousePlace | undefined> {
    try {
      const doc = userStore && (await getListed(userStore, 'houses', houseId(m)));
      return doc === undefined ? undefined : checkHousePlace(doc);
    } catch (err) {
      console.error('[house] the saved place could not be read; the house stands at its own', err);
      hud.setNote(t('edit.house.loadFailed', { error: err instanceof Error ? err.message : String(err) }));
      return undefined;
    }
  }

  /** The distance from the house's middle to its farthest corner, m. */
  const houseReach = (): number => (footprint && housePackage ? Math.max(...footprint.outline.map(([x, z]) => Math.hypot(x - housePackage!.anchor.local[0], z - housePackage!.anchor.local[1]))) : 8);

  /** Takes the package that was read: its manifest where the player put the house, its plan and its outline. */
  async function open(checkedHouse: HousePackage | undefined, houseJson: unknown, houseFiles: PackageFiles | undefined, onMap: boolean): Promise<Manifest | undefined> {
    housePackage = houseJson as Manifest | undefined;
    // where the player put it, if anywhere
    const savedPlace = housePackage && onMap ? await readHousePlace(housePackage) : undefined;
    alive();
    const houseManifest = housePackage && savedPlace ? withPlace(housePackage, savedPlace) : housePackage;
    if (houseFiles) {
      plan = checkedHouse?.plan ?? checkPlan(await fetchJson(houseFiles.plan));
      alive();
      footprint = houseFootprint(plan);
    }
    return houseManifest;
  }

  /** Loads what `open` took; the help names the keys of the house from then on. */
  async function load(houseFiles: PackageFiles, plan: Plan, checkedHouse: HousePackage | undefined, loader: GLTFLoader): Promise<number> {
    const furnished = options.house?.interior;
    const surfaces = await loadHouse(houseFiles, plan, checkedHouse?.loader ?? loader, furnished === true ? (checkedHouse?.interior ?? INTERIOR_FILES[0]) : furnished || undefined);
    alive();
    houseReady = true;
    return surfaces;
  }

  function makeHousePlacer(store: UserStore, saved: HousePlace): HousePlacer {
    return new HousePlacer(
      {
        ...placerView(),
        kind: 'house',
        title: t('edit.house.open'),
        async save(place) {
          const id = houseId(housePackage!);
          if (samePlace(place, placeOf(housePackage!))) await store.remove('houses', id);
          else await store.put('houses', id, placeDoc(id, place));
          hud.setNote(t('edit.house.saved'));
        },
        own: placeOf(housePackage!),
        show: showHouse,
        settle: settleHouse,
        hit: (x, y) => house && rayAt(x, y).intersectObject(house, true)[0]?.distance,
        ahead: () => aheadOf(houseReach()),
      },
      saved,
    );
  }

  /** The "Your house" entry of the "Edit map" menu: to the house, flying beside it, with the tool on. A house that stands off the map comes to the player. */
  async function openHousePlacer(placer: HousePlacer): Promise<void> {
    if (placing() || !game.walker || renderer.xr.isPresenting) return;
    if (game.nav?.mapOpen) game.nav.toggleMap();
    if (game.driving?.active) leaveCar();
    leaveTrain();
    game.walker.fly = true;
    if (!covers(placement.x, placement.z)) {
      placer.open();
      placer.bringHere();
      return;
    }
    const back = houseReach() + 14;
    if (Math.hypot(game.walker.position.x - placement.x, game.walker.position.z - placement.z) > back + 30) {
      if (!(await jumps.go(placement.x, placement.z + back, { yaw: 0, above: 9, label: t('edit.house.open') })) || game.disposed) return;
      desktop.pitch = -0.3;
    }
    placer.open();
  }

  const placing = (): boolean => !!objectPlacer() || !!housePlacer?.on;

  /** While the house or an object is placed: says that this must end first. */
  function placingHouse(): boolean {
    if (!placing()) return false;
    hud.setNote(t(objectPlacer() ? 'edit.own.first' : 'edit.house.first'));
    return true;
  }

  /** The outline of the house where the package puts it, in the world. */
  const ownOutline = (origin: WorldStreamer['origin']): Vec2[] | undefined => footprint && outlineInWorld(footprint, placeHouse(housePackage!, origin, () => undefined));

  /** The top of the house where it stands now. */
  const top = (house: Group): number => houseTop ?? (houseTop = new Box3().setFromObject(house).max.y);

  /** The box around the lowest level of the house, up to its top. */
  function inside(): OpeningBox | undefined {
    if (house && plan && !houseInside) {
      const fp = footprint ?? houseFootprint(plan);
      houseTop ??= new Box3().setFromObject(house).max.y;
      if (fp) houseInside = houseBox(fp, placement, houseTop);
    }
    return houseInside;
  }

  /** Whether (x, z) lies over the house's lowest level outline. */
  function overHouse(x: number, z: number): boolean {
    if (!house || !footprint) return false;
    const local = toLocal(placement, x, 0, z);
    return insideConvex([local.x, local.z], footprint.outline);
  }

  /** The colours of the house: by surface kind, or from the plan finishes. */
  function switchColours(): void {
    colourMode = colourMode === 'kind' ? 'finish' : 'kind';
    if (house) setColourMode(house, colourMode);
    hud.setNote(colourMode === 'kind' ? t('game.colours.kind') : t('game.colours.finish'));
  }

  function setupPlacer(store: UserStore, m: Manifest): void {
    housePlacer = makeHousePlacer(store, placeOf(m));
  }

  return {
    get plan() { return plan; },
    get floors() { return floors; },
    get roof() { return roof; },
    get house() { return house; },
    get ready() { return houseReady; },
    /** Why the host's house could not be loaded. */
    get error() { return houseError; },
    get placement() { return placement; },
    get footprint() { return footprint; },
    get spawns() { return spawns; },
    get doors() { return houseDoors; },
    get interior() { return interior; },
    /** The tool that places the house by hand. */
    get placer() { return housePlacer; },
    readChecked: readCheckedHouse,
    open,
    load,
    ownOutline,
    placeOnTerrain,
    top,
    inside,
    overHouse,
    switchColours,
    setupPlacer,
    openPlacer: openHousePlacer,
    placing,
    placingHouse,
  };
}
