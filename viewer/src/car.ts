/**
 * The car of the driving mode, built from primitives in code: a body,
 * a glass cabin with a roof, bumpers, four wheels that spin and steer,
 * headlights and brake lights that light up when braking, and a soft
 * dark blob under it. Plain colours, an original design. The group's origin
 * is the ground contact point under the middle of the car; forward is −z.
 */
import {
  BoxGeometry,
  CircleGeometry,
  CylinderGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  type BufferGeometry,
  type Material,
} from 'three';
import { CAR, type Vehicle } from './vehicle.ts';

const BODY = 0x2f8f9d;
const GLASS = 0x1d2a33;
const TRIM = 0x2b2b2e;
const TYRE = 0x1a1a1a;
const HUB = 0xb9bcc0;
const BRAKE_OFF = 0x5a1414;
const BRAKE_ON = 0xff2a2a;

export class CarModel {
  readonly root = new Group();
  private readonly pivots: Group[] = [];
  private readonly spins: Group[] = [];
  private readonly brakeMat = new MeshBasicMaterial({ color: BRAKE_OFF });
  private readonly owned: (BufferGeometry | Material)[] = [];

  constructor() {
    this.root.name = 'car';
    this.root.rotation.order = 'YXZ';
    const L = CAR.length;
    const W = CAR.width;
    const r = CAR.wheelRadius;
    const body = this.mat(new MeshLambertMaterial({ color: BODY }));
    const glass = this.mat(new MeshLambertMaterial({ color: GLASS }));
    const trim = this.mat(new MeshLambertMaterial({ color: TRIM }));
    const box = (w: number, h: number, d: number, mat: Material, x: number, y: number, z: number) => {
      const m = new Mesh(this.geo(new BoxGeometry(w, h, d)), mat);
      m.position.set(x, y, z);
      this.root.add(m);
      return m;
    };
    // lower body (a little narrower than the wheels, so they show), bonnet and boot, cabin glass and roof
    const bw = W - 0.1;
    box(bw, 0.5, L - 0.3, body, 0, 0.5, 0);
    box(bw - 0.06, 0.14, 1.05, body, 0, 0.82, -1.45);
    box(bw - 0.06, 0.14, 0.7, body, 0, 0.82, 1.6);
    box(bw - 0.14, 0.46, 2.1, glass, 0, 1.12, 0.15);
    box(bw - 0.18, 0.07, 1.8, body, 0, 1.38, 0.2);
    // bumpers
    box(bw + 0.02, 0.18, 0.16, trim, 0, 0.36, -L / 2 + 0.08);
    box(bw + 0.02, 0.18, 0.16, trim, 0, 0.36, L / 2 - 0.08);
    // headlights and brake lights
    const head = this.mat(new MeshBasicMaterial({ color: 0xfff6d8 }));
    for (const s of [-1, 1]) {
      box(0.36, 0.12, 0.04, head, s * (bw / 2 - 0.26), 0.62, -L / 2 + 0.14);
      const b = new Mesh(this.geo(new BoxGeometry(0.34, 0.12, 0.04)), this.brakeMat);
      b.position.set(s * (bw / 2 - 0.25), 0.64, L / 2 - 0.14);
      this.root.add(b);
    }
    // wheels: pivot (steering) → spin → tyre and hub; a spoke bar shows the rotation
    const tyreGeo = this.geo(new CylinderGeometry(r, r, 0.24, 18).rotateZ(Math.PI / 2));
    const hubGeo = this.geo(new CylinderGeometry(r * 0.55, r * 0.55, 0.26, 12).rotateZ(Math.PI / 2));
    const spokeGeo = this.geo(new BoxGeometry(0.27, r * 1.5, 0.08));
    const tyre = this.mat(new MeshLambertMaterial({ color: TYRE }));
    const hub = this.mat(new MeshLambertMaterial({ color: HUB }));
    for (const [x, z] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ] as const) {
      const pivot = new Group();
      pivot.position.set(x * (CAR.track / 2), r, z * (CAR.wheelbase / 2));
      const spin = new Group();
      spin.add(new Mesh(tyreGeo, tyre), new Mesh(hubGeo, hub), new Mesh(spokeGeo, hub));
      pivot.add(spin);
      this.root.add(pivot);
      if (z < 0) this.pivots.push(pivot);
      this.spins.push(spin);
    }
    // contact shadow
    const blob = new Mesh(
      this.geo(new CircleGeometry(1, 24).rotateX(-Math.PI / 2).scale(W * 0.62, 1, L * 0.56)),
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

  /** Moves the model to the vehicle's pose. */
  sync(v: Vehicle): void {
    this.root.position.copy(v.position);
    this.root.rotation.set(v.pitch, v.yaw, -v.roll);
    for (const p of this.pivots) p.rotation.y = -v.steer;
    for (const s of this.spins) s.rotation.x = -v.wheelSpin;
    this.brakeMat.color.setHex(v.braking ? BRAKE_ON : BRAKE_OFF);
  }

  dispose(): void {
    for (const o of this.owned) o.dispose();
    this.brakeMat.dispose();
  }
}
