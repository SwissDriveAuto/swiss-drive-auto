/**
 * A wait with a limit for what the game loads and builds while it draws. A page in a tab behind another one draws nothing, so
 * the world does not load there either: that time does not count, else the visit would begin without ground.
 */
const POLL_MS = 50;
/** The most that one frame takes from the limit, ms: a computer that slept, or a page that the browser stopped, drew nothing meanwhile. */
const STEP_MAX_MS = 500;

/** Resolves when `ready` says so, or after `limitMs` in which the page was drawn; `frame`: for tests. */
export async function waitWhileDrawn(limitMs: number, ready: () => boolean, frame: (f: () => void) => void = (f) => void requestAnimationFrame(f)): Promise<void> {
  let left = limitMs;
  let over = false;
  let last = performance.now();
  const next = (): void =>
    frame(() => {
      const now = performance.now();
      left -= Math.min(STEP_MAX_MS, now - last);
      last = now;
      if (!over) next();
    });
  next();
  while (left > 0 && !ready()) await new Promise((r) => setTimeout(r, POLL_MS));
  over = true;
}
