/**
 * The menu button at the top right (three lines), and one in the top line of
 * the map (`addButton`), with the same small menu under it:
 * the plugins' pages in the order they were added, the settings, the credits,
 * a race for both people on the split screen, the split screen for two people, the pause (not on the map), then the plugins' actions. The pages open in the settings page's panel (settings-page.ts
 * `openPage`); an action runs once the menu is closed. The menu works with the mouse,
 * the keyboard (arrows, Home, End, Enter, Escape) and the gamepad (d-pad or
 * left stick, A, B); the viewer's own input is paused while it is open.
 */
import { inputHeld } from './input-hold.ts';
import { BUTTON, choosePad, padInputsDown, type PadState } from './gamepad.ts';
import { t } from './locale.ts';
import type { PluginAction, PluginPage } from './plugins.ts';
import type { makeGameSplit } from './game-split.ts';
import { iconSvg } from './ui-buttons.ts';

export interface GameMenuHost {
  /** The plugins' pages, in the order they were added. */
  pages(): readonly PluginPage[];
  /** The plugins' actions, in the order they were added. */
  actions(): readonly PluginAction[];
  openPage(page: PluginPage): void;
  openSettings(): void;
  openCredits(): void;
  /** Pauses the game (game-pause.ts); undefined: there is no pause now, and no entry. */
  pause?(): (() => void) | undefined;
  /** The split screen for two people (game-split.ts): starts or ends it; undefined: it is not possible now, and there is no entry. */
  split?(): ReturnType<ReturnType<typeof makeGameSplit>['entry']>;
  /** Chooses a race for everybody on the split screen (split-race.ts); undefined: not now, and there is no entry. */
  race?(): (() => void) | undefined;
  /** Whether the settings or a page are open: the menu does not open over them. */
  panelOpen(): boolean;
  /** The 3D view and the map: a press on them that closes the menu does nothing else there. */
  views?(): readonly (Node | undefined)[];
  /** The menu opened or closed. */
  onToggle(open: boolean): void;
  /** The browser's gamepads (tests pass their own). */
  pads?(): readonly (PadState | null)[];
}

/** An entry of the menu; `of`: the plugin's page or action, or which of the engine's own. */
interface Entry {
  of: PluginPage | PluginAction | 'settings' | 'credits' | 'race' | 'split' | 'pause';
  button: HTMLButtonElement;
}

/** The entry a key moves to from entry `at` (-1: none has the focus) of `count`; undefined when the key does not move. */
export function menuStep(code: string, at: number, count: number): number | undefined {
  if (!count) return undefined;
  if (code === 'ArrowDown') return (at + 1) % count;
  if (code === 'ArrowUp') return at <= 0 ? count - 1 : at - 1;
  if (code === 'Home') return 0;
  if (code === 'End') return count - 1;
  return undefined;
}

export class GameMenu {
  /** The menu under the button (the button itself is in game-markup.ts). */
  readonly root = document.createElement('div');
  /** The button that the menu belongs to now: the one it was opened from last. */
  private button: HTMLButtonElement;
  /** All buttons, with whether a button is on the screen; the last one that is opens the menu when no button was pressed. */
  private readonly buttons: { button: HTMLButtonElement; shown(): boolean }[] = [];
  private readonly host: GameMenuHost;
  private entries: Entry[] = [];
  /** Opened from the keyboard: the focus goes back to the button. Else nothing keeps it (the button would take Space or Enter meant for the vehicle). */
  private byKeyboard = false;
  private padHeld = new Set<string>();
  /** Aborted by `dispose`: removes the listeners. */
  private readonly listening = new AbortController();

