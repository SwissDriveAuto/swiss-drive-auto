/**
 * A button of the map with a menu under it ("Edit map"): its entries are the
 * tools that change the map, each opening its own panel. A click outside,
 * Escape or a choice closes it; the arrow keys move through the entries.
 */
import type { MapTool } from './map-screen.ts';

export class MapMenu {
  readonly root = document.createElement('div');
  private readonly button = document.createElement('button');
  private readonly list = document.createElement('div');
  private readonly tools: () => readonly MapTool[];

  /** `tools` is read each time the menu opens; without any the button is hidden. `signal` ends the menu's listener on the page. */
  constructor(label: string, title: string, tools: () => readonly MapTool[], signal: AbortSignal) {
    this.tools = tools;
    this.root.className = 'map-menu';
    this.button.type = 'button';
    this.button.textContent = label;
    this.button.title = title;
    this.button.setAttribute('aria-haspopup', 'menu');
    this.button.addEventListener('click', () => (this.isOpen ? this.close() : this.open()));
    this.list.className = 'map-panel map-menu-list';
    this.list.setAttribute('role', 'menu');
    this.list.setAttribute('aria-label', label);
    this.list.addEventListener('keydown', (e) => this.key(e));
    this.root.append(this.button, this.list);
    // the focus moved on (Tab, a shortcut to a search field): the menu does not stay open over what it moved to
    this.root.addEventListener('focusout', (e) => {
      if (e.relatedTarget instanceof Node && !this.root.contains(e.relatedTarget)) this.close();
    });
    window.addEventListener('pointerdown', (e) => {
      if (this.isOpen && !this.root.contains(e.target as Node)) this.close();
    }, { capture: true, signal });
    this.close();
    this.update();
  }

  get isOpen(): boolean {
    return !this.list.hidden;
  }

  /** Shows the button only while there are tools; off while none can be used. */
  update(): void {
    const tools = this.tools();
    this.root.hidden = !tools.length;
    this.button.disabled = tools.every((tool) => tool.disabled);
    if (this.isOpen && this.button.disabled) this.close();
  }

  open(): void {
    this.list.replaceChildren(
      ...this.tools().map((tool) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = tool.label;
        b.disabled = !!tool.disabled;
        b.dataset.tool = tool.id;
        b.setAttribute('role', 'menuitem');
        b.addEventListener('click', () => {
          this.close();
          tool.open();
        });
        return b;
      }),
    );
    this.list.hidden = false;
    this.button.setAttribute('aria-expanded', 'true');
    this.button.classList.add('active');
    this.entries()[0]?.focus();
  }

  /** Closes the menu; the focus goes back to the button when it was in the menu. */
  close(): void {
    const focused = this.list.contains(document.activeElement);
    this.list.hidden = true;
    this.button.setAttribute('aria-expanded', 'false');
    this.button.classList.remove('active');
    if (focused) this.button.focus();
  }

  private entries(): HTMLButtonElement[] {
    return [...this.list.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
  }

  private key(e: KeyboardEvent): void {
    // the map's own keys would pan (arrows) or centre (Space)
    if (e.code === 'Space' || e.code === 'Enter') return e.stopPropagation();
    const entries = this.entries();
    const at = entries.indexOf(document.activeElement as HTMLButtonElement);
    const to = e.code === 'ArrowDown' ? at + 1 : e.code === 'ArrowUp' ? at - 1 + entries.length : e.code === 'Home' ? 0 : e.code === 'End' ? entries.length - 1 : undefined;
    if (to === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    entries[to % entries.length]?.focus();
  }
}
