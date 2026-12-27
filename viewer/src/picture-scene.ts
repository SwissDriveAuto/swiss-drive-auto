/**
 * What an opened picture (game-open-picture.ts) draws of its recipe in place of the game's own: the vehicles in their
 * exact pose, and what the race showed (gates, ramps, starts, the ghost) at its saved heights. Nothing of it moves, and
 * nothing collides with it.
 */
import { Vector3, type Scene } from 'three';
import { BikeModel } from './bike-model.ts';
import type { DrawnBike } from './bike.ts';
import { CarModel } from './car.ts';
import type { HeadlightPose } from './headlights.ts';
import { KartModel } from './kart-model.ts';
import type { Graphics } from './lighting.ts';
import type { RecipePlace, RecipeVehicle, RecipeWorld } from './picture-recipe.ts';
import type { Ramp } from './ramp.ts';
import { RaceScene } from './race-scene.ts';
import { builtInBike, type Options } from './settings.ts';
import type { VehicleList } from './vehicle-list.ts';
import { paintOf, paintVehicle } from './vehicle-paint.ts';
import { CompositeWorld } from './world.ts';

export interface PictureSceneHost {
  scene: Scene;
  graphics: Pick<Graphics, 'adopt' | 'lightTree'>;
  vehicles: Pick<VehicleList, 'car' | 'bike'>;
  origin: { e0: number; n0: number };
  /** The road or the ground at a point, the level that is nearest to y. */
  groundAt(x: number, z: number, y: number): number | undefined;
}

const radians = (degrees: number): number => (degrees * Math.PI) / 180;
const yawOf = (heading: number): number => -radians(heading);
/** Models that ease into a pose get this many steps of this long, s. */
const SETTLE = { steps: 40, dt: 0.1 } as const;

type Model = CarModel | BikeModel | KartModel;

export class PictureScene {
  private readonly host: PictureSceneHost;
  private readonly models: Model[] = [];
  private race: RaceScene | undefined;
  /** The vehicles as they are drawn. */
  vehicles: readonly RecipeVehicle[] = [];

  constructor(host: PictureSceneHost) {
    this.host = host;
  }

  private at(p: RecipePlace): Vector3 {
    return placeIn(this.host.origin, p);
  }

  /** Draws these vehicles in place of those before. A model from a file must be read already; one that is not there has the look of the built-in one. */
  setVehicles(vehicles: readonly RecipeVehicle[]): void {
    this.clearVehicles();
    this.vehicles = vehicles;
    for (const v of vehicles) {
      const model = this.build(v);
      model.root.name = 'picture-vehicle';
      this.host.graphics.adopt(model.root, { lamps: 'vehicle' });
      this.host.scene.add(model.root);
      this.models.push(model);
    }
  }

  private build(v: RecipeVehicle): Model {
    const pose = { position: this.at(v), yaw: yawOf(v.heading), pitch: radians(v.pitch), roll: radians(v.roll), steer: radians(v.steer), wheelSpin: radians(v.wheels), speed: v.speed, braking: v.braking };
    // (where the recipe has no model, and for one that is not there: the first one)
    const look = { bikeModel: v.kind === 'bike' ? (v.model ?? '') : '', carPaint: v.paint, bikePaint: v.paint, kartPaint: v.paint };
    if (v.kind === 'car') {
      const design = v.model === undefined ? undefined : this.host.vehicles.car(v.model);
      const car = new CarModel(design);
      car.sync(pose);
      paintVehicle(car.root, paintOf('carPaint', look, design?.paint));
      return car;
    }
    if (v.kind === 'kart') {
      const kart = new KartModel();
      kart.sync(pose);
      paintVehicle(kart.root, paintOf('kartPaint', look));
      return kart;
    }
    const design = v.model === undefined ? undefined : this.host.vehicles.bike(v.model);
    const bike = new BikeModel(design ?? builtInBike(look.bikeModel));
    const { wheelie = 0, ground = v.pitch, compress = 0, thrown } = v.bike ?? {};
    const drawn: DrawnBike = {
      ...pose,
      grounded: v.grounded,
      wheelie: radians(wheelie),
      groundPitch: radians(ground),
      compress,
      crash: thrown && { t: 0, cause: 'wall', side: thrown.side === 'right' ? 1 : -1, rider: { ...plain(this.at(thrown)), vx: 0, vy: 0, vz: 0, spin: radians(thrown.tumble) } },
    };
    // the rider stands up and leans back by and by
    for (let i = 0; i < SETTLE.steps; i++) bike.sync(drawn, SETTLE.dt);
    paintVehicle(bike.root, paintOf('bikePaint', look, design?.paint));
    return bike;
  }

