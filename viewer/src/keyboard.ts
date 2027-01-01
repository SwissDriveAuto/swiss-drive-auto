/**
 * The keyboard of the game: it listens once, for everybody at the screen. A key press goes to the people whose key it is
 * (`KeyTaker`, input.ts `DesktopInput`). A key that is nobody's, for example with two halves of the keyboard or with two
 * gamepads, can still do what is nobody's own (pause, the map, …).
 */

/** Somebody who takes keys. */
export interface KeyTaker {
  /** Whether a key is theirs. */
  takesKey(code: string): boolean;
  /** One of their keys went down, or repeats. */
  keyDown(e: KeyboardEvent): void;
  keyUp(code: string): void;
  /** A key that is nobody's was pressed. */
  gameKey(e: KeyboardEvent): void;
  /** Nothing stays held. */
  releaseKeys(): void;
  setPaused(paused: boolean): void;
}

/** A press that waited for a jump longer than this does nothing any more, ms. */
export const LATE_MS = 5000;

export class Keyboard {
  /** Whether a press during the pause is meant for the game and counts when it goes on: the last picture of a jump is still there, and its note names the next key. */
  waits: () => boolean = () => false;
  /** The presses that wait, and whether the key is up again. */
  private late: { e: KeyboardEvent; at: number; up: boolean }[] = [];
  private readonly takers: KeyTaker[] = [];
  private paused = false;
  /** Aborted by `dispose`: removes the window listeners. */
  private readonly listening = new AbortController();

  constructor() {
    const { signal } = this.listening;
    window.addEventListener('keydown', (e) => {
      // typing in a field of a panel (the race designer's numbers)
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
      if (!this.paused) this.down(e);
      else if (!e.repeat && this.waits()) this.late.push({ e, at: performance.now(), up: false });
    }, { signal });
    window.addEventListener('keyup', (e) => {
      for (const l of this.late) if (l.e.code === e.code) l.up = true;
      this.takers.forEach((t) => t.keyUp(e.code));
    }, { signal });
    window.addEventListener('blur', () => {
      this.late = [];
      this.takers.forEach((t) => t.releaseKeys());
    }, { signal });
  }

  private down(e: KeyboardEvent): void {
    const whose = this.takers.filter((t) => t.takesKey(e.code));
    if (whose.length) for (const t of whose) t.keyDown(e);
    else this.takers[0]?.gameKey(e);
  }

  /** The presses that waited, in their order; one that opens something takes the keys from those after it. */
  private catchUp(): void {
    const { late } = this;
    this.late = [];
    for (const { e, at, up } of late) {
      if (this.paused || performance.now() - at > LATE_MS) continue;
      this.down(e);
      if (up) this.takers.forEach((t) => t.keyUp(e.code));
    }
  }

  add(taker: KeyTaker): void {
    this.takers.push(taker);
    taker.setPaused(this.paused);
  }

  remove(taker: KeyTaker): void {
    const i = this.takers.indexOf(taker);
    if (i >= 0) this.takers.splice(i, 1);
  }

  /** While paused (the settings page is open, a host holds the input) keys and the mouse do nothing, and nothing stays held. */
  setPaused(paused: boolean): void {
    this.paused = paused;
    for (const t of this.takers) t.setPaused(paused);
    // (something else has opened meanwhile: the presses were not for it)
    if (paused) this.late = [];
    // (after the frame that ends the pause)
    else if (this.late.length) queueMicrotask(() => this.catchUp());
  }

  /** Stops listening. */
  dispose(): void {
    this.late = [];
    this.listening.abort();
  }
}
