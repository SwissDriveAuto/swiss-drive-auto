/**
 * Driving and riding: getting into a vehicle and out of it, a frame of driving with its camera, and the trains that the
 * player starts, stops and goes with.
 */
import { Vector3, type Scene, type WebGLRenderer } from 'three';
import { rampLean } from './bike.ts';
import { padText, type ActionId, type Bindings } from './bindings.ts';
import { Driving } from './drive.ts';
import { compassPoint } from './compass.ts';
import { appendText, chipsNode, deviceChips, deviceKeys, flyAwayAction, renderTrainKeys, type TrainLine } from './controls-help.ts';
import type { GameHills } from './game-hills.ts';
import { othersVehicles, seatPosition, usesPad, type Seat } from './game-seat.ts';
import type { GameSettings, makeGameSettings } from './game-settings.ts';
import type { GameState } from './game-state.ts';
import type { GameTeleport } from './game-teleport.ts';
import type { Hud } from './hud.ts';
import type { Action } from './input.ts';
import type { Graphics } from './lighting.ts';
import { t, type EngineKey } from './locale.ts';
import { TRAIN_STARTS_KEY } from './storage-keys.ts';
import type { Part } from './split-layout.ts';
import type { TouchControls } from './touch-controls.ts';
import { TrainAim, type AimHost } from './train-aim.ts';
import { TrainLabels } from './train-labels.ts';
import { TrainRide } from './train-ride.ts';
import type { VehicleInput } from './vehicle.ts';
import type { Train } from './trains.ts';
import type { Walker } from './walker.ts';
import type { CompositeWorld } from './world.ts';

/** Keyboard turn rate, radians per second. */
export const TURN_SPEED = 1.8;
/** Gamepad look rates at full right-stick deflection, radians per second. */
export const PAD_TURN = 2.6;
export const PAD_PITCH = 1.8;

/** The texts that name where a train goes: `{place}`, or `{direction}`. */
type WayKey = 'game.train.to' | 'game.train.towards' | 'game.train.label.to' | 'game.train.label.towards' | 'game.train.other.to' | 'game.train.other.towards';
/** The next station of a train that somebody is on is asked this often, s. */
const ASK_AGAIN = 0.5;
/** The label says how to go the other way until so many trains were started. */
const STARTS_TOLD = 3;

/** What stands on the screen about trains for one person: it is written again only when this changes. */
interface TrainShown {
  train: Train | undefined;
  dir: 1 | -1;
  moving: boolean;
  s: number;
  line: TrainLine['at'] | undefined;
  /** Where the train goes that they are on, and when that was asked, s. */
  to: string;
  askedAt: number;
  stands: boolean;
  pad: boolean;
  touch: boolean;
  bindings: Bindings | undefined;
  layout: ReadonlyMap<string, string> | undefined;
}

export interface GameVehiclesHost {
  container: HTMLElement;
  storage: Storage | undefined;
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
  applied: Pick<ReturnType<typeof makeGameSettings>, 'usePhysics' | 'useVehicleLooks' | 'dressVehicles' | 'useVehicleOptions' | 'tellVehicleProblem' | 'showTrainLine' | 'keyLayout'>;
  jumps: Pick<GameTeleport, 'put'>;
  hills: Pick<GameHills, 'list'>;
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
  const { storage, keys, boundKeys, showHint, placingHouse, stopAutopilot } = host;
  const { usePhysics, useVehicleLooks, dressVehicles, useVehicleOptions, tellVehicleProblem } = applied;

  /** The time of the trains, s: it stands still while the map is open. */
  let trainTime = 0;
  /** Of all seats, for the trains. */
  const cameras: Vector3[] = [];

