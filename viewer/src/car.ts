/**
 * The car of the driving mode, built in code: a low coupe with a curved,
 * lofted body (a long bonnet, wide rear haunches, a fastback tail with a
 * small lip), a glass cabin under a body-coloured roof, a splitter, sills
 * and a diffuser, slim headlights and a full-width tail light that lights up
 * when braking, five-spoke wheels that spin and steer, and a soft dark blob
 * under it. An original design, not a copy of any real car. The group's
 * origin is the ground contact point under the middle of the car; forward
 * is −z.
 */
import {
  BoxGeometry,
  BufferGeometry,
  CircleGeometry,
  CylinderGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshPhongMaterial,
  type Material,
} from 'three';
import { TailLight } from './headlights.ts';
import { mirrorSky } from './sky-mirror.ts';
import { MODEL_PAINT, PAINT } from './vehicle-paint.ts';
import { CAR, type DrawnVehicle } from './vehicle.ts';

const GLASS = 0x10171d;
const TRIM = 0x17181a;
const TYRE = 0x121212;
const RIM = 0xc9ccd1;
const BRAKE_OFF = 0x5a0f0f;
const BRAKE_ON = 0xff2a2a;

/** A control point of a curve along the car: the position z (m, −z is the front) and the value there. */
export type Knot = readonly [z: number, value: number];

/** A smooth curve through the knots (Catmull-Rom, clamped at both ends). */
export function curve(knots: readonly Knot[]): (z: number) => number {
  const n = knots.length;
  const slope = (i: number): number => {
    const a = knots[Math.max(0, i - 1)]!;
    const b = knots[Math.min(n - 1, i + 1)]!;
    return b[0] === a[0] ? 0 : (b[1] - a[1]) / (b[0] - a[0]);
  };
  return (z) => {
    if (z <= knots[0]![0]) return knots[0]![1];
    if (z >= knots[n - 1]![0]) return knots[n - 1]![1];
    let i = 0;
    while (z > knots[i + 1]![0]) i++;
    const [z0, v0] = knots[i]!;
    const [z1, v1] = knots[i + 1]!;
    const h = z1 - z0;
    const t = (z - z0) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * v0 + (t3 - 2 * t2 + t) * h * slope(i) + (-2 * t3 + 3 * t2) * v1 + (t3 - t2) * h * slope(i + 1);
  };
}

/** The shape of a lofted shell: per position z, the half width, the bottom and the top of its rounded cross-section. */
export interface Shell {
  from: number;
  to: number;
  half: (z: number) => number;
  bottom: (z: number) => number;
  top: (z: number) => number;
  /** Roundness of the section: 1 an ellipse, towards 0 a box. */
  round: number;
}

/**
 * A closed shell lofted along z from rounded (superellipse) cross-sections,
 * with flat caps at both ends; smooth normals, outward faces.
 */
