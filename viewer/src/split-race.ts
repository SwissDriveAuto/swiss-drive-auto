/**
 * A race on the split screen: everybody at the screen starts together, each with their own run (race-attempt.ts). Here are
 * the start, the countdown, what each part shows, the questions, and the box with the result; the rules are in
 * race-together.ts, the runs and the best times in races.ts. A host is asked before the start,
 * and hears no event of such a race (viewer/ENGINE.md).
 */
import type { ActionId } from './bindings.ts';
import { seatFlies, seatPosition, type Seat } from './game-seat.ts';
import type { GameState } from './game-state.ts';
import type { Action } from './input.ts';
import { t } from './locale.ts';
import { placeWorld } from './place-world.ts';
import type { RaceAttempt } from './race-attempt.ts';
import { formatRaceTime, type RaceDoc, type RunGate } from './race-model.ts';
import { RaceTogether, type Racer } from './race-together.ts';
import { formatDistance } from './route.ts';
import { PERSON_COLOURS } from './split-dialog.ts';
import type { SplitDisplay } from './split-display.ts';
import type { SplitRacer } from './split-join.ts';
import { Landings, type Lander } from './split-landing.ts';
import { SplitRaceDisplay, type RaceView } from './split-race-display.ts';
import { gapText, PLACES, SplitResult } from './split-result.ts';
import { startGrid } from './start-grid.ts';
import { wrapAngle } from './step-motion.ts';
import { NO_INPUT } from './vehicle.ts';

/** The gap of a gate is large for this long, s. */
const FRESH = 3;
/** "Go!" stands for this long, s. */
const GO = 1;
/** From the end of the race, with everybody on the ground, to the box with the result, s. */
const TO_RESULT = 1.5;
/** The arrow to the next gate shows when it is this far to a side of where the person looks, radians. */
const OUT_OF_VIEW = 0.6;
/** Nearer than this no distance is shown, m. */
const SIDE_BY_SIDE = 8;

export interface SplitRaceHost {
  container: HTMLElement;
  game: Pick<GameState, 'seats' | 'races' | 'worldPkg'>;
  split: {
    readonly on: boolean;
    readonly racers: readonly SplitRacer[];
    readonly display: Pick<SplitDisplay, 'views'>;
  };
  /** To the start of a race of the list, which then starts (game-races.ts). */
  startRace(id: string): Promise<void>;
  askConfirm(question: string, onYes: () => void): void;
  /** Before a race everybody is in their vehicle, and nobody on a map or a teleport; returns who has no road below them (a place). */
  gather(): number | undefined;
  /** A teleport that still waits, for example of a plugin, takes nobody to its point any more. */
  stopJump(): void;
  /** How somebody does an action: with their gamepad, or with the keyboard. */
  hint(seat: Seat, id: ActionId): string;
  /** How they start the race at whose start they are. */
  startHint(seat: Seat): string;
  /** Says something to everybody. */
  say(text: string): void;
  /** What is printed on the keys, when the browser knows it. */
  keyLayout(): ReadonlyMap<string, string> | undefined;
  /** The box opened or closed: keys and the mouse move nothing under it. */
  updatePause(): void;
  /** The split screen, or a race on it, began or ended. */
  changed(now: { on: boolean; racing: boolean }): void;
}

/** From (x, z) to the nearest point of a gate, m. */
export function toGate(g: Pick<RunGate, 'x' | 'z' | 'yaw' | 'width'>, x: number, z: number): number {
  const [rx, rz] = [Math.cos(g.yaw), -Math.sin(g.yaw)];
  const side = Math.max(-g.width / 2, Math.min(g.width / 2, (x - g.x) * rx + (z - g.z) * rz));
  return Math.hypot(x - g.x - rx * side, z - g.z - rz * side);
}

