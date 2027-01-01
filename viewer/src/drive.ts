/**
 * Driving mode: gets in and out of the car, steps it and places the camera.
 * Rendering-free apart from the scene objects it owns (the car, the
 * motorbike and the go-kart), so it runs under `node:test`.
 *
 * Getting in puts the car on the drivable road nearest the walker, facing
 * along it (the way closest to the view). Getting out puts the walker on
 * foot on the ground beside the car, in walking mode; the car stays parked
 * there until the next drive.
 */
import { Vector3 } from 'three';
import { barView, Bike, BIKE, BIKE_CHASE } from './bike.ts';
import { BikeModel, type BikeDesign } from './bike-model.ts';
import { CarModel, type CarDesign } from './car.ts';
import type { CollisionWorld } from './collider.ts';
import type { PathBody } from './path-rails.ts';
import { isDrivable, RoadNetwork, SAME_LEVEL, type Level, type RoadHit } from './roadnet.ts';
import type { BikeLook } from './settings.ts';
import type { HeadlightPose } from './headlights.ts';
import { domeSlope, HillRide, hillRise, JUMP_HILL, type JumpHill } from './jump-hill.ts';
import { KART_EYE, KartModel } from './kart-model.ts';
import { CAR, KART, Vehicle, type VehicleKind, type DriveVehicle, type VehicleInput } from './vehicle.ts';
import { UNDER_CEILING, type AtDoor, type CameraPlace, type Underground } from './garages.ts';
import { roofBelow, spotOnRoof, type RoofWorld } from './roof-spot.ts';
import { alongRoof } from './roofs.ts';
import type { Walker } from './walker.ts';
import { t } from './locale.ts';

export interface DriveWorld {
  roads: RoadNetwork;
  /** Terrain height at (x, z), undefined outside the map. */
  terrainHeightAt(x: number, z: number): number | undefined;
  /** Buildings and the house (and tree trunks). */
  obstacles: Pick<CollisionWorld, 'pushOut' | 'blocks'>;
  /** The buildings and the house whose roofs carry a vehicle that lands on them (roofs.ts); absent: none does. */
  roofs?: Pick<CollisionWorld, 'groundAt'>;
  /** What the chase camera stops short of (default `obstacles`): thin trunks are left out, so the camera does not jump behind every tree. */
  cameraObstacles?: Pick<CollisionWorld, 'pushOut'>;
  /** Walls beside the roads: the vehicle slides along them as on the guardrails of a bridge (`WallBarriers`). */
  barriers?: { push(x: number, y: number, z: number, radius: number, dx: number, dz: number): { x: number; z: number } | undefined };
  /** The flat roof over a vehicle in the collar of a low tunnel's mouth (`Tunnels.collarRoofAt`): there the road's tunnel has not started yet. */
  collarRoofAt?(x: number, z: number, y: number, level: Level | undefined): number | undefined;
  /** The garages under the ground (garages.ts), on a map that has any. */
  underground?: Underground;
}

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
/** The ground of a newer map may lie this far above or below the saved height of a vehicle; more is another level, m. */
const GROUND_MOVED = 3;
/** A vehicle put down this far under the deck of its bridge, m, has wheels past the end of it: it goes along the road, at most so far, until all are on the deck. */
const OFF_DECK = { under: 0.5, step: 0.5, reach: 4 } as const;
const CAR_CHASE = { distance: 7.5, height: 2.4, lookHeight: 1.1, follow: 5 };
/** Low and near: the go-kart is small, and close to the road it feels as fast as it is. */
const KART_CHASE = { distance: 3.9, height: 1.5, lookHeight: 0.75, follow: 12 };
/**
 * The chase camera farther from the vehicle than `far` × its distance follows faster, by `pull` (1/s) × ln(how many times
 * farther), so it never lags far behind at speed.
 */
const CATCH_UP = { far: 1.6, pull: 100 } as const;
/** Points tested for buildings between the car and the chase camera. */
const CAMERA_PROBES = 6;
/** The camera in a garage keeps this far from the walls, m. */
const CAMERA_WALL = 0.3;
/**
 * The chase camera in a jump (after `after` s in the air, so crests at speed do not move it): it may look
 * down to `elevMax` rad over the vehicle (`CHASE_ELEV_MAX` on the ground), rises by `follow` × how steeply
 * the flight falls so it looks down along it to where the vehicle will land, and pulls back by up to
 * `pullBack` × its distance as the height over the ground grows to `fullHeight` m. `blendIn`/`blendOut` (1/s): how fast it opens and closes again.
 */
export const AIR_CAMERA = { after: 0.3, elevMax: 1.45, follow: 0.8, pullBack: 0.6, fullHeight: 40, blendIn: 2, blendOut: 4 } as const;
/** How far the chase camera looks down over the vehicle on the ground, rad. */
const CHASE_ELEV_MAX = 1.2;

/**
 * On a roof and in the fall from one the building is close behind the vehicle, or higher than the camera. The camera then
 * looks from further above, by the first of these elevations, rad, with nothing in the way; it goes up and comes down at these rates, 1/s.
 */
const OVER_WALL = { elevations: [0.7, 1, 1.25, 1.45], up: 9, down: 1.5 } as const;

/** On a roof one gets out where it is at most this much higher or lower than under the vehicle, m. */
const ROOF_SPOT = 3;

