/**
 * Driving mode: gets in and out of the car, steps it, runs the checkpoint
 * run and places the camera. Rendering-free apart from the scene objects it
 * owns (the car and the checkpoint beacons, see beacon.ts), so it runs under `node:test`.
 *
 * Getting in puts the car on the drivable road nearest the walker, facing
 * along it (the way closest to the view). Getting out puts the walker on
 * foot on the ground beside the car, in walking mode; the car stays parked
 * there until the next drive.
 */
import { Vector3 } from 'three';
import { Beacons } from './beacon.ts';
import { barView, Bike, BIKE_CHASE } from './bike.ts';
import { BikeModel } from './bike-model.ts';
import { CarModel } from './car.ts';
import type { CollisionWorld } from './collider.ts';
import { CheckpointRun, planRun, runId, type RunEvent } from './race.ts';
import type { Bounds, RoadNetwork } from './roadnet.ts';
import { CAR, Vehicle, type DriveVehicle, type VehicleInput, type VehicleKind } from './vehicle.ts';
import type { Walker } from './walker.ts';
import { BEST_TIME_PREFIX, LEGACY_BEST_TIME_PREFIX, readMigrated, type KeyStorage } from './storage-keys.ts';

export interface DriveWorld {
  roads: RoadNetwork;
  /** Terrain height at (x, z), undefined outside the map. */
  terrainHeightAt(x: number, z: number): number | undefined;
  /** Buildings and the house (and tree trunks). */
  obstacles: Pick<CollisionWorld, 'pushOut'>;
  /** What the chase camera stops short of (default `obstacles`): thin trunks are left out, so the camera does not jump behind every tree. */
  cameraObstacles?: Pick<CollisionWorld, 'pushOut'>;
  /** The map's extent in x and z. */
  bounds: Bounds;
  /** Where the checkpoint runs start (the road nearest this point). */
  runStart: { x: number; z: number };
}

/** Where best times are kept (localStorage in the browser). */
export type BestTimes = KeyStorage;

export type CameraView = 'chase' | 'hood';

export interface CameraPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  /** Tilt of the view, rad (the bike's views follow its lean a little). */
  roll?: number;
}

/** How far from the walker a road is looked for, m. */
export const ROAD_REACH = 500;
const CAR_CHASE = { distance: 7.5, height: 2.4, lookHeight: 1.1, follow: 5 };
/** Points tested for buildings between the car and the chase camera. */
const CAMERA_PROBES = 6;

export class Driving {
  readonly world: DriveWorld;
  readonly car: Vehicle;
  readonly bike: Bike;
  readonly model = new CarModel();
  readonly bikeModel = new BikeModel();
  /** The vehicle in use (`switchTo` changes it). */
  kind: VehicleKind = 'car';
  /** Called after every physics step of either vehicle (a race's gates and ramps). */
  onStep: ((dt: number) => void) | undefined;
  /** A vehicle has been got into (it stays parked where it was left). */
  private placed = false;
  private readonly beacons = new Beacons();
  /** Checkpoint beacons: visible only while driving. */
  readonly markers = this.beacons.group;
  active = false;
  view: CameraView = 'chase';
  seed = 1;
  run: CheckpointRun | undefined;
  best: number | undefined;
  private readonly storage: BestTimes | undefined;
  /** More ground for the car (a race's ramps): a height at (x, z) for wheels near `nearY`, or undefined. */
  extraGround: ((x: number, z: number, nearY: number) => number | undefined) | undefined;
  /** A user race is on: the random checkpoint run neither shows nor counts. */
  private quietRun = false;
  private readonly cam = new Vector3();
  private readonly probeLow = new Vector3();
  private readonly probeHigh = new Vector3();
  private camReady = false;

  constructor(world: DriveWorld, storage?: BestTimes) {
    this.world = world;
    this.storage = storage;
    const env = {
      groundAt: (x: number, z: number, nearY: number) => this.groundAt(x, z, nearY),
      surfaceAt: (x: number, z: number) => world.roads.surfaceAt(x, z),
      obstacles: world.obstacles,
      railPush: world.roads.railPush.bind(world.roads),
    };
    this.car = new Vehicle(env);
    this.bike = new Bike(env);
    for (const v of [this.car, this.bike]) v.onStep = (dt) => this.onStep?.(dt);
    // after a crash the bike stands up where it fell (back on a road if that is inside a building)
    this.bike.onRecover = () => this.placeClear(this.bike.position.x, this.bike.position.z, this.bike.yaw);
    this.model.root.visible = false;
    this.bikeModel.root.visible = false;
    this.markers.visible = false;
  }

