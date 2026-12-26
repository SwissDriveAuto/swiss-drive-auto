/**
 * The maps of the split screen: each person opens their own one over their part (half-map.ts), with a place, a zoom, a
 * destination and a route of their own, while the others drive on. Their vehicle stands meanwhile. The tiles and the
 * road graph are there once for all. The large map stays the one of a player alone.
 */
import { keyName, padText, type Action, type Binding } from './bindings.ts';
import type { GameCredits } from './game-credits.ts';
import type { Seat } from './game-seat.ts';
import type { GameSettings } from './game-settings.ts';
import type { GameState } from './game-state.ts';
import { HalfMap } from './half-map.ts';
import type { Hud } from './hud.ts';
import { t } from './locale.ts';
import { MapInput, type MapPress } from './map-input.ts';
import { MapData, MapPainter } from './map-tiles.ts';
import type { Navigation } from './navigation.ts';
import { peopleOf, personColour } from './people.ts';
import type { Part } from './split-layout.ts';

/** How fast the cross moves, px/s, and how fast the map zooms. */
const SPEED = { pan: 700, zoom: 2.2 };
/** What is said in a part stays this long, ms. */
const NOTE_MS = 6000;

export interface SplitMapsHost {
  container: HTMLElement;
  game: Pick<GameState, 'seats' | 'nav' | 'races' | 'worldPkg' | 'scenery'>;
  prefs: Pick<GameSettings, 'settings'>;
  hud: Pick<Hud, 'notesOff'>;
  credits: Pick<GameCredits, 'sources'>;
  keyLayout(): ReadonlyMap<string, string> | undefined;
  /** The destination and the route of somebody who is not the first one. */
  makeNavigation(seat: Seat, parent: HTMLElement): Navigation;
  house(): { x: number; z: number } | undefined;
  signal: AbortSignal;
}

interface Half {
  seat: Seat;
  nav: Navigation;
  map: HalfMap;
  input: MapInput;
  note: HTMLElement;
  noteUntil: number;
  /** The vehicle stands: it was in the air when the map opened until then. */
  stands: boolean;
}

export type SplitMaps = ReturnType<typeof makeSplitMaps>;