export class Driving {
  readonly world: DriveWorld;
  /** The roofs of the world, for a vehicle that is not in a garage. */
  private readonly roofs: DriveWorld['roofs'];
  readonly car: Vehicle;
  readonly bike: Bike;
  readonly kart: Vehicle;
  /** Replaced by `setCarLook`. */
  model = new CarModel();
  /** Replaced by `setBikeLook`. */
  bikeModel = new BikeModel();
  readonly kartModel = new KartModel();
  /** The vehicle in use (`switchTo` changes it). */
  kind: VehicleKind = 'car';
  /** Called after every physics step of any vehicle (a race's gates and ramps). */
  onStep: ((dt: number) => void) | undefined;
  /** A vehicle has been got into (it stays parked where it was left). */
  placed = false;
  active = false;
  /** Not drawn: a picture that is opened shows other vehicles. */
  private away = false;
  view: CameraView = 'chase';
  /** More ground for the car (a race's ramps): a height at (x, z) for wheels near `nearY`, or undefined. */
  extraGround: ((x: number, z: number, nearY: number) => number | undefined) | undefined;
  /** More soft walls for the car (a race's ramps): the push out for a body circle at (x, z) with its wheels at `y`, or undefined. */
  extraWalls: ((x: number, y: number, z: number, radius: number) => { x: number; z: number } | undefined) | undefined;
  /** The little hills that players put on the ground to jump from (jump-hills.ts), and this vehicle on them. */
  hills: readonly JumpHill[] = [];
  /** Called when a hill gave the vehicle speed: from and to, m/s. */
  onHill: ((from: number, to: number) => void) | undefined;
  private readonly hillRide = new HillRide();
  private readonly cam = new Vector3();
  /** Where the chase camera wanted to be in the frame before, and the point it looked at. */
  private readonly camWant = new Vector3();
  private readonly camLook = new Vector3();
  private readonly probeLow = new Vector3();
  private readonly probeHigh = new Vector3();
  private camReady = false;
  /** Where the chase camera was in the frame before, for the door of a garage. */
  private camPlace: CameraPlace = 'hall';
  /** The door that the chase camera was taken from: while it is over that hall it stays over the ground there, and does not fall into the hall. */
  private camOver: AtDoor | undefined;
  /** The level of the chase camera over or in a tunnel: its vehicle's, and where the vehicle last had it (the camera comes there after it). */
  private camLevel: Level | undefined;
  private readonly camLevelAt = new Vector3();
  /** How far the chase camera is in its jump mode (0 on the ground … 1 in a jump, `AIR_CAMERA`). */
  private airLook = 0;
  /** How much further above the camera is for the building behind the vehicle (`OVER_WALL`), rad. */
  private overWall = 0;
  /** The height over the ground that the camera pulls back for: softened, since a bridge or a roof passes below at once, m. */
  private airHeight = 0;

  constructor(world: DriveWorld) {
    this.world = world;
    const { roofs } = world;
    // (in a garage the building above is no roof to land on)
    this.roofs = roofs && { groundAt: (x, z, fromY, depth, normal) => (world.underground?.holds(this.vehicle.position.x, this.vehicle.position.y, this.vehicle.position.z) ? undefined : this.roofAt(roofs, x, z, fromY, depth, normal)) };
    const env = {
      groundAt: (x: number, z: number, nearY: number, level?: Level, airborne?: boolean) => this.groundAt(x, z, nearY, level, airborne),
      levelAt: (x: number, z: number, y: number, last: Level | undefined, airborne: boolean) => world.roads.levelAt(x, z, y, world.terrainHeightAt(x, z), last, airborne),
      roofAt: (x: number, z: number, y: number, level: Level | undefined) => (level === 'tunnel' ? world.roads.flatRoofAt(x, z, y) : undefined) ?? world.collarRoofAt?.(x, z, y, level) ?? world.underground?.ceilingAt(x, z, y + 0.5),
      surfaceAt: (x: number, z: number, race: boolean) => (world.underground?.holds(x, this.vehicle.position.y, z) ? 'paved' : world.roads.surfaceAt(x, z, race)),
      obstacles: world.obstacles,
      ...(this.roofs ? { roofs: this.roofs } : {}),
      pathHold: (ox: number, oz: number, x: number, y: number, z: number, body: PathBody, dt: number) => world.roads.pathHold(ox, oz, x, y, z, body, dt),
      pathWheel: (x: number, y: number, z: number, wx: number, wz: number) => {
        const deck = world.roads.pathWheel(x, y, z, wx, wz);
        return deck === undefined ? undefined : this.raised(deck, wx, wz, y);
      },
      railPush: (x: number, y: number, z: number, radius: number, dx: number, dz: number) => world.roads.railPush(x, y, z, radius, dx, dz) ?? world.barriers?.push(x, y, z, radius, dx, dz) ?? this.extraWalls?.(x, y, z, radius) ?? world.underground?.push(x, y, z, radius) ?? this.tunnelWall(x, y, z, radius),
    };
    this.car = new Vehicle(env);
    this.bike = new Bike(env);
    this.kart = new Vehicle(env, 'kart');
    for (const v of [this.car, this.bike, this.kart]) {
      v.onStep = (dt) => {
        this.onStep?.(dt);
        if (v === this.bike && this.bike.crash) {
          // (who has fallen gets nothing from a hill)
          v.boost = undefined;
          v.snug = false;
        } else if ((this.hills.length || this.hillRide.waits) && !v.raceRules) this.hillRide.step(v, this.hills, (x, z, dx, dz) => this.slopeAt(x, z, dx, dz), this.onHill);
        else v.snug = false;
      };
    }
    // after a crash the bike stands up where it fell (back on a road if that is inside a building)
    this.bike.onRecover = () => this.placeClear(this.bike.position.x, this.bike.position.z, this.bike.yaw, this.bike.position.y, this.bike.level);
    this.model.root.visible = false;
    this.bikeModel.root.visible = false;
    this.kartModel.root.visible = false;
  }

