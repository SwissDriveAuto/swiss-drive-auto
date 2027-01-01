import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { BIKE_VOICE, CAR_VOICE, engineAt, engineChoices, engineLoop, EngineSound, KART_CALM_VOICE, KART_VOICE, loopWeights, mix, nextEngine, packVoice, SoundModel, type EngineVoice, type SoundPack } from './engine-sound.ts';
import { SURFACES, type DriveVehicle, type VehicleInput } from './vehicle.ts';

/** A vehicle heading north (yaw 0: forward is −z) at `speed` m/s, sliding sideways at `side` m/s. */
function vehicle(speed: number, opts: Partial<DriveVehicle> & { side?: number } = {}): DriveVehicle {
  const { side = 0, ...rest } = opts;
  return { kind: 'car', yaw: 0, vx: side, vz: -speed, vy: 0, grounded: true, braking: false, surface: 'paved', topSpeedScale: 1, ...rest } as DriveVehicle;
}
const gas: VehicleInput = { throttle: 1, steer: 0, handbrake: false };
const coast: VehicleInput = { throttle: 0, steer: 0, handbrake: false };

describe('engine sound', () => {
  it('revs up through the gears while accelerating and stays between idle and redline', () => {
    const m = new SoundModel(CAR_VOICE);
    const top = SURFACES.paved.topSpeed;
    const gears: number[] = [];
    const revs: number[] = [];
    let drops = 0;
    for (let t = 0; t < 30; t += 1 / 60) {
      const f = m.step(1 / 60, vehicle((t / 30) * top), gas);
      assert.ok(m.rpm >= CAR_VOICE.idle * 0.9 && m.rpm <= CAR_VOICE.redline * 1.02);
      revs.push(f.rev);
      if (revs.length > 20 && f.rev < revs.at(-21)! - 0.15 && !(revs.at(-2)! < revs.at(-22)! - 0.15)) drops++;
      if (gears.at(-1) !== m.gear) gears.push(m.gear);
    }
    assert.deepEqual(gears, [1, 2, 3, 4, 5, 6], 'shifts up one gear at a time');
    assert.ok(drops >= 4, 'the revs fall back at each shift');
  });

  it('pulls hard with the throttle and idles quietly when stopped', () => {
    const m = new SoundModel(CAR_VOICE);
    let f = m.step(0.1, vehicle(0), coast);
    for (let i = 0; i < 60; i++) f = m.step(1 / 60, vehicle(0), coast);
    assert.ok(f.rev < 0.05 && f.load < 0.2, 'idle');
    for (let i = 0; i < 30; i++) f = m.step(1 / 60, vehicle(15), gas);
    assert.ok(f.load > 0.9 && f.rev > 0.3, 'pulling');
  });

  it('revs freely in the air and thumps on landing', () => {
    const m = new SoundModel(BIKE_VOICE);
    let f = m.step(1 / 60, vehicle(10, { kind: 'bike' }), gas);
    for (let i = 0; i < 60; i++) f = m.step(1 / 60, vehicle(10, { kind: 'bike', grounded: false, vy: -8 }), gas);
    assert.ok(f.rev > 0.85, 'near the redline in the air');
    assert.equal(f.thump, 0);
    f = m.step(1 / 60, vehicle(10, { kind: 'bike' }), gas);
    assert.ok(f.thump > 0.4, 'a landing from 8 m/s');
    f = m.step(1 / 60, vehicle(10, { kind: 'bike' }), gas);
    assert.equal(f.thump, 0, 'one thump');
  });

  it('squeals in a drift on a paved road and crunches on gravel', () => {
    const m = new SoundModel(CAR_VOICE);
    assert.equal(m.step(1 / 60, vehicle(20), gas).skid, 0, 'straight: no squeal');
    assert.ok(m.step(1 / 60, vehicle(20, { side: 6 }), gas).skid > 0.6, 'sliding sideways');
    assert.ok(m.step(1 / 60, vehicle(20, { braking: true }), { throttle: 0, steer: 0, handbrake: true }).skid > 0.8, 'the handbrake');
    const g = m.step(1 / 60, vehicle(15, { surface: 'track', side: 6 }), gas);
    assert.equal(g.skid, 0);
    assert.ok(g.crunch > 0.5, 'gravel');
    assert.ok(m.step(1 / 60, vehicle(35), gas).wind > m.step(1 / 60, vehicle(10), gas).wind, 'more wind faster');
  });
});

