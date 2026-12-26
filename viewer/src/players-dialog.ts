/**
 * The "Players" dialog: the players of this computer (players.ts). A click on a player makes them the driver; the
 * icons on the right of a row rename the player or merge them into another one (their best times and last runs go
 * with them). A name field at the bottom adds a player; a name that is nearly one already there asks "Did you mean …?"
 * first. Escape closes a rename or a merge first, then the dialog; while it is open it takes the key presses, so the
 * game does not act on them.
 */
import { inputHeld } from './input-hold.ts';
import { nearPlayer, type LocalPlayers, type Player } from './players.ts';
import { el } from './race-map.ts';
import { t } from './locale.ts';
import { closeButton, iconButton, titleRow } from './ui-buttons.ts';

export interface PlayersDialogHost {
  players: LocalPlayers;
  /** Merges player `from` into `into`: their results, then the list. */
  merge(from: string, into: string): Promise<void>;
  /** A yes / no question (confirm-dialog.ts); `onNo` runs on no. */
  ask(question: string, onYes: () => void, opts: { yes: string; no: string; onNo?(): void; keepOnDismiss?: boolean; loses?: boolean }): void;
  note(text: string): void;
}

export class PlayersDialog {
  readonly root: HTMLDivElement;
  private readonly box: HTMLDivElement;
  private readonly host: PlayersDialogHost;
  /** The player being renamed, or merged into another. */
  private renaming: string | undefined;
  private merging: string | undefined;
  /** What was typed in the name field (kept across redraws). */
  private typed = '';
  private busy = false;
  private before: HTMLElement | undefined;
  private readonly listening = new AbortController();
  private unsubscribe: (() => void) | undefined;
  /** Called when the dialog opens or closes (the game pauses the pad then). */
  onToggle: ((open: boolean) => void) | undefined;