  /** The vehicle in use. */
  get vehicle(): DriveVehicle {
    return this[this.kind];
  }

  /**
   * Changes the vehicle: the new one takes the place of the old (position, heading and,
   * driving, the speed along the heading). Returns false when it is the one in use.
   */
  switchTo(kind: VehicleKind): boolean {
    if (kind === this.kind) return false;
    const from = this.vehicle;
    const p = from.position;
    const speed = from.grounded ? from.speed : 0;
    this.kind = kind;
    this.hillRide.reset();
    const to = this.vehicle;
    if (this.placed) {
      to.place(p.x, p.z, from.yaw, p.y + 0.3, from.level);
      if (this.active && speed) {
        to.vx = -Math.sin(to.yaw) * speed;
        to.vz = -Math.cos(to.yaw) * speed;
      }
    }
    this.showModels();
    return true;
  }

  /**
   * How the motorbike and its rider look (the physics stay). True when the look changed: `bikeModel` is then a new
   * model in the old one's place in the scene, for the caller to light.
   */
  setBikeLook(look: BikeLook | BikeDesign): boolean {
    if (look === this.bikeModel.look) return false;
    this.bikeModel = this.bikeModel.replaceBy(look);
    this.showModels();
    return true;
  }

  /** The same for the car: a look from a model file, or undefined for the built-in one. */
  setCarLook(look: CarDesign | undefined): boolean {
    if (look === this.model.look) return false;
    this.model = this.model.replaceBy(look);
    this.showModels();
    return true;
  }

  /** Takes the vehicles out of the scene for good. */
  dispose(): void {
    for (const m of [this.model, this.bikeModel, this.kartModel]) {
      m.root.removeFromParent();
      m.dispose();
    }
  }

  /** In a race all vehicles leave the ground by the rule of all races before (vehicle.ts `DriveVehicle.raceRules`). */
  set raceRules(on: boolean) {
    this.car.raceRules = this.bike.raceRules = this.kart.raceRules = on;
  }

  /** Switches the rear lights of all vehicles on for the night. */
  set night(on: boolean) {
    this.model.tail.set({ night: on });
    this.bikeModel.tail.set({ night: on });
    this.kartModel.tail.set({ night: on });
  }

  /** The vehicle in use as its headlights need it, where it is drawn (left standing, it keeps the speed it had: the light is that of a parked one). */
  headlights(): HeadlightPose {
    const v = this.vehicle.drawn;
    const { x, y, z } = v.position;
    return { kind: this.kind, x, y, z, yaw: v.yaw, pitch: this.kind === 'bike' ? this.bike.drawn.groundPitch : v.pitch, speed: this.active ? v.speed : 0, braking: this.active && v.braking };
  }

  set hidden(on: boolean) {
    this.away = on;
    this.showModels();
  }

  private showModels(): void {
    const drawn = this.placed && !this.away;
    this.model.root.visible = drawn && this.kind === 'car';
    this.bikeModel.root.visible = drawn && this.kind === 'bike';
    this.kartModel.root.visible = drawn && this.kind === 'kart';
    this.syncModel(0);
  }

  /** Moves the model of the vehicle in use to where it is drawn. */
  private syncModel(dt: number): void {
    if (this.kind === 'car') this.model.sync(this.car.drawn);
    else if (this.kind === 'bike') this.bikeModel.sync(this.bike.drawn, dt);
    else this.kartModel.sync(this.kart.drawn, dt);
  }

  /** The road's driving surface (blended into the terrain beside it), the terrain, or a bridge deck within reach above the wheels. */
  groundAt(x: number, z: number, nearY: number, level?: Level, airborne?: boolean): number | undefined {
    let g = this.world.roads.groundAt(x, z, nearY, this.world.terrainHeightAt(x, z), undefined, level, airborne);
    if (this.world.underground) g = this.world.underground.groundAt(x, z, nearY, g);
    return this.raised(g, x, z, nearY);
  }

  /** The ground `g` with what lies on it: a ramp of a race, or the hills that players put there. */
  private raised(g: number | undefined, x: number, z: number, nearY: number): number | undefined {
    const extra = this.extraGround?.(x, z, nearY);
    // (a race never has one)
    if (this.hills.length && g !== undefined && !this.vehicle.raceRules) for (const h of this.hills) if (!h.roof && this.hillRide.carries(h)) g += hillRise(h, x, z, g);
    return extra === undefined ? g : g === undefined ? extra : Math.max(g, extra);
  }

  /** As `groundAt` of `roofs`, with the hill that a player put there. */
  private roofAt(roofs: Pick<CollisionWorld, 'groundAt'>, x: number, z: number, fromY: number, depth: number, normal?: Vector3): number | undefined {
    const hill = this.vehicle.raceRules ? undefined : this.hills.find((h) => h.roof && this.hillRide.carries(h) && Math.hypot(x - h.x, z - h.z) < JUMP_HILL.radius);
    if (!hill) return roofs.groundAt(x, z, fromY, depth, normal);
    // (the roof under the hill can be deeper than one looks)
    const bare = roofs.groundAt(x, z, fromY, depth + JUMP_HILL.height, normal);
    if (bare === undefined) return undefined;
    const rise = hillRise(hill, x, z, bare);
    if (bare + rise < fromY - depth) return undefined;
    if (normal && rise) {
      const [sx, sz] = domeSlope(x - hill.x, z - hill.z);
      normal.set(normal.x / normal.y - sx, 1, normal.z / normal.y - sz).normalize();
    }
    return bare + rise;
  }

