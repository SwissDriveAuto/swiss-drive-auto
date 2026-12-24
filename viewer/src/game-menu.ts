/**
 * The button at the top right. While no plugin has an entry in the `menu.pages`
 * or `menu.actions` slot it is the gear that opens the settings. With at least
 * one it is a menu button (three lines) with a small menu under it: the
 * plugins' pages in the order they were added, the settings, then the plugins'
 * actions. The pages open in the settings page's panel (settings-page.ts
 * `openPage`); an action runs once the menu is closed. The menu works with the mouse,
 * the keyboard (arrows, Home, End, Enter, Escape) and the gamepad (d-pad or
 * left stick, A, B); the viewer's own input is paused while it is open.
 */
import { inputHeld } from './input-hold.ts';
import { BUTTON, choosePad, padInputsDown, type PadState } from './gamepad.ts';
import { t } from './locale.ts';
import type { PluginAction, PluginPage } from './plugins.ts';
import { iconSvg } from './ui-buttons.ts';

export interface GameMenuHost {
  /** The plugins' pages, in the order they were added. */
  pages(): readonly PluginPage[];
  /** The plugins' actions, in the order they were added. */
  actions(): readonly PluginAction[];
  openPage(page: PluginPage): void;
  openSettings(): void;
  /** The gear, without a plugin's entry: opens the settings, or closes them. */
  toggleSettings(): void;
  /** Whether the settings or a page are open: the menu does not open over them. */
  panelOpen(): boolean;
  /** The 3D view: a press on it that closes the menu does nothing else there. */
  view?: Node;
  /** The menu opened or closed. */
  onToggle(open: boolean): void;
  /** The browser's gamepads (tests pass their own). */
  pads?(): readonly (PadState | null)[];
}

/** An entry of the menu; `of`: the plugin's page or action, none for the settings. */
interface Entry {
  of?: PluginPage | PluginAction;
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
  private readonly button: HTMLButtonElement;
  private readonly host: GameMenuHost;
  private entries: Entry[] = [];
  /** The gear as the markup made it: its icon, tooltip and name. */
  private readonly gear: { text: string; title: string; label: string };
  /** Opened from the keyboard: the focus goes back to the button. Else nothing keeps it (the button would take Space or Enter meant for the vehicle). */
  private byKeyboard = false;
  private padHeld = new Set<string>();
  /** Aborted by `dispose`: removes the listeners. */
  private readonly listening = new AbortController();

  constructor(button: HTMLButtonElement, host: GameMenuHost) {
    this.button = button;
    this.host = host;
    this.gear = { text: button.textContent ?? '', title: button.title, label: button.getAttribute('aria-label') ?? '' };
    this.root.id = 'game-menu';
    this.root.hidden = true;
    this.root.setAttribute('role', 'menu');
    this.root.setAttribute('aria-label', t('game.menu.label'));
    const { signal } = this.listening;
    button.addEventListener('click', () => {
      if (!this.hasPages) this.host.toggleSettings();
      else if (this.isOpen) this.close();
      else this.open();
    }, { signal });
    button.addEventListener('keydown', (e) => {
      if (!this.hasPages || this.isOpen || !['Enter', 'NumpadEnter', 'Space', 'ArrowDown'].includes(e.code)) return;
      // the viewer would take the key (Space jumps, Enter starts a race) and the button would get no click
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) this.open(true);
    }, { signal });
    window.addEventListener('keydown', (e) => this.key(e), { capture: true, signal });
    window.addEventListener('pointerdown', (e) => {
      if (!this.isOpen || this.root.contains(e.target as Node) || this.button.contains(e.target as Node)) return;
      // it would drag the camera, or select in the race designer
      if (this.host.view?.contains(e.target as Node)) e.stopPropagation();
      this.close(false);
    }, { capture: true, signal });
    // something else took the focus (a question, a dialog): the menu does not stay open under it
    this.root.addEventListener('focusout', (e) => {
      const to = e.relatedTarget as Node | null;
      if (this.isOpen && to && !this.root.contains(to) && !this.button.contains(to)) this.close(false);
    }, { signal });
    this.refresh();
  }

  dispose(): void {
    this.close(false);
    this.listening.abort();
    this.root.remove();
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  /** Whether there is a menu at all; without a page or an action the button is the gear. */
  get hasPages(): boolean {
    return this.host.pages().length + this.host.actions().length > 0;
  }

  /** The pages or actions changed: the button and, while it is open, the entries follow; without one left the menu closes. */
  refresh(): void {
    const menu = this.hasPages;
    if (menu !== this.button.hasAttribute('aria-haspopup')) {
      if (menu) {
        this.button.replaceChildren(iconSvg('menu')!);
        this.button.title = t('game.menu.label');
        this.button.setAttribute('aria-label', t('game.menu.label'));
        this.button.setAttribute('aria-haspopup', 'menu');
        this.button.setAttribute('aria-controls', this.root.id);
        this.button.setAttribute('aria-expanded', 'false');
      } else {
        this.close();
        this.button.textContent = this.gear.text;
        this.button.title = this.gear.title;
        this.button.setAttribute('aria-label', this.gear.label);
        for (const name of ['aria-haspopup', 'aria-controls', 'aria-expanded']) this.button.removeAttribute(name);
      }
    }
    if (this.isOpen) this.render();
  }

  open(byKeyboard = false): void {
    if (this.isOpen || !this.hasPages || this.host.panelOpen()) return;
    this.byKeyboard = byKeyboard;
    this.root.hidden = false;
    this.button.setAttribute('aria-expanded', 'true');
    // buttons held while opening do nothing until released
    this.padHeld = this.padDown();
    this.host.onToggle(true);
    this.render();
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
    this.entries = [
      ...this.host.pages().map((page) => this.entry(page.title, page.title, this.opens(() => this.host.openPage(page)), page)),
      this.entry(t('game.settingsButton.label'), t('game.settingsButton.title'), this.opens(() => this.host.openSettings())),
      ...this.host.actions().map((action) => this.entry(action.title, action.title, () => {
        this.close();
        action.run();
      }, action)),
    ];
    this.root.replaceChildren(...this.entries.map((e) => e.button));
    const same = before ? this.entries.findIndex((e) => e.of === before.of) : 0;
    this.entries[same >= 0 ? same : Math.min(at, this.entries.length - 1)]!.button.focus();
  }

  private entry(text: string, title: string, run: () => void, of?: Entry['of']): Entry {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.title = title;
    button.tabIndex = -1;
    button.setAttribute('role', 'menuitem');
    button.addEventListener('click', run);
    return { button, ...(of ? { of } : {}) };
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
