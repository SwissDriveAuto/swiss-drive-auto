import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { COUNTDOWN, RaceTogether, type Racer } from './race-together.ts';

/** People who drive evenly: gates every 100 m, `speeds` in m/s, each with a start of `ahead` m. */
class Drive {
  readonly rules: RaceTogether;
  readonly racers: Racer[];
  readonly speeds: number[];
  private readonly gates: number;
  private readonly at: number[];

  constructor(speeds: number[], gates = 3, ahead: number[] = []) {
    this.rules = new RaceTogether(speeds.length);
    this.speeds = speeds;
    this.gates = gates;
    this.at = speeds.map((_, i) => ahead[i] ?? 0);
    this.racers = this.at.map((at) => ({ splits: [], toNext: 100 - at, clock: 0 }));
  }

  frame(dt = 0.05, loaded = true): boolean {
    const go = this.rules.begin(dt, loaded);
    if (this.rules.phase === 'racing' && loaded)
      this.racers.forEach((r, i) => {
        if (r.time !== undefined || r.out) return;
        const from = this.at[i]!;
        const to = from + this.speeds[i]! * dt;
        const gate = (r.splits.length + 1) * 100;
        r.clock = this.rules.time;
        if (from < gate && to >= gate) r.splits = [...r.splits, this.rules.before + (gate - from) / this.speeds[i]!];
        if (r.splits.length === this.gates) r.time = r.splits.at(-1);
        this.at[i] = to;
        r.toNext = (r.splits.length + 1) * 100 - to;
      });
    this.rules.look(this.racers);
    return go;
  }

  toGo(): void {
    while (!this.frame());
  }

  toEnd(): void {
    for (let i = 0; this.rules.phase !== 'over' && i < 10_000; i++) this.frame();
  }
}

