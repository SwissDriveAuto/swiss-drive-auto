/**
 * The picture while a jump (a teleport, the start of a race) waits for the world: the last picture stays for a moment,
 * then the host's screen covers the game (`LoadingScreen.jump`) until the world around the player is there. A place that
 * is ready at once shows no screen. Pure: game.ts calls `update` every frame, tested under `node:test`.
 */

export const JUMP_WAIT = {
  /** The last picture stays this long before the screen comes, ms. */
  delayMs: 300,
  /** A jump this short, m, leads to a place that is nearly loaded: ... */
  near: 300,
  /** ... the last picture stays this long before the screen comes, ms, so that no screen flashes up for a few files. */
  nearDelayMs: 1000,
  /** The screen stays at least this long, so that it does not flicker, ms. */
  minMs: 800,
  /** After this time the world is shown as it is, ms (counted from the jump); `begin` can give another limit. */
  maxMs: 15_000,
  /** At most this long a screen may take to fade out before the game goes on (a race starts then), ms. */
  fadeMs: 1000,
} as const;

/** The screen of one jump, made by the host. */
export interface JumpScreen {
  /** The share of the world around the player that is loaded, 0…1; it never goes back. */
  progress(share: number): void;
  /** Take the screen away; a promise says when it is gone. */
  done(): void | Promise<void>;
}

export interface JumpWaitHost {
  /** Shows the screen; `label` names the place ('' when it has no name). */
  open(label: string): JumpScreen;
  /** Holds the player's input; returns the release. */
  holdInput(): () => void;
  /** This jump (`current`) is over and its hold released; not called for one that another replaced. */
  ended?(jump: object): void;
}

export class JumpWait {
  private readonly host: JumpWaitHost;
  private label = '';
  /** The jump that waits: when it began, and since when its screen is there. */
  private jump: { since: number; limit: number; delay: number; screen?: JumpScreen; shownAt: number; share: number } | undefined;
  private release: (() => void) | undefined;
  private waiters: (() => void)[] = [];

  constructor(host: JumpWaitHost) {
    this.host = host;
  }

  /** A jump begins; `limit`: the longest wait, `delay`: how long the last picture stays before the screen comes, ms. Without a delay the screen is there, and the input held, at once. One that replaces another still waiting has its own time and its own screen. */
  begin(label: string, now: number, limit: number = JUMP_WAIT.maxMs, delay: number = JUMP_WAIT.delayMs): void {
    const before = this.jump?.screen;
    this.label = label;
    this.jump = { since: now, limit, delay, shownAt: 0, share: 0 };
    if (!before && delay > 0) return;
    // the old one first: a host may use one element for both
    if (before) void close(before);
    this.release ??= this.host.holdInput();
    this.show(now);
  }

  /** From now on the wait ends after `limit` ms at the latest. */
  limit(now: number, limit: number): void {
    if (this.jump) Object.assign(this.jump, { since: now, limit });
  }

  /** The last picture must stay: the world is not ready, and the screen is not there yet. */
  get keepsPicture(): boolean {
    return !!this.release && !!this.jump && !this.jump.screen;
  }

  /** The jump that waits, another object for each. */
  get current(): object | undefined {
    return this.jump;
  }

  /** A jump waits for its world. */
  get waiting(): boolean {
    return !!this.jump;
  }

  /** Every frame, after the world has heard where the player is: `ready` when they are placed and what they see near them is finished. */
  update(now: number, ready: boolean, share: number): void {
    const j = this.jump;
    if (!j) return;
    const over = now - j.since >= j.limit;
    if (over || (ready && (!j.screen || now - j.shownAt >= JUMP_WAIT.minMs))) return this.end();
    this.release ??= this.host.holdInput();
    if (!j.screen && now - j.since >= j.delay) this.show(now);
    j.share = Math.max(j.share, ready ? 1 : Math.min(0.99, share));
    j.screen?.progress(j.share);
  }

  /** Ends the wait now (the game is disposed, VR begins). */
  end(): void {
    const { jump } = this;
    const screen = jump?.screen;
    const waiters = this.waiters;
    this.jump = undefined;
    this.waiters = [];
    this.release?.();
    this.release = undefined;
    if (jump) this.host.ended?.(jump);
    const go = () => waiters.forEach((w) => w());
    const fading = screen && close(screen);
    if (!fading) return go();
    void Promise.race([fading, new Promise<void>((r) => setTimeout(r, JUMP_WAIT.fadeMs))]).then(go);
  }

  /** Resolves when no jump waits and its screen is gone. */
  over(): Promise<void> {
    return this.jump ? new Promise((resolve) => this.waiters.push(resolve)) : Promise.resolve();
  }

  private show(now: number): void {
    const j = this.jump!;
    j.shownAt = now;
    try {
      j.screen = this.host.open(this.label);
    } catch (err) {
      // the game must not stand still for a broken screen
      console.error('[jump]', err);
      this.end();
    }
  }
}

/** Takes a screen away; an error of the host's does not stop the game. */
async function close(screen: JumpScreen): Promise<void> {
  try {
    await screen.done();
  } catch (err) {
    console.error('[jump]', err);
  }
}
