/**
 * The go-kart of the driving mode with its driver, built in code: an open racing kart of our own design, no brand, no
 * logo. A tube frame with a floor, a nose, a front panel, side pods and a rear bumper in plastic, slick tyres on small
 * rims, a bucket seat, and beside it a one-cylinder two-stroke engine with its exhaust. The driver wears the closed
 * helmet (bike-helmet.ts); the hands turn with the steering wheel. For the night there is one small lamp in front.
 *
 * Its frame: origin on the ground under the middle between the axles, forward −z. Parts are merged per material.
 */
import { BoxGeometry, CircleGeometry, CylinderGeometry, Group, LatheGeometry, Mesh, MeshBasicMaterial, MeshLambertMaterial, MeshPhongMaterial, SphereGeometry, TorusGeometry, Vector2, type BufferGeometry, type Material, type Vector3 } from 'three';
import { buildRider } from './bike-naked.ts';
import { at, Parts, skin, v3 } from './bike-parts.ts';
import { curve, loft } from './car.ts';
import { TailLight } from './headlights.ts';
import { Rider } from './rider.ts';
import { mirrorSky } from './sky-mirror.ts';
import { MODEL_PAINT, PAINT } from './vehicle-paint.ts';
import { KART, type DrawnVehicle, type Vehicle, type VehiclePose } from './vehicle.ts';

const AXLE = KART.wheelbase / 2;
const REAR_R = KART.wheelRadius;
const FRONT_R = 0.128;
const RIM_R = 0.072;
/** The middle of each wheel to the side, and its width, m. */
const FRONT = { x: 0.55, width: 0.13 };
const REAR = { x: 0.59, width: 0.21 };

/** The steering wheel: its middle, how far it leans back, its radius, and how far it turns for one turn of the front wheels. */
const HELM = { y: 0.5, z: -0.05, tilt: -0.82, radius: 0.15, ratio: 2.8 };
const HIPS = v3(0, 0.2, 0.25);
/** The driver leans back in the seat, rad, and holds the head up against it. */
const LEAN = 0.36;
const PEDAL = v3(0.15, 0.15, -0.63);
/** The driver's eyes, for the view from the seat. */
export const KART_EYE: Readonly<{ y: number; z: number }> = { y: 0.93, z: 0.3 };

const SUIT = { shell: 0xe9ebee, flash: 0x1f4fb8, jacket: 0x1d3468, trousers: 0x1d3468 };

/** A slick tyre: a flat tread with round shoulders; `r` its radius. */
function slick(r: number, width: number): BufferGeometry {
  const w = width / 2;
  const profile = [[RIM_R, -0.8], [RIM_R + 0.012, -0.96], [r - 0.028, -1], [r - 0.008, -0.92], [r, -0.74], [r, 0.74], [r - 0.008, 0.92], [r - 0.028, 1], [RIM_R + 0.012, 0.96], [RIM_R, 0.8]] as const;
  return new LatheGeometry(profile.map(([radius, side]) => new Vector2(radius, side * w)), 24).rotateZ(Math.PI / 2);
}

/** The bucket seat: a shell around the hips and the back, open in front. */
function bucket(): BufferGeometry {
  // height, half the width, where the back is, how far the sides reach ahead
  const rows = [[0.05, 0.13, 0.36, 0.3], [0.1, 0.19, 0.41, 0.36], [0.2, 0.215, 0.46, 0.34], [0.32, 0.215, 0.51, 0.24], [0.44, 0.205, 0.56, 0.13], [0.55, 0.175, 0.605, 0.05], [0.6, 0.12, 0.625, 0.01]] as const;
  const steps = 14;
  return skin(rows.map(([y, half, back, ahead]) => {
    const side = (inset: number) => Array.from({ length: steps + 1 }, (_, i): Vector3 => {
      const a = (i / steps - 0.5) * Math.PI;
      return v3(Math.sign(Math.sin(a)) * Math.abs(Math.sin(a)) ** 0.7 * (half - inset), y, back - inset - (1 - Math.cos(a) ** 0.6) * ahead);
    });
    return [...side(0), ...side(0.014).reverse()];
  }));
}

