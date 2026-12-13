/**
 * Village Twin viewer: loads the house package served at `./house/` and,
 * when served, the village package at `./village/` (terrain, aerial imagery,
 * buildings; the house is placed in it by its anchor). One walks or flies on
 * the desktop (pointer lock, W/S walk, A/D turn) or in a WebXR headset
 * (Quest 2 browser). On the desktop V gets into a car on the nearest
 * village road (driving mode, see drive.ts) and out again. See viewer/README.md.
 */
import {
  Group,
  Mesh,
  MeshLambertMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Vector3,
  Box3,
  WebGLRenderer,
  type Object3D,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRButton } from 'three/examples/jsm/webxr/VRButton.js';
import type { Plan, Vec2 } from '../../tools/house/types.ts';
import { Collider } from './collider.ts';
import { IDENTITY, placeHouse, toWorld, type HousePlacement } from './placement.ts';
import { houseFootprint, insetConvex, insideConvex, plinthGeometry, type Footprint } from './footprint.ts';
import { loadVillage, type BuildingStyle, type LoadedVillage } from './village.ts';
import { CompositeWorld } from './world.ts';
import { Hud } from './hud.ts';
import { DesktopInput, SnapTurn, XrInput, type Action } from './input.ts';
import { GamepadInput, type PadMode } from './gamepad.ts';
import { checkPlan, packageFiles, type PackageFiles } from './manifest.ts';
import type { Manifest } from '../../tools/house/types.ts';
import { prepareSurfaces, setColourMode, type ColourMode } from './materials.ts';
import { computeSpawn, stairPath, type Spawn } from './spawn.ts';
import { FrameWindow, Measurement, formatSummary, type FrameSummary } from './stats.ts';
import { PathFollower, Walker } from './walker.ts';
import { Driving } from './drive.ts';
import { DriveHud } from './drive-hud.ts';
import { checkRoadLines, RoadNetwork } from './roadnet.ts';
import { nextQuality, parseQuality } from './graphics.ts';
import { Graphics } from './lighting.ts';

const params = new URLSearchParams(location.search);
const HOUSE_URL = './house/';
const VILLAGE_URL = './village/';
const EYE_HEIGHT = 1.6;
/** Keyboard turn rate, radians per second. */
const TURN_SPEED = 1.8;
const WALK_SPEED = 1.4;
const RUN_SPEED = 3;
const FLY_SPEED = 4;
/** Fly speed over the village, m/s; Shift multiplies any fly speed by FAST_FLY. */
const VILLAGE_FLY_SPEED = 40;
const FAST_FLY = 5;
const VR_SPEED = 1.5;
/** Gamepad look rates at full right-stick deflection, radians per second. */
const PAD_TURN = 2.6;
const PAD_PITCH = 1.8;
const MEASURE_MS = 30_000;
const numberParam = (name: string, fallback: number) => {
  const v = Number(params.get(name));
  return params.has(name) && Number.isFinite(v) ? v : fallback;
};

// ---------------------------------------------------------------- renderer, scene

const app = document.getElementById('app')!;
const statusEl = document.getElementById('status')!;
const helpEl = document.getElementById('help')!;
const attributionEl = document.getElementById('attribution')!;
const hud = new Hud(document.getElementById('stats')!, document.getElementById('message')!);
const driveHud = new DriveHud(document.getElementById('drive')!);

const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
// Quest 2: full-resolution eye buffers are affordable for a simple house; foveation keeps the edges cheap.
renderer.xr.setFramebufferScaleFactor(numberParam('fb', 1));
renderer.xr.setFoveation(numberParam('foveation', 1));
app.appendChild(renderer.domElement);
document.body.appendChild(VRButton.createButton(renderer));

const scene = new Scene();
// Lights, sky, fog and shadows by graphics quality (O cycles, `?quality=low|medium|high`); WebXR always gets low (see lighting.ts).
const graphics = new Graphics(renderer, scene, parseQuality(params.get('quality')));

const rig = new Group(); // at the feet; the camera is the head
const camera = new PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.05, 500);
camera.position.y = EYE_HEIGHT;
rig.add(camera);
scene.add(rig);
hud.attachTo(camera);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---------------------------------------------------------------- state

