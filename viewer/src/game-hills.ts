/**
 * The key that puts a little hill in front of the vehicle to jump from, and takes it away again (jump-hills.ts), for
 * everybody at the screen: what stands in its way on this map, the messages, and when all hills go.
 */
import { Vector3, type Scene } from 'three';
import type { Driving } from './drive.ts';
import type { Seat } from './game-seat.ts';
import type { GameState } from './game-state.ts';
import { HILL_STRENGTHS, type JumpHill } from './jump-hill.ts';
import { HillMeshes } from './jump-hill-mesh.ts';
import { JumpHills, type HillMap } from './jump-hills.ts';
import { t } from './locale.ts';
import { RoadNetwork } from './roadnet.ts';
import { optionChoices } from './settings-page.ts';
import type { CompositeWorld } from './world.ts';

export interface GameHillsHost {
  game: Pick<GameState, 'worldPkg' | 'scenery' | 'seats' | 'races'>;
  scene: Scene;
  world: CompositeWorld;
  /** Says something to one person. */
  say(seat: Seat, text: string): void;
  /** The same, for a few seconds only (its own setting). */
  sayShort(seat: Seat, text: string): void;
  /** The strength in the settings (index in `HILL_STRENGTHS`), and how it is saved there. */
  strength(): number;
  saveStrength(strength: number): void;
  /** The visit sets the strength: a key changes it only for now, and nothing is saved. */
  strengthPinned(): boolean;
  /** A saved picture is open: the hills of now are not in it. */
  pictureOpen(): boolean;
  /** The button of an action on this person's gamepad, '' for a keyboard. */
  padButton(seat: Seat, id: 'jump-hill' | 'hill-strength'): string;
  /** The frame rate is measured: every run has the same picture. */
  measuring(): boolean;
}

/** The hills are laid on the ground again this often, s: it gets finer as the map loads. */
const AGAIN = 2;
/** What is solid around a hill is felt for with circles of this radius, m, this far apart. */
const FEELER = 0.9;
/** The decks of bridges up to this high over a hill leave no room for a jump, m. */
const HEADROOM = 18;
/** A roof is looked for so far over and under the middle of a hill, m: its edge on the steepest one. */
const AROUND = 4;