export class KartModel {
  readonly root = new Group();
  /** The rear light: on only at night. */
  readonly tail = new TailLight(0x5a0f0f, 0xff2a2a);
  /** The steering wheel, turning about its column. */
  private readonly helm = new Group();
  private readonly fronts: { pivot: Group; spin: Group }[] = [];
  /** The rear axle turns with both wheels. */
  private readonly rear = new Group();
  private readonly driver = new Rider();
  private readonly hat: Group | undefined;
  private readonly wind: ((speed: number, time: number) => void) | undefined;
  private windTime = 0;
  private readonly owned: (BufferGeometry | Material)[] = [];

  constructor() {
    this.root.name = 'kart';
    this.root.rotation.order = 'YXZ';
    const parts = new Parts(this.owned);
    this.build(parts);
    const { limbs, hat, wind } = buildRider(
      { parts, phong: (...p) => this.phong(...p), lambert: (c) => this.lambert(c), geo: (g) => this.geo(g), torso: this.driver.torso },
      SUIT,
      true,
      -LEAN + 0.06,
    );
    this.hat = hat;
    this.wind = wind;
    this.xmas = false;
    parts.build();
    this.driver.addLimbs(limbs, this.geo(new SphereGeometry(1, 10, 8)), -0.75);
    this.driver.pelvis.position.copy(HIPS);
    this.driver.torso.rotation.x = LEAN;
    this.root.add(this.driver.root);
    this.addShadow();
    this.pose();
  }

  /** The Xmas Edition: the driver wears the Santa hat. */
  set xmas(on: boolean) {
    if (this.hat) this.hat.visible = on;
  }

  /** The view from the driver's eyes: the head and the torso are hidden, the hands on the wheel stay. */
  get firstPerson(): boolean {
    return this.driver.firstPerson;
  }
  set firstPerson(on: boolean) {
    this.driver.firstPerson = on;
  }

  private geo<T extends BufferGeometry>(g: T): T {
    this.owned.push(g);
    return g;
  }

  private mat<T extends Material>(m: T): T {
    this.owned.push(m);
    return m;
  }

  private phong(color: number, shininess = 60, specular = 0x777777): MeshPhongMaterial {
    return this.mat(new MeshPhongMaterial({ color, shininess, specular }));
  }

  private lambert(color: number): MeshLambertMaterial {
    return this.mat(new MeshLambertMaterial({ color }));
  }

