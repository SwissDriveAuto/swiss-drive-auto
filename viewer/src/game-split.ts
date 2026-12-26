/**
 * The split screen: a second person gets a vehicle beside the first one, and each has half of the screen (game-frame.ts
 * draws both). Both only drive, freely or a race together (split-race.ts). The first person is the one who plays alone too:
 * what one person does (the house, walking, the map's teleport) stays theirs, and what takes them out of their vehicle ends
 * the split screen.
 */
import type { Scene } from 'three';
import type { Driving } from './drive.ts';
import { chosenVehicle, padOptions, type GameSettings, type makeGameSettings } from './game-settings.ts';
import { makeSeat, useSource, type Seat } from './game-seat.ts';
import type { GameState } from './game-state.ts';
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
import type { SplitPerson, SplitRacer } from './split-join.ts';
import { placeBeside, type Place } from './split-place.ts';
import { Walker } from './walker.ts';
import type { CompositeWorld } from './world.ts';

/** The game's container has this class while the screen is split (style.css hides what belongs to one person). */
export const SPLIT_CLASS = 'split-screen';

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
  applied: Pick<ReturnType<typeof makeGameSettings>, 'keyLayout' | 'chooseVehicle' | 'useControls' | 'usePhysics' | 'useVehicleLooks'>;
  vehicleArea(): Pick<ReturnType<typeof makeGameVehicles>, 'makeDriving' | 'toggleDriving'>;
  /** The players of this computer, when the game has them. */
  players: LocalPlayers | undefined;
  /** A finger is the first pointer of this device. */
  coarsePointer: boolean;
  onAction(seat: Seat, a: Action, source?: 'pad'): void;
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
  const { container, game, seats, scene, world, graphics, keyboard, hud, prefs, applied, updatePause, signal } = host;
  const first = seats[0];
  /** The second person's vehicle is on its way. */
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
    vehicle: () => chosenVehicle(prefs.options()),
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

  /** Whether two people can play here: on a map with roads, and not with a finger only. */
  const possible = (): boolean => host.canPlay() && !!game.scenery?.hasRoads && (!host.coarsePointer || keyboardSeen || hasGamepad());

  /** The dialog where both join, or why not now. */
  function open(): void {
    if (isOn() || starting || !possible() || host.placingHouse()) return;
    if (game.races?.racing) return hud.setNote(t('game.race.on'));
    if (game.designer?.on) return hud.setNote(t('game.split.editor'));
    dialog.open();
  }

  // ---------------------------------------------------------------- the second vehicle

  /** A free place beside the first vehicle for `d`, else that of the nearest road (undefined). */
  function placeFor(d: Driving): Place | undefined {
    const v = first.driving!.vehicle;
    const { x, y, z } = v.position;
    return placeBeside(
      { x, y, z, yaw: v.yaw },
      placeWorld(d, y, v.level),
    );
  }

  /** Puts the second person beside the first one; false when there is no road at all. */
  function putBeside(second: Seat, d: Driving): boolean {
    const v = first.driving!.vehicle;
    second.walker!.position.copy(v.position);
    second.desktop.yaw = second.desktop.pitch = 0;
    return !d.enter(second.walker!, v.yaw, placeFor(d));
  }

  // ---------------------------------------------------------------- start and end

  /** Splits the screen between two people. */
  async function start([one, two]: readonly [SplitPerson, SplitPerson]): Promise<void> {
    if (isOn() || starting) return;
    starting = true;
    try {
      const { makeDriving, toggleDriving } = host.vehicleArea();
      if (one.vehicle !== chosenVehicle(prefs.options())) applied.chooseVehicle(one.vehicle);
      // (it says itself why there is no driving here)
      if (!first.driving?.active) await toggleDriving(first);
      if (game.disposed || !first.driving?.active) return;
      const gamepad = new GamepadInput((a) => host.onAction(second, a, 'pad'), padOptions(prefs.options()), prefs.settings.bindings);
      const walker = new Walker(world, { ...first.walker!.options });
      const d = await makeDriving({ walker, gamepad });
      if (typeof d === 'string') return hud.setNote(d);
      // meanwhile the first one may have got out, or something else began
      if (game.disposed || !first.driving?.active || !host.canPlay() || game.races?.racing) return remove(d);
      const second = makeSeat(scene, { desktop: new DesktopInput(keyboard, (a) => host.onAction(second, a)), gamepad });
      Object.assign(second, { walker, driving: d, vehicle: two.vehicle } satisfies Partial<Seat>);
      second.camera.far = first.camera.far;
      d.switchTo(two.vehicle);
      if (!putBeside(second, d)) {
        leave(second);
        return hud.setNote(t('game.split.noRoom'));
      }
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
      if (document.pointerLockElement) document.exitPointerLock();
      say(t('game.split.started'));
    } finally {
      starting = false;
    }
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
    useSource(first, ANY_INPUT);
    container.classList.remove(SPLIT_CLASS);
    container.classList.toggle('gamepad', first.gamepad.active);
    hud.replaceNote(said, '');
  }

  /** The first person was put somewhere else: the second one comes along. */
  function follow(): void {
    const second = seats[1];
    if (second?.driving && first.driving?.active) putBeside(second, second.driving);
  }

  /** While the screen is split: says that both only drive (for what one person alone can do). */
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
      const own = seats[i]!.driving?.vehicle.drawn;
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
