/**
 * Driving and riding: getting into a vehicle and out of it, a frame of driving with its camera, and the trains that the
 * player starts, stops and goes with.
 */
import { Vector3, type Scene, type WebGLRenderer } from 'three';
import { rampLean } from './bike.ts';
import { padText, type ActionId } from './bindings.ts';
import { Driving } from './drive.ts';
import { deviceKeys, type TrainLine } from './controls-help.ts';
import { seatPosition, usesPad, type Seat } from './game-seat.ts';
import type { GameSettings, makeGameSettings } from './game-settings.ts';
import type { GameState } from './game-state.ts';
import type { GameTeleport } from './game-teleport.ts';
import type { Hud } from './hud.ts';
import type { Action } from './input.ts';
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

/** The line of keys shows beside a waiting train this near, on foot and in the air, m. */
const TRAIN_NEAR = { foot: 14, air: 40 } as const;

export interface GameVehiclesHost {
  game: Pick<GameState, 'disposed' | 'worldPkg' | 'scenery' | 'seats' | 'nav' | 'races'>;
  renderer: WebGLRenderer;
  scene: Scene;
  /** The eyes above the feet, m. */
  eyeHeight: number;
  world: CompositeWorld;
  graphics: Graphics;
  touch: TouchControls;
  hud: Hud;
  prefs: GameSettings;
  applied: Pick<ReturnType<typeof makeGameSettings>, 'usePhysics' | 'useVehicleLooks' | 'useVehicleOptions' | 'tellVehicleProblem' | 'showTrainLine' | 'keyLayout'>;
  jumps: Pick<GameTeleport, 'put'>;
  /** The key of an action for a note: the sign on a touch screen, else the key. */
  keys(id: ActionId): string;
  /** The keys of an action, '' when none is bound. */
  boundKeys(id: ActionId): string;
  /** A key hint that shows up on its own: only with all notes on. */
  showHint(text: string): void;
  /** While the house or an object is placed: says that this must end first. */
  placingHouse(): boolean;
  /** Ends a walk that the game does for the player. */
  stopAutopilot(): void;
}