export function makeSplitMaps(host: SplitMapsHost) {
  const { container, game, prefs, hud } = host;
  const root = Object.assign(document.createElement('div'), { id: 'split-maps' });
  container.append(root);
  let halves: Half[] = [];
  let parts: readonly Part[] = [];
  let tiles: { data: MapData; painter: MapPainter } | undefined;
  let last = 0;

  /** The tiles, painted once for all maps; new ones when the world grew. */
  function painter(): MapPainter | undefined {
    const manifest = game.worldPkg?.manifest.map;
    if (!manifest) return undefined;
    if (tiles?.data.manifest !== manifest) {
      const data = new MapData(manifest, game.worldPkg!.source);
      data.onLoad = () => halves.forEach(({ map }) => map.redraw());
      tiles = { data, painter: new MapPainter(data) };
    }
    return tiles.painter;
  }

  const button = (id: 'map-teleport' | 'drive-map' | 'map'): number[] => prefs.settings.bindings[id].pad.flatMap((b) => (/^b\d+$/.test(b) ? [Number(b.slice(1))] : []));

  /** What the keys or the buttons of `seat` do on their map. */
  function keysOf({ desktop }: Seat): string {
    if (!desktop.hasKeys) {
      const pad = button('map-teleport').length ? padText(prefs.settings.bindings, 'map-teleport') : '';
      return pad ? t('map.keys.padTeleport', { pad }) : t('map.keys.pad');
    }
    const b = desktop.keyBindings;
    const name = (code: string | undefined) => (code ? keyName(code, host.keyLayout(), true) : '–');
    const first = ({ keys }: Binding) => name(keys[0]);
    return t('map.half.keys', {
      move: [b.throttle.keys[0], b.steer.neg[0], b.throttle.neg[0], b.steer.keys[0]].map(name).join(' '),
      zoom: `${first(b.lean)} ${name(b.lean.neg[0])}`,
      pick: first(b.handbrake),
      teleport: first(desktop.half ? b.vehicle : b['map-teleport']),
      clear: first(b['drive-reset']),
      centre: first(b['drive-view']),
      close: first(desktop.half ? b['drive-map'] : b.map),
    });
  }

  function makeHalf(seat: Seat, i: number): Half {
    const nav = i === 0 ? game.nav! : host.makeNavigation(seat, root);
    const note = Object.assign(document.createElement('div'), { className: 'panel split-note', hidden: true });
    note.setAttribute('role', 'status');
    const half: Half = {
      seat,
      nav,
      map: new HalfMap({ nav, painter, people: () => peopleOf(game.seats), me: i, house: host.house, extent: () => game.scenery!.extent, credits: () => host.credits.sources, keys: () => keysOf(seat), onClose: () => close(half) }),
      input: new MapInput(),
      note,
      noteUntil: 0,
      stands: false,
    };
    root.append(half.map.root, note);
    return half;
  }

  const halfOf = (seat: Seat): Half | undefined => halves.find((h) => h.seat === seat);

  /** One map for each person, as long as there are several and there is a map. */
  function setHalves(): void {
    const { seats } = game;
    const wanted = seats.length > 1 && game.nav ? seats.length : 0;
    if (halves.length === wanted) return;
    for (const { nav, map } of halves) {
      map.dispose();
      if (nav !== game.nav) nav.dispose();
    }
    root.replaceChildren();
    // (the ribbon of the one who goes on alone is for every picture)
    game.nav?.aim(true);
    game.nav?.place();
    halves = wanted ? seats.map(makeHalf) : [];
    parts = [];
    if (!wanted) tiles = undefined;
  }

  /** Says `text` in the part of `seat`; `always`: also with the notes off. False when there is one picture. */
  function say(seat: Seat, text: string, always = false): boolean {
    const half = halfOf(seat);
    if (!half) return false;
    // (the numbers of a race are there)
    if (!text || (hud.notesOff && !always) || game.races?.racing) return true;
    half.note.textContent = text;
    half.note.hidden = false;
    half.noteUntil = performance.now() + NOTE_MS;
    return true;
  }

  function open(half: Half): void {
    if (!game.worldPkg?.manifest.map) return void say(half.seat, t('game.map.none'), true);
    if (game.races?.racing) return;
    half.input.wait(half.seat.gamepad.raw);
    half.stands = false;
    half.map.open();
  }

  function close(half: Half): void {
    half.map.close();
    half.input.wait(half.seat.gamepad.raw);
  }

  function press(half: Half, what: MapPress): void {
    if (!half.map.isOpen) return;
    if (what === 'pick') half.map.pick();
    else if (what === 'clear') half.map.clear();
    else if (what === 'centre') half.map.centre();
    else if (what === 'close') close(half);
  }

  /** An action of `seat` on the split screen; true when it was for their map. */
  function action(seat: Seat, a: Action): boolean {
    const half = halfOf(seat);
    if (!half) return false;
    if (a === 'map' || a === 'drive-map') {
      if (half.map.isOpen) close(half);
      else open(half);
      return true;
    }
    if (!half.map.isOpen) return false;
    if (a === 'map-teleport' || (a === 'vehicle' && seat.desktop.half)) press(half, 'teleport');
    else if (a === 'drive-reset') press(half, 'clear');
    else if (a === 'drive-view') press(half, 'centre');
    // (their other keys do nothing meanwhile)
    else return a !== 'pause' && a !== 'settings';
    return true;
  }

  // Escape closes one map, first of those who play with keys
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Escape' || e.defaultPrevented || covered) return;
    const shown = halves.filter(({ map }) => map.isOpen);
    const half = shown.find(({ seat }) => seat.desktop.hasKeys) ?? shown[0];
    if (!half) return;
    e.preventDefault();
    close(half);
  }, { signal: host.signal });
  /** A menu, a page, a dialog or a pause is over the game and takes the input. */
  let covered = false;

  /** Moves the map of `half` with the gamepad or the keys of its person. */
  function steer(half: Half, dt: number): void {
    const { seat, map, input } = half;
    const pad = seat.gamepad.raw;
    if (covered) return input.wait(pad);
    const moves = seat.desktop.hasKeys ? input.keys(seat.desktop) : pad && input.pad(pad, button('map-teleport')[0], [...button('drive-map'), ...button('map')]);
    if (!moves) return;
    if (moves.x || moves.y) map.pan(moves.x * SPEED.pan * dt, moves.y * SPEED.pan * dt);
    if (moves.nearer) map.zoom(Math.exp(-moves.nearer * SPEED.zoom * dt));
    for (const p of moves.presses) press(half, p);
  }

  return {
    action,
    say,
    /** Whether the map of `seat` is open: their keys and buttons are the map's. */
    isOpen: (seat: Seat): boolean => !!halfOf(seat)?.map.isOpen,
    /** Whether the vehicle of `seat` stands still for their map: at once, or once it has landed. */
    holds(seat: Seat): boolean {
      const half = halfOf(seat);
      if (!half?.map.isOpen) return false;
      return (half.stands ||= !!seat.driving?.halt());
    },
    /** The destination and the route of the person in this seat. */
    navOf: (i: number): Navigation | undefined => (halves.length ? halves[i]?.nav : i === 0 ? game.nav : undefined),
    /** Before the picture of this seat is drawn: it has the ribbon of its own route only. */
    aim: (i: number): void => halves.forEach(({ nav }, j) => nav.aim(j === i)),
    /** Per frame, before anybody drives. `taken`: something is over the game and takes the input. */
    update(now: number, taken: boolean): void {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      covered = taken;
      setHalves();
      for (const half of halves) {
        // a race that starts needs the picture
        if (half.map.isOpen && game.races?.racing) close(half);
        if (half.map.isOpen) steer(half, dt);
        if (half.nav !== game.nav) half.nav.update(now);
        if (!half.note.hidden && now > half.noteUntil) half.note.hidden = true;
      }
    },
    /** Per frame, once everybody is at their new place: the maps over their parts (one part: a free camera or a headset has the whole screen). */
    draw(now: number, shown: readonly Part[]): void {
      root.hidden = shown.length < 2;
      if (root.hidden || !halves.length) return;
      if (shown !== parts) {
        parts = shown;
        const right = Math.max(...parts.map((p) => p.x + p.width));
        halves.forEach(({ map, nav, note }, i) => {
          const p = parts[i]!;
          nav.place(p);
          map.place(p, p.y === 0 && p.x + p.width === right, personColour(i));
          Object.assign(note.style, { left: `${p.x + p.width / 2}px`, top: `${p.y + 76}px`, maxWidth: `${Math.round(p.width * 0.8)}px` });
        });
      }
      for (const { map } of halves) map.update(now);
    },
    /** Of each person, for tests. */
    get state() {
      return halves.map(({ map, nav }) => ({ open: map.isOpen, view: { ...map.view }, destination: nav.destination }));
    },
    dispose(): void {
      for (const { nav, map } of halves) {
        map.dispose();
        if (nav !== game.nav) nav.dispose();
      }
      halves = [];
    },
  };
}
