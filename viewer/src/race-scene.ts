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
import { CarModel } from './car.ts';
import { Collider } from './collider.ts';
import type { GhostPose } from './ghost.ts';
import type { Pose } from './race-model.ts';
import { isPad, rampGround, rampRise, type Ramp, type RampBase } from './ramp.ts';
import { decalGeometry, decalMaterials, decalTexture, drape, LABEL_FAR, LABEL_LIFT, labelHeight, labelSprite } from './start-marker.ts';
import type { VehicleKind } from './vehicle.ts';
import type { CompositeWorld } from './world.ts';

export type GateLook = 'checkpoint' | 'start' | 'finish';
/** How a gate is shown: racing (next, after, hidden) or designing (all, one selected). */
export type GateState = 'next' | 'after' | 'hidden' | 'design' | 'selected';

export interface SceneGate extends Pose {
  width: number;
  look: GateLook;
}

export interface RaceSceneHost {
  /** The road surface or terrain height at (x, z), undefined where it is not loaded. */
  groundAt(x: number, z: number): number | undefined;
  /** Ramps are added here as collision parts (the walker and the car). */
  world: CompositeWorld;
  /** Lets meshes cast and receive the sun's shadows. */
  adopt(root: Object3D): void;
}

const ARCH_TUBE = 0.28;
const ARCH_SINK = 0.4;
const GLOW_DEPTH = 3;
const COLOURS = { checkpoint: 0xffd21a, start: 0x5dff86, finish: 0xffffff, selected: 0x4fe3ff, marker: 0xff4fd8 } as const;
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
}

interface MarkerObject {
  id: string;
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
  root: Group;
  arch: MeshBasicMaterial;
  glow: MeshBasicMaterial;
  gate: SceneGate;
}