export function makeSplitRace(host: SplitRaceHost) {
  const { game, split, askConfirm } = host;
  const { seats } = game;
  /** The race that is on: its rules, the runs in the order of the seats, and who is still in a jump at the finish. */
  let on: { race: RaceDoc; rules: RaceTogether; runs: readonly RaceAttempt[]; landings: Landings } | undefined;
  /** Somebody's place at the start was not loaded when they were put there. */
  let waited = false;
  /** On a narrow road the ones behind start in front the next time. */
  let turn = 0;
  let sinceOver = 0;
  /** A page, the menu, a question or something else is open over the game. */
  let covered = false;
  /** When each one's gap was measured, on the clock of the race. */
  const gapAt: number[] = [];
  /** What the host was told last. */
  let told = { on: false, racing: false };

  const display = new SplitRaceDisplay();
  const result = new SplitResult({
    again: () => on && start(on.race, true),
    another: () => {
      end();
      choose();
    },
    choose: (id) => void host.startRace(id),
    closed: end,
    onToggle: host.updatePause,
    keyLayout: host.keyLayout,
  });
  host.container.append(result.root);

  /** The race is over for everybody, or was ended from somewhere else. */
  function clear(): void {
    on = undefined;
    result.close();
  }

  /** Ends the race; both drive on where they are. */
  function end(): void {
    const { races } = game;
    clear();
    if (races?.together) races.abort('');
  }

  /** The places at the start: side by side, or in rows. */
  function places(race: RaceDoc): RaceAttempt['pose'][] {
    const first = seats[0].driving!;
    const { x, z, yaw } = race.start!;
    // (on the bridge or in the tunnel that a vehicle comes to there)
    first.placeClear(x, z, yaw);
    const v = first.vehicle;
    const spots = startGrid({ x, z, yaw }, seats.length, placeWorld(first, v.position.y, v.level));
    const inRows = spots.some((s) => Math.abs((s.x - x) * Math.sin(yaw) + (s.z - z) * Math.cos(yaw)) > 1);
    return inRows ? spots.map((_, i) => spots[(i + turn) % spots.length]!) : spots;
  }

  /** Puts everybody on the line of `race`; the countdown begins when the map is there. `again`: the race that they drove just now. */
  function start(race: RaceDoc, again = false): boolean {
    const { races } = game;
    if (!races || !split.on) return false;
    const away = host.gather();
    if (away !== undefined) {
      host.say(t('races.together.noRoad', { name: name(away) }));
      return false;
    }
    host.stopJump();
    turn = again ? turn + 1 : 0;
    result.close();
    // (the race of the list can change while they drive)
    const own = again ? race : structuredClone(race);
    const runs = races.startTogether(own, seats.map((s, i) => ({ driving: s.driving!, driver: split.racers[i]?.driver })), () => places(own));
    if (!runs) return false;
    on = { race: own, rules: new RaceTogether(runs.length), runs, landings: new Landings(own.ramps) };
    waited = false;
    sinceOver = 0;
    gapAt.length = 0;
    settle();
    return true;
  }

  /** The vehicles stand still, and are drawn where they are now. */
  function settle(): void {
    for (const { desktop, driving, walker } of seats) {
      desktop.yaw = desktop.pitch = 0;
      driving!.update(0, NO_INPUT, walker);
    }
  }

  /** What the rules look at. */
  const racers = (runs: readonly RaceAttempt[]): Racer[] =>
    runs.map(({ run, clock, out, driving }) => {
      const { x, z } = driving.vehicle.position;
      const next = run.gates[run.next];
      return { splits: run.splits, toNext: next ? toGate(next, x, z) : 0, clock, time: run.finishedIn, out };
    });

  /** A frame begins, before the vehicles move (not while the game is paused). */
  function begin(dt: number): void {
    if (on && game.races?.together !== on.runs) clear();
    if (!on || result.isOpen) return;
    const { rules, runs, race, landings } = on;
    const loaded = seats.every((s) => !s.dataHold);
    if (rules.holds) {
      if (!loaded) waited = true;
      else if (waited) {
        // the ground, the road and what stands there are known now
        waited = false;
        turn--;
        start(race, true);
        return;
      }
    }
    const { number } = rules;
    if (rules.begin(dt, loaded)) {
      for (const a of runs) a.run.go(0);
      for (const s of seats) s.gamepad.rumble(0.6, 0.9, 300);
    } else if (rules.number !== undefined && rules.number !== number) for (const s of seats) s.gamepad.rumble(0.15, 0.4, 120);
    if (rules.phase !== 'racing' && rules.phase !== 'over') return;
    for (const a of runs) {
      // one clock for all: a vehicle that was put back on the road has lost the rest of a step
      const clock = rules.before - a.driving.vehicle.pendingTime;
      if (loaded && !a.finished && Math.abs(a.clock - clock) > 1e-6) a.clock = clock;
    }
    if (rules.phase !== 'over' || !landings.done || covered) return;
    sinceOver += dt;
    if (sinceOver < TO_RESULT) return;
    if (runs.some((a) => a.finished)) showResult();
    else end();
  }

  /** What the end of the race looks at. */
  const landers = (runs: readonly RaceAttempt[]): Lander[] =>
    runs.map(({ finished, out, driving: { active, vehicle: v } }) => ({ finished, out, drives: active, grounded: v.grounded, x: v.position.x, z: v.position.z, vx: v.vx, vz: v.vz }));

  /** Nobody waits for a landing any more. */
  function landed(): void {
    on!.landings.done = true;
    game.races?.allLanded();
  }

  /** The vehicles have moved for `dt` s. */
  function look(dt: number): void {
    if (!on || game.races?.together !== on.runs) return;
    const { rules, runs, landings } = on;
    const before = [...rules.gaps];
    rules.look(racers(runs));
    if (!rules.holds && !landings.done) {
      // (while the map loads under somebody all stand still, also in the air: only the longest wait goes on)
      const loaded = seats.every((s) => !s.dataHold);
      landings.look(loaded ? dt : 0, landers(runs));
      if (!loaded && rules.phase === 'over') landings.wait(dt);
      if (landings.done) landed();
    }
    rules.gaps.forEach((g, i) => {
      if (g !== before[i]) gapAt[i] = rules.time;
    });
  }

  function showResult(): void {
    const { race, rules, runs } = on!;
    result.showResult(
      race.name,
      rules.result(racers(runs)),
      runs.map((a, i) => ({ name: name(i), colour: PERSON_COLOURS[i] ?? '', ...(a.newBest ? { newBest: a.newBest.time } : {}) })),
    );
  }

  const name = (i: number): string => split.racers[i]?.name ?? '';

  /** What the part of person `i` shows. */
  function view(i: number): RaceView {
    const { rules, runs, landings } = on!;
    const a = runs[i]!;
    const { run } = a;
    const { phase, winner, number } = rules;
    const going = phase === 'racing' || phase === 'over';
    const facts = [...(run.laps > 1 ? [t('races.hud.lap', { lap: run.lap + 1, laps: run.laps })] : []), t('races.hud.gate', { gate: Math.min(run.next + 1, run.gates.length), gates: run.gates.length })].join(' · ');
    const v: RaceView = { time: formatRaceTime(a.shownTime ?? 0), facts };
    if (phase === 'waiting') return { ...v, message: t('races.together.loading') };
    if (number !== undefined) return { ...v, big: String(number), message: game.races?.groundNote(a) };
    if (!going) return v;
    if (!a.out) v.place = t(PLACES[rules.order.indexOf(i)]!);
    const gap = rules.gaps[i];
    const fresh = gap && rules.time - (gapAt[i] ?? 0) < FRESH;
    if (gap) {
      const text = t('races.together.gap', { gap: gapText(gap.seconds) });
      v.gap = { text: fresh && !a.finished ? t('races.together.gapAt', { n: gap.gate + 1, gap: text }) : text, ahead: gap.seconds < 0, fresh: !!fresh };
    }
    if (a.finished && !landings.done) {
      const others = landings.waitsFor.filter((j) => j !== i).map(name);
      v.message = others.length ? t('races.together.waiting', { name: others.join(', ') }) : t('races.together.finished');
    } else if (winner !== undefined) {
      if (winner === i) v.big = t('races.together.youWin');
      else if (a.finished || a.out) v.message = t('races.together.wins', { name: name(winner) });
      else v.message = t('races.together.goOn', { name: name(winner), keys: host.hint(seats[i]!, 'race-abort') });
    } else if (rules.time < GO) v.big = t('races.run.go');
    // (a missed checkpoint is more important than who has won)
    if (a.told && !a.finished) v.message = a.told;
    if (a.finished || a.out) return v;
    const rival = rules.rival(i);
    const { x, z } = a.driving.vehicle.position;
    if (rival !== undefined && !runs[rival]!.finished && !runs[rival]!.out) {
      const p = runs[rival]!.driving.vehicle.position;
      const away = Math.hypot(p.x - x, p.z - z);
      // (side by side the place says enough)
      if (away >= SIDE_BY_SIDE) v.distance = t(rules.order.indexOf(i) ? 'races.together.behind' : 'races.together.ahead', { distance: formatDistance(away) });
    }
    const next = run.gates[run.next];
    if (next) {
      const left = wrapAngle(Math.atan2(x - next.x, z - next.z) - seats[i]!.rig.rotation.y);
      if (Math.abs(left) > OUT_OF_VIEW) v.arrow = { left, text: formatDistance(toGate(next, x, z)) };
    }
    return v;
  }

  /** The race whose start person `i` is at, and how it starts, in one line. */
  function startLine(seat: Seat, i: number): string {
    // (who flies cannot start one)
    const p = seatFlies(seat) ? undefined : game.races?.promptOf(i);
    if (!p) return '';
    return p.action ? t('races.together.startLine', { name: p.title, keys: host.startHint(seat) }) : `${p.title}: ${p.reason}`;
  }

  /** `who` asked for the race at whose start they are: with a gamepad their own; a key can be anybody's. */
  function startAt(who: readonly Seat[]): boolean {
    const { races } = game;
    const person = who.filter((s) => !seatFlies(s)).map((s) => seats.indexOf(s)).find((i) => races?.promptOf(i)?.action);
    if (person !== undefined) void races!.act(races!.promptOf(person)!.action!.id, person);
    return person !== undefined;
  }

  /**
   * Something else covers the game now: the box goes for good, and with the result (also one that is about to show) the
   * race. While somebody is in a jump at the finish, or the result waits under what is open already, the race stays.
   */
  function dismiss(): void {
    if (on && (result.isOpen || (on.rules.phase === 'over' && on.landings.done && !covered))) end();
    else result.close();
  }

  /** Tells the host what is new, however it came. The race lasts until nobody drives or flies in it any more. */
  function tell(): void {
    const racing = split.on && !!on && game.races?.together === on.runs && !(on.rules.phase === 'over' && on.landings.done);
    if (told.on === split.on && told.racing === racing) return;
    told = { on: split.on, racing };
    host.changed({ ...told });
  }

  /** Per frame, also while the game is paused. `silent`: the gamepads are not for the box with the result; `over`: something is open over the game, and the box waits. */
  function update(silent: boolean, over: boolean): void {
    covered = over;
    // (the list of the races is for two)
    if (!split.on) clear();
    tell();
    result.update(silent);
    if (on && result.isOpen) showResult();
    display.update(split.display.views, on && split.on ? seats.map((_, i) => view(i)) : undefined, split.on && !result.isOpen ? seats.map(startLine) : []);
  }

  /** The races that can start, the nearest one first. */
  function choose(): void {
    const { races } = game;
    if (!races || !split.on) return;
    const p = seatPosition(seats[0]);
    result.showRaces(
      races
        .list()
        .flatMap((r) => (r.startable && r.start ? [{ id: r.id, name: r.name, length: races.estimate(r.id)?.length ?? 0, away: Math.hypot(r.start.x - p.x, r.start.z - p.z) }] : []))
        .sort((a, b) => a.away - b.away),
    );
  }

  /** `run` ends the split screen: in a race it asks first. */
  const leaving = (run: () => void) => (): void => (on ? askConfirm(t('races.together.askLeave'), run) : run());

  return {
    result,
    /** The vehicles stand still: before "go", and under the box with the result. */
    get holds(): boolean {
      return !!on && (on.rules.holds || result.isOpen || seats.some((s) => s.dataHold));
    },
    /** For tests. */
    get rules(): RaceTogether | undefined {
      return on?.rules;
    },
    start,
    begin,
    look,
    update,
    dismiss,
    leaving,
    /** The entry of the menu: a race for everybody; undefined without races, and during one. */
    entry: (): (() => void) | undefined => (split.on && !on && game.races ? choose : undefined),
    /** What an action does for a race of several people; false: it is not about one. */
    action(a: Action, seat: Seat, source?: 'pad'): boolean {
      // (on a gamepad the button that gets out of the vehicle starts the race, as for one player)
      if (!on) {
        const own = a === 'drive' && source === 'pad';
        if (!split.on || !game.races || !(own || a === 'race-start')) return false;
        // away from every start: the list of the races
        if (!startAt(own ? [seat] : [seat, ...seats])) choose();
        return true;
      }
      const { rules, runs } = on;
      const own = runs[seats.indexOf(seat)];
      if (a === 'vehicle' || a === 'vehicle-look') own?.say(t('races.together.noVehicle'), 3);
      else if (a === 'drive-run') askConfirm(t('races.together.askAgain'), () => on && start(on.race, true));
      else if (a === 'race-abort') {
        if (rules.winner === undefined) askConfirm(t('races.together.askEnd'), end);
        // who is still driving ends it for themselves, who is at the finish for the others
        else askConfirm(t('races.together.askGiveUp'), () => {
          if (on?.runs !== runs) return;
          (own && !own.finished ? [own] : runs).forEach((r) => game.races?.giveUp(r));
          if (rules.phase !== 'over') return;
          // everybody is at the finish: the result now, whoever is still in a jump
          landed();
          sinceOver = TO_RESULT;
        });
      } else return a === 'race-start';
      return true;
    },
    dispose: () => result.dispose(),
  };
}
