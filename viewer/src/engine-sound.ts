/**
 * Driving sounds, made in the browser with Web Audio: the engine, the tyres
 * and the wind of the car, the motorbike and the go-kart. The engines are recorded loops
 * (`SoundPack`, listed in `sounds/packs.json`); one engine per vehicle is
 * built in (no sound files; the go-kart has two): it gives the recorded engines their gearbox and
 * plays while their loops load, or where a host ships no recordings.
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
 * tyres and wind. In the split screen everybody hears all vehicles: one `Voice` for each.
 */
import { SURFACES, type DriveVehicle, type Surface, type VehicleInput, type VehicleKind } from './vehicle.ts';
import { t } from './locale.ts';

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
  /** Every pulse rings alike and in time: a clear, singing note. Else each one is a little different (a burble, a thump). */
  even?: boolean;
  /** How loud the tyres squeal beside this engine; 1 when not given. */
  squeal?: number;
  /** Distortion, 1 mild to 8 raw. */
  drive: number;
  /** The top of each gear as a share of the paved top speed, from first up. */
  gears: readonly number[];
  /** Seconds the drive is cut while shifting. */
  shiftTime: number;
  /** Softer and lower while the speed stays the same for some seconds, with small changes of the tone; the tyres are heard then. Full again with the throttle. */
  calm?: boolean;
}

const CAR_GEARS = [0.2, 0.34, 0.5, 0.66, 0.84, 1.04];
const even = (n: number) => Array.from({ length: n }, (_, i) => (720 / n) * i);

/** The built-in car engine: the gearbox of the recorded car engines, and the car's sound without them. */
export const CAR_VOICE: EngineVoice = { name: 'V8 sports car (built in)', idle: 1000, redline: 8500, pulses: 4, firing: even(8), pipes: [190, 420, 960], ring: 0.006, rough: 0.25, drive: 3, gears: CAR_GEARS, shiftTime: 0.12 };

const BIKE_GEARS = [0.24, 0.42, 0.6, 0.8, 1.04];
/** The built-in motorbike engine: the gearbox of the recorded motorbike engines, and the motorbike's sound without them. */
export const BIKE_VOICE: EngineVoice = { name: 'Motocross single (built in)', idle: 1600, redline: 11500, pulses: 0.5, firing: [0], pipes: [130, 330, 900], ring: 0.012, rough: 0.45, drive: 6, gears: BIKE_GEARS, shiftTime: 0.08 };

/**
 * The go-kart's loud engine, a choice in the settings: one small two-stroke cylinder that fires at every turn, screams up to its redline, and has no
 * gearbox (a clutch lets it rev while the kart pulls away).
 */
export const KART_VOICE: EngineVoice = { name: 'Kart two-stroke (built in)', idle: 2200, redline: 15500, pulses: 1, firing: [0, 360], accents: [1, 0.86, 0.95, 0.9, 1, 0.8, 0.97], pipes: [105, 255, 640], ring: 0.0055, rough: 0.2, even: true, squeal: 5, drive: 5, gears: [1], shiftTime: 0 };

/** The go-kart's default engine: a two-stroke that turns slower, with a rounder tone, and is calm at a steady speed. */
export const KART_CALM_VOICE: EngineVoice = { name: 'Calm two-stroke (built in)', idle: 1900, redline: 10500, pulses: 1, firing: [0, 360], accents: [1, 0.82, 0.93, 0.88, 1, 0.78, 0.96], pipes: [90, 205, 430], ring: 0.007, rough: 0.28, even: true, squeal: 5, drive: 2.5, gears: [1.1], shiftTime: 0, calm: true };

