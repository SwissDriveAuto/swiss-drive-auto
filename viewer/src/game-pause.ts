/**
 * The pause: the world stands still, all panels are hidden, and the player moves a free camera around the vehicle, the
 * train or the place where they stand. "Continue" goes on from exactly the same state.
 *
 * What stands still: while `frame` is true, the frame loop (game-frame.ts) takes no step of the vehicles, the player, the
 * trains and the doors, so there is nothing to put back. What moves by the clock (the wind, the traffic lights, the
 * water, the snow, the ghost, the beacons) gets the time of the world (`time`), which stops for as long. Loading, the
 * fading in of trees and the camera keep the real clock.
 *
 * Several people at the screen: anyone pauses, for all; the free camera has the whole screen, starts from the picture of
 * the one who paused, and all of them can move it and go on.
 *
 * Saving a picture of it is in game-picture.ts.
 */
import type { Scene, WebGLRenderer } from 'three';
import { keyChips, keyValue, padName, padText, type Action, type ActionId } from './bindings.ts';
import { chipsNode } from './controls-help.ts';
import { makeGamePicture, windowSize, type GamePictureHost } from './game-picture.ts';
import type { GameRecipe } from './game-recipe.ts';
import type { GameSettings } from './game-settings.ts';
import type { GameState } from './game-state.ts';
import type { Seat } from './game-seat.ts';
import { BUTTON, type PadIntent } from './gamepad.ts';
import { PICTURE_FORMATS } from './pause-picture.ts';
import type { PictureRecipe } from './picture-recipe.ts';
import type { Hud } from './hud.ts';
import { inputHeld } from './input-hold.ts';
import { t } from './locale.ts';
import type { TouchControls } from './touch-controls.ts';
import { VIEW_ANGLE } from './split-layout.ts';
import { closeButton, titleRow } from './ui-buttons.ts';

/** The game's container has this class during the pause (style.css hides all but the picture and the boxes of the pause). */
export const PAUSED_CLASS = 'game-paused';

/** The free camera: m, radians and degrees (`fov`). */
export const FREE_CAMERA = { nearest: 2.5, farthest: 120, lowest: -1, highest: 40, fovMin: 12, fovMax: 90, clearance: 0.5, vehicleHeight: 1.1, distance: 7.5, pitch: -0.2 } as const;
/** The hint goes away after this long, ms. */
const HINT_MS = 9000;
/** Keyboard and stick turn rates, radians per second. */
const TURN = 1.4;
const PAD_TURN = 2;

interface Point {
  x: number;
  y: number;
  z: number;
}

/** The time of the world, ms: the real one without the pauses. The very same number while there was no pause. */
export class WorldClock {
  private lost = 0;
  private since: number | undefined;

  at(now: number): number {
    return (this.since ?? now) - this.lost;
  }

  get stopped(): boolean {
    return this.since !== undefined;
  }

  stop(now: number): void {
    this.since ??= now;
  }

  /** Goes on; returns how long it stood, ms. */
  go(now: number): number {
    const stood = this.since === undefined ? 0 : now - this.since;
    this.lost += stood;
    this.since = undefined;
    return stood;
  }
}

/** What the free camera must not go through. */
export interface FreeCameraGround {
  /** The ground, or a bridge deck within reach above y; undefined where none is loaded. */
  floor(x: number, z: number, y: number): number | undefined;
  /** The deck and the roof of the tunnel at a point in it. */
  tunnel(x: number, z: number, y: number): { deck: number; roof: number } | undefined;
  /** The nearest place with a map. */
  inside(x: number, z: number): { x: number; z: number };
}

export interface CameraPose extends Point {
  yaw: number;
  pitch: number;
}

/** A camera on a sphere around a point: it looks at the point, also where the ground lifts it. */
export class FreeCamera {
  private readonly centre: Point;
  private readonly nearest: number;
  distance: number;
  /** The point and the camera are moved up by this, m. */
  up = 0;
  /** The angle from top to bottom, degrees, and how far it can be zoomed. */
  fov!: number;
  private zoom!: { min: number; max: number };
  /** Where the camera looks at the start. */
  readonly yaw: number;
  readonly pitch: number;
  /** The camera of an opened picture: it stands exactly here, wherever that is, until the player moves it. */
  private exact: CameraPose | undefined;

