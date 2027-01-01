/**
 * Flying on the split screen: each person changes between their vehicle and the air at any time, and the others notice
 * nothing. The vehicle stays where it was left, in sight and at rest (in a jump it lands first). Who comes back gets it on
 * the road below, as one player who gets in from the air. Nobody walks: near the ground they still fly.
 */
import { actionOwner, type Action } from './bindings.ts';
import { flyingSpeed, lookAndWish } from './fly-move.ts';
import { othersVehicles, seatFlies, type Seat } from './game-seat.ts';
import type { GameState } from './game-state.ts';

/** Where the flight starts, seen from the vehicle, m, and how far down it looks, rad. */
const START = { behind: 7, above: 3, pitch: -0.2 } as const;

export interface SplitFlyHost {
  game: Pick<GameState, 'seats' | 'worldPkg' | 'scenery' | 'races'>;
  /** The eyes above the feet, m. */
  eyeHeight: number;
  /** The speed of the settings, m/s. */
  flySpeed(): number;
  /** Whether the speed of a train shows to who goes with it. */
  trainSpeed(): boolean;
  /** From the train that somebody goes with into the air. */
  leaveTrain(seat: Seat): void;
  /** Says something in the part of the person. */
  say(seat: Seat, text: string): void;
}

/** What somebody in the air reads: m/s (undefined: hidden), and metres above the ground. */
export interface Flight {
  speed: number | undefined;
  height: number;
}

/** Puts `seat` into the air behind and above somebody at (x, y, z), looking where they look. */
export function hoverBehind(seat: Seat, { x, y, z }: { x: number; y: number; z: number }, yaw: number): void {
  const { walker, desktop } = seat;
  seat.ride = undefined;
  walker!.fly = true;
  walker!.velocityY = 0;
  walker!.position.set(x + Math.sin(yaw) * START.behind, y + START.above, z + Math.cos(yaw) * START.behind);
  desktop.yaw = yaw;
  desktop.pitch = START.pitch;
}

export type SplitFly = ReturnType<typeof makeSplitFly>;

export function makeSplitFly({ game, eyeHeight, flySpeed, trainSpeed, leaveTrain, say }: SplitFlyHost) {
  /** Whose empty vehicle does not stand yet. */
  const settling = new Set<Seat>();
  const speeds = new WeakMap<Seat, number>();

  /** Whether people may fly now. In a race of several nobody does: this is the only place that says so. */
  const mayFly = (): boolean => game.seats.length > 1 && !game.races?.racing;

  function takeOff(seat: Seat): void {
    const d = seat.driving!;
    d.park();
    settling.add(seat);
    hoverBehind(seat, d.vehicle.position, d.vehicle.yaw);
    speeds.set(seat, 0);
    if (seat.driveHud) seat.driveHud.visible = false;
  }

  /** Back into the vehicle; with no road near they fly on, and it returns why. */
  function comeBack(seat: Seat): string | undefined {
    const { desktop, walker, driving, driveHud } = seat;
    const why = driving!.enter(walker!, desktop.yaw, undefined, { pitch: desktop.pitch, others: othersVehicles(game.seats, seat) });
    if (why) return why;
    seat.ride = undefined;
    settling.delete(seat);
    desktop.yaw = desktop.pitch = 0;
    seat.keyLean = 0;
    if (driveHud) driveHud.visible = true;
    return undefined;
  }

  /** From the vehicle into the air, or back. */
  function change(seat: Seat): void {
    if (!mayFly() || !seat.driving || !seat.walker) return;
    if (seat.ride) return leaveTrain(seat);
    if (seat.driving.active) takeOff(seat);
    else {
      const why = comeBack(seat);
      if (why) say(seat, why);
    }
  }

  return {
    change,
    /** Everybody back into their vehicle (a race begins); returns the place of who has no road near, undefined: all drive. */
    landAll(): number | undefined {
      const away = game.seats.findIndex((s) => seatFlies(s) && comeBack(s));
      return away < 0 ? undefined : away;
    },
    /** An action of `seat` on the split screen; true when it was about flying, or nothing for who flies. */
    action(seat: Seat, a: Action, source?: 'pad'): boolean {
      if (game.seats.length < 2) return false;
      if (a === 'drive' || a === 'fly') {
        // (on a gamepad another button changes, split-maps.ts: these start a race and put the vehicle back)
        if (source !== 'pad') change(seat);
        return true;
      }
      // (the button that changes, split-maps.ts, is the one of the graphics quality for one player)
      if (a === 'quality' && source === 'pad') return true;
      // (the house has buttons of the gamepad in the air)
      return seatFlies(seat) && (actionOwner(a) === 'seat' || (source === 'pad' && !actionOwner(a)));
    },
    /** Per frame: the empty vehicles come to rest. */
    update(dt: number): void {
      for (const s of settling) {
        const d = s.driving;
        const i = game.seats.indexOf(s);
        if (!d || d.active || i < 0) settling.delete(s);
        else {
          const { x, z } = d.vehicle.position;
          // (it does not fall through ground that is not there)
          if ((!game.worldPkg || game.worldPkg.drivableAt(x, z, i).ok) && d.settle(dt)) settling.delete(s);
        }
      }
    },
    /** A frame of somebody in the air; `hold`: they look at their map, or a teleport takes them. */
    fly(seat: Seat, dt: number, hold: boolean): void {
      const { rig, camera, desktop, padIntent } = seat;
      const w = seat.walker!;
      const { x, y, z } = w.position;
      if (hold) {
        rig.rotation.y = desktop.yaw;
        camera.rotation.set(desktop.pitch, 0, 0);
      } else {
        const [[dx, dz], dy] = lookAndWish(seat, dt, flyingSpeed(flySpeed(), desktop.held('run') || padIntent.fast), true);
        w.step(dt, dx, dz, dy);
      }
      camera.position.y = eyeHeight;
      rig.position.copy(w.position);
      const now = dt > 0 ? Math.hypot(w.position.x - x, w.position.y - y, w.position.z - z) / dt : 0;
      const before = speeds.get(seat) ?? 0;
      speeds.set(seat, before + (now - before) * (1 - Math.exp(-dt / 0.15)));
    },
    /** What `seat` reads in the air; undefined: they drive. */
    flight(seat: Seat): Flight | undefined {
      if (!seatFlies(seat)) return undefined;
      const { x, y, z } = seat.walker!.position;
      const ground = game.scenery?.terrainHeightAt(x, z);
      return { speed: seat.ride ? (trainSpeed() ? Math.abs(seat.ride.train.v) : undefined) : (speeds.get(seat) ?? 0), height: ground === undefined ? 0 : Math.max(0, y - ground) };
    },
  };
}
