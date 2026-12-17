/**
 * Driving sounds, made in the browser with Web Audio: the engine, the tyres
 * and the wind of the car and the motorbike. The engines are built in (no
 * sound files) or recorded loops the owner adds (`SoundPack`).
 *
 * `SoundModel` (pure, tested) reads the vehicle and the controls each frame
 * and gives what is heard: the engine's speed through a simple gearbox (it
 * revs up, shifts up and falls back, revs freely in the air or with the
 * wheels spinning), its load (throttle), the tyres' squeal (a drift, a locked
 * brake or the handbrake on a paved road), the crunch of gravel and grass,
 * the wind and the thump of a landing. `EngineSound` plays that: a loop of
 * the engine's firing pulses (`engineLoop`: its cylinders, firing order and
 * exhaust resonances) or recorded loops, played at the engine's speed through
 * a distortion and a filter that open with the load, and filtered noise for
 * tyres and wind.
 */
import { SURFACES, type DriveVehicle, type Surface, type VehicleInput } from './vehicle.ts';

/** How a vehicle's engine sounds and shifts. */
export interface EngineVoice {
  /** The name on the settings page. */
  name: string;
  /** Idle and redline, rpm. */
  idle: number;
  redline: number;
  /** Firing pulses per revolution (cylinders / 2 for a four-stroke). */
  pulses: number;
  /** When each cylinder fires in the four-stroke cycle, degrees of crank angle (0–720). */
  firing: readonly number[];
  /** Loudness of each firing pulse in turn (a cross-plane V8's burble, a single's thump); repeats. */
  accents?: readonly number[];
  /** The exhaust's resonances, Hz: what makes a pulse a bark or a scream. */
  pipes: readonly number[];
  /** How long a pulse rings, s at the reference speed. */
  ring: number;
  /** Share of noise in a pulse (0 clean, 1 raw). */
  rough: number;
  /** Distortion, 1 mild to 8 raw. */
  drive: number;
  /** The top of each gear as a share of the paved top speed, from first up. */
  gears: readonly number[];
  /** Seconds the drive is cut while shifting. */
  shiftTime: number;
}

const CAR_GEARS = [0.2, 0.34, 0.5, 0.66, 0.84, 1.04];
const even = (n: number) => Array.from({ length: n }, (_, i) => (720 / n) * i);

/** The car's engines, the first is the default. */
export const CAR_VOICES: readonly EngineVoice[] = [
  { name: 'V8 sports car (flat-plane, screams)', idle: 1000, redline: 8500, pulses: 4, firing: even(8), pipes: [190, 420, 960], ring: 0.006, rough: 0.25, drive: 3, gears: CAR_GEARS, shiftTime: 0.12 },
  { name: 'V12 supercar (smooth, high)', idle: 1000, redline: 9000, pulses: 6, firing: even(12), pipes: [240, 520, 1300], ring: 0.004, rough: 0.18, drive: 2.5, gears: CAR_GEARS, shiftTime: 0.1 },
  { name: 'V8 muscle car (cross-plane, burbles)', idle: 750, redline: 6500, pulses: 4, firing: even(8), accents: [1, 0.62, 1.15, 0.78, 0.9, 1.25, 0.7, 1.05], pipes: [110, 260, 640], ring: 0.009, rough: 0.35, drive: 4, gears: CAR_GEARS, shiftTime: 0.2 },
  { name: 'Flat-six sports car', idle: 900, redline: 9000, pulses: 3, firing: even(6), accents: [1, 0.85, 1.05, 0.9, 1, 0.8], pipes: [170, 390, 1100], ring: 0.006, rough: 0.28, drive: 3.5, gears: CAR_GEARS, shiftTime: 0.12 },
  { name: 'Four-cylinder hatchback', idle: 850, redline: 7000, pulses: 2, firing: even(4), pipes: [150, 340, 800], ring: 0.007, rough: 0.3, drive: 2.5, gears: CAR_GEARS, shiftTime: 0.18 },
];

