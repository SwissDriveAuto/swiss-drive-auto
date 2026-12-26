/**
 * The split screen: a second person gets a vehicle beside the first one, and each has half of the screen (game-frame.ts
 * draws both). Both drive or fly (split-fly.ts), or drive a race together (split-race.ts). The first person is the one who
 * plays alone too: what one person does (the house, walking) stays theirs, and what takes them out of their vehicle ends the
 * split screen.
 */
import type { Scene } from 'three';
import type { Driving } from './drive.ts';
import { chosenVehicle, padOptions, type GameSettings, type makeGameSettings } from './game-settings.ts';
import { makeSeat, seatFlies, seatPosition, useSource, type Seat } from './game-seat.ts';
import type { GameState } from './game-state.ts';
import type { GameTeleport } from './game-teleport.ts';
import type { makeGameVehicles } from './game-vehicles.ts';
import { GamepadInput } from './gamepad.ts';
import type { Hud } from './hud.ts';
import { ANY_INPUT } from './input-source.ts';
import { DesktopInput, type Action } from './input.ts';
import type { Keyboard } from './keyboard.ts';
import type { Graphics } from './lighting.ts';
import { t } from './locale.ts';
import { hasGamepad, SplitDialog } from './split-dialog.ts';
import { SplitDisplay } from './split-display.ts';
import { placeWorld } from './place-world.ts';
import { FIRST_PLAYER, type LocalPlayers } from './players.ts';
import { SeeThrough, overlap } from './see-through.ts';
import { hoverBehind } from './split-fly.ts';
import type { SplitPerson, SplitRacer } from './split-join.ts';
import { placeBeside, type Place } from './split-place.ts';
import type { DriveVehicle } from './vehicle.ts';
import { Walker } from './walker.ts';
import type { CompositeWorld } from './world.ts';

/** The game's container has this class while the screen is split (style.css hides what belongs to one person). */
export const SPLIT_CLASS = 'split-screen';
/** The start waits this long for the ground and the roads under the first vehicle, ms. */
const GROUND_MS = 12_000;
/** All of the preparation takes this long at most, ms: what comes later is thrown away. */
const PREPARE_MS = 45_000;

export interface GameSplitHost {
  container: HTMLElement;
  game: Pick<GameState, 'disposed' | 'worldPkg' | 'scenery' | 'races' | 'designer'>;
  /** Everybody at the screen: the second person comes and goes. */
  seats: [Seat, ...Seat[]];
  scene: Scene;
  world: CompositeWorld;
  graphics: Graphics;
  keyboard: Keyboard;
  hud: Hud;
  prefs: GameSettings;
  applied: Pick<ReturnType<typeof makeGameSettings>, 'keyLayout' | 'chooseVehicle' | 'choices' | 'useControls' | 'usePhysics' | 'useVehicleLooks'>;
  vehicleArea(): Pick<ReturnType<typeof makeGameVehicles>, 'makeDriving' | 'getIn' | 'leaveCar'>;
  /** The players of this computer, when the game has them. */
  players: LocalPlayers | undefined;
  jumps: Pick<GameTeleport, 'cover' | 'put'>;
  /** A finger is the first pointer of this device. */
  coarsePointer: boolean;
  onAction(seat: Seat, a: Action, source?: 'pad'): void;
  /** How somebody starts a race, for a note. */
  raceKeys(): string;
  /** The game runs and shows the 3D view of the player, not a headset's, a benchmark's or a jump's. */
  canPlay(): boolean;
  /** While the house or an object is placed: says that this must end first. */
  placingHouse(): boolean;
  /** The world goes on after a pause. */
  endPause(): void;
  updatePause(): void;
  signal: AbortSignal;
}

