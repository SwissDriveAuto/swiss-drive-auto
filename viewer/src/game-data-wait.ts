/** A vehicle waits for the map data under it, and a panel says why (data-wait.ts). */
import { DataWaitPanel } from './data-wait.ts';
import type { GameOptions } from './game-options.ts';
import type { GameState } from './game-state.ts';

export interface GameDataWaitHost {
  options: Pick<GameOptions, 'source' | 'dataMessage'>;
  container: HTMLElement;
  game: Pick<GameState, 'worldPkg' | 'scenery' | 'driving' | 'races'>;
  signal: AbortSignal;
}

export function makeGameDataWait({ options, container, game, signal }: GameDataWaitHost) {
  /** A block that is being opened is named to a driver within this distance of it, m. */
  const JOINING_NEAR = 1000;
  const askAgain = () => {
    options.source?.retry?.();
    game.worldPkg?.retryFailed();
  };
  const dataWait = new DataWaitPanel(container, options.dataMessage, askAgain, signal);
  window.addEventListener('online', askAgain, { signal });
  /** The vehicle waited since the obstacles around it were last placed for it. */
  let dataWaited = false;

  /**
   * Whether the vehicle must wait: the terrain or the roads under it are not loaded yet. It then stands still where it
   * is (never falls through the ground), and after a moment a panel says why (data-wait.ts; failed files are tried
   * again by themselves).
   */
  function waitForData(now: number, active: boolean): boolean {
    const v = active && game.driving?.active && game.worldPkg ? game.driving.vehicle.position : undefined;
    const state = v && game.worldPkg!.drivableAt(v.x, v.z);
    const block = v && state!.ok && game.scenery ? options.source?.joining?.(game.scenery.origin.e0 + v.x, game.scenery.origin.n0 - v.z, JOINING_NEAR) : undefined;
    dataWait.update(now, state && { waiting: !state.ok, online: navigator.onLine, networkErrors: state.networkErrors, reason: state.reason, lost: state.lost, block });
    if (state && !state.ok) return (dataWaited = true);
    if (v && dataWaited) {
      // what stands there is placed before the vehicle drives on
      dataWaited = false;
      game.worldPkg!.placeObstacles(v.x, v.z);
      game.races?.dataReady();
    }
    return false;
  }

  return waitForData;
}
