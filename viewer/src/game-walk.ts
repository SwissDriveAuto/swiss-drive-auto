/**
 * The player on foot, flying and in VR: a frame of moving with the keys, the gamepad or a headset, the walks that the
 * game does itself, and the levels and stairs of the house.
 */
import { Vector3, type Group, type PerspectiveCamera, type WebGLRenderer } from 'three';
import type { Vec2 } from '../../tools/house/types.ts';
import type { makeGameHouse } from './game-house.ts';
import { flyingSpeed, lookAndWish } from './fly-move.ts';
import type { makeGameSettings } from './game-settings.ts';
import type { GameState } from './game-state.ts';
import type { GameTeleport } from './game-teleport.ts';
import type { NO_PAD_INTENT } from './gamepad.ts';
import type { Hud } from './hud.ts';
import type { InputHold } from './input-hold.ts';
import { SnapTurn, type DesktopInput, type XrInput } from './input.ts';
import type { Graphics } from './lighting.ts';
import { t } from './locale.ts';
import { toWorld } from './placement.ts';
import { stairPath } from './spawn.ts';
import { PathFollower } from './walker.ts';

const WALK_SPEED = 1.4;
const RUN_SPEED = 3;
const VR_SPEED = 1.5;

export interface GameWalkHost {
  game: Pick<GameState, 'scenery' | 'walker' | 'driving'>;
  renderer: WebGLRenderer;
  camera: PerspectiveCamera;
  /** At the feet of the player. */
  rig: Group;
  /** The eyes above the feet, m. */
  eyeHeight: number;
  graphics: Graphics;
  desktop: DesktopInput;
  xrInput: XrInput;
  inputHold: InputHold;
  hud: Hud;
  helpEl: HTMLElement;
  applied: Pick<ReturnType<typeof makeGameSettings>, 'flySpeed'>;
  jumps: Pick<GameTeleport, 'put'>;
  houseArea: Pick<ReturnType<typeof makeGameHouse>, 'plan' | 'floors' | 'placement' | 'spawns'>;
  pixelRatio(): number;
  /** What the gamepad and the touch controls want in this frame. */
  padIntent(): typeof NO_PAD_INTENT;
  leaveCar(): void;
  leaveTrain(): void;
}