export function makeGameSplit(host: GameSplitHost) {
  const { container, game, seats, scene, world, graphics, keyboard, hud, prefs, applied, jumps, updatePause, signal } = host;
  const first = seats[0];
  /** The split screen is on its way, behind a loading screen. */
  let starting = false;
  /** What each action was told once: it does nothing in the split screen. */
  const told = new Set<Action>();
  let said = '';
  let racers: SplitRacer[] = [];
  let silence: ReturnType<typeof setTimeout> | undefined;
  /** A key was pressed: this device has a keyboard. */
  let keyboardSeen = false;
  window.addEventListener('keydown', () => (keyboardSeen = true), { capture: true, once: true, signal });

  const dialog = new SplitDialog({
    choices: applied.choices,
    bindings: () => prefs.settings.bindings,
    keyLayout: () => applied.keyLayout,
    players: () => host.players && [host.players.current, ...host.players.list.filter((p) => p !== host.players!.current)],
    start: (people) => void start(people),
    onToggle: updatePause,
  });
  const display = new SplitDisplay();
  const seeThrough = new SeeThrough();
  container.append(display.root, dialog.root);

  const isOn = (): boolean => seats.length > 1;

  /** Says `note` for a while: it stands over the picture of one of them. */
  function say(note: string): void {
    said = note;
    hud.setNote(note);
    clearTimeout(silence);
    silence = setTimeout(() => hud.replaceNote(note, ''), 8000);
  }

  /** Says why it does not start, also to who has the notes off: else it would look broken. */
  function tell(why: string): void {
    said = why;
    hud.setNote(why, true);
    clearTimeout(silence);
    silence = setTimeout(() => hud.replaceNote(why, ''), 12_000);
  }

  /** Whether two people can play here: on a map with roads, and not with a finger only. */
  const possible = (): boolean => host.canPlay() && !!game.scenery?.hasRoads && (!host.coarsePointer || keyboardSeen || hasGamepad());

  /** The dialog where both join, or why not now. */
  function open(): void {
    if (isOn() || starting || !possible() || host.placingHouse()) return;
    if (game.races?.racing) return tell(t('game.race.on'));
    if (game.designer?.on) return tell(t('game.split.editor'));
    dialog.open();
  }

  // ---------------------------------------------------------------- the second vehicle

  /** A free place beside `v` for `d`, else that of the nearest road (undefined). */
  function placeFor(d: Driving, v: DriveVehicle): Place | undefined {
    const { x, y, z } = v.position;
    return placeBeside(
      { x, y, z, yaw: v.yaw },
      placeWorld(d, y, v.level),
    );
  }

  /** Puts `who` beside `other`; false when there is no road at all. */
  function putBeside(who: Seat, d: Driving, other: Seat): boolean {
    const at = seatPosition(other);
    const flies = seatFlies(other);
    const yaw = flies ? other.desktop.yaw : other.driving!.vehicle.yaw;
    if (seatFlies(who)) {
      hoverBehind(who, at, yaw);
      return true;
    }
    who.walker!.position.copy(at);
    who.desktop.yaw = who.desktop.pitch = 0;
    // (somebody in the air: the road below them)
    return !d.enter(who.walker!, yaw, flies ? undefined : placeFor(d, other.driving!.vehicle));
  }

  // ---------------------------------------------------------------- start and end

  /** Splits the screen between two people: a loading screen covers the game until both can drive, at the same moment. */
  async function start(people: readonly [SplitPerson, SplitPerson]): Promise<void> {
    if (isOn() || starting) return;
    const not = whyNot();
    if (not) return tell(not);
    starting = true;
    if (document.pointerLockElement) document.exitPointerLock();
    // what is said from now on is about the start
    hud.setNote('');
    try {
      const failed = await jumps.cover(t('game.split.loading'), () => prepare(people));
      if (game.disposed) return;
      if (failed !== undefined) tell(failed);
      else if (isOn()) say(t('game.split.started', { keys: host.raceKeys() }));
    } finally {
      starting = false;
    }
  }

  /** Why two people cannot play now. */
  function whyNot(): string | undefined {
    if (game.races?.racing) return t('game.race.on');
    return host.canPlay() ? undefined : t('game.split.stopped');
  }

  /** Waits until the first vehicle stands on loaded ground; false when it does not come. */
  async function groundThere(run: { over: boolean }): Promise<boolean> {
    for (const until = performance.now() + GROUND_MS; !game.disposed && !run.over && first.driving?.active; await new Promise((r) => setTimeout(r, 50))) {
      const { x, z } = first.driving.vehicle.position;
      if (!game.worldPkg || game.worldPkg.drivableAt(x, z).ok) return true;
      if (performance.now() > until) return false;
    }
    // (they left the vehicle: that is said)
    return true;
  }

  /** Puts both into their vehicles and splits the screen, or says why it cannot: then the game is as it was. */
  async function prepare(people: readonly [SplitPerson, SplitPerson]): Promise<string | undefined> {
    const { leaveCar } = host.vehicleArea();
    const [{ vehicle }] = people;
    const chosen = chosenVehicle(prefs.options());
    const walker = first.walker!;
    const foot = first.driving?.active ? undefined : { x: walker.position.x, y: walker.position.y, z: walker.position.z, yaw: first.desktop.yaw, pitch: first.desktop.pitch, fly: walker.fly };
    if (vehicle !== chosen) applied.chooseVehicle(vehicle);
    const run = { over: false };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<string>((resolve) => {
      timer = setTimeout(() => {
        run.over = true;
        resolve(t('game.split.noMap'));
      }, PREPARE_MS);
    });
    let failed: string | undefined;
    try {
      failed = await Promise.race([bothIn(people, run), late]);
    } catch (err) {
      failed = t('game.drive.roadsFailed', { message: err instanceof Error ? err.message : String(err) });
    } finally {
      clearTimeout(timer);
    }
    if (failed === undefined || game.disposed) return failed;
    if (vehicle !== chosen) applied.chooseVehicle(chosen);
    if (foot && first.driving?.active) {
      leaveCar(first);
      walker.fly = foot.fly;
      jumps.put(foot.x, foot.y, foot.z, foot.yaw);
      first.desktop.pitch = foot.pitch;
    }
    return failed;
  }

  /** Both in their vehicles, or why not. `run.over`: it took too long, and nothing may change any more. */
  async function bothIn(people: readonly [SplitPerson, SplitPerson], run: { over: boolean }): Promise<string | undefined> {
    const why = first.driving?.active ? '' : await host.vehicleArea().getIn(first, undefined, () => !run.over);
    if (game.disposed || run.over) return '';
    if (!first.driving?.active) return why || t('game.split.stopped');
    return (await groundThere(run)) ? addSecond(people, run) : t('game.split.noMap');
  }

  /** The second person beside the first one, or why not. */
  async function addSecond([one, two]: readonly [SplitPerson, SplitPerson], run: { over: boolean }): Promise<string | undefined> {
    const gamepad = new GamepadInput((a) => host.onAction(second, a, 'pad'), padOptions(prefs.options()), prefs.settings.bindings);
    const walker = new Walker(world, { ...first.walker!.options });
    walker.flyFloor = first.walker!.flyFloor;
    const d = await host.vehicleArea().makeDriving({ walker, gamepad }, false);
    if (typeof d === 'string') return d;
    // meanwhile the first one may have got out, or something else began
    const not = game.disposed || run.over || !first.driving?.active ? t('game.split.stopped') : whyNot();
    if (not) {
      remove(d);
      return not;
    }
    const second = makeSeat(scene, { desktop: new DesktopInput(keyboard, (a) => host.onAction(second, a)), gamepad });
    Object.assign(second, { walker, driving: d } satisfies Partial<Seat>);
    second.camera.far = first.camera.far;
    d.switchTo(two.vehicle);
    if (!putBeside(second, d, first)) {
      leave(second);
      return t('game.split.noRoom');
    }
    applied.choices.setKind(seats.length, two.vehicle);
    applied.choices.play(seats.length, true);
    seats.push(second);
    applied.useControls(second);
    applied.usePhysics(prefs.options());
    applied.useVehicleLooks(prefs.options());
    useSource(first, one.source);
    useSource(second, two.source);
    first.desktop.yaw = first.desktop.pitch = 0;
    told.clear();
    // (without players of this computer the first one has the times of who plays alone)
    racers = [one, two].map((p, i) => ({ name: p.player?.name ?? t('game.split.player', { number: i + 1 }), driver: host.players ? p.player?.id : i ? undefined : FIRST_PLAYER }));
    // who goes on alone afterwards is the first person
    if (one.player && one.player.id !== host.players?.current.id) void host.players?.choose(one.player.id).catch((err: unknown) => console.warn('[players] the driver was not saved', err));
    container.classList.add(SPLIT_CLASS);
    return undefined;
  }

  /** The vehicles of somebody who leaves. */
  function remove(d: Driving): void {
    game.races?.detach(d);
    for (const { root } of [d.model, d.bikeModel, d.kartModel]) graphics.release(root);
    d.dispose();
  }

  function leave(second: Seat): void {
    second.desktop.dispose();
    second.rig.removeFromParent();
    if (second.driving) remove(second.driving);
  }

  /** One player again: the first person goes on where they are, with everything. */
  function end(): void {
    if (!isOn()) return;
    host.endPause();
    if (game.races?.together) game.races.abort('');
    seeThrough.dispose();
    leave(seats.pop()!);
    applied.choices.play(seats.length, false);
    useSource(first, ANY_INPUT);
    container.classList.remove(SPLIT_CLASS);
    container.classList.toggle('gamepad', first.gamepad.active);
    hud.replaceNote(said, '');
  }

  /** The first person was put somewhere else: the second one comes along. */
  function follow(): void {
    const second = seats[1];
    if (second?.driving && first.driving) putBeside(second, second.driving, first);
  }

  /** Puts one of them beside another one; false when there is no place. */
  function beside(who: Seat, other: Seat): boolean {
    return !!who.driving && !!other.driving && putBeside(who, who.driving, other);
  }

  /** While the screen is split: says that both only drive and fly (for what one person alone can do). */
  function refuses(): boolean {
    if (isOn()) say(t('game.split.onlyDrive'));
    return isOn();
  }

  return {
    get on() {
      return isOn();
    },
    dialog,
    display,
    /** Who they are, in the order of the seats. */
    get racers(): readonly SplitRacer[] {
      return isOn() ? racers : [];
    },
    /** Just before the picture of person `i` is drawn: a vehicle in the same place is half see-through. */
    beforePicture(i: number): void {
      const own = seatFlies(seats[i]!) ? undefined : seats[i]!.driving?.vehicle.drawn;
      seats.forEach(({ driving }, j) => {
        if (own && driving && j !== i && overlap(own, driving.vehicle.drawn)) for (const { root } of [driving.model, driving.bikeModel, driving.kartModel]) seeThrough.show(root);
      });
    },
    afterPicture: () => seeThrough.restore(),
    /** The entry of the menu: what it does now, or undefined when there is none. */
    entry: (): { ends: boolean; run(): void } | undefined => (isOn() ? { ends: true, run: end } : possible() ? { ends: false, run: open } : undefined),
    open,
    start,
    end,
    follow,
    beside,
    refuses,
    /** An action that nobody has in the split screen: says so once for each. */
    refuseAction(a: Action): void {
      if (told.has(a)) return;
      told.add(a);
      refuses();
    },
    dispose(): void {
      clearTimeout(silence);
      seeThrough.dispose();
      dialog.dispose();
    },
  };
}
