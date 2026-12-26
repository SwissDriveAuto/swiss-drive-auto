/** Where the player is, for the displays and the other areas: the position, the height, and the compass and the minimap while flying. */
import { Vector3, type WebGLRenderer } from 'three';
import type { Compass } from './compass.ts';
import type { Seat } from './game-seat.ts';
import type { GameState } from './game-state.ts';
import type { Hud } from './hud.ts';
import type { DesktopInput } from './input.ts';
import { t } from './locale.ts';
import { positionText } from './location.ts';
import type { Minimap, MinimapLayers } from './minimap.ts';
import type { Options } from './settings.ts';

/** Metres from the player to the edge of the minimap while flying (zoomed out: the road lines are loaded 1.5 km around). */
export const FLY_MAP_RANGE = 1200;

export interface GameDisplaysHost {
  game: Pick<GameState, 'scenery' | 'seats' | 'walker' | 'driving' | 'nav' | 'races'>;
  renderer: WebGLRenderer;
  /** The eyes above the feet, m. */
  eyeHeight: number;
  desktop: DesktopInput;
  hud: Hud;
  compass: Compass;
  minimap: Minimap;
  /** The pause: the view is that of its free camera. */
  paused(): boolean;
}

export function makeGameDisplays(host: GameDisplaysHost) {
  const { game, renderer, eyeHeight, desktop, hud, compass, minimap, paused: inPause } = host;
  const camPos = new Vector3();

  /** Where the player is: the car while driving, else the walker. */
  /** The roads for the minimap while flying (the driving roads, loaded once asked for). */
  let flyRoads: MinimapLayers['roads'] | 'loading' | undefined;
  let lastFlyMap = 0;

  /** The compass and the zoomed-out minimap while flying (the minimap while driving is the driving HUD's). */
  function updateFlyingHud(o: Options, time: number, paused: boolean): void {
    // (a split screen has displays of its own)
    const flying = game.seats.length === 1 && !!game.walker?.fly && !game.driving?.active && !renderer.xr.isPresenting && !paused;
    compass.visible = flying && o.compass;
    if (flying && o.compass) compass.draw(desktop.yaw);
    if (game.driving?.active) return;
    const map = flying && o.minimap && !!game.scenery;
    minimap.visible = map;
    if (!map || time - lastFlyMap < 100) return;
    lastFlyMap = time;
    if (flyRoads === undefined && game.scenery) {
      flyRoads = 'loading';
      void game.scenery.driveRoads().then((dr) => (flyRoads = typeof dr === 'string' ? undefined : dr.roads), () => (flyRoads = undefined));
    }
    const p = game.walker!.position;
    minimap.draw(
      { x: p.x, z: p.z, yaw: desktop.yaw, range: FLY_MAP_RANGE },
      { ...(typeof flyRoads === 'object' ? { roads: flyRoads } : {}), ...(game.nav?.minimapRoute ? { route: game.nav.minimapRoute } : {}), starts: game.races?.hud().starts ?? [] },
      time / 1000,
    );
  }

  function playerPosition(): { x: number; y: number; z: number; yaw: number } | undefined {
    const { view } = game.seats[0];
    const car = !view && game.driving?.active ? game.driving.vehicle : undefined;
    const p = view?.position ?? car?.position ?? game.walker?.position;
    return p && { x: p.x, y: p.y, z: p.z, yaw: car ? car.yaw : desktop.yaw };
  }

  // the copy icons after the coordinates: the position with a link that opens the viewer there
  hud.copyText = () => {
    const p = playerPosition();
    if (!p || !game.scenery) return t('game.stats.noPosition');
    return positionText(game.scenery.origin, { ...p, aboveGround: heightToCopy() });
  };

  /** The height above the ground in a copied link: the player's own over the terrain, as the start and the teleport read it. */
  function heightToCopy(): number {
    const p = playerPosition();
    if (!p || !game.walker?.fly || game.driving?.active) return 5;
    const g = game.scenery?.terrainHeightAt(p.x, p.z);
    return g === undefined ? heightAboveGround(game.seats[0]) : p.y - g;
  }

  /** Camera height above the ground, for how far the sun shadows reach: near the ground on foot and driving; flying, over the lowest ground of the chunk below (cheap, no terrain query). */
  function heightAboveGround({ camera, walker, view }: Seat): number {
    const flying = view ? view.mode === 'fly' : !!walker?.fly;
    if (!game.scenery || !(flying || inPause())) return 0;
    camera.getWorldPosition(camPos);
    // the free camera beside a vehicle or a walker: the ground right below it, so that shadows and haze start as they were
    if (!flying) return Math.max(0, camPos.y - (game.scenery.terrainHeightAt(camPos.x, camPos.z) ?? camPos.y) - eyeHeight);
    const g = game.scenery.groundBelow(camPos.x, camPos.z);
    return g !== undefined ? camPos.y - g : 0;
  }

  function navPlayer(): { x: number; z: number; yaw: number } {
    const d = game.driving?.active ? game.driving.vehicle : undefined;
    const p = d?.position ?? game.walker!.position;
    return { x: p.x, z: p.z, yaw: d ? d.yaw : desktop.yaw };
  }

  return { playerPosition, navPlayer, heightToCopy, heightAboveGround, updateFlyingHud };
}