  /** The vehicle in use. */
  get vehicle(): DriveVehicle {
    return this.kind === 'bike' ? this.bike : this.car;
  }

  /**
   * Changes the vehicle: the other one takes its place (position, heading and,
   * driving, the speed along the heading). Returns false when it is the one in use.
   */
  switchTo(kind: VehicleKind): boolean {
    if (kind === this.kind) return false;
    const from = this.vehicle;
    const p = from.position;
    const speed = from.grounded ? from.speed : 0;
    this.kind = kind;
    const to = this.vehicle;
    if (this.placed) {
      to.place(p.x, p.z, from.yaw, p.y + 0.3);
      if (this.active && speed) {
        to.vx = -Math.sin(to.yaw) * speed;
        to.vz = -Math.cos(to.yaw) * speed;
      }
    }
    this.showModels();
    if (this.run) this.loadBest();
    return true;
  }

  private showModels(): void {
    this.model.root.visible = this.placed && this.kind === 'car';
    this.bikeModel.root.visible = this.placed && this.kind === 'bike';
    if (this.kind === 'car') this.model.sync(this.car);
    else this.bikeModel.sync(this.bike, 0);
  }

  /** The road's driving surface (blended into the terrain beside it), the terrain, or a bridge deck within reach above the wheels. */
  groundAt(x: number, z: number, nearY: number): number | undefined {
    const g = this.world.roads.groundAt(x, z, nearY, this.world.terrainHeightAt(x, z));
    const extra = this.extraGround?.(x, z, nearY);
    return extra === undefined ? g : g === undefined ? extra : Math.max(g, extra);
  }

  /** Hides and stops the random checkpoint run while a user race is on, and shows it again after, from its start (its old clock is not resumed). */
  set quiet(on: boolean) {
    const resume = this.quietRun && !on;
    this.quietRun = on;
    if (resume && this.run) this.newRun(this.seed);
    this.markers.visible = this.active && !on;
  }

  get quiet(): boolean {
    return this.quietRun;
  }

  /** Puts the car at rest at (x, z) facing `yaw`, on the road (a bridge deck if one is there) or the ground. */
  placeAt(x: number, z: number, yaw: number): void {
    const t = this.world.terrainHeightAt(x, z);
    // on a bridge or in a tunnel the deck (as when getting in), elsewhere the road on the ground
    const hit = this.world.roads.nearest(x, z, 10, yaw);
    const near = hit && (hit.segment.carried || hit.segment.tunnel) && hit.distance <= hit.segment.half ? this.world.roads.heightOn(hit.segment, hit.t) : (t ?? 0);
    const y = this.groundAt(x, z, near) ?? near;
    this.vehicle.place(x, z, yaw, y + 0.3);
    this.camReady = false;
  }

  /** As `placeAt`, but back on the nearest road (keeping the heading) if that spot is inside a building. */
  placeClear(x: number, z: number, yaw: number): void {
    this.placeAt(x, z, yaw);
    const p = this.vehicle.position;
    this.probeLow.set(p.x, p.y + 0.3, p.z);
    this.probeHigh.set(p.x, p.y + 1.4, p.z);
    if (this.world.obstacles.pushOut(this.probeLow, this.probeHigh, this.kind === 'bike' ? 0.45 : CAR.width / 2)) this.reset();
  }

  /**
   * Puts the car on the nearest drivable road to `walker`, facing along it
   * the way closest to `yaw`. Returns a message when there is no road near.
   */
  enter(walker: Walker, yaw: number): string | undefined {
    const p = walker.position;
    if (!this.placeOnRoad(p.x, p.z, yaw, p.y)) return `No road within ${ROAD_REACH} m: get closer to a road first`;
    this.active = true;
    // the walker rides along on the ground (not flying), and is out of the car walking
    walker.fly = false;
    this.camReady = false;
    this.placed = true;
    this.showModels();
    this.markers.visible = !this.quietRun;
    // the random checkpoint run waits for the new-run key (N): getting in is a free drive
    this.sync(walker);
    return undefined;
  }

