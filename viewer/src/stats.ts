/** Frame-time statistics for the performance overlay and the 30 s measurement. */
import { t } from './locale.ts';

export interface FrameSummary {
  frames: number;
  seconds: number;
  avgFps: number;
  /** Frame rate of the slowest 1 % of frames (1000 / their mean frame time). */
  low1Fps: number;
  avgFrameMs: number;
  p99FrameMs: number;
  maxFrameMs: number;
}

/** Summary of a list of frame times in milliseconds. */
export function summarize(frameMs: readonly number[]): FrameSummary {
  const n = frameMs.length;
  if (n === 0) return { frames: 0, seconds: 0, avgFps: 0, low1Fps: 0, avgFrameMs: 0, p99FrameMs: 0, maxFrameMs: 0 };
  const total = frameMs.reduce((s, v) => s + v, 0);
  const sorted = [...frameMs].sort((a, b) => b - a); // slowest first
  const worst = sorted.slice(0, Math.max(1, Math.ceil(n * 0.01)));
  const worstMean = worst.reduce((s, v) => s + v, 0) / worst.length;
  return {
    frames: n,
    seconds: total / 1000,
    avgFps: (1000 * n) / total,
    low1Fps: 1000 / worstMean,
    avgFrameMs: total / n,
    p99FrameMs: sorted[Math.min(n - 1, Math.floor(n * 0.01))]!,
    maxFrameMs: sorted[0]!,
  };
}

/** Keeps the frame times of the last `windowMs` milliseconds. */
export class FrameWindow {
  private times: number[] = [];
  private sum = 0;
  readonly windowMs: number;

  constructor(windowMs: number) {
    this.windowMs = windowMs;
  }

  push(frameMs: number): void {
    this.times.push(frameMs);
    this.sum += frameMs;
    while (this.times.length > 1 && this.sum - this.times[0]! >= this.windowMs) this.sum -= this.times.shift()!;
  }

  get values(): readonly number[] {
    return this.times;
  }

  summary(): FrameSummary {
    return summarize(this.times);
  }
}

/** Records frame times for a fixed duration, then reports once. */
export class Measurement {
  private times: number[] = [];
  private elapsed = 0;
  done = false;
  readonly durationMs: number;
  private readonly onDone: (s: FrameSummary) => void;

  constructor(durationMs: number, onDone: (s: FrameSummary) => void) {
    this.durationMs = durationMs;
    this.onDone = onDone;
  }

  push(frameMs: number): void {
    if (this.done) return;
    this.times.push(frameMs);
    this.elapsed += frameMs;
    if (this.elapsed >= this.durationMs) {
      this.done = true;
      this.onDone(summarize(this.times));
    }
  }

  get progress(): number {
    return Math.min(1, this.elapsed / this.durationMs);
  }
}

export const formatSummary = (s: FrameSummary): string =>
  t('game.stats.summary', { seconds: s.seconds.toFixed(1), count: s.frames, fps: s.avgFps.toFixed(1), ms: s.avgFrameMs.toFixed(1), low: s.low1Fps.toFixed(1), p99: s.p99FrameMs.toFixed(1), max: s.maxFrameMs.toFixed(1) });