  /**
   * From the camera of the game, so that the picture does not jump. `vehicle`: what stands in the middle; undefined: the
   * player's own eyes; a number: this is the camera of an opened picture, and the point that it turns around is so far before it, m.
   */
  constructor(eye: CameraPose, fov: number, vehicle?: Point | number) {
    this.startFrom(fov);
    this.yaw = eye.yaw;
    this.pitch = eye.pitch;
    this.nearest = typeof vehicle === 'number' ? Math.min(vehicle, FREE_CAMERA.nearest) : vehicle ? FREE_CAMERA.nearest : 0;
    this.centre = { x: eye.x, y: eye.y, z: eye.z };
    this.distance = 0;
    if (vehicle === undefined) return;
    const f = { x: -Math.sin(eye.yaw) * Math.cos(eye.pitch), y: Math.sin(eye.pitch), z: -Math.cos(eye.yaw) * Math.cos(eye.pitch) };
    if (typeof vehicle === 'number') {
      this.exact = { ...eye };
      this.distance = vehicle;
      this.centre = { x: eye.x + f.x * vehicle, y: eye.y + f.y * vehicle, z: eye.z + f.z * vehicle };
      return;
    }
    // the point of the line of sight that is nearest to the vehicle
    const far = (vehicle.x - eye.x) * f.x + (vehicle.y - eye.y) * f.y + (vehicle.z - eye.z) * f.z;
    const at = { x: eye.x + f.x * far, y: eye.y + f.y * far, z: eye.z + f.z * far };
    if (far >= this.nearest && Math.hypot(at.x - vehicle.x, at.y - vehicle.y, at.z - vehicle.z) < 3) {
      this.centre = at;
      this.distance = far;
    } else {
      // a view from inside the vehicle, or past it: from behind
      this.centre = { ...vehicle };
      this.distance = FREE_CAMERA.distance;
      this.pitch = FREE_CAMERA.pitch;
    }
  }

  /** This angle, which can be over the limits: an opened picture in a window of another shape. The zoom goes on from it, and back to it. */
  startFrom(fov: number): void {
    this.fov = fov;
    this.zoom = { min: Math.min(FREE_CAMERA.fovMin, fov), max: Math.max(FREE_CAMERA.fovMax, fov) };
  }

  /** Whether it stands exactly as in the opened picture when the player looks along `yaw` and `pitch`. */
  stands(yaw: number, pitch: number): boolean {
    if (this.exact && (yaw !== this.yaw || pitch !== this.pitch)) this.exact = undefined;
    return !!this.exact;
  }

  /** Nearer (positive) or farther, up or down and zoom, each −1…1 (more with a run key). */
  move(dt: number, nearer: number, climb: number, zoom: number): void {
    if (!nearer && !climb && !zoom) return;
    // (a zoom leaves the camera where it is)
    if (nearer || climb) this.exact = undefined;
    const { farthest, lowest, highest } = FREE_CAMERA;
    this.distance = clamp(this.distance - nearer * (2 + this.distance) * dt, this.nearest, farthest);
    this.up = clamp(this.up + climb * (2 + this.distance / 3) * dt, lowest, highest);
    this.fov = clamp(this.fov * Math.exp(-zoom * 0.8 * dt), this.zoom.min, this.zoom.max);
  }

  /** A turn of the mouse wheel, in pixels. */
  wheel(delta: number): void {
    this.exact = undefined;
    this.distance = clamp((this.distance + 1) * Math.exp(delta * 0.0012) - 1, this.nearest, FREE_CAMERA.farthest);
  }

  /** The camera when the player looks along `yaw` and `pitch`. */
  pose(yaw: number, pitch: number, ground: FreeCameraGround): CameraPose {
    if (this.exact) return this.exact;
    const { x, z } = this.centre;
    const y = this.centre.y + this.up;
    const flat = Math.cos(pitch) * this.distance;
    const eye = clear({ x, y, z }, { x: x + Math.sin(yaw) * flat, y: y - Math.sin(pitch) * this.distance, z: z + Math.cos(yaw) * flat }, ground);
    const [dx, dy, dz] = [x - eye.x, y - eye.y, z - eye.z];
    const level = Math.hypot(dx, dz);
    // (from almost straight above, and in the point itself, there is no direction to it)
    if (this.distance < 0.5 || level < 0.01) return { ...eye, yaw, pitch };
    return { ...eye, yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, level) };
  }
}