  /** Makes the driving mode, or says why it cannot. The roads can still be on their way (`roadsNear`). */
  async function makeDriving({ gamepad }: Pick<Seat, 'gamepad'>): Promise<Driving | string> {
    if (!game.scenery) return t('game.drive.needsMap');
    const dr = await game.scenery.driveRoads();
    if (typeof dr === 'string') return dr;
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
        roofs: world.subset((name) => name === 'house' || name.startsWith('buildings/')),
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
    d.hills = host.hills.list;
    // as on the ramp of a race
    d.onHill = (from, to) => {
      gamepad.rumble(0.3, 0.8, 250);
      note(t('races.run.boost', { boost: `+${Math.round((to - from) * 3.6)} km/h`, speed: Math.round(to * 3.6) }));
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

  /** The vehicles of `seat`, made when they are first asked for, or why there are none. */
  async function vehiclesOf(seat: Seat): Promise<Driving | string> {
    seat.drivingLoad ??= makeDriving(seat).catch((err: unknown) => t('game.drive.roadsFailed', { message: err instanceof Error ? err.message : String(err) }));
    const d = await seat.drivingLoad;
    // not kept: the roads may come later (a neighbouring block joins)
    if (typeof d === 'string') seat.drivingLoad = undefined;
    return d;
  }

  /** Waits for the roads near a walker when they are not there yet (after a fast flight, in a block that has just opened), and says so. */
  async function roadsNear({ position: { x, z } }: Walker): Promise<void> {
    const dr = await game.scenery?.driveRoads();
    if (!dr || typeof dr === 'string' || !dr.around) return;
    // (mostly they are: then it is silent)
    const slow = setTimeout(() => hud.setNote(t('game.drive.loadingRoads')), 150);
    await dr.around(x, z).finally(() => clearTimeout(slow));
  }

  /**
   * Makes the vehicles of `seat` beside the game, with the chosen looks and their shaders, first those of the one that
   * the person drives: so the game does not stand still when they get in or change the vehicle. What goes wrong is said
   * when they do.
   */
  async function prepare(seat: Seat): Promise<void> {
    const d = await vehiclesOf(seat);
    if (typeof d === 'string' || game.disposed) return;
    const chosen = await dressVehicles(seat, d);
    for (const root of new Set([chosen, d.model.root, d.bikeModel.root, d.kartModel.root])) if (!game.disposed) await renderer.compileAsync(root, seat.camera, scene);
  }

  /** Gets into the vehicle, or returns why not ('' when it is said already, or there is nothing to say). `wanted`: asked once the roads are there, false when it is too late for it. */
  async function getIn(seat: Seat, back?: { x: number; y: number; z: number; yaw: number }, wanted = () => true): Promise<string> {
    const { walker, desktop, gamepad } = seat;
    if (!walker || placingHouse()) return '';
    seat.ride = undefined;
    stopAutopilot();
    const d = await vehiclesOf(seat);
    // (the vehicles are made at the start of the game, wherever that is)
    if (typeof d !== 'string') await roadsNear(walker);
    if (game.disposed || !wanted()) return '';
    if (typeof d === 'string') return d;
    // someone who got on a train meanwhile stays there
    if (seat.ride) return '';
    seat.driving = d;
    usePhysics(prefs.options());
    useVehicleLooks();
    useVehicleOptions(seat, prefs.options());
    const msg = d.enter(walker, desktop.yaw, back, { pitch: desktop.pitch, others: othersVehicles(game.seats, seat) });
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
      hint('jump-hill', 'game.drive.hint.hill'),
      hint('hill-strength', 'game.drive.hint.hillStrength'),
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
      // under the ground nobody sees a train through the ceiling, and the key is for the vehicle that is parked there
      if (game.worldPkg?.garages?.holds(from.x, from.y - eyeHeight, from.z)) return false;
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
  /** When a key of a person was last for a train, in the time of the trains: it stands still within a frame. */
  const pressedAt = new WeakMap<Seat, number>();
  let starts = 0;
  try {
    starts = Number(storage?.getItem(TRAIN_STARTS_KEY)) || 0;
  } catch {
    // (blocked: it counts for this visit)
  }
  const eye = new Vector3();
  const look = new Vector3();

  /** The keys and buttons of a person: a half of the keyboard has its own. */
  const bindingsOf = ({ desktop }: Seat): Bindings => (desktop.half ? desktop.keyBindings : prefs.settings.bindings);
  /** The key of an action for a note about a train: the sign on a touch screen, else the button or the key of the device in use. */
  const trainKeys = (seat: Seat, id: ActionId): string => (shared() ? undefined : touch.sign(id)) ?? deviceKeys(bindingsOf(seat), id, usesPad(seat), applied.keyLayout);
  /** The line of keys is on the screen: the notes that say the same stay away. */
  const shared = (): boolean => game.seats.length > 1;
  /** One player uses a finger: the label is the button. (The split screen has no controls on a touch screen.) */
  const finger = (): boolean => touch.inUse && !shared();
  const lineShows = (): boolean => prefs.options().helpLevel > 0 && !finger();
  const tell = (seat: Seat, text: string): void => (shared() ? host.say(seat, text) : hud.setNote(text));

  /** What a key does with the train that the person looks at, and on a train; true when it was for the train. */
  function trainAction(seat: Seat, a: Action): boolean {
    const trains = game.worldPkg?.trains;
    const { walker, ride } = seat;
    if (!trains || !walker || seat.driving?.active || renderer.xr.isPresenting) return false;
    if (!ride) {
      const { train, dir } = aimOf(seat);
      if (a !== 'drive' || !train || !trains.enabled || game.races?.racing) return false;
      pressedAt.set(seat, trainTime);
      // (the other person's train sent it away in this very frame)
      if (!trains.list.includes(train)) {
        aimOf(seat).clear();
        return true;
      }
      const wasMoving = train.moving;
      if (!wasMoving && !trains.start(train, dir)) tell(seat, t('game.train.lineEnds'));
      else {
        if (!wasMoving) countStart();
        getOn(seat, train);
      }
      return true;
    }
    if (a === 'jump') {
      pressedAt.set(seat, trainTime);
      const { train } = ride;
      if (train.moving) {
        trains.stop(train);
        tell(seat, t('game.train.stops'));
      } else tell(seat, trains.goOn(train) ? t('game.train.goesOn') : t('game.train.lineEnds'));
      return true;
    }
    // (on the split screen nobody walks: who gets off flies)
    if (a === 'fly' || (a === 'drive' && shared())) {
      pressedAt.set(seat, trainTime);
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
    // the line says it, or the buttons on the screen show it
    if (finger() || lineShows()) tell(seat, '');
    else tell(seat, t('game.train.riding', { stop: trainKeys(seat, 'jump'), leave: trainKeys(seat, 'drive'), fly: trainKeys(seat, shared() ? flyAwayAction(bindingsOf(seat), usesPad(seat)) : 'fly') }));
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

  /** Whether a press of this frame was for a train already: another reader of the same button leaves it alone. */
  const usedKey = (seat: Seat): boolean => pressedAt.get(seat) === trainTime;
  /** Whether the key of the vehicle is for a train now. */
  const aimsAtTrain = (seat: Seat): boolean => !!aims.get(seat)?.train;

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
      if (seat.driveHud && !driving?.active) seat.driveHud.rideSpeed = ride && !shared() && !covered && prefs.options().trainSpeed ? ride.train.v : undefined;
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
    if (!was) shown.set(seat, (was = { train: undefined, dir: 1, moving: false, s: 0, line: undefined, to: '', askedAt: -Infinity, stands: false, pad: false, touch: false, bindings: undefined, layout: undefined }));
    const { train } = aim;
    const moving = !!train?.moving;
    const s = train && !moving ? train.s : 0;
    const line = lineShows() ? at : undefined;
    const stands = !!seat.ride && !seat.ride.train.moving;
    const pad = usesPad(seat);
    const bindings = bindingsOf(seat);
    const layout = applied.keyLayout;
    const names = fresh || was.pad !== pad || was.touch !== finger() || was.bindings !== bindings || was.layout !== layout;
    const labelNew = names || was.train !== train || was.dir !== aim.dir || was.moving !== moving || was.s !== s;
    // (the next station changes seldom)
    if (!seat.ride) was.askedAt = -Infinity;
    else if (line && (Math.abs(trainTime - was.askedAt) > ASK_AGAIN || was.stands !== stands)) {
      was.askedAt = trainTime;
      const { train: t } = seat.ride;
      const to = wayText(t, t.dir, game.worldPkg?.trains.destination(t), 'game.train.to', 'game.train.towards');
      if (to !== was.to) {
        was.to = to;
        was.line = undefined;
      }
    }
    const lineNew = names || was.line !== line || was.stands !== stands;
    if (!labelNew && !lineNew) return;
    Object.assign(was, { train, dir: aim.dir, moving, s, line, to: was.to, askedAt: was.askedAt, stands, pad, touch: finger(), bindings, layout } satisfies TrainShown);
    if (labelNew) {
      const el = labels.label(person, !!train, finger());
      if (el && train) appendText(el, labelText(train, aim.dir), { keys: chipsNode(finger() ? [] : deviceChips(bindings, 'drive', pad, layout)) });
      const other = train && otherWay(train, aim.dir);
      if (el && other) el.append(Object.assign(document.createElement('small'), { textContent: other }));
    }
    if (!lineNew) return;
    const what: TrainLine | undefined = line === 'ride' ? { at: line, to: was.to, stands, shared: shared() } : line && { at: line };
    // (a player alone has it in the place of the keys of the car)
    if (person === 0) applied.showTrainLine(shared() ? undefined : what, pad);
    const el = labels.line(person, shared() && !!what);
    if (el && what && shared()) renderTrainKeys(el, bindings, what, pad, layout);
  }

  /** Where a train goes, in a text for a station and one for a direction of the compass (no station that way). */
  function wayText(train: Train, dir: 1 | -1, place: string | undefined, to: WayKey, towards: WayKey): string {
    if (place) return t(to, { place });
    const at = train.end(dir);
    return t(towards, { direction: compassPoint((Math.atan2(at.dx * dir, -at.dz * dir) * 180) / Math.PI) });
  }

  /** What the button does with a train: it gets on one that goes, and rides one that stands in the direction that it names. */
  const labelText = (train: Train, dir: 1 | -1): string =>
    train.moving ? t('game.train.label.getOn') : wayText(train, dir, game.worldPkg?.trains.nextStop(train, dir), 'game.train.label.to', 'game.train.label.towards');

  /** How to go the other way: under the label of the first trains only, and where there is a way back. */
  function otherWay(train: Train, dir: 1 | -1): string {
    const trains = game.worldPkg?.trains;
    const back = -dir as 1 | -1;
    if (starts >= STARTS_TOLD || train.moving || !trains?.canGo(train, back) || prefs.options().notes > 0) return '';
    return wayText(train, back, trains.nextStop(train, back), 'game.train.other.to', 'game.train.other.towards');
  }

  function countStart(): void {
    starts++;
    try {
      storage?.setItem(TRAIN_STARTS_KEY, String(starts));
    } catch {
      // (blocked or full: it counts for this visit)
    }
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

  return { makeDriving, prepare, toggleDriving, getIn, leaveCar, updateDriving, trainAction, flyAway, usedKey, aimsAtTrain, updateTrains, updateTrainHelp, updateRide };
}
