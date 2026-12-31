/**
 * What a race puts into the 3D world: the gates (glowing half-ring arches
 * across the road), the ramps (wedges with chevrons that the car drives on
 * and the walker walks on), the start markers of all races (a magenta light
 * column with the start arch, an icon on the road and the name over it, see
 * start-marker.ts) and the ghost car.
 *
 * Gates: a yellow arch whose span is the gate width, standing on the road
 * or terrain square to the gate's heading, unlit and outside the haze so it
 * glows from far, with a soft glow strip on the ground under it. While
 * racing only the next gate is bright (with a light column over it) and the
 * one after faint; passed ones are hidden. The start is green, the finish
 * chequered. Cheap: one shared geometry per width and look, two draw calls
 * a gate.
 */
import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DataTexture,
  DoubleSide,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  type Material,
  type Object3D,
  RepeatWrapping,
  type Sprite,
  SRGBColorSpace,
  TorusGeometry,
  Box3,
} from 'three';
import { beaconOpacity, columnGeometry } from './beacon.ts';
import { BikeModel } from './bike-model.ts';
import { KartModel } from './kart-model.ts';
import type { BikeLook } from './settings.ts';
import { CarModel } from './car.ts';
import { STAND } from './vehicle-look.ts';
import { Collider } from './collider.ts';
import type { Leg, RoadLevel } from './gate-level.ts';
import type { GhostPose } from './ghost.ts';
import { TONE_COLOURS, type GateLook, type Pose } from './race-model.ts';
import { isPad, rampGround, rampLocal, rampPush, rampRise, type Ramp, type RampBase } from './ramp.ts';
import { decalGeometry, decalMaterials, decalTexture, drape, LABEL_FAR, LABEL_LIFT, labelHeight, labelSprite } from './start-marker.ts';
import type { VehicleKind } from './vehicle.ts';
import type { CompositeWorld } from './world.ts';
import { still } from './still.ts';

export type { GateLook };
/** How a gate is shown: racing (next, after, hidden) or designing (all, one selected). */
export type GateState = 'next' | 'after' | 'hidden' | 'design' | 'selected';

export interface SceneGate extends Pose {
  width: number;
  look: GateLook;
  /** Its neighbours on the course, to choose its road where two cross over each other the same way. */
  leg?: Leg;
}

export interface RaceSceneHost {
  /** The road surface or terrain height at (x, z), undefined where it is not loaded; with `level` for something that stands on that road. */
  groundAt(x: number, z: number, level?: RoadLevel): number | undefined;
  /** The road that a gate (start, ramp) stands on: on a bridge, under it or in a tunnel; undefined away from the roads. */
  levelAt?(pose: Pose & { width?: number }, leg?: Leg): RoadLevel | undefined;
  /** Ramps are added here as collision parts (the walker and the car). */
  world: CompositeWorld;
  /** Lets meshes cast and receive the sun's shadows; they stay bright at night. */
  adopt(root: Object3D): void;
  /** Keeps lit meshes bright at night, without shadows. */
  keepBright(root: Object3D): void;
}

/** Gates, pads and start markers this near the camera are put on the ground again as finer tiles load, m. */
const GROUND_REACH = 400;
/** A ramp this much nearer to the camera than its length is not moved any more, m. */
const RAMP_CLEAR = 30;
/** The ground is followed up a ramp in steps of at most this, m. */
const BASE_STEP = 20;
const ARCH_TUBE = 0.28;
const ARCH_SINK = 0.4;
const GLOW_DEPTH = 3;
const COLOURS = { checkpoint: 0xffd21a, ...TONE_COLOURS, start: 0x5dff86, finish: 0xffffff, selected: 0x4fe3ff, marker: 0xff4fd8 } as const;
const OPACITY: Record<GateState, number> = { next: 1, after: 0.3, hidden: 0, design: 0.85, selected: 1 };

/** A half ring standing in the local x–y plane (x right, y up), from the right foot over the top to the left foot; the finish's is chequered by vertex colours. */
function archGeometry(width: number, look: GateLook): BufferGeometry {
  const r = width / 2;
  const g = new TorusGeometry(r, ARCH_TUBE, 8, Math.max(24, Math.round(r * 3)), Math.PI);
  g.translate(0, -ARCH_SINK, 0);
  const pos = g.getAttribute('position');
  const colour = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const a = Math.atan2(pos.getY(i) + ARCH_SINK, pos.getX(i));
    const dark = look === 'finish' && Math.floor((a / Math.PI) * 12) % 2 === 1;
    colour.set(dark ? [0.08, 0.08, 0.08] : [1, 1, 1], i * 3);
  }
  g.setAttribute('color', new BufferAttribute(colour, 3));
  return g;
}