const BIKE_GEARS = [0.24, 0.42, 0.6, 0.8, 1.04];
/** The motorbike's engines, the first is the default. */
export const BIKE_VOICES: readonly EngineVoice[] = [
  { name: 'Motocross single (blats)', idle: 1600, redline: 11500, pulses: 0.5, firing: [0], pipes: [130, 330, 900], ring: 0.012, rough: 0.45, drive: 6, gears: BIKE_GEARS, shiftTime: 0.08 },
  { name: 'Sport bike, four cylinders (shrieks)', idle: 1300, redline: 14000, pulses: 2, firing: even(4), pipes: [260, 640, 1500], ring: 0.004, rough: 0.25, drive: 3, gears: BIKE_GEARS, shiftTime: 0.06 },
  { name: 'V-twin cruiser (potato-potato)', idle: 900, redline: 7500, pulses: 1, firing: [0, 315], accents: [1, 0.8], pipes: [90, 210, 520], ring: 0.016, rough: 0.4, drive: 5, gears: BIKE_GEARS, shiftTime: 0.12 },
];

/** The default car and motorbike engines. */
export const CAR_VOICE = CAR_VOICES[0]!;
export const BIKE_VOICE = BIKE_VOICES[0]!;

/** The engine speed the pulse loops are made for, rpm (they are played faster or slower). */
export const LOOP_RPM = 3000;
/** Engine cycles in one loop: enough that the small random differences between cycles do not repeat audibly. */
const LOOP_CYCLES = 24;

/** A deterministic random generator (the loops are the same on every visit). */
function random(seed: number): () => number {
  let x = seed >>> 0 || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 4294967296;
  };
}

/**
 * One loop of an engine at `LOOP_RPM`: every firing is a short burst that
 * rings at the exhaust's resonances and decays, with a little noise and a
 * little randomness between cycles (no two strokes are the same), so played
 * faster or slower it sounds like the engine at another speed.
 */
export function engineLoop(v: EngineVoice, sampleRate: number): Float32Array<ArrayBuffer> {
  const cycle = 120 / LOOP_RPM; // s per four-stroke cycle (two revolutions)
  const n = Math.round(cycle * LOOP_CYCLES * sampleRate);
  const out = new Float32Array(n);
  const rnd = random(v.name.length * 7919 + v.firing.length);
  const accents = v.accents ?? [1];
  let k = 0;
  for (let c = 0; c < LOOP_CYCLES; c++) {
    for (const angle of v.firing) {
      const t0 = (c + angle / 720) * cycle + (rnd() - 0.5) * 0.0004;
      const amp = accents[k++ % accents.length]! * (0.85 + rnd() * 0.3);
      const len = Math.min(n, Math.ceil(v.ring * 8 * sampleRate));
      const start = Math.round(t0 * sampleRate);
      const phase = v.pipes.map(() => rnd() * Math.PI * 2);
      for (let i = 0; i < len; i++) {
        const t = i / sampleRate;
        const env = Math.exp(-t / v.ring) * Math.min(1, t * sampleRate / 12);
        let x = 0;
        v.pipes.forEach((f, j) => (x += Math.sin(2 * Math.PI * f * t + phase[j]!) / (j + 1)));
        x = x * (1 - v.rough) + (rnd() * 2 - 1) * v.rough * 1.6;
        // the loop wraps around, so a pulse at its end rings on at its start
        out[(start + i) % n]! += amp * env * x;
      }
    }
  }
  let peak = 0;
  for (const x of out) peak = Math.max(peak, Math.abs(x));
  for (let i = 0; i < n; i++) out[i]! /= peak || 1;
  return out;
}

/** A recorded engine: loops at known engine speeds, listed in `sounds/packs.json` (see `viewer/public/sounds/README.md`). */
export interface SoundPack {
  name: string;
  vehicle: 'car' | 'bike';
  /** Where it came from and its licence (shown on the settings page). */
  credit?: string;
  loops: { file: string; rpm: number }[];
  /** Idle and redline, rpm (default: the lowest and highest loop). */
  idle?: number;
  redline?: number;
}

/** The engine choices of one vehicle: the recorded packs first (the first is the default), then the built-in engines. */
export function engineChoices(kind: 'car' | 'bike', packs: readonly SoundPack[]): string[] {
  return [...packs.filter((p) => p.vehicle === kind).map((p) => `${p.name} (recorded)`), ...(kind === 'car' ? CAR_VOICES : BIKE_VOICES).map((v) => v.name)];
}