  private build(p: Parts): void {
    const K = this.root;
    const paint = this.phong(MODEL_PAINT.kart, 70, 0x8a8a8a);
    paint.name = PAINT;
    mirrorSky(paint, 0.05, 0.75);
    const steel = this.phong(0xb9bdc3, 90, 0xffffff);
    const frame = this.phong(0x2b2e33, 60, 0x777777);
    const plastic = this.phong(0x17181b, 25, 0x3a3a3a);
    const engine = this.phong(0x7d828a, 50, 0x999999);
    const rim = this.phong(0xc9ccd1, 90, 0xffffff);
    const tyre = this.lambert(0x141414);
    const white = this.phong(0xeceef0, 60, 0x8a8a8a);
    const lamp = this.mat(new MeshBasicMaterial({ color: 0xfff6d8 }));

    // ---------------------------------------------------------------- frame, floor and pedals
    for (const s of [-1, 1]) {
      p.hose(K, [v3(s * 0.2, 0.065, -0.78), v3(s * 0.23, 0.065, -0.55), v3(s * 0.32, 0.065, -0.1), v3(s * 0.33, 0.065, 0.35), v3(s * 0.33, 0.1, 0.6)], 0.015, frame, 12, 6);
      // the stub axle's arm, the side bar that holds the pod
      p.tube(K, v3(s * 0.23, 0.07, -AXLE), v3(s * (FRONT.x - 0.05), FRONT_R, -AXLE), 0.016, frame, 8);
      p.hose(K, [v3(s * 0.3, 0.065, -0.26), v3(s * 0.52, 0.08, -0.24), v3(s * 0.55, 0.08, 0), v3(s * 0.52, 0.08, 0.26), v3(s * 0.32, 0.065, 0.28)], 0.011, steel, 14, 6);
      // the pedal: a hoop, and the track rod behind it
      p.pipe(K, [v3(s * 0.1, 0.07, -0.66), v3(s * 0.11, 0.2, -0.69), v3(s * 0.19, 0.2, -0.69), v3(s * 0.2, 0.07, -0.66)], 0.006, steel);
      p.tube(K, v3(s * 0.04, 0.09, -0.42), v3(s * (FRONT.x - 0.08), 0.12, -AXLE + 0.07), 0.007, steel, 6);
      // the bearings of the rear axle
      p.box(K, 0.03, 0.09, 0.09, frame, at(s * 0.33, REAR_R, AXLE));
      // the rear bumper's arms
      p.tube(K, v3(s * 0.33, 0.1, 0.58), v3(s * 0.33, 0.16, 0.78), 0.012, frame, 6);
    }
    for (const [z, half] of [[-0.78, 0.2], [-0.3, 0.27], [0.32, 0.33]] as const) p.tube(K, v3(-half, 0.065, z), v3(half, 0.065, z), 0.014, frame, 8);
    p.add(K, skin([-0.76, -0.08].map((z) => {
      const half = z < -0.5 ? 0.2 : 0.3;
      return [v3(-half, 0.045, z), v3(half, 0.045, z), v3(half, 0.052, z), v3(-half, 0.052, z)];
    }), true), plastic);

    // ---------------------------------------------------------------- bodywork
    // the nose: a wide low wing in front of the wheels
    p.add(K, loft({
      from: -1.05,
      to: -0.7,
      half: curve([[-1.05, 0.3], [-1.0, 0.44], [-0.9, 0.52], [-0.78, 0.535], [-0.7, 0.5]]),
      bottom: curve([[-1.05, 0.075], [-0.95, 0.05], [-0.7, 0.05]]),
      top: curve([[-1.05, 0.12], [-0.98, 0.17], [-0.85, 0.215], [-0.7, 0.225]]),
      round: 0.6,
    }, 14, 24), paint);
    p.box(K, 0.62, 0.05, 0.02, plastic, at(0, 0.115, -1.04, 0.1));
    // the front panel: from the nose up to the steering wheel
    const across = (y: number, z: number, half: number, bow: number) => {
      const row = (back: number) => Array.from({ length: 9 }, (_, i) => {
        const x = i / 4 - 1;
        return v3(x * half, y - 0.012 * x * x, z + bow * x * x + back);
      });
      return [...row(0), ...row(0.012).reverse()];
    };
    p.add(K, skin([across(0.17, -0.82, 0.12, 0.02), across(0.3, -0.71, 0.155, 0.04), across(0.42, -0.6, 0.165, 0.05), across(0.52, -0.5, 0.15, 0.05), across(0.56, -0.455, 0.11, 0.035)]), paint);
    // a plain white field on it, where racers have their number
    p.add(K, new CylinderGeometry(0.095, 0.095, 0.008, 24), white, at(0, 0.366, -0.654, -0.83));
    // the side pods
    const pod = {
      from: -0.36,
      to: 0.37,
      half: curve([[-0.36, 0.06], [-0.3, 0.095], [0, 0.11], [0.3, 0.11], [0.37, 0.085]]),
      bottom: curve([[-0.36, 0.07], [-0.2, 0.05], [0.37, 0.05]]),
      top: curve([[-0.36, 0.14], [-0.28, 0.2], [-0.1, 0.225], [0.2, 0.23], [0.37, 0.2]]),
      round: 0.5,
    };
    for (const s of [-1, 1]) {
      p.add(K, loft(pod, 14, 18), paint, at(s * 0.555, 0, 0));
      p.box(K, 0.008, 0.05, 0.42, white, at(s * 0.6655, 0.135, 0.03));
    }
    // the rear bumper: one wide plastic bar behind the wheels, a small red lamp in its middle
    p.add(K, skin([-0.66, -0.6, -0.2, 0.2, 0.6, 0.66].map((x) => {
      const k = Math.abs(x) > 0.62 ? 0.6 : 1;
      const back = Math.abs(x) < 0.3 ? 0 : -0.015;
      return Array.from({ length: 12 }, (_, i) => {
        const a = (i / 12) * Math.PI * 2;
        return v3(x, 0.165 + Math.sin(a) * 0.075 * k, 0.8 + back + Math.cos(a) * 0.05 * k);
      });
    })), plastic);
    p.box(K, 0.14, 0.03, 0.012, this.mat(this.tail.material), at(0, 0.18, 0.852));

    // ---------------------------------------------------------------- seat, tank, column
    p.add(K, bucket(), plastic);
    p.box(K, 0.3, 0.02, 0.34, plastic, at(0, 0.07, 0.24, 0.05));
    p.add(K, loft({ from: -0.4, to: -0.12, half: curve([[-0.4, 0.07], [-0.33, 0.1], [-0.12, 0.09]]), bottom: () => 0.06, top: curve([[-0.4, 0.2], [-0.3, 0.24], [-0.12, 0.23]]), round: 0.5 }, 8, 16), white);
    p.add(K, new CylinderGeometry(0.03, 0.03, 0.025, 12), plastic, at(0, 0.245, -0.24));
    p.tube(K, v3(0, 0.09, -0.52), v3(0, HELM.y - 0.03, HELM.z - 0.03), 0.01, steel, 8);

    // ---------------------------------------------------------------- the engine on the right, the radiator on the left
    p.box(K, 0.15, 0.13, 0.2, engine, at(0.37, 0.16, 0.26));
    p.add(K, new CylinderGeometry(0.055, 0.055, 0.05, 16).rotateZ(Math.PI / 2), frame, at(0.46, 0.16, 0.3));
    // the cylinder with its fins, leaning ahead, and the plug
    p.inside(at(0.37, 0.22, 0.22, -0.3), () => {
      p.add(K, new CylinderGeometry(0.045, 0.045, 0.17, 14), engine, at(0, 0.085, 0));
      for (let i = 0; i < 6; i++) p.box(K, 0.14, 0.008, 0.14, engine, at(0, 0.05 + i * 0.022, 0));
      p.add(K, new CylinderGeometry(0.012, 0.012, 0.05, 8), white, at(0, 0.2, 0));
    });
    // the intake silencer behind the seat's shoulder, the exhaust with its fat belly
    p.box(K, 0.12, 0.13, 0.24, plastic, at(0.32, 0.32, 0.42, 0.1));
    const pipe = [[0.29, 0.2, 0.02], [0.33, 0.21, 0.024], [0.4, 0.21, 0.035], [0.5, 0.2, 0.052], [0.6, 0.2, 0.055], [0.68, 0.21, 0.035], [0.73, 0.22, 0.022], [0.84, 0.23, 0.022]] as const;
    p.add(K, skin(pipe.map(([z, y, r]) => Array.from({ length: 12 }, (_, i) => {
      const a = (i / 12) * Math.PI * 2;
      return v3(0.46 - (z - 0.29) * 0.35 + Math.cos(a) * r, y + 0.09 + Math.sin(a) * r, z);
    }))), engine);
    // the chain to the axle under its guard
    p.box(K, 0.022, 0.1, 0.3, plastic, at(0.29, 0.17, 0.42));
    p.box(K, 0.045, 0.27, 0.18, frame, at(-0.34, 0.25, 0.12, 0, 0, 0.2));
    p.box(K, 0.05, 0.02, 0.2, steel, at(-0.367, 0.39, 0.12, 0, 0, 0.2));
    p.hose(K, [v3(-0.33, 0.36, 0.2), v3(-0.33, 0.3, 0.5), v3(0, 0.3, 0.66), v3(0.28, 0.3, 0.5), v3(0.36, 0.36, 0.27)], 0.011, plastic, 18, 6);

    // the lamp for the night, on the nose
    p.add(K, new CylinderGeometry(0.034, 0.028, 0.04, 14).rotateX(Math.PI / 2), plastic, at(0, 0.255, -0.83));
    p.add(K, new CylinderGeometry(0.028, 0.028, 0.006, 14).rotateX(Math.PI / 2), lamp, at(0, 0.255, -0.852));

    // ---------------------------------------------------------------- wheels
    const wheel = (g: Group, x: number, r: number, width: number) => {
      p.add(g, slick(r, width), tyre, at(x, 0, 0));
      for (const s of [-1, 1]) {
        p.add(g, new TorusGeometry(RIM_R, 0.006, 5, 20).rotateY(Math.PI / 2), rim, at(x + s * width * 0.42, 0, 0));
        p.add(g, new CylinderGeometry(RIM_R, RIM_R, 0.006, 20).rotateZ(Math.PI / 2), frame, at(x + s * width * 0.24, 0, 0));
        // three spokes, so one sees the wheel turn
        for (let i = 0; i < 3; i++) p.add(g, new BoxGeometry(0.01, RIM_R * 0.95, 0.026).translate(s * width * 0.27, RIM_R / 2, 0).rotateX((i / 3) * Math.PI * 2), rim, at(x, 0, 0));
        p.add(g, new CylinderGeometry(0.02, 0.02, 0.02, 10).rotateZ(Math.PI / 2), rim, at(x + s * width * 0.3, 0, 0));
      }
    };
    for (const s of [-1, 1]) {
      const pivot = new Group();
      pivot.position.set(s * FRONT.x, FRONT_R, -AXLE);
      const spin = new Group();
      pivot.add(spin);
      this.root.add(pivot);
      wheel(spin, 0, FRONT_R, FRONT.width);
      this.fronts.push({ pivot, spin });
      wheel(this.rear, s * REAR.x, REAR_R, REAR.width);
    }
    this.rear.position.set(0, REAR_R, AXLE);
    this.root.add(this.rear);
    p.tube(this.rear, v3(-REAR.x, 0, 0), v3(REAR.x, 0, 0), 0.02, steel, 10);
    p.add(this.rear, new CylinderGeometry(0.085, 0.085, 0.008, 24).rotateZ(Math.PI / 2), steel, at(-0.24, 0, 0));
    p.add(this.rear, new CylinderGeometry(0.09, 0.09, 0.006, 24).rotateZ(Math.PI / 2), frame, at(0.29, 0, 0));

    // ---------------------------------------------------------------- the steering wheel: flat at its lower side
    const column = new Group();
    column.position.set(0, HELM.y, HELM.z);
    column.rotation.x = HELM.tilt;
    column.add(this.helm);
    this.root.add(column);
    const r = HELM.radius;
    const from = -Math.PI / 2 + 0.62;
    p.add(this.helm, new TorusGeometry(r, 0.014, 8, 30, Math.PI * 2 - 1.24).rotateZ(from), plastic);
    const [cx, cy] = [Math.cos(from) * r, Math.sin(from) * r];
    p.tube(this.helm, v3(-cx, cy, 0), v3(cx, cy, 0), 0.014, plastic, 8);
    for (const a of [0.12, Math.PI - 0.12, -Math.PI / 2]) p.tube(this.helm, v3(0, 0, -0.015), v3(Math.cos(a) * r, Math.sin(a) * (a < 0 ? -cy : r), 0), 0.01, steel, 6);
    p.box(this.helm, 0.1, 0.065, 0.02, plastic, at(0, 0.005, 0.004));
    // a mark at the top: one sees how far the wheel is turned
    p.add(this.helm, new TorusGeometry(r, 0.0155, 8, 4, 0.2).rotateZ(Math.PI / 2 - 0.1), paint);
  }

