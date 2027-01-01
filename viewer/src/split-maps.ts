/**
 * The maps of the split screen: each person opens their own one over their part (half-map.ts), with a place, a zoom, a
 * destination and a route of their own, while the others drive on. Their vehicle stands meanwhile. The tiles and the
 * road graph are there once for all. A teleport from it takes only its person along (split-jump.ts); the others are
 * asked whether they come too (split-question.ts). Who flies (split-fly.ts) has all of it in the air. The large map stays the one of a player alone.
 */
import { keyName, padName, padText, type Action, type Binding } from './bindings.ts';
import type { GameCredits } from './game-credits.ts';
import { seatFlies, seatPosition, type Seat } from './game-seat.ts';
import type { GameSettings } from './game-settings.ts';
import type { GameState } from './game-state.ts';
import { HalfMap } from './half-map.ts';
import { buttonsDown } from './gamepad.ts';
import { SHORT_NOTE_MS, type Hud } from './hud.ts';
import { t } from './locale.ts';
import { MapInput, type MapPress } from './map-input.ts';
import { MapData, MapPainter } from './map-tiles.ts';
import type { Navigation } from './navigation.ts';
import { writePadText } from './pad-picture.ts';
import { peopleOf, personColour } from './people.ts';
import { FLY_BUTTON } from './input-source.ts';
import { hide } from './page-writes.ts';
import { SplitJump, type SplitJumpHost } from './split-jump.ts';
import type { Part } from './split-layout.ts';
import { SplitQuestion } from './split-question.ts';

/** How fast the cross moves, px/s, and how fast the map zooms. */
const SPEED = { pan: 700, zoom: 2.2 };
/** What is said in a part stays this long, ms. */
const NOTE_MS = 6000;
/** The answers to "Teleport too?": two keys that no half of the keyboard has for its vehicle, and two buttons that do nothing while driving. */
const ANSWERS = { left: { yes: 'KeyT', no: 'KeyG' }, right: { yes: 'KeyI', no: 'KeyK' }, pad: { yes: 15, no: 14 } } as const;

export interface SplitMapsHost {
  container: HTMLElement;
  game: Pick<GameState, 'disposed' | 'seats' | 'nav' | 'races' | 'worldPkg' | 'scenery'>;
  prefs: Pick<GameSettings, 'settings'>;
  hud: Pick<Hud, 'notesOff'>;
  credits: Pick<GameCredits, 'sources'>;
  keyLayout(): ReadonlyMap<string, string> | undefined;
  /** The destination and the route of somebody who is not the first one. */
  makeNavigation(seat: Seat, parent: HTMLElement): Navigation;
  house(): { x: number; z: number } | undefined;
  /** What a teleport asks of the world. */
  asks(): Pick<SplitJumpHost, 'ready' | 'ground' | 'bound' | 'queries'> | undefined;
  covers(x: number, z: number): boolean;
  /** Whether the world can grow to (x, z); absent: it does not grow. */
  reaches?(x: number, z: number): boolean;
  /** The share of the block at (x, z) that is open, 0…1. */
  openShare(x: number, z: number): number;
  /** Whether a block on its way will change what is seen at (x, z). */
  joining(x: number, z: number): boolean;
  /** The world hears at once where everybody is. */
  reportSoon(): void;
  /** From the vehicle into the air, or back (split-fly.ts). */
  change(seat: Seat): void;
  /** Whether the box of their vehicle is open (split-vehicles.ts): it has their keys. */
  choosing(seat: Seat): boolean;
  /** Puts `who` beside `other`; false when there is no place. */
  beside(who: Seat, other: Seat): boolean;
  /** A teleport from the map of `seat` has arrived. */
  teleported(seat: Seat, label: string): void;
  /** Whether the game takes everybody somewhere now (a plugin, the start of a race). */
  moving(): boolean;
  signal: AbortSignal;
}

