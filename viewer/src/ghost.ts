/**
 * The ghost car (pure): the car's pose recorded at a fixed rate during a
 * race, kept compact, and replayed by time.
 *
 * Encoding: positions in whole centimetres as 32-bit integers, yaw, pitch
 * and roll in 1/10,000 rad as 16-bit integers, little-endian, all x then all
 * y and so on, as base64: 18 bytes a sample, 24 base64 characters. At 10
 * samples a second a 10-minute race is 6,000 samples, 108 kB, 144 kB as
 * text.
 */
import { checkHead, Problems, type PackageStamp } from './race-model.ts';

export const GHOST_FORMAT = 'village-twin-ghost';
/** Samples a second. */
export const GHOST_RATE = 10;
/** At most this long a recording, s (longer runs keep their first 20 minutes). */
export const GHOST_MAX_SECONDS = 20 * 60;
const BYTES = 18;

export interface GhostPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
}

/** The ghost of a race's best run, as saved. */
export interface GhostDoc {
  format: typeof GHOST_FORMAT;
  version: 1;
  /** The race's id. */
  id: string;
  created: string;
  updated: string;
  package: PackageStamp;
  /** The run's time, s. */
  time: number;
  rate: number;
  count: number;
  data: string;
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Records poses at GHOST_RATE from time 0 (the clock's start), interpolating between the frames it is fed. */
export class GhostRecorder {
  readonly samples: GhostPose[] = [];
  private last: { t: number; p: GhostPose } | undefined;

  /** The pose at `t` s after the clock started. */
  push(t: number, p: GhostPose): void {
    if (this.samples.length >= GHOST_MAX_SECONDS * GHOST_RATE) return;
    const prev = this.last;
    this.last = { t, p: { ...p } };
    if (!prev) {
      if (t <= 0 || this.samples.length === 0) this.samples.push({ ...p });
      return;
    }
    for (let ts = this.samples.length / GHOST_RATE; ts <= t && this.samples.length < GHOST_MAX_SECONDS * GHOST_RATE; ts = this.samples.length / GHOST_RATE) {
      const k = t > prev.t ? Math.max(0, Math.min(1, (ts - prev.t) / (t - prev.t))) : 1;
      this.samples.push(lerpPose(prev.p, p, k));
    }
  }
}

export function lerpPose(a: GhostPose, b: GhostPose, k: number): GhostPose {
  const ang = (x: number, y: number) => x + wrap(y - x) * k;
  return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k, yaw: ang(a.yaw, b.yaw), pitch: ang(a.pitch, b.pitch), roll: ang(a.roll, b.roll) };
}

function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromBase64(text: string): Uint8Array {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** The samples as base64 (see the file comment). */
export function encodeGhost(samples: readonly GhostPose[]): string {
  const n = samples.length;
  const buf = new Uint8Array(n * BYTES);
  const dv = new DataView(buf.buffer);
  const clamp32 = (v: number) => Math.max(-2147483648, Math.min(2147483647, Math.round(v * 100)));
  const clamp16 = (v: number) => Math.max(-32767, Math.min(32767, Math.round(wrap(v) * 10000)));
  samples.forEach((p, i) => {
    dv.setInt32(i * 4, clamp32(p.x), true);
    dv.setInt32((n + i) * 4, clamp32(p.y), true);
    dv.setInt32((2 * n + i) * 4, clamp32(p.z), true);
    dv.setInt16(12 * n + i * 2, clamp16(p.yaw), true);
    dv.setInt16(14 * n + i * 2, clamp16(p.pitch), true);
    dv.setInt16(16 * n + i * 2, clamp16(p.roll), true);
  });
  return toBase64(buf);
}

export function decodeGhost(data: string, count: number): GhostPose[] {
  const buf = fromBase64(data);
  if (buf.length !== count * BYTES) throw new Error(`ghost data is ${buf.length} bytes, expected ${count * BYTES}`);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const n = count;
  const out: GhostPose[] = [];
  for (let i = 0; i < n; i++)
    out.push({
      x: dv.getInt32(i * 4, true) / 100,
      y: dv.getInt32((n + i) * 4, true) / 100,
      z: dv.getInt32((2 * n + i) * 4, true) / 100,
      yaw: dv.getInt16(12 * n + i * 2, true) / 10000,
      pitch: dv.getInt16(14 * n + i * 2, true) / 10000,
      roll: dv.getInt16(16 * n + i * 2, true) / 10000,
    });
  return out;
}

export function makeGhost(raceId: string, time: number, samples: readonly GhostPose[], stamp: PackageStamp, now = new Date()): GhostDoc {
  const t = now.toISOString();
  return { format: GHOST_FORMAT, version: 1, id: raceId, created: t, updated: t, package: stamp, time, rate: GHOST_RATE, count: samples.length, data: encodeGhost(samples) };
}

export function checkGhost(json: unknown): GhostDoc {
  const p = new Problems();
  if (typeof json !== 'object' || json === null || Array.isArray(json)) throw new Error('invalid ghost: not an object');
  const g = json as Record<string, unknown>;
  checkHead(g, GHOST_FORMAT, p);
  if (typeof g.time !== 'number' || !(g.time > 0) || g.time > 24 * 3600) p.add('time', 'not a positive number of seconds');
  if (g.rate !== GHOST_RATE) p.add('rate', `not ${GHOST_RATE}`);
  const count = g.count;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > GHOST_MAX_SECONDS * GHOST_RATE) p.add('count', 'not a sample count');
  if (typeof g.data !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(g.data)) p.add('data', 'not base64');
  else if (typeof count === 'number' && g.data.length !== Math.ceil((count * BYTES) / 3) * 4) p.add('data', 'length does not match the count');
  p.throwIfAny('ghost');
  return json as GhostDoc;
}

/** Replays decoded samples: the pose at `t` s after the clock started (held at the last one after the end). */
export class GhostPlayer {
  readonly samples: GhostPose[];
  readonly rate: number;

  constructor(samples: GhostPose[], rate = GHOST_RATE) {
    this.samples = samples;
    this.rate = rate;
  }

  get duration(): number {
    return (this.samples.length - 1) / this.rate;
  }

  at(t: number): GhostPose | undefined {
    const s = this.samples;
    if (!s.length) return undefined;
    const f = Math.max(0, t * this.rate);
    const i = Math.floor(f);
    if (i >= s.length - 1) return s[s.length - 1];
    return lerpPose(s[i]!, s[i + 1]!, f - i);
  }
}