  /** The contact shadow. */
  private addShadow(): void {
    const blob = new Mesh(
      this.geo(new CircleGeometry(1, 24).rotateX(-Math.PI / 2).scale(KART.width * 0.56, 1, KART.length * 0.53)),
      this.mat(new MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 })),
    );
    blob.position.set(0, 0.035, -0.1);
    blob.renderOrder = 1;
    this.root.add(blob);
  }

  /** The hands on the wheel, the feet on the pedals. */
  private pose(): void {
    this.driver.torso.visible = !this.firstPerson;
    this.root.updateMatrixWorld(true);
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1;
      const hand = this.driver.root.worldToLocal(this.helm.localToWorld(v3(s * HELM.radius, 0.02, 0.012)));
      this.driver.reach(i, hand, v3(s * PEDAL.x, PEDAL.y, PEDAL.z), v3(s, -0.7, 0.3), v3(s * 0.55, 1, 0));
    }
  }

  /** Moves the model to the vehicle's pose, `dt` s after the last time. */
  sync(v: DrawnVehicle & Pick<Vehicle, 'speed'>, dt = 0): void {
    this.root.position.copy(v.position);
    this.root.rotation.set(v.pitch, v.yaw, -v.roll);
    for (const { pivot, spin } of this.fronts) {
      pivot.rotation.y = -v.steer;
      spin.rotation.x = (-v.wheelSpin * REAR_R) / FRONT_R;
    }
    this.rear.rotation.x = -v.wheelSpin;
    this.helm.rotation.z = -v.steer * HELM.ratio;
    this.tail.set({ braking: v.braking });
    this.windTime += dt;
    this.wind?.(v.speed, this.windTime);
    this.pose();
  }

  /** A ghost's pose: the wheels and the steering wheel straight. */
  showPose(p: VehiclePose): void {
    this.root.position.set(p.x, p.y, p.z);
    this.root.rotation.set(p.pitch, p.yaw, -p.roll);
  }

  dispose(): void {
    for (const o of this.owned) o.dispose();
  }
}
