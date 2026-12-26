/**
 * The dialog before the split screen: two places, where each person joins by pressing (split-join.ts), with what they play
 * and their vehicle, and the keys of both halves of the keyboard. A key lights up while it arrives, so two people see
 * whether their keyboard loses keys when both press several. While it is open it takes the key presses.
 */
import { actionShort, actionSpec, keyName, type ActionId, type Bindings } from './bindings.ts';
import { inputHeld } from './input-hold.ts';
import type { PadState } from './gamepad.ts';
import { HALF_BINDINGS, type KeyHalf } from './input-source.ts';
import { t, type EngineKey } from './locale.ts';
import type { Player } from './players.ts';
import { PLAYER_KEY, SplitJoin, type SplitPerson } from './split-join.ts';
import { closeButton, iconButton, titleRow } from './ui-buttons.ts';
import type { VehicleKind } from './vehicle.ts';

export interface SplitDialogHost {
  /** The vehicle that everybody has at first. */
  vehicle(): VehicleKind;
  bindings(): Bindings;
  keyLayout(): ReadonlyMap<string, string> | undefined;
  /** The players of this computer, the one who drives now first; undefined: the game has none, and nobody is asked who they are. */
  players(): readonly Player[] | undefined;
  start(people: readonly [SplitPerson, SplitPerson]): void;
  /** The dialog opened or closed. */
  onToggle(): void;
}

/** The colour of each person, also of their part of the screen. */
export const PERSON_COLOURS = ['#ff6b6b', '#5aa9ff'] as const;

export const VEHICLE_NAMES = { car: 'settings.option.vehicle.choice.car', bike: 'settings.option.vehicle.choice.motorbike', kart: 'settings.option.vehicle.choice.kart' } as const satisfies Record<VehicleKind, EngineKey>;

/** The keys of a half in this order. */
const SHOWN: readonly ActionId[] = ['throttle', 'steer', 'handbrake', 'lean', 'drive-view', 'drive-reset', 'vehicle'];

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...children: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = className;
  e.append(...children);
  return e;
};

const gamepads = (): readonly (Gamepad | null)[] => {
  try {
    return navigator.getGamepads?.() ?? [];
  } catch {
    return []; // blocked by a permissions policy: no pad
  }
};
const padStates = () => gamepads() as readonly ((PadState & { id?: string }) | null)[];

/** Whether a gamepad is connected. */
export const hasGamepad = (): boolean => gamepads().some((p) => p?.connected);

export class SplitDialog {
  readonly root = el('div', 'board-dialog split-dialog');
  private readonly box = el('div', 'board-box split-box');
  private readonly host: SplitDialogHost;
  private join: SplitJoin | undefined;
  private shown = -1;
  private places: HTMLElement[] = [];
  private startButton: HTMLButtonElement | undefined;
  /** The key caps on the page by their code. */
  private readonly caps = new Map<string, HTMLElement>();
  private readonly listening = new AbortController();

  constructor(host: SplitDialogHost) {
    this.host = host;
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', t('game.split.title'));
    this.box.tabIndex = -1;
    this.root.append(this.box);
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.root.addEventListener('wheel', (e) => e.stopPropagation());
    const { signal } = this.listening;
    window.addEventListener('keydown', (e) => this.key(e), { capture: true, signal });
    // (releases reach the game too, so nothing stays held there)
    window.addEventListener('keyup', (e) => this.join?.keyUp(e.code), { capture: true, signal });
    window.addEventListener('blur', () => this.join?.releaseKeys(), { signal });
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  open(): void {
    if (this.isOpen) return;
    const buttons = this.host.bindings().vehicle.pad.flatMap((b) => (/^b\d+$/.test(b) ? [Number(b.slice(1))] : []));
    this.join = new SplitJoin(this.host.vehicle(), padStates(), buttons, this.host.players());
    this.shown = -1;
    this.build();
    this.root.hidden = false;
    this.show();
    // (no button has the focus: Enter starts)
    this.box.focus();
    this.host.onToggle();
  }

  close(): void {
    if (!this.isOpen) return;
    this.root.hidden = true;
    this.join = undefined;
    this.caps.clear();
    this.box.replaceChildren();
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.host.onToggle();
  }

  dispose(): void {
    this.close();
    this.listening.abort();
    this.root.remove();
  }

  /** Per frame: the gamepads, and what changed on the page. `covered`: a host holds the input. */
  update(covered = false): void {
    if (!this.join) return;
    if (covered) this.join.look(padStates());
    else if (this.join.pads(padStates(), performance.now())) return this.start();
    this.show();
  }

  private start(): void {
    const people = this.join?.chosen;
    if (!people) return;
    this.close();
    this.host.start(people);
  }

  private key(e: KeyboardEvent): void {
    if (!this.join || inputHeld(this.root)) return;
    // the game never sees a key while the dialog is open
    e.stopImmediatePropagation();
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      this.close();
    } else if (e.key === 'Enter') {
      if (document.activeElement instanceof HTMLButtonElement && this.box.contains(document.activeElement)) return;
      e.preventDefault();
      if (!e.repeat) this.start();
    } else if (this.join.keyDown(e.code)) e.preventDefault();
  }