describe('a race of several people', () => {
  for (const speeds of [[20, 25], [20, 25, 30, 22]]) {
    const n = speeds.length;
    describe(`${n} people`, () => {
      it('waits for the map of everybody, counts 3, 2, 1, and then all clocks start at once', () => {
        const d = new Drive(speeds);
        for (let i = 0; i < 20; i++) d.frame(0.05, false);
        assert.equal(d.rules.phase, 'waiting');
        const numbers: (number | undefined)[] = [];
        let frames = 0;
        for (let go = false; !go; frames++) {
          go = d.frame();
          if (numbers.at(-1) !== d.rules.number) numbers.push(d.rules.number);
          assert.equal(d.rules.time, go ? 0.05 : 0, 'no time before go');
        }
        assert.deepEqual(numbers, [3, 2, 1, undefined]);
        assert.ok(Math.abs(frames * 0.05 - COUNTDOWN) < 0.11);
        assert.ok(d.racers.every((r) => r.clock === 0.05));
      });

      it('counts again from 3 when the map of somebody is gone in the countdown', () => {
        const d = new Drive(speeds);
        for (let i = 0; i < 40; i++) d.frame();
        assert.equal(d.rules.number, 2);
        d.frame(0.05, false);
        assert.equal(d.rules.number, undefined);
        d.frame();
        assert.equal(d.rules.number, 3);
      });

      it('stops the clock while somebody waits for the map', () => {
        const d = new Drive(speeds);
        d.toGo();
        const { time } = d.rules;
        d.frame(0.05, false);
        assert.equal(d.rules.time, time);
      });

      it('the fastest one wins, and the result has the order, the times and the gaps', () => {
        const d = new Drive(speeds);
        d.toGo();
        d.toEnd();
        const fast = speeds.map((_, i) => i).sort((a, b) => speeds[b]! - speeds[a]!);
        assert.equal(d.rules.winner, fast[0]);
        const lines = d.rules.result(d.racers);
        assert.deepEqual(lines.map((l) => l.racer), fast);
        assert.deepEqual(lines.map((l) => l.place), fast.map((_, i) => i + 1));
        lines.forEach((l) => {
          assert.ok(Math.abs(l.time! - 300 / speeds[l.racer]!) < 1e-6);
          assert.ok(Math.abs(l.gap! - (l.time! - lines[0]!.time!)) < 1e-9);
          assert.equal(l.gates.length, 3);
        });
        assert.ok(lines[0]!.gates.every((g) => g === 0));
      });

      it('at a gate each learns the exact gap to the one before them there, the first one that to the second', () => {
        const d = new Drive(speeds);
        d.toGo();
        while (!d.racers.every((r) => r.splits.length >= 1)) d.frame();
        const fast = speeds.map((_, i) => i).sort((a, b) => speeds[b]! - speeds[a]!);
        const at = (i: number) => 100 / speeds[i]!;
        fast.forEach((racer, i) => {
          const other = fast[i > 0 ? i - 1 : 1]!;
          const gap = d.rules.gaps[racer]!;
          assert.equal(gap.gate, 0);
          assert.equal(gap.to, other);
          assert.ok(Math.abs(gap.seconds - (at(racer) - at(other))) < 1e-9);
        });
      });

      it('ends when the others have given up; they have no place', () => {
        const d = new Drive(speeds);
        d.toGo();
        d.frame();
        for (let i = 1; i < n; i++) d.racers[i]!.out = true;
        d.frame();
        assert.equal(d.rules.phase, 'racing', 'one is still driving');
        assert.equal(d.rules.order[0], 0);
        d.toEnd();
        const lines = d.rules.result(d.racers);
        assert.equal(d.rules.winner, 0);
        assert.equal(lines[0]!.racer, 0);
        assert.ok(lines.slice(1).every((l) => l.place === undefined && l.time === undefined));
      });

      it('has the same place for the same time', () => {
        const d = new Drive(speeds.map(() => 20));
        d.toGo();
        d.toEnd();
        assert.deepEqual(d.rules.result(d.racers).map((l) => l.place), speeds.map(() => 1));
      });
    });
  }

  it('between two gates the order does not flicker side by side, and changes when somebody is clearly ahead', () => {
    const rules = new RaceTogether(2);
    rules.begin(0, true);
    rules.left = 0;
    rules.begin(0.1, true);
    const look = (a: number, b: number) => {
      rules.look([{ splits: [], toNext: a, clock: 1 }, { splits: [], toNext: b, clock: 1 }]);
      return rules.order[0];
    };
    assert.equal(look(50, 49), 0);
    assert.equal(look(48, 47.5), 0);
    assert.equal(look(47, 43), 1, 'clearly ahead');
    assert.equal(look(41, 42), 1, 'not clearly behind');
    assert.equal(look(38, 42), 0);
    // a gate counts at once
    rules.look([{ splits: [], toNext: 1, clock: 1 }, { splits: [1], toNext: 100, clock: 1 }]);
    assert.equal(rules.order[0], 1);
  });

  it('who is faster by less than a frame wins, whoever is looked at first', () => {
    const rules = new RaceTogether(2);
    rules.begin(0, true);
    rules.left = 0;
    rules.begin(0.1, true);
    // the second one is still a step behind the time of the first one
    rules.look([{ splits: [10.007], toNext: 0, clock: 10.01, time: 10.007 }, { splits: [], toNext: 0.1, clock: 10.002 }]);
    assert.equal(rules.winner, undefined);
    rules.look([{ splits: [10.007], toNext: 0, clock: 10.01, time: 10.007 }, { splits: [10.004], toNext: 0, clock: 10.02, time: 10.004 }]);
    assert.equal(rules.winner, 1);
    assert.equal(rules.phase, 'over');
  });

  it('knows whom each one is compared with', () => {
    const rules = new RaceTogether(4);
    assert.deepEqual([0, 1, 2, 3].map((i) => rules.rival(i)), [1, 0, 1, 2]);
    assert.equal(new RaceTogether(1).rival(0), undefined);
  });
});
