/**
 * The picture while a jump (a teleport, the start of a race) waits for the world: the last picture stays for a moment,
 * then the host's screen covers the game (`LoadingScreen.jump`) until the world around the player is there. A place that
 * is ready at once shows no screen. Pure: game.ts calls `update` every frame, tested under `node:test`.
 */

export const JUMP_WAIT = {
  /** The last picture stays this long before the screen comes, ms. */
  delayMs: 300,
  /** The screen stays at least this long, so that it does not flicker, ms. */
  minMs: 800,
  /** Where the player stands is loaded: at most this long the rest around them (buildings, looks of the ground) is waited for, ms. */
  extraMs: 2000,
  /** After this time the world is shown as it is, ms (counted from the jump). */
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
}

export class JumpWait {
  private readonly host: JumpWaitHost;
  private label = '';
  /** The jump that waits: when it began, and since when its screen is there. */
  private jump: { since: number; screen?: JumpScreen; shownAt: number; share: number; standsAt?: number } | undefined;
  private release: (() => void) | undefined;
  private waiters: (() => void)[] = [];

  constructor(host: JumpWaitHost) {
    this.host = host;
  }

  /** A jump begins. One that replaces another still waiting goes on under the same time limits, with its own screen. */
  begin(label: string, now: number): void {
    const before = this.jump?.screen;
    this.label = label;
    this.jump = { since: now, shownAt: 0, share: 0 };
    if (!before) return;
    // the old one first: a host may use one element for both
    void close(before);
    this.show(now);
  }

  /** The last picture must stay: the world is not ready, and the screen is not there yet. */
  get keepsPicture(): boolean {
    return !!this.release && !!this.jump && !this.jump.screen;
  }

  /**
   * Every frame, after the world has heard where the player is: `ready` when what they see around them is
   * loaded, `stands` when what they stand on is (and they are placed).
   */
  update(now: number, ready: boolean, share: number, stands = ready): void {
    const j = this.jump;
    if (!j) return;
    if (stands) j.standsAt ??= now;
    const over = now - j.since >= JUMP_WAIT.maxMs || (j.standsAt !== undefined && now - j.standsAt >= JUMP_WAIT.extraMs);
    if (over || (ready && (!j.screen || now - j.shownAt >= JUMP_WAIT.minMs))) return this.end();
    this.release ??= this.host.holdInput();
    if (!j.screen && now - j.since >= JUMP_WAIT.delayMs) this.show(now);
    j.share = Math.max(j.share, ready ? 1 : Math.min(0.99, share));
    j.screen?.progress(j.share);
  }

  /** Ends the wait now (the game is disposed, VR begins). */
  end(): void {
    const screen = this.jump?.screen;
    const waiters = this.waiters;
    this.jump = undefined;
    this.waiters = [];
    this.release?.();
    this.release = undefined;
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
