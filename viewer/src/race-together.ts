/**
 * The rules of a race that several people drive at the same time: all wait for the map, the countdown, one clock from
 * "go", who is where, the gaps at the gates, and the result. For any number of people; what each vehicle passes is in
 * race-model.ts (`RaceRun`). No rendering here, tested under `node:test`.
 */

/** Seconds from the first number to "go". */
export const COUNTDOWN = 3;
/** Between two gates somebody must be this much nearer to the next one to be shown before the other, m: side by side nothing flickers. */
const CLEARLY = 3;
/** Times closer than this are the same, s. */
const SAME = 0.0005;

/** One vehicle as it is after a frame. */
export interface Racer {
  /** The time at each gate that it has passed, s from "go". */
  splits: readonly number[];
  /** From the vehicle to its next gate, m. */
  toNext: number;
  /** Its clock: how far its steps have come, s from "go". */
  clock: number;
  /** Its time at the finish. */
  time?: number | undefined;
  /** The person has ended the race for themselves. */
  out?: boolean;
}

/** The gap to somebody at the last gate that both have passed: `seconds` above zero is behind them. */
export interface GateGap {
  gate: number;
  to: number;
  seconds: number;
}

/** A line of the result. `place` is missing for who did not finish; who has the same time has the same place. */
export interface ResultLine {
  racer: number;
  place?: number;
  time?: number;
  /** Behind the first one, s. */
  gap?: number;
  /** Behind the fastest one at each gate passed, s. */
  gates: number[];
}

export type Phase =
  /** Not everybody's place at the start is loaded. */
  | 'waiting'
  | 'countdown'
  | 'racing'
  /** Everybody is at the finish or has given up. */
  | 'over';

export class RaceTogether {
  phase: Phase = 'waiting';
  /** Seconds left to "go". */
  left = COUNTDOWN;
  /** Seconds since "go": at the end of this frame, and before it. */
  time = 0;
  before = 0;
  /** The people from the first to the last. */
  readonly order: number[];
  readonly gaps: (GateGap | undefined)[];
  /** Who is first through the finish, known once nobody can be faster any more. */
  winner: number | undefined;
  /** The gates of each person that `gaps` knows. */
  private readonly seen: number[];

  constructor(count: number) {
    this.order = Array.from({ length: count }, (_, i) => i);
    this.gaps = this.order.map(() => undefined);
    this.seen = this.order.map(() => 0);
  }

  /** No vehicle moves. */
  get holds(): boolean {
    return this.phase === 'waiting' || this.phase === 'countdown';
  }

  /** The number of the countdown: 3, 2, 1; undefined when there is none. */
  get number(): number | undefined {
    return this.phase === 'countdown' ? Math.max(1, Math.ceil(this.left)) : undefined;
  }

  /** A frame begins, before the vehicles move. `loaded`: the map is there for everybody. True: this is "go". */
  begin(dt: number, loaded: boolean): boolean {
    let go = false;
    if (this.holds) {
      if (!loaded) {
        this.phase = 'waiting';
        this.left = COUNTDOWN;
        return false;
      }
      // (the first frame with the map is the first of the countdown)
      if (this.phase === 'waiting') this.phase = 'countdown';
      else this.left -= dt;
      if (this.left > 0) return false;
      this.phase = 'racing';
      go = true;
    }
    this.before = this.time;
    if (loaded) this.time += dt;
    return go;
  }

  /** The vehicles have moved. */
  look(racers: readonly Racer[]): void {
    if (this.phase !== 'racing') return;
    this.findGaps(racers);
    this.sort(racers);
    const times = racers.flatMap((r) => (r.time === undefined ? [] : [r.time]));
    const best = Math.min(...times);
    // (in one frame the vehicles are not at exactly the same time)
    if (this.winner === undefined && times.length && racers.every((r) => r.time !== undefined || r.out || r.clock >= best)) this.winner = this.order[0];
    if (racers.every((r) => r.time !== undefined || r.out)) this.phase = 'over';
  }

  /** Whom the gap and the distance of `racer` are about: the one before them, for the first one the one after them. */
  rival(racer: number): number | undefined {
    const at = this.order.indexOf(racer);
    return this.order[at > 0 ? at - 1 : 1];
  }

  /** The gates passed in this frame: who passes one learns the gap to the one before them there, and the first one there the gap to the second one. */
  private findGaps(racers: readonly Racer[]): void {
    const passed = new Set<number>();
    racers.forEach((r, i) => {
      for (let gate = this.seen[i]!; gate < r.splits.length; gate++) passed.add(gate);
      this.seen[i] = r.splits.length;
    });
    for (const gate of [...passed].sort((a, b) => a - b)) {
      const there = racers.flatMap((r, racer) => (gate < r.splits.length ? [{ racer, at: r.splits[gate]! }] : [])).sort((a, b) => a.at - b.at);
      there.forEach(({ racer, at }, i) => {
        const other = there[i > 0 ? i - 1 : 1];
        if (other) this.gaps[racer] = { gate, to: other.racer, seconds: at - other.at };
      });
    }
  }

  private sort(racers: readonly Racer[]): void {
    const { order } = this;
    /** Whether `a`, who is after `b` now, is before them. */
    const before = (a: Racer, b: Racer): boolean => {
      if (a.time !== undefined || b.time !== undefined) return a.time !== undefined && (b.time === undefined || a.time < b.time);
      if (!a.out !== !b.out) return !a.out;
      if (a.splits.length !== b.splits.length) return a.splits.length > b.splits.length;
      return a.toNext < b.toNext - CLEARLY;
    };
    for (let n = 1; n < order.length; n++)
      for (let i = order.length - 1; i > 0; i--) if (before(racers[order[i]!]!, racers[order[i - 1]!]!)) [order[i - 1], order[i]] = [order[i]!, order[i - 1]!];
  }

  result(racers: readonly Racer[]): ResultLine[] {
    const first = Math.min(...racers.map((r) => r.time ?? Infinity));
    return this.order.map((racer) => {
      const { time, splits } = racers[racer]!;
      const gates = splits.map((s, gate) => s - Math.min(...racers.map((r) => r.splits[gate] ?? Infinity)));
      if (time === undefined) return { racer, gates };
      return { racer, place: 1 + racers.filter((r) => r.time !== undefined && r.time < time - SAME).length, time, gap: time - first, gates };
    });
  }
}
