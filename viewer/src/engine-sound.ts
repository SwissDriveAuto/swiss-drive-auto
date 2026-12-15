/**
 * Driving sounds, made in the browser with Web Audio (no sound files): the
 * engine, the tyres and the wind of the car and the motorbike.
 *
 * `SoundModel` (pure, tested) reads the vehicle and the controls each frame
 * and gives what is heard: the engine's speed through a simple gearbox (it
 * revs up, shifts up and falls back, revs freely in the air or with the
 * wheels spinning), its load (throttle), the tyres' squeal (a drift, a locked
 * brake or the handbrake on a paved road), the crunch of gravel and grass,
 * the wind and the thump of a landing. `EngineSound` plays that: a few
 * oscillators at the engine's firing frequency through a distortion and a
 * filter that opens with the load, and filtered noise for tyres and wind.
 */
import { SURFACES, type DriveVehicle, type Surface, type VehicleInput } from './vehicle.ts';

/** How a vehicle's engine sounds and shifts. */
export interface EngineVoice {
  /** Idle and redline, rpm. */
  idle: number;
  redline: number;
  /** Firing pulses per revolution (cylinders / 2 for a four-stroke). */
  pulses: number;
  /** The top of each gear as a share of the paved top speed, from first up. */
  gears: readonly number[];
  /** Seconds the drive is cut while shifting. */
  shiftTime: number;
}

/** A four-cylinder car with six gears. */
export const CAR_VOICE: EngineVoice = { idle: 850, redline: 7000, pulses: 2, gears: [0.2, 0.34, 0.5, 0.66, 0.84, 1.04], shiftTime: 0.18 };
/** A single-cylinder motocross bike with five gears: it revs high and blats. */
export const BIKE_VOICE: EngineVoice = { idle: 1600, redline: 11500, pulses: 0.5, gears: [0.24, 0.42, 0.6, 0.8, 1.04], shiftTime: 0.1 };

/** What is heard in one frame. */
export interface SoundFrame {
  /** The engine's firing frequency, Hz. */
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

export const SILENT: SoundFrame = { freq: 0, rev: 0, load: 0, skid: 0, crunch: 0, wind: 0, thump: 0 };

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

    return { freq: (this.rpm / 60) * voice.pulses, rev, load, skid, crunch, wind, thump };
  }
}

function surfaceRoughness(s: Surface): number {
  return s === 'track' ? 0.8 : s === 'path' ? 0.9 : s === 'off' ? 1 : 0;
}

// ---------------------------------------------------------------- Web Audio

interface Voice {
  oscs: OscillatorNode[];
  filter: BiquadFilterNode;
  gain: GainNode;
}

/** Plays the sound frames; silent until the page has had a key press or a click (the browser's rule). */
export class EngineSound {
  private ctx: AudioContext | undefined;
  private master: GainNode | undefined;
  private engine: Voice | undefined;
  private skid: { filter: BiquadFilterNode; gain: GainNode } | undefined;
  private crunch: { filter: BiquadFilterNode; gain: GainNode } | undefined;
  private wind: { filter: BiquadFilterNode; gain: GainNode } | undefined;
  private noise: AudioBuffer | undefined;
  private kind: 'car' | 'bike' | undefined;
  private model: SoundModel | undefined;
  private playing = false;
  private quietSince = 0;
  /** 0–1. */
  volume = 0.6;

  constructor(target: EventTarget = globalThis) {
    // the browser starts audio only after a gesture on the page
    const wake = () => void this.ctx?.resume().catch(() => undefined);
    for (const t of ['keydown', 'pointerdown', 'touchstart']) target.addEventListener(t, wake, { passive: true });
  }

  private setup(): AudioContext | undefined {
    if (this.ctx) return this.ctx;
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

  /** The engine of this kind of vehicle (built again on a switch). */
  private voiceFor(kind: 'car' | 'bike'): Voice | undefined {
    const ctx = this.ctx!;
    if (this.kind === kind && this.engine) return this.engine;
    if (this.engine) {
      for (const o of this.engine.oscs) o.stop();
      this.engine.gain.disconnect();
    }
    this.kind = kind;
    this.model = new SoundModel(kind === 'car' ? CAR_VOICE : BIKE_VOICE);
    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    const drive = kind === 'car' ? 2.5 : 6;
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = Math.tanh(drive * x) / Math.tanh(drive);
    }
    shaper.curve = curve;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = kind === 'car' ? 2 : 4;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    // the firing pulse, its octave below (body) and its harmonics (the rasp)
    const parts: [OscillatorType, number, number][] = kind === 'car' ? [['sawtooth', 1, 0.5], ['square', 0.5, 0.35], ['sawtooth', 2.01, 0.2], ['triangle', 4, 0.1]] : [['square', 1, 0.5], ['sawtooth', 2, 0.35], ['sawtooth', 3.02, 0.2], ['square', 0.5, 0.25]];
    const mix = ctx.createGain();
    const oscs = parts.map(([type, mult, level]) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = 50 * mult;
      (o as OscillatorNode & { mult: number }).mult = mult;
      const g = ctx.createGain();
      g.gain.value = level;
      o.connect(g).connect(mix);
      o.start();
      return o;
    });
    mix.connect(shaper).connect(filter).connect(gain).connect(this.master!);
    return (this.engine = { oscs, filter, gain });
  }

  /** One frame: the vehicle while driving, or nothing (on foot, the map open) to fade out. */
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
    const engine = this.voiceFor(v.kind)!;
    const f = this.model!.step(dt, v, input, crashed);
    const t = ctx.currentTime;
    const k = 0.03;
    this.master!.gain.setTargetAtTime(this.volume * 0.7, t, this.playing ? k : 0.15);
    this.playing = true;
    for (const o of engine.oscs) o.frequency.setTargetAtTime(f.freq * (o as OscillatorNode & { mult: number }).mult, t, 0.015);
    const base = this.kind === 'car' ? 300 : 500;
    engine.filter.frequency.setTargetAtTime(base + f.freq * (3 + 9 * f.load) + 1500 * f.rev * f.load, t, k);
    engine.gain.gain.setTargetAtTime(0.1 + 0.18 * f.load + 0.07 * f.rev, t, k);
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