/** A flat strip on the ground across the gate, bright along the line and fading before and behind it. */
function glowGeometry(width: number): BufferGeometry {
  const hw = width / 2;
  const rows = [
    [-GLOW_DEPTH / 2, 0],
    [0, 0.55],
    [GLOW_DEPTH / 2, 0],
  ] as const;
  const pos: number[] = [];
  const colour: number[] = [];
  for (const [z, a] of rows)
    for (const x of [-hw, hw]) {
      pos.push(x, 0.12, z);
      colour.push(a, a, a, 1);
    }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(colour), 4));
  g.setIndex([0, 2, 1, 1, 2, 3, 2, 4, 3, 3, 4, 5]);
  return g;
}

/** A race start to mark: where, the start line's width, the name, and whether it can be driven as saved. */
export interface StartMarker {
  id: string;
  start: Pose;
  width: number;
  name: string;
  drivable: boolean;
  /** The first gate after it, as for `SceneGate`. */
  leg?: Leg;
}

interface MarkerObject {
  id: string;
  name: string;
  width: number;
  leg: Leg | undefined;
  pose: Pose;
  root: Group;
  column: MeshBasicMaterial;
  decal: Mesh;
  label: Sprite | undefined;
  /** The icon lies on loaded ground. */
  known: boolean;
  drivable: boolean;
}

interface GateObject {
  /** Stands on loaded ground. */
  known: boolean;
  root: Group;
  arch: MeshBasicMaterial;
  glow: MeshBasicMaterial;
  gate: SceneGate;
}

/** Chevrons pointing up the ramp, as a small repeating texture made in code: yellow on dark grey (wedges, pads without a boost), or for a boost pad bright yellow on a translucent amber glow. */
function chevronTexture(glow = false): DataTexture {
  const n = 64;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      // v grows up the ramp (texture y), the chevron's point in the middle of u
      const u = x / n;
      const v = y / n;
      const stripe = (v - Math.abs(u - 0.5) * 0.9 + 4) % 0.5 < 0.22;
      const c = glow ? (stripe ? [255, 226, 60, 255] : [255, 150, 0, 96]) : stripe ? [255, 196, 32, 255] : [46, 46, 50, 255];
      data.set(c, (y * n + x) * 4);
    }
  const t = new DataTexture(data, n, n);
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.colorSpace = SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** How far a flat pad (0°) is laid over the road or the ground, m (draped on it; the car's ground stays the road). */
export const PAD_LIFT = 0.06;
/** A flat pad's grid has a point about every this many metres, so it follows the road's camber and bends. */
const PAD_STEP = 1;
/** The chevrons of a boost pad run up it at this many texture repeats a second. */
const PAD_FLOW = 0.9;

/** The texture repeats across and up a ramp's top (one chevron row about every 3 m, one column every 4 m). */
const topRepeats = (r: Ramp, rise: number) => ({ ru: r.width / 4, rv: Math.hypot(r.length, rise) / 3 });

/**
 * A flat pad's top as a grid in world coordinates (uv as a wedge's top: across,
 * up), flat at y 0 until it is draped on the ground (start-marker.ts `drape`).
 */
export function padGeometry(r: Ramp): BufferGeometry {
  const fx = -Math.sin(r.yaw);
  const fz = -Math.cos(r.yaw);
  const rx = Math.cos(r.yaw);
  const rz = -Math.sin(r.yaw);
  const nu = Math.max(1, Math.ceil(r.length / PAD_STEP));
  const nv = Math.max(1, Math.ceil(r.width / PAD_STEP));
  const { ru, rv } = topRepeats(r, 0);
  const pos = new Float32Array((nu + 1) * (nv + 1) * 3);
  const uv = new Float32Array((nu + 1) * (nv + 1) * 2);
  const index: number[] = [];
  for (let i = 0; i <= nu; i++)
    for (let j = 0; j <= nv; j++) {
      const u = (r.length * i) / nu;
      const v = r.width * (j / nv - 0.5);
      const k = i * (nv + 1) + j;
      pos.set([r.x + fx * u + rx * v, 0, r.z + fz * u + rz * v], k * 3);
      uv.set([(ru * j) / nv, (rv * i) / nu], k * 2);
      // as a wedge's top: (foot left, foot right, top left), (top left, foot right, top right)
      if (i < nu && j < nv) index.push(k, k + 1, k + nv + 1, k + nv + 1, k + 1, k + nv + 2);
    }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(pos, 3));
  g.setAttribute('uv', new BufferAttribute(uv, 2));
  g.setIndex(index);
  return g;
}