/** The engine at `choice` in `engineChoices`: a recorded pack (on the gearbox of the first built-in engine) or a built-in engine. */
export function engineAt(kind: 'car' | 'bike', packs: readonly SoundPack[], choice: number): { pack?: SoundPack; voice: EngineVoice } {
  const own = packs.filter((p) => p.vehicle === kind);
  const voices = kind === 'car' ? CAR_VOICES : BIKE_VOICES;
  const pack = own[choice];
  if (pack) return { pack, voice: voices[0]! };
  return { voice: voices[Math.max(0, Math.min(choice - own.length, voices.length - 1))]! };
}

/** What is heard in one frame. */
export interface SoundFrame {
  /** The engine's speed, rpm. */
  rpm: number;
  /** Its firing frequency, Hz. */
  freq: number;
  /** Engine speed between idle (0) and redline (1). */
  rev: number;
  /** How hard the engine pulls, 0–1 (low while coasting, braking or shifting). */
  load: number;
  /** Tyre squeal on a paved road, 0–1. */
  skid: number;
  /** Gravel and grass under the tyres, 0–1. */
  crunch: number;
  /** Wind, 0–1. */
  wind: number;
  /** A landing's thump this frame, 0–1 (0 when nothing landed). */
  thump: number;
}

export const SILENT: SoundFrame = { rpm: 0, freq: 0, rev: 0, load: 0, skid: 0, crunch: 0, wind: 0, thump: 0 };

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** The engine's state from frame to frame. */
export class SoundModel {
  gear = 1;
  rpm: number;
  private shift = 0;
  /** After a shift up, the revs drop fast to the next gear (the clutch). */
  private drop = 0;
  private wasGrounded = true;
  private fallSpeed = 0;

  readonly voice: EngineVoice;

  constructor(voice: EngineVoice) {
    this.voice = voice;
    this.rpm = voice.idle;
  }

  /** The vehicle as one hears it after `dt` seconds with these controls. */
  step(dt: number, v: DriveVehicle, input: VehicleInput, crashed = false): SoundFrame {
    const voice = this.voice;
    const top = SURFACES.paved.topSpeed * v.topSpeedScale;
    const fx = -Math.sin(v.yaw);
    const fz = -Math.cos(v.yaw);
    const forward = v.vx * fx + v.vz * fz;
    const side = v.vx * Math.cos(v.yaw) - v.vz * Math.sin(v.yaw);
    const speed = Math.hypot(v.vx, v.vz);
    const throttle = crashed ? 0 : Math.max(-1, Math.min(1, input.throttle));
    // reverse is driven by the negative throttle once stopped
    const reversing = forward < -0.5;
    const pulling = reversing ? throttle < 0 : throttle > 0;
    const gas = Math.abs(throttle) * (pulling ? 1 : 0);

    // the gearbox: up near the redline, down when the engine would lug
    const gears = voice.gears;
    const rpmIn = (g: number) => voice.idle + ((Math.abs(forward) / (top * gears[g - 1]!)) * (voice.redline - voice.idle));
    if (reversing) this.gear = 1;
    else {
      if (this.gear < gears.length && rpmIn(this.gear) > voice.redline * 0.93 && this.shift <= 0) {
        this.gear++;
        this.shift = voice.shiftTime;
        this.drop = voice.shiftTime + 0.25;
      } else if (this.gear > 1 && rpmIn(this.gear - 1) < voice.redline * (gas > 0 ? 0.7 : 0.5)) {
        this.gear--;
        this.shift = voice.shiftTime * 0.6;
      }
    }
    this.shift = Math.max(0, this.shift - dt);
    this.drop = Math.max(0, this.drop - dt);

    // the engine's speed: the wheels' speed through the gear on the ground, a free rev in the air,
    // and a clutch that lets it rev over a slow wheel (pulling away, a burnout)
    const wheel = Math.min(voice.redline * 1.02, rpmIn(this.gear));
    const free = voice.idle + gas * (voice.redline * 0.96 - voice.idle);
    let target = v.grounded && !crashed ? Math.max(wheel, voice.idle + gas * (voice.redline - voice.idle) * 0.45) : free;
    if (this.shift > 0) target = Math.min(target, this.rpm);
    // the engine follows fast when revving up, slower when falling back
    const rate = target > this.rpm ? 14 : this.drop > 0 ? 25 : 7;
    this.rpm += (target - this.rpm) * (1 - Math.exp(-rate * dt));
    this.rpm = Math.max(voice.idle * 0.9, Math.min(voice.redline * 1.02, this.rpm));

    const load = this.shift > 0 ? 0.15 : clamp01(0.12 + gas * 0.88);
    const rev = clamp01((this.rpm - voice.idle) / (voice.redline - voice.idle));

    // tyres: a slide, a locked brake, the handbrake; squeal on paved roads, crunch elsewhere
    const paved = v.surface === 'paved';
    const sliding = clamp01((Math.abs(side) - 1.5) / 6);
    const braking = v.braking && speed > 3 ? clamp01(speed / 20) * (input.handbrake ? 1 : 0.55 * Math.abs(throttle)) : 0;
    const tyres = v.grounded && !crashed ? clamp01(sliding + braking) : 0;
    const skid = paved ? tyres : 0;
    const crunch = v.grounded && !paved ? clamp01(speed / 25 + tyres * 0.6) * surfaceRoughness(v.surface) : 0;
    const wind = clamp01((speed / Math.max(top, 30)) ** 2);

    // a landing: the vertical speed just before the wheels touch
    let thump = 0;
    if (!v.grounded) this.fallSpeed = Math.max(0, -v.vy);
    else if (!this.wasGrounded) thump = clamp01((this.fallSpeed - 1.5) / 10);
    this.wasGrounded = v.grounded;

    return { rpm: this.rpm, freq: (this.rpm / 60) * voice.pulses, rev, load, skid, crunch, wind, thump };
  }
}

