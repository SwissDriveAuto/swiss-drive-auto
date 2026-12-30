/**
 * The dialog before the split screen: two places, where each person joins by pressing (split-join.ts), with what they play
 * and their vehicle, and the keys of both halves of the keyboard. A key lights up while it arrives, so two people see
 * whether their keyboard loses keys when both press several. While it is open it takes the key presses.
 */
import { actionShort, actionSpec, keyName, padName, padText, type ActionId, type Bindings } from './bindings.ts';
import { inputHeld } from './input-hold.ts';
import { BUTTON, type PadState } from './gamepad.ts';
import { FLY_BUTTON, HALF_BINDINGS, type KeyHalf } from './input-source.ts';
import { t } from './locale.ts';
import { writePadText } from './pad-picture.ts';
import { PLAYER_LIMITS } from './players.ts';
import { chooseKeys } from './split-chooser.ts';
import { PLAYER_KEY, SplitJoin, type JoinChoices, type SplitPerson } from './split-join.ts';
import { playerLabel } from './split-choice.ts';
import { choiceRows } from './split-rows.ts';
import { closeButton, iconButton, titleRow } from './ui-buttons.ts';

export interface SplitDialogHost {
  /** Who each player is and what they drive, and what they can choose. */
  choices: JoinChoices;
  bindings(): Bindings;
  keyLayout(): ReadonlyMap<string, string> | undefined;
  start(people: readonly [SplitPerson, SplitPerson]): void;
  /** The dialog opened or closed. */
  onToggle(): void;
}

/** The colour of each person, also of their part of the screen. */
export const PERSON_COLOURS = ['#ff6b6b', '#5aa9ff'] as const;

/** The keys of a half in this order (`vehicle-look` stands beside the player, `chooseText`). */
const SHOWN: readonly ActionId[] = ['throttle', 'steer', 'handbrake', 'lean', 'drive-view', 'drive-reset', 'jump-hill', 'hill-strength', 'vehicle', 'drive-map', 'drive'];
/** And what they do in the air, where it is something else: shown on a click, or the dialog would be too long. */
const SHOWN_FLYING: readonly ActionId[] = ['strafe', 'climb', 'look', 'run'];

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...children: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = className;
  e.append(...children);
  return e;
};

/** Fills `e` again when what it shows is another: else a click that is on its way would miss its button. */
function changed(e: HTMLElement, shows: unknown, make: () => Node[]): void {
  const state = JSON.stringify(shows);
  if (e.dataset.state === state) return;
  e.dataset.state = state;
  e.replaceChildren(...make());
}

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

/** What stands in a place while somebody is there. It stays the same while they choose, so that a click on it always arrives, also when it ends the typing of a name. */
interface Form {
  name: HTMLInputElement;
  /** Something was typed in it, also when it is the same name again. */
  edited: boolean;
  /** Opens the list of the other names. */
  more: HTMLButtonElement;
  names: HTMLElement;
  /** Takes the person out. */
  exit: HTMLButtonElement;
  source: HTMLElement;
  rows: HTMLElement;
  hint: HTMLElement;
}

