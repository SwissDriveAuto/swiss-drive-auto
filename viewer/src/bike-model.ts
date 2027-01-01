/**
 * The motorbike of the driving mode with its rider, as any of its looks
 * (`BIKE_DESIGNS`): what every look shares. A look only builds the meshes and
 * says where the seat, pegs and grips are (`BikeDesign`); the physics
 * (bike.ts) know nothing of it, so all looks drive the same.
 *
 * The rider is posed every frame: hands on the grips (they follow the
 * steering), feet on the pegs, sitting on the seat, shifting back in a
 * wheelie and standing on the pegs in the air; arms and legs are two-bone
 * limbs solved to reach. In a crash the rider is thrown clear and lies on
 * the ground until the bike is put back.
 *
 * Static parts are merged per material, so the bike and rider draw in a few
 * dozen calls. The model's frame: origin on the ground under the middle of
 * the wheelbase, forward −z (see bike.ts `pose`).
 */
import {
  BufferGeometry,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshPhongMaterial,
  SphereGeometry,
  Vector3,
  type Material,
} from 'three';
import { MOTOCROSS } from './bike-motocross.ts';
import { NAKED } from './bike-naked.ts';
import { Parts, steeringHead, v3 } from './bike-parts.ts';
import { BIKE, bikePose, type DrawnBike } from './bike.ts';
import { takePlace } from './car.ts';
import { TailLight } from './headlights.ts';
import { Rider, type RiderLimbs } from './rider.ts';
import type { BikeLook } from './settings.ts';
import { restsHidden } from './still.ts';
import { groundShade, metalMaterial, paintMaterial, STAND } from './vehicle-look.ts';
import type { VehiclePose } from './vehicle.ts';

/** How much wider the dark spot on the ground is than under an upright bike: more as it leans. */
const shadeWidth = (roll: number): number => 1 + 1.1 * Math.abs(Math.sin(roll));

/** What a design builds into: the moving groups and the makers of materials and geometry (disposed with the model). */
export interface BikeBuild {
  parts: Parts;
  /** The paint, which the player can change (vehicle-paint.ts), and bare metal, dull at `roughness` 0.6. */
  paint(color: number): Material;
  metal(color: number, roughness?: number): Material;
  phong(color: number, shininess?: number, specular?: number): MeshPhongMaterial;
  lambert(color: number): MeshLambertMaterial;
  /** A material that ignores the light (lamps). */
  glow(color: number): MeshBasicMaterial;
  /** The rear light, of this colour by day (none: it shows at night only), and of that one while it brakes. */
  tail(color?: number, braking?: number): MeshBasicMaterial;
  /** Adds a finished shape to a group. */
  mesh(group: Group, geometry: BufferGeometry, material: Material): void;
  geo<T extends BufferGeometry>(g: T): T;
  /** The body: sinks on the suspension. */
  sprung: Group;
  /** Turns with the bars: origin at the head tube's centre, y up along the steering axis. */
  steer: Group;
  /** Slides up the fork (inside `steer`, same origin; the front axle is at y = −fork). */
  slide: Group;
  /** Origin at the pivot. */
  swingarm: Group;
  /** The wheels: origin at the axle, turning about x. */
  front: Group;
  rear: Group;
  /** The rider's upper body: origin at the hips, y up along the spine. */
  torso: Group;
}

/** One look of the motorbike: its measures (m, rad; right side) and its meshes. */
export interface BikeDesign {
  /** The colour of its paint. */
  paint: number;
  /** Its axles in the bike's frame and the radius of its wheels, when they are not those of `BIKE`. */
  axles?: { front: Vector3; rear: Vector3; radius: { front: number; rear: number } };
  /** Fork rake from the vertical and the length from the front axle to the head tube's centre. */
  rake: number;
  fork: number;
  /** Swingarm pivot. */
  pivot: Vector3;
  /** Where the right hand holds, in the `steer` group. */
  grip: Vector3;
  peg: Vector3;
  /** Where the hips sit: on the seat, standing on the pegs, and how far they shift in a wheelie. */
  seated: Vector3;
  standing: Vector3;
  back: Vector3;
  /** The torso's lean forward on the seat, and what standing and a wheelie add. */
  lean: { seated: number; standing: number; back: number };
  /** How far the knees point outwards (per 1 forward). */
  kneeOut: number;
  /** The boots' tilt, toes down. */
  toeDown: number;
  /** Builds the bike and the rider. `wind` moves what flutters: the riding speed (m/s) and a running time (s). */
  build(b: BikeBuild): { limbs: RiderLimbs; wind?: (speed: number, time: number) => void; /** What the rider wears in the Xmas Edition only. */ hat?: Group };
}

export const BIKE_DESIGNS: Readonly<Record<BikeLook, BikeDesign>> = { motocross: MOTOCROSS, naked: NAKED };