  /** The road or the terrain, or the deck of a bridge near `nearY`, without ramps and hills. */
  bareGroundAt(x: number, z: number, nearY: number, level?: Level): number | undefined {
    return this.world.roads.groundAt(x, z, nearY, this.world.terrainHeightAt(x, z), undefined, level);
  }

  /** How much the bare ground (or the roof, on a hill up there) under the vehicle rises along (dx, dz), rise over run. */
  private slopeAt(x: number, z: number, dx: number, dz: number): number {
    const { level, position } = this.vehicle;
    const [behind, ahead] = [-JUMP_HILL.radius, JUMP_HILL.radius].map((d) => (this.hillRide.onRoof ? this.world.roofs?.groundAt(x + dx * d, z + dz * d, position.y + JUMP_HILL.radius, 2 * JUMP_HILL.radius + JUMP_HILL.height) : this.bareGroundAt(x + dx * d, z + dz * d, position.y, level)));
    return behind === undefined || ahead === undefined ? 0 : (ahead - behind) / (2 * JUMP_HILL.radius);
  }

  /** In a jump in a tunnel the body is as high as a road over it, where the tunnel's walls do not stop (tunnels.ts): they still stop who is on the tunnel's level. */
  private tunnelWall(x: number, y: number, z: number, radius: number): { x: number; z: number } | undefined {
    const v = this.vehicle;
    return v.level === 'tunnel' && !v.grounded ? this.world.roads.tunnelPush(x, z, y, y + 2 * radius, radius) : undefined;
  }

  /**
   * The nearest road to someone at (x, y, z) on `level` (default: from the height), not one of the other level. Who stands on
   * a road gets that one, when the nearest passes over or under it (`known`: as in `placeOnRoad`).
   */
  private roadOf(x: number, z: number, y: number, reach: number, yaw: number, level = this.world.roads.levelAt(x, z, y, this.world.terrainHeightAt(x, z)), known = true): RoadHit | undefined {
    const roads = this.world.roads;
    const deck = level === 'tunnel' ? roads.tubeAt(x, z, y, 1.5, true)?.deck : undefined;
    const hit = roads.nearest(x, z, reach, yaw, deck ?? y, deck !== undefined);
    if (!hit || !known || deck !== undefined || Math.abs(roads.heightOn(hit.segment, hit.t) - y) <= SAME_LEVEL) return hit;
    return roads.levelRoadAt(x, z, y, yaw) ?? hit;
  }

  /**
   * Puts the car at rest at (x, z) facing `yaw`, on the road (a bridge deck if one is there) or the ground. With
   * `nearY` (the height it was at) and `level` it stays on that level of a tunnel and a road over it.
   */
  placeAt(x: number, z: number, yaw: number, nearY?: number, level?: Level): void {
    const t = this.world.terrainHeightAt(x, z);
    // on a bridge or in a tunnel the deck (as when getting in), elsewhere the road on the ground
    const hit = nearY === undefined ? this.world.roads.nearest(x, z, 10, yaw) : this.roadOf(x, z, nearY, 10, yaw, level);
    const on = hit && (hit.segment.carried || hit.segment.tunnel) && hit.distance <= hit.segment.half ? hit : undefined;
    const below = nearY !== undefined && !!this.world.underground?.holds(x, nearY, z);
    // (a rider who was thrown at the railing of a path's bridge stands up on it)
    const path = on || nearY === undefined ? undefined : this.world.roads.pathDeckAt(x, nearY, z);
    const near = path ?? (on ? this.world.roads.heightOn(on.segment, on.t) : (level === 'tunnel' || below) && nearY !== undefined ? nearY : (t ?? 0));
    const to = on?.segment.tunnel ? 'tunnel' : level;
    const y = this.groundAt(x, z, near, to, to === 'tunnel') ?? near;
    // (from a roof, for example after a crash: back onto it)
    const roof = nearY === undefined ? undefined : this.vehicle.roof.heightAt(x, nearY, z);
    this.vehicle.place(x, z, yaw, (roof ?? y) + 0.3, to);
    // (never at the start of a race, which knows no height: there every vehicle stands where it always stood, and none a little before another)
    if (nearY !== undefined && (on?.segment.carried || path !== undefined)) this.ontoDeck(near);
    this.cutCamera();
  }

  /**
   * Where a bridge stops (at a building, for example) the front or the rear wheels of a vehicle that is put there are past its
   * end, and it would stand between the deck, at height `deck`, and the ground below: it goes to the nearest place along
   * its heading where all wheels are on the deck. Without one it stays.
   */
  private ontoDeck(deck: number): void {
    const v = this.vehicle;
    if (v.roof.carried || v.position.y > deck - OFF_DECK.under) return;
    const { yaw, level } = v;
    const { x, y, z } = v.position;
    for (let d = OFF_DECK.step; d <= OFF_DECK.reach; d += OFF_DECK.step)
      for (const along of [-d, d]) {
        const [px, pz] = [x - Math.sin(yaw) * along, z - Math.cos(yaw) * along];
        const middle = this.world.roads.deckAt(px, pz, deck);
        if (middle === undefined || middle < deck - SAME_LEVEL) continue;
        v.place(px, pz, yaw, deck + 0.3, level);
        if (v.position.y > middle - OFF_DECK.under) return;
      }
    v.place(x, z, yaw, y + 0.3, level);
  }

  /**
   * As `placeAt`, but back on the nearest road (keeping the heading) if that spot is inside a building. Without `nearY`, as at the
   * start of a race, the result never changes: old times and ghosts count on it.
   */
  placeClear(x: number, z: number, yaw: number, nearY?: number, level?: Level): void {
    this.hillRide.reset();
    this.placeAt(x, z, yaw, nearY, level);
    this.outOfWalls(nearY !== undefined);
  }

