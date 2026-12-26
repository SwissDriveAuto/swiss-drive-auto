/**
 * The box after a race on the split screen: the order, the times and the gaps, and what comes next; or the list of the
 * races that everybody can start. The keyboard and every gamepad work in it: anybody can press "Again".
 */
import { BoxChoice, chooseLetters, pressName } from './box-choice.ts';
import { inputHeld } from './input-hold.ts';
import { t } from './locale.ts';
import { formatRaceTime } from './race-model.ts';
import type { ResultLine } from './race-together.ts';
import { formatDistance } from './route.ts';
import { closeButton, titleRow } from './ui-buttons.ts';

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

/** A gap as it is written: with thousandths when the hundredths would say that there is none. */
export const gapText = (seconds: number): string => (seconds !== 0 && Math.abs(seconds) < 0.005 ? `${seconds < 0 ? '−' : '+'}${Math.abs(seconds).toFixed(3)}` : formatRaceTime(seconds, true));

export class SplitResult {
  readonly root = el('div', 'board-dialog split-result');
  private readonly box = el('div', 'board-box split-result-box');
  private readonly host: SplitResultHost;
  private readonly listening = new AbortController();
  private readonly hint = el('p', 'small split-result-hint');
  private buttons: HTMLButtonElement[] = [];
  private readonly choice = new BoxChoice({ deaf: 800, round: true });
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
    this.buttons = choices.map(([label, run, more]) => {
      const b = el('button', '', el('span', '', label), ...(more ? [el('small', '', more)] : []));
      b.type = 'button';
      b.addEventListener('click', () => {
        this.close();
        run();
      });
      return b;
    });
    this.root.setAttribute('aria-label', title);
    this.box.replaceChildren(titleRow(title, closeButton(t('races.together.close'), () => this.leave()), 'panel-title board-head'), ...content, el('div', className, ...this.buttons), this.hint);
    this.root.hidden = false;
    // (a list that follows the result keeps what was held)
    if (fresh) {
      this.choice.open();
      this.host.onToggle();
    }
    this.showHint();
    this.choice.show(this.buttons, fresh || className === 'split-races' ? 0 : undefined);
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

  /** How the box works, for the gamepads that are connected. */
  private showHint(): void {
    const button = pressName();
    const lines = [...(button ? [t('races.together.howPad', { button })] : []), t('races.together.howKeys', { letters: chooseLetters(this.host.keyLayout()) })];
    const text = this.buttons.length ? lines.join('\n') : '';
    if (this.hint.textContent !== text) this.hint.textContent = text;
  }

  /** Per frame: every gamepad. `covered`: a question over the box has them. */
  update(covered = false): void {
    if (!this.isOpen) return;
    this.showHint();
    const pressed = this.choice.update(covered);
    if (pressed === 'press' || pressed === 'start') this.choice.press();
    else if (pressed === 'back') this.leave();
  }

  private key(e: KeyboardEvent): void {
    if (!this.isOpen || inputHeld(this.root)) return;
    // the game never sees a key while the box is open
    e.stopImmediatePropagation();
    if (e.ctrlKey || e.altKey || e.metaKey || e.code === 'Tab') return;
    e.preventDefault();
    if (e.key === 'Escape') return this.leave();
    if (this.choice.deaf || this.choice.key(e) || e.repeat) return;
    if (e.key === 'Enter' || e.key === ' ') {
      const { activeElement } = document;
      // (the × can have the focus)
      if (activeElement instanceof HTMLButtonElement && this.box.contains(activeElement)) activeElement.click();
      else this.choice.press();
    }
  }
}

/** The places in words, from the first one. */
export const PLACES = ['races.together.place1', 'races.together.place2', 'races.together.place3', 'races.together.place4'] as const;