  /** The headlights of the first vehicle, as `Driving.headlights`. */
  get headlights(): HeadlightPose | undefined {
    const v = this.vehicles[0];
    return v && { kind: v.kind, ...plain(this.at(v)), yaw: yawOf(v.heading), pitch: radians(v.bike?.ground ?? v.pitch), speed: v.driven ? v.speed : 0, braking: v.driven && v.braking };
  }

  /** The gates, the ramps, the starts and the ghost of the race. The ground must be loaded. */
  setRace({ gates, ramps, starts, ghost }: RecipeWorld['race']): void {
    this.race?.dispose();
    this.race?.root.removeFromParent();
    this.race = undefined;
    if (!gates.length && !ramps.length && !starts.length && !ghost) return;
    const { host } = this;
    /** The saved heights: each thing stands at its own, also when the ground is another one now. */
    const known: { x: number; y: number; z: number }[] = [];
    const place = (p: RecipePlace & { heading: number }): { x: number; z: number; yaw: number } => {
      const { x, y, z } = this.at(p);
      known.push({ x, y, z });
      return { x, z, yaw: yawOf(p.heading) };
    };
    const race = (this.race = new RaceScene({
      groundAt(x, z) {
        let near: (typeof known)[number] | undefined;
        for (const k of known) if (!near || Math.hypot(k.x - x, k.z - z) < Math.hypot(near.x - x, near.z - z)) near = k;
        if (near && Math.hypot(near.x - x, near.z - z) < 0.02) return near.y;
        return host.groundAt(x, z, near?.y ?? 0);
      },
      // (nobody drives here)
      world: new CompositeWorld(),
      adopt: (root) => host.graphics.adopt(root, { lamps: 'marks' }),
      keepBright: (root) => host.graphics.lightTree(root, 'marks'),
    }));
    const stand = gates.map((g) => ({ ...place(g), width: g.width, look: g.look }));
    const wedges = ramps.map((r): Ramp => {
      const p = place(r);
      known.push({ x: p.x - Math.sin(p.yaw) * r.length, y: r.top, z: p.z - Math.cos(p.yaw) * r.length });
      return { ...p, length: r.length, width: r.width, angle: r.angle, boost: { mode: r.boost ? 'percent' : 'off', value: 0 } };
    });
    const lines = starts.map((s, i) => ({ id: `picture-${i}`, start: place(s), width: s.width, name: s.name ?? '', drivable: s.drivable }));
    race.setGates(stand);
    race.styleGates(gates.map((g) => g.state));
    race.setRamps('picture', wedges);
    race.setStartMarkers(lines);
    if (ghost) race.ghost.show({ ...plain(this.at(ghost)), yaw: yawOf(ghost.heading), pitch: radians(ghost.pitch), roll: radians(ghost.roll) }, ghost.kind);
    host.scene.add(race.root);
  }

  /** The height of a ramp of the race at a point, near y. */
  rampAt(x: number, z: number, y: number): number | undefined {
    return this.race?.rampGroundAt(x, z, y);
  }

  /** The parts of the look that belong to the options: the rear lights at night, the riders' hats, the ghost's motorbike. */
  dress(o: Pick<Options, 'night' | 'xmasEdition' | 'bikeModel'>): void {
    for (const m of this.models) {
      m.tail.set({ night: o.night });
      if (!(m instanceof CarModel)) m.xmas = o.xmasEdition;
    }
    const ghost = this.race?.ghost;
    if (!ghost) return;
    ghost.setBikeLook(builtInBike(o.bikeModel));
    ghost.night = o.night;
    ghost.bike.xmas = ghost.kart.xmas = o.xmasEdition;
    // (a motorbike of another look is posed by the next `show`)
    if (ghost.shown) ghost.show(ghost.shown.pose, ghost.shown.vehicle);
  }

  /** Per frame; `now`: the time of the world, s, which stands still; `real`: the real one: what lies on the ground follows it while it loads. */
  update(now: number, camera: { x: number; y: number; z: number }, real: number): void {
    this.race?.animate(now, camera.x, camera.z, camera.y, undefined, real);
  }

  private clearVehicles(): void {
    for (const m of this.models.splice(0)) {
      m.root.removeFromParent();
      m.dispose();
    }
  }

  dispose(): void {
    this.clearVehicles();
    this.vehicles = [];
    this.race?.dispose();
    this.race?.root.removeFromParent();
    this.race = undefined;
  }
}

const plain = ({ x, y, z }: Vector3): { x: number; y: number; z: number } => ({ x, y, z });

/** A place of a recipe in the world of the game. */
export const placeIn = (origin: { e0: number; n0: number }, p: RecipePlace): Vector3 => new Vector3(p.e - origin.e0, p.height, origin.n0 - p.n);
