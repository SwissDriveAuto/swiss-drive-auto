/** The last place (last-place.ts): the player's place is saved while they play, and the next visit puts them back there. */
import type { Group, WebGLRenderer } from 'three';
import type { Benchmark } from './benchmark-run.ts';
import type { ActionId } from './bindings.ts';
import type { GamePause } from './game-pause.ts';
import { chosenVehicle, type GameSettings, type makeGameSettings } from './game-settings.ts';
import type { GameState } from './game-state.ts';
import type { GameTeleport } from './game-teleport.ts';
import type { DesktopInput } from './input.ts';
import { LastPlaceSaver, type LastPlace, type LastPlaceStore } from './last-place.ts';
import { t } from './locale.ts';
import { yawOf } from './location.ts';
import { VEHICLE_CHOICES } from './settings.ts';
import type { TouchControls } from './touch-controls.ts';

/** A player who comes back to their last place waits at most this long for the ground there, ms; then they start in the air over it. */
const PLACE_WAIT_MS = 30_000;

export interface GameLastPlaceHost {
  /** Where the place is kept; undefined: nowhere. */
  store: LastPlaceStore | undefined;
  game: Pick<GameState, 'loaded' | 'worldPkg' | 'walker' | 'driving' | 'races' | 'designer' | 'ride' | 'seats'>;
  signal: AbortSignal;
  renderer: WebGLRenderer;
  /** At the feet of the player. */
  rig: Group;
  desktop: DesktopInput;
  touch: TouchControls;
  prefs: GameSettings;
  applied: Pick<ReturnType<typeof makeGameSettings>, 'applySettings'>;
  jumps: GameTeleport;
  bench: Pick<Benchmark, 'running'>;
  pause: Pick<GamePause, 'on'>;
  /** The key of an action for a note: the sign on a touch screen, else the key. */
  keys(id: ActionId): string;
  /** A key hint that shows up on its own: only with all notes on. */
  showHint(text: string): void;
  playerPosition(): { x: number; y: number; z: number; yaw: number } | undefined;
  /** Whether (x, z) lies over the house's lowest level outline. */
  overHouse(x: number, z: number): boolean;
  /** Whether the house or an object is placed by hand now. */
  placing(): boolean;
  /** Throws when the game was disposed of meanwhile. */
  alive(): void;
  /** Gets in or out; `back`: in, where the vehicle stood on an earlier visit. */
  toggleDriving(back: { x: number; y: number; z: number; yaw: number }): Promise<void>;
}

export function makeGameLastPlace(host: GameLastPlaceHost) {
  const { store, game, signal, renderer, rig, desktop, touch, prefs, applied, jumps, bench, pause, keys, showHint, playerPosition, overHouse, placing, alive, toggleDriving } = host;
  const { applySettings } = applied;

  /** Puts the player back where an earlier visit ended: (x, z) in the world, at the level of the saved height. */
  async function placeBack(last: LastPlace, x: number, z: number): Promise<void> {
    const w = game.worldPkg!;
    const yaw = yawOf(last.heading);
    jumps.put(x, last.y, z, yaw);
    desktop.pitch = (last.pitch * Math.PI) / 180;
    if (last.mode === 'fly') return;
    // what the player stands on: the finest ground, the bridges and the tunnels
    const ready = () => w.readyAt(x, z, true) && w.drivableAt(x, z).ok;
    for (const until = performance.now() + PLACE_WAIT_MS; !ready() && performance.now() < until; ) await new Promise((r) => setTimeout(r, 50));
    alive();
    const ground = w.terrainHeightAt(x, z);
    // (nothing to stand on: the player stays in the air there)
    if (ground === undefined || !ready()) return;
    if (last.mode !== 'walk') {
      const vehicle = VEHICLE_CHOICES.indexOf(last.mode);
      if (prefs.settings.options.vehicle !== vehicle) applySettings({ ...prefs.settings, options: { ...prefs.settings.options, vehicle } });
      return toggleDriving({ x, y: last.y, z, yaw });
    }
    game.walker!.fly = false;
    game.walker!.teleport(x, last.y, z);
    // the floor there moved: the tunnel at about that height, else the ground (nobody stands on a bridge on foot: its deck carries vehicles only)
    if (!game.walker!.onGround) game.walker!.teleport(x, (w.network.tunnelAt(x, z, last.y, ground, 3)?.deck ?? ground) + 0.05, z);
    rig.position.copy(game.walker!.position);
    showHint(touch.inUse ? t('game.touch.hint.foot') : t('game.hint.onFoot', { fly: keys('fly'), drive: keys('drive') }));
  }

  /** The place of the player now, if they can start there again: undefined in a race, on a train, in an editor, falling, or while the map there loads. */
  function goodPlace(): LastPlace | undefined {
    const w = game.worldPkg;
    const p = playerPosition();
    if (!w || !game.walker || !p || !game.loaded || renderer.xr.isPresenting) return undefined;
    if (game.races?.racing || game.ride || bench.running || jumps.hold || jumps.teleporter?.holding || game.designer?.on || placing()) return undefined;
    if (w.outside(p.x, p.z, 0) || !w.drivableAt(p.x, p.z).ok) return undefined;
    const d = game.driving?.active ? game.driving : undefined;
    if (d ? !d.vehicle.grounded || (d.kind === 'bike' && !!d.bike.crash) : !game.walker.fly && !game.walker.onGround) return undefined;
    // under the ground, and neither in a tunnel nor in the cellar
    const ground = w.terrainHeightAt(p.x, p.z);
    if (ground !== undefined && p.y < ground - 3 && !w.network.tubeAt(p.x, p.z, p.y + 0.5) && !overHouse(p.x, p.z)) return undefined;
    const { origin } = w;
    const degrees = (rad: number) => (rad * 180) / Math.PI;
    // (the vehicle of a race or of the split screen is not the one that the player chose for playing alone)
    return { e: origin.e0 + p.x, n: origin.n0 - p.z, y: p.y, heading: ((degrees(-p.yaw) % 360) + 360) % 360, pitch: d ? 0 : degrees(desktop.pitch), mode: d ? (game.races?.run || game.seats.length > 1 ? chosenVehicle(prefs.options()) : d.kind) : game.walker.fly ? 'fly' : 'walk' };
  }

  /** Not at every frame; and when the page is hidden, closed or loaded again. */
  const SAVE_PLACE_MS = 2000;
  const placeSaver = store && new LastPlaceSaver(store);
  let placeSaved = -Infinity;
  function savePlace(): void {
    // (saved when the pause began; the view is that of the free camera)
    if (pause.on) return;
    const place = placeSaver && goodPlace();
    if (!place) return;
    placeSaved = performance.now();
    placeSaver.save(place);
  }
  if (placeSaver) {
    window.addEventListener('pagehide', savePlace, { signal });
    document.addEventListener('visibilitychange', () => document.hidden && savePlace(), { signal });
  }

  /** After each frame: saves the place from time to time. */
  function update(): void {
    if (placeSaver && performance.now() - placeSaved > SAVE_PLACE_MS) savePlace();
  }

  return { placeBack, update, save: savePlace };
}