interface Half {
  seat: Seat;
  nav: Navigation;
  map: HalfMap;
  input: MapInput;
  note: HTMLElement;
  noteUntil: number;
  noteText: string;
  /** The note under a short one: it comes back for the rest of its time. */
  covered: { text: string; until: number } | undefined;
  /** The vehicle stands: it was in the air when the map opened until then. */
  stands: boolean;
  /** Over the part: here the screen of the teleport stands. */
  cover: HTMLElement;
  jump: SplitJump;
  question: SplitQuestion;
  /** The question on the page, and its number. */
  asked: HTMLElement;
  count: HTMLElement;
  /** Who has teleported. */
  asker: Seat | undefined;
  /** The buttons that were down in the last frame. */
  down: readonly number[];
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
    const cover = Object.assign(document.createElement('div'), { className: 'split-cover' });
    const { asked, count } = makeQuestion(seat);
    const jump = new SplitJump(seat, {
      ...host.asks()!,
      extent: game.scenery!.extent,
      covers: host.covers,
      ...(host.reaches ? { reaches: host.reaches } : {}),
      part: cover,
      watch: (on) => game.worldPkg?.watchView(i, on),
      picture() {
        const p = game.worldPkg?.viewPicture(i);
        const { x, z } = seatPosition(seat);
        return p && { ...p, ready: p.ready && !host.joining(x, z) };
      },
      openShare: host.openShare,
      say: (text, always) => void say(seat, text, always),
      reportSoon: host.reportSoon,
      placed: () => nav.teleported(),
    });
    const half: Half = {
      seat,
      cover,
      jump,
      question: new SplitQuestion(),
      asked,
      count,
      asker: undefined,
      down: [],
      nav,
      map: new HalfMap({ nav, painter, people: () => peopleOf(game.seats), me: i, house: host.house, extent: () => game.scenery!.extent, credits: () => host.credits.sources, keys: () => keysOf(seat), onClose: () => close(half) }),
      input: new MapInput(),
      note,
      noteUntil: 0,
      noteText: '',
      covered: undefined,
      stands: false,
    };
    root.append(half.map.root, cover, asked, note);
    return half;
  }

  const halfOf = (seat: Seat): Half | undefined => halves.find((h) => h.seat === seat);

  /** The box of the question, with the two keys or buttons of `seat`. */
  function makeQuestion(seat: Seat): { asked: HTMLElement; count: HTMLElement } {
    const { desktop } = seat;
    const keys = ANSWERS[desktop.half ?? 'left'];
    const count = Object.assign(document.createElement('span'), { className: 'split-question-count' });
    const answer = (what: 'yes' | 'no'): HTMLElement => {
      const b = Object.assign(document.createElement('button'), { type: 'button', tabIndex: -1 });
      const cap = desktop.hasKeys ? keyName(keys[what], host.keyLayout(), true) : padName({ type: 'button', index: ANSWERS.pad[what] });
      b.append(t(`game.confirm.${what}`), Object.assign(document.createElement('kbd'), { textContent: cap }));
      b.addEventListener('click', () => {
        const half = halfOf(seat);
        if (half) reply(half, what === 'yes');
      });
      return b;
    };
    const asked = Object.assign(document.createElement('div'), { className: 'split-question', hidden: true });
    asked.setAttribute('role', 'alertdialog');
    asked.setAttribute('aria-label', t('game.split.comeToo'));
    asked.append(Object.assign(document.createElement('strong'), { textContent: t('game.split.comeToo') }), answer('yes'), answer('no'), count);
    return { asked, count };
  }

  /** Ends all teleports and questions. Who is still held over a point goes back; `taken`: not the first one, whom the game takes elsewhere now. */
  function stopJumps(taken = false): void {
    for (const { seat, jump, question } of halves) {
      jump.cancel(!taken || seat !== game.seats[0]);
      question.drop();
    }
  }

  function leave(): void {
    if (!game.disposed) stopJumps();
    for (const { nav, map } of halves) {
      map.dispose();
      if (nav !== game.nav) nav.dispose();
    }
  }

  /** One map for each person, as long as there are several and there is a map. */
  function setHalves(): void {
    const { seats } = game;
    const wanted = seats.length > 1 && game.nav ? seats.length : 0;
    if (halves.length === wanted) return;
    leave();
    root.replaceChildren();
    // (the ribbon of the one who goes on alone is for every picture)
    game.nav?.aim(true);
    game.nav?.place();
    halves = wanted ? seats.map(makeHalf) : [];
    parts = [];
    if (!wanted) tiles = undefined;
  }

  /** Says `text` in the part of `seat`; `always`: also with the notes off; `short`: for a few seconds, and the note before comes back. False when there is one picture. */
  function say(seat: Seat, text: string, always = false, short = false): boolean {
    const half = halfOf(seat);
    if (!half) return false;
    // (the numbers of a race are there)
    if (!text || (hud.notesOff && !always) || game.races?.racing) return true;
    const now = performance.now();
    if (!short) half.covered = undefined;
    else if (!half.covered && !half.note.hidden) half.covered = { text: half.noteText, until: half.noteUntil };
    showNote(half, text, now + (short ? SHORT_NOTE_MS : NOTE_MS));
    return true;
  }
  function showNote(half: Half, text: string, until: number): void {
    writePadText(half.note, text);
    Object.assign(half, { noteText: text, noteUntil: until });
    half.note.hidden = false;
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
    else teleport(half);
  }

  /** The teleport of one person to their destination; then the others are asked. */
  function teleport(half: Half): void {
    const { seat, nav, map } = half;
    const to = nav.destination;
    // (the status says that there is none)
    if (!to) return say(seat, nav.status(), true), undefined;
    map.close();
    leaveFor(half, to.x, to.z, to.label);
  }

  function leaveFor(half: Half, x: number, z: number, label: string): void {
    const { seat } = half;
    void travel(half, x, z, label).then((there) => {
      if (!there || !halves.includes(half)) return;
      host.teleported(seat, label);
      for (const other of halves) {
        if (other === half) continue;
        other.asker = seat;
        other.question.ask();
      }
    });
  }

  function travel(half: Half, x: number, z: number, label: string, beside?: () => boolean): Promise<boolean> {
    if (half.jump.busy) return Promise.resolve(false);
    // (an open question is about a place that is no longer the last one)
    for (const { question } of halves) question.drop();
    return half.jump.go(x, z, label, beside);
  }

  /** Whether the question can be seen and answered now. */
  const asks = ({ seat, question, map, jump }: Half): boolean => question.open && !covered && !map.isOpen && !jump.busy && !host.choosing(seat);

  function reply(half: Half, yes: boolean): void {
    const { seat, question, asker } = half;
    if (!asks(half) || !question.answerable) return;
    question.drop();
    const at = yes && asker ? seatPosition(asker) : undefined;
    if (at) void travel(half, at.x, at.z, '', () => host.beside(seat, asker!));
  }

  /** The buttons that are not actions: they answer, change between the vehicle and the air, and open the map there (`free`: it was closed); and the seconds, which run only while the question is seen. */
  function askOn(half: Half, dt: number, free: boolean): void {
    const { seat, question } = half;
    const pad = seat.desktop.hasKeys ? undefined : seat.gamepad.raw;
    const down = pad ? buttonsDown(pad) : [];
    const pressed = (b: number): boolean => down.includes(b) && !half.down.includes(b);
    if (asks(half)) {
      if (pressed(ANSWERS.pad.yes)) reply(half, true);
      else if (pressed(ANSWERS.pad.no)) reply(half, false);
      question.update(dt);
    }
    if (free && !covered && !half.map.isOpen && !half.jump.busy && !host.choosing(seat)) {
      if (pressed(FLY_BUTTON)) host.change(seat);
      else if (seatFlies(seat) && button('drive-map').some(pressed)) open(half);
    }
    half.down = down;
    half.asked.hidden = !asks(half);
    const count = String(question.count);
    if (half.count.textContent !== count) half.count.textContent = count;
  }

  /** An action of `seat` on the split screen; true when it was for their map. */
  function action(seat: Seat, a: Action): boolean {
    const half = halfOf(seat);
    if (!half) return false;
    if (half.jump.busy) return a !== 'pause' && a !== 'settings';
    if (a === 'map' || a === 'drive-map') {
      if (half.map.isOpen) close(half);
      else open(half);
      return true;
    }
    // (the question has its place and some of its buttons)
    if (!half.map.isOpen) return (a === 'vehicle-look' || a === 'jump-hill' || a === 'hill-strength') && asks(half);
    if (a === 'map-teleport' || (a === 'vehicle' && seat.desktop.half)) press(half, 'teleport');
    else if (a === 'drive-reset') press(half, 'clear');
    else if (a === 'drive-view') press(half, 'centre');
    // (their other keys do nothing meanwhile)
    else return a !== 'pause' && a !== 'settings';
    return true;
  }

  // the keys of the answers belong to the question while it is there
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    for (const half of halves) {
      const { desktop } = half.seat;
      const { yes, no } = ANSWERS[desktop.half ?? 'left'];
      if (!desktop.hasKeys || !asks(half) || (e.code !== yes && e.code !== no)) continue;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!e.repeat) reply(half, e.code === yes);
      return;
    }
  }, { capture: true, signal: host.signal });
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
    /** Whether "Teleport too?" waits for an answer of `seat`. */
    asked: (seat: Seat): boolean => !!halfOf(seat)?.question.open,
    /** Takes `seat` to a point, as the teleport of their own map does. Not in a race, where they have no map either. */
    teleport(seat: Seat, x: number, z: number, label: string): void {
      const half = halfOf(seat);
      if (half && !game.races?.racing) leaveFor(half, x, z, label);
    },
    /** Whether `seat` looks at the map of their part, or is on the way of a teleport: their keys and buttons are not the vehicle's. */
    busy(seat: Seat): boolean {
      const half = halfOf(seat);
      return !!half && (half.map.isOpen || half.jump.busy);
    },
    /** Whether a map or a loading screen covers the part of `seat`. */
    covers(seat: Seat): boolean {
      const half = halfOf(seat);
      return !!half && (half.map.isOpen || half.jump.covered);
    },
    /** Whether `seat` is on the way of a teleport: its screen says that the map loads. */
    jumps: (seat: Seat): boolean => !!halfOf(seat)?.jump.busy,
    /** Where `seat` is held over the point of a teleport until the ground is there. */
    heldAt: (seat: Seat): SplitJump['hold'] => halfOf(seat)?.jump.hold,
    /** Whether the vehicle of `seat` stands still for their teleport, or for their map: at once, or once it has landed. */
    holds(seat: Seat): boolean {
      const half = halfOf(seat);
      if (half?.jump.busy) return true;
      if (!half?.map.isOpen) return false;
      if (seatFlies(seat)) return true;
      return (half.stands ||= !!seat.driving?.halt());
    },
    /** Ends all teleports and questions, and closes the maps: a race begins, and puts everybody somewhere. */
    settle(): void {
      stopJumps();
      for (const half of halves) if (half.map.isOpen) close(half);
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
      if (game.races?.racing || host.moving()) stopJumps(true);
      for (const half of halves) {
        // a race that starts needs the picture
        if (half.map.isOpen && game.races?.racing) close(half);
        const free = !half.map.isOpen;
        if (half.map.isOpen) steer(half, dt);
        half.jump.update(now);
        askOn(half, dt, free);
        if (half.nav !== game.nav) half.nav.update(now);
        if (!half.note.hidden && now > half.noteUntil) {
          const under = half.covered;
          half.covered = undefined;
          if (under && now < under.until) showNote(half, under.text, under.until);
          else half.note.hidden = true;
        }
      }
    },
    /** Per frame, once everybody is at their new place: the maps over their parts (one part: a free camera or a headset has the whole screen). */
    draw(now: number, shown: readonly Part[]): void {
      hide(root, shown.length < 2);
      if (root.hidden || !halves.length) return;
      if (shown !== parts) {
        parts = shown;
        const right = Math.max(...parts.map((p) => p.x + p.width));
        halves.forEach(({ map, nav, note, cover, asked }, i) => {
          const p = parts[i]!;
          nav.place(p);
          map.place(p, p.y === 0 && p.x + p.width === right, personColour(i));
          Object.assign(cover.style, { left: `${p.x}px`, top: `${p.y}px`, width: `${p.width}px`, height: `${p.height}px` });
          asked.style.setProperty('--person', personColour(i));
          Object.assign(asked.style, { left: `${p.x + p.width / 2}px`, top: `${p.y + 10}px`, maxWidth: `${Math.round(p.width * 0.7)}px` });
          Object.assign(note.style, { left: `${p.x + p.width / 2}px`, top: `${p.y + 76}px`, maxWidth: `${Math.round(p.width * 0.8)}px` });
        });
      }
      for (const { map } of halves) map.update(now);
    },
    /** Of each person, for tests. */
    get state() {
      return halves.map(({ map, nav, jump, question }) => ({ open: map.isOpen, view: { ...map.view }, destination: nav.destination, busy: jump.busy, covered: jump.covered, asked: question.open, count: question.count }));
    },
    dispose(): void {
      leave();
      halves = [];
    },
  };
}
