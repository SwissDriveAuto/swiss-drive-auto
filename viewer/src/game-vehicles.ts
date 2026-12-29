/**
 * Driving and riding: getting into a vehicle and out of it, a frame of driving with its camera, and the trains that the
 * player starts, stops and goes with.
 */
import { Vector3, type Scene, type WebGLRenderer } from 'three';
import { rampLean } from './bike.ts';
import { padText, type ActionId, type Bindings } from './bindings.ts';
import { Driving } from './drive.ts';
import { compassPoint } from './compass.ts';
import { appendText, chipsNode, deviceChips, deviceKeys, renderTrainKeys, type TrainLine } from './controls-help.ts';
import { seatPosition, usesPad, type Seat } from './game-seat.ts';
import type { GameSettings, makeGameSettings } from './game-settings.ts';
import type { GameState } from './game-state.ts';
import type { GameTeleport } from './game-teleport.ts';
import type { Hud } from './hud.ts';
import type { Action } from './input.ts';
import type { Graphics } from './lighting.ts';
import { t, type EngineKey } from './locale.ts';
import type { Part } from './split-layout.ts';
import type { TouchControls } from './touch-controls.ts';
import { TrainAim, type AimHost } from './train-aim.ts';
import { TrainLabels } from './train-labels.ts';
import { TrainRide } from './train-ride.ts';
import type { VehicleInput } from './vehicle.ts';
import type { Train } from './trains.ts';
import type { CompositeWorld } from './world.ts';

/** Keyboard turn rate, radians per second. */
export const TURN_SPEED = 1.8;
/** Gamepad look rates at full right-stick deflection, radians per second. */
export const PAD_TURN = 2.6;
export const PAD_PITCH = 1.8;

/** What stands on the screen about trains for one person: it is written again only when this changes. */
interface TrainShown {
  train: Train | undefined;
  dir: 1 | -1;
  moving: boolean;
  s: number;
  line: TrainLine['at'] | undefined;
  stands: boolean;
  pad: boolean;
  touch: boolean;
  bindings: Bindings | undefined;
  layout: ReadonlyMap<string, string> | undefined;
}

export interface GameVehiclesHost {
  container: HTMLElement;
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
  /** Says something in the part of a person on the split screen. */
  say(seat: Seat, text: string): void;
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

  const labels = new TrainLabels((person) => {
    const seat = game.seats[person];
    if (seat) trainAction(seat, 'drive');
  });
  host.container.append(labels.root);

  /** The roofs of the platforms are lower than this over the middle of a train, m: from above they do not hide it. */
  const PLATFORM_ROOFS = 6;
  const seen = new Vector3();
  /** What hides a train: only buildings and the ground. */
  const walls = world.subset((name) => name === 'house' || name === 'interior' || name.startsWith('buildings/'));
  const aimHost: AimHost = {
    clear(from, to) {
      const ground = game.worldPkg?.terrainHeightAt;
      const under = ground?.(from.x, from.z);
      // (in a tunnel the hill is over the eye)
      if (ground && !(under !== undefined && under > from.y))
        for (let k = 0.25; k < 1; k += 0.25) {
          const h = ground(from.x + (to.x - from.x) * k, from.z + (to.z - from.z) * k);
          if (h !== undefined && h > from.y + (to.y - from.y) * k + 0.3) return false;
        }
      const over = from.y - to.y;
      return !walls.blocks(from, over > PLATFORM_ROOFS ? seen.lerpVectors(to, from, PLATFORM_ROOFS / over) : to);
    },
    canGo: (train, dir) => !!game.worldPkg?.trains.canGo(train, dir),
  };
  const aims = new WeakMap<Seat, TrainAim>();
  function aimOf(seat: Seat): TrainAim {
    let aim = aims.get(seat);
    if (!aim) aims.set(seat, (aim = new TrainAim(aimHost)));
    return aim;
  }
  const shown = new WeakMap<Seat, TrainShown>();
  const eye = new Vector3();
  const look = new Vector3();