  /** At rest where it is, at once; false in the air: it lands first. */
  halt(): boolean {
    const v = this.vehicle;
    if (!v.grounded) return false;
    const { x, y, z } = v.position;
    v.place(x, z, v.yaw, y + 0.3, v.level);
    return true;
  }

  /**
   * Puts the vehicle at rest at height `y` (where it stood on an earlier visit, or the road of a teleport): on the ground, the
   * bridge or the tunnel's deck that is there now. Where none is near that height any more (a newer map), as `placeClear`.
   */
  placeBack(x: number, y: number, z: number, yaw: number): void {
    this.hillRide.reset();
    this.vehicle.place(x, z, yaw, y + 0.3, this.world.roads.levelAt(x, z, y, this.world.terrainHeightAt(x, z)));
    this.cutCamera();
    if (Math.abs(this.vehicle.position.y - y) > GROUND_MOVED) this.placeAt(x, z, yaw, y);
    else if (this.world.roads.deckAt(x, z, y, OFF_DECK.under) !== undefined) this.ontoDeck(y);
    // (the walls of a tunnel may come later than its road: until then all beside the mouths is rock)
    if (this.vehicle.level !== 'tunnel') this.outOfWalls();
  }

  /** Back on the nearest road when the vehicle stands inside a building; `known`: as in `placeOnRoad`. */
  private outOfWalls(known = true): void {
    const p = this.vehicle.position;
    if (this.vehicle.roof.carried) return;
    this.probeLow.set(p.x, p.y + 0.3, p.z);
    this.probeHigh.set(p.x, p.y + 1.4, p.z);
    if (this.world.obstacles.pushOut(this.probeLow, this.probeHigh, this.kind === 'bike' ? 0.45 : (this.kind === 'kart' ? KART : CAR).width / 2)) this.placeOnRoad(p.x, p.z, this.vehicle.yaw, p.y, this.vehicle.level, known);
  }

  /**
   * Puts the car on the nearest drivable road to `walker`, facing along it
   * the way closest to `yaw`; with `back` where it stood on an earlier visit.
   * Who stands on a roof, or is low over one or looks down (`pitch`) at it, has it on this roof (roof-spot.ts), beside the vehicles of `others`.
   * Returns a message when there is no road near.
   */
  enter(walker: Walker, yaw: number, back?: { x: number; y: number; z: number; yaw: number }, { pitch = 0, others = [] }: { pitch?: number; others?: readonly { x: number; y: number; z: number }[] } = {}): string | undefined {
    const p = walker.position;
    if (back) this.placeBack(back.x, back.y, back.z, back.yaw);
    else if (!this.enterBelow(p, yaw) && !this.enterOnRoof(walker, yaw, pitch, others) && !this.placeOnRoad(p.x, p.z, yaw, p.y)) return t('game.drive.noRoad', { m: ROAD_REACH });
    this.active = true;
    // the walker rides along on the ground (not flying), and is out of the car walking
    walker.fly = false;
    this.cutCamera();
    this.placed = true;
    this.showModels();
    this.sync(walker);
    return undefined;
  }

  /**
   * In a garage nobody is brought up to the street: one gets into the vehicle where it stands when it is in the garage
   * too, or has it here when there is room.
   */
  private enterBelow({ x, y, z }: Vector3, yaw: number): boolean {
    const below = this.world.underground;
    if (!below?.holds(x, y, z)) return false;
    const v = this.vehicle;
    if (this.placed && below.holds(v.position.x, v.position.y, v.position.z)) return true;
    v.place(x, z, yaw, y + 0.3);
    return !below.push(x, y, z, CAR.width / 2 + 0.3);
  }