/** A wedge in world coordinates on its base: top with chevrons (uv: across, up), sides and back. */
export function rampGeometry(r: Ramp, base: RampBase): { top: BufferGeometry; sides: BufferGeometry } {
  const fx = -Math.sin(r.yaw);
  const fz = -Math.cos(r.yaw);
  const rx = Math.cos(r.yaw);
  const rz = -Math.sin(r.yaw);
  const hw = r.width / 2;
  const rise = rampRise(r);
  const at = (u: number, v: number, y: number) => [r.x + fx * u + rx * v, y, r.z + fz * u + rz * v];
  // it starts a little below the ground at its foot, so it never shows an edge there
  const foot = base.foot - 0.05;
  const fl = at(0, -hw, foot);
  const fr = at(0, hw, foot);
  const tl = at(r.length, -hw, base.top + rise);
  const tr = at(r.length, hw, base.top + rise);
  const bl = at(r.length, -hw, base.top - 0.3);
  const br = at(r.length, hw, base.top - 0.3);
  const top = new BufferGeometry();
  top.setAttribute('position', new BufferAttribute(new Float32Array([...fl, ...fr, ...tl, ...tr]), 3));
  const { ru, rv } = topRepeats(r, rise);
  top.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, ru, 0, 0, rv, ru, rv]), 2));
  top.setIndex([0, 1, 2, 2, 1, 3]);
  top.computeVertexNormals();
  const sides = new BufferGeometry();
  // left side (fl, tl, bl), right side (fr, br, tr), back (bl, tl, tr, br), as separate triangles with their own normals
  const tri = [...fl, ...bl, ...tl, ...fr, ...tr, ...br, ...bl, ...br, ...tl, ...tl, ...br, ...tr];
  sides.setAttribute('position', new BufferAttribute(new Float32Array(tri), 3));
  sides.computeVertexNormals();
  return { top, sides };
}

/** A ramp's base, the road it is on, and whether the ground there is loaded. */
interface GroundedBase extends RampBase {
  level: RoadLevel | undefined;
  known: boolean;
}

/** A flat pad's mesh, draped on the ground again as it loads. */
interface PadObject {
  mesh: Mesh;
  ramp: Ramp;
  base: GroundedBase;
  /** Draped on loaded ground. */
  known: boolean;
}

interface RampSet {
  root: Group;
  ramps: Ramp[];
  bases: GroundedBase[];
  /** The gates before the ramps on the course, as for `SceneGate`. */
  legs: readonly (Leg | undefined)[];
  /** The wedges' meshes by the ramp's index: top and sides. */
  wedges: Map<number, [Mesh, Mesh]>;
  pads: PadObject[];
}

/** Makes a vehicle's model translucent and bluish. */
function makeGhostly(root: Object3D): void {
  const tint = new Color(0x9fd8ff);
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const m = mesh.material as MeshBasicMaterial;
    m.transparent = true;
    m.opacity = m.opacity < 1 ? 0.12 : 0.38;
    m.depthWrite = false;
    m.color?.lerp(tint, 0.55);
    mesh.castShadow = false;
    mesh.renderOrder = 4;
  });
}

/** A translucent copy of the car, the motorbike or the go-kart that replays the best run. */
export class GhostCar {
  readonly model = new CarModel();
  /** Replaced by `setBikeLook`. */
  bike = new BikeModel();
  readonly kart = new KartModel();
  private readonly keepBright: (root: Object3D) => void;

  /** `keepBright`: lets a new model stay visible at night. */
  constructor(keepBright: (root: Object3D) => void = () => {}) {
    this.keepBright = keepBright;
    this.model.root.name = 'ghost-car';
    this.model.root.visible = false;
    this.bike.root.name = 'ghost-bike';
    this.bike.root.visible = false;
    this.kart.root.name = 'ghost-kart';
    this.kart.root.visible = false;
    for (const root of [this.model.root, this.bike.root, this.kart.root]) {
      makeGhostly(root);
      keepBright(root);
    }
  }

  /** The motorbike's look: the player's own choice. */
  setBikeLook(look: BikeLook): void {
    if (look === this.bike.look) return;
    this.bike = this.bike.replaceBy(look);
    makeGhostly(this.bike.root);
    this.keepBright(this.bike.root);
    // not posed yet: shown by the next `show`
    this.bike.root.visible = false;
  }

  /** Switches its rear lights on for the night. */
  set night(on: boolean) {
    this.model.tail.set({ night: on });
    this.bike.tail.set({ night: on });
    this.kart.tail.set({ night: on });
  }

  /** What it shows now; undefined: nothing. */
  shown: { pose: GhostPose; vehicle: VehicleKind } | undefined;