describe('engine voices', () => {
  it('makes a loop of firing pulses for every built-in engine, loud and without gaps or overflow', () => {
    for (const v of [CAR_VOICE, BIKE_VOICE, KART_VOICE, KART_CALM_VOICE]) {
      const loop = engineLoop(v, 8000);
      assert.ok(loop.length > 1000, v.name);
      let peak = 0;
      let energy = 0;
      for (const x of loop) {
        assert.ok(Number.isFinite(x));
        peak = Math.max(peak, Math.abs(x));
        energy += x * x;
      }
      assert.ok(Math.abs(peak - 1) < 1e-6, `${v.name}: normalised`);
      assert.ok(Math.sqrt(energy / loop.length) > 0.05, `${v.name}: not silent`);
    }
  });

  it('crossfades the two recorded loops nearest to the engine speed', () => {
    assert.deepEqual(loopWeights([1000, 4000, 7000], 500), [1, 0, 0]);
    assert.deepEqual(loopWeights([7000, 1000, 4000], 9000), [1, 0, 0]);
    const w = loopWeights([1000, 4000, 7000], 5500);
    assert.equal(w[0], 0);
    assert.ok(Math.abs(w[1]! - Math.SQRT1_2) < 1e-9 && Math.abs(w[2]! - Math.SQRT1_2) < 1e-9, 'half way: equal power');
  });

  it('offers only the recorded engines, in their order, the built-in one only without them', () => {
    const packs = [
      { name: 'Test saloon', vehicle: 'car' as const, loops: [{ file: 'a.ogg', rpm: 3000 }] },
      { name: 'Test V8', vehicle: 'car' as const, loops: [{ file: 'b.ogg', rpm: 3000 }] },
    ];
    assert.deepEqual(engineChoices('car', packs), ['Test saloon (recorded)', 'Test V8 (recorded)']);
    assert.deepEqual(engineChoices('bike', packs), [BIKE_VOICE.name], 'no bike pack: the built-in engine');
    assert.equal(engineAt('car', packs, 0).pack?.name, 'Test saloon', 'the first recorded pack is the default');
    assert.equal(engineAt('car', packs, 0).voice, CAR_VOICE, "on the built-in engine's gearbox");
    assert.equal(engineAt('car', packs, 1).pack?.name, 'Test V8');
    assert.equal(engineAt('car', packs, 6).pack?.name, 'Test saloon', 'an old saved built-in choice: the default');
    assert.equal(engineAt('car', [], 0).pack, undefined, 'no packs: the built-in engine');
    assert.equal(engineAt('bike', packs, 0).voice, BIKE_VOICE);
  });
});

const hash = (values: Iterable<number>, digits: number) => createHash('sha256').update(Array.from(values, (x) => (Math.round(x * 10 ** digits) + 0).toString()).join()).digest('hex').slice(0, 16);

it('keeps the loop of every built-in engine, however it is worked out', () => {
  const kept = [[CAR_VOICE, '7ef0f61df2742f53'], [BIKE_VOICE, '26758018f433292b'], [KART_VOICE, 'b1fcfa3f36b95504'], [KART_CALM_VOICE, '44f0fdc6e94baedb']] as const;
  for (const [voice, was] of kept) assert.equal(hash(engineLoop(voice, 8000), 4), was, voice.name);
});