interface Floor {
  level: string;
  name: string;
  root: Object3D;
}
let plan: Plan | undefined;
let floors: Floor[] = [];
let roof: Object3D | undefined;
let house: Group | undefined;
let village: LoadedVillage | undefined;
/** Where the house-local frame sits in the world (identity without a village). */
let placement: HousePlacement = IDENTITY;
/** The house's lowest-level outline and door fronts (house-local), for its height on the terrain and its plinth. */
let footprint: Footprint | undefined;
let flySpeed = FLY_SPEED;
let walker: Walker | undefined;
const world = new CompositeWorld();
let spawns: Spawn[] = [];
let colourMode: ColourMode = params.get('colours') === 'finish' ? 'finish' : 'kind';
/** Roads and paths over the village imagery; `?roads=0` starts without them. */
let showRoads = params.get('roads') !== '0';
/** Village building look; `?buildings=plain` starts with the plain two-colour look. */
let buildingStyle: BuildingStyle = params.get('buildings') === 'plain' ? 'plain' : 'coloured';
let autopilot: { path: PathFollower; resolve: (arrived: boolean) => void; until: number } | undefined;
let measurement: Measurement | undefined;
let lastSummary: FrameSummary | undefined;
const frames = new FrameWindow(1000);
let cpuMs = 0;
let lastRender = { calls: 0, triangles: 0 };
/** Driving mode, made on the first V press (undefined until then or without a village). */
let driving: Driving | undefined;
let drivingLoad: Promise<Driving | string> | undefined;

const desktop = new DesktopInput(renderer.domElement, onAction);
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement === renderer.domElement) helpEl.hidden = true;
});
const xrInput = new XrInput(onAction);
/** Gamepad on the desktop; `?invertY=1` makes pushing the right stick up look down. */
const gamepad = new GamepadInput(onAction, { invertY: params.get('invertY') === '1' });
let carWasHit = false;
let carSpeed = 0;
const snap = new SnapTurn(30);
let xrRecentre = false;

// ---------------------------------------------------------------- loading

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