const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));

/** `want`, or where a camera that comes from `from` stays above the ground, inside a tunnel and on the map. */
function clear(from: Point, want: Point, ground: FreeCameraGround): Point {
  const { clearance } = FREE_CAMERA;
  const way = Math.hypot(want.x - from.x, want.y - from.y, want.z - from.z);
  if (way < 0.01) return want;
  let tunnel = ground.tunnel(from.x, from.z, from.y);
  if (tunnel) {
    // on the way out of the point: between the deck and the roof, and out through a mouth only
    let last = from;
    const steps = Math.ceil(way / 0.5);
    for (let i = 1; i <= steps && tunnel; i++) {
      const k = i / steps;
      const p = { x: from.x + (want.x - from.x) * k, y: from.y + (want.y - from.y) * k, z: from.z + (want.z - from.z) * k };
      const next = ground.tunnel(p.x, p.z, clamp(p.y, tunnel.deck, tunnel.roof));
      if (next) p.y = clamp(p.y, next.deck + clearance, Math.max(next.deck + clearance, next.roof - clearance));
      else if (p.y < (ground.floor(p.x, p.z, p.y) ?? Infinity)) return last;
      tunnel = next;
      last = p;
    }
    if (tunnel) return last;
  }
  const { x, z } = ground.inside(want.x, want.z);
  // a cellar is below the ground, and stays so
  if (from.y < (ground.floor(from.x, from.z, from.y) ?? -Infinity)) return { x, y: want.y, z };
  // (where no ground is loaded the camera does not go below the point)
  const floor = ground.floor(x, z, want.y);
  return { x, y: Math.max(want.y, floor === undefined ? from.y : floor + clearance), z };
}

export interface GamePauseHost {
  container: HTMLElement;
  game: Pick<GameState, 'worldPkg' | 'scenery' | 'seats' | 'walker' | 'driving' | 'races' | 'designer'>;
  renderer: WebGLRenderer;
  scene: Scene;
  eyeHeight: number;
  touch: TouchControls;
  hud: Hud;
  prefs: GameSettings;
  keyLayout(): ReadonlyMap<string, string> | undefined;
  /** The game runs and shows the 3D view: nothing is over it, no jump is on its way, no headset, no benchmark. */
  canPause(): boolean;
  /** Something is placed by hand: says that this must end first. */
  placingHouse(): boolean;
  /** The front of the train that the player goes with. */
  train(): Point | undefined;
  recipe: GameRecipe;
  /** What a saved picture needs of the host and the map. */
  picture: Pick<GamePictureHost, 'plugins' | 'waterMirror' | 'logo' | 'gameName' | 'credits' | 'openFile'>;
  /** Just before the world stops. */
  onPause(): void;
  /** The world goes on after `ms` of pause, with the next step. */
  onContinue(ms: number): void;
  /** Asks whether the split screen should end (somebody's gamepad is gone). */
  endSplit(): void;
  /** What the player in this place of the split screen is called. */
  playerName(place: number): string;
  signal: AbortSignal;
}

/** A picture that is opened, shown in the pause (game-open-picture.ts). */
export interface PauseView {
  /** Where its camera stands and looks; the angle of the window from top to bottom, degrees; how far before it the point lies that it turns around, m. */
  camera: CameraPose;
  fov: number;
  distance: number;
  /** The time of the world in it, ms. */
  time: number;
  /** The player goes on: the world is again as it was before the picture. `gone`: something else has the view now. Returns whether the pause must still wait for the world around the player. */
  close(gone: boolean): () => boolean;
}

/** What the player had before the pause. */
interface Before {
  yaw: number;
  pitch: number;
  rig: Point & { yaw: number };
  camera: Point & { pitch: number; roll: number; fov: number };
}