/** The built-in engine of each vehicle that is its default, or gives its recordings the rest of the voice. */
const VOICES: Readonly<Record<VehicleKind, EngineVoice>> = { car: CAR_VOICE, bike: BIKE_VOICE, kart: KART_CALM_VOICE };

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
  const len = Math.min(n, Math.ceil(v.ring * 8 * sampleRate));
  // each tone of the exhaust turns on by the same angle from sample to sample, and the pulse fades by the same factor: a
  // sine and a power for every sample took three times as long, while somebody waits to get in
  const count = v.pipes.length;
  const [sin, cos] = [new Float64Array(count), new Float64Array(count)];
  const turns = v.pipes.map((f) => (2 * Math.PI * f) / sampleRate);
  const [turnSin, turnCos] = [Float64Array.from(turns, Math.sin), Float64Array.from(turns, Math.cos)];
  const fade = Math.exp(-1 / (v.ring * sampleRate));
  let k = 0;
  for (let c = 0; c < LOOP_CYCLES; c++) {
    for (const angle of v.firing) {
      const t0 = (c + angle / 720) * cycle + (rnd() - 0.5) * (v.even ? 0.0001 : 0.0004);
      const amp = accents[k++ % accents.length]! * (0.85 + rnd() * 0.3);
      const start = Math.round(t0 * sampleRate);
      for (let j = 0; j < count; j++) {
        const phase = v.even ? 0 : rnd() * Math.PI * 2;
        sin[j] = Math.sin(phase);
        cos[j] = Math.cos(phase);
      }
      let env = amp;
      for (let i = 0; i < len; i++) {
        let x = 0;
        for (let j = 0; j < count; j++) {
          const a = sin[j]!;
          const b = cos[j]!;
          x += a / (j + 1);
          sin[j] = a * turnCos[j]! + b * turnSin[j]!;
          cos[j] = b * turnCos[j]! - a * turnSin[j]!;
        }
        x = x * (1 - v.rough) + (rnd() * 2 - 1) * v.rough * 1.6;
        // the loop wraps around, so a pulse at its end rings on at its start
        out[(start + i) % n]! += env * Math.min(1, i / 12) * x;
        env *= fade;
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
  vehicle: VehicleKind;
  /** Where it came from and its licence (shown on the settings page). */
  loops: { file: string; rpm: number }[];
  /** Idle and redline, rpm (default: the lowest and highest loop). */
  idle?: number;
  redline?: number;
  /** Its own gearbox and calm (`EngineVoice`), in place of those of the built-in engine. */
  gears?: number[];
  shiftTime?: number;
  calm?: boolean;
}

/** The engine choices of one vehicle: its recorded packs in `packs.json` order (the first is the default), or the built-in engine where there are none. The go-kart: its two built-in engines (the calm one is the first and the default), then its packs. */
export function engineChoices(kind: VehicleKind, packs: readonly SoundPack[]): string[] {
  const own = packs.filter((p) => p.vehicle === kind).map((p) => t('game.sound.recorded', { name: p.name }));
  if (kind === 'kart') return [t('game.sound.builtin.kartCalm'), t('game.sound.builtin.kart'), ...own];
  return own.length ? own : [t(kind === 'car' ? 'game.sound.builtin.car' : 'game.sound.builtin.bike')];
}

/** The setting that keeps the engine of each vehicle. */
export const ENGINE_OPTION = { car: 'carSound', bike: 'bikeSound', kart: 'kartSound' } as const satisfies Record<VehicleKind, string>;

/** The choice after `choice` in `engineChoices`, round to the first; one past the end counts as the first, which is what one hears. */
export function nextEngine(count: number, choice: number): number {
  return ((choice < count ? choice : 0) + 1) % count;
}

/** The engine at `choice` in `engineChoices`, on the built-in engine's gearbox; a choice past the end (a saved setting from a longer list) is the default. */
export function engineAt(kind: VehicleKind, packs: readonly SoundPack[], choice: number): { pack?: SoundPack; voice: EngineVoice } {
  const own = packs.filter((p) => p.vehicle === kind);
  if (kind === 'kart') return choice === 1 ? { voice: KART_VOICE } : { pack: own[choice - 2], voice: VOICES.kart };
  return { pack: own[choice] ?? own[0], voice: VOICES[kind] };
}

/** The voice of a recorded engine: the built-in one with what the pack says of itself. */
export function packVoice(voice: EngineVoice, pack: SoundPack): EngineVoice {
  const rpms = pack.loops.map((l) => l.rpm);
  return { ...voice, idle: pack.idle ?? Math.min(...rpms), redline: pack.redline ?? Math.max(...rpms), gears: pack.gears ?? voice.gears, shiftTime: pack.shiftTime ?? voice.shiftTime, calm: pack.calm ?? voice.calm };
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
  /** How calm the engine is at a steady speed, 0–1 (`EngineVoice.calm`). */
  calm: number;
  /** The tyres rolling on a paved road, 0–1; only with a calm voice. */
  roll: number;
}

export const SILENT: SoundFrame = { rpm: 0, freq: 0, rev: 0, load: 0, skid: 0, crunch: 0, wind: 0, thump: 0, calm: 0, roll: 0 };

/** A steady speed: within this many m/s for this many seconds. */
const STEADY = { band: 1, after: 3, from: 8 };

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
  /** The calm of a steady speed: how much, for how long, at which speed, the throttle that one is used to, and the time for the small changes. */
  private calm = 0;
  private steady = 0;
  private steadySpeed = 0;
  private usualGas = 0;
  private clock = 0;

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

    if (!voice.calm) return { rpm: this.rpm, freq: (this.rpm / 60) * voice.pulses, rev, load, skid, crunch, wind, thump, calm: 0, roll: 0 };

    // a steady speed: the engine eases, until the throttle is pressed again, the speed changes or the tyres slide
    const pressed = gas > this.usualGas + 0.2;
    this.usualGas += (gas - this.usualGas) * (1 - Math.exp(-2 * dt));
    if (pressed || !v.grounded || crashed || tyres > 0.1 || speed < STEADY.from || Math.abs(speed - this.steadySpeed) > STEADY.band) {
      this.steady = 0;
      this.steadySpeed = speed;
    } else this.steady += dt;
    const ease = this.steady > STEADY.after ? 1 : 0;
    this.calm += (ease - this.calm) * (1 - Math.exp(-(ease ? 0.6 : 7) * dt));
    this.clock += dt;
    const wander = (phase: number) => (Math.sin(this.clock * 0.7 + phase) + 0.6 * Math.sin(this.clock * 1.7 + phase * 2) + 0.4 * Math.sin(this.clock * 3.9 + phase * 3)) / 2;
    const rpm = this.rpm * (1 - this.calm * (0.1 + 0.025 * wander(0)));
    return {
      rpm,
      freq: (rpm / 60) * voice.pulses,
      rev,
      load: load * (1 - this.calm * (0.5 + 0.15 * wander(2))),
      skid,
      crunch,
      wind: clamp01(wind * (1 - this.calm * 0.2 * (1 + wander(4)))),
      thump,
      calm: this.calm,
      roll: v.grounded && !crashed && paved ? clamp01(speed / 36) : 0,
    };
  }
}

