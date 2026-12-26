/**
 * The start panel of a race (`viewer/README.md` "Races"): shown in the lower middle
 * of the screen when the player is near a race's start, in a vehicle, on
 * foot or flying. It names the race, its kind, laps and length and the best
 * time with the vehicle in use, and offers one action as a button with its
 * key cap and pad glyph (clickable too): start, get in and start, or the
 * remedy when the race cannot start as it is (close the editor, save the
 * draft, edit it), with the reason in words. With several local players it
 * names the driver whose run it is (a click opens the players, a key picks
 * the next one). `startPrompt` decides (pure,
 * tested); `RacePromptPanel` draws it.
 */
import { formatRaceTime, type RaceKind } from './race-model.ts';
import { formatDistance } from './route.ts';
import type { VehicleKind } from './vehicle.ts';
import { t } from './locale.ts';
import { iconButton, iconMark } from './ui-buttons.ts';

/** The panel shows within this of a start (horizontally), m. */
export const PROMPT_REACH = 25;
/** … and within this height above or below it (flying), m. */
export const PROMPT_HEIGHT = 60;

export type PromptState = 'ready' | 'get-in' | 'editor' | 'unsaved' | 'not-drivable' | 'no-roads' | 'split';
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
  /** Two people drive on a split screen: they drive no races. */
  split?: boolean;
  vehicle: VehicleKind;
  /** What the player should know of the way before the start (race-ground.ts), '' for nothing. */
  ground?: string;
  /** The trees stand now (false: the best time is the one without trees). */
  trees?: boolean;
  /** The race would be a realistic one (else arcade, which the panel does not name). */
  realistic?: boolean;
  /** Best time in that class (`vehicle`, `trees`, `realistic`), s. */
  best?: number;
  /** That time was driven on another build of the map. */
  otherBuild?: boolean;
  /** Length of the race (all laps), m. */
  length?: number;
  /** The driver whose run it would be (players.ts). */
  driver?: PromptDriver;
}

export interface PromptDriver {
  name: string;
  /** `#rrggbb`. */
  colour: string;
}

export interface Prompt {
  state: PromptState;
  title: string;
  /** Kind, laps, length and best time. */
  facts: string;
  /** The best time was driven on another build of the map: marked. */
  otherBuild?: boolean;
  /** Why it cannot start as it is, or a remark ('' when none). */
  reason: string;
  action?: { id: PromptActionId; label: string };
  driver?: PromptDriver;
}

/** The vehicles in the keys of the texts. */
const NAMES = { car: 'Car', bike: 'Bike', kart: 'Kart' } as const satisfies Record<VehicleKind, string>;

/** The best time with the vehicle, with or without trees, or that there is none yet. */
function bestText(vehicle: VehicleKind, trees: boolean, best: number | undefined): string {
  const c = `${NAMES[vehicle]}${trees ? '' : 'NoTrees'}` as const;
  return best === undefined ? t(`races.prompt.noBest${c}`) : t(`races.prompt.best${c}`, { time: formatRaceTime(best) });
}