  /** The keys and buttons of a person: a half of the keyboard has its own. */
  const bindingsOf = ({ desktop }: Seat): Bindings => (desktop.half ? desktop.keyBindings : prefs.settings.bindings);
  /** The key of an action for a note about a train: the sign on a touch screen, else the button or the key of the device in use. */
  const trainKeys = (seat: Seat, id: ActionId): string => touch.sign(id) ?? deviceKeys(bindingsOf(seat), id, usesPad(seat), applied.keyLayout);
  /** The line of keys is on the screen: the notes that say the same stay away. */
  const lineShows = (): boolean => prefs.options().helpLevel > 0 && !touch.inUse;
  const shared = (): boolean => game.seats.length > 1;
  const tell = (seat: Seat, text: string): void => (shared() ? host.say(seat, text) : hud.setNote(text));

  /** What a key does with the train that the person looks at, and on a train; true when it was for the train. */
  function trainAction(seat: Seat, a: Action): boolean {
    const trains = game.worldPkg?.trains;
    const { walker, ride } = seat;
    if (!trains || !walker || seat.driving?.active || renderer.xr.isPresenting) return false;
    if (!ride) {
      const { train, dir } = aimOf(seat);
      if (a !== 'drive' || !train || !trains.enabled || game.races?.racing) return false;
      if (!train.moving && !trains.start(train, dir)) tell(seat, t('game.train.lineEnds'));
      else getOn(seat, train);
      return true;
    }
    if (a === 'jump') {
      const { train } = ride;
      if (train.moving) {
        trains.stop(train);
        tell(seat, t('game.train.stops'));
      } else tell(seat, trains.goOn(train) ? t('game.train.goesOn') : t('game.train.lineEnds'));
      return true;
    }
    // (on the split screen nobody walks: who gets off flies)
    if (a === 'fly' || (a === 'drive' && shared())) {
      flyAway(seat);
      return true;
    }
    if (a === 'drive') {
      const door = ride.door();
      if (!door) hud.setNote(t('game.train.noExit'));
      else {
        walker.fly = false;
        hud.setNote('');
        jumps.put(door.x, door.y + 0.1, door.z, door.yaw);
      }
      return true;
    }
    // the feet and the levels of the house wait until one is off the train
    return a === 'crouch' || a === 'stairs' || a.startsWith('level-') || a.startsWith('design');
  }

  /** The person goes with a train, seen from outside. */
  function getOn(seat: Seat, train: Train): void {
    if (seat === game.seats[0]) stopAutopilot();
    seat.ride = new TrainRide(train, (x, z) => game.worldPkg?.terrainHeightAt(x, z));
    // (on the split screen who drives no vehicle is in the air for all that asks)
    seat.walker!.fly = shared();
    seat.desktop.yaw = seat.desktop.pitch = 0;
    // no button on the screen stops the train; the one that gets off shows
    if (touch.inUse || lineShows()) tell(seat, '');
    else tell(seat, t('game.train.riding', { stop: trainKeys(seat, 'jump'), leave: trainKeys(seat, 'drive'), fly: trainKeys(seat, shared() ? 'drive' : 'fly') }));
  }

  /** From the train into the air, where the camera is; the train goes on. */
  function flyAway(seat: Seat): void {
    const { walker, desktop, rig, camera } = seat;
    if (!seat.ride || !walker) return;
    seat.ride = undefined;
    walker.fly = true;
    walker.velocityY = 0;
    desktop.yaw = rig.rotation.y;
    desktop.pitch = camera.rotation.x;
    tell(seat, t('game.train.left'));
  }

  /** The trains of a frame, before the camera that may follow one. */
  function updateTrains(dt: number): void {
    const trains = game.worldPkg?.trains;
    const seat = game.seats[0];
    if (!trains || !seat.walker) return;
    trainTime += dt;
    cameras.length = game.seats.length;
    for (let i = 0; i < cameras.length; i++) {
      const { camera, ride } = game.seats[i]!;
      camera.getWorldPosition((cameras[i] ??= new Vector3()));
      if (ride) ride.train.riddenAt = trainTime;
    }
    // (they are drawn for everybody, and wait near the first seat only)
    trains.update(trainTime, cameras, seatPosition(seat));
  }