  constructor(button: HTMLButtonElement, host: GameMenuHost) {
    this.button = button;
    this.host = host;
    this.root.id = 'game-menu';
    this.root.hidden = true;
    this.root.setAttribute('role', 'menu');
    this.root.setAttribute('aria-label', t('game.menu.label'));
    const { signal } = this.listening;
    this.addButton(button, () => true);
    window.addEventListener('keydown', (e) => this.key(e), { capture: true, signal });
    window.addEventListener('pointerdown', (e) => {
      if (!this.isOpen || this.root.contains(e.target as Node) || this.button.contains(e.target as Node)) return;
      // it would drag the camera, or select in the race designer
      if (this.host.views?.().some((v) => v?.contains(e.target as Node))) e.stopPropagation();
      this.close(false);
    }, { capture: true, signal });
    // something else took the focus (a question, a dialog): the menu does not stay open under it
    this.root.addEventListener('focusout', (e) => {
      const to = e.relatedTarget as Node | null;
      if (this.isOpen && to && !this.root.contains(to) && !this.button.contains(to)) this.close(false);
    }, { signal });
    window.addEventListener('resize', () => this.isOpen && this.place(), { signal });
  }

  /** Makes `button` one more button of this menu. `shown`: whether it is on the screen instead of the ones before it. */
  addButton(button: HTMLButtonElement, shown: () => boolean): void {
    this.buttons.push({ button, shown });
    const { signal } = this.listening;
    button.addEventListener('click', () => {
      if (this.isOpen) this.close();
      else this.open(false, button);
    }, { signal });
    button.addEventListener('keydown', (e) => {
      if (this.isOpen || !['Enter', 'NumpadEnter', 'Space', 'ArrowDown'].includes(e.code)) return;
      // the viewer would take the key (Space jumps, Enter starts a race) and the button would get no click
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) this.open(true, button);
    }, { signal });
    button.replaceChildren(iconSvg('menu')!);
    button.title = t('game.menu.label');
    button.setAttribute('aria-label', t('game.menu.label'));
    button.setAttribute('aria-haspopup', 'menu');
    button.setAttribute('aria-controls', this.root.id);
    button.setAttribute('aria-expanded', 'false');
  }

  dispose(): void {
    this.close(false);
    this.listening.abort();
    this.root.remove();
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  /** The pages or actions changed: the entries of an open menu follow. */
  refresh(): void {
    if (this.isOpen) this.render();
  }

  open(byKeyboard = false, button = this.buttons.findLast((b) => b.shown())!.button): void {
    if (this.isOpen || this.host.panelOpen()) return;
    this.button = button;
    this.byKeyboard = byKeyboard;
    this.root.hidden = false;
    this.button.setAttribute('aria-expanded', 'true');
    // buttons held while opening do nothing until released
    this.padHeld = this.padDown();
    this.host.onToggle(true);
    this.render();
    this.place();
  }

  /** Under its button. The place of the first button, at the top right, is in style.css. */
  private place(): void {
    const { style } = this.root;
    if (this.button === this.buttons[0]!.button) {
      style.top = style.right = style.left = style.maxHeight = '';
      return;
    }
    const { left, bottom } = this.button.getBoundingClientRect();
    style.top = `${bottom + 6}px`;
    style.right = 'auto';
    style.left = `${Math.max(10, Math.min(left, window.innerWidth - this.root.offsetWidth - 10))}px`;
    style.maxHeight = `calc(100dvh - ${bottom + 16}px)`;
  }

  /** Closes the menu; `giveBack`: the focus goes back to the button when the keyboard opened the menu. */
  close(giveBack = true): void {
    if (!this.isOpen) return;
    const focused = this.root.contains(document.activeElement);
    this.root.hidden = true;
    this.entries = [];
    this.root.replaceChildren();
    this.button.setAttribute('aria-expanded', 'false');
    if (giveBack) this.returnFocus();
    else {
      if (focused) (document.activeElement as HTMLElement | null)?.blur?.();
      this.byKeyboard = false;
    }
    this.host.onToggle(false);
  }

  /** After the menu, or the page opened from it, closed: the focus goes back to the button once when the keyboard opened the menu, else nothing keeps it. */
  returnFocus(): void {
    if (this.byKeyboard) this.button.focus();
    else if (document.activeElement === this.button || this.root.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
    this.byKeyboard = false;
  }

  /** Per frame while open: the gamepad. `covered`: something is open over the menu and takes the pad. */
  update(covered = false): void {
    if (!this.isOpen) return;
    const down = this.padDown();
    const went = (...inputs: string[]) => !covered && inputs.some((x) => down.has(x) && !this.padHeld.has(x));
    const [up, dn, choose, back] = [went(`b${BUTTON.up}`, 'a1-'), went(`b${BUTTON.down}`, 'a1+'), went(`b${BUTTON.south}`), went(`b${BUTTON.east}`, `b${BUTTON.start}`)];
    this.padHeld = down;
    if (up) this.move('ArrowUp');
    else if (dn) this.move('ArrowDown');
    else if (choose) this.entries[this.focused()]?.button.click();
    else if (back) this.close();
  }

  private padDown(): Set<string> {
    try {
      const pad = choosePad(this.host.pads?.() ?? ((navigator.getGamepads?.() ?? []) as readonly (PadState | null)[]));
      return new Set(pad ? padInputsDown(pad) : []);
    } catch {
      return new Set(); // blocked by a permissions policy: no pad
    }
  }

  /** Draws the entries; the focus stays on its entry, or goes to the one that took its place. */
  private render(): void {
    const at = this.focused();
    const before = this.entries[at];
    const pause = this.host.pause?.();
    const split = this.host.split?.();
    const race = this.host.race?.();
    this.entries = [
      ...this.host.pages().map((page) => this.entry(page.title, page.title, this.opens(() => this.host.openPage(page)), page)),
      this.entry(t('game.settingsButton.label'), t('game.settingsButton.title'), this.opens(() => this.host.openSettings()), 'settings'),
      this.entry(t('credits.title'), t('credits.open'), this.opens(() => this.host.openCredits()), 'credits'),
      ...(race ? [this.entry(t('races.together.menu'), t('races.together.menuTip'), () => {
        this.close(false);
        race();
      }, 'race')] : []),
      ...(split ? [this.entry(t(split.ends ? 'game.split.end' : 'game.split.title'), t(split.ends ? 'game.split.end' : 'game.split.open'), () => {
        this.close(false);
        split.run();
      }, 'split')] : []),
      ...(pause ? [this.entry(t('game.pause.title'), t('game.pause.open'), () => {
        this.close(false);
        pause();
      }, 'pause')] : []),
      ...this.host.actions().map((action) => this.entry(action.title, action.title, () => {
        this.close();
        action.run();
      }, action)),
    ];
    this.root.replaceChildren(...this.entries.map((e) => e.button));
    const same = before ? this.entries.findIndex((e) => e.of === before.of) : 0;
    this.entries[same >= 0 ? same : Math.min(at, this.entries.length - 1)]!.button.focus();
  }

  private entry(text: string, title: string, run: () => void, of: Entry['of']): Entry {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.title = title;
    button.tabIndex = -1;
    button.setAttribute('role', 'menuitem');
    button.addEventListener('click', run);
    return { button, of };
  }

  /** Closes the menu for a panel: it takes the focus, and gives it back when it closes (`returnFocus`). */
  private opens(open: () => void): () => void {
    return () => {
      const byKeyboard = this.byKeyboard;
      this.close(false);
      this.byKeyboard = byKeyboard;
      open();
    };
  }

  private focused(): number {
    return this.entries.findIndex((e) => e.button === document.activeElement);
  }

  private move(code: string): boolean {
    const to = menuStep(code, this.focused(), this.entries.length);
    if (to === undefined) return false;
    this.entries[to]!.button.focus();
    return true;
  }

  private key(e: KeyboardEvent): void {
    if (!this.isOpen || inputHeld(this.root)) return;
    // the browser's own shortcuts, not the game's (Ctrl+Z would undo in the race editor)
    if (e.ctrlKey || e.altKey || e.metaKey) return e.stopPropagation();
    // Tab leaves the menu: from the button on, in the page's order
    if (e.code === 'Tab') {
      this.byKeyboard = true;
      return this.close();
    }
    e.stopPropagation();
    if (e.code === 'Escape') {
      e.preventDefault();
      this.close();
    } else if (e.code === 'Comma') {
      e.preventDefault();
      this.close(false);
      this.host.openSettings();
    } else if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') {
      e.preventDefault();
      if (!e.repeat) this.entries[this.focused()]?.button.click();
    } else if (this.move(e.code)) e.preventDefault();
  }
}