  /** On the roof where the walker is: into the vehicle when it stands there too, else it starts as near to them as it has room. Never in a race. */
  private enterOnRoof(walker: Walker, yaw: number, pitch: number, others: readonly { x: number; y: number; z: number }[]): boolean {
    const { roofs, obstacles, roads, underground } = this.world;
    const v = this.vehicle;
    const { x, y, z } = walker.position;
    if (!roofs || v.raceRules || underground?.holds(x, y, z)) return false;
    const world: RoofWorld = {
      roofs,
      obstacles,
      groundAt: (gx, gz, nearY) => this.bareGroundAt(gx, gz, nearY),
      roadBetween: (rx, rz, low, high) => {
        // (the highest one counts in the middle of a junction too; under it can be others)
        const top = roads.highestAt(rx, rz, low);
        let between = !!top && roads.heightOn(top.segment, top.t) <= high;
        roads.forEachNear(rx, rz, 0, (s) => {
          const hit = RoadNetwork.project(s, rx, rz);
          const y = roads.heightOn(s, hit.t);
          between ||= isDrivable(s) && y > low && y <= high && hit.distance <= roads.drawnHalf(s, hit.t);
        });
        return between;
      },
    };
    const roof = roofBelow(world, { x, y, z, yaw, pitch, fly: walker.fly });
    if (!roof) return false;
    // (its own roof, not one above it; it can stand on a hill)
    const there = this.placed && !walker.fly && v.roof.carried ? alongRoof(roofs, roof, v.position) : undefined;
    if (there !== undefined && Math.abs(v.position.y - there) < JUMP_HILL.height + 0.3) return true;
    const spot = spotOnRoof(world, roof, yaw, { car: CAR, kart: KART, bike: BIKE }[this.kind], others);
    if (!spot) return false;
    this.hillRide.reset();
    v.place(spot.x, spot.z, spot.yaw, spot.y + 0.3);
    return v.roof.carried;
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
    const aloft = v.roof.carried || !v.grounded;
    /** The ground there, or from a roof or out of the air the roof there: nobody comes out inside a building. */
    const standOn = (x: number, z: number): number => {
      const ground = this.groundAt(x, z, v.position.y, v.level) ?? v.position.y;
      const roof = aloft ? this.roofs?.groundAt(x, z, v.position.y + ROOF_SPOT, 1000) : undefined;
      return roof === undefined ? ground : Math.max(roof, ground);
    };
    // (blocked on all sides: beside the vehicle, but in a garage or on a roof where it stands, for behind its wall is nothing)
    let spot: readonly [number, number] = v.roof.carried || this.world.underground?.holds(v.position.x, v.position.y, v.position.z) ? [0, 0] : spots[0];
    for (const s of spots) {
      const x = v.position.x + s[0];
      const z = v.position.z + s[1];
      const g = standOn(x, z);
      // (not down from the roof, nor into the higher house beside it)
      if (v.roof.carried && (Math.abs(g - v.position.y) > ROOF_SPOT || this.roofs?.groundAt(x, z, v.position.y + ROOF_SPOT, 2 * ROOF_SPOT) === undefined)) continue;
      bottom.set(x, g + o.maxStep + o.radius, z);
      top.set(x, g + o.height - o.radius, z);
      // (in a garage a wall can stand between the vehicle and the spot)
      const clear = !this.world.underground || this.world.underground.sight(v.position.clone().setY(v.position.y + 1), new Vector3(x, g + 1, z)) === 1;
      if (clear && !this.world.obstacles.pushOut(bottom, top, o.radius) && !this.world.underground?.push(x, g, z, o.radius)) {
        spot = s;
        break;
      }
    }
    const x = v.position.x + spot[0];
    const z = v.position.z + spot[1];
    const g = standOn(x, z);
    walker.fly = false;
    walker.teleport(x, g + 0.2, z);
    this.park();
    return v.yaw;
  }

  /** Nobody drives any more: the vehicle stays where it was left, with its whole rider (hidden in the rider's own view). */
  park(): void {
    this.active = false;
    this.showWhole();
  }

  /** A frame of a vehicle that was left while it moved: it stands at once, or lands first (or gets up after a crash). True when it stands. */
  settle(dt: number): boolean {
    if (this.vehicle.grounded && !(this.kind === 'bike' && this.bike.crash)) {
      this.halt();
      this.syncModel(0);
      return true;
    }
    this.vehicle.update(dt, { throttle: 0, steer: 0, handbrake: true, lean: 0 });
    this.syncModel(dt);
    return false;
  }

  /** Whether the whole rider is drawn, also in the rider's own view (a camera looks from outside); the next `update` decides again. */
  showWhole(whole = true): void {
    const inside = !whole && this.view === 'hood';
    const bike = inside && !this.bike.crash;
    if (this.bikeModel.firstPerson === bike && this.kartModel.firstPerson === inside) return;
    this.bikeModel.firstPerson = bike;
    this.kartModel.firstPerson = inside;
    this.syncModel(0);
  }

  /** Back onto the nearest road (stuck, flipped or lost), facing along it. */
  reset(): boolean {
    const v = this.vehicle;
    return this.placeOnRoad(v.position.x, v.position.z, v.yaw, v.position.y, v.level);
  }

  /** `known`: the height is the one it really was at, so it stays on that road and comes onto the deck of a bridge. */
  private placeOnRoad(x: number, z: number, yaw: number, nearY: number, level?: Level, known = true): boolean {
    // a tunnel only from inside it (not from the hill or the road above)
    const hit = this.roadOf(x, z, nearY, ROAD_REACH, yaw, level, known);
    if (!hit) return false;
    this.hillRide.reset();
    // keep right on a two-lane road
    const lane = hit.segment.half >= 2.5 ? hit.segment.half / 2 : 0;
    const px = hit.x + Math.cos(hit.yaw) * lane;
    const pz = hit.z - Math.sin(hit.yaw) * lane;
    const s = hit.segment;
    // on a bridge or in a tunnel the deck, elsewhere the road on the ground (not a bridge passing over the road)
    const near = s.carried || s.tunnel ? this.world.roads.heightOn(s, hit.t) : (this.world.terrainHeightAt(px, pz) ?? nearY);
    const to = s.tunnel ? 'tunnel' : 'open';
    const y = this.groundAt(px, pz, near, to) ?? near;
    this.vehicle.place(px, pz, hit.yaw, y + 0.3, to);
    if (known && s.carried) this.ontoDeck(near);
    this.cutCamera();
    return true;
  }

  /**
   * Steps the car by `dt` seconds of frame time. Moves the walker along with
   * the car so the overlay shows where it is.
   */
  update(dt: number, input: VehicleInput, walker?: Walker): void {
    if (!this.active) return;
    this.vehicle.update(dt, input);
    if (walker) this.sync(walker);
    this.bikeModel.firstPerson = this.view === 'hood' && !this.bike.crash;
    this.kartModel.firstPerson = this.view === 'hood';
    this.syncModel(dt);
  }

  private sync(walker: Walker): void {
    walker.position.copy(this.vehicle.position);
    walker.velocityY = 0;
  }

  /** The vehicle is somewhere else: the camera starts anew. */
  private cutCamera(): void {
    this.camReady = false;
    this.camPlace = 'hall';
    this.camOver = undefined;
  }

