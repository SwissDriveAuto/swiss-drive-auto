/** A page whose time goes on only when a test says so: two drives with the same keys then have the same frames. */

/** `window.testClock` of a page with `stoppedClock`. */
export interface Clock {
  start(): void;
  /** Draws the next frame, 1/60 s (or `ms`) after the one before. */
  step(ms?: number): Promise<void>;
}
export type ClockWindow = Window & { testClock: Clock };

/** An init script of the page: from `start` on, time goes on only with `step`: each run then has the same frames. */
export function stoppedClock(): void {
  const now = performance.now.bind(performance);
  const draw = window.requestAnimationFrame.bind(window);
  const waiting = new Map<number, FrameRequestCallback>();
  let stopped = false;
  let time = 0;
  let id = 1e6;
  const later = (f: FrameRequestCallback): number => (waiting.set(++id, f), id);
  (window as unknown as ClockWindow).testClock = {
    start() {
      time = Math.ceil(now());
      stopped = true;
    },
    step(ms = 1000 / 60) {
      time += ms;
      const frames = [...waiting.values()];
      waiting.clear();
      for (const f of frames) f(time);
      return new Promise((done) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => done();
        channel.port2.postMessage(0);
      });
    },
  };
  performance.now = () => (stopped ? time : now());
  window.requestAnimationFrame = (f) => (stopped ? later(f) : draw((t) => (stopped ? void later(f) : f(t))));
}
