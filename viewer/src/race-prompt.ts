/**
 * The start panel of a race (spec §12, "Races"): shown in the lower middle
 * of the screen when the player is near a race's start, in a vehicle, on
 * foot or flying. It names the race, its kind, laps and length and the best
 * time with the vehicle in use, and offers one action as a button with its
 * key cap and pad glyph (clickable too): start, get in and start, or the
 * remedy when the race cannot start as it is (close the editor, save the
 * draft, edit it), with the reason in words. `startPrompt` decides (pure,
 * tested); `RacePromptPanel` draws it.
 */
import { formatRaceTime, type RaceKind } from './race-model.ts';
import { formatDistance } from './route.ts';
import type { VehicleKind } from './vehicle.ts';

/** The panel shows within this of a start (horizontally), m. */
export const PROMPT_REACH = 25;
/** … and within this height above or below it (flying), m. */
export const PROMPT_HEIGHT = 60;

export type PromptState = 'ready' | 'get-in' | 'editor' | 'unsaved' | 'not-drivable' | 'no-roads';
export type PromptActionId = 'start' | 'get-in-start' | 'close-editor-start' | 'save-start' | 'edit';

export interface PromptInput {
  name: string;
  kind: RaceKind;
  laps: number;
  /** Why the saved race cannot be driven ('' when it can, see race-model.ts `playable`). */
  problem: string;
  /** The race is open in the editor: whether it has unsaved changes and why the edited version cannot be driven. */
  editing?: { dirty: boolean; problem: string };
  /** A draft newer than the saved race (the editor was closed without saving): why it cannot be driven. */
  draft?: { problem: string };
  /** How the player moves now. */
  moving: 'drive' | 'walk' | 'fly';
  /** Driving is possible in this package (it has roads). */
  canDrive: boolean;
  vehicle: VehicleKind;
  /** The trees stand now (false: the best time is the one without trees). */
  trees?: boolean;
  /** Best time with that vehicle, with or without trees as `trees` says, s. */
  best?: number;
  /** Length of the race (all laps), m. */
  length?: number;
}

export interface Prompt {
  state: PromptState;
  title: string;
  /** Kind, laps, length and best time. */
  facts: string;
  /** Why it cannot start as it is, or a remark ('' when none). */
  reason: string;
  action?: { id: PromptActionId; label: string };
}

const VEHICLE_WORD: Record<VehicleKind, string> = { car: 'car', bike: 'motorbike' };

/** What the start panel says and offers (see the module comment). */
export function startPrompt(i: PromptInput): Prompt {
  const kind = i.kind === 'circuit' ? `Circuit · ${i.laps} ${i.laps === 1 ? 'lap' : 'laps'}` : 'Sprint';
  const what = `${VEHICLE_WORD[i.vehicle]}${i.trees === false ? ' without trees' : ''}`;
  const best = i.best !== undefined ? `best ${what} ${formatRaceTime(i.best)}` : `no best time with the ${what} yet`;
  const facts = [kind, i.length !== undefined && i.length > 0 ? formatDistance(i.length) : '', best].filter(Boolean).join(' · ');
  const base = { title: i.name, facts };
  if (!i.canDrive) return { ...base, state: 'no-roads', reason: 'Races need roads to drive on: this package has none' };
  if (i.editing) {
    if (i.editing.problem) return { ...base, state: 'editor', reason: `Still open in the editor, and not drivable yet: ${i.editing.problem}` };
    if (i.editing.dirty) return { ...base, state: 'editor', reason: 'Still open in the editor, with unsaved changes: save and close it, or use Test drive', action: { id: 'save-start', label: 'Save, close editor and start' } };
    return { ...base, state: 'editor', reason: 'Still open in the editor: close the editor or use Test drive', action: { id: 'close-editor-start', label: 'Close editor and start' } };
  }
  if (i.draft && i.problem) {
    if (i.draft.problem) return { ...base, state: 'not-drivable', reason: `Not drivable: ${i.draft.problem} (in the unsaved draft)`, action: { id: 'edit', label: 'Edit on the map' } };
    return { ...base, state: 'unsaved', reason: 'Unsaved: its start and gates are only in a draft', action: { id: 'save-start', label: 'Save and start' } };
  }
  if (i.problem) return { ...base, state: 'not-drivable', reason: `Not drivable: ${i.problem}`, action: { id: 'edit', label: 'Edit on the map' } };
  const remark = i.draft ? 'Unsaved changes in a draft are not driven: the saved race is' : '';
  if (i.moving === 'drive') return { ...base, state: 'ready', reason: remark, action: { id: 'start', label: 'Start' } };
  return { ...base, state: 'get-in', reason: remark, action: { id: 'get-in-start', label: `Get in and start (${VEHICLE_WORD[i.vehicle]})` } };
}

// ---------------------------------------------------------------- the panel

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};

/** The start panel (`#race-prompt`): redrawn only when what it shows changes. */
export class RacePromptPanel {
  readonly root: HTMLElement;
  private shown = '';
  /** Called when the action button is clicked. */
  onAction: ((id: PromptActionId) => void) | undefined;

  constructor() {
    this.root = el('div', { id: 'race-prompt', hidden: true });
    // a click on the panel must not start a mouse look on the canvas behind it
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
  }

  /** Draws the panel again on the next `show`. */
  refresh(): void {
    this.shown = '';
  }

  /**
   * Shows `p` with the action's keys (`keys`: the keyboard's, `pad`: the pad's button name), or hides the panel.
   * `extra`: content added at the bottom (plugins), rendered only when the panel is drawn again (a new race or prompt).
   */
  show(p: Prompt | undefined, keys: { key: string; pad: string }, extra?: { id: string; render(): Node[] }): void {
    const sig = p ? JSON.stringify([p, keys, extra?.id]) : '';
    if (sig === this.shown) return;
    this.shown = sig;
    this.root.hidden = !p;
    if (!p) return;
    this.root.className = `state-${p.state}`;
    const parts: Node[] = [el('div', { className: 'race-prompt-title' }, el('span', { className: 'race-prompt-flag', textContent: '⚑' }), p.title), el('div', { className: 'race-prompt-facts', textContent: p.facts })];
    if (p.reason) parts.push(el('div', { className: 'race-prompt-reason', textContent: p.reason }));
    if (p.action) {
      const id = p.action.id;
      const caps: Node[] = [];
      if (keys.key) caps.push(el('kbd', { className: 'keycap', textContent: keys.key }));
      if (keys.pad) caps.push(el('span', { className: `padcap pad-${keys.pad.toLowerCase().replace(/[^a-z]/g, '')}`, textContent: keys.pad.split(' / ')[0]!, title: `Gamepad ${keys.pad}` }));
      const b = el('button', { type: 'button', className: 'race-prompt-action' }, ...caps, el('span', { textContent: p.action.label }));
      b.addEventListener('click', () => this.onAction?.(id));
      parts.push(b);
    }
    const more = extra?.render() ?? [];
    if (more.length) parts.push(el('div', { className: 'race-prompt-extra' }, ...more));
    this.root.replaceChildren(...parts);
  }
}
