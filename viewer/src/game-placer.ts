/**
 * What the tools need that put something into the world by hand (house-placer.ts): the ray through a point of the
 * window, a place in front of the player, the view and the controls. The house and the objects of plugins use them.
 */
import { Raycaster, Vector2, type PerspectiveCamera, type WebGLRenderer } from 'three';
import { keyChips, padChips } from './bindings.ts';
import type { GameSettings } from './game-settings.ts';
import type { GameState } from './game-state.ts';
import type { GamepadInput } from './gamepad.ts';
import type { HousePlacerHost } from './house-placer.ts';
import type { Hud } from './hud.ts';
import type { DesktopInput } from './input.ts';
import { lv95Of } from './location.ts';

export interface GamePlacerHost {
  /** The element of the 3D view. */
  app: HTMLElement;
  container: HTMLElement;
  game: Pick<GameState, 'worldPkg' | 'walker' | 'driving'>;
  renderer: WebGLRenderer;
  camera: PerspectiveCamera;
  desktop: DesktopInput;
  gamepad: GamepadInput;
  hud: Hud;
  prefs: GameSettings;
  /** Key names of the keyboard layout, where the browser tells them. */
  keyLayout(): ReadonlyMap<string, string> | undefined;
  /** Whether something (the map, a page, a dialog) is over the view and takes the keys. */
  viewCovered(): boolean;
  askConfirm(question: string, onYes: () => void): void;
}

export function makeGamePlacer(host: GamePlacerHost) {
  const { app, container, game, renderer, camera, desktop, gamepad, hud, prefs, keyLayout, viewCovered, askConfirm } = host;

  /** The ray through a point of the window (CSS pixels). */
  function rayAt(x: number, y: number): Raycaster {
    const rect = renderer.domElement.getBoundingClientRect();
    const ray = new Raycaster();
    ray.setFromCamera(new Vector2(((x - rect.left) / rect.width) * 2 - 1, -((y - rect.top) / rect.height) * 2 + 1), camera);
    return ray;
  }

  /** A point (LV95) in front of the player, clear of something that reaches `reach` m; the view looks at it. */
  function aheadOf(reach: number): { e: number; n: number } {
    // from high up further ahead, so that the ground there is in view
    const p = game.driving?.active ? game.driving.vehicle.position : game.walker!.position;
    const { yaw } = game.driving?.active ? game.driving.vehicle : desktop;
    const high = Math.max(0, p.y - (game.worldPkg!.terrainHeightAt(p.x, p.z) ?? p.y));
    const far = Math.max(reach + 8, high);
    desktop.pitch = -Math.atan2(high, far);
    return lv95Of(game.worldPkg!.origin, p.x - Math.sin(yaw) * far, p.z - Math.cos(yaw) * far);
  }

  /** What the tool needs of the view and the controls, whatever it places. */
  function placerView(): Pick<HousePlacerHost, 'parent' | 'view' | 'camera' | 'held' | 'keys' | 'pad' | 'padActive' | 'covered' | 'confirm' | 'note'> {
    return {
      parent: container,
      view: app,
      camera: () => ({ yaw: desktop.yaw, pitch: desktop.pitch, pixel: (2 * Math.tan((camera.fov * Math.PI) / 360)) / renderer.domElement.clientHeight }),
      held() {
        const pad = gamepad.intent.place;
        return {
          forward: desktop.value('place-forward') + (pad?.forward ?? 0),
          side: desktop.value('place-side') + (pad?.side ?? 0),
          turn: desktop.value('place-turn') + (pad?.turn ?? 0),
          raise: desktop.value('place-raise') + (pad?.raise ?? 0),
          fine: desktop.held('place-fine') || !!pad?.fine,
        };
      },
      // the first keys of an action are enough here (the settings list them all)
      keys: (id) => keyChips(prefs.settings.bindings, id, keyLayout())[0]?.join(' ') ?? '',
      pad: (id) => padChips(prefs.settings.bindings, id),
      padActive: () => gamepad.active,
      covered: viewCovered,
      confirm: askConfirm,
      note: (text) => hud.setNote(text),
    };
  }

  return { rayAt, aheadOf, placerView };
}

export type GamePlacer = ReturnType<typeof makeGamePlacer>;