  show(p: GhostPose | undefined, vehicle: VehicleKind = 'car'): void {
    this.shown = p && { pose: p, vehicle };
    const root = this.model.root;
    root.visible = !!p && vehicle === 'car';
    this.bike.root.visible = !!p && vehicle === 'bike';
    this.kart.root.visible = !!p && vehicle === 'kart';
    if (!p) return;
    if (vehicle === 'bike') return this.bike.showPose(p);
    if (vehicle === 'kart') return this.kart.showPose(p);
    root.position.set(p.x, p.y + STAND, p.z);
    root.rotation.set(p.pitch, p.yaw, -p.roll);
  }
}

export class RaceScene {
  readonly root = new Group();
  readonly ghost: GhostCar;
  private readonly host: RaceSceneHost;
  private readonly gateRoot = new Group();
  private readonly markerRoot = new Group();
  private readonly archCache = new Map<string, BufferGeometry>();
  private readonly glowCache = new Map<number, BufferGeometry>();
  private gates: GateObject[] = [];
  private states: GateState[] = [];
  private readonly column: Mesh<BufferGeometry, MeshBasicMaterial>;
  private columnGate = -1;
  private readonly rampSets = new Map<string, RampSet>();
  private chevrons: DataTexture | undefined;
  private rampMaterials: [MeshLambertMaterial, MeshLambertMaterial] | undefined;
  private padMats: { plain: MeshLambertMaterial; boost: MeshBasicMaterial; glow: DataTexture } | undefined;
  private lastPadDrape = 0;
  private lastRampBase = 0;
  /** The set whose bases are being read: its own ramps are not the ground for them. */
  private rebasing: RampSet | undefined;
  private markers: MarkerObject[] = [];
  private lastHeights = 0;
  /** The time of the frame, s. */
  private now = 0;
  private lastDrape = 0;
  private decalMap: DataTexture | undefined;
  private decalMats: { live: MeshBasicMaterial; idle: MeshBasicMaterial } | undefined;
  private archMat: MeshBasicMaterial | undefined;

  constructor(host: RaceSceneHost) {
    this.host = host;
    this.ghost = new GhostCar(host.keepBright);
    this.root.name = 'races';
    this.gateRoot.name = 'race-gates';
    this.markerRoot.name = 'race-start-markers';
    for (const layer of [this.root, this.gateRoot, this.markerRoot]) still(layer);
    this.column = new Mesh(columnGeometry(), new MeshBasicMaterial({ color: COLOURS.checkpoint, vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide, fog: false }));
    this.column.renderOrder = 3;
    // taller than a plain beacon column, so the next gate shows from far over roofs and trees
    this.column.scale.set(1.2, 2.6, 1.2);
    this.column.visible = false;
    this.root.add(this.gateRoot, this.markerRoot, this.column, this.ghost.model.root, this.ghost.bike.root, this.ghost.kart.root);
  }

  // ---------------------------------------------------------------- gates

  private arch(width: number, look: GateLook): BufferGeometry {
    // only the finish's arch differs in shape (chequered); the colour is the material's
    if (look !== 'finish') look = 'checkpoint';
    const key = `${look}:${width.toFixed(1)}`;
    let g = this.archCache.get(key);
    if (!g) this.archCache.set(key, (g = archGeometry(width, look)));
    return g;
  }

  private glowGeo(width: number): BufferGeometry {
    const key = Math.round(width * 10) / 10;
    let g = this.glowCache.get(key);
    if (!g) this.glowCache.set(key, (g = glowGeometry(key)));
    return g;
  }