  /** Back on foot beside the car (the first free side: right, left, behind, front), walking. Returns the view yaw. */
  exit(walker: Walker): number {
    const v = this.vehicle;
    const fx = -Math.sin(v.yaw);
    const fz = -Math.cos(v.yaw);
    const rx = Math.cos(v.yaw);
    const rz = -Math.sin(v.yaw);
    const side = CAR.width / 2 + 0.7;
    const end = CAR.length / 2 + 0.7;
    const spots = [
      [rx * side, rz * side],
      [-rx * side, -rz * side],
      [-fx * end, -fz * end],
      [fx * end, fz * end],
    ] as const;
    const bottom = new Vector3();
    const top = new Vector3();
    const o = walker.options;
    let spot: readonly [number, number] = spots[0];
    for (const s of spots) {
      const x = v.position.x + s[0];
      const z = v.position.z + s[1];
      const g = this.groundAt(x, z, v.position.y) ?? v.position.y;
      bottom.set(x, g + o.maxStep + o.radius, z);
      top.set(x, g + o.height - o.radius, z);
      if (!this.world.obstacles.pushOut(bottom, top, o.radius)) {
        spot = s;
        break;
      }
    }
    const x = v.position.x + spot[0];
    const z = v.position.z + spot[1];
    const g = this.groundAt(x, z, v.position.y) ?? v.position.y;
    walker.fly = false;
    walker.teleport(x, g + 0.2, z);
    this.active = false;
    // the car stays parked where it was left; the checkpoints wait for the next drive
    this.markers.visible = false;
    return v.yaw;
  }

  /** Back onto the nearest road (stuck, flipped or lost), facing along it. */
  reset(): boolean {
    const v = this.vehicle;
    return this.placeOnRoad(v.position.x, v.position.z, v.yaw, v.position.y);
  }

  private placeOnRoad(x: number, z: number, yaw: number, nearY: number): boolean {
    // a tunnel only from inside it (not from the hill above)
    const hit = this.world.roads.nearest(x, z, ROAD_REACH, yaw, nearY);
    if (!hit) return false;
    // keep right on a two-lane road
    const lane = hit.segment.half >= 2.5 ? hit.segment.half / 2 : 0;
    const px = hit.x + Math.cos(hit.yaw) * lane;
    const pz = hit.z - Math.sin(hit.yaw) * lane;
    const s = hit.segment;
    // on a bridge or in a tunnel the deck, elsewhere the road on the ground (not a bridge passing over the road)
    const near = s.carried || s.tunnel ? this.world.roads.heightOn(s, hit.t) : (this.world.terrainHeightAt(px, pz) ?? nearY);
    const y = this.groundAt(px, pz, near) ?? near;
    this.vehicle.place(px, pz, hit.yaw, y + 0.3);
    this.camReady = false;
    return true;
  }

  /** A new checkpoint run for `seed` (the same seed gives the same run). */
  newRun(seed: number): void {
    this.seed = seed;
    const points = planRun(this.world.roads, seed, this.world.runStart, { bounds: this.world.bounds });
    this.run = new CheckpointRun(points);
    this.loadBest();
    this.buildMarkers();
  }

  private loadBest(): void {
    const key = this.bestKey();
    const saved = Number((this.storage && readMigrated(this.storage, key, LEGACY_BEST_TIME_PREFIX + key.slice(BEST_TIME_PREFIX.length))) ?? NaN);
    this.best = Number.isFinite(saved) && saved > 0 ? saved : undefined;
  }

  /** Best times of a checkpoint run are kept per vehicle (the car's under the key of old). */
  private bestKey(): string {
    return `${BEST_TIME_PREFIX}${runId(this.run?.points ?? [])}${this.kind === 'car' ? '' : `.${this.kind}`}`;
  }

  private buildMarkers(): void {
    const run = this.run;
    this.beacons.setRun(run?.points ?? [], run?.radius ?? 9, (x, z) => {
      const g = this.world.terrainHeightAt(x, z) ?? 0;
      return this.groundAt(x, z, g) ?? g;
    });
    this.styleMarkers();
  }

  private styleMarkers(): void {
    this.beacons.show(this.run?.next ?? 0);
  }

  /** Pulses and fades the checkpoint beacons for this frame, seen from the camera at (x, z). */
  animateMarkers(now: number, x: number, z: number): void {
    if (this.active) this.beacons.animate(now, x, z);
  }