  constructor(host: PlayersDialogHost) {
    this.host = host;
    this.root = el('div', { className: 'board-dialog players-dialog', hidden: true });
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', t('races.players.title'));
    this.box = el('div', { className: 'board-box players-box' });
    this.root.append(this.box);
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.root.addEventListener('wheel', (e) => e.stopPropagation());
    window.addEventListener('keydown', (e) => this.key(e), { capture: true, signal: this.listening.signal });
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  open(): void {
    if (this.isOpen) return;
    this.before = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    this.renaming = this.merging = undefined;
    this.typed = '';
    this.root.hidden = false;
    this.unsubscribe = this.host.players.subscribe(() => this.render());
    this.onToggle?.(true);
    this.render();
    void this.change(() => this.host.players.load());
    this.box.querySelector<HTMLElement>('.players-add input')?.focus();
  }

  close(): void {
    if (!this.isOpen) return;
    this.root.hidden = true;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.box.replaceChildren();
    this.onToggle?.(false);
    if (this.before?.isConnected) this.before.focus();
    else (document.activeElement as HTMLElement | null)?.blur?.();
    this.before = undefined;
  }

  dispose(): void {
    this.close();
    this.listening.abort();
    this.root.remove();
  }

  private key(e: KeyboardEvent): void {
    if (!this.isOpen || inputHeld(this.root)) return;
    // the game never sees a key while the dialog is open; typing, Tab and Enter keep their use in it
    e.stopImmediatePropagation();
    if (e.key !== 'Escape') return;
    e.preventDefault();
    if (this.renaming || this.merging) {
      this.renaming = this.merging = undefined;
      this.render();
    } else this.close();
  }

  /** Runs a change of the list; on failure says so. */
  private async change(fn: () => Promise<unknown>): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await fn();
    } catch (err) {
      console.error('[players]', err);
      this.host.note(t('races.players.failed', { error: err instanceof Error ? err.message : String(err) }));
    } finally {
      this.busy = false;
      this.render();
    }
  }

  private render(): void {
    if (!this.isOpen) return;
    const players = this.host.players;
    const close = closeButton(t('races.players.closeTip'), () => this.close());
    const list = el('ul', { className: 'players-list' }, ...players.list.map((p) => this.row(p, p.id === players.current.id)));
    const parts: Node[] = [titleRow(t('races.players.title'), close, 'panel-title board-head'), el('p', { className: 'small players-intro', textContent: t('races.players.intro') }), list];
    const from = this.merging && players.list.find((p) => p.id === this.merging);
    if (from) parts.push(this.mergeLine(from, players.list));
    parts.push(this.addLine(players.full));
    this.box.replaceChildren(...parts);
    this.box.querySelector<HTMLElement>('.players-rename input, .players-merge select')?.focus();
  }

  /** A player: their colour and name (a click makes them the driver), the rename and merge icons. */
  private row(p: Player, current: boolean): HTMLLIElement {
    const dot = el('span', { className: 'player-dot' });
    dot.style.background = p.colour;
    if (this.renaming === p.id) {
      const input = el('input', { type: 'text', value: p.name, maxLength: 40, className: 'players-name' });
      input.setAttribute('aria-label', t('races.players.renameTip', { name: p.name }));
      const form = el('form', { className: 'players-rename' }, dot, input);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        this.renaming = undefined;
        void this.change(() => this.host.players.rename(p.id, input.value));
      });
      return el('li', {}, form);
    }
    const tip = current ? t('races.players.drivingTip', { name: p.name }) : t('races.players.chooseTip', { name: p.name });
    const pick = el('button', { type: 'button', className: `players-pick${current ? ' current' : ''}`, title: tip }, dot, el('span', { textContent: p.name }), ...(current ? [el('small', { textContent: t('races.players.driving') })] : []));
    pick.setAttribute('aria-pressed', String(current));
    pick.setAttribute('aria-label', tip);
    pick.addEventListener('click', () => void this.change(() => this.host.players.choose(p.id)));
    const rename = iconButton('edit', t('races.players.renameTip', { name: p.name }), () => {
      this.renaming = p.id;
      this.merging = undefined;
      this.render();
    });
    const merge = iconButton('merge', t('races.players.mergeTip', { name: p.name }), () => {
      this.merging = p.id;
      this.renaming = undefined;
      this.render();
    }, this.host.players.list.length < 2);
    return el('li', { className: 'players-row' }, pick, el('span', { className: 'players-actions' }, rename, merge));
  }

  /** "Merge Anna into [Bob]" and its button; asks once more in words. */
  private mergeLine(from: Player, list: readonly Player[]): HTMLElement {
    const others = list.filter((p) => p.id !== from.id);
    const select = el('select', { className: 'race-select' }, ...others.map((p) => el('option', { value: p.id, textContent: p.name })));
    select.setAttribute('aria-label', t('races.players.mergeInto', { name: from.name }));
    const go = el('button', { type: 'button', textContent: t('races.players.merge') });
    go.addEventListener('click', () => {
      const into = others.find((p) => p.id === select.value);
      if (!into) return;
      this.host.ask(t('races.players.mergeQuestion', { from: from.name, into: into.name }), () => {
        this.merging = undefined;
        void this.change(() => this.host.merge(from.id, into.id));
      }, { yes: t('races.players.merge'), no: t('races.players.keep'), loses: true });
    });
    return el('div', { className: 'players-merge' }, el('span', { textContent: t('races.players.mergeInto', { name: from.name }) }), select, go);
  }

  /** The name field and "Add player". */
  private addLine(full: boolean): HTMLElement {
    const input = el('input', { type: 'text', value: this.typed, maxLength: 40, placeholder: t('races.players.newName'), disabled: full });
    input.setAttribute('aria-label', t('races.players.newName'));
    input.addEventListener('input', () => (this.typed = input.value));
    const add = el('button', { type: 'submit', textContent: t('races.players.add'), disabled: full, title: full ? t('races.players.full') : t('races.players.addTip') });
    const form = el('form', { className: 'players-add' }, input, add);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      this.add(input.value);
    });
    return form;
  }

  /** Adds a player; a name near one already there asks first whether that one was meant. */
  private add(name: string): void {
    if (!name.trim()) return;
    const players = this.host.players;
    const added = () => {
      this.typed = '';
      void this.change(() => players.add(name));
    };
    const near = nearPlayer(name, players.list);
    if (!near) return added();
    this.host.ask(t('races.players.didYouMean', { name: near.name }), () => {
      this.typed = '';
      void this.change(() => players.choose(near.id));
    }, { yes: t('races.players.driveAs', { name: near.name }), no: t('races.players.addAnyway', { name: name.trim() }), onNo: added, keepOnDismiss: true });
  }
}