export function makeGameVehicles(host: GameVehiclesHost) {
  const { game, renderer, scene, eyeHeight, world, graphics, touch, hud, prefs, applied, jumps } = host;
  const { keys, boundKeys, showHint, placingHouse, stopAutopilot } = host;
  const { usePhysics, useVehicleLooks, useVehicleOptions, tellVehicleProblem } = applied;

  /** The time of the trains, s: it stands still while the map is open. */
  let trainTime = 0;
  /** The player on foot is at the end of a waiting train (the note comes once). */
  let atTrain = false;
  /** Of all seats, for the trains. */
  const cameras: Vector3[] = [];

  /** Loads the road centrelines and makes the driving mode, or says why it cannot. `around`: also waits for the roads near the walker (they are there already for a vehicle that is put beside another one). */
  async function makeDriving({ walker, gamepad }: Pick<Seat, 'walker' | 'gamepad'>, around = true): Promise<Driving | string> {
    if (!game.scenery) return t('game.drive.needsMap');
    const dr = await game.scenery.driveRoads();
    if (typeof dr === 'string') return dr;
    // a world package: wait for the road tiles around the player
    if (dr.around && walker && around) {
      hud.setNote(t('game.drive.loadingRoads'));
      await dr.around(walker.position.x, walker.position.z);
    }
    const d = new Driving(
      {
        roads: dr.roads,
        terrainHeightAt: game.scenery.terrainHeightAt,
        ...(dr.barriers ? { barriers: dr.barriers } : {}),
        ...(dr.collarRoofAt ? { collarRoofAt: dr.collarRoofAt } : {}),
        ...(dr.underground ? { underground: dr.underground } : {}),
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
    // (two people see it in their own picture; the note would not say whose it is)
    const note = (text: string) => game.seats.length === 1 && hud.setNote(text);
    d.bike.onCrash = (cause) => {
      note(t(`game.crash.${cause}`));
      gamepad.rumble(1, 0.8, 450);
    };
    for (const v of [d.car, d.kart])
      v.onCrash = () => {
        note(t(`game.crash.${v.kind}Fast`));
        gamepad.rumble(1, 0.8, 450);
      };
    game.races?.attach(d);
    return d;
  }

  /** Gets in or out; `back`: in, where the vehicle stood on an earlier visit. */
  async function toggleDriving(seat: Seat, back?: { x: number; y: number; z: number; yaw: number }): Promise<void> {
    if (renderer.xr.isPresenting) return; // desktop only
    if (seat.driving?.active) return leaveCar(seat);
    const why = await getIn(seat, back);
    if (why) hud.setNote(why);
  }

  /** Gets into the vehicle, or returns why not ('' when it is said already, or there is nothing to say). `wanted`: asked once the roads are there, false when it is too late for it. */
  async function getIn(seat: Seat, back?: { x: number; y: number; z: number; yaw: number }, wanted = () => true): Promise<string> {
    const { walker, desktop, gamepad } = seat;
    if (!walker || placingHouse()) return '';
    seat.ride = undefined;
    stopAutopilot();
    seat.drivingLoad ??= makeDriving(seat).catch((err: unknown) => {
      seat.drivingLoad = undefined;
      return t('game.drive.roadsFailed', { message: err instanceof Error ? err.message : String(err) });
    });
    const d = await seat.drivingLoad;
    if (game.disposed || !wanted()) return '';
    if (typeof d === 'string') {
      // not kept: the roads may come later (a neighbouring block joins)
      seat.drivingLoad = undefined;
      return d;
    }
    // someone who got on a train meanwhile stays there
    if (seat.ride) return '';
    seat.driving = d;
    usePhysics(prefs.options());
    useVehicleLooks();
    useVehicleOptions(seat, prefs.options());
    const msg = d.enter(walker, desktop.yaw, back);
    if (msg) return msg;
    // while driving, the mouse look turns the camera around the car
    desktop.yaw = desktop.pitch = 0;
    if (seat.driveHud) seat.driveHud.visible = true;
    if (touch.inUse) {
      if (!tellVehicleProblem(d.kind, prefs.options())) showHint(t('game.touch.hint.drive'));
      return '';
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
    return '';
  }

  function leaveCar({ rig, camera, desktop, driveHud, walker, driving }: Seat): void {
    if (!driving || !walker) return;
    // the run ends first: the walker is put clear of the free drive's obstacles, not of the race's
    if (game.races?.racing) game.races.abort(t('races.run.leftCar'), 'left-vehicle');
    const yaw = driving.exit(walker);
    if (driveHud) driveHud.visible = false;
    desktop.yaw = yaw;
    desktop.pitch = 0;
    rig.position.copy(walker.position);
    rig.rotation.y = yaw;
    camera.rotation.set(0, 0, 0);
    showHint(touch.inUse ? t('game.touch.hint.foot') : t('game.hint.onFoot', { fly: keys('fly'), drive: keys('drive') }));
  }

  /** A frame of driving: the vehicle (unless `hold`: it waits for the map data under it, `waitForData`), then the camera, which follows it either way (the streaming loads around the camera). */
  function updateDriving(seat: Seat, dt: number, now: number, hold = false): void {
    const { rig, camera, desktop: k, gamepad, driveHud, padIntent: pad } = seat;
    const d = seat.driving!;
    const bike = d.kind === 'bike';
    if (!hold) {
      // keyboard and pad add up; the pad's triggers and stick stay analogue
      const throttle = Math.max(-1, Math.min(1, k.value('throttle') + pad.throttle));
      const steer = Math.max(-1, Math.min(1, k.value('steer') + pad.steer));
      // the motorbike: the lean keys ramp (a held key gives a controllable wheelie), the pad's right stick up / down is analogue
      seat.keyLean = rampLean(seat.keyLean, bike ? Math.max(-1, Math.min(1, k.value('lean'))) : 0, dt);
      const lean = Math.max(-1, Math.min(1, seat.keyLean + (bike ? pad.lean : 0)));
      const input: VehicleInput = { throttle, steer, handbrake: k.held('handbrake') || pad.handbrake, lean };
      seat.controls = input;
      d.update(dt, input, seat.walker);
      // a knock on the pad when the car runs into something at more than a crawl, as hard as the speed before the hit
      const hit = d.vehicle.hit;
      if (hit && !seat.wasHit && seat.lastSpeed > 1.5) gamepad.rumble(Math.min(1, 0.2 + seat.lastSpeed / 15), 0.5, 220);
      seat.wasHit = hit;
      seat.lastSpeed = Math.abs(d.vehicle.speed);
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
    // (a split screen has displays of its own)
    if (!driveHud || game.seats.length > 1) return;
    driveHud.route = game.nav?.minimapRoute;
    driveHud.race = game.races?.hud();
    driveHud.update(d, now, camera);
    seat.wheelieMeter?.update(bike ? d.bike : undefined);
  }

  // ---------------------------------------------------------------- trains

  /** The key of an action for a note about a train: the sign on a touch screen, else the button or the key of the device in use. */
  const trainKeys = (seat: Seat, id: ActionId): string => touch.sign(id) ?? deviceKeys(prefs.settings.bindings, id, usesPad(seat), applied.keyLayout);
  /** The line of keys is on the screen: the notes that say the same stay away. */
  const lineShows = (): boolean => prefs.options().helpLevel > 0 && !touch.inUse;

  /** What a key does at the end of a waiting train, and with a train; true when it was for the train. */
  function trainAction(seat: Seat, a: Action): boolean {
    const trains = game.worldPkg?.trains;
    const { walker, ride, desktop } = seat;
    if (!trains || !walker || seat.driving?.active || renderer.xr.isPresenting) return false;
    if (!ride) {
      const cab = a === 'drive' && !walker.fly && !game.races?.racing ? trains.cabAt(walker.position) : undefined;
      if (!cab) return false;
      if (!trains.start(cab.train, cab.dir)) hud.setNote(t('game.train.lineEnds'));
      else {
        stopAutopilot();
        seat.ride = new TrainRide(cab.train, (x, z) => game.worldPkg?.terrainHeightAt(x, z));
        desktop.yaw = desktop.pitch = 0;
        // no button on the screen stops the train; the one that gets off shows
        if (touch.inUse || lineShows()) hud.setNote('');
        else hud.setNote(t('game.train.riding', { stop: trainKeys(seat, 'jump'), leave: trainKeys(seat, 'drive') }));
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
    const seat = game.seats[0];
    const { walker } = seat;
    if (!trains || !walker) return;
    trainTime += dt;
    cameras.length = game.seats.length;
    for (let i = 0; i < cameras.length; i++) game.seats[i]!.camera.getWorldPosition((cameras[i] ??= new Vector3()));
    // (they are drawn for everybody, and wait near the first seat only: two at one screen drive, they ride no train)
    trains.update(trainTime, cameras, seatPosition(seat));
    if (seat.ride || seat.driving?.active || walker.fly || game.races?.racing) return;
    const at = !!trains.cabAt(walker.position);
    if (at && !atTrain && !lineShows()) hud.setNote(t('game.train.start', { keys: trainKeys(seat, 'drive') }));
    atTrain = at;
  }

  /** What the line of keys is about now; undefined: no train. */
  function trainLine(seat: Seat): TrainLine | undefined {
    const trains = game.worldPkg?.trains;
    const { walker, ride } = seat;
    if (!trains || !walker || game.seats.length > 1 || touch.inUse || renderer.xr.isPresenting || seat.driving?.active || game.races?.racing) return undefined;
    if (ride) return { at: 'ride', stands: !ride.train.moving };
    if (walker.fly) return trains.waitsNear(walker.position, TRAIN_NEAR.air) ? { at: 'air' } : undefined;
    if (trains.cabAt(walker.position)) return { at: 'end' };
    return trains.waitsNear(walker.position, TRAIN_NEAR.foot) ? { at: 'middle' } : undefined;
  }

  /** Per frame: the line of keys near a train and on it. `covered`: a box, an editor or the map is open. */
  function updateTrainLine(covered: boolean): void {
    const seat = game.seats[0];
    applied.showTrainLine(covered ? undefined : trainLine(seat), usesPad(seat));
  }

  /** A frame with a train: the camera follows it, and the world loads around it. */
  function updateRide({ rig, camera, desktop, walker, padIntent: pad }: Seat, r: TrainRide, dt: number): void {
    desktop.yaw -= desktop.value('turn') * TURN_SPEED * dt + pad.look.x * PAD_TURN * dt;
    desktop.pitch = Math.max(-1.1, Math.min(0.2, desktop.pitch + desktop.value('look') * TURN_SPEED * 0.6 * dt + pad.look.y * PAD_PITCH * dt));
    const pose = r.camera(dt, desktop.yaw, desktop.pitch);
    walker!.position.set(pose.x, pose.y - eyeHeight, pose.z);
    walker!.velocityY = 0;
    rig.position.copy(walker!.position);
    rig.rotation.y = pose.yaw;
    camera.position.y = eyeHeight;
    camera.rotation.set(pose.pitch, 0, 0);
  }

  return { makeDriving, toggleDriving, getIn, leaveCar, updateDriving, trainAction, updateTrains, updateTrainLine, updateRide };
}
