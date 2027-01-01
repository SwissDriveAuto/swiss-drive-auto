/**
 * A wait with a limit for what the game loads and builds while it draws. A page in a tab behind another one draws nothing, so
 * the world does not load there either: that time does not count, else the visit would begin without ground.
 */
const POLL_MS = 50;
/** The most that one look takes from the limit, ms: a computer that slept, or a page that the browser stopped, drew nothing meanwhile. */
const STEP_MAX_MS = 500;

/** Resolves when `ready` says so, or after `limitMs` in which the page was drawn; `frame`: for tests. */
export async function waitWhileDrawn(limitMs: number, ready: () => boolean, frame: (f: () => void) => void = (f) => void requestAnimationFrame(f)): Promise<void> {
  let drawn = false;
  let over = false;
  const next = (): void =>
    frame(() => {
      drawn = true;
      if (!over) next();
    });
  next();
  for (let left = limitMs, last = performance.now(); left > 0 && !ready(); ) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    const now = performance.now();
    if (drawn) left -= Math.min(STEP_MAX_MS, now - last);
    last = now;
    drawn = false;
  }
  over = true;
}