function surfaceRoughness(s: Surface): number {
  return s === 'track' ? 0.8 : s === 'path' ? 0.9 : s === 'off' ? 1 : 0;
}

/** What the filters and gains of `EngineSound` are set to for a frame. */
export function mix(f: SoundFrame, voice: EngineVoice, recorded: boolean) {
  return {
    // more load drives the engine harder into the distortion and opens the filter; calm closes it
    push: recorded ? 0.9 : 0.5 + 1.3 * f.load,
    tone: (recorded ? 2500 + 9000 * f.load : 700 + 2200 * f.load + 3500 * f.rev * (0.4 + 0.6 * f.load)) * (1 - (recorded ? 0.7 : 0.5) * f.calm),
    engine: (recorded ? 0.35 + 0.4 * f.load : 0.28 + 0.22 * f.load) * (0.85 + 0.3 * f.rev) * (1 - 0.4 * f.calm),
    skid: 0.45 * (voice.squeal ?? 1) * f.skid,
    skidTone: 1100 + 900 * f.skid,
    crunch: 0.5 * f.crunch + 0.2 * f.roll,
    wind: 0.35 * f.wind,
    windTone: 250 + 900 * f.wind,
  };
}

// ---------------------------------------------------------------- Web Audio

/** An engine being played: its sources, and the filter and gain the load and revs move. */
interface Engine {
  kind: VehicleKind;
  choice: number;
  model: SoundModel;
  /** The pulse loop of a built-in engine, or the loops of a recorded pack with their engine speeds. */
  sources: { src: AudioBufferSourceNode; gain: GainNode; rpm: number }[];
  push: GainNode;
  filter: BiquadFilterNode;
  out: GainNode;
  recorded: boolean;
  /** The files of the recording that must load before it plays (the built-in engine plays meanwhile). */
  waits: readonly string[];
}