const R = BIKE.wheelbase / 2;
/** The axles of `BIKE`. */
const AXLES = { front: v3(0, BIKE.wheelRadius, -R), rear: v3(0, BIKE.wheelRadius, R), radius: { front: BIKE.wheelRadius, rear: BIKE.wheelRadius } };
/** Most the suspension sinks, m. */
const TRAVEL = 0.12;
/** The hips of a rider lying on the ground, in the rider's own frame. */
const LYING = v3(0, 1.0, 0.14);

export class BikeModel {
  /** One of the built-in looks, or that of a model file. */
  readonly look: BikeLook | BikeDesign;
  /** The container (stays at the origin): the posed bike, the shadow, and the rider when thrown. */
  readonly root = restsHidden(new Group());
  private readonly design: BikeDesign;
  private readonly axles: NonNullable<BikeDesign['axles']>;
  readonly frame = new Group();
  /** The sprung part (sinks on the suspension). */
  private readonly sprung = new Group();
  private readonly steer = new Group();
  private readonly slide = new Group();
  private readonly swingarm = new Group();
  private readonly front = new Group();
  private readonly rear = new Group();
  private readonly shadow: Mesh;
  private readonly owned: { dispose(): void }[] = [];
  // the rider
  private readonly person = new Rider();
  private readonly rider = this.person.root;
  private readonly pelvis = this.person.pelvis;
  private readonly torso = this.person.torso;
  /** The rear light (every design makes one). */
  tail = new TailLight();
  private readonly wind: ((speed: number, time: number) => void) | undefined;
  private readonly hat: Group | undefined;
  private isXmas = false;
  private windTime = 0;
  private stand = 0;
  private back = 0;
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();
  private readonly inv = new Matrix4();

  constructor(look: BikeLook | BikeDesign = 'motocross') {
    this.look = look;
    const d = (this.design = typeof look === 'string' ? BIKE_DESIGNS[look] : look);
    const { front, rear } = (this.axles = d.axles ?? AXLES);
    this.root.name = 'bike';
    this.frame.rotation.order = 'YXZ';
    this.root.add(this.frame);
    this.frame.add(this.sprung);
    // the moving parts: fork and front wheel on the raked steering axis, the rear wheel on the swingarm
    const axis = new Group();
    axis.position.copy(steeringHead(d.rake, d.fork, front).head);
    axis.rotation.x = d.rake;
    this.sprung.add(axis);
    axis.add(this.steer);
    this.steer.add(this.slide);
    this.front.position.set(0, -d.fork, 0);
    this.slide.add(this.front);
    this.swingarm.position.copy(d.pivot);
    this.sprung.add(this.swingarm);
    this.rear.position.set(0, rear.y - d.pivot.y, rear.z - d.pivot.z);
    this.swingarm.add(this.rear);
    this.sprung.add(this.rider);

    const mat = <T extends Material>(m: T): T => (this.owned.push(m), m);
    const parts = new Parts(this.owned);
    const { limbs, wind, hat } = d.build({
      parts,
      paint: (color) => mat(paintMaterial({ color }, undefined, 0)),
      metal: (color, roughness) => mat(metalMaterial({ color }, roughness)),
      phong: (color, shininess = 60, specular = 0x777777) => mat(new MeshPhongMaterial({ color, shininess, specular })),
      lambert: (color) => mat(new MeshLambertMaterial({ color })),
      glow: (color) => mat(new MeshBasicMaterial({ color })),
      tail: (color, braking) => mat((this.tail = new TailLight(color, braking)).material),
      mesh: (group, geometry, material) => void group.add(new Mesh(this.geo(geometry), mat(material))),
      geo: (g) => this.geo(g),
      sprung: this.sprung,
      steer: this.steer,
      slide: this.slide,
      swingarm: this.swingarm,
      front: this.front,
      rear: this.rear,
      torso: this.torso,
    });
    parts.build();
    this.wind = wind;
    wind?.(0, 0);
    this.hat = hat;
    this.xmas = false;
    this.person.addLimbs(limbs, this.geo(new SphereGeometry(1, 10, 8)), d.toeDown);

    // the contact shadow, on the ground under the wheels
    this.shadow = groundShade(0.5, BIKE.length, (part) => this.owned.push(part), 0.6);
    this.shadow.rotation.order = 'YXZ';
    this.root.add(this.shadow);
  }

  /** The Xmas Edition: the rider wears the Santa hat, where the look has one. */
  get xmas(): boolean {
    return this.isXmas;
  }
  set xmas(on: boolean) {
    this.isXmas = on;
    if (this.hat) this.hat.visible = on;
  }

  private geo<T extends BufferGeometry>(g: T): T {
    this.owned.push(g);
    return g;
  }

  /** The view over the bars: the rider's torso and head are hidden (the camera is there). */
  get firstPerson(): boolean {
    return this.person.firstPerson;
  }
  set firstPerson(on: boolean) {
    this.person.firstPerson = on;
  }