  /** Builds the gates (all hidden until `styleGates`). */
  setGates(gates: readonly SceneGate[]): void {
    this.clearGates();
    for (const gate of gates) {
      const root = new Group();
      const arch = new MeshBasicMaterial({ vertexColors: true, transparent: true, fog: false });
      const glow = new MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, fog: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 });
      const a = new Mesh(this.arch(gate.width, gate.look), arch);
      a.renderOrder = 3;
      const g = new Mesh(this.glowGeo(gate.width), glow);
      g.renderOrder = 2;
      root.add(a, g);
      root.position.set(gate.x, 0, gate.z);
      root.rotation.y = gate.yaw;
      root.visible = false;
      this.gateRoot.add(root);
      const object: GateObject = { root, arch, glow, gate, known: false };
      this.groundGate(object);
      this.gates.push(object);
    }
    this.states = gates.map(() => 'hidden');
  }

  /** Puts a gate on the ground as it is loaded now; where none is loaded it stays as it is. */
  private groundGate(g: GateObject): void {
    const y = this.host.groundAt(g.gate.x, g.gate.z, this.host.levelAt?.(g.gate, g.gate.leg));
    if (y === undefined) return;
    g.root.position.y = y;
    g.known = true;
  }

  /** The gates and the starts that show now, each with the height it stands at; `name`: of a start whose name can be read. */
  get drawn(): { gates: { gate: SceneGate; y: number; state: Exclude<GateState, 'hidden'> }[]; starts: { pose: Pose; y: number; width: number; name?: string; drivable: boolean }[] } {
    return {
      gates: this.gates.flatMap(({ gate, root }, i) => {
        const state = this.states[i] ?? 'hidden';
        return state === 'hidden' ? [] : [{ gate, y: root.position.y, state }];
      }),
      starts: this.markerRoot.visible ? this.markers.filter((m) => m.root.visible || m.decal.visible).map(({ pose, root, width, name, label, drivable }) => ({ pose, y: root.position.y, width, ...(label?.visible ? { name } : {}), drivable })) : [],
    };
  }

  get gateCount(): number {
    return this.gates.length;
  }

  /** Shows each gate in its state (a state per gate, in the order given to `setGates`). */
  styleGates(states: readonly GateState[]): void {
    this.states = [...states];
    this.columnGate = -1;
    this.gates.forEach((g, i) => {
      const s = states[i] ?? 'hidden';
      g.root.visible = s !== 'hidden';
      const colour = s === 'selected' ? COLOURS.selected : COLOURS[g.gate.look];
      g.arch.color.setHex(colour);
      g.glow.color.setHex(colour);
      g.arch.opacity = OPACITY[s];
      g.glow.opacity = OPACITY[s];
      g.arch.depthWrite = OPACITY[s] >= 1;
      if (s === 'next') this.columnGate = i;
    });
    const c = this.gates[this.columnGate];
    this.column.visible = !!c;
    if (c) {
      this.column.position.copy(c.root.position);
      this.column.material.color.setHex(COLOURS[c.gate.look]);
    }
  }

  /** Pulse of the next gate's light column; every second the gates near the camera, the next one and those without ground yet are put on the ground again (it gets finer as tiles load). `second`: another place that somebody sees; `real`: the clock for what is put on the ground, s, where `now` stands still (an opened picture). */
  animate(now: number, camX: number, camZ: number, camY?: number, second?: { x: number; z: number }, real = now): void {
    /** How far the nearest eye is from a place. */
    const from = (p: { x: number; z: number }): number => Math.min(Math.hypot(p.x - camX, p.z - camZ), second ? Math.hypot(p.x - second.x, p.z - second.z) : Infinity);
    this.now = now;
    this.animateMarkers(now, from, real);
    this.aim(camX, camZ, camY);
    this.animateRamps(real, from);
    this.animatePads(now, from, real);
    if (real - this.lastHeights > 1) {
      this.lastHeights = real;
      this.gates.forEach((g, i) => {
        if (!g.known || i === this.columnGate || from(g.gate) < GROUND_REACH) this.groundGate(g);
      });
      const c = this.gates[this.columnGate];
      if (c) this.column.position.copy(c.root.position);
    }
  }

  /** The columns are as strong, and the names as large, as a camera at (camX, camZ) and the height `camY` needs them, and only the starts near `person` show: before each picture. */
  aim(camX: number, camZ: number, camY?: number, person = 0): void {
    const { now } = this;
    if (this.column.visible) {
      const d = Math.hypot(this.column.position.x - camX, this.column.position.z - camZ);
      this.column.material.opacity = beaconOpacity('next', d, now) * 0.8;
    }
    if (!this.markerRoot.visible) return;
    const near = this.markersNear?.[person];
    for (const m of this.markers) {
      const shown = !near || Math.hypot(m.pose.x - near.x, m.pose.z - near.z) <= near.reach;
      m.root.visible = shown && m.id !== this.hiddenMarker;
      m.decal.visible = shown && m.known;
      if (!shown) {
        if (m.label) m.label.visible = false;
        continue;
      }
      const d = Math.hypot(m.pose.x - camX, m.pose.z - camZ);
      if (m.root.visible) m.column.opacity = Math.min(0.75, beaconOpacity('gate', d, now) * 1.2) * (m.drivable ? 1 : 0.6);
      const l = m.label;
      if (!l) continue;
      const dy = camY === undefined ? 0 : camY - l.position.y;
      const dist = Math.hypot(d, dy);
      l.visible = dist < LABEL_FAR;
      const h = labelHeight(dist);
      l.scale.set(h * (l.userData.aspect as number), h, 1);
      l.material.opacity = 1 - Math.max(0, Math.min(1, (dist - LABEL_FAR * 0.75) / (LABEL_FAR * 0.25)));
    }
  }

  private clearGates(): void {
    for (const g of this.gates) {
      g.arch.dispose();
      g.glow.dispose();
    }
    this.gates = [];
    this.gateRoot.clear();
    this.column.visible = false;
    this.columnGate = -1;
  }

  // ---------------------------------------------------------------- ramps

  private materials(): [MeshLambertMaterial, MeshLambertMaterial] {
    if (!this.rampMaterials) {
      this.chevrons = chevronTexture();
      this.rampMaterials = [new MeshLambertMaterial({ map: this.chevrons, side: DoubleSide }), new MeshLambertMaterial({ color: 0x8a8578, side: DoubleSide })];
    }
    return this.rampMaterials;
  }

  /** Flat pads: one without a boost lies on the road like a wedge's top, lit; a boost pad glows yellow like the gates, unlit, its chevrons running up it. */
  private padMaterials(): { plain: MeshLambertMaterial; boost: MeshBasicMaterial; glow: DataTexture } {
    if (!this.padMats) {
      const [top] = this.materials();
      // pulled towards the camera in depth, so the pad never flickers into the road under it
      const offset = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 } as const;
      const glow = chevronTexture(true);
      this.padMats = { plain: new MeshLambertMaterial({ map: top.map, ...offset }), boost: new MeshBasicMaterial({ map: glow, transparent: true, depthWrite: false, fog: false, ...offset }), glow };
    }
    return this.padMats;
  }

  /** The boost pads' glow pulses and their chevrons run; every two seconds the pads near the camera are draped on the ground again (it gets finer as tiles load). */
  private animatePads(now: number, from: (p: { x: number; z: number }) => number, real: number): void {
    if (!this.padMats) return;
    this.padMats.glow.offset.y = -((now * PAD_FLOW) % 1);
    this.padMats.boost.color.setScalar(0.85 + 0.15 * Math.sin((2 * Math.PI * now) / 1.2));
    if (real - this.lastPadDrape < 2) return;
    this.lastPadDrape = real;
    for (const set of this.rampSets.values())
      for (const p of set.pads) if (!p.known || from(p.ramp) < GROUND_REACH) this.drapePad(p);
  }

  private drapePad(p: PadObject): void {
    const { level, foot, top } = p.base;
    // up a slope the road's own height there, so a long pad stays on its deck
    const ground = (x: number, z: number) => this.host.groundAt(x, z, level && { ...level, y: foot + ((top - foot) * rampLocal(p.ramp, x, z).u) / p.ramp.length });
    p.known = drape(p.mesh.geometry, p.ramp, ground, PAD_LIFT);
    if (p.known) p.mesh.geometry.computeVertexNormals();
    p.mesh.visible = p.known;
  }

  /** The ground at a ramp's foot and under its top edge, along the road it stands on. */
  private baseOf(r: Ramp, leg: Leg | undefined): GroundedBase {
    const level = this.host.levelAt?.(r, leg);
    const foot = this.host.groundAt(r.x, r.z, level);
    let top = foot;
    const steps = Math.ceil(r.length / BASE_STEP);
    for (let i = level && foot !== undefined ? 1 : steps; i <= steps; i++) {
      const u = (r.length * i) / steps;
      top = this.host.groundAt(r.x - Math.sin(r.yaw) * u, r.z - Math.cos(r.yaw) * u, level && { ...level, y: top ?? level.y }) ?? top;
    }
    return { foot: foot ?? 0, top: top ?? foot ?? 0, level, known: foot !== undefined };
  }

  /** Every two seconds the ramps near the camera, and those without ground yet, are put on the ground again; not right in front of the camera, where a vehicle can be on them. */
  private animateRamps(now: number, from: (p: { x: number; z: number }) => number): void {
    if (!this.rampSets.size || now - this.lastRampBase < 2) return;
    this.lastRampBase = now;
    for (const [key, set] of this.rampSets) {
      let moved = false;
      this.rebasing = set;
      set.ramps.forEach((r, i) => {
        const old = set.bases[i]!;
        const d = from(r);
        if (old.known && (d > GROUND_REACH || d < r.length + RAMP_CLEAR)) return;
        const base = this.baseOf(r, set.legs[i]);
        if (!base.known || (old.known && Math.abs(base.foot - old.foot) < 0.02 && Math.abs(base.top - old.top) < 0.02)) return;
        // in place: the pads and the vehicle read the same object
        Object.assign(old, base);
        const meshes = set.wedges.get(i);
        if (!meshes) return;
        moved = true;
        const g = rampGeometry(r, old);
        [g.top, g.sides].forEach((geometry, k) => {
          meshes[k]!.geometry.dispose();
          meshes[k]!.geometry = geometry;
        });
      });
      this.rebasing = undefined;
      if (moved) this.collideRamps(key, set);
    }
  }

  /** The wedges are walls and ground for the walker. */
  private collideRamps(key: string, set: RampSet): void {
    const name = `ramps/${key}`;
    this.host.world.remove(name);
    const meshes = [...set.wedges.values()].flat();
    if (!meshes.length) return;
    set.root.updateMatrixWorld(true);
    const box = new Box3();
    for (const m of meshes) box.expandByObject(m);
    this.host.world.add({ name, box: box.expandByScalar(0.5), make: () => Collider.fromObjects(meshes) });
  }

  /**
   * Shows the ramps of `key` (a race id): meshes that cast shadows and a
   * collision part for the walker and the car; undefined or empty removes them.
   * Each ramp stands on the ground at its foot and under its top edge; `legs`: per ramp the gates around it.
   */
  setRamps(key: string, ramps: readonly Ramp[] | undefined, legs: readonly (Leg | undefined)[] = []): void {
    const old = this.rampSets.get(key);
    if (old) {
      old.root.traverse((o) => (o as Mesh).isMesh && (o as Mesh).geometry.dispose());
      old.root.removeFromParent();
      this.host.world.remove(`ramps/${key}`);
      this.rampSets.delete(key);
    }
    if (!ramps?.length) return;
    const [topMat, sideMat] = this.materials();
    const root = new Group();
    root.name = `ramps/${key}`;
    const bases: GroundedBase[] = [];
    const pads: PadObject[] = [];
    const wedges: RampSet['wedges'] = new Map();
    ramps.forEach((r, i) => {
      const base = this.baseOf(r, legs[i]);
      bases.push(base);
      if (isPad(r)) {
        const m = this.padMaterials();
        const boost = r.boost.mode !== 'off';
        const mesh = new Mesh(padGeometry(r), boost ? m.boost : m.plain);
        mesh.renderOrder = 2;
        mesh.userData.pad = true;
        const pad = { mesh, ramp: r, base, known: false };
        this.drapePad(pad);
        pads.push(pad);
        root.add(mesh);
        return;
      }
      const g = rampGeometry(r, base);
      const meshes: [Mesh, Mesh] = [new Mesh(g.top, topMat), new Mesh(g.sides, sideMat)];
      wedges.set(i, meshes);
      root.add(...meshes);
    });
    this.host.adopt(root);
    // a pad is too thin to cast a shadow
    for (const p of pads) p.mesh.castShadow = false;
    this.root.add(root);
    const set = { root, ramps: [...ramps], bases, legs, wedges, pads };
    this.rampSets.set(key, set);
    // the wedges are walls and ground for the walker; the pads are not (the road under them is).
    // The vehicles take their ground and walls from the ramps themselves (rampGroundAt, rampPushAt), not
    // from this mesh: their body spheres would catch on a steep top or its edge while they drive up it.
    this.collideRamps(key, set);
  }

  /** Every shown ramp with its base (for the car's ground and the boosts). */
  get shownRamps(): { ramp: Ramp; base: RampBase }[] {
    const out: { ramp: Ramp; base: RampBase }[] = [];
    for (const s of this.rampSets.values()) s.ramps.forEach((ramp, i) => out.push({ ramp, base: s.bases[i]! }));
    return out;
  }

  /** The highest ramp surface under (x, z) that wheels near `nearY` can be on. */
  rampGroundAt(x: number, z: number, nearY: number): number | undefined {
    let best: number | undefined;
    for (const s of this.rampSets.values()) {
      if (s === this.rebasing) continue;
      s.ramps.forEach((r, i) => {
        const h = rampGround(r, s.bases[i]!, x, z, nearY);
        if (h !== undefined && (best === undefined || h > best)) best = h;
      });
    }
    return best;
  }

  /** The push out of the shown ramps' sides and backs for a vehicle's body circle at (x, z) with its wheels at `y` (ramp.ts `rampPush`). */
  rampPushAt(x: number, y: number, z: number, radius: number): { x: number; z: number } | undefined {
    let px = 0;
    let pz = 0;
    let touched = false;
    for (const s of this.rampSets.values())
      s.ramps.forEach((r, i) => {
        const p = rampPush(r, s.bases[i]!, x + px, y, z + pz, radius);
        if (!p) return;
        px += p.x;
        pz += p.z;
        touched = true;
      });
    return touched ? { x: px, z: pz } : undefined;
  }

  get rampKeys(): string[] {
    return [...this.rampSets.keys()];
  }

  // ---------------------------------------------------------------- start markers

  /**
   * A marker at the start of each race: a magenta light column with the green
   * start arch (seen from far), the ground icon on the road (start-marker.ts)
   * and the race's name over it. Races that cannot be driven yet get a grey
   * icon and column. The icon's texture and materials are shared.
   */
  setStartMarkers(list: readonly StartMarker[]): void {
    for (const m of this.markers) {
      m.column.dispose();
      m.decal.geometry.dispose();
      if (m.label) {
        m.label.material.map?.dispose();
        m.label.material.dispose();
      }
    }
    this.markers = [];
    this.markerRoot.clear();
    if (!list.length) return;
    const col = columnGeometry();
    this.decalMats ??= decalMaterials((this.decalMap = decalTexture()));
    this.archMat ??= new MeshBasicMaterial({ vertexColors: true, color: COLOURS.start, fog: false });
    for (const { id, start, width, name, drivable, leg } of list) {
      const root = new Group();
      const column = new MeshBasicMaterial({ color: drivable ? COLOURS.marker : 0x8a8a8a, vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide, fog: false });
      const c = new Mesh(col, column);
      c.scale.set(0.8, 2.6, 0.8);
      c.renderOrder = 3;
      root.add(c);
      if (drivable) root.add(new Mesh(this.arch(width, 'start'), this.archMat));
      const level = this.host.levelAt?.({ ...start, width }, leg);
      const y = this.host.groundAt(start.x, start.z, level);
      root.position.set(start.x, y ?? 0, start.z);
      root.rotation.y = start.yaw;
      const decal = new Mesh(decalGeometry(start), drivable ? this.decalMats.live : this.decalMats.idle);
      decal.renderOrder = 2;
      decal.name = `race-start-icon/${id}`;
      const known = drape(decal.geometry, start, (x, z) => this.host.groundAt(x, z, level));
      decal.visible = known;
      const label = labelSprite(name);
      if (label) {
        label.position.set(start.x, (y ?? 0) + LABEL_LIFT, start.z);
        label.name = `race-start-name/${id}`;
      }
      this.markerRoot.add(root, decal, ...(label ? [label] : []));
      this.markers.push({ id, name, pose: start, width, leg, root, column, decal, label, known, drivable });
    }
  }

  /** For each person at the screen: only the starts within `reach` m of (x, z) show; undefined: all of them. */
  markersNear: readonly { x: number; z: number; reach: number }[] | undefined;
  /** The race whose column and arch are hidden (hideMarker). */
  private hiddenMarker: string | undefined;

  set markersVisible(on: boolean) {
    this.markerRoot.visible = on;
  }

  get markersVisible(): boolean {
    return this.markerRoot.visible;
  }

  /** Hides the column and arch of one race (the one edited shows its own gates; its icon and name stay). */
  hideMarker(id: string | undefined): void {
    this.hiddenMarker = id;
    for (const m of this.markers) m.root.visible = m.id !== id;
  }

  /** The start markers (tests). */
  get startMarkers(): readonly { id: string; drivable: boolean; known: boolean }[] {
    return this.markers;
  }

  /** Per frame: the icons pulse; every two seconds the icons near the camera are laid on the ground again (it gets finer as tiles load). */
  private animateMarkers(now: number, from: (p: { x: number; z: number }) => number, real: number): void {
    if (!this.markers.length || !this.markerRoot.visible) return;
    if (this.decalMats) this.decalMats.live.color.setScalar(0.82 + 0.18 * Math.sin((2 * Math.PI * now) / 2.4));
    const redrape = real - this.lastDrape > 2;
    if (redrape) this.lastDrape = real;
    const near = this.markersNear;
    for (const m of this.markers) {
      // (`aim` shows and hides them)
      if (near && !near.some((n) => Math.hypot(m.pose.x - n.x, m.pose.z - n.z) <= n.reach)) continue;
      if ((redrape && from(m.pose) < GROUND_REACH) || (!m.known && redrape)) {
        const level = this.host.levelAt?.({ ...m.pose, width: m.width }, m.leg);
        m.known = drape(m.decal.geometry, m.pose, (x, z) => this.host.groundAt(x, z, level));
        const y = this.host.groundAt(m.pose.x, m.pose.z, level);
        if (y !== undefined) {
          m.root.position.y = y;
          if (m.label) m.label.position.y = y + LABEL_LIFT;
        }
      }
    }
  }

  /** Disposes everything (tests). */
  dispose(): void {
    this.clearGates();
    for (const key of this.rampKeys) this.setRamps(key, undefined);
    for (const g of [...this.archCache.values(), ...this.glowCache.values()]) g.dispose();
    this.chevrons?.dispose();
    for (const m of this.rampMaterials ?? []) (m as Material).dispose();
    if (this.padMats) {
      this.padMats.plain.dispose();
      this.padMats.boost.dispose();
      this.padMats.glow.dispose();
    }
    this.setStartMarkers([]);
    for (const m of [this.ghost.model, this.ghost.bike, this.ghost.kart]) m.dispose();
    this.column.geometry.dispose();
    this.column.material.dispose();
    this.decalMap?.dispose();
    this.decalMats?.live.dispose();
    this.decalMats?.idle.dispose();
    this.archMat?.dispose();
  }
}
