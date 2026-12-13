/**
 * Village Twin viewer (P1a): loads the house package served at `./house/`
 * and lets one walk through it on the desktop (pointer lock, W/S walk, A/D turn) or in a
 * WebXR headset (Quest 2 browser). See viewer/README.md.
 */
import {
  Color,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshLambertMaterial,
  PerspectiveCamera,
  PlaneGeometry,
  Scene,
  Vector3,
  WebGLRenderer,
  type Object3D,
} from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRButton } from 'three/examples/jsm/webxr/VRButton.js';
import type { Plan, Vec2 } from '../../tools/house/types.ts';
import { Collider } from './collider.ts';
import { Hud } from './hud.ts';
import { DesktopInput, SnapTurn, XrInput, type Action } from './input.ts';
import { checkPlan, packageFiles } from './manifest.ts';
import { prepareSurfaces, setColourMode, type ColourMode } from './materials.ts';
import { computeSpawn, stairPath, type Spawn } from './spawn.ts';
import { FrameWindow, Measurement, formatSummary, type FrameSummary } from './stats.ts';
import { PathFollower, Walker } from './walker.ts';

const params = new URLSearchParams(location.search);
const HOUSE_URL = './house/';
const EYE_HEIGHT = 1.6;
/** Keyboard turn rate, radians per second. */
const TURN_SPEED = 1.8;
const WALK_SPEED = 1.4;
const RUN_SPEED = 3;
const FLY_SPEED = 4;
const VR_SPEED = 1.5;
const MEASURE_MS = 30_000;
const numberParam = (name: string, fallback: number) => {
  const v = Number(params.get(name));
  return params.has(name) && Number.isFinite(v) ? v : fallback;
};

// ---------------------------------------------------------------- renderer, scene

const app = document.getElementById('app')!;
const statusEl = document.getElementById('status')!;
const helpEl = document.getElementById('help')!;
const hud = new Hud(document.getElementById('stats')!, document.getElementById('message')!);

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
scene.background = new Color(0xbfd6ea);
// Cheap lighting for the Quest: no shadows. A bright ground colour keeps downward faces (ceilings) readable indoors.
scene.add(new HemisphereLight(0xffffff, 0xc9c1b2, 2.4));
const sun = new DirectionalLight(0xffffff, 1.0);
sun.position.set(6, 10, 4);
scene.add(sun);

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
let walker: Walker | undefined;
let spawns: Spawn[] = [];
let colourMode: ColourMode = params.get('colours') === 'finish' ? 'finish' : 'kind';
let autopilot: { path: PathFollower; resolve: (arrived: boolean) => void; until: number } | undefined;
let measurement: Measurement | undefined;
let lastSummary: FrameSummary | undefined;
const frames = new FrameWindow(1000);
let cpuMs = 0;
let lastRender = { calls: 0, triangles: 0 };

const desktop = new DesktopInput(renderer.domElement, onAction);
document.addEventListener('pointerlockchange', () => {
  if (document.pointerLockElement === renderer.domElement) helpEl.hidden = true;
});
const xrInput = new XrInput(onAction);
const snap = new SnapTurn(30);
let xrRecentre = false;

// ---------------------------------------------------------------- loading