/** The JSON at `url`, or undefined when the server does not have it (404). */
async function fetchOptionalJson(url: string): Promise<unknown> {
  const res = await fetch(url, { cache: 'no-store' });
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

/** The plinth's sides stand this far inside the footprint, and the terrain is cut this far inside it, m (so the plinth always covers the cut edge). */
const PLINTH_INSET = 0.02;
const CUT_INSET = 0.05;
/** The plinth reaches this far below the lowest ground under the footprint, m. */
const PLINTH_DEPTH = 0.5;

/** A plain base under the lowest level, from inside its slab down below the lowest ground under the house (house-local). */
function makePlinth(fp: Footprint, groundMin: number): Mesh | undefined {
  const top = fp.floor - fp.slab / 2;
  const bottom = groundMin - PLINTH_DEPTH - placement.y;
  if (bottom >= top) return undefined;
  const mesh = new Mesh(plinthGeometry(insetConvex(fp.outline, PLINTH_INSET), top, bottom), new MeshLambertMaterial({ color: 0x9a968d }));
  mesh.name = 'plinth';
  mesh.userData.kind = 'plinth';
  return mesh;
}

async function loadHouse(files: PackageFiles, housePlan: Plan, loader: GLTFLoader): Promise<number> {
  const [floorScenes, roofScene] = await Promise.all([Promise.all(files.floors.map((f) => loader.loadAsync(f.url))), files.roof ? loader.loadAsync(files.roof) : undefined]);
  house = new Group();
  house.name = 'house';
  floors = files.floors.map((f, i) => ({ level: f.level, name: f.name, root: floorScenes[i]!.scene }));
  for (const f of floors) house.add(f.root);
  if (roofScene) {
    roof = roofScene.scene;
    house.add(roof);
  }
  const plinth = village && footprint && placement.ground ? makePlinth(footprint, placement.ground.min) : undefined;
  if (plinth) house.add(plinth);
  const surfaces = prepareSurfaces(house);
  setColourMode(house, colourMode);
  house.position.set(placement.x, placement.y, placement.z);
  house.rotation.y = placement.yaw;
  const roots: Object3D[] = [house];
  if (!village) {
    // A ground plane just below the lowest floor, so one can walk out of the door.
    const lowest = Math.min(...housePlan.levels.map((l) => l.elevation));
    const ground = new Mesh(new PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new MeshLambertMaterial({ color: 0x7d9468 }));
    ground.position.y = lowest - 0.02;
    ground.name = 'ground';
    roots.push(ground);
  }
  for (const r of roots) graphics.adopt(r, { cast: r.name !== 'ground' });
  scene.add(...roots);
  // The house is static: compute matrices once.
  for (const root of roots) {
    root.updateMatrixWorld(true);
    root.traverse((o) => (o.matrixAutoUpdate = false));
  }
  const t0 = performance.now();
  const collider = Collider.fromObjects(roots);
  const box = new Box3();
  for (const r of roots) box.expandByObject(r);
  world.add({ name: 'house', box: box.expandByScalar(1), make: () => collider });
  console.info(`[viewer] house: ${collider.triangleCount} collision triangles (BVH ${(performance.now() - t0).toFixed(0)} ms)`);
  // spawn points are computed in the house frame and placed in the world
  spawns = floors.map((f) => {
    const s = computeSpawn(housePlan, f.level);
    const p = toWorld(placement, s.x, s.y, s.z);
    return { ...s, ...p, yaw: s.yaw + placement.yaw };
  });
  return surfaces;
}

async function load(): Promise<void> {
  const served = (await fetchOptionalJson('./packages.json')) as { house?: boolean; village?: boolean } | undefined;
  const [houseJson, villageJson] = await Promise.all([
    served?.house === false ? undefined : fetchOptionalJson(`${HOUSE_URL}manifest.json`),
    served?.village === false ? undefined : fetchOptionalJson(`${VILLAGE_URL}manifest.json`),
  ]);
  if (!houseJson && !villageJson) throw new Error('the server has neither a house nor a village package');
  const houseFiles = houseJson ? packageFiles(houseJson, HOUSE_URL) : undefined;
  const houseManifest = houseJson as Manifest | undefined;
  if (houseFiles) {
    plan = checkPlan(await fetchJson(houseFiles.plan));
    footprint = houseFootprint(plan);
  }
  const loader = new GLTFLoader();
  const info: string[] = [];

  if (villageJson) {
    const egid = houseManifest?.building?.egid;
    const t0 = performance.now();
    village = await loadVillage(villageJson, VILLAGE_URL, loader, {
      hideEgids: typeof egid === 'number' ? [egid] : [],
      anisotropy: renderer.capabilities.getMaxAnisotropy(),
      world,
      onProgress: (done, total) => (statusEl.textContent = `Loading village… ${done}/${total} chunks`),
    });
    village.roads.visible = showRoads;
    buildingStyle = village.setBuildingStyle(buildingStyle);
    scene.add(village.root);
    const m = village.manifest;
    // a 3 km scene: see across it, fade out the edge
    graphics.setVillage(m.size, {
      minX: Math.min(...m.chunks.map((c) => c.minX)),
      maxX: Math.max(...m.chunks.map((c) => c.maxX)),
      minZ: Math.min(...m.chunks.map((c) => c.minZ)),
      maxZ: Math.max(...m.chunks.map((c) => c.maxZ)),
    });
    camera.far = m.size * 3;
    camera.updateProjectionMatrix();
    flySpeed = VILLAGE_FLY_SPEED;
    attributionEl.textContent = `Geodata ${m.attribution} (${m.sources.map((s) => `${s.dataset} ${s.dates.join('/')}`).join(', ')})`;
    attributionEl.hidden = false;
    info.push(`village ${m.size / 1000} km, ${m.chunks.length} chunks, ${village.buildings} buildings${village.hidden.length ? ` (${village.hidden.length} replaced by the house)` : ''} in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    if (houseManifest) {
      placement = placeHouse(houseManifest, m.origin, (x, z) => village!.terrainHeightAt(x, z), footprint);
      if (footprint) {
        // the ground under the house is cut away: no slope pokes through the ground floor
        village.cutTerrain(
          insetConvex(footprint.outline, CUT_INSET).map(([x, z]) => {
            const w = toWorld(placement, x, 0, z);
            return [w.x, w.z];
          }),
        );
      }
    }
    graphics.adoptVillage(village.root, village.roads);
  }
  if (houseFiles && plan) {
    const surfaces = await loadHouse(houseFiles, plan, loader);
    info.push(`${floors.length} floor(s)${roof ? ' + roof' : ''}, ${surfaces} surfaces`);
  }

  const lowest = village ? Math.min(...village.manifest.chunks.map((c) => c.bounds.min[1])) : 0;
  walker = new Walker(world, { killY: lowest - 50 });
  if (village) {
    // fly in over the site centre, looking north at it
    const ground = village.terrainHeightAt(0, 0) ?? 0;
    const back = Math.min(400, village.manifest.size / 4);
    walker.respawnTo.set(0, ground + 2, 0);
    walker.fly = true;
    teleport(0, ground + 180, back, 0);
    desktop.pitch = -Math.atan2(180, back);
    hud.setNote('Flying over the village: F to land and walk, 1…9 to enter the house');
  } else {
    const start = spawns[0]!;
    walker.respawnTo.set(start.x, start.y, start.z);
    setLevel(0);
  }
  statusEl.textContent = `Loaded: ${info.join('; ')}.`;
  console.info(`[viewer] loaded ${info.join('; ')}`);
}

// ---------------------------------------------------------------- actions

function currentLevelIndex(): number {
  if (!walker || !plan) return 0;
  const y = walker.position.y - placement.y + 0.3;
  let best = 0;
  floors.forEach((f, i) => {
    const elev = plan!.levels.find((l) => l.id === f.level)?.elevation ?? 0;
    const bestElev = plan!.levels.find((l) => l.id === floors[best]!.level)?.elevation ?? 0;
    if (elev <= y && elev >= bestElev) best = i;
  });
  return best;
}

function teleport(x: number, y: number, z: number, yaw?: number): void {
  if (!walker) return;
  if (walker.fly) walker.position.set(x, y, z);
  else walker.teleport(x, y, z);
  if (yaw !== undefined) {
    desktop.yaw = yaw;
    desktop.pitch = 0;
    rig.rotation.y = yaw;
  }
  rig.position.copy(walker.position);
  xrRecentre = true;
}

function setLevel(i: number): void {
  const s = spawns[i];
  if (!s) return;
  autopilot = undefined;
  // over the village, jumping to a level means landing in the house
  if (village && walker) walker.fly = false;
  teleport(s.x, s.y, s.z, s.yaw);
  hud.setNote(`Level ${floors[i]!.name}`);
}

/** Walks the walker along `points` with normal collision; resolves with whether it arrived. */
function walk(points: Vec2[], speed = 1.2, maxSeconds = 60): Promise<boolean> {
  autopilot?.resolve(false);
  return new Promise((resolve) => {
    autopilot = { path: new PathFollower(points, speed), resolve, until: performance.now() + maxSeconds * 1000 };
  });
}

/** Walks the stair that starts (or, going down, ends) on the current level. */
function walkStairs(): Promise<boolean> {
  if (!plan) return Promise.resolve(false);
  const level = floors[currentLevelIndex()]!.level;
  const up = (plan.stairs ?? []).find((s) => s.fromLevel === level);
  const down = (plan.stairs ?? []).find((s) => s.toLevel === level);
  const stair = up ?? down;
  if (!stair) {
    hud.setNote(`No stair on level ${level}`);
    return Promise.resolve(false);
  }
  const path = stairPath(stair).map(([x, z]): Vec2 => {
    const p = toWorld(placement, x, 0, z);
    return [p.x, p.z];
  });
  if (!up) path.reverse();
  hud.setNote(`Autopilot: stair ${stair.id} ${up ? 'up' : 'down'}`);
  return walk([[walker!.position.x, walker!.position.z], ...path]).then((ok) => {
    const p = walker!.position;
    hud.setNote(`Autopilot ${ok ? 'arrived' : 'stuck'} at x ${p.x.toFixed(2)}, y ${p.y.toFixed(2)}, z ${p.z.toFixed(2)}`);
    return ok;
  });
}

function measure(ms = MEASURE_MS): Promise<FrameSummary> {
  return new Promise((resolve) => {
    hud.setNote(`Measuring ${ms / 1000} s… keep still or walk normally.`);
    measurement = new Measurement(ms, (s) => {
      lastSummary = s;
      const presenting = renderer.xr.isPresenting;
      const text = `${presenting ? 'VR' : 'Desktop'} ${formatSummary(s)}; ${lastRender.calls} draw calls, ${lastRender.triangles} triangles${presenting ? ' (both eyes)' : ''}`;
      console.info(`[viewer] frame-rate measurement: ${text}`, { ...s, ...lastRender, presenting });
      hud.setNote(text);
      measurement = undefined;
      resolve(s);
    });
  });
}

function onAction(a: Action): void {
  if (!walker) return;
  if (driving?.active && (a === 'fly' || a === 'jump' || a === 'stairs' || a.startsWith('level-'))) {
    // Space is the handbrake while driving; moving the walker waits until one is out of the car
    if (a !== 'jump') hud.setNote('Leave the car first (V)');
    return;
  }
  if (a.startsWith('level-') && /\d$/.test(a)) return setLevel(Number(a.slice('level-'.length)));
  switch (a) {
    case 'drive':
      void toggleDriving();
      break;
    case 'drive-view':
      if (!driving?.active) break;
      driving.view = driving.view === 'chase' ? 'hood' : 'chase';
      desktop.yaw = desktop.pitch = 0;
      break;
    case 'drive-reset':
      if (!driving?.active) break;
      hud.setNote(driving.reset() ? 'Car put back on the road' : 'No road near to put the car on');
      break;
    case 'drive-run':
      if (!driving?.active) break;
      driving.newRun(driving.seed + 1);
      hud.setNote(`New checkpoint run (number ${driving.seed}): drive to the green start gate`);
      break;
    case 'fly':
      walker.fly = !walker.fly;
      hud.setNote(walker.fly ? 'Fly / no-clip on' : 'Fly off: walking');
      break;
    case 'roof':
      if (roof) roof.visible = !roof.visible;
      break;
    case 'colours':
      colourMode = colourMode === 'kind' ? 'finish' : 'kind';
      if (house) setColourMode(house, colourMode);
      hud.setNote(colourMode === 'kind' ? 'Colours by surface kind' : 'Colours from the plan finishes');
      break;
    case 'roads':
      if (!village) break;
      showRoads = !showRoads;
      village.roads.visible = showRoads;
      hud.setNote(village.roads.children.length ? (showRoads ? 'Roads and paths on' : 'Roads and paths off: plain aerial imagery') : 'This village package has no roads');
      break;
    case 'buildings':
      if (!village) break;
      if (!village.hasBuildingColours) {
        hud.setNote('This village package has no building colours (rebuild it with npm run village:build)');
        break;
      }
      buildingStyle = village.setBuildingStyle(buildingStyle === 'coloured' ? 'plain' : 'coloured');
      hud.setNote(buildingStyle === 'coloured' ? 'Buildings coloured: roofs from the aerial imagery, plaster walls' : 'Buildings plain: one wall and one roof colour');
      break;
    case 'measure':
      if (!measurement) void measure();
      break;
    case 'quality':
      if (renderer.xr.isPresenting) break;
      graphics.setQuality(nextQuality(graphics.quality));
      hud.setNote(`Graphics ${graphics.quality}: ${QUALITY_NOTES[graphics.quality]}`);
      break;
    case 'help':
      helpEl.hidden = !helpEl.hidden;
      break;
    case 'hud':
      hud.panel.visible = !hud.panel.visible;
      break;
    case 'level-up':
      setLevel((currentLevelIndex() + 1) % floors.length);
      break;
    case 'level-down':
      setLevel((currentLevelIndex() - 1 + floors.length) % floors.length);
      break;
    case 'stairs':
      void walkStairs();
      break;
    case 'jump':
      if (walker.fly) break;
      walker.jump();
      break;
  }
}

renderer.xr.addEventListener('sessionstart', () => {
  graphics.setXr(true);
  if (driving?.active) leaveCar();
  xrRecentre = true;
  hud.panel.visible = true;
  helpEl.hidden = true;
});
renderer.xr.addEventListener('sessionend', () => {
  graphics.setXr(false);
  hud.panel.visible = false;
  camera.position.set(0, EYE_HEIGHT, 0);
  camera.quaternion.identity();
  rig.rotation.set(0, desktop.yaw, 0);
  if (walker) rig.position.copy(walker.position);
});

// ---------------------------------------------------------------- driving

function localStore(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined; // storage disabled: best times last for the session only
  }
}

/** Loads the road centrelines and makes the driving mode, or says why it cannot. */
async function makeDriving(): Promise<Driving | string> {
  if (!village) return 'Driving needs a village: start the viewer with VT_VILLAGE_DIR';
  const lines = village.manifest.roads?.lines;
  if (!lines) return 'This village package has no road centrelines: rebuild it with npm run village:build to drive';
  const roads = new RoadNetwork(checkRoadLines(await fetchJson(`${VILLAGE_URL}${lines.file}`)).lines);
  const half = village.manifest.size / 2;
  const d = new Driving(
    {
      roads,
      terrainHeightAt: village.terrainHeightAt,
      // buildings and the house stop the car; the terrain is its ground, not a wall
      obstacles: world.subset((name) => name === 'house' || name.startsWith('buildings/')),
      bounds: { min: -half, max: half },
      runStart: { x: 0, z: 0 },
    },
    localStore(),
  );
  graphics.adopt(d.model.root);
  scene.add(d.model.root, d.markers);
  return d;
}

async function toggleDriving(): Promise<void> {
  if (!walker) return;
  if (renderer.xr.isPresenting) return; // desktop only
  if (driving?.active) return leaveCar();
  autopilot?.resolve(false);
  autopilot = undefined;
  drivingLoad ??= makeDriving().catch((err: unknown) => {
    drivingLoad = undefined;
    return `Could not load the roads: ${err instanceof Error ? err.message : String(err)}`;
  });
  const d = await drivingLoad;
  if (typeof d === 'string') {
    hud.setNote(d);
    return;
  }
  driving = d;
  const msg = d.enter(walker, desktop.yaw);
  if (msg) {
    hud.setNote(msg);
    return;
  }
  // while driving, the mouse look turns the camera around the car
  desktop.yaw = desktop.pitch = 0;
  driveHud.visible = true;
  hud.setNote(
    gamepad.active
      ? 'Driving: RT / LT throttle and brake, left stick steers, A / Cross handbrake, B / Circle camera, X / Square back on the road, Y / Triangle get out'
      : 'Driving: W/S throttle and brake, A/D steer, Space handbrake, X camera, U back on the road, V get out',
  );
}

function leaveCar(): void {
  if (!driving || !walker) return;
  const yaw = driving.exit(walker);
  driveHud.visible = false;
  desktop.yaw = yaw;
  desktop.pitch = 0;
  rig.position.copy(walker.position);
  rig.rotation.y = yaw;
  camera.rotation.set(0, 0, 0);
  hud.setNote('On foot: walking (F to fly, V to drive again)');
}

function updateDriving(dt: number, now: number): void {
  const d = driving!;
  const k = desktop;
  const pad = gamepad.intent;
  // keyboard and pad add up; the pad's triggers and stick stay analogue
  const throttle = Math.max(-1, Math.min(1, k.axis('KeyS', 'KeyW') + k.axis('ArrowDown', 'ArrowUp') + pad.throttle));
  const steer = Math.max(-1, Math.min(1, k.axis('KeyA', 'KeyD') + k.axis('ArrowLeft', 'ArrowRight') + pad.steer));
  const event = d.update(dt, { throttle, steer, handbrake: k.keys.has('Space') || pad.handbrake }, now, walker);
  if (event === 'start') hud.setNote('Go! The clock is running');
  else if (event === 'checkpoint') hud.setNote(`Checkpoint ${d.run!.next - 1} of ${d.run!.points.length - 1}`);
  else if (event === 'finish') hud.setNote(`Finished! ${gamepad.active ? 'View / N' : 'N'} starts a new run`);
  if (event) gamepad.rumble(event === 'finish' ? 0.6 : 0.15, event === 'finish' ? 1 : 0.6, event === 'finish' ? 450 : 140);
  // a knock on the pad when the car runs into something at more than a crawl, as hard as the speed before the hit
  const hit = d.vehicle.hit;
  if (hit && !carWasHit && carSpeed > 1.5) gamepad.rumble(Math.min(1, 0.2 + carSpeed / 15), 0.5, 220);
  carWasHit = hit;
  carSpeed = Math.abs(d.vehicle.speed);
  // the right stick looks around the car
  k.yaw -= pad.look.x * PAD_TURN * dt;
  k.pitch = Math.max(-1.2, Math.min(1.2, k.pitch + pad.look.y * PAD_PITCH * dt));
  // the camera swings back behind the car once the mouse and the stick are let go
  if (!k.dragging && !pad.look.x && !pad.look.y) {
    const back = Math.exp(-2 * dt);
    k.yaw = Math.atan2(Math.sin(k.yaw), Math.cos(k.yaw)) * back;
    k.pitch *= back;
  }
  const pose = d.camera(dt, k.yaw, k.pitch);
  d.animateMarkers(now, pose.x, pose.z);
  rig.position.set(pose.x, pose.y - EYE_HEIGHT, pose.z);
  rig.rotation.y = pose.yaw;
  camera.rotation.set(pose.pitch, 0, 0);
  driveHud.update(d, now);
}

// ---------------------------------------------------------------- per frame

const head = new Vector3();
const look = new Vector3();

function autopilotWish(dt: number): Vec2 | undefined {
  if (!autopilot || !walker) return undefined;
  const wish = autopilot.path.wish(walker.position, dt);
  if (autopilot.path.done || performance.now() > autopilot.until) {
    autopilot.resolve(autopilot.path.done);
    autopilot = undefined;
    return [0, 0];
  }
  if (!renderer.xr.isPresenting && Math.hypot(wish[0], wish[1]) > 1e-6) {
    desktop.yaw = Math.atan2(-wish[0], -wish[1]);
    desktop.pitch = 0;
  }
  return wish;
}

function updateDesktop(dt: number): void {
  const w = walker!;
  rig.rotation.y = desktop.yaw;
  camera.rotation.set(desktop.pitch, 0, 0);
  let wish = autopilotWish(dt);
  let dy = 0;
  if (!wish) {
    // A/D and the left/right arrows turn; Q/E step sideways.
    const pad = gamepad.intent;
    const turn = desktop.axis('KeyD', 'KeyA') + desktop.axis('ArrowRight', 'ArrowLeft');
    desktop.yaw += Math.sign(turn) * TURN_SPEED * dt - pad.look.x * PAD_TURN * dt;
    rig.rotation.y = desktop.yaw;
    // I/K look up and down from the keyboard; the right stick too.
    desktop.tilt(desktop.axis('KeyK', 'KeyI') * TURN_SPEED * 0.6 * dt + pad.look.y * PAD_PITCH * dt);
    camera.rotation.set(desktop.pitch, 0, 0);
    // keys give full steps, the left stick analogue ones; together at most a full step
    let fwd = Math.sign(desktop.axis('KeyS', 'KeyW') + desktop.axis('ArrowDown', 'ArrowUp'));
    let side = desktop.axis('KeyQ', 'KeyE');
    const keyLen = Math.hypot(fwd, side) || 1;
    fwd = fwd / keyLen + pad.move.y;
    side = side / keyLen + pad.move.x;
    const len = Math.max(1, Math.hypot(fwd, side));
    fwd /= len;
    side /= len;
    const shift = desktop.keys.has('ShiftLeft') || desktop.keys.has('ShiftRight') || pad.fast;
    const speed = w.fly ? flySpeed * (shift ? FAST_FLY : 1) : shift ? RUN_SPEED : WALK_SPEED;
    const s = Math.sin(desktop.yaw);
    const c = Math.cos(desktop.yaw);
    // forward = (-sin, -cos), right = (cos, -sin)
    wish = [(-s * fwd + c * side) * speed * dt, (-c * fwd - s * side) * speed * dt];
    if (w.fly) {
      // Flying follows the view: looking up or down while moving forward climbs or descends.
      const climb = fwd * Math.sin(desktop.pitch) + desktop.axis('KeyZ', 'Space') + pad.climb;
      dy = climb * speed * dt;
    }
  }
  w.step(dt, wish[0], wish[1], dy);
  rig.position.copy(w.position);
}

function updateXr(dt: number): void {
  const w = walker!;
  const session = renderer.xr.getSession();
  if (!session) return;
  xrInput.update(session);
  camera.getWorldPosition(head);
  if (xrRecentre) {
    // Put the head (not the play-area centre) on the walker.
    rig.position.x += w.position.x - head.x;
    rig.position.z += w.position.z - head.z;
    rig.position.y = w.position.y;
    xrRecentre = false;
    return;
  }
  camera.getWorldDirection(look);
  look.y = 0;
  if (look.lengthSq() < 1e-6) look.set(0, 0, -1);
  look.normalize();
  const speed = (w.fly ? flySpeed : VR_SPEED) * dt;
  const stick = xrInput.move;
  let wish = autopilotWish(dt) ?? [(look.x * -stick.y + -look.z * stick.x) * speed, (look.z * -stick.y + look.x * stick.x) * speed];
  // Physical steps in the room move the walker too, so walls stop them as well.
  wish = [wish[0] + head.x - w.position.x, wish[1] + head.z - w.position.z];
  w.options.height = Math.min(2.1, Math.max(1.0, camera.position.y + 0.1));
  w.step(dt, wish[0], wish[1]);
  rig.position.x += w.position.x - head.x;
  rig.position.z += w.position.z - head.z;
  rig.position.y = w.position.y;

  const turn = snap.update(xrInput.turn);
  if (turn !== 0) {
    // Rotate the rig about the head, so the view turns in place.
    const ox = rig.position.x - w.position.x;
    const oz = rig.position.z - w.position.z;
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    rig.position.x = w.position.x + ox * c + oz * s;
    rig.position.z = w.position.z - ox * s + oz * c;
    rig.rotation.y += turn;
  }
}

/** Name of the house level one is on; over the village only near the house. */
function levelLabel(p: Vector3): string {
  if (village && Math.hypot(p.x - placement.x, p.z - placement.z) > 40) return '';
  return floors[currentLevelIndex()]?.name ?? '';
}

/** Reads the gamepad for this frame; says on the overlay when one becomes active or goes away. */
function pollGamepad(): void {
  const mode: PadMode = driving?.active ? 'drive' : walker?.fly ? 'fly' : 'walk';
  const change = gamepad.poll(mode);
  if (change.activated) {
    document.body.classList.add('gamepad');
    hud.setNote(`Gamepad active (${gamepad.name.replace(/\s*\(.*$/, '') || 'gamepad'}): left stick moves, right stick looks; Menu / Options shows the layout`);
  } else if (change.lost) {
    document.body.classList.remove('gamepad');
    hud.setNote('Gamepad disconnected: keyboard and mouse as before');
  }
}

const QUALITY_NOTES = {
  low: 'the plain look, no shadows (as in VR)',
  medium: 'sun shadows, sky and haze',
  high: 'sharper, longer sun shadows',
} as const;
const camPos = new Vector3();

/** Camera height above the ground, for how far the sun shadows reach: near the ground on foot and driving; flying, over the lowest ground of the chunk below (cheap, no terrain query). */
function heightAboveGround(): number {
  if (!village || !walker?.fly) return 0;
  camera.getWorldPosition(camPos);
  const c = village.manifest.chunks.find((k) => camPos.x >= k.minX && camPos.x <= k.maxX && camPos.z >= k.minZ && camPos.z <= k.maxZ);
  return c ? camPos.y - c.bounds.min[1] : 0;
}

/** Whether the camera is inside the house (its lowest level's outline, below the top of the house). */
function insideHouse(): boolean {
  if (!house || !footprint || driving?.active) return false;
  camera.getWorldPosition(camPos);
  const top = houseTop ?? (houseTop = new Box3().setFromObject(house).max.y);
  if (camPos.y < placement.y + footprint.floor - 0.5 || camPos.y > top) return false;
  // into house-local coordinates (the inverse of toWorld)
  const dx = camPos.x - placement.x;
  const dz = camPos.z - placement.z;
  const c = Math.cos(placement.yaw);
  const s = Math.sin(placement.yaw);
  return insideConvex([dx * c - dz * s, dx * s + dz * c], footprint.outline);
}
let houseTop: number | undefined;

let last = performance.now();
let lastHud = 0;

renderer.setAnimationLoop((time) => {
  const frameMs = time - last;
  last = time;
  if (frameMs > 0 && frameMs < 1000) {
    frames.push(frameMs);
    measurement?.push(frameMs);
  }
  const dt = Math.min(Math.max(frameMs, 0) / 1000, 0.1);
  const t0 = performance.now();
  if (walker && !renderer.xr.isPresenting) pollGamepad();
  if (walker) {
    if (renderer.xr.isPresenting) updateXr(dt);
    else if (driving?.active) updateDriving(dt, time / 1000);
    else updateDesktop(dt);
    if (village) {
      // a far-reaching view needs a larger near plane while flying, to keep depth precision
      const near = walker.fly ? 0.5 : driving?.active ? 0.2 : 0.1;
      if (camera.near !== near) {
        camera.near = near;
        camera.updateProjectionMatrix();
      }
    }
  }
  graphics.update(camera, { heightAboveGround: heightAboveGround(), indoor: insideHouse() }, dt);
  renderer.render(scene, camera);
  cpuMs = cpuMs * 0.9 + (performance.now() - t0) * 0.1;
  lastRender = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };

  if (time - lastHud > 500) {
    lastHud = time;
    const s = frames.summary();
    const p = walker?.position;
    hud.setStats([
      `${s.avgFps.toFixed(0)} fps  ${s.avgFrameMs.toFixed(1)} ms  (cpu ${cpuMs.toFixed(1)} ms)`,
      `${lastRender.calls} draws  ${(lastRender.triangles / 1000).toFixed(1)}k tris${renderer.xr.isPresenting ? ' (2 eyes)' : ''}  gfx ${graphics.quality}`,
      p ? `${levelLabel(p)}  ${village ? `x ${p.x.toFixed(0)} z ${p.z.toFixed(0)} ` : ''}y ${p.y.toFixed(2)}${walker!.fly ? '  FLY' : ''}${driving?.active ? '  DRIVE' : ''}` : 'loading…',
      measurement ? `measuring ${(measurement.progress * 100).toFixed(0)} %` : lastSummary ? `last: ${lastSummary.avgFps.toFixed(1)} avg, ${lastSummary.low1Fps.toFixed(1)} 1% low` : '',
    ]);
  }
});

// ---------------------------------------------------------------- debug handle (console and automated tests)

const ready = load().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  statusEl.textContent = `Could not load: ${msg}`;
  statusEl.className = 'error';
  console.error('[viewer]', err);
  throw err;
});

Object.assign(window, {
  vt: {
    ready,
    renderer,
    scene,
    camera,
    get walker() {
      return walker;
    },
    get plan() {
      return plan;
    },
    get village() {
      return village && { manifest: village.manifest, buildings: village.buildings, hidden: village.hidden, terrainHeightAt: village.terrainHeightAt };
    },
    get placement() {
      return placement;
    },
    get buildingStyle() {
      return village?.buildingStyle;
    },
    get collisionParts() {
      return world.built;
    },
    get spawns() {
      return spawns;
    },
    /** Driving mode state (undefined before the first V press). */
    get driving() {
      if (!driving) return undefined;
      const v = driving.vehicle;
      return {
        active: driving.active,
        view: driving.view,
        x: v.position.x,
        y: v.position.y,
        z: v.position.z,
        yaw: v.yaw,
        pitch: v.pitch,
        roll: v.roll,
        speedKmh: v.speed * 3.6,
        surface: v.surface,
        grounded: v.grounded,
        hit: v.hit,
        ground: driving.groundAt(v.position.x, v.position.z, v.position.y),
        run: driving.run && { next: driving.run.next, points: driving.run.points, startedAt: driving.run.startedAt, finishedIn: driving.run.finishedIn },
        best: driving.best,
      };
    },
    /** The nearest drivable road point `ahead` m in front of the car, with its direction (tests steer along it). */
    roadAhead(ahead: number) {
      if (!driving) return undefined;
      const v = driving.vehicle;
      const h = driving.world.roads.nearest(v.position.x - Math.sin(v.yaw) * ahead, v.position.z - Math.cos(v.yaw) * ahead, 100, v.yaw);
      return h && { x: h.x, z: h.z, yaw: h.yaw, distance: h.distance };
    },
    /** Push out of the obstacles (buildings, house) of a vertical capsule at the car, from `low` to `high` m above its wheels (tests). */
    probeObstacles(low: number, high: number, radius: number) {
      if (!driving) return undefined;
      const p = driving.vehicle.position;
      return driving.world.obstacles.pushOut(new Vector3(p.x, p.y + low, p.z), new Vector3(p.x, p.y + high, p.z), radius);
    },
    /** Gamepad state: whether one is active, its name and this frame's intent (tests). */
    get gamepad() {
      return { active: gamepad.active, name: gamepad.name, intent: gamepad.intent };
    },
    /** Puts the car at (x, z) facing `yaw` (tests). */
    placeCar(x: number, z: number, yaw: number) {
      driving?.vehicle.place(x, z, yaw);
    },
    toggleDriving,
    get floors() {
      return floors.map((f) => ({ level: f.level, name: f.name }));
    },
    setLevel,
    teleport,
    walk,
    walkStairs,
    measure,
    action: onAction,
    setView(yaw: number, pitch = 0) {
      desktop.yaw = yaw;
      desktop.pitch = pitch;
    },
    stats: () => ({ ...frames.summary(), ...lastRender, cpuMs }),
    /** Graphics quality shown now, and a setter (tests). */
    get quality() {
      return graphics.quality;
    },
    setQuality: (q: string) => graphics.setQuality(parseQuality(q, graphics.quality)),
    graphics,
  },
});