  /**
   * Per frame, once the cameras are at their new places: which train each person looks at, its label, and the line of
   * keys. `covered`: a box, an editor or the map is open; `hides`: something is over the part of one person.
   */
  function updateTrainHelp(parts: readonly Part[], covered: boolean, hides: (seat: Seat) => boolean): void {
    const fresh = labels.place(parts);
    const trains = game.worldPkg?.trains;
    const off = covered || !trains?.enabled || !!game.races?.racing || renderer.xr.isPresenting;
    for (let i = 0; i < game.seats.length; i++) {
      const seat = game.seats[i]!;
      const { walker, ride, driving, camera } = seat;
      const aim = aimOf(seat);
      const none = off || !walker || !!driving?.active || (shared() && hides(seat));
      if (none || ride) aim.clear();
      else {
        camera.getWorldPosition(eye);
        camera.getWorldDirection(look);
        aim.update(trains!.list, eye, look, walker.fly, trainTime, driving?.placed ? driving.vehicle.position : undefined);
      }
      showHelp(i, seat, aim, none ? undefined : ride ? 'ride' : aim.near ? 'near' : undefined, fresh);
      if (aim.train) labels.move(i, aim.at, camera);
    }
  }

  /** Writes the label and the line of a person, when something of them changed. */
  function showHelp(person: number, seat: Seat, aim: TrainAim, at: TrainLine['at'] | undefined, fresh: boolean): void {
    let was = shown.get(seat);
    if (!was) shown.set(seat, (was = { train: undefined, dir: 1, moving: false, s: 0, line: undefined, stands: false, pad: false, touch: false, bindings: undefined, layout: undefined }));
    const { train } = aim;
    const moving = !!train?.moving;
    const s = train && !moving ? train.s : 0;
    const line = lineShows() ? at : undefined;
    const stands = !!seat.ride && !seat.ride.train.moving;
    const pad = usesPad(seat);
    const bindings = bindingsOf(seat);
    const layout = applied.keyLayout;
    const names = fresh || was.pad !== pad || was.touch !== touch.inUse || was.bindings !== bindings || was.layout !== layout;
    const labelNew = names || was.train !== train || was.dir !== aim.dir || was.moving !== moving || was.s !== s;
    const lineNew = names || was.line !== line || was.stands !== stands;
    if (!labelNew && !lineNew) return;
    Object.assign(was, { train, dir: aim.dir, moving, s, line, stands, pad, touch: touch.inUse, bindings, layout } satisfies TrainShown);
    if (labelNew) {
      const el = labels.label(person, !!train, touch.inUse);
      if (el && train) appendText(el, labelText(train, aim.dir), { keys: chipsNode(touch.inUse ? [] : deviceChips(bindings, 'drive', pad, layout)) });
    }
    if (!lineNew) return;
    const what: TrainLine | undefined = line === 'ride' ? { at: line, stands, shared: shared() } : line && { at: line };
    // (a player alone has it in the place of the keys of the car)
    if (person === 0) applied.showTrainLine(shared() ? undefined : what, pad);
    const el = labels.line(person, shared() && !!what);
    if (el && what && shared()) renderTrainKeys(el, bindings, what, pad, layout);
  }

  /** What the button does with a train: it gets on one that goes, and starts one that stands, in the direction that it names. */
  function labelText(train: Train, dir: 1 | -1): string {
    if (train.moving) return t('game.train.label.getOn');
    const place = game.worldPkg?.trains.nextStop(train, dir);
    if (place) return t('game.train.label.to', { place });
    const at = train.end(dir);
    return t('game.train.label.towards', { direction: compassPoint((Math.atan2(at.dx * dir, -at.dz * dir) * 180) / Math.PI) });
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

  return { makeDriving, toggleDriving, getIn, leaveCar, updateDriving, trainAction, flyAway, updateTrains, updateTrainHelp, updateRide };
}
