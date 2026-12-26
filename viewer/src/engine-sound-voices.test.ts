/** The sound of more than one vehicle, played on an audio context that only keeps what is connected and the last values. */
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { EngineSound, type Heard, heardFrom, voicePan, voiceShare } from './engine-sound.ts';
import type { DriveVehicle, VehicleInput, VehicleKind } from './vehicle.ts';

class Param {
  value = 0;
  setTargetAtTime(v: number) {
    this.value = v;
  }
  setValueAtTime = this.setTargetAtTime;
  exponentialRampToValueAtTime = () => undefined;
}

class FakeNode {
  readonly to = new Set<FakeNode>();
  readonly gain = new Param();
  readonly frequency = new Param();
  readonly playbackRate = new Param();
  readonly Q = new Param();
  readonly pan = new Param();
  channelCount = 2;
  channelCountMode = 'max';
  stopped = false;
  readonly kind: string;
  constructor(kind: string) {
    this.kind = kind;
  }
  connect(to: FakeNode) {
    this.to.add(to);
    return to;
  }
  disconnect() {
    this.to.clear();
  }
  start() {}
  stop() {
    this.stopped = true;
  }
}

class FakeContext {
  static last: FakeContext;
  readonly nodes: FakeNode[] = [];
  readonly destination = new FakeNode('destination');
  sampleRate = 8000;
  currentTime = 0;
  state = 'running';
  constructor() {
    FakeContext.last = this;
  }
  private make(kind: string) {
    const n = new FakeNode(kind);
    this.nodes.push(n);
    return n;
  }
  createGain = () => this.make('gain');
  createDynamicsCompressor = () => this.make('limiter');
  createBiquadFilter = () => this.make('filter');
  createWaveShaper = () => this.make('shaper');
  createBufferSource = () => this.make('source');
  createOscillator = () => this.make('oscillator');
  createStereoPanner = () => this.make('panner');
  createBuffer = (_: number, length: number) => ({ duration: 1, getChannelData: () => new Float32Array(length), copyToChannel: () => undefined });
  resume = () => Promise.resolve();
  suspend = () => {
    this.state = 'suspended';
    return Promise.resolve();
  };
  close = () => Promise.resolve();

  of(kind: string) {
    return this.nodes.filter((n) => n.kind === kind);
  }
  /** The nodes that `n` is fed by. */
  into(n: FakeNode) {
    return this.nodes.filter((from) => from.to.has(n));
  }
  /** What feeds the limiter: the voices. */
  get voices() {
    return this.into(this.of('limiter')[0]!);
  }
}

const gas: VehicleInput = { throttle: 1, steer: 0, handbrake: false };
const vehicle = (kind: VehicleKind, more: Partial<DriveVehicle> = {}) => ({ kind, yaw: 0, vx: 0, vz: -20, vy: 0, grounded: true, braking: false, surface: 'paved', topSpeedScale: 1, ...more }) as DriveVehicle;
const drives = (kind: VehicleKind, pan = 0, more: Partial<DriveVehicle> = {}): Heard => ({ vehicle: vehicle(kind, more), input: gas, pan });
const silent: Heard = { vehicle: undefined, input: undefined };
const FULL = 0.6 * 0.8;
const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) < 0.005, `${what}: ${a}, not ${b}`);

