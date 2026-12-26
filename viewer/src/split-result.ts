/**
 * The box after a race on the split screen: the order, the times and the gaps, and what comes next; or the list of the
 * races that everybody can start. The keyboard and every gamepad work in it: anybody can press "Again".
 */
import { buttonName, keyName } from './bindings.ts';
import { BUTTON, buttonsDown, type PadState } from './gamepad.ts';
import { inputHeld } from './input-hold.ts';
import { t } from './locale.ts';
import { formatRaceTime } from './race-model.ts';
import type { ResultLine } from './race-together.ts';
import { formatDistance } from './route.ts';
import { TWIN_MS } from './split-join.ts';
import { closeButton, titleRow } from './ui-buttons.ts';

/** What was pressed for driving does not press a button here: nothing counts for this long, ms. */
const DEAF_MS = 800;
/** A stick is pushed from `on`, and let go below `off`: near one limit it would count twice. */
const STICK = { on: 0.6, off: 0.35 };
/** In a list, a direction that stays down goes on: after this long, and then this often, ms. */
const REPEAT = { first: 500, next: 250 };
/** The keys that choose: the way they go through the buttons. */
const KEYS: Readonly<Record<string, 1 | -1>> = { KeyW: -1, KeyA: -1, KeyS: 1, KeyD: 1, ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 };

/** Somebody at the finish. */
export interface ResultPerson {
  name: string;
  /** The colour of their part of the screen. */
  colour: string;
  /** The time that was saved as their new best one. */
  newBest?: number;
}

export interface RaceChoice {
  id: string;
  name: string;
  length: number;
  /** From the first person to the start, m. */
  away: number;
}

export interface SplitResultHost {
  again(): void;
  /** "Another race" was pressed, or a race of the list was chosen. */
  another(): void;
  choose(id: string): void;
  /** Closed without a choice. */
  closed(): void;
  /** The box opened or closed. */
  onToggle(): void;
  /** What is printed on the keys, when the browser knows it. */
  keyLayout(): ReadonlyMap<string, string> | undefined;
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', ...children: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = className;
  e.append(...children);
  return e;
};

type Pad = PadState & { id?: string };
type Way = 1 | -1 | 0;

const readPads = (): readonly (Pad | null)[] => {
  try {
    return (navigator.getGamepads?.() ?? []) as readonly (Pad | null)[];
  } catch {
    return []; // blocked by a permissions policy: no pad
  }
};

/** Where the D-pad or the left stick of a gamepad points: to the next button (right, down) or to the one before. */
function wayOf({ buttons, axes }: PadState, before: Way): Way {
  const down = (...list: number[]) => list.some((b) => buttons[b]?.pressed);
  if (down(BUTTON.right, BUTTON.down)) return 1;
  if (down(BUTTON.left, BUTTON.up)) return -1;
  const [x, y] = [axes[0] ?? 0, axes[1] ?? 0];
  const push = Math.abs(x) > Math.abs(y) ? x : y;
  return Math.abs(push) < (before ? STICK.off : STICK.on) ? 0 : push > 0 ? 1 : -1;
}

/** A gap as it is written: with thousandths when the hundredths would say that there is none. */
export const gapText = (seconds: number): string => (seconds !== 0 && Math.abs(seconds) < 0.005 ? `${seconds < 0 ? '−' : '+'}${Math.abs(seconds).toFixed(3)}` : formatRaceTime(seconds, true));

export class SplitResult {
  readonly root = el('div', 'board-dialog split-result');
  private readonly box = el('div', 'board-box split-result-box');
  private readonly host: SplitResultHost;
  private readonly listening = new AbortController();
  private readonly hint = el('p', 'small split-result-hint');
  private buttons: HTMLButtonElement[] = [];
  /** The button that a press takes. It has a mark of its own: the browser shows the focus only after a key, and a click beside it takes the focus away. */
  private selected = 0;
  /** A list: a direction that stays down goes on. */
  private repeats = false;
  private openedAt = 0;
  /** The buttons that are down on each gamepad. */
  private held = new Map<number, number[]>();
  /** Where each gamepad points, and when that acts again. */
  private ways = new Map<number, { way: Way; again: number }>();
  private last = { way: 0 as Way, pad: -1, at: -Infinity };
  private shown = '';