export function loft(s: Shell, stations = 32, ring = 24): BufferGeometry {
  const pos: number[] = [];
  const idx: number[] = [];
  for (let j = 0; j <= stations; j++) {
    const z = s.from + ((s.to - s.from) * j) / stations;
    const w = Math.max(1e-3, s.half(z));
    const y0 = s.bottom(z);
    const y1 = Math.max(y0 + 1e-3, s.top(z));
    for (let i = 0; i < ring; i++) {
      const a = (i / ring) * Math.PI * 2;
      const c = Math.cos(a);
      const sn = Math.sin(a);
      pos.push(w * Math.sign(c) * Math.abs(c) ** s.round, (y0 + y1) / 2 + ((y1 - y0) / 2) * Math.sign(sn) * Math.abs(sn) ** s.round, z);
    }
  }
  for (let j = 0; j < stations; j++)
    for (let i = 0; i < ring; i++) {
      const a = j * ring + i;
      const b = j * ring + ((i + 1) % ring);
      idx.push(a, b, a + ring, b, b + ring, a + ring);
    }
  // caps
  for (const [j, z] of [
    [0, s.from],
    [stations, s.to],
  ] as const) {
    const centre = pos.length / 3;
    pos.push(0, (s.bottom(z) + s.top(z)) / 2, z);
    for (let i = 0; i < ring; i++) {
      const a = j * ring + i;
      const b = j * ring + ((i + 1) % ring);
      if (j === 0) idx.push(centre, b, a);
      else idx.push(centre, a, b);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const L = CAR.length;
const F = -L / 2;
const R = L / 2;
/** The wheels' positions along the car. */
const AXLE = CAR.wheelbase / 2;

/** The body below the windows: a low nose, front wings, a waist at the doors, wide rear haunches, a short tail. */
export const BODY_SHELL: Shell = {
  from: F,
  to: R,
  half: curve([
    [F, 0.52],
    [F + 0.12, 0.76],
    [-AXLE, 0.9],
    [-0.35, 0.855],
    [0.45, 0.865],
    [AXLE, 0.93],
    [R - 0.14, 0.86],
    [R, 0.7],
  ]),
  bottom: curve([
    [F, 0.3],
    [F + 0.25, 0.19],
    [-AXLE + 0.5, 0.15],
    [AXLE - 0.5, 0.15],
    [R - 0.3, 0.22],
    [R, 0.36],
  ]),
  top: curve([
    [F, 0.5],
    [F + 0.2, 0.6],
    [-AXLE, 0.7],
    [-0.75, 0.8],
    [0.3, 0.84],
    [AXLE, 0.93],
    [R - 0.12, 0.92],
    [R, 0.8],
  ]),
  round: 0.52,
};

/** Where the windscreen starts and the rear glass ends. */
const CABIN_FROM = -0.82;
const CABIN_TO = 1.62;
/** The roof line: a raked windscreen, the highest point over the seats, a long fastback. */
const ROOF = curve([
  [CABIN_FROM, 0.78],
  [-0.45, 1.02],
  [-0.05, 1.19],
  [0.3, 1.22],
  [0.75, 1.17],
  [1.2, 1.04],
  [CABIN_TO, 0.9],
]);
const CABIN_HALF = curve([
  [CABIN_FROM, 0.66],
  [-0.3, 0.72],
  [0.5, 0.71],
  [1.2, 0.66],
  [CABIN_TO, 0.56],
]);

/** The glass cabin, sunk a little into the body. */
export const CABIN_SHELL: Shell = { from: CABIN_FROM, to: CABIN_TO, half: CABIN_HALF, bottom: (z) => BODY_SHELL.top(z) - 0.12, top: ROOF, round: 0.62 };

/** The roof panel over the glass, in the body colour. */
export const ROOF_SHELL: Shell = {
  from: -0.2,
  to: 1.05,
  half: (z) => CABIN_HALF(z) * 0.86 * Math.min(1, 0.55 + Math.min(z + 0.2, 1.05 - z) * 2.2),
  bottom: (z) => ROOF(z) - 0.1,
  top: (z) => ROOF(z) + 0.012,
  round: 0.6,
};

/** What a look of the car from a model file is built with (vehicle-file.ts). */
export interface CarBuild {
  /** Everything that does not turn; origin on the ground under the middle, forward −z. */
  body: Group;
  /** A wheel with its axle at (x, y, z): what is put into the group turns with it. `steers`: a front wheel. */
  wheel(x: number, y: number, z: number, steers: boolean, radius: number): Group;
  /** Adds a shape; the model disposes it. */
  add(group: Group, geometry: BufferGeometry, material: Material): void;
  /** The material of the rear lights. */
  tail(off: number, braking: number): MeshBasicMaterial;
}
/** A look of the car from a model file. Only the look: the physics (vehicle.ts) know nothing of it. */
export interface CarDesign {
  /** The colour of its paint. */
  paint: number;
  build(b: CarBuild): void;
}

/** Puts a new model of a vehicle in the place of the old one, which is disposed. */
export function takePlace<T extends { readonly root: Group; dispose(): void }>(old: T, next: T): T {
  next.root.name = old.root.name;
  next.root.visible = old.root.visible;
  old.root.parent?.add(next.root);
  old.root.removeFromParent();
  old.dispose();
  return next;
}

export class CarModel {
  readonly root = new Group();
  /** The look from a file; undefined: the built-in car. */
  readonly look: CarDesign | undefined;
  private readonly pivots: Group[] = [];
  /** The wheels, and how often each turns for one turn of the wheel that the physics have. */
  private readonly spins: { group: Group; rate: number }[] = [];
  /** The rear light. */
  tail = new TailLight(BRAKE_OFF, BRAKE_ON);
  private readonly owned: (BufferGeometry | Material)[] = [];

  constructor(look?: CarDesign) {
    this.look = look;
    this.root.name = 'car';
    this.root.rotation.order = 'YXZ';
    if (look)
      look.build({
        body: this.root,
        wheel: (x, y, z, steers, radius) => this.wheel(x, y, z, steers, CAR.wheelRadius / radius),
        add: (group, geometry, material) => void group.add(new Mesh(this.geo(geometry), this.mat(material))),
        tail: (off, braking) => (this.tail = new TailLight(off, braking)).material,
      });
    else this.buildCoupe();
    this.addShadow();
  }

  /** A wheel: it steers in its outer group and turns in its inner one, which is returned. */
  private wheel(x: number, y: number, z: number, steers: boolean, rate = 1): Group {
    const pivot = new Group();
    pivot.position.set(x, y, z);
    const spin = new Group();
    pivot.add(spin);
    this.root.add(pivot);
    if (steers) this.pivots.push(pivot);
    this.spins.push({ group: spin, rate });
    return spin;
  }

  private buildCoupe(): void {
    const r = CAR.wheelRadius;
    const paint = this.mat(new MeshPhongMaterial({ name: PAINT, color: MODEL_PAINT.car, specular: 0x8a8a8a, shininess: 70 }));
    const glass = this.mat(new MeshPhongMaterial({ color: GLASS, specular: 0xa8c4d8, shininess: 120 }));
    mirrorSky(paint, 0.05, 0.75);
    mirrorSky(glass, 0.12, 0.75);
    const trim = this.mat(new MeshLambertMaterial({ color: TRIM }));
    const add = (geometry: BufferGeometry, mat: Material, x = 0, y = 0, z = 0): Mesh => {
      const m = new Mesh(this.geo(geometry), mat);
      m.position.set(x, y, z);
      this.root.add(m);
      return m;
    };
    const box = (w: number, h: number, d: number, mat: Material, x: number, y: number, z: number): Mesh => add(new BoxGeometry(w, h, d), mat, x, y, z);

    add(loft(BODY_SHELL, 40, 28), paint);
    add(loft(CABIN_SHELL, 24, 24), glass);
    add(loft(ROOF_SHELL, 14, 20), paint);

    // under the paint: splitter, sills, diffuser and the air intake in the nose
    box(1.5, 0.05, 0.34, trim, 0, 0.17, F + 0.2);
    box(1.0, 0.13, 0.06, trim, 0, 0.36, F + 0.035);
    for (const s of [-1, 1]) box(0.08, 0.09, CAR.wheelbase - 0.95, trim, s * 0.84, 0.17, 0);
    box(1.3, 0.16, 0.3, trim, 0, 0.27, R - 0.14);
    // the lip on the tail
    box(1.34, 0.03, 0.16, paint, 0, BODY_SHELL.top(R - 0.13) + 0.01, R - 0.13).rotation.x = 0.2;
    // exhausts and mirrors
    const pipe = this.geo(new CylinderGeometry(0.05, 0.05, 0.12, 10).rotateX(Math.PI / 2));
    const metal = this.mat(new MeshPhongMaterial({ color: RIM, specular: 0xffffff, shininess: 90 }));
    for (const s of [-1, 1]) {
      const p = new Mesh(pipe, metal);
      p.position.set(s * 0.42, 0.3, R + 0.01);
      this.root.add(p);
      box(0.1, 0.06, 0.09, paint, s * 0.79, 0.9, -0.52);
    }
    // slim headlights that follow the wings, and a tail light across the whole rear
    const head = this.mat(new MeshBasicMaterial({ color: 0xfff6d8 }));
    for (const s of [-1, 1]) {
      const h = box(0.3, 0.05, 0.16, head, s * 0.56, BODY_SHELL.top(F + 0.24) - 0.035, F + 0.24);
      h.rotation.set(-0.42, s * -0.5, 0);
    }
    const tail = new Mesh(this.geo(new BoxGeometry(1.36, 0.055, 0.05)), this.tail.material);
    tail.position.set(0, 0.7, R - 0.012);
    this.root.add(tail);

    // wheels: pivot (steering) → spin → tyre, rim and five spokes; a dark arch behind each
    const tyreW = 0.25;
    const tyreGeo = this.geo(new CylinderGeometry(r, r, tyreW, 24).rotateZ(Math.PI / 2));
    const rimGeo = this.geo(new CylinderGeometry(r * 0.7, r * 0.7, tyreW + 0.01, 20).rotateZ(Math.PI / 2));
    const capGeo = this.geo(new CylinderGeometry(r * 0.16, r * 0.16, tyreW + 0.035, 10).rotateZ(Math.PI / 2));
    const spokeGeo = this.geo(new BoxGeometry(tyreW + 0.025, r * 0.66, 0.05).translate(0, r * 0.33, 0));
    const archGeo = this.geo(new CylinderGeometry(r + 0.035, r + 0.035, 0.3, 24).rotateZ(Math.PI / 2));
    const tyre = this.mat(new MeshLambertMaterial({ color: TYRE }));
    const dark = this.mat(new MeshLambertMaterial({ color: 0x26282b }));
    for (const [x, z] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const) {
      // the wheels sit a little wider than the physics track, flush with the wings
      const wx = x * (CAR.track / 2 + 0.02 + (z > 0 ? 0.025 : 0));
      const arch = new Mesh(archGeo, trim);
      arch.position.set(wx - x * 0.07, r + 0.02, z * AXLE);
      this.root.add(arch);
      const spin = this.wheel(wx, r, z * AXLE, z < 0);
      spin.add(new Mesh(tyreGeo, tyre), new Mesh(rimGeo, dark), new Mesh(capGeo, metal));
      for (let k = 0; k < 5; k++) {
        const spoke = new Mesh(spokeGeo, metal);
        spoke.rotation.x = (k / 5) * Math.PI * 2;
        spin.add(spoke);
      }
    }
  }

  /** The contact shadow. */
  private addShadow(): void {
    const blob = new Mesh(
      this.geo(new CircleGeometry(1, 24).rotateX(-Math.PI / 2).scale(CAR.width * 0.62, 1, L * 0.56)),
      this.mat(new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 })),
    );
    blob.position.y = 0.04;
    blob.renderOrder = 1;
    this.root.add(blob);
  }

  private geo<T extends BufferGeometry>(g: T): T {
    this.owned.push(g);
    return g;
  }

  private mat<T extends Material>(m: T): T {
    this.owned.push(m);
    return m;
  }

  /** A model with another look in this one's place (parent, name, visibility); this one is disposed. */
  replaceBy(look: CarDesign | undefined): CarModel {
    return takePlace(this, new CarModel(look));
  }

  /** Moves the model to the vehicle's pose. */
  sync(v: DrawnVehicle): void {
    this.root.position.copy(v.position);
    this.root.rotation.set(v.pitch, v.yaw, -v.roll);
    for (const p of this.pivots) p.rotation.y = -v.steer;
    for (const s of this.spins) s.group.rotation.x = -v.wheelSpin * s.rate;
    this.tail.set({ braking: v.braking });
  }

  dispose(): void {
    for (const o of this.owned) o.dispose();
    this.tail.material.dispose();
  }
}
