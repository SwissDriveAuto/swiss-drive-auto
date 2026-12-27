/**
 * What the player does with the placed objects, one action after the other (pure). An action may have to wait for the
 * map (what is beside an object, whether a road is there); those that come later wait behind it. The tool changes
 * nothing that is there while one waits, so only new things ever stand behind another action.
 */

/** Does its work, or gives a promise of the rest of it. */
export type Action = () => void | Promise<Action>;

export class Actions {
  private readonly list: { run: Action }[] = [];
  private readonly wentOn: () => void;
  /** An action waits for the map. */
  waiting = false;

  /** `wentOn`: called after an action that waited has gone on, however that ended. */
  constructor(wentOn: () => void) {
    this.wentOn = wentOn;
  }

  /** Does it now, or when those before it are done. */
  do(run: Action): void {
    this.list.push({ run });
    if (this.list.length === 1) this.next();
  }

  /** Drops the last action that still waits; false when none does. */
  cancel(): boolean {
    const dropped = !!this.list.pop();
    if (!this.list.length) this.waiting = false;
    return dropped;
  }

  private next(): void {
    this.waiting = false;
    for (let now = this.list[0]; now; now = this.list[0]) {
      let rest: void | Promise<Action>;
      try {
        rest = now.run();
      } catch (err) {
        this.list.shift();
        throw err;
      }
      if (rest) {
        this.waiting = true;
        const first = now;
        void rest.then((run) => this.goOn(first, run), (err: unknown) => this.goOn(first, () => { throw err; }));
        return;
      }
      this.list.shift();
    }
  }

  /** The first action has what it waited for. One that fails is left out. */
  private goOn(first: { run: Action }, run: Action): void {
    // (not when it was dropped)
    if (this.list[0] !== first) return;
    first.run = run;
    for (let done = false; !done; ) {
      try {
        this.next();
        done = true;
      } catch (err) {
        console.warn('[placed objects]', err);
      }
    }
    this.wentOn();
  }
}

/** What the promise gives, or undefined when that takes longer than `ms`. */
export function within<T>(ms: number, promise: Promise<T>): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([promise, new Promise<undefined>((done) => (timer = setTimeout(() => done(undefined), ms)))]).finally(() => clearTimeout(timer));
}