export function makeGameHills({ game, scene, world, say, sayShort, strength, saveStrength, strengthPinned, pictureOpen, padButton, measuring }: GameHillsHost) {
  const walls = world.subset((name) => name === 'house' || name.startsWith('buildings/'));
  const meshes = new HillMeshes(scene);
  const [low, high] = [new Vector3(), new Vector3()];
  let laidAt = -Infinity;
  let people = 1;

  /** Somebody's vehicles: they know the roads and what is solid. */
  const anyDriving = (): Driving | undefined => game.seats.find((s) => s.driving)?.driving;
  const terrain = (x: number, z: number) => game.scenery?.terrainHeightAt(x, z);

  // (not `Driving.roofs`: that one asks whether its own vehicle is in a garage, and here anybody's may answer)
  const roofAt = (x: number, z: number, nearY: number) => anyDriving()?.world.roofs?.groundAt(x, z, nearY + AROUND, 2 * AROUND);

  /** Whether something solid is at (x, z), over the ground or the roof there; a hole in the roof is no place either. */
  function solid(d: Driving, x: number, z: number, nearY: number, roof: boolean): boolean {
    const y = roof ? roofAt(x, z, nearY) : (d.bareGroundAt(x, z, nearY) ?? nearY);
    if (y === undefined) return true;
    high.set(x, y + 2, z);
    low.set(x, y + 0.3 + FEELER, z);
    const { obstacles, barriers, roads } = d.world;
    return !!(obstacles.pushOut(low, high, FEELER) ?? barriers?.push(x, y, z, FEELER, 0, 0) ?? roads.railPush(x, y, z, FEELER) ?? d.extraWalls?.(x, y, z, FEELER)) || d.extraGround?.(x, z, y) !== undefined;
  }

  const map: HillMap = {
    groundAt: (x, z, nearY) => anyDriving()?.bareGroundAt(x, z, nearY),
    get roofs() {
      return anyDriving()?.world.roofs;
    },
    loadedAt: (x, z) => !game.worldPkg || game.worldPkg.drivableAt(x, z).ok,
    underground(x, y, z) {
      const w = anyDriving()?.world;
      return !!w && (!!w.underground?.holds(x, y + 0.5, z) || !!w.roads.tunnelAt(x, z, y + 0.3, terrain(x, z)));
    },
    waterAt(x, y, z) {
      // (not on a bridge over it)
      const ground = terrain(x, z);
      return ground !== undefined && Math.abs(ground - y) < 1 && !!game.worldPkg?.waterAt(x, z, 0.4);
    },
    blocked(x, y, z, radius, roof) {
      const d = anyDriving();
      if (!d) return true;
      for (let r = 0; r <= radius - FEELER + 1e-9; r += (radius - FEELER) / 2) {
        const n = r ? Math.ceil((2 * Math.PI * r) / (FEELER * 1.7)) : 1;
        for (let i = 0; i < n; i++) if (solid(d, x + r * Math.cos((2 * Math.PI * i) / n), z + r * Math.sin((2 * Math.PI * i) / n), y, roof)) return true;
      }
      let under = false;
      d.world.roads.forEachNear(x, z, radius, (s) => {
        if (under || !s.carried) return;
        const at = RoadNetwork.project(s, x, z);
        const over = d.world.roads.heightOn(s, at.t) - y;
        under = at.distance < s.half + radius && over > 1.5 && over < HEADROOM;
      });
      return under;
    },
    hidden(from, to, ground) {
      if (ground)
        for (let k = 0.2; k < 0.95; k += 0.15) {
          const h = terrain(from.x + (to.x - from.x) * k, from.z + (to.z - from.z) * k);
          // (in a tunnel the mountain is over the eye)
          if (h !== undefined && h > from.y + (to.y - from.y) * k + 0.3 && h < from.y + 30) return true;
        }
      return walls.blocks(low.set(from.x, from.y, from.z), high.set(to.x, to.y, to.z));
    },
  };
  const hills = new JumpHills(map);
  /** What the other players of the split screen chose with their key; until then they have the strength in the settings, as the first one. */
  const own = new WeakMap<Seat, number>();
  const strengthOf = (seat: Seat): number => own.get(seat) ?? strength();
  const saysStrength = (seat: Seat) => sayShort(seat, t('game.hill.strength', { number: strengthOf(seat) + 1, name: optionChoices('hillStrength')![strengthOf(seat)]! }));
  const useStrengths = () => {
    for (const seat of game.seats) hills.strengthen(seat, HILL_STRENGTHS[strengthOf(seat)]!);
  };
  /** Where the picture of `hill` lies at (x, z); beside the edge of its roof as on the other side of the hill, turned over: the roof goes on there in thought. */
  function laidOn(hill: JumpHill, x: number, z: number): number | undefined {
    if (!hill.roof) return map.groundAt(x, z, hill.y);
    const here = roofAt(x, z, hill.y);
    if (here !== undefined) return here;
    const there = roofAt(2 * hill.x - x, 2 * hill.z - z, hill.y);
    return there === undefined ? undefined : 2 * hill.y - there;
  }
  const eye = new Vector3();
  const look = new Vector3();

  return {
    /** What the vehicles drive on (`Driving.hills`). */
    list: hills.list,

    /** The key of `seat`. It does nothing out of a vehicle, and in a race. */
    press(seat: Seat): void {
      const { driving: d, camera } = seat;
      if (!d?.active || game.races?.racing || game.races?.raceRules) return;
      camera.updateWorldMatrix(true, false);
      camera.getWorldPosition(eye);
      camera.getWorldDirection(look);
      const v = d.vehicle;
      const { x, y, z } = v.position;
      const did = hills.press(
        seat,
        { x: eye.x, y: eye.y, z: eye.z, yaw: Math.atan2(-look.x, -look.z) },
        { x, y, z, yaw: v.yaw, vx: v.vx, vz: v.vz, underground: v.level === 'tunnel' || map.underground(x, y, z), roof: v.roof.height },
        game.seats.filter((s) => s !== seat && s.driving?.placed).map((s) => s.driving!.vehicle.position),
        HILL_STRENGTHS[strengthOf(seat)]!,
      );
      if (did === 'placed') saysStrength(seat);
      else if (did !== 'removed') say(seat, t(`game.hill.${did}`));
    },

    /** The key for the next strength of `seat`; after the strongest comes the weakest. As the other key, only in a vehicle and not in a race. */
    nextStrength(seat: Seat): void {
      if (!seat.driving?.active || game.races?.racing || game.races?.raceRules) return;
      const next = (strengthOf(seat) + 1) % HILL_STRENGTHS.length;
      if (seat === game.seats[0] && !strengthPinned()) saveStrength(next);
      else own.set(seat, next);
      saysStrength(seat);
    },

    /** Per frame; `now`: the time of the world, s. */
    update(now: number): void {
      // the split screen begins: its players got no hint when they got in, and only the keys stand in its dialog in full
      if (people !== game.seats.length) {
        people = game.seats.length;
        // (the hill of who left goes at once)
        laidAt = -Infinity;
        if (people > 1)
          for (const seat of game.seats) {
            const [hill, strong] = [padButton(seat, 'jump-hill'), padButton(seat, 'hill-strength')];
            const text = [hill && t('game.drive.hint.hill', { keys: hill }), strong && t('game.drive.hint.hillStrength', { keys: strong })].filter(Boolean).join(' · ');
            if (text) say(seat, text);
          }
      }
      if (hills.list.length && (game.races?.racing || game.races?.raceRules || measuring())) hills.clear();
      // (from the key or the settings: a hill that stands follows)
      if (hills.list.length) useStrengths();
      const again = !!hills.list.length && Math.abs(now - laidAt) > AGAIN;
      if (again) {
        laidAt = now;
        hills.settle(game.seats);
      }
      meshes.update(pictureOpen() ? [] : hills.list, now, again, laidOn);
    },

    dispose(): void {
      hills.clear();
      meshes.dispose();
    },
  };
}
export type GameHills = ReturnType<typeof makeGameHills>;
