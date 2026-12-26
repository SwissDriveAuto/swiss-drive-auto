/**
 * The keyboard of the game: it listens once, for everybody at the screen. A key press goes to the people whose key it is
 * (`KeyTaker`, input.ts `DesktopInput`). A key that is nobody's, for example with two halves of the keyboard or with two
 * gamepads, can still do what belongs to the game (pause, the map, …).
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

export class Keyboard {
  private readonly takers: KeyTaker[] = [];
  private paused = false;
  /** Aborted by `dispose`: removes the window listeners. */
  private readonly listening = new AbortController();

  constructor() {
    const { signal } = this.listening;
    window.addEventListener('keydown', (e) => {
      if (this.paused) return;
      // typing in a field of a panel (the race designer's numbers)
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) return;
      const whose = this.takers.filter((t) => t.takesKey(e.code));
      if (whose.length) for (const t of whose) t.keyDown(e);
      else this.takers[0]?.gameKey(e);
    }, { signal });
    window.addEventListener('keyup', (e) => this.takers.forEach((t) => t.keyUp(e.code)), { signal });
    window.addEventListener('blur', () => this.takers.forEach((t) => t.releaseKeys()), { signal });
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
  }

  /** Stops listening. */
  dispose(): void {
    this.listening.abort();
  }
}