/** Filtered noise: the tyres, the ground or the wind. */
interface Noise {
  src: AudioBufferSourceNode;
  filter: BiquadFilterNode;
  gain: GainNode;
}

/** Everything that one vehicle sounds like, behind a gain of its own. */
interface Voice {
  master: GainNode;
  /** Puts it to the left or the right, while more than one person plays. */
  pan: StereoPannerNode | undefined;
  engine: Engine | undefined;
  skid: Noise;
  crunch: Noise;
  wind: Noise;
  playing: boolean;
  /** Its part of the volume (`voiceShare`), eased. */
  share: number;
}

/** One vehicle that is heard, or the silence of a person who does not drive now. */
export interface Heard {
  vehicle: DriveVehicle | undefined;
  input: VehicleInput | undefined;
  crashed?: boolean;
  /** −1 (left) to 1 (right). */
  pan?: number;
  /** Of its volume, 0…1 (`heardFrom`). */
  loudness?: number;
}

/** The part of its volume that each of `playing` vehicles has: together they are as loud as one alone (equal power). */
export const voiceShare = (playing: number): number => 1 / Math.sqrt(Math.max(1, playing));

/** Up to this distance a vehicle has its full volume, m; then it falls with the distance. */
const FULL_VOLUME = 25;
/** How loud a vehicle is for all people together, who are `metres` from it: each has an equal part (equal power). */
export const heardFrom = (metres: readonly number[]): number => Math.sqrt(metres.reduce((sum, m) => sum + Math.min(1, FULL_VOLUME / Math.max(1, m)) ** 2, 0) / Math.max(1, metres.length));

/** How far to the side the outermost vehicles are heard while the pictures are side by side. */
const PAN = 0.35;

/** Where vehicle `i` of `count` is heard: from the left to the right as the pictures are, or in the middle when they are one above the other. */
export const voicePan = (i: number, count: number, beside: boolean): number => (beside && count > 1 ? PAN * ((2 * i) / (count - 1) - 1) : 0);