function surfaceRoughness(s: Surface): number {
  return s === 'track' ? 0.8 : s === 'path' ? 0.9 : s === 'off' ? 1 : 0;
}

// ---------------------------------------------------------------- Web Audio

/** An engine being played: its sources, and the filter and gain the load and revs move. */
interface Engine {
  kind: 'car' | 'bike';
  choice: number;
  model: SoundModel;
  /** The pulse loop of a built-in engine, or the loops of a recorded pack with their engine speeds. */
  sources: { src: AudioBufferSourceNode; gain: GainNode; rpm: number }[];
  push: GainNode;
  filter: BiquadFilterNode;
  out: GainNode;
  recorded: boolean;
}

/** The share of each loop at `rpm`: a crossfade between the two nearest (by engine speed) loops. */
export function loopWeights(rpms: readonly number[], rpm: number): number[] {
  const w = rpms.map(() => 0);
  if (!rpms.length) return w;
  const order = rpms.map((r, i) => [r, i] as const).sort((a, b) => a[0] - b[0]);
  if (rpm <= order[0]![0]) w[order[0]![1]] = 1;
  else if (rpm >= order.at(-1)![0]) w[order.at(-1)![1]] = 1;
  else {
    const k = order.findIndex(([r]) => r > rpm);
    const [r0, i0] = order[k - 1]!;
    const [r1, i1] = order[k]!;
    const t = (rpm - r0) / (r1 - r0);
    // equal power, so the crossfade does not dip
    w[i0] = Math.cos((t * Math.PI) / 2);
    w[i1] = Math.sin((t * Math.PI) / 2);
  }
  return w;
}

/** Plays the sound frames; silent until the page has had a key press or a click (the browser's rule). */
export class EngineSound {
  private ctx: AudioContext | undefined;
  private master: GainNode | undefined;
  private engine: Engine | undefined;
  private skid: { filter: BiquadFilterNode; gain: GainNode } | undefined;
  private crunch: { filter: BiquadFilterNode; gain: GainNode } | undefined;
  private wind: { filter: BiquadFilterNode; gain: GainNode } | undefined;
  private noise: AudioBuffer | undefined;
  private playing = false;
  private quietSince = 0;
  private readonly loops = new Map<string, AudioBuffer>();
  private readonly loading = new Set<string>();
  /** 0–1; 0 is off. */
  volume = 0.6;
  /** The chosen engine of each vehicle: an index into `engineChoices`. */
  choice = { car: 0, bike: 0 };
  /** The recorded packs found (sounds/packs.json); `onPacks` hears when they are known. */
  packs: SoundPack[] = [];
  onPacks: (() => void) | undefined;

