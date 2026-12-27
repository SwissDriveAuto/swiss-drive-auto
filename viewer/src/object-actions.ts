/**
 * What the player does with the placed objects, one action after the other (pure). An action may have to wait for the
 * map (what is beside an object, whether a road is there). Then those that come later wait behind it, so all happen in
 * the order in which they were made, as if the map had been there at once. What an action needs (a place, an angle) it
 * takes when it is made; how the things stand it reads when it is its turn.
 */

/** Does its work, or gives a promise of the rest of it. */
export type Action = () => void | Promise<Action>;

export class Actions {
  private readonly list: { run: Action }[] = [];

  /** An action waits for the map. */
  get waiting(): boolean {
    return this.list.length > 0;
  }

  /** Does it now, or when those before it are done. */
  do(run: Action): void {
    this.list.push({ run });
    if (this.list.length === 1) this.next();
  }

  /** Drops the last action that still waits; false when none does. */
  cancel(): boolean {
    return !!this.list.pop();
  }

  private next(): void {
    for (let first = this.list[0]; first; first = this.list[0]) {
      const now = first;
      const done = (): void => {
        // (not when it was dropped)
        if (this.list[0] === now) this.list.shift();
      };
      let rest: void | Promise<Action>;
      try {
        rest = now.run();
      } catch (err) {
        done();
        throw err;
      }
      if (rest) {
        const go = (run: Action): void => {
          if (this.list[0] !== now) return;
          now.run = run;
          this.next();
        };
        void rest.then(go, (err: unknown) => {
          console.warn('[placed objects]', err);
          go(() => {});
        });
        return;
      }
      done();
    }
  }
}

/** What the promise gives, or undefined when that takes longer than `ms`. */
export function within<T>(ms: number, promise: Promise<T>): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([promise, new Promise<undefined>((done) => (timer = setTimeout(() => done(undefined), ms)))]).finally(() => clearTimeout(timer));
}
