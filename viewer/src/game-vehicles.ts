/**
 * Driving and riding: getting into a vehicle and out of it, a frame of driving with its camera, and the trains that the
 * player starts, stops and goes with.
 */
import { Vector3, type Group, type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three';
import { rampLean } from './bike.ts';
import type { WheelieMeter } from './bike-hud.ts';
import { padText, type ActionId } from './bindings.ts';
import type { DriveHud } from './drive-hud.ts';
import { Driving } from './drive.ts';
import type { GameSettings, makeGameSettings } from './game-settings.ts';
import type { GameState } from './game-state.ts';
import type { GameTeleport } from './game-teleport.ts';
import type { GamepadInput, NO_PAD_INTENT } from './gamepad.ts';
import type { Hud } from './hud.ts';
import type { Action, DesktopInput } from './input.ts';
import type { Graphics } from './lighting.ts';
import { t, type EngineKey } from './locale.ts';
import type { TouchControls } from './touch-controls.ts';
import { TrainRide } from './train-ride.ts';
import type { VehicleInput } from './vehicle.ts';
import type { CompositeWorld } from './world.ts';

/** Keyboard turn rate, radians per second. */
export const TURN_SPEED = 1.8;
/** Gamepad look rates at full right-stick deflection, radians per second. */
export const PAD_TURN = 2.6;
export const PAD_PITCH = 1.8;

export interface GameVehiclesHost {
  game: Pick<GameState, 'disposed' | 'worldPkg' | 'scenery' | 'walker' | 'driving' | 'nav' | 'races'>;
  renderer: WebGLRenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  /** At the feet of the player. */
  rig: Group;
  /** The eyes above the feet, m. */
  eyeHeight: number;
  world: CompositeWorld;
  graphics: Graphics;
  desktop: DesktopInput;
  gamepad: GamepadInput;
  touch: TouchControls;
  hud: Hud;
  driveHud: DriveHud;
  wheelieMeter: WheelieMeter;
  prefs: GameSettings;
  applied: Pick<ReturnType<typeof makeGameSettings>, 'usePhysics' | 'useVehicleLooks' | 'useVehicleOptions' | 'tellVehicleProblem'>;
  jumps: Pick<GameTeleport, 'put'>;
  /** The key of an action for a note: the sign on a touch screen, else the key. */
  keys(id: ActionId): string;
  /** The keys of an action, '' when none is bound. */
  boundKeys(id: ActionId): string;
  /** A key hint that shows up on its own: only with all notes on. */
  showHint(text: string): void;
  /** While the house or an object is placed: says that this must end first. */
  placingHouse(): boolean;
  /** What the gamepad and the touch controls want in this frame. */
  padIntent(): typeof NO_PAD_INTENT;
  /** Gives the game the driving mode, once it is made; from then on `game` has it. */
  useDriving(driving: Driving): void;
  /** The controls of a frame that drove (for the sound). */
  useControls(input: VehicleInput): void;
  /** The train the player goes with. */
  ride(): TrainRide | undefined;
  useRide(ride: TrainRide | undefined): void;
  /** Ends a walk that the game does for the player. */
  stopAutopilot(): void;
}

export function makeGameVehicles(host: GameVehiclesHost) {
  const { game, renderer, scene, camera, rig, eyeHeight, world, graphics, desktop, gamepad, touch, hud, driveHud, wheelieMeter, prefs, applied, jumps } = host;
  const { keys, boundKeys, showHint, placingHouse, padIntent, useDriving, useControls, ride: rideNow, useRide, stopAutopilot } = host;
  const { usePhysics, useVehicleLooks, useVehicleOptions, tellVehicleProblem } = applied;

  let drivingLoad: Promise<Driving | string> | undefined;
  let carWasHit = false;
  let carSpeed = 0;
  /** The keyboard's lean on the motorbike, ramped (bike.ts `rampLean`). */
  let keyLean = 0;
  /** The time of the trains, s: it stands still while the map is open. */
  let trainTime = 0;
  /** The player on foot is at the end of a waiting train (the note comes once). */
  let atTrain = false;
  const camPos = new Vector3();

  /** Loads the road centrelines and makes the driving mode, or says why it cannot. */
  async function makeDriving(): Promise<Driving | string> {
    if (!game.scenery) return t('game.drive.needsMap');
    const dr = await game.scenery.driveRoads();
    if (typeof dr === 'string') return dr;
    // a world package: wait for the road tiles around the player
    if (dr.around && game.walker) {
      hud.setNote(t('game.drive.loadingRoads'));
      await dr.around(game.walker.position.x, game.walker.position.z);
    }
    const d = new Driving(
      {
        roads: dr.roads,
        terrainHeightAt: game.scenery.terrainHeightAt,
        ...(dr.barriers ? { barriers: dr.barriers } : {}),
        ...(dr.collarRoofAt ? { collarRoofAt: dr.collarRoofAt } : {}),
        // buildings, the house and tree trunks stop the car; the terrain is its ground, not a wall;
        // a race's ramps are the car's ground and walls through the race (races.ts `attach`), not this mesh
        obstacles: world.subset((name) => name === 'house' || name.startsWith('buildings/') || name === 'trees' || name === 'street' || name === 'tunnels' || name === 'trains'),
        cameraObstacles: world.subset((name) => name === 'house' || name.startsWith('buildings/') || name === 'tunnels'),
      },
    );
    graphics.adopt(d.model.root, { lamps: 'vehicle' });
    graphics.adopt(d.bikeModel.root, { lamps: 'vehicle' });
    graphics.adopt(d.kartModel.root, { lamps: 'vehicle' });
    scene.add(d.model.root, d.bikeModel.root, d.kartModel.root);
    d.bike.onCrash = (cause) => {
      hud.setNote(t(`game.crash.${cause}`));
      gamepad.rumble(1, 0.8, 450);
    };
    for (const v of [d.car, d.kart])
      v.onCrash = () => {
        hud.setNote(t(`game.crash.${v.kind}Fast`));
        gamepad.rumble(1, 0.8, 450);
      };
    game.races?.attach(d);
    return d;
  }

  /** Gets in or out; `back`: in, where the vehicle stood on an earlier visit. */
  async function toggleDriving(back?: { x: number; y: number; z: number; yaw: number }): Promise<void> {
    if (!game.walker) return;
    if (renderer.xr.isPresenting) return; // desktop only
    if (game.driving?.active) return leaveCar();
    if (placingHouse()) return;
    useRide(undefined);
    stopAutopilot();
    drivingLoad ??= makeDriving().catch((err: unknown) => {
      drivingLoad = undefined;
      return t('game.drive.roadsFailed', { message: err instanceof Error ? err.message : String(err) });
    });
    const d = await drivingLoad;
    if (game.disposed) return;
    if (typeof d === 'string') {
      // not kept: the roads may come later (a neighbouring block joins)
      drivingLoad = undefined;
      hud.setNote(d);
      return;
    }
    // someone who got on a train meanwhile stays there
    if (rideNow()) return;
    useDriving(d);
    usePhysics(prefs.options());
    useVehicleLooks(prefs.options());
    useVehicleOptions(d, prefs.options());
    const msg = d.enter(game.walker, desktop.yaw, back);
    if (msg) {
      hud.setNote(msg);
      return;
    }
    // while driving, the mouse look turns the camera around the car
    desktop.yaw = desktop.pitch = 0;
    driveHud.visible = true;
    if (touch.inUse) {
      if (!tellVehicleProblem(d.kind, prefs.options())) showHint(t('game.touch.hint.drive'));
      return;
    }
    const b = prefs.settings.bindings;
    const hint = (id: ActionId, text: EngineKey) => {
      const k = gamepad.active ? padText(b, id, true) : boundKeys(id);
      return k ? t(text, { keys: k }) : '';
    };
    const bike = d.kind === 'bike';
    const list = [
      hint('throttle', 'game.drive.hint.throttle'),
      hint('steer', 'game.drive.hint.steer'),
      bike ? (gamepad.active ? t('game.drive.hint.leanPad') : hint('lean', 'game.drive.hint.lean')) : '',
      hint('handbrake', bike ? 'game.drive.hint.rearBrake' : 'game.drive.hint.handbrake'),
      hint('drive-view', 'game.drive.hint.camera'),
      hint('vehicle', bike ? 'game.drive.hint.toKart' : d.kind === 'kart' ? 'game.drive.hint.toCar' : 'game.drive.hint.toBike'),
      hint('drive-reset', 'game.drive.hint.reset'),
      hint('drive', 'game.drive.hint.exit'),
    ]
      .filter(Boolean)
      .join(', ');
    if (!tellVehicleProblem(d.kind, prefs.options())) showHint(t(`game.drive.hint.${d.kind}`, { list }));
  }

  function leaveCar(): void {
    if (!game.driving || !game.walker) return;
    // the run ends first: the walker is put clear of the free drive's obstacles, not of the race's
    if (game.races?.racing) game.races.abort(t('races.run.leftCar'));
    const yaw = game.driving.exit(game.walker);
    driveHud.visible = false;
    desktop.yaw = yaw;
    desktop.pitch = 0;
    rig.position.copy(game.walker.position);
    rig.rotation.y = yaw;
    camera.rotation.set(0, 0, 0);
    showHint(touch.inUse ? t('game.touch.hint.foot') : t('game.hint.onFoot', { fly: keys('fly'), drive: keys('drive') }));
  }

  /** A frame of driving: the vehicle (unless `hold`: it waits for the map data under it, `waitForData`), then the camera, which follows it either way (the streaming loads around the camera). */
  function updateDriving(dt: number, now: number, hold = false): void {
    const d = game.driving!;
    const k = desktop;
    const pad = padIntent();
    const bike = d.kind === 'bike';
    if (!hold) {
      // keyboard and pad add up; the pad's triggers and stick stay analogue
      const throttle = Math.max(-1, Math.min(1, k.value('throttle') + pad.throttle));
      const steer = Math.max(-1, Math.min(1, k.value('steer') + pad.steer));
      // the motorbike: the lean keys ramp (a held key gives a controllable wheelie), the pad's right stick up / down is analogue
      keyLean = rampLean(keyLean, bike ? Math.max(-1, Math.min(1, k.value('lean'))) : 0, dt);
      const lean = Math.max(-1, Math.min(1, keyLean + (bike ? pad.lean : 0)));
      const input: VehicleInput = { throttle, steer, handbrake: k.held('handbrake') || pad.handbrake, lean };
      useControls(input);
      d.update(dt, input, game.walker);
      // a knock on the pad when the car runs into something at more than a crawl, as hard as the speed before the hit
      const hit = d.vehicle.hit;
      if (hit && !carWasHit && carSpeed > 1.5) gamepad.rumble(Math.min(1, 0.2 + carSpeed / 15), 0.5, 220);
      carWasHit = hit;
      carSpeed = Math.abs(d.vehicle.speed);
    }
    // the right stick looks around the car (on the motorbike its up / down leans instead)
    const lookY = bike ? 0 : pad.look.y;
    k.yaw -= pad.look.x * PAD_TURN * dt;
    k.pitch = Math.max(-1.5, Math.min(1.5, k.pitch + lookY * PAD_PITCH * dt));
    // the camera swings back behind the car once the mouse and the stick are let go (in a jump it stays where it was looking until the landing)
    if (!k.dragging && !pad.look.x && !lookY && d.vehicle.grounded) {
      const back = Math.exp(-2 * dt);
      k.yaw = Math.atan2(Math.sin(k.yaw), Math.cos(k.yaw)) * back;
      k.pitch *= back;
    }
    const pose = d.camera(dt, k.yaw, k.pitch);
    camera.position.y = eyeHeight;
    rig.position.set(pose.x, pose.y - eyeHeight, pose.z);
    rig.rotation.y = pose.yaw;
    camera.rotation.set(pose.pitch, 0, -(pose.roll ?? 0));
    driveHud.route = game.nav?.minimapRoute;
    driveHud.race = game.races?.hud();
    driveHud.update(d, now, camera);
    wheelieMeter.update(bike ? d.bike : undefined);
  }

  // ---------------------------------------------------------------- trains

  /** What a key does at the end of a waiting train, and with a train; true when it was for the train. */
  function trainAction(a: Action): boolean {
    const trains = game.worldPkg?.trains;
    if (!trains || !game.walker || game.driving?.active || renderer.xr.isPresenting) return false;
    const ride = rideNow();
    if (!ride) {
      const cab = a === 'drive' && !game.walker.fly && !game.races?.racing ? trains.cabAt(game.walker.position) : undefined;
      if (!cab) return false;
      if (!trains.start(cab.train, cab.dir)) hud.setNote(t('game.train.lineEnds'));
      else {
        stopAutopilot();
        useRide(new TrainRide(cab.train, (x, z) => game.worldPkg?.terrainHeightAt(x, z)));
        desktop.yaw = desktop.pitch = 0;
        // no button on the screen stops the train; the one that gets off shows
        if (touch.inUse) hud.setNote('');
        else hud.setNote(t('game.train.riding', { stop: keys('jump'), leave: keys('drive') }));
      }
      return true;
    }
    if (a === 'jump') {
      const { train } = ride;
      if (train.moving) {
        trains.stop(train);
        hud.setNote(t('game.train.stops'));
      } else hud.setNote(trains.goOn(train) ? t('game.train.goesOn') : t('game.train.lineEnds'));
      return true;
    }
    if (a === 'drive') {
      const door = ride.door();
      if (!door) hud.setNote(t('game.train.noExit'));
      else {
        jumps.put(door.x, door.y + 0.1, door.z, door.yaw);
        atTrain = true;
      }
      return true;
    }
    // the feet and the levels of the house wait until one is off the train
    return a === 'fly' || a === 'crouch' || a === 'stairs' || a.startsWith('level-') || a.startsWith('design');
  }

  /** The trains of a frame, before the camera that may follow one. */
  function updateTrains(dt: number): void {
    const trains = game.worldPkg?.trains;
    if (!trains || !game.walker) return;
    trainTime += dt;
    trains.update(trainTime, camera.getWorldPosition(camPos), game.driving?.active ? game.driving.vehicle.position : game.walker.position);
    if (rideNow() || game.driving?.active || game.walker.fly || game.races?.racing) return;
    const at = !!trains.cabAt(game.walker.position);
    if (at && !atTrain) hud.setNote(t('game.train.start', { keys: keys('drive') }));
    atTrain = at;
  }

  /** A frame with a train: the camera follows it, and the world loads around it. */
  function updateRide(r: TrainRide, dt: number): void {
    const pad = padIntent();
    desktop.yaw -= desktop.value('turn') * TURN_SPEED * dt + pad.look.x * PAD_TURN * dt;
    desktop.pitch = Math.max(-1.1, Math.min(0.2, desktop.pitch + desktop.value('look') * TURN_SPEED * 0.6 * dt + pad.look.y * PAD_PITCH * dt));
    const pose = r.camera(dt, desktop.yaw, desktop.pitch);
    game.walker!.position.set(pose.x, pose.y - eyeHeight, pose.z);
    game.walker!.velocityY = 0;
    rig.position.copy(game.walker!.position);
    rig.rotation.y = pose.yaw;
    camera.position.y = eyeHeight;
    camera.rotation.set(pose.pitch, 0, 0);
  }

  return { toggleDriving, leaveCar, updateDriving, trainAction, updateTrains, updateRide };
}