export function makeGamePause(host: GamePauseHost) {
  const { container, game, renderer, touch, signal } = host;
  const { seats } = game;
  /** The free camera is the first seat's, with their mouse. */
  const { rig, camera, desktop } = seats[0];
  const clock = new WorldClock();
  let free: FreeCamera | undefined;
  let before: Before | undefined;
  /** The player goes on: one more frame puts the camera back, and the world loads what is seen there; then the next step is taken. */
  let leaving: 'asked' | 'back' | undefined;
  let view: PauseView | undefined;
  let waits: (() => boolean) | undefined;
  /** Keys that were down at the start do nothing until they are released (the throttle is not "nearer"). */
  let staleKeys = new Set<string>();
  /** The same for the sticks and triggers. */
  let staleAxes = new Set<string>();
  /** The gamepad has been read as in the pause. */
  let padRead = false;
  /** The buttons of the gamepad that were seen up in this pause: the next press counts. */
  const padUp = new Set<number>();
  /** Where the player looked, and where the camera was, in the frame before. */
  let looked = { yaw: 0, pitch: 0 };
  let seen = '';
  /** Where the player is; the world stands still, so a player who is somewhere else was put there (a race that a plugin started, a teleport). */
  let place = '';
  /** Who paused. */
  let by: Seat = seats[0];
  let hint: HTMLElement | undefined;
  /** The number of the person whose gamepad is gone, 0: nobody's, as the hint says it. */
  let hintLost = 0;
  let hintTimer: ReturnType<typeof setTimeout> | undefined;

  const ground: FreeCameraGround = {
    floor(x, z, y) {
      const terrain = game.scenery?.terrainHeightAt(x, z);
      const road = game.worldPkg?.network.groundAt(x, z, y, terrain);
      return terrain === undefined ? road : Math.max(terrain, road ?? terrain);
    },
    tunnel: (x, z, y) => game.worldPkg?.network.tubeAt(x, z, y, 1.5, true),
    inside: (x, z) => (game.worldPkg?.outside(x, z, 2) ? game.worldPkg.nearestInside(x, z, 2) : { x, z }),
  };

  function placeNow(): string {
    const p = game.driving?.active ? game.driving.vehicle.position : game.walker!.position;
    return [!!game.driving?.active, p.x, p.y, p.z].join();
  }

  /** The keys that are down, of all people. */
  const keysDown = (): Set<string> => new Set(seats.flatMap((s) => [...s.desktop.keys]));

  /** The number of the first person whose gamepad is gone, or 0. */
  const lostPad = (): number => seats.findIndex((s) => s.gamepad.waiting) + 1;

  /** The game paused because a gamepad was gone. */
  let byLoss = false;

  function begin(who: Seat = seats[0]): void {
    if (free || !host.canPause()) return;
    if (host.placingHouse()) return;
    if (game.designer?.on) return host.hud.setNote(t('game.pause.editor'));
    host.onPause();
    place = placeNow();
    by = who;
    byLoss = !!lostPad();
    const p = who.driving?.active ? who.driving.vehicle.drawn.position : undefined;
    const eye = { x: who.rig.position.x, y: who.rig.position.y + who.camera.position.y, z: who.rig.position.z, yaw: who.rig.rotation.y, pitch: who.camera.rotation.x };
    before = {
      yaw: desktop.yaw,
      pitch: desktop.pitch,
      rig: { x: rig.position.x, y: rig.position.y, z: rig.position.z, yaw: rig.rotation.y },
      camera: { x: camera.position.x, y: camera.position.y, z: camera.position.z, pitch: camera.rotation.x, roll: camera.rotation.z, fov: camera.fov },
    };
    free = new FreeCamera(eye, seats.length > 1 ? VIEW_ANGLE : camera.fov, p ? { x: p.x, y: p.y + FREE_CAMERA.vehicleHeight, z: p.z } : host.train());
    desktop.yaw = free.yaw;
    desktop.pitch = free.pitch;
    looked = { yaw: free.yaw, pitch: free.pitch };
    staleKeys = keysDown();
    staleAxes = new Set(['nearer', 'climb', 'turn', 'look']);
    padRead = false;
    padUp.clear();
    leaving = undefined;
    for (const s of seats) if (s.driving?.active) s.driving.showWhole();
    game.races?.markPaused();
    if (document.pointerLockElement) document.exitPointerLock();
    container.classList.add(PAUSED_CLASS);
    showHint();
  }

  /** Shows a picture that is opened, in the pause that is on or begins for it; false when there can be none now. Another one that is open must be closed before. */
  function show(picture: PauseView): boolean {
    if (lostPad()) return false;
    begin();
    if (!free || leaving) return false;
    view = picture;
    const { camera: eye } = picture;
    free = new FreeCamera(eye, picture.fov, picture.distance);
    Object.assign(desktop, (looked = { yaw: eye.yaw, pitch: eye.pitch }));
    hideHint();
    return true;
  }

  /** "Continue": the world goes on in the next frame but one. */
  function end(): void {
    if (!free) return;
    leaving ??= 'asked';
    picture.close();
  }

  /** `moved`: the player is somewhere else now, and looks where they were made to look. `gone`: something else has the view now. */
  function putBack(moved = false, gone = moved): void {
    if (!before) return;
    waits = view?.close(gone);
    view = undefined;
    const b = before;
    before = undefined;
    if (!moved) {
      desktop.yaw = b.yaw;
      desktop.pitch = b.pitch;
    }
    rig.position.set(b.rig.x, b.rig.y, b.rig.z);
    rig.rotation.y = b.rig.yaw;
    camera.position.set(b.camera.x, b.camera.y, b.camera.z);
    camera.rotation.set(b.camera.pitch, 0, b.camera.roll);
    setFov(b.camera.fov);
    if (!moved) for (const s of seats) if (s.driving?.active) s.driving.showWhole(false);
    container.classList.remove(PAUSED_CLASS);
    hideHint();
    picture.close();
  }

  function setFov(fov: number): void {
    if (camera.fov === fov) return;
    camera.fov = fov;
    camera.updateProjectionMatrix();
  }

  /**
   * Once per frame: whether the world stands still in it; then the free camera is where the player moved it. `last`: the
   * time of the frame before, ms. `ended`: something else took over the view (a jump, a headset). `asked`: a question has the
   * keys and the gamepads.
   */
  function frame(last: number, dt: number, ended: boolean, asked = false): boolean {
    if (!free) return false;
    clock.stop(last);
    const moved = place !== placeNow();
    // (after an opened picture the world around the player comes back first)
    if (leaving === 'back' && !ended && !moved && waits?.()) return true;
    if (ended || moved || leaving === 'back') {
      putBack(moved, ended || moved);
      waits = undefined;
      free = leaving = undefined;
      host.onContinue(clock.go(last));
      return false;
    }
    if (leaving) {
      putBack();
      leaving = 'back';
      return true;
    }
    if (lostPad() !== hintLost) {
      // (the button that brings the gamepad back goes on, unless they had paused before it was gone)
      if (byLoss && !lostPad()) end();
      else showHint();
      // (nor does it press anything else)
      padUp.clear();
    }
    moveCamera(free, dt, asked);
    return true;
  }

  /** What all sticks and triggers together want. */
  const padSum = (of: (p: PadIntent) => number): number => seats.reduce((sum, s) => sum + of(s.padIntent), 0);
  /** Whether a button is down on somebody's gamepad. */
  const padDown = (button: number): boolean => seats.some(({ gamepad }) => gamepad.active && !!gamepad.raw?.buttons[button]?.pressed);

  function moveCamera(cam: FreeCamera, dt: number, asked: boolean): void {
    // (while a host holds the input, or a question is open, nothing moves)
    const held = asked || inputHeld(container);
    const allKeys = keysDown();
    for (const k of staleKeys) if (!allKeys.has(k)) staleKeys.delete(k);
    const keys = new Set([...allKeys].filter((k) => !staleKeys.has(k)));
    const { bindings } = host.prefs.settings;
    const key = (id: ActionId) => Math.sign(keyValue(bindings, id, keys));
    const axis = (name: string, value: number) => {
      if (padRead && Math.abs(value) < 0.05) staleAxes.delete(name);
      return held || staleAxes.has(name) ? 0 : value;
    };
    const padMoves = { nearer: axis('nearer', padSum((p) => p.move.y)), climb: axis('climb', padSum((p) => p.climb)), turn: axis('turn', padSum((p) => p.look.x)), look: axis('look', padSum((p) => p.look.y)) };
    // (the intent of the frame in which the pause began was still that of the vehicle)
    padRead = true;
    /** A first press on anybody's gamepad. */
    const pressed = (button: number): boolean => {
      const down = seats.some(({ gamepad }) => !!gamepad.raw?.buttons[button]?.pressed);
      const first = down && padUp.has(button);
      if (down) padUp.delete(button);
      else padUp.add(button);
      return first && !held && padDown(button);
    };
    if (pressed(BUTTON.east)) back();
    if (pressed(BUTTON.south)) pictureKey();
    for (const [button, by] of [[BUTTON.left, -1], [BUTTON.right, 1]] as const) if (pressed(button) && picture.isOpen) picture.step(by);
    // the camera waits for the picture
    if (picture.busy) return void Object.assign(desktop, looked);
    const fast = key('run') ? 3 : 1;
    desktop.yaw -= (key('turn') * TURN + padMoves.turn * PAD_TURN) * dt;
    const tilt = key('look') * TURN * 0.6 * dt + padMoves.look * PAD_TURN * 0.6 * dt;
    if (tilt) desktop.tilt(tilt);
    if (!cam.stands(desktop.yaw, desktop.pitch) && cam.distance > 1) desktop.pitch = Math.min(0.7, desktop.pitch);
    const zoomPad = held ? 0 : (padDown(BUTTON.up) ? 1 : 0) - (padDown(BUTTON.down) ? 1 : 0);
    cam.move(dt, key('forward') * fast + padMoves.nearer, key('climb') * fast + padMoves.climb, key('fly-faster') - key('fly-slower') + zoomPad);
    const p = cam.pose(desktop.yaw, desktop.pitch, ground);
    rig.position.set(p.x, p.y - host.eyeHeight, p.z);
    rig.rotation.y = p.yaw;
    camera.position.set(0, host.eyeHeight, 0);
    camera.rotation.set(p.pitch, 0, 0);
    setFov(cam.fov);
    looked = { yaw: desktop.yaw, pitch: desktop.pitch };
    const now = [p.x, p.y, p.z, p.yaw, p.pitch, cam.fov].join();
    picture.moves(performance.now(), now !== seen, desktop.dragging);
    seen = now;
  }

  /** Enter, or A on the gamepad: first the box for pictures, then the picture. */
  function pictureKey(): void {
    // (the hint about a gamepad that is gone stays: the button there is the marked one)
    if (hintLost) return host.endSplit();
    if (picture.isOpen) return picture.save();
    hideHint();
    picture.open();
  }

  /** Escape, or B on the gamepad: closes the box for pictures first, then the pause goes on. */
  function back(): void {
    if (picture.isOpen) picture.close();
    else end();
  }

  // ---------------------------------------------------------------- the hint

  const padButton = (index: number): string => padName({ type: 'button', index });
  /** How each control is named for the keyboard, the gamepad or a finger. */
  function hintRows(): [input: string | Node, does: string | Node][] {
    const save = Object.assign(document.createElement('button'), { type: 'button', textContent: t('game.picture.title') });
    save.addEventListener('click', pictureKey);
    if (touch.inUse) return [[t('game.pause.drag'), t('game.pause.turn')], [t('game.pause.tap'), t('game.pause.hint')], ['', save]];
    const { bindings } = host.prefs.settings;
    if (by.gamepad.active)
      return [
        [padText(bindings, 'turn'), t('game.pause.turn')],
        [padText(bindings, 'forward'), t('game.pause.distance')],
        [padText(bindings, 'climb'), t('game.pause.height')],
        [`${padButton(BUTTON.up)} ${padButton(BUTTON.down)}`, t('game.pause.zoom')],
        [padButton(BUTTON.south), save],
        [padButton(BUTTON.east), t('game.pause.continue')],
        [padText(bindings, 'help'), t('game.pause.hint')],
      ];
    const chips = (id: ActionId) => keyChips(bindings, id, host.keyLayout());
    return [
      [t('game.pause.drag'), t('game.pause.turn')],
      [chipsNode(chips('forward')), t('game.pause.distance')],
      [chipsNode(chips('climb')), t('game.pause.height')],
      [chipsNode([[...chips('fly-faster').flat().slice(0, 1), ...chips('fly-slower').flat().slice(0, 1)]]), t('game.pause.zoom')],
      [chipsNode(chips('race-start')), save],
      [chipsNode([...chips('pause'), ['Esc']]), t('game.pause.continue')],
      [chipsNode(chips('help')), t('game.pause.hint')],
    ];
  }

  function showHint(): void {
    hideHint();
    hint = Object.assign(document.createElement('div'), { id: 'pause-hint', className: 'panel' });
    hint.setAttribute('role', 'status');
    const table = document.createElement('table');
    for (const [input, does] of hintRows()) {
      // (a control without a key has no line, but a button works without one)
      if (typeof does === 'string' && !(typeof input === 'string' ? input : input.textContent)) continue;
      const tr = table.insertRow();
      tr.insertCell().append(input);
      tr.insertCell().append(does);
    }
    const lost = (hintLost = lostPad());
    if (!lost) {
      hint.append(titleRow(t('game.pause.title'), closeButton(t('game.pause.continue'), end)), table);
      hintTimer = setTimeout(hideHint, HINT_MS);
    } else {
      // (nobody can go on without it: it stays until the gamepad is back or the split screen ends)
      picture.close();
      const endSplit = Object.assign(document.createElement('button'), { type: 'button', className: 'chosen', textContent: t('game.split.end') });
      endSplit.addEventListener('click', () => host.endSplit());
      hint.append(titleRow(t('game.pause.title')), Object.assign(document.createElement('p'), { textContent: t('game.split.padLost', { name: host.playerName(lost - 1) }) }), endSplit);
    }
    container.append(hint);
  }

  function hideHint(): void {
    clearTimeout(hintTimer);
    hint?.remove();
    hint = undefined;
  }

  /** In place of the box for pictures, which keeps its format. */
  function toggleHint(): void {
    picture.close();
    if (hint && !hintLost) hideHint();
    else showHint();
  }

  // ---------------------------------------------------------------- keys, mouse and finger

  const listens = (): boolean => !!free && !leaving && !inputHeld(container);

  /** A key or a button of the gamepad of `who`: true when the pause took it (all of them during a pause). */
  function action(a: Action, who: Seat = seats[0]): boolean {
    if (!free) {
      if (a !== 'pause') return false;
      begin(who);
      return true;
    }
    if (!listens()) return true;
    if (a === 'pause') end();
    else if (a === 'help') toggleHint();
    // (the key that starts a race: Enter)
    else if (a === 'race-start') pictureKey();
    return true;
  }

  window.addEventListener('keydown', (e) => {
    if (!listens()) return;
    const ends = hintLost > 0 && e.key === 'Enter';
    const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code);
    const format = picture.isOpen && digit && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) ? PICTURE_FORMATS[Number(digit[1]) - 1] : undefined;
    if (ends) {
      if (!e.repeat) host.endSplit();
    } else if (e.code === 'Escape') back();
    else if (format) picture.choose(format);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }, { capture: true, signal });
  const canvas = renderer.domElement;
  canvas.addEventListener('wheel', (e) => {
    if (!listens()) return;
    e.preventDefault();
    if (picture.busy) return;
    // (some browsers count in lines)
    free!.wheel(e.deltaY * (e.deltaMode ? 33 : 1));
  }, { passive: false, signal });
  let tap: { x: number; y: number } | undefined;
  canvas.addEventListener('pointerdown', (e) => void (tap = listens() && e.button === 0 ? { x: e.clientX, y: e.clientY } : undefined), { signal });
  canvas.addEventListener('pointerup', (e) => {
    // (a click beside the box for pictures does not close it)
    if (tap && listens() && !picture.isOpen && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 6) toggleHint();
    tap = undefined;
  }, { signal });
  signal.addEventListener('abort', hideHint, { once: true });

  // ---------------------------------------------------------------- the picture

  /** The box, the frame and the picture that is saved; none once the player goes on. */
  const picture = makeGamePicture({ ...host.picture, container, game, renderer, scene: host.scene, camera, paused: () => !!free && !leaving, recipe, signal });

  /** The time of the world for a real one, ms. */
  const time = (now: number): number => view?.time ?? clock.at(now);

  /** The recipe of a picture of the pause (picture-recipe.ts), as the camera stands now; undefined without a pause or a map. */
  function recipe(size: PictureRecipe['picture'] = { format: 'screen', ...windowSize() }): PictureRecipe | undefined {
    return free && host.recipe({ picture: size, camera, distance: free.distance, time: time(performance.now()) / 1000 });
  }

  return {
    /** From the key press to the frame before the next step. */
    get on() {
      return !!free;
    },
    /** The free camera has the whole screen, with all the people at it. */
    get fullView() {
      return !!before;
    },
    begin,
    end,
    action,
    frame,
    recipe,
    picture,
    time,
    show,
    /** The angle of the window while a picture is opened, degrees. */
    get fov(): number {
      return free?.fov ?? camera.fov;
    },
    set fov(degrees: number) {
      free?.startFrom(degrees);
    },
  };
}

export type GamePause = ReturnType<typeof makeGamePause>;