  constructor(host: SplitResultHost) {
    this.host = host;
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.append(this.box);
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    this.root.addEventListener('wheel', (e) => e.stopPropagation());
    window.addEventListener('keydown', (e) => this.key(e), { capture: true, signal: this.listening.signal });
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  /** Shows the result, or follows it while it is open: a new best time is known only when it is saved. */
  showResult(race: string, lines: readonly ResultLine[], people: readonly ResultPerson[]): void {
    const shown = JSON.stringify([race, lines, people]);
    if (this.isOpen && shown === this.shown) return;
    this.shown = shown;
    const winner = lines[0]!;
    const tie = lines.filter((l) => l.place === 1).length > 1;
    const table = el('table', 'split-result-table');
    for (const l of lines) {
      const { name, colour, newBest } = people[l.racer]!;
      const row = table.insertRow();
      const who = el('span', 'split-result-name', name);
      who.style.borderColor = colour;
      row.insertCell().append(l.place === undefined ? '–' : t(PLACES[l.place - 1]!));
      row.insertCell().append(who, ...(newBest === undefined ? [] : [el('small', 'split-result-best', t('races.together.newBest', { time: formatRaceTime(newBest) }))]));
      row.insertCell().append(l.time === undefined ? t('races.together.noFinish') : formatRaceTime(l.time));
      row.insertCell().append(l.gap ? t('races.together.gap', { gap: gapText(l.gap) }) : '');
    }
    const gates = Math.max(...lines.map((l) => l.gates.length)) - 1;
    const ran = [...lines].sort((a, b) => a.racer - b.racer);
    const at = el('table', 'split-result-gates');
    if (gates > 0) {
      const head = at.createTHead().insertRow();
      head.append(el('th'), ...ran.map((l) => el('th', '', people[l.racer]!.name)));
      const body = at.createTBody();
      for (let gate = 0; gate < gates; gate++) {
        const row = body.insertRow();
        row.insertCell().append(t('races.together.checkpoint', { n: gate + 1 }));
        for (const l of ran) {
          const gap = l.gates[gate];
          row.insertCell().append(gap === undefined ? '–' : gap ? t('races.together.gap', { gap: gapText(gap) }) : '✓');
        }
      }
    }
    this.open(
      t('races.together.result', { name: race }),
      [
        ...(winner.place === undefined ? [] : [el('p', 'split-result-winner', tie ? t('races.together.tie') : t('races.together.wins', { name: people[winner.racer]!.name }))]),
        table,
        ...(gates > 0 ? [el('div', 'split-result-scroll', at)] : []),
        ...(people.some((p) => p.newBest !== undefined) ? [el('p', 'small', t('races.together.bestRule'))] : []),
      ],
      [
        [t('races.together.again'), () => this.host.again()],
        [t('races.together.another'), () => this.host.another()],
      ],
      'split-buttons',
    );
  }

  /** The races that can start, the nearest one first. */
  showRaces(races: readonly RaceChoice[]): void {
    this.shown = '';
    this.open(
      t('races.together.choose'),
      races.length ? [] : [el('p', '', t('races.together.none'))],
      races.map((r) => [r.name, () => this.host.choose(r.id), t('races.together.choice', { length: formatDistance(r.length), away: formatDistance(r.away) })]),
      'split-races',
    );
  }

  private open(title: string, content: Node[], choices: [string, () => void, string?][], className: string): void {
    const fresh = !this.isOpen;
    this.repeats = className === 'split-races';
    this.buttons = choices.map(([label, run, more], i) => {
      const b = el('button', '', el('span', '', label), ...(more ? [el('small', '', more)] : []));
      b.type = 'button';
      b.addEventListener('click', () => {
        this.close();
        run();
      });
      b.addEventListener('focus', () => this.select(i));
      return b;
    });
    this.root.setAttribute('aria-label', title);
    this.box.replaceChildren(titleRow(title, closeButton(t('races.together.close'), () => this.leave()), 'panel-title board-head'), ...content, el('div', className, ...this.buttons), this.hint);
    this.root.hidden = false;
    // (a list that follows the result keeps what was held)
    if (fresh) {
      this.openedAt = performance.now();
      this.ways.clear();
      this.look();
      this.point();
      this.host.onToggle();
    }
    this.showHint();
    this.choose(fresh || this.repeats ? 0 : this.selected);
  }

  /** Closes the box; what comes next is the caller's. */
  close(): void {
    if (!this.isOpen) return;
    this.root.hidden = true;
    this.buttons = [];
    this.box.replaceChildren();
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.host.onToggle();
  }

  private leave(): void {
    this.close();
    this.host.closed();
  }

  dispose(): void {
    this.listening.abort();
    this.root.remove();
  }

  private select(i: number): void {
    this.selected = i;
    this.buttons.forEach((b, j) => b.classList.toggle('selected', j === i));
  }

  private choose(i: number): void {
    this.select(i);
    this.buttons[i]?.focus();
    this.buttons[i]?.scrollIntoView({ block: 'nearest' });
  }

  private move(by: number): void {
    const n = this.buttons.length;
    if (n) this.choose((this.selected + by + n) % n);
  }

  /** How the box works, for the gamepads that are connected. */
  private showHint(): void {
    const presses = new Set(readPads().flatMap((p) => (p?.connected ? [buttonName(BUTTON.south, /054c|playstation|dualshock|dualsense/i.test(p.id ?? ''))] : [])));
    const letters = ['KeyW', 'KeyA', 'KeyS', 'KeyD'].map((code) => keyName(code, this.host.keyLayout())).join(' ');
    const lines = [...(presses.size ? [t('races.together.howPad', { button: [...presses].join(' / ') })] : []), t('races.together.howKeys', { letters })];
    const text = this.buttons.length ? lines.join('\n') : '';
    if (this.hint.textContent !== text) this.hint.textContent = text;
  }

  /** Takes over what is down on the gamepads; returns what was pressed since the last time, on any of them. */
  private look(): number[] {
    const before = this.held;
    this.held = new Map(readPads().flatMap((p, i) => (p?.connected ? [[i, buttonsDown(p)] as const] : [])));
    return [...this.held].flatMap(([i, down]) => down.filter((b) => !before.get(i)?.includes(b)));
  }

  /** Takes over where the gamepads point; returns the step of this frame: one for each push, whoever it is. */
  private point(): Way {
    const now = performance.now();
    let step: Way = 0;
    const ways = new Map<number, { way: Way; again: number }>();
    readPads().forEach((p, i) => {
      if (!p?.connected) return;
      const before = this.ways.get(i);
      const way = wayOf(p, before?.way ?? 0);
      const fresh = way !== before?.way;
      // (what is down when the box opens does nothing until it is let go)
      let again = fresh ? (before ? now + REPEAT.first : Infinity) : before.again;
      const goesOn = !fresh && this.repeats && now >= again;
      if (goesOn) again = now + REPEAT.next;
      ways.set(i, { way, again });
      if (!way || !before || !(fresh || goesOn) || step) return;
      // (one gamepad that the browser shows twice would go on by two)
      if (this.last.pad !== i && this.last.way === way && now - this.last.at < TWIN_MS) return;
      this.last = { way, pad: i, at: now };
      step = way;
    });
    this.ways = ways;
    return step;
  }

  private get deaf(): boolean {
    return performance.now() - this.openedAt < DEAF_MS;
  }

  /** Per frame: every gamepad. `covered`: a question over the box has them. */
  update(covered = false): void {
    if (!this.isOpen) return;
    this.showHint();
    const pressed = this.look();
    const step = this.point();
    if (covered || this.deaf) return;
    for (const b of pressed) {
      if (b === BUTTON.south || b === BUTTON.start) return this.buttons[this.selected]?.click();
      if (b === BUTTON.east) return this.leave();
    }
    if (step) this.move(step);
  }

  private key(e: KeyboardEvent): void {
    if (!this.isOpen || inputHeld(this.root)) return;
    // the game never sees a key while the box is open
    e.stopImmediatePropagation();
    if (e.ctrlKey || e.altKey || e.metaKey || e.code === 'Tab') return;
    e.preventDefault();
    if (e.key === 'Escape') return this.leave();
    if (this.deaf) return;
    const way = KEYS[e.code];
    if (way) {
      const now = performance.now();
      if (e.repeat && !(this.repeats && now - this.last.at >= REPEAT.next)) return;
      this.last = { way, pad: -1, at: now };
      return this.move(way);
    }
    if (e.repeat) return;
    if (e.key === 'Enter' || e.key === ' ') {
      const { activeElement } = document;
      // (the × can have the focus)
      if (activeElement instanceof HTMLButtonElement && this.box.contains(activeElement)) activeElement.click();
      else this.buttons[this.selected]?.click();
    }
  }
}

/** The places in words, from the first one. */
export const PLACES = ['races.together.place1', 'races.together.place2', 'races.together.place3', 'races.together.place4'] as const;