  private build(): void {
    const layout = this.host.keyLayout();
    this.places = [el('section', 'split-place'), el('section', 'split-place')];
    this.startButton = Object.assign(el('button', 'split-start', t('game.split.start')), { type: 'button' });
    this.startButton.addEventListener('click', () => this.start());
    this.box.replaceChildren(
      titleRow(t('game.split.title'), closeButton(t('game.split.close'), () => this.close()), 'panel-title board-head'),
      el('p', '', t('game.split.join')),
      ...(this.host.players() ? [el('p', 'small', t('game.split.who', { left: keyName(PLAYER_KEY.left, layout), right: keyName(PLAYER_KEY.right, layout) }))] : []),
      el('div', 'split-places', ...this.places),
      el('div', 'split-keys', this.half('left'), this.half('right')),
      el('p', 'small', t('game.split.test')),
      el('p', 'small', t('game.split.limits')),
      el('div', 'split-buttons', this.startButton),
    );
  }

  /** The keys of a half, with what they do. */
  private half(half: KeyHalf): HTMLElement {
    const table = el('table');
    const layout = this.host.keyLayout();
    for (const id of SHOWN) {
      const { keys, neg } = HALF_BINDINGS[half][id];
      const row = table.insertRow();
      const order = actionSpec(id).leftFirst ? [...neg, ...keys] : [...keys, ...neg];
      row.insertCell().append(
        ...order.map((code) => {
          const cap = el('kbd', '', keyName(code, layout));
          this.caps.set(code, cap);
          return cap;
        }),
      );
      row.insertCell().append(actionShort(actionSpec(id)));
    }
    return el('div', 'split-half', el('strong', '', t(half === 'left' ? 'game.split.left' : 'game.split.right')), table);
  }

  private show(): void {
    const { join } = this;
    if (!join || join.version === this.shown) return;
    this.shown = join.version;
    for (const [code, cap] of this.caps) cap.className = join.down.has(code) ? 'down' : join.arrived.has(code) ? 'arrived' : '';
    this.places.forEach((place, i) => {
      const person = join.people[i];
      // (nothing new here: a button keeps the focus)
      const state = JSON.stringify([person, join.chosen?.[i]]);
      if (place.dataset.state === state) return;
      place.dataset.state = state;
      const number = i + 1;
      place.style.borderColor = person ? PERSON_COLOURS[i]! : '';
      place.classList.toggle('empty', !person);
      const name = el('strong', '', t('game.split.player', { number }));
      const players = this.host.players();
      place.replaceChildren(
        ...(person
          ? [
              el('div', 'split-person', name, iconButton('exit', t('game.split.leave', { number }), () => (join.remove(i), this.show()))),
              ...(players ? [this.playerButton(join, i, person.player)] : []),
              el('span', '', this.sourceName(join.chosen?.[i] ?? person)),
              el('div', 'split-person', el('span', '', t(VEHICLE_NAMES[person.vehicle])), iconButton(person.vehicle === 'bike' ? 'bike' : 'car', t('game.split.vehicle'), () => (join.changeVehicle(i), this.show()))),
            ]
          : [name, el('span', 'split-press', t('game.split.empty'))]),
      );
    });
    this.startButton!.disabled = !join.ready;
  }

  /** Who the person is; a click takes the next name. */
  private playerButton(join: SplitJoin, place: number, player: Player | undefined): HTMLButtonElement {
    const dot = el('span', 'player-dot');
    dot.style.background = player?.colour ?? '';
    const b = el('button', 'split-who', dot, el('span', '', player?.name ?? t('game.split.guest')));
    b.type = 'button';
    b.title = player ? t('game.split.whoTip') : t('game.split.guestTip');
    b.addEventListener('click', () => (join.changePlayer(place), this.show()));
    return b;
  }

  private sourceName({ source }: SplitPerson): string {
    if (source.kind === 'pad') return source.id.replace(/\s*\(.*$/, '') || t('game.pad.fallbackName');
    if (source.kind === 'keys' && source.half !== 'all') return t(source.half === 'left' ? 'game.split.left' : 'game.split.right');
    return t('game.split.keyboard');
  }
}