describe('the engines of the go-kart', () => {
  const kart = (speed: number, opts: Parameters<typeof vehicle>[1] = {}) => vehicle(speed, { kind: 'kart', ...opts });
  const packs = JSON.parse(readFileSync(new URL('../public/sounds/packs.json', import.meta.url), 'utf8')) as SoundPack[];
  /** The last frame after `seconds` at one speed. */
  const hold = (m: SoundModel, seconds: number, speed = 36, input = gas, opts: Parameters<typeof vehicle>[1] = {}) => {
    let f = m.step(0, kart(speed, opts), input);
    for (let i = 0; i < seconds * 60; i++) f = m.step(1 / 60, kart(speed, opts), input);
    return f;
  };

  it('offers the calm engine first, also for settings without a choice or with one past the end, then the loud one and the recordings', () => {
    assert.deepEqual(engineChoices('kart', packs), [KART_CALM_VOICE.name, KART_VOICE.name, 'Two-stroke with gears (recorded)', 'Rental kart, four-stroke (recorded)']);
    assert.deepEqual(engineChoices('kart', []), [KART_CALM_VOICE.name, KART_VOICE.name]);
    for (const choice of [0, 9]) assert.deepEqual(engineAt('kart', packs, choice), { pack: undefined, voice: KART_CALM_VOICE });
    assert.equal(engineAt('kart', packs, 1).voice, KART_VOICE);
    assert.equal(engineAt('kart', packs, 2).pack?.name, 'Two-stroke with gears');
    assert.equal(engineAt('kart', packs, 3).pack?.name, 'Rental kart, four-stroke');
    assert.equal(engineAt('kart', [], 3).voice, KART_CALM_VOICE);
  });

  it('keeps the loud two-stroke as it always was: the same loop, the same frames, the same filters', () => {
    const m = new SoundModel(KART_VOICE);
    const heard: number[] = [];
    for (let i = 0; i < 3600; i++) {
      const t = i / 60;
      const speed = Math.min(36, t * 4) * (t > 50 ? (60 - t) / 10 : 1);
      const f = m.step(1 / 60, kart(speed, { side: t > 40 && t < 43 ? 5 : 0, grounded: !(t > 45 && t < 46), braking: t > 50, surface: t > 47 && t < 49 ? 'off' : 'paved' }), t < 1 || t > 50 ? coast : gas);
      if (i % 30 === 0) heard.push(f.rpm, f.rev, f.load, f.skid, f.crunch, f.wind, f.thump, ...Object.values(mix(f, KART_VOICE, false)));
    }
    assert.equal(hash(heard, 5), '0b08e0cb2a4294e4');
    const [now, later] = [hold(m, 1), hold(m, 60)];
    assert.ok(later.calm === 0 && later.roll === 0 && Math.abs(later.rpm - now.rpm) < 1, 'an even tone at the top speed');
  });

  const voices: [string, EngineVoice, boolean][] = [[KART_CALM_VOICE.name, KART_CALM_VOICE, false], ...packs.filter((p) => p.vehicle === 'kart').map((p): [string, EngineVoice, boolean] => [p.name, packVoice(engineAt('kart', packs, 2).voice, p), true])];
  for (const [name, voice, recorded] of voices)
    it(`eases at a steady speed and is full again with the throttle: ${name}`, () => {
      const m = new SoundModel(voice);
      const full = hold(m, 2);
      assert.equal(full.calm, 0, 'not yet');
      const calm = hold(m, 20);
      const [loud, soft] = [mix(full, voice, recorded), mix(calm, voice, recorded)];
      assert.ok(calm.calm > 0.95 && calm.rpm < full.rpm * 0.95 && calm.roll > 0.9);
      assert.ok(soft.engine < loud.engine * 0.6 && soft.tone < loud.tone * 0.6, 'softer and duller');
      const tones = Array.from({ length: 10 }, () => hold(m, 1).rpm);
      const spread = (Math.max(...tones) - Math.min(...tones)) / calm.rpm;
      assert.ok(spread > 0.01 && spread < 0.08, `small changes of the tone: ${spread}`);
      hold(m, 1, 36, coast);
      const again = hold(m, 0.5);
      assert.ok(again.calm < 0.05 && mix(again, voice, recorded).engine > loud.engine * 0.95, 'the throttle');
      hold(m, 20);
      assert.ok(hold(m, 0.5, 36, gas, { side: 5 }).calm < 0.05, 'a slide');
      hold(m, 20);
      assert.ok(hold(m, 0.5, 30).calm < 0.05, 'another speed');
    });

  it('never eases on foot pace', () => {
    assert.equal(hold(new SoundModel(KART_CALM_VOICE), 20, 0, coast).calm, 0);
  });

  it('shifts up through all gears of the recorded two-stroke, and turns below its redline at the top speed', () => {
    const voice = packVoice(engineAt('kart', packs, 2).voice, packs.find((p) => p.name === 'Two-stroke with gears')!);
    const m = new SoundModel(voice);
    const gears = new Set<number>();
    for (let t = 0; t < 20; t += 1 / 60) {
      m.step(1 / 60, kart(Math.min(36, t * 3)), gas);
      gears.add(m.gear);
    }
    assert.deepEqual([...gears], [1, 2, 3, 4, 5, 6]);
    assert.ok(m.rpm < voice.redline * 0.85);
  });

  it('goes to the next engine and round to the first, from a choice past the end as from the first', () => {
    assert.deepEqual([0, 1, 2, 3, 9].map((c) => nextEngine(4, c)), [1, 2, 3, 0, 1]);
    assert.equal(nextEngine(1, 0), 0, 'the only engine stays');
  });

  /** An audio context that only keeps the last value each gain was sent to, in the order they were made. */
  class SilentContext {
    static gains: { value: number }[] = [];
    sampleRate = 8000;
    currentTime = 0;
    state = 'running';
    destination = {};
    node(value = { value: 0 }) {
      const param = Object.assign(value, { setTargetAtTime: (v: number) => void (value.value = v) });
      const node = { gain: param, frequency: { value: 0, setTargetAtTime: () => undefined }, playbackRate: { setTargetAtTime: () => undefined }, Q: { value: 0 }, start: () => undefined, stop: () => undefined, disconnect: () => undefined, connect: (to: unknown) => to };
      return node;
    }
    createGain() {
      const value = { value: 0 };
      SilentContext.gains.push(value);
      return this.node(value);
    }
    createDynamicsCompressor = () => this.node();
    createBiquadFilter = () => this.node();
    createWaveShaper = () => this.node();
    createBufferSource = () => this.node();
    createBuffer = (_: number, length: number) => ({ duration: 1, getChannelData: () => new Float32Array(length), copyToChannel: () => undefined });
    decodeAudioData = () => Promise.resolve(this.createBuffer(1, 8000));
    resume = () => Promise.resolve();
    suspend = () => Promise.resolve();
    close = () => Promise.resolve();
  }

  for (const [name, choice] of [['the calm two-stroke', 0], ['the loud two-stroke', 1], ['a recording', 3]] as const)
    it(`is silent in a pause, which does not count as time at a steady speed: ${name}`, async (context) => {
      SilentContext.gains = [];
      const g = globalThis as { AudioContext?: unknown };
      const real = g.AudioContext;
      g.AudioContext = SilentContext;
      context.after(() => void (g.AudioContext = real));
      context.mock.method(globalThis, 'fetch', () => Promise.resolve(new Response(new ArrayBuffer(8))));
      const sound = new EngineSound(new EventTarget());
      sound.packs = packs;
      sound.choice.kart = choice;
      const run = (seconds: number, driving = true) => {
        for (let i = 0; i < seconds * 60; i++) sound.update(1 / 60, [{ vehicle: driving ? kart(36) : undefined, input: driving ? gas : undefined }]);
      };
      // the loops of a recording load at the first frame
      run(0.1);
      await new Promise((r) => setTimeout(r, 20));
      run(2.5);
      const master = SilentContext.gains[0]!;
      const engine = () => SilentContext.gains.findLast((_, i, all) => i === all.length - (choice > 1 ? packs.find((p) => p.name.startsWith('Rental'))!.loops.length : 1) - 1)!.value;
      const before = engine();
      assert.ok(master.value > 0 && before > 0.3, `heard: ${before}`);
      run(20, false);
      assert.equal(master.value, 0, 'silent');
      run(0.3);
      assert.ok(master.value > 0, 'it goes on');
      assert.ok(Math.abs(engine() - before) < 0.01, 'as it was, not eased by the pause');
      run(10);
      assert.equal(engine() < before * 0.6, choice !== 1, 'only the time of the drive counts');
      sound.dispose();
    });

  it('has the file of every loop in packs.json', () => {
    for (const { file } of packs.flatMap((p) => p.loops)) assert.ok(existsSync(new URL(`../public/sounds/${file}`, import.meta.url)), file);
  });
});