  /** Aborted by `dispose`: removes the wake-up listeners. */
  private readonly listening = new AbortController();
  private disposed = false;

  constructor(target: EventTarget = globalThis) {
    // the browser starts audio only after a gesture on the page
    const wake = () => void this.ctx?.resume().catch(() => undefined);
    for (const t of ['keydown', 'pointerdown', 'touchstart']) target.addEventListener(t, wake, { passive: true, signal: this.listening.signal });
  }

  /** Stops listening and closes the audio context; the sound stays silent afterwards. */
  dispose(): void {
    this.disposed = true;
    this.listening.abort();
    void this.ctx?.close().catch(() => undefined);
    this.ctx = undefined;
    this.engine = this.skid = this.crunch = this.wind = undefined;
    this.master = undefined;
  }

  /** Reads the list of recorded packs, where there is one. */
  async loadPacks(url = './sounds/packs.json'): Promise<void> {
    try {
      const res = await fetch(url);
      if (!res.ok) return;
      const list = (await res.json()) as SoundPack[];
      this.packs = Array.isArray(list) ? list.filter((p) => p && (p.vehicle === 'car' || p.vehicle === 'bike') && Array.isArray(p.loops) && p.loops.length) : [];
      this.onPacks?.();
    } catch {
      // no packs: the built-in engines only
    }
  }

