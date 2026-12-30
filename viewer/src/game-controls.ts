/**
 * The controls: what each action of a key, a button of the gamepad or a touch does, the gamepad of a frame, and the
 * hints that show up on their own.
 */
import type { WebGLRenderer } from 'three';
import { actionOwner, padText, type ActionId } from './bindings.ts';
import type { Benchmark } from './benchmark-run.ts';
import type { ConfirmDialog } from './confirm-dialog.ts';
import type { GameHills } from './game-hills.ts';
import type { makeGameHouse } from './game-house.ts';
import type { makeGameMap } from './game-map.ts';
import type { GameMenu } from './game-menu.ts';
import type { makeGameObjects } from './game-objects.ts';
import type { GamePause } from './game-pause.ts';
import type { makeRaceDialogs } from './game-race-dialogs.ts';
import { seatFlies, type Seat } from './game-seat.ts';
import { chosenVehicle, type GameSettings, type makeGameSettings } from './game-settings.ts';
import type { GameState } from './game-state.ts';
import type { makeGameSplit } from './game-split.ts';
import type { makeSplitRace } from './split-race.ts';
import type { makeGameWalk } from './game-walk.ts';
import type { GameFeatures } from './game.ts';
import type { PadMode, PadState } from './gamepad.ts';
import { inUse } from './gamepad.ts';
import type { Hud } from './hud.ts';
import type { Action } from './input.ts';
import { t } from './locale.ts';
import type { LocationHud } from './location-hud.ts';
import { SecondPad } from './second-pad.ts';
import type { SettingsPage } from './settings-page.ts';
import { HELP_TOLD_KEY } from './storage-keys.ts';
import type { SplitFly } from './split-fly.ts';
import type { SplitMaps } from './split-maps.ts';
import type { SplitVehicles } from './split-vehicles.ts';
import type { TouchControls } from './touch-controls.ts';
import { addTouch } from './touch-mapper.ts';

/** How long the note at the first start says which key shows all keys, ms. */
const HELP_NOTE_MS = 10_000;

type RaceDialogs = ReturnType<typeof makeRaceDialogs>;

export interface GameControlsHost {
  /** An element of the game's markup, by id. */
  $(id: string): HTMLElement;
  container: HTMLElement;
  game: Pick<GameState, 'seats' | 'worldPkg' | 'scenery' | 'nav' | 'races' | 'designer'>;
  features: Required<GameFeatures>;
  signal: AbortSignal;
  storage: Storage | undefined;
  /** Whether roads and paths are drawn at the start. */
  startsWithRoads: boolean;
  /** A finger is the first pointer of this device. */
  coarsePointer: boolean;
  renderer: WebGLRenderer;
  touch: TouchControls;
  hud: Hud;
  locationHud: LocationHud;
  menu: Pick<GameMenu, 'isOpen'>;
  settingsPage: Pick<SettingsPage, 'isOpen' | 'toggle'>;
  confirmDialog: ConfirmDialog;
  boardDialog: RaceDialogs['boardDialog'];
  players: RaceDialogs['players'];
  playersDialog: RaceDialogs['playersDialog'];
  prefs: GameSettings;
  applied: ReturnType<typeof makeGameSettings>;
  walkArea: Pick<ReturnType<typeof makeGameWalk>, 'currentLevelIndex' | 'setLevel' | 'walkStairs'>;
  houseArea: ReturnType<typeof makeGameHouse>;
  mapArea: Pick<ReturnType<typeof makeGameMap>, 'toggle' | 'teleportToDestination'>;
  objectArea: Pick<ReturnType<typeof makeGameObjects>, 'placer'>;
  bench: Pick<Benchmark, 'running'>;
  pause: Pick<GamePause, 'on' | 'action'>;
  split: Pick<ReturnType<typeof makeGameSplit>, 'on' | 'dialog' | 'refuseAction' | 'entry'>;
  splitMaps: Pick<SplitMaps, 'action' | 'busy' | 'say'>;
  splitFly: Pick<SplitFly, 'action'>;
  splitVehicles: Pick<SplitVehicles, 'action' | 'busy'>;
  splitRace: Pick<ReturnType<typeof makeSplitRace>, 'action' | 'result'>;
  hills: Pick<GameHills, 'press' | 'nextStrength'>;
  /** The key of an action for a note: the sign on a touch screen, else the key. */
  keys(id: ActionId): string;
  askConfirm(question: string, onYes: () => void): void;
  /** What a key does with a train; true when it was for the train. */
  trainAction(seat: Seat, a: Action): boolean;
  toggleDriving(seat: Seat): Promise<void>;
  toggleRecording(): void;
  /** Measures the frame rate, unless it is measured already. */
  startMeasuring(): void;
}