describe('the sound of more than one vehicle', () => {
  const g = globalThis as { AudioContext?: unknown };
  const real = g.AudioContext;
  let sound: EngineSound;
  const run = (seconds: number, ...heard: Heard[]) => {
    for (let i = 0; i < seconds * 60; i++) sound.update(1 / 60, heard);
  };
  beforeEach(() => {
    g.AudioContext = FakeContext;
    sound = new EngineSound(new EventTarget());
  });
  afterEach(() => {
    sound.dispose();
    g.AudioContext = real;
  });

  it('is one voice at its full volume for one player, straight into the limiter', () => {
    run(1, drives('car'));
    const ctx = FakeContext.last;
    const [master, ...more] = ctx.voices;
    assert.ok(master!.kind === 'gain' && !more.length && !ctx.of('panner').length);
    assert.equal(master!.gain.value, FULL);
    assert.deepEqual([...ctx.of('limiter')[0]!.to], [ctx.destination], 'the limiter is the last one');
    assert.equal(ctx.of('source').length, 4, 'an engine and three noises');
  });

  it('plays both, left and right, each at about 0.7 of its power', () => {
    run(2, drives('car', -0.35), drives('bike', 0.35));
    const ctx = FakeContext.last;
    assert.deepEqual(ctx.voices.map((n) => n.kind), ['panner', 'panner']);
    assert.deepEqual(ctx.voices.map((n) => n.pan.value), [-0.35, 0.35]);
    for (const p of ctx.voices) {
      assert.equal(p.channelCountMode, 'explicit', 'no quieter for having one channel');
      const { value } = ctx.into(p)[0]!.gain;
      // a stereo panner adds cos to one side and leaves sin of the other
      const x = (0.65 * Math.PI) / 2;
      near(value * Math.sqrt(((1 + Math.cos(x)) ** 2 + Math.sin(x) ** 2) / 2), FULL * Math.SQRT1_2, 'the power of both sides');
      assert.equal(ctx.into(ctx.into(p)[0]!).length, 4, 'engine, tyres, ground and wind');
    }
    assert.equal(ctx.of('limiter').length, 1, 'one limiter behind the sum');
  });

  it('is in the middle for pictures one above the other', () => {
    run(2, drives('car'), drives('car'));
    const ctx = FakeContext.last;
    for (const p of ctx.voices) {
      assert.equal(p.pan.value, 0);
      near(ctx.into(p)[0]!.gain.value, FULL * Math.SQRT1_2, 'the volume');
    }
  });

  it('gives the full volume, without a jump, to the one who still sounds', () => {
    run(2, drives('car'), drives('kart'));
    const ctx = FakeContext.last;
    const volume = (i: number) => ctx.into(ctx.voices[i]!)[0]!.gain.value;
    run(1 / 60, drives('car'), silent);
    assert.ok(volume(0) < FULL * 0.75, 'eased');
    assert.equal(volume(1), 0);
    run(2, drives('car'), silent);
    near(volume(0), FULL, 'alone');
    run(2, drives('car'), drives('kart'));
    near(volume(0), FULL * Math.SQRT1_2, 'both again');
    near(volume(1), FULL * Math.SQRT1_2, 'both again');
  });

  it('is silent for both in a pause and with the sound off', () => {
    run(1, drives('car'), drives('car'));
    const ctx = FakeContext.last;
    const volumes = () => ctx.voices.map((p) => ctx.into(p)[0]!.gain.value);
    run(0.1, silent, silent);
    assert.deepEqual(volumes(), [0, 0]);
    run(0.1, drives('car'), drives('car'));
    assert.ok(volumes().every((v) => v > 0));
    sound.volume = 0;
    run(0.1, drives('car'), drives('car'));
    assert.deepEqual(volumes(), [0, 0]);
  });

  it('drops the second voice when the split screen ends, and is as before', () => {
    run(1, drives('car', -0.35), drives('bike', 0.35));
    const ctx = FakeContext.last;
    const second = ctx.into(ctx.voices[1]!)[0]!;
    run(2, drives('car'));
    assert.equal(second.gain.value, 0);
    assert.equal(ctx.of('source').filter((s) => !s.stopped).length, 4, 'only the sources of the first one go on');
    const straight = ctx.voices.filter((n) => n.kind === 'gain');
    assert.equal(straight.length, 1);
    near(straight[0]!.gain.value, FULL, 'the full volume');
  });

  it('knocks for the one who lands', () => {
    const air = { grounded: false, vy: -9 };
    run(0.5, drives('car', -0.35), drives('car', 0.35, air));
    run(1 / 60, drives('car', -0.35), drives('car', 0.35));
    const ctx = FakeContext.last;
    const [knock, ...more] = ctx.of('oscillator');
    assert.ok(knock && !more.length);
    const [gain] = knock.to;
    assert.deepEqual([...gain!.to], [ctx.into(ctx.voices[1]!)[0]]);
  });

  it('has a place and a share for any number of people', () => {
    assert.deepEqual([0, 1].map((i) => voicePan(i, 2, true)), [-0.35, 0.35]);
    assert.deepEqual([0, 1, 2].map((i) => voicePan(i, 3, true)), [-0.35, 0, 0.35]);
    assert.deepEqual([voicePan(0, 1, true), voicePan(1, 2, false)], [0, 0]);
    assert.deepEqual([0, 1, 4].map(voiceShare), [1, 1, 0.5]);
    run(1, drives('car', -0.35), drives('bike'), drives('kart', 0.35));
    assert.equal(FakeContext.last.voices.length, 3);
  });
});

it('a vehicle far from who flies gets quieter for them only', () => {
  assert.equal(heardFrom([6, 20]), 1);
  assert.ok(Math.abs(heardFrom([6, 5000]) - Math.SQRT1_2) < 1e-3, 'its driver hears it');
  assert.ok(heardFrom([6, 50]) > heardFrom([6, 100]));
});