async function fetchJson(url: string): Promise<unknown> {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

async function load(): Promise<void> {
  const files = packageFiles(await fetchJson(`${HOUSE_URL}manifest.json`), HOUSE_URL);
  plan = checkPlan(await fetchJson(files.plan));
  const loader = new GLTFLoader();
  const [floorScenes, roofScene] = await Promise.all([Promise.all(files.floors.map((f) => loader.loadAsync(f.url))), files.roof ? loader.loadAsync(files.roof) : undefined]);
  house = new Group();
  house.name = 'house';
  floors = files.floors.map((f, i) => ({ level: f.level, name: f.name, root: floorScenes[i]!.scene }));
  for (const f of floors) house.add(f.root);
  if (roofScene) {
    roof = roofScene.scene;
    house.add(roof);
  }
  const surfaces = prepareSurfaces(house);
  setColourMode(house, colourMode);

  // A ground plane just below the lowest floor, so one can walk out of the door.
  const lowest = Math.min(...plan.levels.map((l) => l.elevation));
  const ground = new Mesh(new PlaneGeometry(400, 400).rotateX(-Math.PI / 2), new MeshLambertMaterial({ color: 0x7d9468 }));
  ground.position.y = lowest - 0.02;
  ground.name = 'ground';
  scene.add(house, ground);

  // The house is static: compute matrices once.
  for (const root of [house, ground]) {
    root.updateMatrixWorld(true);
    root.traverse((o) => (o.matrixAutoUpdate = false));
  }

  const t0 = performance.now();
  const collider = Collider.fromObjects([house, ground]);
  walker = new Walker(collider);
  spawns = floors.map((f) => computeSpawn(plan!, f.level));
  const start = spawns[0]!;
  walker.respawnTo.set(start.x, start.y, start.z);
  setLevel(0);
  const info = `${floors.length} floor(s)${roof ? ' + roof' : ''}, ${surfaces} surfaces, ${collider.triangleCount} collision triangles (BVH ${(performance.now() - t0).toFixed(0)} ms)`;
  statusEl.textContent = `Loaded: ${info}.`;
  console.info(`[viewer] loaded ${info}`);
}

// ---------------------------------------------------------------- actions

function currentLevelIndex(): number {
  if (!walker || !plan) return 0;
  const y = walker.position.y + 0.3;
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
  walker.teleport(x, y, z);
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
  const path = stairPath(stair);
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
  if (a.startsWith('level-') && /\d$/.test(a)) return setLevel(Number(a.slice('level-'.length)));
  switch (a) {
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
    case 'measure':
      if (!measurement) void measure();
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
  xrRecentre = true;
  hud.panel.visible = true;
  helpEl.hidden = true;
});
renderer.xr.addEventListener('sessionend', () => {
  hud.panel.visible = false;
  camera.position.set(0, EYE_HEIGHT, 0);
  camera.quaternion.identity();
  rig.rotation.set(0, desktop.yaw, 0);
  if (walker) rig.position.copy(walker.position);
});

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
    const turn = desktop.axis('KeyD', 'KeyA') + desktop.axis('ArrowRight', 'ArrowLeft');
    desktop.yaw += Math.sign(turn) * TURN_SPEED * dt;
    rig.rotation.y = desktop.yaw;
    const fwd = Math.sign(desktop.axis('KeyS', 'KeyW') + desktop.axis('ArrowDown', 'ArrowUp'));
    const side = desktop.axis('KeyQ', 'KeyE');
    const speed = w.fly ? FLY_SPEED : desktop.keys.has('ShiftLeft') || desktop.keys.has('ShiftRight') ? RUN_SPEED : WALK_SPEED;
    const len = Math.hypot(fwd, side) || 1;
    const s = Math.sin(desktop.yaw);
    const c = Math.cos(desktop.yaw);
    // forward = (-sin, -cos), right = (cos, -sin)
    wish = [((-s * fwd + c * side) / len) * speed * dt, ((-c * fwd - s * side) / len) * speed * dt];
    if (w.fly) {
      // Flying follows the view: looking up or down while moving forward climbs or descends.
      const climb = fwd * Math.sin(desktop.pitch) + desktop.axis('KeyZ', 'Space');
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
  const speed = (w.fly ? FLY_SPEED : VR_SPEED) * dt;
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
  if (walker) {
    if (renderer.xr.isPresenting) updateXr(dt);
    else updateDesktop(dt);
  }
  renderer.render(scene, camera);
  cpuMs = cpuMs * 0.9 + (performance.now() - t0) * 0.1;
  lastRender = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };

  if (time - lastHud > 500) {
    lastHud = time;
    const s = frames.summary();
    const p = walker?.position;
    hud.setStats([
      `${s.avgFps.toFixed(0)} fps  ${s.avgFrameMs.toFixed(1)} ms  (cpu ${cpuMs.toFixed(1)} ms)`,
      `${lastRender.calls} draws  ${(lastRender.triangles / 1000).toFixed(1)}k tris${renderer.xr.isPresenting ? ' (2 eyes)' : ''}`,
      p ? `${floors[currentLevelIndex()]?.name ?? ''}  y ${p.y.toFixed(2)}${walker!.fly ? '  FLY' : ''}` : 'loading…',
      measurement ? `measuring ${(measurement.progress * 100).toFixed(0)} %` : lastSummary ? `last: ${lastSummary.avgFps.toFixed(1)} avg, ${lastSummary.low1Fps.toFixed(1)} 1% low` : '',
    ]);
  }
});

// ---------------------------------------------------------------- debug handle (console and automated tests)

const ready = load().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  statusEl.textContent = `Could not load the house: ${msg}`;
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
    get spawns() {
      return spawns;
    },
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
  },
});
