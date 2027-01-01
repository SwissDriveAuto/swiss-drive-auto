/**
 * One person at the screen: their vehicle, their feet, their camera, their controls and the displays of their vehicle.
 * The game has a list of seats (`GameState.seats`), with a second one while the screen is split (game-split.ts). What everybody shares (the world, the
 * settings, the menus, the map, the races) is not here. (`players.ts` is something else: the names whose times are saved.)
 */
import { Group, PerspectiveCamera, Vector3, type Scene } from 'three';
import type { WheelieMeter } from './bike-hud.ts';
import type { DriveHud } from './drive-hud.ts';
import type { Driving } from './drive.ts';
import type { Garages } from './garages.ts';
import { NO_PAD_INTENT, type GamepadInput, type PadIntent } from './gamepad.ts';
import type { InputSource } from './input-source.ts';
import type { DesktopInput } from './input.ts';
import { LightView } from './lighting.ts';
import { VIEW_ANGLE } from './split-layout.ts';
import type { TrainRide } from './train-ride.ts';
import type { VehicleInput } from './vehicle.ts';
import type { Walker } from './walker.ts';

/** The eyes above the feet, m. */
export const EYE_HEIGHT = 1.6;

export interface Seat {
  /** At the feet; the camera is the head. */
  readonly rig: Group;
  readonly camera: PerspectiveCamera;
  /** What the light keeps for this camera from frame to frame. */
  readonly light: LightView;
  /** Their keys and the mouse, and where the person looks (`yaw`, `pitch`). */
  readonly desktop: DesktopInput;
  readonly gamepad: GamepadInput;
  /** What the gamepad and the touch controls want in this frame. */
  padIntent: PadIntent;
  /** The displays of the one who plays alone; a second person has none of these (split-display.ts shows the speeds). */
  readonly driveHud: DriveHud | undefined;
  readonly wheelieMeter: WheelieMeter | undefined;
  /** On foot and flying; made by the load. While driving it goes with the vehicle. */
  walker: Walker | undefined;
  /** The vehicles, made when the person first gets in (undefined until then, or without a map). */
  driving: Driving | undefined;
  /** The driving mode on its way, or why there is none. */
  drivingLoad: Promise<Driving | string> | undefined;
  /** The train the person goes with. */
  ride: TrainRide | undefined;
  /** The controls of a frame that drove (else the sound fades out). */
  controls: VehicleInput | undefined;
  /** The keyboard's lean on the motorbike, ramped (bike.ts `rampLean`). */
  keyLean: number;
  /** The vehicle stands still: the map data under it is not loaded yet (game-data-wait.ts). */
  dataHold: boolean;
  /** A picture that is opened (game-open-picture.ts): where the person of the picture was, and how they moved. The world is loaded there; they themselves stay where they are. */
  view: { position: Vector3; mode: 'drive' | 'walk' | 'fly' | 'train' } | undefined;
  /** The vehicle ran into something in the frame before, and its speed then, m/s (for the knock on the gamepad). */
  wasHit: boolean;
  lastSpeed: number;
}

/** Someone on foot, with a camera of their own in the scene. */
export function makeSeat(scene: Scene, own: Pick<Seat, 'desktop' | 'gamepad'> & Partial<Pick<Seat, 'driveHud' | 'wheelieMeter'>>): Seat {
  const rig = new Group();
  const camera = new PerspectiveCamera(VIEW_ANGLE, window.innerWidth / window.innerHeight, 0.05, 500);
  camera.position.y = EYE_HEIGHT;
  rig.add(camera);
  scene.add(rig);
  return { driveHud: undefined, wheelieMeter: undefined, ...own, rig, camera, light: new LightView(), padIntent: NO_PAD_INTENT, walker: undefined, driving: undefined, drivingLoad: undefined, ride: undefined, controls: undefined, keyLean: 0, dataHold: false, view: undefined, wasHit: false, lastSpeed: 0 };
}

/** What the person plays with from now on (at first `any`: everything). */
export function useSource({ desktop, gamepad }: Pick<Seat, 'desktop' | 'gamepad'>, source: InputSource): void {
  desktop.use(source);
  gamepad.use(source);
}

/** Whether the person used the gamepad last, not a key: the help on the screen then names its buttons. */
export const usesPad = ({ desktop, gamepad }: Pick<Seat, 'desktop' | 'gamepad'>): boolean => gamepad.active && (!desktop.hasKeys || gamepad.usedAt >= desktop.usedAt);

/** Whether the person is in the air, out of their vehicle. */
export const seatFlies = (s: Pick<Seat, 'driving' | 'walker'>): boolean => !s.driving?.active && !!s.walker?.fly;

/** Where somebody out of a vehicle looks (on a train the view turns round it). */
export const seatYaw = (s: Pick<Seat, 'desktop' | 'ride' | 'rig'>): number => (s.ride ? s.rig.rotation.y : s.desktop.yaw);

/** Where the vehicles of all but `seat` are, driven or left standing. */
export const othersVehicles = (seats: readonly Seat[], seat: Seat): Vector3[] => seats.flatMap((s) => (s !== seat && s.driving?.placed ? [s.driving.vehicle.position] : []));

/** Where the person is: the vehicle while driving, else the feet (the camera's, before the walker is there); or where the picture was taken that is opened. */
export const seatPosition = (s: Seat): Vector3 => s.view?.position ?? (s.driving?.active ? s.driving.vehicle.position : (s.walker?.position ?? s.rig.position));

/** The near plane of who flies, m: a far-reaching view needs it that large, to keep depth precision. In a garage it comes down to `least` at a wall. */
const FLY_NEAR = { most: 0.5, least: 0.002 };
const eye = new Vector3();

/**
 * Nothing nearer than this to the camera of `s` is drawn, m. Who flies in one of the `garages` comes closer to its walls than the corners of
 * their picture are at 0.5 m, and would see the outside through them: there it is less, so that the corners stay in front of what is nearest.
 */
export function nearOf(s: Pick<Seat, 'camera' | 'walker' | 'driving' | 'ride'>, garages?: Pick<Garages, 'roomInFlight'>): number {
  const { camera, walker, driving, ride } = s;
  if (!walker?.fly && !ride) return driving?.active ? 0.2 : 0.1;
  if (!garages || ride || !seatFlies(s)) return FLY_NEAR.most;
  // (how much farther away a corner of the picture is than its middle; a little more, for the lines painted on the floor)
  const up = Math.tan((camera.fov * Math.PI) / 360);
  const corner = Math.hypot(1, up, up * camera.aspect) * 1.05;
  const room = garages.roomInFlight(walker!.position, camera.getWorldPosition(eye), FLY_NEAR.most * corner);
  return room === undefined ? FLY_NEAR.most : Math.max(FLY_NEAR.least, room / corner);
}