export function makeGameControls(host: GameControlsHost) {
  const { $, container, game, features, signal, storage, startsWithRoads, coarsePointer, renderer, touch, hud, locationHud, menu, settingsPage } = host;
  const { confirmDialog, boardDialog, players, playersDialog, prefs, applied, walkArea, houseArea, mapArea, objectArea, bench, pause, split, splitMaps, splitFly, splitVehicles, splitRace, hills, keys, askConfirm, trainAction, toggleDriving, toggleRecording, startMeasuring } = host;
  const { toggleOption } = applied;
  const { currentLevelIndex, setLevel, walkStairs } = walkArea;
  const { placing, placingHouse } = houseArea;

  /** Roads and paths over the aerial imagery (`visit.roads: false` starts without them). */
  let showRoads = startsWithRoads;

  /** What `seat` asked for with a key, a button (`source`: of the gamepad) or a touch. */
  function onAction(seat: Seat, a: Action, source?: 'pad'): void {
    const { walker, driving } = seat;
    if (pause.action(a, seat)) return;
    // (one of the box of their vehicle, their map and the question has their keys; Y starts a race, but not in the air)
    if (splitVehicles.busy(seat)) {
      if (splitVehicles.action(seat, a)) return;
    } else if (split.on && !splitMaps.busy(seat) && trainAction(seat, a)) return;
    else if (splitMaps.action(seat, a) || (seatFlies(seat) && splitFly.action(seat, a, source)) || splitRace.action(a, seat, source) || splitFly.action(seat, a, source) || splitVehicles.action(seat, a)) return;
    // (it only stops a train: else the same key is the handbrake, or climbs)
    if (split.on && a === 'jump') return;
    if (split.on && !actionOwner(a)) return split.refuseAction(a);
    if (a === 'settings') return settingsPage.toggle();
    if (!walker) return;
    if (a === 'record') return toggleRecording();
    // the benchmark moves the camera: the settings page stops it
    if (bench.running) return;
    if (a === 'map' || a === 'drive-map') return mapArea.toggle();
    if (driving?.active && (a === 'fly' || a === 'jump' || a === 'crouch' || a === 'stairs' || a.startsWith('level-'))) {
      // Space is the handbrake while driving; moving the walker waits until one is out of the car
      if (a !== 'jump') hud.setNote(t('game.leaveCar', { keys: keys('drive') }));
      return;
    }
    if (!split.on && trainAction(seat, a)) return;
    if (a.startsWith('level-') && /\d$/.test(a)) return setLevel(Number(a.slice('level-'.length)));
    if (a.startsWith('design-')) {
      game.designer?.action(a as ActionId);
      return;
    }
    if (a.startsWith('place-')) {
      (objectArea.placer ?? houseArea.placer)?.action(a as ActionId);
      return;
    }
    switch (a) {
      case 'drive':
        // the pad's Y at a race start: the start panel's action (start; on foot: get in and start); elsewhere, and V, as before
        if (source === 'pad' && game.races && !game.races.racing && ['start', 'get-in-start', 'close-editor-start', 'save-start'].includes(game.races.prompt?.action?.id ?? '')) void game.races.act();
        else void toggleDriving(seat);
        break;
      case 'race-start':
        if (game.races?.racing) hud.setNote(t('game.race.on'));
        else if (!game.races?.prompt) hud.setNote(t('game.race.noStart'));
        else if (!game.races.prompt.action) hud.setNote(game.races.prompt.reason);
        else void game.races.act();
        break;
      case 'map-teleport':
        mapArea.teleportToDestination();
        break;
      case 'race-driver':
        if (!players) break;
        if (game.races?.racing) hud.setNote(t('game.race.on'));
        else if (!game.races?.prompt) hud.setNote(t('game.race.noStart'));
        else
          void players.next().then(
            (p) => hud.setNote(t('races.players.nowDriving', { name: p.name })),
            (err: unknown) => hud.setNote(t('races.players.failed', { error: err instanceof Error ? err.message : String(err) })),
          );
        break;
      case 'race-abort':
        if (game.races?.racing) askConfirm(t(game.races.run?.counts ? 'game.race.abortRace' : 'game.race.abortTest'), () => game.races?.racing && game.races.abort());
        else game.races?.abort();
        break;
      case 'design':
        if (!placingHouse()) void game.designer?.toggle();
        break;
      case 'vehicle':
        applied.switchVehicle(seat);
        break;
      case 'engine-sound':
        applied.nextEngineSound();
        break;
      case 'drive-view':
        if (!driving?.active) break;
        driving.view = driving.view === 'chase' ? 'hood' : 'chase';
        seat.desktop.yaw = seat.desktop.pitch = 0;
        break;
      case 'drive-reset': {
        if (!driving?.active) break;
        const note = driving.reset() ? t('game.drive.reset') : t('game.drive.noReset');
        // (on the split screen only this person reads it, for a while)
        if (!splitMaps.say(seat, note)) hud.setNote(note);
        break;
      }
      case 'jump-hill':
        hills.press(seat);
        break;
      case 'hill-strength':
        hills.nextStrength(seat);
        break;
      case 'drive-run':
        // restarts a race; driving around, the key does nothing
        if (driving?.active && game.races?.racing) game.races.restart();
        break;
      case 'fly':
        walker.fly = !walker.fly;
        hud.setNote(walker.fly ? t('game.fly.on') : t('game.fly.off'));
        break;
      case 'roof':
        if (houseArea.roof) houseArea.roof.visible = !houseArea.roof.visible;
        break;
      case 'colours':
        houseArea.switchColours();
        break;
      case 'roads':
        if (!game.scenery) break;
        showRoads = !showRoads;
        game.scenery.roads.visible = showRoads;
        hud.setNote(game.scenery.hasRoads ? (showRoads ? t('game.roads.on') : t('game.roads.off')) : t('game.roads.none'));
        break;
      case 'buildings':
        applied.nextBuildings();
        break;
      case 'ground':
        applied.toggleGround();
        break;
      case 'measure':
        startMeasuring();
        break;
      case 'stats':
        toggleOption('showStats', 'game.toggle.stats');
        break;
      case 'coords':
        toggleOption('showCoords', 'game.toggle.coords');
        break;
      case 'address':
        toggleOption('showAddress', locationHud.hasAddresses ? 'game.toggle.address' : features.addresses ? 'game.toggle.addressNoLayer' : 'game.toggle.addressOff');
        break;
      case 'tree-collisions':
        toggleOption('treeCollisions', game.worldPkg?.look === 'game' ? 'game.toggle.trees' : 'game.toggle.treesNotShown');
        break;
      case 'fly-faster':
      case 'fly-slower':
        applied.stepFlying(a === 'fly-faster' ? 1 : -1);
        break;
      case 'quality':
        if (renderer.xr.isPresenting) break;
        applied.stepQuality();
        break;
      case 'help':
        // (the note of `tellSplitScreen` names this button, for as long as it can be read)
        if (source === 'pad' && splitHint && hud.shows(splitHint) && split.entry()?.ends === false) {
          hud.setNote('');
          split.entry()!.run();
          break;
        }
        applied.stepHelp();
        break;
      case 'hud':
        hud.panel.visible = !hud.panel.visible;
        break;
      case 'level-up':
        setLevel((currentLevelIndex() + 1) % houseArea.floors.length);
        break;
      case 'level-down':
        setLevel((currentLevelIndex() - 1 + houseArea.floors.length) % houseArea.floors.length);
        break;
      case 'stairs':
        void walkStairs();
        break;
      case 'crouch':
        if (!walker.fly) {
          const changed = walker.toggleCrouch();
          hud.setNote(changed ? (walker.crouched ? t('game.crouch.on') : t('game.crouch.off')) : t('game.crouch.tooLow'));
        }
        break;
      case 'jump':
        if (walker.fly) break;
        walker.jump();
        break;
    }
  }

  /** When the mouse last moved: the cursor hides after a while with the pad in use or while driving, and comes back when the mouse moves. */
  let mouseMovedAt = performance.now();
  const CURSOR_IDLE_MS = 1500;
  window.addEventListener('mousemove', () => {
    mouseMovedAt = performance.now();
    container.classList.remove('cursor-idle');
  }, { signal });

  function hideIdleCursor(): void {
    const idle = performance.now() - mouseMovedAt > CURSOR_IDLE_MS && (pause.on || game.seats.some(({ gamepad, driving }) => gamepad.active || !!driving?.active));
    container.classList.toggle('cursor-idle', idle);
  }

  /** Reads the gamepad of `seat` for this frame, and for the first one the touch controls; says on the overlay when one becomes active or goes away. */
  const secondPad = new SecondPad();
  /** The note that says where two can play, once it was shown. */
  let splitHint: string | undefined;
  /** One person plays, and somebody has taken another gamepad: says where two can play. */
  function tellSplitScreen(covered: boolean): void {
    let pads: readonly (PadState | null)[] = [];
    try {
      pads = navigator.getGamepads?.() ?? [];
    } catch {
      // blocked by a permissions policy: no pad
    }
    if (!secondPad.update(pads, () => !covered && !pause.on && !hud.notesOff && !game.races?.racing && !!split.entry())) return;
    const button = padText(prefs.settings.bindings, 'help', true);
    const title = t('game.split.title');
    const note = (splitHint = button ? t('game.split.hintButton', { button, split: title }) : t('game.split.hint', { split: title }));
    hud.setNote(note);
    const timer = setTimeout(() => hud.replaceNote(note, ''), HELP_NOTE_MS);
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
  }

  function pollGamepad(seat: Seat, held: boolean): void {
    const { desktop, gamepad, driving } = seat;
    const mode: PadMode = pause.on ? 'fly' : driving?.active ? 'drive' : seat.walker?.fly && !seat.ride ? 'fly' : 'walk';
    desktop.mode = mode;
    desktop.layer = game.designer?.on ? 'design' : placing() ? 'place' : undefined;
    const covered = held || menu.isOpen || settingsPage.isOpen || confirmDialog.isOpen || boardDialog.isOpen || !!playersDialog?.isOpen || split.dialog.isOpen || splitRace.result.isOpen || !!game.nav?.mapOpen;
    const change = gamepad.poll(mode, covered || splitMaps.busy(seat) || splitVehicles.busy(seat), desktop.layer, game.seats.flatMap((s) => (s === seat ? [] : (s.gamepad.slot ?? []))));
    // somebody's own gamepad is gone: the world stands still until they have one again
    if (gamepad.waiting && !pause.on) pause.action('pause', seat);
    if (seat === game.seats[0]) {
      const run = game.races?.run?.run;
      touch.update(
        // an editor in the 3D view, the benchmark and the split screen have no controls on a touch screen
        covered || desktop.layer || bench.running || pause.on || split.on
          ? undefined
          : { mode: seat.ride ? 'ride' : mode, bike: (driving?.active ? driving.kind : chosenVehicle(prefs.options())) === 'bike', roads: !!game.scenery?.hasRoads, map: !!game.nav, racing: !!run && run.state !== 'finished', finished: run?.state === 'finished', stands: !!seat.ride && !seat.ride.train.moving },
        gamepad.active && !!gamepad.raw && inUse(gamepad.raw),
      );
      seat.padIntent = addTouch(gamepad.intent, touch.intent);
      hideIdleCursor();
    } else seat.padIntent = gamepad.intent;
    if (change.activated || change.lost) container.classList.toggle('gamepad', game.seats.some((s) => s.gamepad.active));
    // (in the split screen both know what they play with, and the pause says whose gamepad is gone)
    if (split.on) return;
    tellSplitScreen(covered);
    if (change.activated) {
      const help = padText(prefs.settings.bindings, 'help', true);
      const name = gamepad.name.replace(/\s*\(.*$/, '') || t('game.pad.fallbackName');
      const settingsButton = padText(prefs.settings.bindings, 'settings', true);
      if (prefs.settings.options.notes > 0) hud.setNote(t('game.pad.active', { name }));
      else hud.setNote(help ? t('game.pad.activeHelp', { name, help, settings: settingsButton }) : t('game.pad.activeNoHelp', { name, settings: settingsButton }));
    } else if (change.lost) hud.setNote(t('game.pad.lost'));
  }

  /** A key hint that shows up on its own (not an answer to a key press): only with all notes on. */
  function showHint(text: string): void {
    if (prefs.settings.options.notes === 0) hud.setNote(text);
  }

  /**
   * The note at the first start: which key shows all keys, for a few seconds, then `after`. False when it is not shown:
   * told before, the full help is open or cannot be opened, notes are off, or a finger is used.
   */
  function tellHelpKey(after: string): boolean {
    const o = prefs.options();
    const key = keys('help');
    if (!features.helpNote || touch.inUse || coarsePointer || o.helpLevel === 2 || o.notes > 0 || !prefs.settings.bindings.help.keys.length) return false;
    try {
      if (storage?.getItem(HELP_TOLD_KEY)) return false;
      storage?.setItem(HELP_TOLD_KEY, '1');
    } catch {
      // storage full or blocked: it is told again at the next start
    }
    const note = t('game.hint.help', { key });
    hud.setNote(note);
    const timer = setTimeout(() => hud.replaceNote(note, after), HELP_NOTE_MS);
    signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
    return true;
  }

  $('stats-close').addEventListener('click', () => {
    if (prefs.settings.options.showStats) toggleOption('showStats', 'game.toggle.stats');
  });

  return {
    onAction,
    pollGamepad,
    showHint,
    tellHelpKey,
    get showRoads() { return showRoads; },
  };
}