export class SplitDialog {
  readonly root = el('div', 'board-dialog split-dialog');
  private readonly box = el('div', 'board-box split-box');
  private readonly host: SplitDialogHost;
  private join: SplitJoin | undefined;
  private shown = -1;
  private places: HTMLElement[] = [];
  private forms: (Form | undefined)[] = [];
  /** The place whose list of names is open. */
  private listOf: number | undefined;
  private startButton: HTMLButtonElement | undefined;
  /** Below it: who still chooses, or how a gamepad gets to it. */
  private startHint: HTMLElement | undefined;
  /** Somebody typed or chose after the last frame: what was pressed meanwhile does not count. */
  private wasTyping = false;
  private wasChoosing = false;
  /** What is about the keyboard only. */
  private keyboard: HTMLElement | undefined;
  /** The key caps on the page by their code (a key can have two: driving and flying). */
  private readonly caps = new Map<string, HTMLElement[]>();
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
    const buttons = (id: 'vehicle' | 'vehicle-look') => this.host.bindings()[id].pad.flatMap((b) => (/^b\d+$/.test(b) ? [Number(b.slice(1))] : []));
    this.join = new SplitJoin(this.host.choices, padStates(), { vehicle: buttons('vehicle'), look: buttons('vehicle-look') });
    this.shown = -1;
    this.build();
    this.root.hidden = false;
    this.show();
    // (no button has the focus: Enter does nothing until somebody goes to one)
    this.box.focus();
    this.host.onToggle();
  }

  close(): void {
    if (!this.isOpen) return;
    this.root.hidden = true;
    this.join = undefined;
    this.forms = [];
    this.listOf = undefined;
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

  /** The place whose name is being typed; −1: none. */
  private get typing(): number {
    return this.forms.findIndex((f) => f && f.name === document.activeElement);
  }

  /** Per frame: the gamepads, and what changed on the page. `covered`: a host holds the input. */
  update(covered = false): void {
    if (!this.join) return;
    // (nobody starts while somebody types)
    const typing = this.typing >= 0;
    if (covered || typing || this.wasTyping || (this.wasChoosing && this.chooser === undefined)) this.join.rest(padStates());
    else if (this.join.pads(padStates(), performance.now())) return this.start();
    this.wasTyping = typing;
    this.wasChoosing = this.chooser !== undefined;
    this.show();
  }

  /** The place of somebody who still chooses their vehicle or their name. */
  private get chooser(): number | undefined {
    return this.join?.chooser ?? this.listOf;
  }

  /** Only the button "Start" comes here: a click, Enter on it, or A of a gamepad that has moved to it. */
  private start(): void {
    const people = this.join?.chosen;
    if (!people || this.chooser !== undefined) return;
    this.close();
    this.host.start(people);
  }

  private key(e: KeyboardEvent): void {
    if (!this.join || inputHeld(this.root)) return;
    // the game never sees a key while the dialog is open
    e.stopImmediatePropagation();
    const typing = this.typing;
    if (typing >= 0) {
      const { name } = this.forms[typing]!;
      // (Enter of a keyboard that composes letters belongs to the word)
      if (e.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return;
      e.preventDefault();
      if (e.key === 'Escape') {
        name.value = this.host.choices.who(typing)?.name ?? '';
        this.forms[typing]!.edited = false;
      }
      this.typed(typing);
      this.box.focus();
      return;
    }
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (this.listOf === undefined) return this.close();
      this.listOf = undefined;
      this.join.version++;
    } else if (e.key === 'Enter') {
      if (document.activeElement instanceof HTMLButtonElement && this.box.contains(document.activeElement)) return;
      // (it ended the typing of a name, or somebody tries it: only the button itself starts)
      e.preventDefault();
    } else if (this.join.keyDown(e.code)) e.preventDefault();
  }

  private build(): void {
    const layout = this.host.keyLayout();
    this.places = [el('section', 'split-place'), el('section', 'split-place')];
    this.startButton = Object.assign(el('button', 'split-start', t('game.split.start')), { type: 'button' });
    this.startButton.addEventListener('click', () => this.start());
    this.startHint = el('span', 'small split-start-hint');
    this.keyboard = el(
      'div',
      '',
      el('div', 'split-keys', this.half('left'), this.half('right')),
      el('details', 'small', el('summary', '', t('game.split.air')), el('div', 'split-keys', this.keyTable('left', SHOWN_FLYING), this.keyTable('right', SHOWN_FLYING))),
      el('p', 'small', t('game.split.test')),
    );
    this.box.replaceChildren(
      titleRow(t('game.split.title'), closeButton(t('game.split.close'), () => this.close()), 'panel-title board-head'),
      el('p', '', t('game.split.join')),
      el('p', 'small', t('game.split.who', { left: keyName(PLAYER_KEY.left, layout), right: keyName(PLAYER_KEY.right, layout), one: t('game.split.player', { number: 1 }), two: t('game.split.player', { number: 2 }) })),
      el('div', 'split-places', ...this.places),
      this.keyboard,
      el('p', 'small', t('game.split.limits', { button: padName({ type: 'button', index: FLY_BUTTON }) })),
      el('div', 'split-buttons', this.startHint, this.startButton),
    );
  }

  /** The keys of a half, with what they do. */
  private half(half: KeyHalf): HTMLElement {
    return el('div', 'split-half', el('strong', '', t(half === 'left' ? 'game.split.left' : 'game.split.right')), this.keyTable(half, SHOWN));
  }

  private keyTable(half: KeyHalf, shown: readonly ActionId[]): HTMLElement {
    const table = el('table');
    const layout = this.host.keyLayout();
    for (const id of shown) {
      const { keys, neg } = HALF_BINDINGS[half][id];
      const row = table.insertRow();
      const order = actionSpec(id).leftFirst ? [...neg, ...keys] : [...keys, ...neg];
      row.insertCell().append(
        ...order.map((code) => {
          const cap = el('kbd', '', keyName(code, layout));
          this.caps.set(code, [...(this.caps.get(code) ?? []), cap]);
          return cap;
        }),
      );
      row.insertCell().append(id === 'drive' ? t('game.split.fly') : id === 'run' ? t('game.split.faster') : actionShort(actionSpec(id)));
    }
    return table;
  }

  private show(): void {
    const { join } = this;
    if (!join || join.version === this.shown) return;
    this.shown = join.version;
    for (const [code, caps] of this.caps) for (const cap of caps) cap.className = join.down.has(code) ? 'down' : join.arrived.has(code) ? 'arrived' : '';
    this.places.forEach((place, i) => {
      const person = join.people[i];
      const number = i + 1;
      place.style.borderColor = person ? PERSON_COLOURS[i]! : '';
      place.classList.toggle('empty', !person);
      if (!person) {
        this.forms[i] = undefined;
        if (this.listOf === i) this.listOf = undefined;
        place.replaceChildren(el('strong', '', t('game.split.player', { number })), el('span', 'split-press', t('game.split.empty')));
        return;
      }
      const form = (this.forms[i] ??= this.form(join, place, i));
      const { choices } = this.host;
      const own = choices.who(i);
      if (this.typing !== i) form.name.value = own?.name ?? '';
      const leave = t('game.split.leave', { name: playerLabel(choices, i) });
      form.exit.title = leave;
      form.exit.setAttribute('aria-label', leave);
      form.more.hidden = !choices.names.length;
      form.more.setAttribute('aria-expanded', String(this.listOf === i));
      const others = [...choices.names, undefined].filter((n) => n?.id !== own?.id);
      form.names.hidden = this.listOf !== i || !choices.names.length;
      changed(form.names, others, () => others.map((n) => this.button('split-name', n?.name ?? t('game.split.player', { number }), () => ((this.listOf = undefined), join.take(i, n?.id)))));
      form.source.textContent = this.sourceName(join.chosen?.[i] ?? person);
      const row = join.choosing[i]?.row;
      const rows = choices.rows(i);
      changed(form.rows, [rows, row], () => [choiceRows(rows, row, (id) => (this.typed(i), join.change(i, id), this.show()))]);
      const hint = this.chooseText(person, !!row);
      if (form.hint.textContent !== hint) writePadText(form.hint, hint);
    });
    // (two gamepads need no keys, and the dialog is short)
    this.keyboard!.hidden = !!join.chosen?.every(({ source }) => source.kind === 'pad');
    const { chooser } = this;
    this.startButton!.disabled = !join.ready || chooser !== undefined;
    // (the golden mark: A presses it)
    this.startButton!.classList.toggle('chosen', join.atStart.size > 0);
    const pad = (index: number) => padName({ type: 'button', index });
    this.startHint!.textContent = !join.ready
      ? ''
      : chooser !== undefined
        ? t('game.split.stillChoosing', { name: playerLabel(this.host.choices, chooser) })
        : join.upToStart && join.people.some((p) => p?.source.kind === 'pad')
          ? t('game.split.startPad', { up: pad(BUTTON.up), start: t('game.split.start'), button: pad(BUTTON.south) })
          : '';
  }

  /** Which button or key opens the choice of the vehicle, or what it does while it is open. */
  private chooseText({ source }: SplitPerson, open: boolean): string {
    const keys = source.kind === 'keys' && source.half !== 'all' ? HALF_BINDINGS[source.half] : undefined;
    const layout = this.host.keyLayout();
    if (open) return t('game.split.chooseKeys', chooseKeys(keys, layout));
    const key = keys ? keyName(keys['vehicle-look'].keys[0]!, layout) : padText(this.host.bindings(), 'vehicle-look');
    const choose = key && t('game.split.choose', { key });
    // (the keys stand in a table below, the buttons nowhere)
    const hill = source.kind === 'pad' && padText(this.host.bindings(), 'jump-hill');
    const strength = source.kind === 'pad' && padText(this.host.bindings(), 'hill-strength');
    return [choose, hill && t('game.drive.hint.hill', { keys: hill }), strength && t('game.drive.hint.hillStrength', { keys: strength })].filter(Boolean).join(' · ');
  }

  /** What somebody in place `i` can change. */
  private form(join: SplitJoin, place: HTMLElement, i: number): Form {
    const number = i + 1;
    const name = Object.assign(el('input', 'split-name-field'), { type: 'text', maxLength: PLAYER_LIMITS.name, placeholder: t('game.split.player', { number }), title: t('game.split.nameTip'), autocomplete: 'off', spellcheck: false });
    name.setAttribute('aria-label', t('game.split.nameTip'));
    name.addEventListener('input', () => (form.edited = true));
    name.addEventListener('change', () => this.typed(i));
    // (the same name again is no change for the browser)
    name.addEventListener('blur', () => form.edited && this.typed(i));
    const more = this.button('split-more', '▾', () => ((this.listOf = this.listOf === i ? undefined : i), join.version++));
    more.title = t('game.split.names');
    more.setAttribute('aria-label', more.title);
    const exit = iconButton('exit', '', () => (join.remove(i), this.show()));
    const form: Form = { name, edited: false, more, exit, names: el('div', 'split-names'), source: el('span'), rows: el('div'), hint: el('span', 'small') };
    place.replaceChildren(
      el('div', 'split-person', name, more, exit),
      form.names,
      form.source,
      form.rows,
      form.hint,
    );
    return form;
  }

  /** A button of the names: a click keeps the focus where it is, and what was typed counts first. */
  private button(className: string, text: string, onClick: () => void): HTMLButtonElement {
    const b = Object.assign(el('button', className, text), { type: 'button' as const, tabIndex: -1 });
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => {
      if (this.typing >= 0) {
        this.typed(this.typing);
        this.box.focus();
      }
      onClick();
      this.show();
    });
    return b;
  }

  /** The name in the field of place `i` is what the person typed; one that cannot be a name goes again. */
  private typed(i: number): void {
    const { join } = this;
    const form = this.forms[i];
    if (!join || !form) return;
    const own = this.host.choices.who(i)?.name ?? '';
    if (form.edited || form.name.value !== own) join.type(i, form.name.value);
    form.edited = false;
    form.name.value = this.host.choices.who(i)?.name ?? '';
    this.show();
  }

  private sourceName({ source }: SplitPerson): string {
    if (source.kind === 'pad') return source.id.replace(/\s*\(.*$/, '') || t('game.pad.fallbackName');
    if (source.kind === 'keys' && source.half !== 'all') return t(source.half === 'left' ? 'game.split.left' : 'game.split.right');
    return t('game.split.keyboard');
  }
}