  /** Whether the vehicle is in a garage, the ceiling over it, and the door of a level way that a chase camera at `eye` is at; `camPlace` is then that of this frame. */
  private placeCamera(eye: Vector3, lookHeight: number): { inside: boolean; ceiling: number | undefined; door: AtDoor | undefined } {
    const { underground } = this.world;
    const p = this.vehicle.drawn.position;
    const inside = !!underground?.holds(p.x, p.y, p.z);
    const ceiling = inside ? underground!.ceilingAt(p.x, p.z, p.y + lookHeight) : undefined;
    const door = ceiling === undefined && (inside || typeof this.camPlace === 'object') ? underground?.atDoor(p, eye, this.camPlace) : undefined;
    this.camPlace = ceiling === undefined ? door : 'hall';
    return { inside, ceiling, door };
  }

  /** The camera for this frame, from the vehicle as it is drawn: a smooth chase camera above and behind, or the view over the bonnet, the bars or from the kart's seat. `orbitYaw`/`orbitPitch` turn it around the car (mouse drag). */
  camera(dt: number, orbitYaw = 0, orbitPitch = 0): CameraPose {
    const v = this.vehicle.drawn;
    const p = v.position;
    const bike = this.kind === 'bike';
    const CHASE = bike ? BIKE_CHASE : this.kind === 'kart' ? KART_CHASE : CAR_CHASE;
    // (the chase view can come back while the vehicle is in the door of a garage)
    if (this.view === 'hood' && !(bike && this.bike.crash)) this.placeCamera(new Vector3(p.x + Math.sin(v.yaw) * CHASE.distance, p.y, p.z + Math.cos(v.yaw) * CHASE.distance), CHASE.lookHeight);
    if (this.view === 'hood' && bike && !this.bike.crash) {
      this.camReady = false;
      return barView(this.bike.drawn, orbitYaw, orbitPitch);
    }
    if (this.view === 'hood' && this.kind === 'kart') {
      this.camReady = false;
      // half of the pitch: off the road the ground shakes the kart more than the driver's head
      const up = Math.cos(v.pitch) * KART_EYE.y - Math.sin(v.pitch) * KART_EYE.z;
      const back = Math.sin(v.pitch) * KART_EYE.y + Math.cos(v.pitch) * KART_EYE.z;
      return { x: p.x + Math.sin(v.yaw) * back, y: p.y + up, z: p.z + Math.cos(v.yaw) * back, yaw: v.yaw + orbitYaw, pitch: v.pitch * 0.5 - 0.1 + orbitPitch, roll: v.roll * 0.5 };
    }
    if (this.view === 'hood' && !bike) {
      const fx = -Math.sin(v.yaw);
      const fz = -Math.cos(v.yaw);
      this.camReady = false;
      // just in front of the windscreen, over the bonnet
      const ahead = 1.0;
      return { x: p.x + fx * ahead, y: p.y + 1.45 + Math.sin(v.pitch) * ahead, z: p.z + fz * ahead, yaw: v.yaw + orbitYaw, pitch: v.pitch - 0.04 + orbitPitch };
    }
    const yaw = v.yaw + orbitYaw;
    // in a jump the camera opens up: it may look straight down, looks down along a falling flight and pulls back with the height
    const A = AIR_CAMERA;
    const jumping = !v.grounded && v.airTime >= A.after;
    this.airLook += ((jumping ? 1 : 0) - this.airLook) * (1 - Math.exp(-(jumping ? A.blendIn : A.blendOut) * dt));
    const air = this.airLook;
    const fall = Math.max(0, -Math.atan2(v.vy, Math.max(1, Math.hypot(v.vx, v.vz))));
    const under = air > 0 ? this.vehicle.roof.height ?? this.groundAt(p.x, p.z, p.y, v.level, true) : undefined;
    const height = under === undefined ? 0 : Math.max(0, p.y - under);
    this.airHeight += (height - this.airHeight) * (1 - Math.exp(-A.blendOut * dt));
    const distance = CHASE.distance * (1 + air * A.pullBack * Math.min(1, this.airHeight / A.fullHeight));
    const elevMax = CHASE_ELEV_MAX + air * (A.elevMax - CHASE_ELEV_MAX);
    const level = Math.max(-0.1, Math.min(elevMax, Math.atan2(CHASE.height - CHASE.lookHeight, CHASE.distance) - orbitPitch + air * A.follow * fall));
    const tx = p.x;
    const ty = p.y + CHASE.lookHeight;
    const tz = p.z;
    const from = (elev: number) => new Vector3(tx + Math.sin(yaw) * Math.cos(elev) * distance, ty + Math.sin(elev) * distance, tz + Math.cos(yaw) * Math.cos(elev) * distance);
    const roof = this.vehicle.roof;
    if (roof.carried || v.airTime > 0.2) {
      const look = new Vector3(tx, ty, tz);
      const clear = [level, ...OVER_WALL.elevations.filter((e) => e > level)].find((e) => this.freeWay(look, from(e)) === 1) ?? A.elevMax;
      const more = clear - level - this.overWall;
      this.overWall += more * (1 - Math.exp(-(more > 0 ? OVER_WALL.up : OVER_WALL.down) * dt));
    } else this.overWall *= Math.exp(-OVER_WALL.down * dt);
    // (never over the top to the other side)
    const want = from(Math.min(level + this.overWall, Math.max(level, A.elevMax)));
    if (!this.camReady) {
      this.cam.copy(want);
      this.camLevel = v.level;
      this.camReady = true;
    } else {
      // the exact way of a camera that follows a point moving evenly through the frame: the same at any frame rate, and behind a steady car at a steady distance
      const far = this.cam.distanceTo(this.camLook) / (distance * CATCH_UP.far);
      const follow = CHASE.follow + CATCH_UP.pull * Math.log(Math.max(1, far));
      const keep = Math.exp(-follow * dt);
      const moved = want.clone().sub(this.camWant);
      this.cam.sub(this.camWant).multiplyScalar(keep).add(want);
      if (dt > 0) this.cam.addScaledVector(moved, -(1 - keep) / (follow * dt));
      else this.cam.sub(moved);
    }
    this.camWant.copy(want);
    this.camLook.set(tx, ty, tz);
    const underground = this.world.underground;
    // through a level way the camera follows under the ceiling of the hall until it is out of the door, too: not over the roof
    const { inside, ceiling, door } = this.placeCamera(this.cam, CHASE.lookHeight);
    if (inside || (this.camOver && !underground?.overHall(this.camOver, this.cam))) this.camOver = undefined;
    // never below the terrain (or a bridge deck) under the camera;
    // in a tunnel: under its roof, and the walls (in the camera obstacles) stop it below
    const tube = v.level === 'tunnel' ? this.world.roads.tubeAt(p.x, p.z, p.y + 0.5) : undefined;
    if (v.level) {
      this.camLevel = v.level;
      this.camLevelAt.copy(p);
    } else if (this.camLevel && this.camLevelAt.distanceToSquared(p) > (2 * distance) ** 2) this.camLevel = undefined;
    if (tube) {
      const roof = this.world.roads.tunnelCeilingAt(this.cam.x, this.cam.z, Math.min(this.cam.y, tube.roof - 0.5));
      this.cam.y = Math.max(tube.deck + 0.8, Math.min(this.cam.y, (roof ?? tube.roof) - 0.6));
    } else {
      const { x, z } = this.cam;
      // (in a hall behind its vehicle: over the floor, not over the roof)
      const y = door ? p.y : this.camOver ? Math.max(this.cam.y, this.world.terrainHeightAt(x, z) ?? -Infinity) : this.cam.y;
      // over a tunnel that the vehicle has left (or not reached) the camera is still on the level the vehicle had there
      const behind = this.world.roads.tubeAt(x, z, y, 1.5, true);
      const g = this.groundAt(x, z, behind && !this.camLevel ? p.y : y, this.camLevel, this.camLevel === 'tunnel');
      if (g !== undefined && this.cam.y < g + 0.8) this.cam.y = g + 0.8;
    }
    const below = inside || door ? underground : undefined;
    if (below) {
      // in a garage: straight back to the first wall or ceiling, and never close under a ceiling
      const from = new Vector3(tx, ty, tz);
      const highest = ceiling === undefined ? door?.highest : ceiling - UNDER_CEILING;
      if (highest !== undefined) this.cam.y = Math.min(this.cam.y, highest);
      // (the low line, too: over the parapet of a ramp one would see the look point, and not the car)
      const low = new Vector3(tx, p.y + 0.4, tz);
      const seen = (to: Vector3): number => Math.min(below.sight(from, to, door), below.sight(low, to, door));
      const free = inside ? seen(this.cam) : Math.min(seen(this.cam), this.freeWay(from, this.cam));
      const far = free < 1 ? Math.max(free * 0.6, free - 0.4 / Math.max(1, distance)) : 1;
      const eye = from.clone().lerp(this.cam, far);
      // (a vehicle that is out of the garage: not in the hill beside the door)
      const beside = (to: Vector3): boolean => !!door && !inside && below.besideDoor(door, to);
      // far enough from the walls, or the picture begins behind one, but not behind a pillar: else nearer to the vehicle
      const spot = new Vector3();
      for (const part of [1, 0.8, 0.6, 0.4]) {
        spot.copy(from).lerp(this.cam, far * part);
        if (below.keepOff(spot, CAMERA_WALL, door) && seen(spot) === 1 && !beside(spot)) {
          eye.copy(spot);
          break;
        }
      }
      if (beside(eye)) {
        // the wall beside the door is between them: no longer held, the same frame again
        this.camPlace = undefined;
        this.camOver = door;
        return this.camera(0, orbitYaw, orbitPitch);
      }
      return lookFrom(eye, tx, ty, tz, 0);
    }
    // nor behind a wall: walk out from the car and stop short of the first building in the way
    const eye = this.cam.clone();
    const free = this.freeWay(new Vector3(tx, ty, tz), this.cam);
    if (free < 1) eye.set(tx, ty, tz).lerp(this.cam, Math.max(0.15, free));
    // the bike's chase camera follows a little of its lean (not while it lies on its side)
    const roll = bike && !this.bike.crash ? v.roll * 0.25 : 0;
    return lookFrom(eye, tx, ty, tz, roll);
  }

  /** The part of the way from the vehicle to a camera before the first building, 1: all of it. */
  private freeWay(from: Vector3, to: Vector3): number {
    const probe = new Vector3();
    const foot = new Vector3();
    for (let i = 1; i <= CAMERA_PROBES; i++) {
      probe.copy(from).lerp(to, i / CAMERA_PROBES);
      foot.copy(probe).setY(probe.y - 0.01);
      if ((this.world.cameraObstacles ?? this.world.obstacles).pushOut(foot, probe, 0.35)) return (i - 1) / CAMERA_PROBES;
    }
    return 1;
  }
}

/** A camera at `eye` that looks at a point. */
function lookFrom(eye: Vector3, x: number, y: number, z: number, roll: number): CameraPose {
  const [dx, dy, dz] = [x - eye.x, y - eye.y, z - eye.z];
  return { x: eye.x, y: eye.y, z: eye.z, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)), roll };
}