export function makeGameWalk(host: GameWalkHost) {
  const { game, renderer, camera, rig, eyeHeight, graphics, desktop, xrInput, inputHold, hud, helpEl, applied, jumps, houseArea, pixelRatio, padIntent, leaveCar, leaveTrain } = host;

  let autopilot: { path: PathFollower; resolve: (arrived: boolean) => void; until: number } | undefined;
  const snap = new SnapTurn(30);
  let xrRecentre = false;

  function currentLevelIndex(): number {
    if (!game.walker || !houseArea.plan) return 0;
    const y = game.walker.position.y - houseArea.placement.y + 0.3;
    let best = 0;
    houseArea.floors.forEach((f, i) => {
      const elev = houseArea.plan!.levels.find((l) => l.id === f.level)?.elevation ?? 0;
      const bestElev = houseArea.plan!.levels.find((l) => l.id === houseArea.floors[best]!.level)?.elevation ?? 0;
      if (elev <= y && elev >= bestElev) best = i;
    });
    return best;
  }

  function setLevel(i: number): void {
    const s = houseArea.spawns[i];
    if (!s) return;
    autopilot = undefined;
    // over the map, jumping to a level means landing in the house
    if (game.scenery && game.walker) game.walker.fly = false;
    jumps.put(s.x, s.y, s.z, s.yaw);
    hud.setNote(t('game.level', { name: houseArea.floors[i]!.name }));
  }

  /** Walks the walker along `points` with normal collision; resolves with whether it arrived. */
  function walk(points: Vec2[], speed = 1.2, maxSeconds = 60): Promise<boolean> {
    autopilot?.resolve(false);
    return new Promise((resolve) => {
      autopilot = { path: new PathFollower(points, speed), resolve, until: performance.now() + maxSeconds * 1000 };
    });
  }

  /** Walks the stair that starts (or, going down, ends) on the current level. */
  function walkStairs(): Promise<boolean> {
    if (!houseArea.plan) return Promise.resolve(false);
    const level = houseArea.floors[currentLevelIndex()]!.level;
    const up = (houseArea.plan.stairs ?? []).find((s) => s.fromLevel === level);
    const down = (houseArea.plan.stairs ?? []).find((s) => s.toLevel === level);
    const stair = up ?? down;
    if (!stair) {
      hud.setNote(t('game.stairs.none', { level }));
      return Promise.resolve(false);
    }
    const path = stairPath(stair).map(([x, z]): Vec2 => {
      const p = toWorld(houseArea.placement, x, 0, z);
      return [p.x, p.z];
    });
    if (!up) path.reverse();
    hud.setNote(t(up ? 'game.stairs.up' : 'game.stairs.down', { id: stair.id }));
    return walk([[game.walker!.position.x, game.walker!.position.z], ...path]).then((ok) => {
      const p = game.walker!.position;
      hud.setNote(t(ok ? 'game.stairs.arrived' : 'game.stairs.stuck', { x: p.x.toFixed(2), y: p.y.toFixed(2), z: p.z.toFixed(2) }));
      return ok;
    });
  }

  renderer.xr.addEventListener('sessionstart', () => {
    graphics.setXr(true);
    if (game.driving?.active) leaveCar();
    leaveTrain();
    xrRecentre = true;
    hud.panel.visible = true;
    helpEl.hidden = true;
  });
  renderer.xr.addEventListener('sessionend', () => {
    graphics.setXr(false);
    // after three.js restored the size from before the session: the resolution chosen since
    renderer.setPixelRatio(pixelRatio());
    renderer.setSize(window.innerWidth, window.innerHeight);
    hud.panel.visible = false;
    camera.position.set(0, eyeHeight, 0);
    camera.quaternion.identity();
    rig.rotation.set(0, desktop.yaw, 0);
    if (game.walker) rig.position.copy(game.walker.position);
  });

  const head = new Vector3();
  const look = new Vector3();

  function autopilotWish(dt: number): Vec2 | undefined {
    if (!autopilot || !game.walker) return undefined;
    const wish = autopilot.path.wish(game.walker.position, dt);
    if (autopilot.path.done || performance.now() > autopilot.until) {
      autopilot.resolve(autopilot.path.done);
      autopilot = undefined;
      return [0, 0];
    }
    if (!renderer.xr.isPresenting && Math.hypot(wish[0], wish[1]) > 1e-6) {
      desktop.yaw = Math.atan2(-wish[0], -wish[1]);
      desktop.pitch = 0;
    }
    return wish;
  }

  function updateDesktop(dt: number): void {
    const w = game.walker!;
    rig.rotation.y = desktop.yaw;
    camera.rotation.set(desktop.pitch, 0, 0);
    let wish = autopilotWish(dt);
    let dy = 0;
    if (!wish) {
      const shift = desktop.held('run') || padIntent().fast;
      [wish, dy] = lookAndWish({ rig, camera, desktop, padIntent: padIntent() }, dt, w.fly ? flyingSpeed(applied.flySpeed, shift) : shift ? RUN_SPEED : WALK_SPEED, w.fly);
    }
    w.step(dt, wish[0], wish[1], dy);
    camera.position.y = w.fly ? eyeHeight : w.eyeHeight;
    rig.position.copy(w.position);
  }

  function updateXr(dt: number): void {
    const w = game.walker!;
    const session = renderer.xr.getSession();
    if (!session) return;
    xrInput.update(session, inputHold.held);
    camera.getWorldPosition(head);
    if (xrRecentre) {
      // Put the head (not the play-area centre) on the walker.
      rig.position.x += w.position.x - head.x;
      rig.position.z += w.position.z - head.z;
      rig.position.y = w.position.y;
      xrRecentre = false;
      return;
    }
    camera.getWorldDirection(look);
    look.y = 0;
    if (look.lengthSq() < 1e-6) look.set(0, 0, -1);
    look.normalize();
    const speed = (w.fly ? applied.flySpeed : VR_SPEED) * dt;
    const stick = xrInput.move;
    let wish = autopilotWish(dt) ?? [(look.x * -stick.y + -look.z * stick.x) * speed, (look.z * -stick.y + look.x * stick.x) * speed];
    // Physical steps in the room move the walker too, so walls stop them as well.
    wish = [wish[0] + head.x - w.position.x, wish[1] + head.z - w.position.z];
    w.options.height = Math.min(2.1, Math.max(1.0, camera.position.y + 0.1));
    w.step(dt, wish[0], wish[1]);
    rig.position.x += w.position.x - head.x;
    rig.position.z += w.position.z - head.z;
    rig.position.y = w.position.y;

    const turn = snap.update(xrInput.turn);
    if (turn !== 0) {
      // Rotate the rig about the head, so the view turns in place.
      const ox = rig.position.x - w.position.x;
      const oz = rig.position.z - w.position.z;
      const c = Math.cos(turn);
      const s = Math.sin(turn);
      rig.position.x = w.position.x + ox * c + oz * s;
      rig.position.z = w.position.z - ox * s + oz * c;
      rig.rotation.y += turn;
    }
  }

  /** Name of the house level one is on; over the map only near the house. */
  function levelLabel(p: Vector3): string {
    if (game.scenery && Math.hypot(p.x - houseArea.placement.x, p.z - houseArea.placement.z) > 40) return '';
    return houseArea.floors[currentLevelIndex()]?.name ?? '';
  }

  return {
    currentLevelIndex,
    setLevel,
    walk,
    walkStairs,
    levelLabel,
    updateDesktop,
    updateXr,
    /** Ends a walk that the game does for the player. */
    stopAutopilot() {
      autopilot?.resolve(false);
      autopilot = undefined;
    },
    /** The world stood still for `ms`: that walk may take as much longer. */
    delayAutopilot(ms: number) {
      if (autopilot) autopilot.until += ms;
    },
    /** The next frame in VR puts the head on the walker. */
    recentreXr: () => void (xrRecentre = true),
  };
}