/** Chevrons pointing up the ramp, yellow on dark grey, as a small repeating texture made in code. */
function chevronTexture(): DataTexture {
  const n = 64;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      // v grows up the ramp (texture y), the chevron's point in the middle of u
      const u = x / n;
      const v = y / n;
      const stripe = (v - Math.abs(u - 0.5) * 0.9 + 4) % 0.5 < 0.22;
      const c = stripe ? [255, 196, 32] : [46, 46, 50];
      data.set([...c, 255], (y * n + x) * 4);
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

/** How far a flat boost pad (0°) is drawn over the road, m (the car's ground stays the road). */
export const PAD_LIFT = 0.04;

/** A wedge in world coordinates on its base: top with chevrons (uv: across, up), sides and back. */
export function rampGeometry(r: Ramp, base: RampBase): { top: BufferGeometry; sides: BufferGeometry } {
  const fx = -Math.sin(r.yaw);
  const fz = -Math.cos(r.yaw);
  const rx = Math.cos(r.yaw);
  const rz = -Math.sin(r.yaw);
  const hw = r.width / 2;
  // a flat pad lies a few centimetres over the road so it never flickers into it; a wedge starts a little below the ground at its foot, so it never shows an edge there
  const pad = isPad(r) ? PAD_LIFT : 0;
  const rise = rampRise(r) + pad;
  const at = (u: number, v: number, y: number) => [r.x + fx * u + rx * v, y, r.z + fz * u + rz * v];
  const foot = pad ? base.foot + pad : base.foot - 0.05;
  const fl = at(0, -hw, foot);
  const fr = at(0, hw, foot);
  const tl = at(r.length, -hw, base.top + rise);
  const tr = at(r.length, hw, base.top + rise);
  const bl = at(r.length, -hw, base.top - 0.3);
  const br = at(r.length, hw, base.top - 0.3);
  const top = new BufferGeometry();
  top.setAttribute('position', new BufferAttribute(new Float32Array([...fl, ...fr, ...tl, ...tr]), 3));
  const ru = r.width / 4;
  const rv = Math.hypot(r.length, rise) / 3;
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

interface RampSet {
  root: Group;
  ramps: Ramp[];
  bases: RampBase[];
}

/** A translucent copy of the car (or the motorbike) that replays the best run. */
export class GhostCar {
  readonly model = new CarModel();
  readonly bike = new BikeModel();

  constructor() {
    this.model.root.name = 'ghost-car';
    this.model.root.visible = false;
    this.bike.root.name = 'ghost-bike';
    this.bike.root.visible = false;
    const tint = new Color(0x9fd8ff);
    for (const root of [this.model.root, this.bike.root]) {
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
  }

  show(p: GhostPose | undefined, vehicle: VehicleKind = 'car'): void {
    const root = this.model.root;
    root.visible = !!p && vehicle === 'car';
    this.bike.root.visible = !!p && vehicle === 'bike';
    if (!p) return;
    if (vehicle === 'bike') return this.bike.showPose(p);
    root.position.set(p.x, p.y, p.z);
    root.rotation.set(p.pitch, p.yaw, -p.roll);
  }
}

export class RaceScene {
  readonly root = new Group();
  readonly ghost = new GhostCar();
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
  private markers: MarkerObject[] = [];
  private lastHeights = 0;
  private lastDrape = 0;
  private decalMap: DataTexture | undefined;
  private decalMats: { live: MeshBasicMaterial; idle: MeshBasicMaterial } | undefined;
  private archMat: MeshBasicMaterial | undefined;

  constructor(host: RaceSceneHost) {
    this.host = host;
    this.root.name = 'races';
    this.gateRoot.name = 'race-gates';
    this.markerRoot.name = 'race-start-markers';
    this.column = new Mesh(columnGeometry(), new MeshBasicMaterial({ color: COLOURS.checkpoint, vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide, fog: false }));
    this.column.renderOrder = 3;
    // taller than the checkpoint run's beacons, so the next gate shows from far over roofs and trees
    this.column.scale.set(1.2, 2.6, 1.2);
    this.column.visible = false;
    this.root.add(this.gateRoot, this.markerRoot, this.column, this.ghost.model.root, this.ghost.bike.root);
  }

  // ---------------------------------------------------------------- gates

  private arch(width: number, look: GateLook): BufferGeometry {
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
      root.position.set(gate.x, this.host.groundAt(gate.x, gate.z) ?? 0, gate.z);
      root.rotation.y = gate.yaw;
      root.visible = false;
      root.userData.heightKnown = this.host.groundAt(gate.x, gate.z) !== undefined;
      this.gateRoot.add(root);
      this.gates.push({ root, arch, glow, gate });
    }
    this.states = gates.map(() => 'hidden');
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

  /** Pulse of the next gate's light column; gates placed before their ground was loaded are put on it. */
  animate(now: number, camX: number, camZ: number, camY?: number): void {
    if (this.column.visible) {
      const d = Math.hypot(this.column.position.x - camX, this.column.position.z - camZ);
      this.column.material.opacity = beaconOpacity('next', d, now) * 0.8;
    }
    this.animateMarkers(now, camX, camZ, camY);
    if (now - this.lastHeights > 1) {
      this.lastHeights = now;
      for (const g of this.gates) {
        if (g.root.userData.heightKnown) continue;
        const y = this.host.groundAt(g.gate.x, g.gate.z);
        if (y === undefined) continue;
        g.root.position.y = y;
        g.root.userData.heightKnown = true;
      }
      const c = this.gates[this.columnGate];
      if (c) this.column.position.copy(c.root.position);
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

  /**
   * Shows the ramps of `key` (a race id): meshes that cast shadows and a
   * collision part for the walker and the car; undefined or empty removes them.
   * Each ramp stands on the ground at its foot and under its top edge.
   */
  setRamps(key: string, ramps: readonly Ramp[] | undefined): void {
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
    const bases: RampBase[] = [];
    for (const r of ramps) {
      const foot = this.host.groundAt(r.x, r.z) ?? 0;
      const tx = r.x - Math.sin(r.yaw) * r.length;
      const tz = r.z - Math.cos(r.yaw) * r.length;
      const base = { foot, top: this.host.groundAt(tx, tz) ?? foot };
      bases.push(base);
      const g = rampGeometry(r, base);
      root.add(new Mesh(g.top, topMat), new Mesh(g.sides, sideMat));
    }
    this.host.adopt(root);
    this.root.add(root);
    this.rampSets.set(key, { root, ramps: [...ramps], bases });
    root.updateMatrixWorld(true);
    const box = new Box3().setFromObject(root).expandByScalar(0.5);
    this.host.world.add({ name: `ramps/${key}`, box, make: () => Collider.fromObjects([root]) });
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
    for (const s of this.rampSets.values())
      s.ramps.forEach((r, i) => {
        const h = rampGround(r, s.bases[i]!, x, z, nearY);
        if (h !== undefined && (best === undefined || h > best)) best = h;
      });
    return best;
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
    for (const { id, start, width, name, drivable } of list) {
      const root = new Group();
      const column = new MeshBasicMaterial({ color: drivable ? COLOURS.marker : 0x8a8a8a, vertexColors: true, transparent: true, depthWrite: false, side: DoubleSide, fog: false });
      const c = new Mesh(col, column);
      c.scale.set(0.8, 2.6, 0.8);
      c.renderOrder = 3;
      root.add(c);
      if (drivable) root.add(new Mesh(this.arch(width, 'start'), this.archMat));
      const y = this.host.groundAt(start.x, start.z);
      root.position.set(start.x, y ?? 0, start.z);
      root.rotation.y = start.yaw;
      const decal = new Mesh(decalGeometry(start), drivable ? this.decalMats.live : this.decalMats.idle);
      decal.renderOrder = 2;
      decal.name = `race-start-icon/${id}`;
      const known = drape(decal.geometry, start, this.host.groundAt);
      decal.visible = known;
      const label = labelSprite(name);
      if (label) {
        label.position.set(start.x, (y ?? 0) + LABEL_LIFT, start.z);
        label.name = `race-start-name/${id}`;
      }
      this.markerRoot.add(root, decal, ...(label ? [label] : []));
      this.markers.push({ id, pose: start, root, column, decal, label, known, drivable });
    }
  }

  set markersVisible(on: boolean) {
    this.markerRoot.visible = on;
  }

  get markersVisible(): boolean {
    return this.markerRoot.visible;
  }

  /** Hides the column and arch of one race (the one edited shows its own gates; its icon and name stay). */
  hideMarker(id: string | undefined): void {
    for (const m of this.markers) m.root.visible = m.id !== id;
  }

  /** The start markers (tests). */
  get startMarkers(): readonly { id: string; drivable: boolean; known: boolean }[] {
    return this.markers;
  }

  /** Per frame: the columns fade with distance, the icons pulse, the names keep their size on the screen; every two seconds the icons near the camera are laid on the ground again (it gets finer as tiles load). */
  private animateMarkers(now: number, camX: number, camZ: number, camY: number | undefined): void {
    if (!this.markers.length || !this.markerRoot.visible) return;
    if (this.decalMats) this.decalMats.live.color.setScalar(0.82 + 0.18 * Math.sin((2 * Math.PI * now) / 2.4));
    const redrape = now - this.lastDrape > 2;
    if (redrape) this.lastDrape = now;
    for (const m of this.markers) {
      const d = Math.hypot(m.pose.x - camX, m.pose.z - camZ);
      if (m.root.visible) m.column.opacity = Math.min(0.75, beaconOpacity('gate', d, now) * 1.2) * (m.drivable ? 1 : 0.6);
      if ((redrape && d < 400) || (!m.known && redrape)) {
        m.known = drape(m.decal.geometry, m.pose, this.host.groundAt);
        m.decal.visible = m.known;
        const y = this.host.groundAt(m.pose.x, m.pose.z);
        if (y !== undefined) {
          m.root.position.y = y;
          if (m.label) m.label.position.y = y + LABEL_LIFT;
        }
      }
      const l = m.label;
      if (l) {
        const dy = camY === undefined ? 0 : camY - l.position.y;
        const dist = Math.hypot(d, dy);
        l.visible = dist < LABEL_FAR;
        const h = labelHeight(dist);
        l.scale.set(h * (l.userData.aspect as number), h, 1);
        l.material.opacity = 1 - Math.max(0, Math.min(1, (dist - LABEL_FAR * 0.75) / (LABEL_FAR * 0.25)));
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
    this.setStartMarkers([]);
    this.decalMap?.dispose();
    this.decalMats?.live.dispose();
    this.decalMats?.idle.dispose();
    this.archMat?.dispose();
  }
}