  /**
   * Steps the car by `dt` seconds of frame time and the run at time `now`
   * (s). Moves the walker along with the car so the overlay shows where it is.
   */
  update(dt: number, input: VehicleInput, now: number, walker?: Walker): RunEvent | undefined {
    if (!this.active) return undefined;
    this.vehicle.update(dt, input);
    if (walker) this.sync(walker);
    const event = this.quietRun ? undefined : this.run?.update(this.vehicle.position.x, this.vehicle.position.z, now);
    if (event === 'finish' && this.run?.finishedIn !== undefined && (this.best === undefined || this.run.finishedIn < this.best)) {
      this.best = this.run.finishedIn;
      this.storage?.setItem(this.bestKey(), this.best.toFixed(2));
    }
    if (event) this.styleMarkers();
    if (this.kind === 'car') this.model.sync(this.car);
    else {
      this.bikeModel.firstPerson = this.view === 'hood' && !this.bike.crash;
      this.bikeModel.sync(this.bike, dt);
    }
    return event;
  }

  private sync(walker: Walker): void {
    walker.position.copy(this.vehicle.position);
    walker.velocityY = 0;
  }

  /** The camera for this frame: a smooth chase camera above and behind, or the hood view. `orbitYaw`/`orbitPitch` turn it around the car (mouse drag). */
  camera(dt: number, orbitYaw = 0, orbitPitch = 0): CameraPose {
    const v = this.vehicle;
    const p = v.position;
    const bike = this.kind === 'bike';
    if (this.view === 'hood' && bike && !this.bike.crash) {
      this.camReady = false;
      return barView(this.bike, orbitYaw, orbitPitch);
    }
    if (this.view === 'hood' && !bike) {
      const fx = -Math.sin(v.yaw);
      const fz = -Math.cos(v.yaw);
      this.camReady = false;
      // just in front of the windscreen, over the bonnet
      const ahead = 1.0;
      return { x: p.x + fx * ahead, y: p.y + 1.45 + Math.sin(v.pitch) * ahead, z: p.z + fz * ahead, yaw: v.yaw + orbitYaw, pitch: v.pitch - 0.04 + orbitPitch };
    }
    const CHASE = bike ? BIKE_CHASE : CAR_CHASE;
    const yaw = v.yaw + orbitYaw;
    const elev = Math.max(-0.1, Math.min(1.2, Math.atan2(CHASE.height - CHASE.lookHeight, CHASE.distance) - orbitPitch));
    const tx = p.x;
    const ty = p.y + CHASE.lookHeight;
    const tz = p.z;
    const want = new Vector3(tx + Math.sin(yaw) * Math.cos(elev) * CHASE.distance, ty + Math.sin(elev) * CHASE.distance, tz + Math.cos(yaw) * Math.cos(elev) * CHASE.distance);
    if (!this.camReady) {
      this.cam.copy(want);
      this.camReady = true;
    } else {
      this.cam.lerp(want, 1 - Math.exp(-CHASE.follow * dt));
      // keep the distance to the car within bounds, so it never lags far behind at speed
      const d = this.cam.distanceTo(new Vector3(tx, ty, tz));
      if (d > CHASE.distance * 1.6) this.cam.lerp(want, 1 - (CHASE.distance * 1.6) / d);
    }
    // never below the terrain (or a bridge deck) under the camera;
    // in a tunnel: under its roof, and the walls (in the camera obstacles) stop it below
    const tube = this.world.roads.tubeAt(p.x, p.z, p.y + 0.5);
    if (tube) {
      const roof = this.world.roads.tunnelCeilingAt(this.cam.x, this.cam.z, Math.min(this.cam.y, tube.roof - 0.5));
      this.cam.y = Math.max(tube.deck + 0.8, Math.min(this.cam.y, (roof ?? tube.roof) - 0.6));
    } else {
      const g = this.groundAt(this.cam.x, this.cam.z, this.cam.y);
      if (g !== undefined && this.cam.y < g + 0.8) this.cam.y = g + 0.8;
    }
    // nor behind a wall: walk out from the car and stop short of the first building in the way
    const eye = this.cam.clone();
    const probe = new Vector3();
    const below = new Vector3();
    for (let i = 1; i <= CAMERA_PROBES; i++) {
      probe.set(tx, ty, tz).lerp(this.cam, i / CAMERA_PROBES);
      below.copy(probe).setY(probe.y - 0.01);
      if ((this.world.cameraObstacles ?? this.world.obstacles).pushOut(below, probe, 0.35)) {
        eye.set(tx, ty, tz).lerp(this.cam, Math.max(0.15, (i - 1) / CAMERA_PROBES));
        break;
      }
    }
    const dx = tx - eye.x;
    const dy = ty - eye.y;
    const dz = tz - eye.z;
    // the bike's chase camera follows a little of its lean (not while it lies on its side)
    const roll = bike && !this.bike.crash ? this.bike.roll * 0.25 : 0;
    return { x: eye.x, y: eye.y, z: eye.z, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)), roll };
  }
}
