/** A vehicle waits for the map data under it, and a panel says why (data-wait.ts). */
import type { Vector3 } from 'three';
import { DataWaitPanel } from './data-wait.ts';
import type { GameOptions } from './game-options.ts';
import type { Seat } from './game-seat.ts';
import type { GameState } from './game-state.ts';
import type { DriveData } from './world-package.ts';

export interface GameDataWaitHost {
  options: Pick<GameOptions, 'source' | 'dataMessage'>;
  container: HTMLElement;
  game: Pick<GameState, 'worldPkg' | 'scenery' | 'seats' | 'races'>;
  signal: AbortSignal;
  /** Whether a teleport of its own holds this seat (split-jump.ts): its screen says so. */
  jumps(seat: Seat): boolean;
}

export function makeGameDataWait({ options, container, game, signal, jumps }: GameDataWaitHost) {
  /** A block that is being opened is named to a driver within this distance of it, m. */
  const JOINING_NEAR = 1000;
  const askAgain = () => {
    options.source?.retry?.();
    game.worldPkg?.retryFailed();
  };
  const dataWait = new DataWaitPanel(container, options.dataMessage, askAgain, signal);
  window.addEventListener('online', askAgain, { signal });
  /** Whose vehicle waited since the obstacles around it were last placed for it. */
  const waited = new WeakSet<Seat>();

  /**
   * Says of each vehicle whether it must wait (`Seat.dataHold`): the terrain or the roads under it are not loaded yet,
   * or at the start of a race the ramp of a garage there is not built yet (garages.ts `awaited`).
   * It then stands still where it is (never falls through the ground) while the others drive on, and after a moment a
   * panel says why (data-wait.ts; failed files are tried again by themselves). The panel is about the first one that
   * waits, else about the first seat.
   */
  function waitForData(now: number, active: boolean): void {
    const { seats, worldPkg } = game;
    let told: DriveData | undefined;
    let at: Vector3 | undefined;
    for (let i = 0; i < seats.length; i++) {
      const seat = seats[i]!;
      const v = active && seat.driving?.active && worldPkg ? seat.driving.vehicle.position : undefined;
      const state = v && worldPkg!.drivableAt(v.x, v.z, i);
      if (state?.ok && game.races?.onLine(seat.driving!) && worldPkg!.garages?.awaited(v!.x, v!.y, v!.z, now)) state.ok = false;
      seat.dataHold = !!state && !state.ok;
      if (jumps(seat)) {
        waited.add(seat);
        continue;
      }
      if (!state || (told && !(told.ok && !state.ok))) continue;
      told = state;
      at = v;
    }
    const block = at && told!.ok && game.scenery ? options.source?.joining?.(game.scenery.origin.e0 + at.x, game.scenery.origin.n0 - at.z, JOINING_NEAR) : undefined;
    dataWait.update(now, told && { waiting: !told.ok, online: navigator.onLine, networkErrors: told.networkErrors, reason: told.reason, lost: told.lost, block });
    for (let i = 0; i < seats.length; i++) {
      const seat = seats[i]!;
      if (seat.dataHold || jumps(seat)) waited.add(seat);
      else if (active && seat.driving?.active && worldPkg && waited.delete(seat)) {
        // what stands there is placed before the vehicle drives on
        const v = seat.driving.vehicle.position;
        worldPkg.placeObstacles(v.x, v.z, i);
        // (the races are the first seat's)
        if (i === 0) game.races?.dataReady();
      }
    }
  }

  return waitForData;
}