  private setup(): AudioContext | undefined {
    if (this.ctx || this.disposed) return this.ctx;
    const AC = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
    if (!AC) return undefined;
    const ctx = (this.ctx = new AC());
    const master = (this.master = ctx.createGain());
    master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    master.connect(comp).connect(ctx.destination);
    // two seconds of white noise for the tyres and the wind
    const noise = (this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate));
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const noiseBranch = (type: BiquadFilterType, freq: number, q: number) => {
      const src = ctx.createBufferSource();
      src.buffer = noise;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = freq;
      filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(master);
      src.start();
      return { filter, gain };
    };
    this.skid = noiseBranch('bandpass', 1500, 4);
    this.crunch = noiseBranch('lowpass', 500, 1);
    this.wind = noiseBranch('lowpass', 300, 0.7);
    return ctx;
  }

  /** A recorded loop, fetched and decoded once; undefined while it loads (or when it cannot). */
  private loop(file: string): AudioBuffer | undefined {
    const b = this.loops.get(file);
    if (b || this.loading.has(file)) return b;
    this.loading.add(file);
    void fetch(`./sounds/${file}`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((data) => this.ctx!.decodeAudioData(data))
      .then((buf) => {
        this.loops.set(file, buf);
        this.engine = this.drop(this.engine); // built again with the recording on the next frame
      })
      .catch((e: unknown) => console.warn(`[sound] ${file}: ${String(e)}`));
    return undefined;
  }

  private drop(e: Engine | undefined): undefined {
    if (!e) return undefined;
    const t = this.ctx!.currentTime;
    e.out.gain.setTargetAtTime(0, t, 0.03);
    for (const s of e.sources) s.src.stop(t + 0.2);
    setTimeout(() => e.out.disconnect(), 400);
    return undefined;
  }

  /** The engine of this vehicle and choice (built again on a switch). */
  private engineFor(kind: 'car' | 'bike'): Engine {
    const choice = this.choice[kind];
    const e = this.engine;
    if (e && e.kind === kind && e.choice === choice) return e;
    this.engine = this.drop(e);
    const ctx = this.ctx!;
    const { pack, voice } = engineAt(kind, this.packs, choice);
    const buffers = pack?.loops.map((l) => this.loop(l.file));
    const recorded = !!pack && !!buffers?.every(Boolean);
    // a recorded pack keeps a built-in engine's gearbox, with the pack's own speed range
    const rpms = pack ? pack.loops.map((l) => l.rpm) : [];
    const model = new SoundModel(recorded ? { ...voice, idle: pack!.idle ?? Math.min(...rpms), redline: pack!.redline ?? Math.max(...rpms) } : voice);
    const push = ctx.createGain();
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(2048);
    const drive = recorded ? 1.2 : voice.drive;
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = Math.tanh(drive * x) / Math.tanh(drive);
    }
    shaper.curve = curve;
    shaper.oversample = '2x';
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.9;
    const out = ctx.createGain();
    out.gain.value = 0;
    push.connect(shaper).connect(filter).connect(out).connect(this.master!);
    const sources: Engine['sources'] = [];
    const add = (buffer: AudioBuffer, rpm: number) => {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(gain).connect(push);
      src.start(0, Math.random() * buffer.duration);
      sources.push({ src, gain, rpm });
    };
    if (recorded) pack!.loops.forEach((l, i) => add(buffers![i]!, l.rpm));
    else {
      const data = engineLoop(voice, ctx.sampleRate);
      const buffer = ctx.createBuffer(1, data.length, ctx.sampleRate);
      buffer.copyToChannel(data, 0);
      add(buffer, LOOP_RPM);
    }
    return (this.engine = { kind, choice, model, sources, push, filter, out, recorded });
  }

  /** One frame: the vehicle while driving, or nothing (on foot, the map open, sound off) to fade out. */
  update(dt: number, v: DriveVehicle | undefined, input: VehicleInput | undefined, crashed = false): void {
    const now = performance.now() / 1000;
    if (!v || !input || this.volume <= 0) {
      if (this.playing && this.ctx && this.master) {
        this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
        this.playing = false;
        this.quietSince = now;
      }
      // the audio thread rests while nothing plays
      if (this.ctx?.state === 'running' && !this.playing && now - this.quietSince > 1) void this.ctx.suspend().catch(() => undefined);
      return;
    }
    const ctx = this.setup();
    if (!ctx) return;
    if (ctx.state === 'suspended' && navigator.userActivation?.hasBeenActive !== false) void ctx.resume().catch(() => undefined);
    const e = this.engineFor(v.kind);
    const f = e.model.step(dt, v, input, crashed);
    const t = ctx.currentTime;
    const k = 0.03;
    this.master!.gain.setTargetAtTime(this.volume * 0.8, t, this.playing ? k : 0.15);
    this.playing = true;
    const weights = e.recorded ? loopWeights(e.sources.map((s) => s.rpm), f.rpm) : [1];
    e.sources.forEach((s, i) => {
      s.src.playbackRate.setTargetAtTime(f.rpm / s.rpm, t, 0.012);
      s.gain.gain.setTargetAtTime(weights[i]!, t, 0.03);
    });
    // more load drives the engine harder into the distortion and opens the filter
    e.push.gain.setTargetAtTime(e.recorded ? 0.9 : 0.5 + 1.3 * f.load, t, k);
    e.filter.frequency.setTargetAtTime(e.recorded ? 2500 + 9000 * f.load : 700 + 2200 * f.load + 3500 * f.rev * (0.4 + 0.6 * f.load), t, k);
    e.out.gain.setTargetAtTime((e.recorded ? 0.35 + 0.4 * f.load : 0.28 + 0.22 * f.load) * (0.85 + 0.3 * f.rev), t, k);
    this.skid!.gain.gain.setTargetAtTime(0.45 * f.skid, t, 0.05);
    this.skid!.filter.frequency.setTargetAtTime(1100 + 900 * f.skid, t, 0.05);
    this.crunch!.gain.gain.setTargetAtTime(0.5 * f.crunch, t, 0.05);
    this.wind!.gain.gain.setTargetAtTime(0.35 * f.wind, t, 0.1);
    this.wind!.filter.frequency.setTargetAtTime(250 + 900 * f.wind, t, 0.1);
    if (f.thump > 0) this.thump(f.thump);
  }

  /** A landing: a short low knock and a burst of noise. */
  private thump(strength: number): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(90, t);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.25);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.9 * strength, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + 0.32);
    const n = ctx.createBufferSource();
    n.buffer = this.noise!;
    const nf = ctx.createBiquadFilter();
    nf.type = 'lowpass';
    nf.frequency.value = 600;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.5 * strength, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    n.connect(nf).connect(ng).connect(this.master!);
    n.start(t);
    n.stop(t + 0.2);
  }
}