  /** Moves the bike to the motorbike's state: pose, steering, wheels, suspension and the rider. `dt` smooths the rider's moves (0: at once). */
  sync(b: DrawnBike, dt: number): void {
    const pose = bikePose(b);
    this.setPose(pose);
    this.tail.set({ braking: b.braking });
    this.steer.rotation.y = -b.steer;
    this.front.rotation.x = (-b.wheelSpin * BIKE.wheelRadius) / this.axles.radius.front;
    this.rear.rotation.x = (-b.wheelSpin * BIKE.wheelRadius) / this.axles.radius.rear;
    // the suspension: the body sinks, the fork slides up, the swingarm swings up
    const sink = b.compress * TRAVEL;
    this.sprung.position.y = -sink;
    this.slide.position.y = sink / Math.cos(this.design.rake);
    this.swingarm.rotation.x = -Math.asin(Math.min(0.9, sink / (this.axles.rear.z - this.design.pivot.z)));
    // the shadow under the wheels, wider as the bike leans
    const p = b.position;
    this.shadow.position.set(p.x, p.y + 0.04, p.z);
    this.shadow.rotation.set(b.groundPitch, b.yaw, 0);
    this.shadow.scale.x = shadeWidth(b.roll);
    // the rider
    const k = dt > 0 ? Math.min(1, dt * 6) : 1;
    this.stand += ((b.grounded || b.crash ? 0 : 1) - this.stand) * k;
    this.back += ((b.wheelie > 0.1 ? Math.min(1, b.wheelie / 0.6) : 0) - this.back) * k;
    this.windTime += dt;
    this.wind?.(b.crash ? 0 : b.speed, this.windTime);
    if (b.crash) this.thrown(b);
    else this.ride();
  }

  /** The pose alone (a race's ghost): the rider seated, the wheels straight, no wind. */
  showPose(pose: VehiclePose): void {
    this.setPose(pose);
    this.steer.rotation.y = 0;
    this.sprung.position.y = 0;
    this.slide.position.y = 0;
    this.swingarm.rotation.x = 0;
    this.shadow.position.set(pose.x, pose.y + 0.04, pose.z);
    this.shadow.rotation.set(0, pose.yaw, 0);
    this.shadow.scale.x = shadeWidth(pose.roll);
    this.stand = 0;
    this.back = pose.pitch > 0.25 ? Math.min(1, (pose.pitch - 0.1) / 0.6) : 0;
    this.ride();
  }

  private setPose(pose: VehiclePose): void {
    this.frame.position.set(pose.x, pose.y + STAND, pose.z);
    this.frame.rotation.set(pose.pitch, pose.yaw, -pose.roll);
  }

  /** The rider on the bike: hips from the seat (or standing), torso leaning forward, hands on the grips, feet on the pegs. */
  private ride(): void {
    if (this.rider.parent !== this.sprung) {
      this.sprung.add(this.rider);
      this.rider.position.set(0, 0, 0);
      this.rider.rotation.set(0, 0, 0);
    }
    const d = this.design;
    const hip = this.tmp.copy(d.seated).lerp(d.standing, this.stand).addScaledVector(d.back, this.back);
    this.pelvis.position.copy(hip);
    this.torso.visible = !this.firstPerson;
    this.torso.rotation.x = -(d.lean.seated + d.lean.standing * this.stand + d.lean.back * this.back);
    this.root.updateMatrixWorld(true);
    this.inv.copy(this.rider.matrixWorld).invert();
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1;
      const grip = this.steer.localToWorld(this.tmp2.set(s * d.grip.x, d.grip.y, d.grip.z)).applyMatrix4(this.inv);
      const peg = v3(s * d.peg.x, d.peg.y + 0.06, d.peg.z);
      this.person.reach(i, grip, peg, v3(s, -0.6, 0.4), v3(s * d.kneeOut, 0.2, -1));
    }
  }

  /** Thrown off: the rider lies (tumbling while in the air) where bike.ts throws them. */
  private thrown(b: DrawnBike): void {
    const c = b.crash!;
    if (this.rider.parent !== this.root) this.root.add(this.rider);
    this.rider.rotation.order = 'YXZ';
    this.rider.position.set(c.rider.x, c.rider.y + 0.16, c.rider.z);
    this.rider.rotation.set(1.45 + c.rider.spin, b.yaw + c.side * 0.5, c.side * 0.2);
    this.pelvis.position.copy(LYING);
    this.torso.visible = true;
    this.torso.rotation.x = 0;
    this.root.updateMatrixWorld(true);
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1;
      this.person.reach(i, v3(s * 0.55, 1.3, 0.05), v3(s * 0.3, 0.05, 0.15), v3(s, 0, 1), v3(0, 0, -1));
    }
  }

  /** A model with another look in this one's place (parent, name, visibility, Santa hat); this one is disposed. */
  replaceBy(look: BikeLook | BikeDesign): BikeModel {
    const next = new BikeModel(look);
    next.firstPerson = this.firstPerson;
    next.xmas = this.xmas;
    return takePlace(this, next);
  }

  dispose(): void {
    for (const o of this.owned) o.dispose();
  }
}