/** What the start panel says and offers (see the module comment). */
export function startPrompt(i: PromptInput): Prompt {
  // (short: it covers a part of one person's picture)
  if (i.split) return { title: i.name, facts: '', state: 'split', reason: t('races.prompt.split') };
  const kind = i.kind === 'circuit' ? t('races.prompt.circuit', { count: i.laps }) : t('races.prompt.sprint');
  const best = bestText(i.vehicle, i.trees !== false, i.best);
  const facts = [kind, i.length !== undefined && i.length > 0 ? formatDistance(i.length) : '', i.realistic ? t('races.prompt.realistic') : '', best].filter(Boolean).join(' · ');
  const base = { title: i.name, facts, ...(i.otherBuild ? { otherBuild: true } : {}), ...(i.driver ? { driver: { ...i.driver } } : {}) };
  if (!i.canDrive) return { ...base, state: 'no-roads', reason: t('races.prompt.noRoads') };
  if (i.editing) {
    if (i.editing.problem) return { ...base, state: 'editor', reason: t('races.prompt.editorProblem', { problem: i.editing.problem }) };
    if (i.editing.dirty) return { ...base, state: 'editor', reason: t('races.prompt.editorDirty'), action: { id: 'save-start', label: t('races.prompt.saveCloseStart') } };
    return { ...base, state: 'editor', reason: t('races.prompt.editorClean'), action: { id: 'close-editor-start', label: t('races.prompt.closeStart') } };
  }
  if (i.draft && i.problem) {
    if (i.draft.problem) return { ...base, state: 'not-drivable', reason: t('races.prompt.draftProblem', { problem: i.draft.problem }), action: { id: 'edit', label: t('races.prompt.editOnMap') } };
    return { ...base, state: 'unsaved', reason: t('races.prompt.unsaved'), action: { id: 'save-start', label: t('races.prompt.saveStart') } };
  }
  if (i.problem) return { ...base, state: 'not-drivable', reason: t('races.prompt.notDrivable', { problem: i.problem }), action: { id: 'edit', label: t('races.prompt.editOnMap') } };
  const remark = [i.draft ? t('races.prompt.draftRemark') : '', i.ground ?? ''].filter(Boolean).join(' · ');
  if (i.moving === 'drive') return { ...base, state: 'ready', reason: remark, action: { id: 'start', label: t('races.prompt.start') } };
  return { ...base, state: 'get-in', reason: remark, action: { id: 'get-in-start', label: t(`races.prompt.getIn${NAMES[i.vehicle]}`) } };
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
  /** Called when the driver is clicked. */
  onDriver: (() => void) | undefined;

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
   * Shows `p` with the action's keys (`keys`: the keyboard's, `pad`: the pad's button name, `driver`: the key that picks
   * the next driver), or hides the panel.
   * `extra`: content added at the bottom (plugins), rendered only when the panel is drawn again (a new race or prompt).
   * `board`: the race's "All times" icon on the right of the title.
   */
  show(p: Prompt | undefined, keys: { key: string; pad: string; driver?: string }, extra?: { id: string; render(): Node[] }, board?: { id: string; open(): void }): void {
    const sig = p ? JSON.stringify([p, keys, extra?.id, board?.id]) : '';
    if (sig === this.shown) return;
    this.shown = sig;
    this.root.hidden = !p;
    if (!p) return;
    this.root.className = `state-${p.state}`;
    const title = el('div', { className: 'race-prompt-title' }, el('span', { className: 'race-prompt-flag', textContent: '⚑' }), el('span', { className: 'race-prompt-name', textContent: p.title }));
    if (board) title.append(iconButton('board', t('races.board.openTip'), () => board.open()));
    const parts: Node[] = [title, el('div', { className: 'race-prompt-facts' }, p.facts, ...(p.otherBuild ? [' ', iconMark('history', t('races.time.otherBuildTip'))] : []))];
    if (p.driver) parts.push(this.driverChip(p.driver, keys.driver ?? ''));
    if (p.reason) parts.push(el('div', { className: 'race-prompt-reason', textContent: p.reason }));
    if (p.action) {
      const id = p.action.id;
      const caps: Node[] = [];
      if (keys.key) caps.push(el('kbd', { className: 'keycap', textContent: keys.key }));
      if (keys.pad) caps.push(el('span', { className: `padcap pad-${keys.pad.toLowerCase().replace(/[^a-z]/g, '')}`, textContent: keys.pad.split(' / ')[0]!, title: t('races.prompt.gamepad', { button: keys.pad }) }));
      const b = el('button', { type: 'button', className: 'race-prompt-action' }, ...caps, el('span', { textContent: p.action.label }));
      b.addEventListener('click', () => this.onAction?.(id));
      parts.push(b);
    }
    const more = extra?.render() ?? [];
    if (more.length) parts.push(el('div', { className: 'race-prompt-extra' }, ...more));
    this.root.replaceChildren(...parts);
  }

  /** The driver: a colour dot and the name; a click opens the players. */
  private driverChip(d: PromptDriver, key: string): HTMLButtonElement {
    const tip = key ? t('races.players.driverKeyTip', { key }) : t('races.players.driverTip');
    const dot = el('span', { className: 'player-dot' });
    dot.style.background = d.colour;
    const b = el('button', { type: 'button', className: 'race-prompt-driver', title: tip }, dot, el('span', { textContent: t('races.players.driver', { name: d.name }) }));
    if (key) b.append(el('kbd', { className: 'keycap', textContent: key }));
    b.setAttribute('aria-label', tip);
    b.addEventListener('click', () => this.onDriver?.());
    return b;
  }
}