/** What a panner makes louder: it adds a part of one side to the other one, and most of what is heard is the same on both. */
const panGain = (pan: number): number => 1 / Math.sqrt(1 + Math.cos(((1 - Math.abs(pan)) * Math.PI) / 2));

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
  /** Behind the sum of all voices: keeps it from clipping. */
  private limiter: DynamicsCompressorNode | undefined;
  /** One for each person at the screen, in their order. */
  private readonly voices: Voice[] = [];
  private noise: AudioBuffer | undefined;
  private quietSince = 0;
  private readonly loops = new Map<string, AudioBuffer>();
  private readonly loading = new Set<string>();
  /** 0–1; 0 is off. */
  volume = 0.6;
  /** The chosen engine of each vehicle: an index into `engineChoices`. */
  choice: Record<VehicleKind, number> = { car: 0, bike: 0, kart: 0 };
  /** The recorded packs found (sounds/packs.json); `onPacks` hears when they are known. */
  packs: SoundPack[] = [];
  onPacks: (() => void) | undefined;

  /** Aborted by `dispose`: removes the wake-up listeners. */
  private readonly listening = new AbortController();
  private disposed = false;

  constructor(target: EventTarget = globalThis) {
    // the browser starts audio only after a gesture on the page
    const wake = () => void this.ctx?.resume().catch(() => undefined);
    // a touch counts as one only when the finger is lifted
    for (const t of ['keydown', 'pointerdown', 'touchstart', 'pointerup', 'touchend']) target.addEventListener(t, wake, { passive: true, signal: this.listening.signal });
  }

  /** Stops listening and closes the audio context; the sound stays silent afterwards. */
  dispose(): void {
    this.disposed = true;
    this.listening.abort();
    void this.ctx?.close().catch(() => undefined);
    this.ctx = undefined;
    this.limiter = undefined;
    this.voices.length = 0;
  }

  /** Reads the list of recorded packs, where there is one. */
  async loadPacks(url = './sounds/packs.json'): Promise<void> {
    try {
      const res = await fetch(url);
      if (!res.ok) return;
      const list = (await res.json()) as SoundPack[];
      this.packs = Array.isArray(list) ? list.filter((p) => p && Object.hasOwn(VOICES, p.vehicle) && Array.isArray(p.loops) && p.loops.length) : [];
      this.onPacks?.();
    } catch {
      // no packs: the built-in engine of each vehicle
    }
  }

  private setup(): AudioContext | undefined {
    if (this.ctx || this.disposed) return this.ctx;
    const AC = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext;
    if (!AC) return undefined;
    const ctx = (this.ctx = new AC());
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.connect(ctx.destination);
    // two seconds of white noise for the tyres and the wind
    const noise = (this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate));
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    return ctx;
  }

  private makeVoice(ctx: AudioContext): Voice {
    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(this.limiter!);
    const noiseBranch = (type: BiquadFilterType, freq: number, q: number): Noise => {
      const src = ctx.createBufferSource();
      src.buffer = this.noise!;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = freq;
      filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(master);
      src.start();
      return { src, filter, gain };
    };
    return { master, pan: undefined, engine: undefined, skid: noiseBranch('bandpass', 1500, 4), crunch: noiseBranch('lowpass', 500, 1), wind: noiseBranch('lowpass', 300, 0.7), playing: false, share: 1 };
  }

  /** A voice for each of `count` people. One alone goes straight to the limiter, without a panner. */
  private setVoices(ctx: AudioContext, count: number): void {
    while (this.voices.length < count) this.voices.push(this.makeVoice(ctx));
    for (const v of this.voices.splice(count)) this.dropVoice(v);
    for (const v of this.voices) {
      if (!!v.pan === count > 1) continue;
      v.master.disconnect();
      v.pan?.disconnect();
      v.pan = count > 1 ? ctx.createStereoPanner() : undefined;
      if (!v.pan) {
        v.master.connect(this.limiter!);
        continue;
      }
      // (two channels always: with one, a panner is quieter in the middle than none)
      v.pan.channelCount = 2;
      v.pan.channelCountMode = 'explicit';
      v.master.connect(v.pan).connect(this.limiter!);
    }
  }

  /** The voice of somebody who left: fades out and goes. */
  private dropVoice(v: Voice): void {
    const t = this.ctx!.currentTime;
    v.master.gain.setTargetAtTime(0, t, 0.03);
    v.engine = this.drop(v.engine);
    for (const { src } of [v.skid, v.crunch, v.wind]) src.stop(t + 0.2);
    setTimeout(() => {
      v.master.disconnect();
      v.pan?.disconnect();
    }, 400);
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
        // built again with the recording on the next frame
        for (const v of this.voices) if (v.engine?.waits.includes(file)) v.engine = this.drop(v.engine);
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
  private engineFor(of: Voice, kind: VehicleKind): Engine {
    const choice = this.choice[kind];
    const e = of.engine;
    if (e && e.kind === kind && e.choice === choice) return e;
    of.engine = this.drop(e);
    const ctx = this.ctx!;
    const { pack, voice } = engineAt(kind, this.packs, choice);
    const buffers = pack?.loops.map((l) => this.loop(l.file));
    const recorded = !!pack && !!buffers?.every(Boolean);
    const model = new SoundModel(recorded ? packVoice(voice, pack!) : voice);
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
    push.connect(shaper).connect(filter).connect(out).connect(of.master);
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
    return (of.engine = { kind, choice, model, sources, push, filter, out, recorded, waits: recorded ? [] : (pack?.loops.map((l) => l.file) ?? []) });
  }

  /** One frame: the vehicle of each person while they drive, or nothing (on foot, the map open, sound off) to fade out. */
  update(dt: number, heard: readonly Heard[]): void {
    const now = performance.now() / 1000;
    const loud = this.volume > 0 ? heard.filter((h) => h.vehicle && h.input).length : 0;
    // (nobody has driven yet: no audio at all)
    const ctx = loud ? this.setup() : this.ctx;
    if (!ctx) return;
    this.setVoices(ctx, heard.length);
    if (!loud) {
      if (this.voices.some((v) => v.playing)) this.quietSince = now;
      for (const v of this.voices) this.hush(v);
      // the audio thread rests while nothing plays
      if (ctx.state === 'running' && now - this.quietSince > 1) void ctx.suspend().catch(() => undefined);
      return;
    }
    if (ctx.state === 'suspended' && navigator.userActivation?.hasBeenActive !== false) void ctx.resume().catch(() => undefined);
    heard.forEach((h, i) => {
      const v = this.voices[i]!;
      if (h.vehicle && h.input) this.play(v, dt, h.vehicle, h.input, h, voiceShare(loud) * (h.loudness ?? 1));
      else this.hush(v);
    });
  }

  private hush(v: Voice): void {
    if (!v.playing) return;
    v.master.gain.setTargetAtTime(0, this.ctx!.currentTime, 0.08);
    v.playing = false;
  }

  private play(voice: Voice, dt: number, v: DriveVehicle, input: VehicleInput, { crashed = false, pan = 0 }: Heard, share: number): void {
    const e = this.engineFor(voice, v.kind);
    const f = e.model.step(dt, v, input, crashed);
    const t = this.ctx!.currentTime;
    const k = 0.03;
    // another one starts or falls silent: no jump of the volume
    voice.share = voice.playing ? voice.share + (share - voice.share) * (1 - Math.exp(-dt / 0.25)) : share;
    voice.master.gain.setTargetAtTime(this.volume * 0.8 * voice.share * (voice.pan ? panGain(pan) : 1), t, voice.playing ? k : 0.15);
    voice.pan?.pan.setTargetAtTime(pan, t, k);
    voice.playing = true;
    const weights = e.recorded ? loopWeights(e.sources.map((s) => s.rpm), f.rpm) : [1];
    e.sources.forEach((s, i) => {
      s.src.playbackRate.setTargetAtTime(f.rpm / s.rpm, t, 0.012);
      s.gain.gain.setTargetAtTime(weights[i]!, t, 0.03);
    });
    const m = mix(f, e.model.voice, e.recorded);
    e.push.gain.setTargetAtTime(m.push, t, k);
    e.filter.frequency.setTargetAtTime(m.tone, t, k);
    e.out.gain.setTargetAtTime(m.engine, t, k);
    voice.skid.gain.gain.setTargetAtTime(m.skid, t, 0.05);
    voice.skid.filter.frequency.setTargetAtTime(m.skidTone, t, 0.05);
    voice.crunch.gain.gain.setTargetAtTime(m.crunch, t, 0.05);
    voice.wind.gain.gain.setTargetAtTime(m.wind, t, 0.1);
    voice.wind.filter.frequency.setTargetAtTime(m.windTone, t, 0.1);
    if (f.thump > 0) this.thump(voice.master, f.thump);
  }

  /** A landing: a short low knock and a burst of noise. */
  private thump(to: GainNode, strength: number): void {
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(90, t);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.25);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.9 * strength, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.3);
    o.connect(g).connect(to);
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
    n.connect(nf).connect(ng).connect(to);
    n.start(t);
    n.stop(t + 0.2);
  }
}
