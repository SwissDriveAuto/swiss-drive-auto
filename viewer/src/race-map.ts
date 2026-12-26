/**
 * Races on the full-screen map: a "Races" button beside the map's search that
 * opens the panel with the race list (search by name, pages, start, new,
 * rename, duplicate, delete, route to a start, edit; "This area" lists only the races on screen, race-area.ts), the start flags of the listed races while it shows (a
 * click on one shows the race with Start, Route there, Teleport there and
 * Edit), the course of the race picked there (only to look at, race-course-map.ts) and the 2D race designer drawn
 * over the map. Editing: a click on the map adds the current tool's item
 * (checkpoint, start, finish, ramp) on the nearest road, facing along it
 * the way the race goes; with Shift it is placed freely and the drag sets
 * its heading. A click on an item selects it, a drag moves it, the handle
 * at the tip of the selected item's arrow turns it. The selected item's
 * width, heading, order and (ramps) size and boost are edited in the panel;
 * Shift + wheel changes its width, keys do the rest (see `KEYS`). The line
 * from gate to gate follows the roads (the router), as a guide and for the
 * length; the racer may take any way through the gates.
 */
import type { RoadEditor } from './road-editor.ts';
import type { ActionId } from './bindings.ts';
import type { MapOverlay, MapTool } from './map-screen.ts';
import { numberInput } from './number-field.ts';
import type { BoardClass, PluginButton, PluginPage, RaceRef, TabRace } from './plugins.ts';
import { editorUndoInField, selectionLabel, sameSelection, shortcutLetter, testTip, type RaceEditor, type Selection } from './race-editor.ts';
import { formatRaceTime, GATE_TONES, gateWidth, LIMITS, type GateTone, type Pose, type RaceDoc } from './race-model.ts';
import { COUNTRY_LETTERS, nameProblem, raceLetters, tidyRaceName } from './race-name.ts';
import { raceNameProblemText } from './race-name-text.ts';
import type { Races, RaceSummary } from './races.ts';
import { BOOST_DEFAULTS, RAMP_LIMITS, type Boost, type BoostMode } from './ramp.ts';
import { estimateText, formatEstimate } from './race-time.ts';
import { boardBests, boardRow, classMarker, inLapBand, inTimeBand, LAP_BANDS, raceRow, TIME_BANDS, TYPICAL_RUNS, type LapBand, type RaceRow, type TimeBand } from './race-rows.ts';
import { hostTypicalLine, ownTypicalLine, PageStats, playsTip, type RaceStats, type RaceStatsLoader } from './race-board.ts';
import { RaceArea, type Area } from './race-area.ts';
import { OwnRacePlaces } from './own-race-places.ts';
import { countRegions, findsRace, PLACE_ROLES, regionsOf, rolesIn, sortByRole, townOf, type PlaceRole, type RacePlaces, type Town } from './race-places.ts';
import { regionName } from './block-names.ts';
import { courseBox, drawCourse } from './race-course-map.ts';
import { roadUnder, usualWay, wayInFiles } from './road-middle.ts';
import type { RoadLinesFile } from '../../tools/map/types.ts';
import type { SettlementFile } from './race-places-at.ts';
import { findRoute, formatDistance, type NavGraph, type Route, type Snap } from './route.ts';
import { activeLocale, t, type EngineKey } from './locale.ts';
import { closeButton, iconButton, iconMark, iconSvg, titleRow } from './ui-buttons.ts';

export { closeButton };

export interface RaceMapHost {
  roadEditor?: RoadEditor;
  races: Races;
  /** The road graph (loaded with the map). */
  roads(): NavGraph | undefined;
  /** The files of road lines at a point (world-package.ts `roadLinesAt`): where the road is drawn that an item is placed on. */
  linesAt?(x: number, z: number): Promise<readonly RoadLinesFile[]>;
  player(): { x: number; z: number; yaw: number };
  /** Whether the map is on screen. */
  mapOpen(): boolean;
  /** The map is in LV95, so the player's own races have places (own-race-places.ts), with these settlements once they are here. Omitted: no places. */
  settlements?(): SettlementFile | undefined;
  /** The start of race `race` is the destination on the map. */
  setDestination(x: number, z: number, label: string, race: string): void;
  /** Closes the map, teleports to the race's start in the current vehicle (getting in when on foot) and starts it (races.ts `prepare`, then `start`). */
  startRace(id: string): void;
  /** Teleports to the start of race `race` and closes the map. */
  teleport?(x: number, z: number, label: string, race: string): void;
  /** Closes the map and turns the 3D designer on for the edited race. */
  design3d(): void;
  /** Closes the map and test-drives the edited race from the selection (race-editor.ts `testFrom`: the start, a little before a checkpoint or the finish, behind a ramp). */
  testDrive(sel?: Selection): void;
  /** The "Remove object" tool's click (removal-tool.ts), and its part of the panel. */
  removeAt?(x: number, z: number, mpp: number): void;
  removalPanel?(toolOn: boolean): HTMLElement | undefined;
  closeMap(): void;
  /** Centres the map on a point. */
  centre?(x: number, z: number): void;
  /** Shows a box of the map whole (the start flags of the list's page, a race's course); `cover`, `below`: where the races panel ends (viewport x and y); `minMpp`: how far it may zoom in. map-screen.ts `fit`. */
  fit?(box: { minX: number; minZ: number; maxX: number; maxZ: number }, opts: { minMpp?: number; cover?: number; below?: number }): void;
  /** Asks a yes / no question in a dialog; `onYes` runs on yes. */
  confirm(question: string, onYes: () => void): void;
  /** Closes the other tools' panels, which take the same place: the race list or a race's designer opens. */
  closeOthers?(): void;
  /** The keys (and pad button) of an action, for the panel's hints. */
  keys(id: ActionId): string;
  /** Extra tabs of the list beside "My races" (plugins' `races.tabs`). */
  tabs?(): readonly PluginPage[];
  /** Extra buttons in the box of one of the player's own races (plugins' `races.raceActions`); undefined: no plugin gives any. */
  raceButtons?(race: RaceRef): readonly PluginButton[] | undefined;
  /** Whether everybody has a copy of one of the player's own races, which stays when the player deletes theirs (plugins' `races.raceActions`); undefined: not known. */
  isPublic?(race: RaceRef): boolean | undefined;
  /** A plugin gives the leaderboards of the player's own races (plugins' `races.board`): the list has a Best column. */
  hasBoards?(): boolean;
  /** The leaderboard of one of the player's own races; undefined: none (not published). */
  board?(race: RaceRef): readonly BoardClass[] | undefined;
  /** A plugin gives race stats (plugins' `races.stats`): the list has a Plays column. */
  hasStats?(): boolean;
  /** The stats of the races of one drawn page (called once per page while `hasStats`). */
  loadStats?: RaceStatsLoader;
  /** Opens a race's "All times" dialog (its icon button in the race's box). */
  openBoard?(race: RaceRef): void;
}

/** A plugin's button: a small icon, or a text button without one. */
const toButton = (b: PluginButton): HTMLButtonElement => (b.icon ? iconButton(b.icon, b.title ?? b.label, () => b.onClick(), !!b.disabled) : button(b.label, b.title ?? '', () => b.onClick(), !!b.disabled));

/** One breath of the glow of a button with `emphasis`, ms (map.css `race-glow`). */
const GLOW_MS = 2800;

/** A plugin's button with `place: 'first'`, as it stands before Start in a race's row and at the right of the race's name in the editor: icon and text. */
function firstButton(b: PluginButton): HTMLButtonElement {
  const made = button(b.label, b.title ?? '', () => b.onClick(), !!b.disabled);
  made.classList.add('race-first-button');
  const icon = b.icon && iconSvg(b.icon);
  if (icon) made.prepend(icon);
  if (b.emphasis && !b.disabled) {
    made.classList.add('glow');
    // the list is drawn anew at each change: the glow goes on where it was, the same for all rows
    made.style.setProperty('--glow-from', `${-Math.round(performance.now() % GLOW_MS)}ms`);
  }
  return made;
}

/** The built-in tab; plugin pages are kept apart by `pageTab`, so a page with any id cannot take its place. */
const MY_RACES = 'mine';
const pageTab = (id: string): string => `plugin:${id}`;

export type Tool = 'select' | 'checkpoint' | 'start' | 'finish' | 'ramp' | 'remove';
/** The designer's tools: their button's text and tooltip (keys, looked up when shown) and their key. */
const TOOLS: { id: Tool; label: EngineKey; tip: EngineKey; key: string }[] = [
  { id: 'select', label: 'races.tool.select', tip: 'races.tool.selectTip', key: '0' },
  { id: 'checkpoint', label: 'races.tool.checkpoint', tip: 'races.tool.checkpointTip', key: '1' },
  { id: 'start', label: 'races.tool.start', tip: 'races.tool.startTip', key: '2' },
  { id: 'finish', label: 'races.tool.finish', tip: 'races.tool.finishTip', key: '3' },
  { id: 'ramp', label: 'races.tool.ramp', tip: 'races.tool.rampTip', key: '4' },
  { id: 'remove', label: 'races.tool.remove', tip: 'races.tool.removeTip', key: '5' },
];

/**
 * Whether a tool can be used on a race now: the Start tool is hidden once the
 * race has a start, the Finish tool once it has a finish and always on a
 * circuit (its finish is the start line); while there is no start, Checkpoint
 * and Finish wait for it. Select, Ramp and Remove are always there.
 */
export function toolState(race: Pick<RaceDoc, 'start' | 'finish' | 'kind'>, tool: Tool): 'ok' | 'hidden' | 'needs-start' {
  if (tool === 'start') return race.start ? 'hidden' : 'ok';
  if (tool === 'finish' && (race.finish || race.kind === 'circuit')) return 'hidden';
  if ((tool === 'checkpoint' || tool === 'finish') && !race.start) return 'needs-start';
  return 'ok';
}

/**
 * Makes `parent`'s children be `nodes`, in order, without moving a node that already stands in its place: a focused field
 * that is removed and added again loses its focus (and an input method's composition).
 */
export function syncChildren(parent: HTMLElement, nodes: readonly Node[]): void {
  const keep = new Set<Node>(nodes);
  for (const child of [...parent.childNodes]) if (!keep.has(child)) child.remove();
  nodes.forEach((node, i) => {
    const at = parent.childNodes[i];
    if (at !== node) parent.insertBefore(node, at ?? null);
  });
}

/** The tool to use when `tool` cannot be: the Start tool without a start, Checkpoint once the start is placed, Select once the finish is. */
export function usableTool(race: Pick<RaceDoc, 'start' | 'finish' | 'kind'>, tool: Tool): Tool {
  const state = toolState(race, tool);
  if (state === 'ok') return tool;
  if (state === 'needs-start') return 'start';
  return tool === 'start' ? 'checkpoint' : 'select';
}

/** What a tool key does on a hidden tool: select the item already placed (a circuit's finish is its start). */
export function placedItem(race: Pick<RaceDoc, 'start' | 'finish' | 'kind'>, tool: Tool): Selection | undefined {
  if (tool === 'start' && race.start) return { kind: 'start' };
  if (tool === 'finish') return race.kind === 'circuit' ? (race.start ? { kind: 'start' } : undefined) : race.finish ? { kind: 'finish' } : undefined;
  return undefined;
}

/** The designer's keys; `removals` false: without the 5 remove tool. */
export const mapKeys = (removals: boolean): string => t('races.map.keys', { tools: t(removals ? 'races.map.keysToolsRemove' : 'races.map.keysTools') });

/** Races per page of the list. */
export const PAGE_SIZE = 20;

/** The races of the search: every word (any case, any order, with or without accents) is in the name or is a town of the race; all of them for an empty query. */
export const filterRaces = <T extends { name: string; places?: RacePlaces }>(list: readonly T[], query: string): T[] => (query.trim() ? list.filter((r) => findsRace(r, query)) : [...list]);

/**
 * The races that start in the area (its edge counts); all of them without an area. Those without a start have no place:
 * `unplaced` keeps them.
 */
export function racesIn<T extends { start?: { x: number; z: number } }>(list: readonly T[], area: Area | undefined, unplaced: boolean): T[] {
  if (!area) return [...list];
  return list.filter(({ start: s }) => (s ? s.x >= area.minX && s.x <= area.maxX && s.z >= area.minZ && s.z <= area.maxZ : unplaced));
}

/** Page `page` (from 0, kept within the pages there are) of `total` items: the page, the pages and the first and end index. */
export function pageOf(total: number, page: number, size = PAGE_SIZE): { page: number; pages: number; from: number; to: number } {
  const pages = Math.max(1, Math.ceil(total / size));
  const p = Math.min(pages - 1, Math.max(0, Math.floor(page)));
  return { page: p, pages, from: p * size, to: Math.min(total, (p + 1) * size) };
}

export const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};

/** The race's length and estimated time, well visible in both designers; undefined without a start or a gate. */
export function estimateBox(races: Races, r: RaceDoc): HTMLElement | undefined {
  const e = races.estimate(r.id);
  if (!e) return undefined;
  const text = estimateText(e, r.kind === 'circuit' ? r.laps : 1, races.estimateVehicle);
  return el('div', { className: 'race-estimate', title: t('races.estimate.tip') }, el('strong', { textContent: text.head }), el('small', { textContent: text.detail }));
}

export const button = (text: string, title: string, onClick: () => void, disabled = false) => {
  const b = el('button', { type: 'button', textContent: text, title, disabled });
  b.addEventListener('click', onClick);
  return b;
};

/** A number field that applies on change and steps with the wheel. */
export function numberField(label: string, value: number, opts: { min: number; max: number; step: number; unit?: string }, apply: (v: number) => void): HTMLElement {
  const { input, show, step } = numberInput(opts, apply);
  show(value);
  input.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      step(e.deltaY < 0 ? opts.step : -opts.step);
    },
    { passive: false },
  );
  return el('label', { className: 'race-field' }, el('span', { textContent: label }), input, opts.unit ? el('small', { textContent: opts.unit }) : '');
}

/** A checkpoint's number in the order: type another number to move it there (the ones between shift by one). */
/** The colour of checkpoint `index`: the usual yellow, a warning (orange) or a danger (red). */
export function toneField(e: RaceEditor, index: number): HTMLElement {
  const tone = e.race.checkpoints[index]?.tone;
  const names: Record<GateTone | 'normal', EngineKey> = { normal: 'races.tone.normal', warning: 'races.tone.warning', danger: 'races.tone.danger' };
  const select = el('select', { className: 'race-select', title: t('races.tone.tip') }, ...(['normal', ...GATE_TONES] as const).map((v) => el('option', { value: v, textContent: t(names[v]), selected: (tone ?? 'normal') === v })));
  select.addEventListener('change', () => e.setTone(index, select.value === 'normal' ? undefined : (select.value as GateTone)));
  return select;
}

export function orderField(e: RaceEditor, index: number): HTMLElement {
  const n = e.race.checkpoints.length;
  return numberField(t('races.field.number'), index + 1, { min: 1, max: n, step: 1, unit: t('races.field.numberUnit', { total: n }) }, (v) => e.reorder(index, Math.min(n, Math.max(1, Math.round(v))) - 1));
}

const deg = (rad: number) => Math.round(((((rad * 180) / Math.PI) % 360) + 360) % 360);
const fromDeg = (d: number) => (d * Math.PI) / 180;
/** Compass heading of a yaw (0 north, 90 east). */
export const heading = (yaw: number) => (360 - deg(yaw)) % 360;
export const yawOfHeading = (h: number) => fromDeg(-h);
const yawTo = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.atan2(-(b.x - a.x), -(b.z - a.z));

/** A race's kind in the list and a picked flag's box: "sprint", "circuit, 3 laps". */
const kindText = (r: { kind: RaceDoc['kind']; laps: number }): string => (r.kind === 'circuit' ? t('races.info.circuit', { count: r.laps }) : t('races.info.sprint'));

/** A short text for a ramp's boost ("+50 %", "to 100 km/h", "+50 km/h", "no boost"). */
export function boostLabel(b: Boost): string {
  return b.mode === 'percent' ? `+${b.value} %` : b.mode === 'target' ? t('races.boost.labelTarget', { speed: b.value }) : b.mode === 'add' ? `+${b.value} km/h` : t('races.boost.labelOff');
}

/** A boost mode's name in the ramp's list (both designers). */
export function boostModeText(m: BoostMode): string {
  return t(({ off: 'races.boost.off', percent: 'races.boost.percent', target: 'races.boost.target', add: 'races.boost.add' } as const)[m]);
}

/** Short texts one under the other in a table cell. */
const lines = (texts: readonly string[]): HTMLElement[] => texts.map((text) => el('div', { textContent: text }));

/** A class marker (race-rows.ts `classMarker`) read out by its label. */
export function markerOf(m: RaceRow['classes'][number]['marker']): HTMLElement {
  const span = el('span', { className: 'race-marker', textContent: m.text, title: m.label });
  span.setAttribute('role', 'img');
  span.setAttribute('aria-label', m.label);
  return span;
}

/**
 * The time column of a race: the player's typical time (with its class), all players' median, or, before the first
 * run, the estimate in its own colour. With a host's `stats`, the host's typical time is a second line of the tooltip.
 */
export function timeCell(row: RaceRow, stats?: RaceStats): HTMLElement {
  const cell = ownTimeCell(row);
  const extra = hostTypicalLine(stats);
  if (extra) cell.title = cell.title ? `${cell.title}\n${extra}` : extra;
  return cell;
}

/** The host's typical time (with its category) and, in the tooltip, the player's own typical time; without one, `timeCell`. For a host's tab (`raceTable` with `time: 'host'`). */
export function hostTimeCell(row: RaceRow, stats: RaceStats | undefined): HTMLElement {
  const typical = stats?.typical;
  if (!typical) return timeCell(row);
  const marker = classMarker(typical.class);
  const tip = [hostTypicalLine(stats), ownTypicalLine(row)].filter(Boolean).join('\n');
  return el('span', { className: 'race-typical-time', title: tip }, markerOf(marker), ` ${formatRaceTime(typical.time)}`);
}

/** The plays of a race (the plays and the last play in the tooltip); '–' without stats. */
export function playsCell(stats: RaceStats | undefined): HTMLElement {
  if (!stats) return el('span', { className: 'race-no-time', textContent: '–' });
  // the number under the Plays heading; on a phone (no heading) the words
  return el('span', { title: playsTip(stats) }, el('span', { className: 'plays-number', textContent: new Intl.NumberFormat(activeLocale()).format(stats.plays) }), el('span', { className: 'plays-text', textContent: t('races.stats.playsCount', { count: stats.plays }) }));
}

function ownTimeCell(row: RaceRow): HTMLElement {
  const time = row.time;
  if (!time) return el('span', { className: 'race-no-time', textContent: '–' });
  if (time.kind === 'estimate') {
    const text = formatEstimate(time.seconds);
    return el('span', { className: 'race-estimate-time', textContent: text, title: t('races.time.estimateTip', { time: text, length: formatDistance(time.length) }) });
  }
  if (time.kind === 'median') {
    const tip = t('races.time.medianTip', { count: time.players, time: formatRaceTime(time.seconds), category: time.marker.label });
    return el('span', { className: 'race-typical-time', title: tip }, markerOf(time.marker), ` ${formatRaceTime(time.seconds)}`);
  }
  const tip = t('races.time.typicalTip', { count: time.runs, kept: TYPICAL_RUNS, time: formatRaceTime(time.seconds), category: time.class.marker.label });
  return el('span', { className: 'race-typical-time', title: tip }, markerOf(time.class.marker), ` ${formatRaceTime(time.seconds)}`);
}

/** The player's best per class (one line each, with its marker, and a mark when it was driven on another build of the map); '–' without any. */
export function bestCell(row: RaceRow): HTMLElement {
  const bests = row.classes.filter((c) => c.best !== undefined);
  if (!bests.length) return el('span', { className: 'race-no-time', textContent: '–' });
  return el('div', {}, ...bests.map((c) => {
    const tip = t('races.time.bestTip', { category: c.marker.label, time: formatRaceTime(c.best!) });
    if (!c.otherBuild) return el('div', { title: tip }, markerOf(c.marker), ` ${formatRaceTime(c.best!)}`);
    const other = [t('races.time.otherBuildTip'), ...(c.buildBest !== undefined ? [t('races.time.buildBestTip', { time: formatRaceTime(c.buildBest) })] : [])].join('\n');
    return el('div', { title: `${tip}\n${other}` }, markerOf(c.marker), ` ${formatRaceTime(c.best!)} `, iconMark('history', other));
  }));
}

/** The leaderboard's best per class (one line each, with its marker, who drove it in the tooltip); '–' without any. */
export function boardBestCell(board: readonly BoardClass[] | undefined): HTMLElement {
  const bests = boardBests(board);
  if (!bests.length) return el('span', { className: 'race-no-time', textContent: '–' });
  const tip = (b: (typeof bests)[number]) =>
    b.holder ? t('races.time.boardBestTip', { category: b.marker.label, time: formatRaceTime(b.best), holder: b.holder }) : t('races.time.boardBestTipAnonymous', { category: b.marker.label, time: formatRaceTime(b.best) });
  return el('div', {}, ...bests.map((b) => el('div', { title: tip(b) }, markerOf(b.marker), ` ${formatRaceTime(b.best)}`)));
}

/** The optional columns of the races table: the leaderboard's Best (`board`) and the host's Plays (`plays`). */
interface Columns {
  board: boolean;
  plays: boolean;
}

/** The races list as a table: name, kind, gates, time, plays (`plays`), the board's best (`board`), the player's own best, actions (on a phone the second line holds kind, gates and best; map.css). */
function tableOf(rows: readonly HTMLTableRowElement[], cols: Columns): HTMLTableElement {
  const th = (className: string, text: string) => el('th', { className, scope: 'col', textContent: text });
  const actions = th('rc-actions', t('races.table.actions'));
  actions.classList.add('visually-hidden-text');
  return el(
    'table',
    { className: 'race-table' },
    el(
      'thead',
      {},
      el(
        'tr',
        {},
        th('rc-name', t('races.table.race')),
        th('rc-kind', t('races.table.kind')),
        th('rc-gates', t('races.table.gates')),
        th('rc-time', t('races.table.time')),
        ...(cols.plays ? [th('rc-plays', t('races.table.plays'))] : []),
        ...(cols.board ? [th('rc-best rc-board', t('races.table.boardBest'))] : []),
        th('rc-best', t('races.table.best')),
        actions,
      ),
    ),
    el('tbody', {}, ...rows),
  );
}

/** What a row of the races table shows. */
interface RowParts {
  /** The name cell's content. */
  name: readonly Node[];
  row: RaceRow;
  /** The ramps (the player's own races count the draft's). */
  ramps: number;
  time: HTMLElement;
  stats: RaceStats | undefined;
  board: readonly BoardClass[] | undefined;
  actions: HTMLElement;
  className?: string;
}

/** A row of the races table. */
function rowOf(p: RowParts, cols: Columns): HTMLTableRowElement {
  const cell = (className: string, ...children: (Node | string)[]) => el('td', { className }, ...children);
  const row = p.row;
  return el(
    'tr',
    { className: p.className ?? '' },
    cell('rc-name', ...p.name),
    cell('rc-kind', ...lines([kindText(row), ...(row.length !== undefined ? [formatDistance(row.length)] : [])])),
    cell('rc-gates', ...lines([t('races.info.gates', { count: row.gates }), ...(p.ramps ? [t('races.info.ramps', { count: p.ramps })] : [])])),
    cell('rc-time', p.time),
    ...(cols.plays ? [cell('rc-plays', playsCell(p.stats))] : []),
    ...(cols.board ? [cell('rc-best rc-board', boardBestCell(p.board))] : []),
    cell('rc-best', bestCell(row)),
    cell('rc-actions', p.actions),
  );
}

/** A race's name: a button that opens it (`expanded`: whether its box is open, when a click also closes it); plain text without `open`. */
function nameOf(name: string, open: (() => void) | undefined, expanded?: boolean): HTMLElement {
  if (!open) return el('div', { className: 'race-title', textContent: name });
  const title = button(name, t(expanded ? 'races.button.closeBox' : 'races.list.showRace'), open);
  title.className = 'race-title race-link';
  if (expanded !== undefined) title.setAttribute('aria-expanded', String(expanded));
  title.addEventListener('keydown', spacePresses);
  return title;
}

/** Which race of the panel a focused control belongs to (its row or its box) and which control it is, to find it again in a new drawing. */
function focusKey(panel: HTMLElement, active: Element | null): { box: boolean; id: string; label: string } | undefined {
  const holder = active?.closest<HTMLElement>('[data-race]');
  if (!active || !holder || !panel.contains(holder)) return undefined;
  return { box: holder.tagName !== 'TR', id: holder.dataset.race!, label: active === holder ? '' : labelOf(active) };
}

const labelOf = (e: Element): string => e.getAttribute('aria-label') || e.textContent || '';

/** A race of a host's own table (`raceTable`). */
export interface RaceTableItem {
  /** The race as a row (`raceRow` or `boardRow`). */
  row: RaceRow;
  /** The host's stats of the race. */
  stats?: RaceStats;
  /** Its leaderboard per class, for the Best column (`board: true`). */
  board?: readonly BoardClass[];
  /** A click (or Enter) on the race's name. */
  open?(): void;
  /** Icon buttons on the right of the row (give each an `icon`); their callbacks are the host's own. */
  buttons?: readonly PluginButton[];
}

export interface RaceTableOptions {
  /** The time column: the player's own typical time (`own`, the default; the host's in the tooltip) or the host's typical time (`host`; the player's own in the tooltip). */
  time?: 'own' | 'host';
  /** A Plays column. */
  plays?: boolean;
  /** A Best column (the items' `board`). */
  board?: boolean;
}

/**
 * The races table of the engine's races list for a host's own tab or page, with the same columns and phone layout
 * (inside the races panel, `#map-screen`; map.css). Names and the host's texts are set as text.
 */
export function raceTable(items: readonly RaceTableItem[], options: RaceTableOptions = {}): HTMLTableElement {
  const cols: Columns = { board: !!options.board, plays: !!options.plays };
  const rows = items.map((item) =>
    rowOf(
      {
        name: [nameOf(item.row.name, item.open)],
        row: item.row,
        ramps: item.row.ramps,
        time: options.time === 'host' ? hostTimeCell(item.row, item.stats) : timeCell(item.row, item.stats),
        stats: item.stats,
        board: item.board,
        actions: el('div', { className: 'race-actions' }, ...(item.buttons ?? []).map(toButton)),
      },
      cols,
    ),
  );
  return tableOf(rows, cols);
}

/** What a list remembers for itself. */
interface ListState {
  /** "This area": only the races that start on the map on screen. */
  byArea: boolean;
  /** Only the races that touch this canton or country (race-places.ts `regionsOf`); '': all. */
  region: string;
  /** The last town of the search (`townOf`), once the player stopped typing. */
  town?: Town;
  /** That town switched "This area" off: it comes back with the end of the search. */
  areaBack?: boolean;
  /** The search for which the player chose the box: it stays then. */
  decided?: string;
}

/** A race of the list's tab, as its row, its start flag and its box show it: one of the player's own (`own`) or of a plugin's tab (`tab`). */
interface Entry {
  id: string;
  name: string;
  start?: Pose;
  /** Start can be used now. */
  startable: boolean;
  row: RaceRow;
  /** The leaderboard (the Best column). */
  board?: readonly BoardClass[];
  own?: RaceSummary;
  tab?: TabRace;
  /** The player's own race that the buttons for changing it act on: `own`, or the one that a race of a tab is a copy of (`TabRace.ownRace`). */
  mine?: Pick<RaceSummary, 'id' | 'name'>;
  /** Where it is: computed for an own race, of a tab's when the host says it. */
  places?: RacePlaces;
}

const idsOf = (list: readonly Entry[]): string => list.map((r) => r.id).join('\n');

/** The texts of the filters' choices, the first being "no filter" (the filter's name). */
const TIME_BAND_KEYS: Record<TimeBand, EngineKey> = { '': 'races.filter.time', lt2: 'races.filter.lt2', '2-4': 'races.filter.2to4', '4-6': 'races.filter.4to6', '6-8': 'races.filter.6to8', '8-10': 'races.filter.8to10', gt10: 'races.filter.gt10' };
const LAP_BAND_KEYS: Record<LapBand, EngineKey> = { '': 'races.filter.kind', one: 'races.filter.one', '2': 'races.filter.laps2', '3': 'races.filter.laps3', gt3: 'races.filter.gt3' };

/** How long after the last letter the search counts as finished, ms. */
const TYPING_MS = 500;
/** On the map Space is a key of its own (map-screen.ts): on this button it presses the button. */
const spacePresses = (ev: KeyboardEvent): void => {
  if (ev.code === 'Space') ev.stopPropagation();
};
const ROLE_KEYS: Record<PlaceRole | '', EngineKey> = { '': 'races.place.all', start: 'races.place.start', finish: 'races.place.finish', through: 'races.place.through' };

type Drag = { kind: 'move'; sel: Selection; x: number; z: number; dx: number; dz: number } | { kind: 'rotate'; sel: Selection; yaw: number };

export class RaceMap implements MapOverlay {
  readonly panel: HTMLElement;
  /** "Races" beside the map's search: shows and hides the list. */
  readonly topButton: HTMLButtonElement;
  redraw?: () => void;
  tool: Tool = 'checkpoint';
  private readonly host: RaceMapHost;
  private drag: Drag | undefined;
  private readonly routes = new Map<string, Route | null>();
  /** The question "Really delete?" that shows (`deleteKey`). */
  private confirmDelete: string | undefined;
  /** The race the editor showed at the last render (a race opened anew starts with the tool it can use). */
  private editedId: string | undefined;
  /** A short note under the tools (a key of a tool that waits for the start). */
  private toolNote: string | undefined;
  /** The race list (and the start flags) shows. */
  private listOpen = false;
  /** The list's search field and filters (kept, so they keep the focus while the list is drawn again). */
  private readonly search: HTMLInputElement;
  private readonly timeFilter: HTMLSelectElement;
  private readonly lapFilter: HTMLSelectElement;
  /** Where the player's own races are; undefined on a map that is not in LV95. */
  private readonly ownPlaces: OwnRacePlaces | undefined;
  /** The cantons and countries of the list's races; hidden while no race says where it is. */
  private readonly regionFilter: HTMLSelectElement;
  /** While the search is a town: all of its races, or those that start there, end there or pass through. */
  private readonly roleChoice: HTMLElement;
  private readonly roleButtons = new Map<PlaceRole | '', { button: HTMLButtonElement; count: HTMLElement }>();
  private role: PlaceRole | '' = '';
  /** Runs while the player types in the search. */
  private typing: ReturnType<typeof setTimeout> | undefined;
  /** What the player chose in each list, by tab, while the game is open (`listState`). */
  private readonly listStates = new Map<string, ListState>();
  /** The box "This area" of the current list (`ListState.byArea`). */
  private readonly areaBox: HTMLInputElement;
  private readonly area = new RaceArea();
  /** The ids of the races that the last render listed, on all pages. */
  private listed = '';
  private page = 0;
  /** The edited race's name is being changed in its heading (the field, kept so it keeps its text and focus while the panel is drawn again). */
  private nameField: HTMLInputElement | undefined;
  /** The race whose name or start flag was clicked (its details on top of the panel). */
  private picked: string | undefined;
  /** The player's own race behind it (`Entry.mine`): a host may give its published copy another id, for example after an update. */
  private pickedMine: string | undefined;
  /** The last copy that the list went to (`duplicate`). */
  private copied: string | undefined;
  /** The picked race, while its document is not here yet: the map shows its course once it is. */
  private fitWhenHere: string | undefined;
  private lastMpp = 6;
  /** The list's tab: `MY_RACES` or a plugin page's id. */
  private tab = MY_RACES;
  /** The plugin page on screen at the last render (its `onShow` runs each time it comes into view). */
  private pageShown: PluginPage | undefined;
  /** The host's stats of the races on the pages drawn (plugins' `races.stats`); undefined: the host cannot give any. */
  private readonly stats: PageStats | undefined;

  /** The designer's tools; Remove object only where the host can remove things. */
  private tools(): typeof TOOLS {
    return this.host.removeAt ? TOOLS : TOOLS.filter((tool) => tool.id !== 'remove');
  }

  constructor(host: RaceMapHost) {
    this.host = host;
    if (host.roadEditor) host.roadEditor.redraw = () => {
      this.render();
      this.redraw?.();
    };
    this.panel = el('div', { className: 'map-panel map-races' });
    this.topButton = button('', '', () => this.toggleList());
    this.topButton.classList.add('map-races-button');
    this.stats = host.loadStats
      ? new PageStats(host.loadStats, () => {
          if (this.listShown) this.render();
        })
      : undefined;
    this.search = el('input', { type: 'search', placeholder: t('races.list.search'), className: 'race-search', maxLength: LIMITS.name });
    const refilter = () => {
      this.page = 0;
      this.picked = undefined;
      this.render();
      this.fitPage();
      this.redraw?.();
    };
    this.search.addEventListener('input', () => {
      this.role = '';
      // "Bern" on the way to "Bern by night" is not a town yet
      clearTimeout(this.typing);
      this.typing = this.search.value.trim() ? setTimeout(() => this.typed(), TYPING_MS) : undefined;
      refilter();
    });
    this.search.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Escape') {
        if (this.search.value) {
          this.search.value = '';
          this.search.dispatchEvent(new Event('input'));
        } else this.search.blur();
      }
    });
    const select = <T extends string>(values: readonly T[], keys: Record<T, EngineKey>, tip: EngineKey, chosen?: (value: string) => void) => {
      const s = el('select', { className: 'race-select race-filter', title: t(tip) }, ...values.map((v) => el('option', { value: v, textContent: t(keys[v]) })));
      s.setAttribute('aria-label', t(tip));
      s.addEventListener('change', () => {
        chosen?.(s.value);
        refilter();
      });
      s.addEventListener('keydown', (ev) => ev.stopPropagation());
      return s;
    };
    this.timeFilter = select(TIME_BANDS, TIME_BAND_KEYS, 'races.filter.timeTip');
    this.lapFilter = select(LAP_BANDS, LAP_BAND_KEYS, 'races.filter.kindTip');
    this.regionFilter = select([''], { '': 'races.filter.canton' }, 'races.filter.cantonTip', (region) => {
      const state = this.listState;
      state.region = region;
      if (region) state.byArea = state.areaBack = false;
    });
    this.regionFilter.classList.replace('race-filter', 'race-region');
    this.roleChoice = el('div', { className: 'race-roles' });
    this.roleChoice.setAttribute('role', 'group');
    this.roleChoice.setAttribute('aria-label', t('races.place.choice'));
    for (const role of ['', ...PLACE_ROLES] as const) {
      const count = el('small');
      const b = button('', '', () => {
        this.role = role;
        refilter();
      });
      b.append(t(ROLE_KEYS[role]), ' ', count);
      b.addEventListener('keydown', spacePresses);
      this.roleButtons.set(role, { button: b, count });
      this.roleChoice.append(b);
    }
    this.areaBox = el('input', { type: 'checkbox' });
    this.areaBox.addEventListener('change', () => {
      const state = this.listState;
      state.byArea = this.areaBox.checked;
      state.areaBack = false;
      state.decided = this.search.value.trim();
      this.area.take();
      refilter();
    });
    this.areaBox.addEventListener('keydown', (ev) => ev.stopPropagation());
    this.ownPlaces = host.settlements && new OwnRacePlaces({
      course: (id) => host.races.course(id),
      settlements: () => host.settlements!(),
      shown: () => host.mapOpen() && this.listShown && !this.currentPage(),
      changed: () => {
        if (!this.listShown) return;
        // a copy just made stays on the page, also when its places give it another place in the list
        if (this.copied && this.copied === this.picked) this.page = this.pageWith(this.copied);
        this.render();
        this.redraw?.();
      },
    });
    host.races.subscribe(() => {
      if (host.races.racing || host.races.editor) {
        host.roadEditor?.close();
        host.closeOthers?.();
      }
      this.render();
      if (this.fitWhenHere && this.fitWhenHere === this.picked) this.fitPicked();
      this.redraw?.();
    });
    this.render();
  }

  /** Whether the "Remove object" tool of a race being edited is in use. */
  get removing(): boolean {
    return !!this.editor && this.tool === 'remove';
  }

  private get editor(): RaceEditor | undefined {
    return this.host.races.editor;
  }

  /** The player's own races (shared races a plugin added are not in the list: they have their flag in the world and the start panel). */
  private own(): ReturnType<Races['list']> {
    return this.host.races.list().filter((r) => !r.shared);
  }

  /** The plugins' tabs in the bar's order: those that stand `first`, "My races", the others. */
  private tabs(): { id: string; title: string; page?: PluginPage }[] {
    const pages = this.host.tabs?.() ?? [];
    const of = (list: readonly PluginPage[]) => list.map((page) => ({ id: pageTab(page.id), title: page.title, page }));
    return [...of(pages.filter((p) => p.first)), { id: MY_RACES, title: t('races.tab.mine') }, ...of(pages.filter((p) => !p.first))];
  }

  /** The plugin page of the current tab (undefined: "My races"). */
  private currentPage(): PluginPage | undefined {
    return this.tabs().find((tab) => tab.id === this.tab)?.page;
  }

  /** A plugin page's races; undefined when it has none of its own (it shows only its content). */
  private tabRaces(page: PluginPage): readonly TabRace[] | undefined {
    if (!page.races) return undefined;
    try {
      return page.races();
    } catch (err) {
      console.error(`[plugins] races() of the races tab "${page.id}" failed`, err);
      return [];
    }
  }

  /** Every race of the current tab, unfiltered. */
  private entries(): Entry[] {
    const page = this.currentPage();
    if (!page) return this.own().map((r) => this.ownEntry(r));
    const races = this.tabRaces(page) ?? [];
    const own = races.some((r) => r.ownRace !== undefined) ? this.own() : [];
    return races.map((r) => this.tabEntry(r, own.find((o) => o.id === r.ownRace)));
  }

  private ownEntry(r: RaceSummary): Entry {
    const races = this.host.races;
    const est = races.estimate(r.id);
    const row = raceRow({ race: r, ...(races.resultsOf(r.id) ? { results: races.resultsOf(r.id) } : {}), ...(est ? { estimate: est } : {}), ...(races.mapBuild ? { build: races.mapBuild } : {}) });
    // asked with the whole race only (`Races.want`)
    const race = races.race(r.id);
    const board = race && this.host.hasBoards?.() ? this.host.board?.({ id: r.id, name: r.name, race }) : undefined;
    const places = this.ownPlaces?.of(r.id);
    return { id: r.id, name: r.name, ...(r.start ? { start: r.start } : {}), startable: r.startable, row, ...(board ? { board } : {}), ...(places ? { places } : {}), own: r, mine: r };
  }

  private tabEntry(tab: TabRace, mine: RaceSummary | undefined): Entry {
    const races = this.host.races;
    // flags, routes and estimates in this map's frame (the race may come from another block of the map)
    const d = races.toFrame(tab.doc);
    const est = d.start ? races.estimateFor(d) : undefined;
    const results = races.resultsOf(d.id);
    const race = { id: d.id, name: d.name, kind: d.kind, laps: d.laps, gates: d.checkpoints.length, ramps: d.ramps.length };
    const row = boardRow({ race, ...(results ? { results } : {}), ...(est ? { estimate: est } : {}), ...(races.mapBuild ? { build: races.mapBuild } : {}) }, tab.board);
    return { id: d.id, name: d.name, ...(d.start ? { start: d.start } : {}), startable: !!d.start, row, ...(tab.board ? { board: tab.board } : {}), ...(tab.places ? { places: tab.places } : {}), tab, ...(mine ? { mine } : {}) };
  }

  /**
   * The state of the current tab's list. "This area" starts on for "My races", and off for a plugin's list: the plugin
   * chose its races, so the player sees all of them first, and the map goes to them.
   */
  private get listState(): ListState {
    let state = this.listStates.get(this.tab);
    if (!state) this.listStates.set(this.tab, (state = { byArea: this.tab === MY_RACES, region: '' }));
    return state;
  }

  /** Whether "This area" chooses the races: the map leads, and the list follows. */
  private get byArea(): boolean {
    return this.listState.byArea;
  }

  /** The races the area, the search and the filters let through (all of them without any). */
  private shown(): Entry[] {
    // an unfinished race of the player's own stays in sight; in a plugin's list only a race that starts here counts
    const all = this.entries();
    return this.matching(this.byArea ? racesIn(all, this.area.box, this.tab === MY_RACES) : all, all);
  }

  /** The races of `list` the search and the filters let through; for a town those that start there come first. `all`: every race of the tab. `role`: what they do in that town. */
  private matching(list: readonly Entry[], all: readonly Entry[], role = this.role): Entry[] {
    const time = this.timeFilter.value as TimeBand;
    const laps = this.lapFilter.value as LapBand;
    const { region } = this.listState;
    const town = townOf(all, this.search.value);
    const found = filterRaces(list, this.search.value).filter(
      (e) => inTimeBand(e.row.time?.seconds, time) && inLapBand(e.row, laps) && (!region || regionsOf(e.places).includes(region)) && (!town || !role || rolesIn(e.places, town).includes(role)),
    );
    return town ? sortByRole(found, town) : found;
  }

  /** The player stopped typing. (Without a change nothing is drawn: an open choice would close.) */
  private typed(): void {
    this.typing = undefined;
    if (!this.listShown || !this.townChanged(this.entries())) return;
    this.page = 0;
    this.render();
    // the map goes to the races of the town, but not away from an open one
    if (!this.picked) this.fitPage();
  }

  /**
   * A town in the search switches "This area" off: it is somewhere else most of the time, and the map would hide its
   * races. The end of the search brings it back. Answers whether the box changed.
   */
  private townChanged(all: readonly Entry[]): boolean {
    const state = this.listState;
    const query = this.search.value.trim();
    if (!query) {
      const back = !!state.areaBack;
      if (back) {
        state.byArea = true;
        // the map on screen, not the one from before a click on a race
        this.area.take();
      }
      state.town = state.decided = undefined;
      state.areaBack = false;
      return back;
    }
    const town = this.typing || query === state.decided ? undefined : townOf(all, query);
    if (!town || JSON.stringify(town) === JSON.stringify(state.town)) return false;
    state.town = town;
    if (!state.byArea) return false;
    state.byArea = false;
    state.areaBack = true;
    return true;
  }

  /** The cantons, then the countries, with the number of their races; a chosen one that no race touches any more is let go (not while a host's list is empty: it may be loading). */
  private updateRegions(all: readonly Entry[]): void {
    const counts = countRegions(all);
    const state = this.listState;
    if (state.region && all.length && !counts.has(state.region)) state.region = '';
    const abroad = (code: string): boolean => code !== code.toUpperCase();
    const regions = [...counts].map(([code, count]) => ({ code, count, name: regionName(code) })).sort((a, b) => Number(abroad(a.code)) - Number(abroad(b.code)) || a.name.localeCompare(b.name, activeLocale()));
    const texts = [t('races.filter.canton'), ...regions.map(({ name, count }) => t('races.filter.cantonCount', { name, count }))];
    const now = [...this.regionFilter.options].map((o) => o.textContent);
    // (an open list would close when its choices are made anew)
    if (now.join('\n') !== texts.join('\n')) this.regionFilter.replaceChildren(...texts.map((text, i) => el('option', { value: regions[i - 1]?.code ?? '', textContent: text })));
    this.regionFilter.value = state.region;
    this.regionFilter.hidden = !regions.length;
    this.search.placeholder = t(regions.length ? 'races.list.searchPlaces' : 'races.list.search');
    this.search.setAttribute('aria-label', this.search.placeholder);
  }

  /** The line under the search while it is a town. */
  private updateRoles(list: readonly Entry[], all: readonly Entry[]): HTMLElement[] {
    const town = townOf(all, this.search.value);
    if (!town) return [];
    const there = this.matching(list, all, '');
    for (const [role, { button: b, count }] of this.roleButtons) {
      const n = role ? there.filter((e) => rolesIn(e.places, town).includes(role)).length : there.length;
      count.textContent = String(n);
      b.hidden = !!role && !n && role !== this.role;
      b.classList.toggle('active', role === this.role);
      b.setAttribute('aria-pressed', String(role === this.role));
    }
    return [this.roleChoice];
  }

  /** The races of the list's current page (their start flags show while the list does). */
  private pageRaces(): Entry[] {
    const shown = this.shown();
    const span = pageOf(shown.length, this.page);
    return shown.slice(span.from, span.to);
  }

  /** Lists the races of the new area, from the first page; nothing while they are the same. */
  private followArea(): void {
    if (!this.listShown || !this.byArea || idsOf(this.shown()) === this.listed) return;
    this.page = 0;
    this.render();
  }

  /** Shows the start flags of the list's page on the map: all of them in view, one centred. Not with "This area". */
  private fitPage(): void {
    if (!this.listShown || !this.host.fit || this.byArea) return;
    const starts = this.pageRaces().flatMap((r) => (r.start ? [r.start] : []));
    if (!starts.length) return;
    const xs = starts.map((p) => p.x);
    const zs = starts.map((p) => p.z);
    // the cloth and the name stand to the right of and above the foot: a little room for them is in the map's margin
    this.host.fit({ minX: Math.min(...xs), minZ: Math.min(...zs), maxX: Math.max(...xs), maxZ: Math.max(...zs) }, this.panelEdge());
    this.redraw?.();
  }

  /** Where the races panel ends on the left of the map (viewport x and y), while it shows. */
  private panelEdge(): { cover?: number; below?: number } {
    if (!this.panel.isConnected || !this.panel.offsetWidth) return {};
    const { right, bottom } = this.panel.getBoundingClientRect();
    return { cover: right, below: bottom };
  }

  /** The list and the other races' flags show: opened, and no race is being edited (a new one included), so the editor stands alone; nor driven. */
  private get listShown(): boolean {
    return this.listOpen && !this.editor && !this.driven;
  }

  /** A race is on: only its box shows, and a click on the map chooses a point to go to, as without any panel. Not during a test drive of the edited race: the editor stays. */
  private get driven(): boolean {
    return this.host.races.racing && !this.host.races.testing;
  }

  /** Shows or hides the race list and the start flags; it opens on "My races" while the player has races, else on the first tab that stands before it. */
  toggleList(open = !this.listOpen): void {
    if (open) {
      this.host.roadEditor?.close();
      this.host.closeOthers?.();
    }
    if (open && !this.listOpen) {
      const first = this.tabs()[0]!;
      this.tab = this.own().length ? MY_RACES : first.id;
      this.page = 0;
      this.area.take();
      // the stats are loaded again each time the list opens
      this.stats?.reset();
    }
    this.listOpen = open;
    if (!open) this.picked = undefined;
    this.render();
    if (open) this.fitPage();
    this.redraw?.();
    if (open) queueMicrotask(() => this.search.focus());
  }

  /** The race whose box shows, in this map's frame: its course is on the map. */
  private pickedRace(): RaceDoc | undefined {
    if (!this.picked || !this.listShown) return undefined;
    const page = this.currentPage();
    if (!page) return this.own().some((r) => r.id === this.picked) ? this.host.races.race(this.picked) : undefined;
    const tab = this.tabRaces(page)?.find((r) => r.doc.id === this.picked);
    return tab && this.host.races.toFrame(tab.doc);
  }

  /** Shows the picked race's whole course beside the panel. */
  private fitPicked(): void {
    const race = this.pickedRace();
    this.fitWhenHere = race ? undefined : this.picked;
    const box = race && courseBox(race, (a, b) => this.route(a, b));
    if (!box) return;
    // the list stays as it is
    this.area.keep();
    // without fit: centred
    if (this.host.fit) this.host.fit(box, { minMpp: 1, ...this.panelEdge() });
    else this.host.centre?.((box.minX + box.maxX) / 2, (box.minZ + box.maxZ) / 2);
  }

  /** Shows a race on top of the panel and its course on the map beside the panel. */
  private showRace(id: string): void {
    const r = this.entries().find((x) => x.id === id);
    if (!r) return;
    this.picked = id;
    this.confirmDelete = undefined;
    this.render();
    // the box is above the list: the focus goes with it, so that Tab goes on to its actions
    this.revealPicked()?.focus({ preventScroll: true });
    this.fitPicked();
    this.redraw?.();
  }

  // ---------------------------------------------------------------- the panel

  render(): void {
    // read before the parts are built: moving a field into a new row blurs it
    const active = document.activeElement;
    const inRace = focusKey(this.panel, active);
    const races = this.host.races;
    const e = this.driven ? undefined : this.editor;
    const list = this.own();
    this.updateTopButton(list.length);
    // the title row: "Races" with its × while the list or the editor is open
    const close = e ? closeButton(t('races.button.stopEditingTip'), () => races.closeEditor()) : this.listShown ? closeButton(t('races.list.hideTip'), () => this.toggleList(false)) : undefined;
    if (!e) this.nameField = undefined;
    const tabs = this.tabs();
    if (!tabs.some((tab) => tab.id === this.tab)) this.tab = MY_RACES;
    const page = this.currentPage();
    const tabRaces = page && this.tabRaces(page);
    // before the entries: a race that lost its start has no places any more
    if (this.listShown && !page) this.ownPlaces?.want(list.map((r) => r.id));
    const all = this.listShown ? this.entries() : [];
    const otherArea = this.listShown && this.townChanged(all);
    if (otherArea) this.page = 0;
    if (this.listShown) this.updateRegions(all);
    const shown = this.listShown ? this.shown() : [];
    this.listed = idsOf(shown);
    const span = pageOf(shown.length, this.page);
    this.page = span.page;
    let picked = this.listShown && this.picked ? all.find((r) => r.id === this.picked) : undefined;
    if (!picked && this.picked && this.pickedMine) picked = all.find((r) => r.mine?.id === this.pickedMine);
    if (picked) this.picked = picked.id;
    if (picked || !this.picked) this.pickedMine = picked?.mine?.id;
    // the question is for one race in one place: never the answer for another one
    if (this.confirmDelete !== (picked && this.deleteKey(picked))) this.confirmDelete = undefined;
    // the Best column: a tab's races always have their boards; the player's own when a plugin gives boards
    const cols: Columns = { board: page ? !!tabRaces : !!this.host.hasBoards?.(), plays: !!this.stats && !!this.host.hasStats?.() };
    const onPage = shown.slice(span.from, span.to);
    const town = townOf(all, this.search.value);
    const rows = onPage.map((r) => this.tableRow(r, cols, town));
    races.want([...onPage, ...(picked ? [picked] : [])].flatMap((r) => (r.mine && r.mine.id !== r.id ? [r.id, r.mine.id] : [r.id])));
    const roads = this.host.roadEditor;
    const parts: HTMLElement[] = close ? [titleRow(t('races.panel.title'), close, 'race-head')] : [];
    if (roads && !this.listOpen && !e && !this.driven) parts.push(roads.panel);
    if (this.driven) parts.push(this.runBox());
    if (picked) parts.push(this.pickedBox(picked));
    const visible = this.listShown ? page : undefined;
    if (visible && visible !== this.pageShown) {
      try {
        visible.onShow?.();
      } catch (err) {
        console.error(`[plugins] onShow of the races tab "${visible.id}" failed`, err);
      }
    }
    this.pageShown = visible;
    const table = this.listShown && (!page || !!tabRaces);
    if (this.listShown) parts.push(this.tabBar(tabs, table));
    if (table) {
      // the field itself stays mounted between renders, so typing in it is never interrupted
      if (all.length) parts.push(this.search, ...this.updateRoles(this.byArea ? racesIn(all, this.area.box, !page) : all, all));
      if (rows.length) parts.push(tableOf(rows, cols));
      // the host's stats of this page: one load per page (nothing while it is the same page)
      if (cols.plays) this.stats?.want(onPage.map((r) => r.id));
      if (!page && !list.length) parts.push(el('p', { className: 'small', textContent: t('races.list.empty') }));
      else if (all.length && !shown.length) {
        const query = this.search.value.trim();
        const filtered = !!this.timeFilter.value || !!this.lapFilter.value || !!this.listState.region || !!this.role;
        // races elsewhere would do: the area is the reason
        const elsewhere = this.byArea && this.matching(all, all).length > 0;
        const none = elsewhere ? t(filtered || query ? 'races.list.noAreaMatch' : 'races.list.noneInArea') : filtered || !query ? t('races.list.noFilterMatch') : t(this.regionFilter.hidden ? 'races.list.noMatch' : 'races.list.noMatchPlaces', { query });
        parts.push(el('p', { className: 'small', textContent: none }));
      }
      if (span.pages > 1) parts.push(this.pager(span, shown.length));
    }
    if (visible) parts.push(visible.content);
    if (e && races.testing) parts.push(this.testLine(e));
    if (e) parts.push(this.editPanel(e));
    // nothing to show (the list closed, no roads panel): no empty box
    this.panel.hidden = parts.every((p) => p.hidden);
    this.panel.classList.toggle('collapsed', this.driven || (!roads?.open && !this.listOpen && !e));
    this.panel.classList.toggle('with-table', table && rows.length > 0);
    const focused = active === this.search || active === this.timeFilter || active === this.lapFilter || active === this.regionFilter || active === this.areaBox || this.roleChoice.contains(active) ? active : undefined;
    const naming = !!this.nameField && active === this.nameField;
    syncChildren(this.panel, parts);
    if (focused?.isConnected) (focused as HTMLElement).focus();
    if (naming && this.nameField?.isConnected) this.nameField.focus();
    if (inRace) this.focusRace(inRace);
    // (as in `typed`)
    if (otherArea && !this.picked) this.fitPage();
  }

  /** Puts the focus back on a control of a race's row or box (the box itself when it is not there any more). */
  private focusRace({ box, id, label }: NonNullable<ReturnType<typeof focusKey>>): void {
    const holder = [...this.panel.querySelectorAll<HTMLElement>(box ? '.race-picked[data-race]' : 'tr[data-race]')].find((h) => h.dataset.race === id);
    if (!holder) return;
    const control = [...holder.querySelectorAll('button')].find((b) => labelOf(b) === label);
    (control ?? holder).focus({ preventScroll: true });
  }

  /** The button beside the map's search: how many races the player has, and whether the list shows (the editor stands in its place). */
  private updateTopButton(count: number): void {
    const b = this.topButton;
    b.textContent = count ? t('races.panel.titleCount', { count }) : t('races.panel.title');
    b.title = t(this.listShown ? 'races.list.hideTip' : 'races.list.showTip');
    b.setAttribute('aria-expanded', String(this.listShown));
    b.classList.toggle('active', this.listShown);
    b.disabled = !!this.editor || this.driven;
  }

  /** A race's row of the table: name (a click shows its box), kind, gates, time, plays, best times, and the host's first buttons, start, teleport and route. All other actions are in the box. */
  private tableRow(r: Entry, cols: Columns, town: Town | undefined): HTMLTableRowElement {
    const own = r.own;
    const editing = !!own && this.editor?.race.id === r.id;
    const picked = this.picked === r.id;
    const notes = own ? [...(own.problem ? [t('races.info.problem', { problem: own.problem })] : []), ...(own.unsaved ? [t('races.info.unsaved')] : []), ...(own.mismatch ? [own.mismatch] : [])] : [];
    // without Start, and nothing else to say why: what a host's disabled button says
    if (!r.startable && !notes.length) notes.push(...this.disabledReasons(r));
    if (editing) notes.push(t('races.button.editing'));
    // why it is in the list of a town
    const here = town ? rolesIn(r.places, town).map((role) => t(ROLE_KEYS[role])) : [];
    const stats = cols.plays ? this.stats?.get(r.id) : undefined;
    const open = (): void => (this.picked === r.id ? this.closePicked() : this.showRace(r.id));
    const row = rowOf(
      {
        name: [nameOf(r.name, open, picked), ...(here.length ? [el('small', { className: 'race-here', textContent: here.join(' · ') })] : []), ...(notes.length ? [el('small', { textContent: notes.join(' · ') })] : [])],
        row: r.row,
        ramps: own ? own.ramps : r.row.ramps,
        time: timeCell(r.row, stats),
        stats,
        board: r.board,
        actions: el('div', { className: 'race-actions' }, ...this.firstButtons(r), ...this.goButtons(r)),
        className: [...(editing ? ['editing'] : []), ...(picked ? ['picked'] : [])].join(' '),
      },
      cols,
    );
    row.dataset.race = r.id;
    return row;
  }

  /** The "All times" icon of a race (its leaderboard dialog), when the host can open it. */
  private boardButton(r: Entry): HTMLButtonElement[] {
    const open = this.host.openBoard;
    if (!open) return [];
    const own = (): void => void this.host.races.whole(r.id).then((race) => race && open({ id: r.id, name: r.name, race }));
    return [iconButton('board', t('races.board.openTip'), () => (r.tab ? open({ id: r.id, name: r.name, race: structuredClone(r.tab.doc) }) : own()))];
  }

  /** The host's buttons of a race: `races.raceActions` of the player's own one (also when there are none now), else `TabRace.buttons`. */
  private hostButtons({ mine, tab }: Pick<Entry, 'mine' | 'tab'>): readonly PluginButton[] {
    // they come with the whole race (`Races.want`); until then a tab's race has its own
    const race = mine && this.host.races.race(mine.id);
    const actions = race && this.host.raceButtons?.({ id: mine.id, name: mine.name, race });
    return actions ?? (tab?.buttons ?? []).map((b) => ({ ...b, onClick: () => this.call(() => b.onClick()) }));
  }

  /** The host's buttons that stand first in a race's row (`place: 'first'`); a race of the player's own has them once it is read whole. */
  private firstButtons(r: Pick<Entry, 'mine' | 'tab'>): HTMLButtonElement[] {
    return this.hostButtons(r).flatMap((b) => (b.place === 'first' ? [firstButton(b)] : []));
  }

  /**
   * What the disabled buttons of a host's tab say: why its race cannot be started, on a race without Start. Not for the
   * player's own races: the engine knows their reason, and a disabled button there says why its own action is off.
   */
  private disabledReasons(r: Entry): string[] {
    return (r.tab?.buttons ?? []).flatMap((b) => (b.disabled ? [b.title || b.label] : []));
  }

  /** Start, Teleport to start and Route to its start of a race (the first actions of its row and its box). */
  private goButtons(r: Entry): HTMLButtonElement[] {
    const start = r.start;
    const tab = r.tab;
    const teleport = tab
      ? () => this.call(() => tab.goToStart())
      : this.host.teleport && start
        ? () => this.host.teleport!(start.x, start.z, t('races.dest.teleport', { name: r.name }), r.id)
        : undefined;
    return [
      ...(r.startable ? [this.startButton(r)] : []),
      ...(teleport && start ? [iconButton('teleport', t('races.button.teleportTip'), teleport)] : []),
      iconButton('route', t('races.button.routeTip'), () => start && this.host.setDestination(start.x, start.z, t('races.dest.start', { name: r.name }), r.id), !start),
    ];
  }

  /** Runs a plugin's callback; what it throws is logged. */
  private call(fn: () => void): void {
    try {
      fn();
    } catch (err) {
      console.error('[plugins] a races tab action failed', err);
    }
  }

  /** The tabs, with New directly after "My races", and, with the table, "This area" and the filters by time and by kind, on one line. */
  private tabBar(tabs: readonly { id: string; title: string }[], filters: boolean): HTMLElement {
    const line = el('div', { className: 'race-tab-line' });
    const bar = el('div', { className: 'race-tabs' });
    bar.setAttribute('role', 'tablist');
    for (const { id, title } of tabs) {
      const b = button(title, title, () => {
        if (id !== this.tab) {
          this.page = 0;
          this.picked = undefined;
          // the other list may have moved the map to its races
          this.area.take();
        }
        this.tab = id;
        // a click on the open page shows it again (its onShow refreshes it)
        this.pageShown = undefined;
        this.render();
        this.fitPage();
        this.redraw?.();
      });
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(id === this.tab));
      b.classList.toggle('active', id === this.tab);
      bar.append(b);
      if (id === MY_RACES) bar.append(button(t('races.button.new'), t('races.button.newTip'), () => this.create()));
    }
    line.append(bar);
    if (filters) {
      this.areaBox.checked = this.byArea;
      const area = el('label', { className: 'race-area', title: t('races.filter.areaTip') }, this.areaBox, el('span', { textContent: t('races.filter.area') }));
      line.append(el('div', { className: 'race-filters' }, area, this.regionFilter, this.timeFilter, this.lapFilter));
    }
    return line;
  }

  /** Makes a new race; the list shows it on "My races" once the editor closes. */
  private create(): void {
    this.tab = MY_RACES;
    this.page = 0;
    this.picked = undefined;
    // the new race is listed where the map is now
    this.area.take();
    void this.host.races.create();
  }

  /** Previous / next page and where in the list this page is. */
  private pager(span: ReturnType<typeof pageOf>, total: number): HTMLElement {
    const go = (p: number) => {
      this.page = p;
      this.picked = undefined;
      this.render();
      this.fitPage();
      this.panel.querySelector('.race-table')?.scrollIntoView({ block: 'start' });
    };
    return el(
      'div',
      { className: 'race-pager' },
      button(t('races.pager.previous'), t('races.pager.previousTip'), () => go(span.page - 1), span.page === 0),
      el('small', { textContent: t('races.pager.where', { from: span.from + 1, to: span.to, total, page: span.page + 1, pages: span.pages }) }),
      button(t('races.pager.next'), t('races.pager.nextTip'), () => go(span.page + 1), span.page >= span.pages - 1),
    );
  }

  /** At the top of the editor while its race is test-driven; nothing is lost with a test drive, so "End test" does not ask. */
  private testLine(e: RaceEditor): HTMLElement {
    return el(
      'div',
      { className: 'race-testing' },
      el('span', { textContent: t('races.run.testing', { name: e.race.name }) }),
      button(t('races.run.endTest'), t('races.run.endTestTip'), () => this.host.races.testing && this.host.races.abort('')),
    );
  }

  /** While a race is on: its name and "End race", which asks first in a dialog. */
  private runBox(): HTMLElement {
    const run = this.host.races.run!;
    const name = run.race.name;
    const end = () =>
      this.host.confirm(t(run.counts ? 'races.run.endRaceAsk' : 'races.run.endTestAsk', { name }), () => {
        if (this.host.races.racing) this.host.races.abort(t('races.run.ended'));
      });
    return el(
      'div',
      { className: 'race-picked race-running' },
      el('div', { className: 'race-title', textContent: t(run.counts ? 'races.run.racing' : 'races.run.testing', { name }) }),
      el('small', { textContent: t('races.run.alsoKeys', { keys: this.host.keys('race-abort') }) }),
      el('div', { className: 'map-buttons' }, button(t('races.run.end'), t('races.run.endTip'), end)),
    );
  }

  private startButton(r: Entry): HTMLButtonElement {
    const tab = r.tab;
    const b = iconButton('start', t('races.button.startTip', { name: r.name }), () => (tab ? this.call(() => tab.start()) : this.host.startRace(r.id)));
    b.classList.add('race-start-button');
    return b;
  }

  /** The race that a click on "Delete" asks about: the tab, the entry and the saved race that goes. */
  private deleteKey({ id, mine }: Entry): string | undefined {
    return mine && [this.tab, id, mine.id].join('\n');
  }

  /** What "Delete" does to a race of the player's own, and what stays; `plain`: it only goes into the trash folder. */
  private deleteWords({ id, name }: Pick<RaceSummary, 'id' | 'name'>, tab: TabRace | undefined): { tip: string; plain: boolean } {
    const { deletesForGood } = this.host.races;
    const isPublic = tab || !this.host.isPublic ? !!tab : this.host.isPublic({ id, name, race: this.host.races.race(id) });
    const words = [t(deletesForGood ? 'races.button.deleteForGoodTip' : 'races.button.deleteTip'), ...(isPublic === false ? [] : [t(isPublic ? 'races.button.deletePublicTip' : 'races.button.deleteMaybePublicTip')])];
    return { tip: words.join(' '), plain: !deletesForGood && words.length === 1 };
  }

  /** The race whose name or start flag was clicked: its facts and times, and all its actions (delete asks once more, in words, with a × to keep the race). */
  private pickedBox(r: Entry): HTMLElement {
    const races = this.host.races;
    const row = r.row;
    const own = r.own;
    const mine = r.mine;
    const blocked = own && !own.startable && own.start ? races.promptFor(r.id, 'drive')?.reason : undefined;
    const why = r.startable ? [] : [...new Set([...(blocked ? [blocked] : []), ...this.disabledReasons(r)])];
    const facts = [kindText(row), ...(row.length !== undefined ? [formatDistance(row.length)] : []), ...(r.tab?.owner ? [t('races.info.by', { owner: r.tab.owner })] : [])].join(' · ');
    const labelled = (label: string, value: HTMLElement) => el('div', { className: 'race-picked-time' }, el('small', { textContent: label }), value);
    const confirming = !!mine && this.confirmDelete === this.deleteKey(r);
    const words = mine && this.deleteWords(mine, r.tab);
    const deleteTip = words?.tip ?? '';
    const remove = () => {
      if (!confirming) {
        this.confirmDelete = this.deleteKey(r);
        this.render();
        return;
      }
      this.confirmDelete = undefined;
      // (a published copy stays in the tab, and in its box)
      if (!r.tab) this.picked = undefined;
      void races.remove(mine!.id);
    };
    const keep = () => {
      this.confirmDelete = undefined;
      this.render();
    };
    const del = confirming
      ? [el('span', { className: 'race-confirm' }, button(t('races.button.reallyDelete'), deleteTip, remove), closeButton(t('races.button.keepRace'), keep))]
      : mine
        ? [iconButton('delete', deleteTip, remove)]
        : [];
    const boardColumn = r.tab ? true : !!this.host.hasBoards?.();
    const box = el(
      'div',
      { className: 'race-picked', tabIndex: -1 },
      titleRow(el('div', { className: 'race-title', textContent: `⚑ ${r.name}` }), closeButton(t('races.button.closeBox'), () => this.closePicked()), 'race-head'),
      el(
        'div',
        { className: 'race-picked-facts' },
        el('small', { textContent: facts }),
        labelled(t('races.table.time'), timeCell(row, this.host.hasStats?.() ? this.stats?.get(r.id) : undefined)),
        ...(boardColumn ? [labelled(t('races.table.boardBest'), boardBestCell(r.board))] : []),
        labelled(t('races.table.best'), bestCell(row)),
      ),
      ...why.map((text) => el('small', { className: 'race-why', textContent: text })),
      el(
        'div',
        { className: 'race-actions' },
        ...this.goButtons(r),
        ...this.boardButton(r),
        ...this.hostButtons(r).map(toButton),
        ...(mine
          ? [
              iconButton('duplicate', t('races.button.duplicateTip'), () => void this.duplicate(mine.id)),
              iconButton('edit', t('races.button.editTip'), () => {
                this.picked = undefined;
                void races.edit(mine.id);
              }),
              ...del,
            ]
          : []),
      ),
      ...(confirming && !words?.plain ? [el('small', { className: 'race-why', textContent: deleteTip })] : []),
    );
    box.dataset.race = r.id;
    box.setAttribute('role', 'region');
    box.setAttribute('aria-label', r.name);
    return box;
  }

  /** Copies a race of the player's own; from a host's tab the player goes to the copy, which stands in "My races". */
  private async duplicate(id: string): Promise<void> {
    const from = this.tab;
    const copy = await this.host.races.duplicate(id);
    if (!copy || from === MY_RACES || this.tab !== from || !this.listShown) return;
    this.tab = MY_RACES;
    // the copy stands in the list: neither the part of the map that was on screen, nor what was searched for in the other list, nor an earlier filter hides it
    this.listState.byArea = this.listState.areaBack = false;
    if (!this.shown().some((r) => r.id === copy.id)) this.clearFilters();
    this.copied = copy.id;
    this.page = this.pageWith(copy.id);
    this.showRace(copy.id);
  }

  /** The page of the list that has race `id`; the current one when none has it. */
  private pageWith(id: string): number {
    const at = this.shown().findIndex((r) => r.id === id);
    return at < 0 ? this.page : Math.floor(at / PAGE_SIZE);
  }

  /** The current list without a search and filters. */
  private clearFilters(): void {
    clearTimeout(this.typing);
    this.typing = undefined;
    this.search.value = this.timeFilter.value = this.lapFilter.value = this.listState.region = this.role = '';
  }

  /** Closes the picked race's box. */
  private closePicked(): void {
    const id = this.picked;
    // the focus was in the box: it goes back to the race's name in the list
    const back = !!this.panel.querySelector('.race-picked[data-race]')?.contains(document.activeElement);
    this.picked = undefined;
    this.confirmDelete = undefined;
    this.render();
    if (back) [...this.panel.querySelectorAll<HTMLElement>('tr[data-race]')].find((row) => row.dataset.race === id)?.querySelector<HTMLElement>('.race-link')?.focus();
    this.redraw?.();
  }

  /** Scrolls the list as little as needed for the box to show. */
  private revealPicked(): HTMLElement | null {
    const box = this.panel.querySelector<HTMLElement>('.race-picked[data-race]');
    box?.scrollIntoView({ block: 'nearest' });
    return box;
  }

  /** The race start flag under (x, z) within 16 px (not the edited race's), if any. */
  private flagAt(x: number, z: number, mpp: number): string | undefined {
    let best: string | undefined;
    let bestD = 16 * mpp;
    if (!this.listShown) return undefined;
    for (const r of this.pageRaces()) {
      if (!r.start || r.id === this.editor?.race.id) continue;
      // the flag stands above its foot: the foot and the cloth count
      const d = Math.min(Math.hypot(r.start.x - x, r.start.z - z), Math.hypot(r.start.x + 7 * mpp - x, r.start.z - 17 * mpp - z));
      if (d < bestD) {
        bestD = d;
        best = r.id;
      }
    }
    return best;
  }

  /** Selects the start flag under (x, z) (when no race is edited); true when there was one. */
  private pickFlag(x: number, z: number, mpp: number): boolean {
    if (this.editor) return false;
    const id = this.flagAt(x, z, mpp);
    if (id === this.picked) return !!id;
    this.picked = id;
    this.confirmDelete = undefined;
    this.render();
    this.revealPicked();
    this.fitPicked();
    this.redraw?.();
    return !!id;
  }

  private editPanel(e: RaceEditor): HTMLElement {
    const r = e.race;
    // another race opened: its name is not being changed
    if (this.editedId !== r.id) this.nameField = undefined;
    const box = el('div', { className: 'race-edit' });
    // the editor's × is in the panel's title row ("Races"); here the race's name, changed by a click
    // the host's first buttons at the right of it: they are about the saved race, so not while it has unsaved changes
    const first = e.dirty || this.nameField ? [] : this.firstButtons({ mine: r });
    box.append(el('div', { className: 'race-name-row' }, this.nameHead(e), ...first));
    const est = estimateBox(this.host.races, r);
    if (est) box.append(est);
    // race settings
    const kind = el('select', { className: 'race-select' }, el('option', { value: 'sprint', textContent: t('races.kind.sprint'), selected: r.kind === 'sprint' }), el('option', { value: 'circuit', textContent: t('races.kind.circuit'), selected: r.kind === 'circuit' }));
    kind.setAttribute('aria-label', t('races.table.kind'));
    kind.addEventListener('change', () => e.setKind(kind.value === 'circuit' ? 'circuit' : 'sprint'));
    box.append(el('div', { className: 'race-row' }, kind, r.kind === 'circuit' ? numberField(t('races.field.laps'), r.laps, { min: 1, max: LIMITS.laps.max, step: 1 }, (v) => e.setLaps(v)) : ''));
    box.append(numberField(t('races.field.defaultWidth'), r.gateWidth, { ...LIMITS.gateWidth, step: 0.5, unit: 'm' }, (v) => e.setDefaultWidth(v)));
    const show = el('input', { type: 'checkbox', checked: r.showRamps });
    show.addEventListener('change', () => e.setShowRamps(show.checked));
    box.append(el('label', { className: 'race-field' }, show, el('span', { textContent: t('races.field.showRamps') })));
    // tools: Start and Finish only until placed, Checkpoint and Finish once there is a start
    if (this.editedId !== r.id) {
      this.editedId = r.id;
      this.toolNote = undefined;
      if (!r.start) this.tool = 'start';
    }
    this.tool = usableTool(r, this.tool);
    box.append(
      el(
        'div',
        { className: 'race-tools' },
        ...this.tools().flatMap((tool) => {
          const state = toolState(r, tool.id);
          if (state === 'hidden') return [];
          const b = button(t(tool.label), state === 'needs-start' ? t('races.tool.needStart') : t(tool.tip, { key: tool.key }), () => this.useTool(tool.id), state === 'needs-start');
          if (this.tool === tool.id) b.classList.add('active');
          return [b];
        }),
      ),
    );
    if (this.toolNote) box.append(el('small', { className: 'race-tool-note', textContent: this.toolNote }));
    const removal = this.host.removalPanel?.(this.tool === 'remove');
    if (removal) box.append(removal);
    // the selection
    const s = e.selection;
    const p = e.pose(s);
    const sel = el('div', { className: 'race-selection' }, el('div', { className: 'race-title', textContent: selectionLabel(s) }));
    if (s && p) {
      sel.append(el('small', { textContent: t('races.select.dragHint') }));
      const width = e.widthOf(s);
      if (s.kind !== 'ramp' && width !== undefined) {
        const own = t(s.kind === 'start' ? 'races.width.start' : (s.kind === 'finish' ? r.finish?.width : r.checkpoints[s.index]?.width) !== undefined ? 'races.width.custom' : 'races.width.default');
        sel.append(numberField(t('races.field.width'), width, { ...LIMITS.gateWidth, step: 0.5, unit: `m · ${own}` }, (v) => e.setWidth(v)));
        if (s.kind !== 'start') sel.append(button(t('races.button.useDefault'), t('races.button.useDefaultTip', { width: r.gateWidth }), () => e.useDefaultWidth()));
      }
      sel.append(numberField(t('races.field.heading'), heading(p.yaw), { min: 0, max: 359, step: 5, unit: t('races.field.headingUnit') }, (v) => e.rotate(yawOfHeading(v))));
      if (s.kind === 'checkpoint') sel.append(orderField(e, s.index), toneField(e, s.index));
      if (s.kind === 'ramp') {
        const ramp = r.ramps[s.index]!;
        sel.append(numberField(t('races.field.length'), ramp.length, { ...RAMP_LIMITS.length, step: 0.5, unit: 'm' }, (v) => e.setRamp(s.index, { length: v })));
        sel.append(numberField(t('races.field.width'), ramp.width, { ...RAMP_LIMITS.width, step: 0.5, unit: 'm' }, (v) => e.setRamp(s.index, { width: v })));
        sel.append(numberField(t('races.field.steepness'), ramp.angle, { ...RAMP_LIMITS.angle, step: 0.5, unit: t('races.field.steepnessUnit') }, (v) => e.setRamp(s.index, { angle: v })));
        sel.append(el('small', { textContent: t('races.ramp.top', { height: (ramp.length * Math.tan((ramp.angle * Math.PI) / 180)).toFixed(1) }) }));
        const mode = el('select', { className: 'race-select' }, ...(['off', 'percent', 'target', 'add'] as BoostMode[]).map((m) => el('option', { value: m, textContent: boostModeText(m), selected: ramp.boost.mode === m })));
        mode.setAttribute('aria-label', t('races.field.boost'));
        mode.addEventListener('change', () => {
          const m = mode.value as BoostMode;
          e.setRamp(s.index, { boost: { mode: m, value: m === 'off' ? ramp.boost.value : ramp.boost.mode === m ? ramp.boost.value : BOOST_DEFAULTS[m] } });
        });
        sel.append(mode);
        if (ramp.boost.mode !== 'off') {
          const lim = RAMP_LIMITS.boost[ramp.boost.mode];
          sel.append(numberField(t('races.field.boost'), ramp.boost.value, { ...lim, step: ramp.boost.mode === 'percent' ? 5 : 5, unit: ramp.boost.mode === 'percent' ? '%' : 'km/h' }, (v) => e.setRamp(s.index, { boost: { mode: ramp.boost.mode, value: v } })));
        }
        sel.append(el('small', { textContent: boostLabel(ramp.boost) }));
      }
      const buttons: HTMLElement[] = [];
      if (s.kind === 'checkpoint') buttons.push(button(t('races.button.insertAfter'), t('races.button.insertAfterTip'), () => e.insertAfter(s.index)));
      buttons.push(button(t('races.button.delete'), t('races.button.deleteSelectionTip'), () => e.remove()));
      sel.append(el('div', { className: 'map-buttons' }, ...buttons));
      if (s.kind === 'checkpoint') {
        sel.append(
          el(
            'div',
            { className: 'map-buttons' },
            button(t('races.button.moveBack'), t('races.button.moveBackTip'), () => e.reorder(s.index, s.index - 1), s.index === 0),
            button(t('races.button.moveForward'), t('races.button.moveForwardTip'), () => e.reorder(s.index, s.index + 1), s.index >= r.checkpoints.length - 1),
          ),
        );
      }
      if (this.tool === 'checkpoint') sel.append(el('small', { className: 'race-insert', textContent: t('races.select.insert', { what: e.insertText }) }));
    } else {
      const hint = { select: 'races.select.hintSelect', remove: 'races.select.hintRemove', checkpoint: 'races.select.hintCheckpoint', start: 'races.select.hintStart', finish: 'races.select.hintFinish', ramp: 'races.select.hintRamp' } as const satisfies Record<Tool, EngineKey>;
      const inherit = t(e.inheritedWidth !== undefined ? 'races.select.inheritCustom' : 'races.select.inherit', { width: e.inheritedWidth ?? r.gateWidth });
      sel.append(el('small', { textContent: `${t(hint[this.tool], { what: e.insertText })} ${inherit}` }));
    }
    sel.append(
      el(
        'div',
        { className: 'map-buttons race-steps' },
        button(t('races.button.firstPoint'), t('races.button.firstPointTip'), () => this.stepAndCentre(() => e.stepToEnd('first')), !e.items().length),
        button(t('races.button.previousPoint'), t('races.button.previousPointTip'), () => this.stepAndCentre(() => e.step(-1)), !e.items().length),
        button(t('races.button.nextPoint'), t('races.button.nextPointTip'), () => this.stepAndCentre(() => e.step(1)), !e.items().length),
        button(t('races.button.lastPoint'), t('races.button.lastPointTip'), () => this.stepAndCentre(() => e.stepToEnd('last')), !e.items().length),
      ),
    );
    box.append(sel);
    box.append(
      el(
        'div',
        { className: 'map-buttons' },
        button(t('races.button.undo'), t('races.button.undoTip'), () => e.undo(), !e.canUndo),
        button(t('races.button.redo'), t('races.button.redoTip'), () => e.redo(), !e.canRedo),
        button(t(e.dirty ? 'races.button.save' : 'races.button.saved'), t('races.button.saveTip'), () => void this.host.races.save(), !e.dirty),
        button(t('races.button.edit3d'), t('races.button.edit3dTip'), () => this.host.design3d()),
        this.testButton(e),
      ),
    );
    box.append(el('small', { className: 'race-keys', textContent: mapKeys(!!this.host.removeAt) }));
    return box;
  }

  /** The edited race's name: a click on it changes it in place (✓ or Enter keeps the new name, × or Escape the old one). */
  private nameHead(e: RaceEditor): HTMLElement {
    const r = e.race;
    const field = this.nameField;
    if (!field) {
      const head = el('strong', { className: 'race-name-head', textContent: `${t('races.edit.title', { name: r.name })}${e.dirty ? ' *' : ''}`, title: `${r.name}\n${t('races.edit.renameTip')}` });
      const rename = (): void => {
        this.nameField = el('input', { type: 'text', value: r.name, className: 'race-name', maxLength: LIMITS.name, placeholder: r.name });
        this.nameField.setAttribute('aria-label', t('races.edit.renameTip'));
        this.render();
        queueMicrotask(() => {
          this.nameField?.focus();
          this.nameField?.select();
        });
      };
      head.addEventListener('click', rename);
      // the title is clickable, and a pencil beside it says so; both open the field (with ✓ and ×), the pencil goes with them
      const pencil = iconButton('edit', t('races.edit.renameTip'), rename);
      pencil.classList.add('race-name-pencil');
      return el('div', { className: 'race-name-view' }, head, pencil);
    }
    const done = (keep: boolean) => {
      const value = tidyRaceName(field.value);
      this.nameField = undefined;
      if (keep && value && value !== r.name) void this.host.races.rename(r.id, value);
      else this.render();
    };
    field.onkeydown = (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Enter') done(true);
      else if (ev.key === 'Escape') done(false);
    };
    const ok = button('✓', t('races.edit.renameSave'), () => done(true));
    const cancel = button('×', t('races.edit.renameCancel'), () => done(false));
    ok.setAttribute('aria-label', t('races.edit.renameSave'));
    cancel.setAttribute('aria-label', t('races.edit.renameCancel'));
    ok.classList.add('race-name-ok');
    // any name can be kept: this says what a public race cannot have (nobody knows the country yet: the letters of all)
    const letters = raceLetters(r, Object.values(COUNTRY_LETTERS).join(''));
    const hint = el('small', { className: 'race-name-hint' });
    hint.setAttribute('role', 'status');
    const check = (): void => {
      const name = tidyRaceName(field.value);
      const problem = name ? nameProblem(name, letters) : undefined;
      hint.textContent = problem ? raceNameProblemText(problem) : '';
    };
    field.oninput = check;
    check();
    return el('div', { className: 'race-name-edit' }, field, ok, cancel, hint);
  }

  /** "Test here": from the selection, else from the start; disabled with the reason while the race cannot be driven. */
  private testButton(e: RaceEditor): HTMLButtonElement {
    // the same road routes as the drive itself (a ramp's leg)
    const test = testTip(e.race, e.selection, { route: (a, b) => this.route(a, b) });
    return button(t('races.button.testFromHere'), test.tip, () => this.host.testDrive(e.selection), test.disabled);
  }

  /** A tool's button or key: the tool when it can be used; a hidden one selects what it placed; one waiting for the start says so. */
  private useTool(tool: Tool): void {
    const e = this.editor!;
    const state = toolState(e.race, tool);
    this.toolNote = state === 'needs-start' ? t('races.tool.needStart') : undefined;
    if (state === 'ok') this.tool = tool;
    else if (state === 'hidden') {
      const item = placedItem(e.race, tool);
      if (item) {
        e.select(item);
        const p = e.pose(item);
        if (p) this.host.centre?.(p.x, p.z);
      }
    }
    this.render();
    // the markers of the removed objects come and go with their tool
    this.redraw?.();
  }

  /** Changes the selection with `move` and centres the map on it. */
  private stepAndCentre(move: () => void): void {
    const e = this.editor!;
    move();
    const p = e.pose();
    if (p) this.host.centre?.(p.x, p.z);
  }

  /** The road route from one gate to the next (cached), or undefined without the graph or a route. */
  private route(a: Pose, b: Pose): Route | undefined {
    const g = this.host.roads();
    if (!g) return undefined;
    const key = `${a.x},${a.z},${a.yaw}|${b.x},${b.z}`;
    if (this.routes.has(key)) return this.routes.get(key) ?? undefined;
    if (this.routes.size > 600) this.routes.clear();
    const from = roadUnder(g, a.x, a.z, a.yaw);
    const to = roadUnder(g, b.x, b.z);
    const r = from && to ? findRoute(g, from, to, 'car', b) : undefined;
    this.routes.set(key, r ?? null);
    return r;
  }

  // ---------------------------------------------------------------- placing

  /**
   * The middle of the road nearest (x, z) within `reach` m, facing along it the way closest to `yaw`; else the point
   * itself. The middle is the usual one of such a road (road-middle.ts), until `settle` has read how it is drawn (`on`:
   * the point of the graph).
   */
  snap(x: number, z: number, yaw: number, reach: number): Pose & { on?: Snap } {
    const g = this.host.roads();
    const s = g?.nearest(x, z, 'car', reach);
    if (!g || !s) return { x, z, yaw };
    const a = g.pointAt(s.edge, Math.max(0, s.along - 2));
    const b = g.pointAt(s.edge, s.along + 2);
    let ry = Math.atan2(-(b[0] - a[0]), -(b[1] - a[1]));
    if (Math.cos(ry - yaw) < 0) ry += Math.PI;
    const way = usualWay(g, s);
    return { x: s.x + way[0], z: s.z + way[1], yaw: Math.atan2(Math.sin(ry), Math.cos(ry)), on: s };
  }

  /** Moves the item just placed at `p` to the middle of the drawn road, once the lines there are read. */
  private settle({ x, z, on }: Pose & { on?: Snap }): void {
    const g = this.host.roads();
    const e = this.editor;
    if (!g || !e || !on || !this.host.linesAt) return;
    void this.host.linesAt(on.x, on.z).then(
      (files) => {
        const way = wayInFiles(g, on, files);
        if (way && this.editor === e) e.settle({ x, z }, { x: on.x + way[0], z: on.z + way[1] });
      },
      (err: unknown) => console.warn('[races] the road lines there could not be read:', err),
    );
  }

  /** The way the race goes at a new item: from the item before it (the last checkpoint or the start), else the player's heading. */
  private wayAt(x: number, z: number, tool: Tool): number {
    const r = this.editor!.race;
    if (tool === 'start' && r.checkpoints[0]) return yawTo({ x, z }, r.checkpoints[0]);
    const prev = tool === 'checkpoint' ? this.editor!.insertAfterPose : (r.checkpoints[r.checkpoints.length - 1] ?? r.start);
    return prev && Math.hypot(x - prev.x, z - prev.z) > 1 ? yawTo(prev, { x, z }) : this.host.player().yaw;
  }

  private place(x: number, z: number, free: boolean, mpp: number): void {
    const e = this.editor!;
    // a tool the race no longer offers (placed meanwhile by the 3D designer, redo, a circuit) gives way first
    this.tool = usableTool(e.race, this.tool);
    this.toolNote = undefined;
    // the select tool never adds: a click on the empty map clears the selection
    if (this.tool === 'select') return e.select(undefined);
    if (this.tool === 'remove') return this.host.removeAt?.(x, z, mpp);
    const yaw = this.wayAt(x, z, this.tool);
    const p: Pose & { on?: Snap } = free ? { x, z, yaw } : this.snap(x, z, yaw, Math.min(60, Math.max(6, 25 * mpp)));
    if (this.tool === 'start') e.setStart(p);
    else if (this.tool === 'finish') e.setFinish(p);
    else if (this.tool === 'ramp') e.addRamp(p);
    else e.addCheckpointHere(p);
    this.settle(p);
  }

  // ---------------------------------------------------------------- hit testing

  /** The item under (x, z) within 14 px, the selected one first. */
  private hit(x: number, z: number, mpp: number): Selection | undefined {
    const e = this.editor;
    if (!e) return undefined;
    const reach = 14 * mpp;
    let best: Selection | undefined;
    let bestD = reach;
    for (const s of e.items()) {
      const p = e.pose(s)!;
      let d = Math.hypot(p.x - x, p.z - z);
      // a gate: anywhere along its line
      const w = e.widthOf(s);
      if (s.kind === 'ramp') {
        // a ramp: anywhere on its rectangle, which runs forward from its foot
        const ramp = e.race.ramps[s.index]!;
        const fx = -Math.sin(p.yaw);
        const fz = -Math.cos(p.yaw);
        const along = (x - p.x) * fx + (z - p.z) * fz;
        const across = (x - p.x) * Math.cos(p.yaw) + (z - p.z) * -Math.sin(p.yaw);
        d = Math.min(d, Math.hypot(along - Math.max(0, Math.min(ramp.length, along)), across - Math.max(-ramp.width / 2, Math.min(ramp.width / 2, across))));
      } else if (w !== undefined) {
        const rx = Math.cos(p.yaw);
        const rz = -Math.sin(p.yaw);
        const along = (x - p.x) * rx + (z - p.z) * rz;
        const t = Math.max(-w / 2, Math.min(w / 2, along));
        d = Math.min(d, Math.hypot(p.x + rx * t - x, p.z + rz * t - z));
      }
      if (sameSelection(s, e.selection)) d -= 2 * mpp;
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  }

  /** The tip of the selected item's heading arrow (a handle to turn it). */
  private handle(mpp: number): { x: number; z: number } | undefined {
    const p = this.editor?.pose();
    if (!p) return undefined;
    const len = 34 * mpp;
    return { x: p.x - Math.sin(p.yaw) * len, z: p.z - Math.cos(p.yaw) * len };
  }

  // ---------------------------------------------------------------- MapOverlay

  opened(): void {
    this.area.reset();
  }

  /** The road editor's entry of the "Edit map" menu: its panel takes the race list's place; off while a race is edited or driven. */
  mapTools(): MapTool[] {
    const disabled = !!this.editor || this.host.races.racing;
    return (this.host.roadEditor?.mapTools() ?? []).map((tool) => ({
      ...tool,
      disabled,
      open: () => {
        this.toggleList(false);
        tool.open();
      },
    }));
  }

  down(x: number, z: number, ev: PointerEvent, mpp: number): boolean {
    if (this.driven) return false;
    const e = this.editor;
    if (!e) return !!this.host.roadEditor?.down(x, z, ev, mpp);
    this.lastMpp = mpp;
    const h = this.handle(mpp);
    if (h && e.selection && Math.hypot(h.x - x, h.z - z) < 10 * mpp) {
      this.drag = { kind: 'rotate', sel: e.selection, yaw: e.pose()!.yaw };
      return true;
    }
    const s = this.hit(x, z, mpp);
    if (s) {
      e.select(s);
      const p = e.pose(s)!;
      this.drag = { kind: 'move', sel: s, x: p.x, z: p.z, dx: p.x - x, dz: p.z - z };
      return true;
    }
    if (ev.shiftKey) {
      // placed freely where pressed; the drag that follows sets its heading
      this.place(x, z, true, mpp);
      if (e.selection) this.drag = { kind: 'rotate', sel: e.selection, yaw: e.pose()!.yaw };
      return true;
    }
    return false;
  }

  move(x: number, z: number): void {
    if (!this.editor) return this.host.roadEditor?.move(x, z);
    const d = this.drag;
    const p = d && this.editor.pose(d.sel);
    if (!d || !p) return;
    if (d.kind === 'move') {
      d.x = x + d.dx;
      d.z = z + d.dz;
    } else d.yaw = yawTo(p, { x, z });
  }

  up(x: number, z: number, ev: PointerEvent, moved: boolean): void {
    const d = this.drag;
    const e = this.editor;
    this.drag = undefined;
    if (!e) return this.host.roadEditor?.up(x, z, ev, moved);
    if (!d || !moved) return;
    if (d.kind === 'rotate') return e.rotate(d.yaw, d.sel);
    const p = e.pose(d.sel)!;
    // a moved gate snaps to the road again (not with Shift), keeping its way
    const snapped: Pose & { on?: Snap } = ev.shiftKey ? { x: d.x, z: d.z, yaw: p.yaw } : this.snap(d.x, d.z, p.yaw, Math.min(60, Math.max(6, 25 * this.lastMpp)));
    e.move(snapped.x, snapped.z, snapped.yaw, d.sel);
    this.settle(snapped);
  }

  click(x: number, z: number, ev: PointerEvent, mpp: number): boolean {
    if (this.driven) return false;
    if (!this.editor && this.host.roadEditor?.pick(x, z, mpp)) return true;
    if (!this.editor) return this.pickFlag(x, z, mpp);
    this.place(x, z, ev.shiftKey, mpp);
    return true;
  }

  pick(x: number, z: number, mpp: number): boolean {
    if (this.driven) return false;
    if (!this.editor && this.host.roadEditor?.pick(x, z, mpp)) return true;
    if (!this.editor) return this.pickFlag(x, z, mpp);
    const s = this.hit(x, z, mpp);
    if (s) this.editor.select(s);
    else this.place(x, z, false, mpp);
    return true;
  }

  wheel(_x: number, _z: number, ev: WheelEvent): boolean {
    const e = this.editor;
    if (!e?.selection || !ev.shiftKey || this.driven) return false;
    e.widen((ev.deltaY || ev.deltaX) < 0 ? 0.5 : -0.5);
    return true;
  }

  keyInField(ev: KeyboardEvent): boolean {
    return !!this.editor && !this.driven && editorUndoInField(ev);
  }

  key(ev: KeyboardEvent): boolean {
    if (this.driven) return false;
    const e = this.editor;
    // Escape closes the box on top (the editor, a picked flag's box, the roads panel) before the map
    if (ev.code === 'Escape' && !ev.ctrlKey && !ev.altKey && !ev.metaKey && !ev.shiftKey) {
      if (e && this.nameField) {
        // the name being changed is the box on top: Escape keeps the old name
        this.nameField = undefined;
        return this.render(), true;
      }
      if (e) return this.host.races.closeEditor(), true;
      if (this.picked && this.listShown) return this.closePicked(), true;
      if (this.listOpen) return this.toggleList(false), true;
      if (this.host.roadEditor?.key(ev)) return true;
      return false;
    }
    if (!e) return false;
    const k = ev.code;
    if (ev.ctrlKey || ev.metaKey) {
      const letter = shortcutLetter(ev);
      if (letter === 'z' && !ev.shiftKey) return e.undo() || true;
      if (letter === 'y' || (letter === 'z' && ev.shiftKey)) return e.redo() || true;
      if (letter === 's') return void this.host.races.save(), true;
      return false;
    }
    if (ev.altKey) return false;
    const tool = this.tools().find((x) => `Digit${x.key}` === k);
    if (tool) return this.useTool(tool.id), true;
    if (k === 'Delete' || k === 'Backspace') return e.selection ? (e.remove(), true) : false;
    if (k === 'BracketLeft' || k === 'BracketRight') return this.stepAndCentre(() => e.step(k === 'BracketLeft' ? -1 : 1)), true;
    if (k === 'Semicolon' || k === 'Quote') return e.widen(k === 'Quote' ? 0.5 : -0.5), true;
    if (k === 'Backslash') return e.useDefaultWidth(), true;
    return false;
  }

  // ---------------------------------------------------------------- drawing

  draw(c: CanvasRenderingContext2D, sx: (x: number) => number, sy: (z: number) => number, k: number, mpp: number): void {
    this.host.roadEditor?.draw(c, sx, sy, k, mpp);
    this.lastMpp = mpp;
    const [width, height] = [c.canvas.width / k, c.canvas.height / k];
    // the map is drawn several times a second while it is open, so the area needs no timer
    if (this.area.seen({ x: (width / 2 - sx(0) / k) * mpp, z: (height / 2 - sy(0) / k) * mpp, mpp, width, height }, performance.now())) this.followArea();
    // the list came back before its places were done, or the map has other settlements
    if (this.ownPlaces?.outdated && this.listShown && !this.currentPage()) this.render();
    const races = this.host.races;
    const e = this.editor;
    const shown = this.pickedRace();
    if (shown) drawCourse(c, { sx, sy, k, mpp }, shown, { route: (a, b) => this.route(a, b) });
    // starts of the other races while the list shows (those of the list's page: search and paging): a magenta flag, the name when close enough
    c.save();
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    for (const r of this.listShown ? this.pageRaces() : []) {
      if (!r.start || r.id === e?.race.id) continue;
      const x = sx(r.start.x);
      const y = sy(r.start.z);
      const picked = r.id === this.picked && !e;
      if (picked) {
        c.beginPath();
        c.arc(x, y, 9 * k, 0, Math.PI * 2);
        c.fillStyle = 'rgba(255, 79, 216, 0.35)';
        c.fill();
      }
      c.fillStyle = r.startable ? '#ff4fd8' : '#9a6b92';
      c.strokeStyle = picked ? '#ffffff' : '#1a0516';
      c.lineWidth = (picked ? 3 : 2) * k;
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x, y - 22 * k);
      c.stroke();
      c.beginPath();
      c.moveTo(x, y - 22 * k);
      c.lineTo(x + 14 * k, y - 17 * k);
      c.lineTo(x, y - 12 * k);
      c.closePath();
      c.fill();
      c.stroke();
      if (mpp < 10 || picked) {
        c.font = `600 ${12 * k}px system-ui, sans-serif`;
        c.lineWidth = 3.5 * k;
        c.strokeStyle = 'rgba(10, 14, 18, 0.85)';
        c.strokeText(r.name, x + 17 * k, y - 17 * k);
        c.fillStyle = '#ffd6f6';
        c.fillText(r.name, x + 17 * k, y - 17 * k);
      }
    }
    c.restore();
    if (!e) return;
    const r = e.race;
    const d = this.drag;
    // poses with the drag applied
    const poseOf = (s: Selection): Pose => {
      const p = e.pose(s)!;
      if (d && sameSelection(d.sel, s)) return d.kind === 'move' ? { x: d.x, z: d.z, yaw: p.yaw } : { x: p.x, z: p.z, yaw: d.yaw };
      return p;
    };
    c.save();
    drawCourse(c, { sx, sy, k, mpp }, r, { route: (a, b) => this.route(a, b), poseOf, ...(e.selection ? { selection: e.selection } : {}) });
    // a translucent toxic-green ring round the selection, so it stands out among the gates
    if (e.selection) {
      const s = e.selection;
      const p = poseOf(s);
      const size = s.kind === 'ramp' ? Math.max(r.ramps[s.index]!.length, r.ramps[s.index]!.width) : s.kind === 'start' ? r.gateWidth : s.kind === 'finish' ? gateWidth(r, r.finish!) : gateWidth(r, r.checkpoints[s.index]!);
      const radius = Math.max(size / 2 / mpp + 10, 26) * k;
      const cx = s.kind === 'ramp' ? sx(p.x - Math.sin(p.yaw) * r.ramps[s.index]!.length / 2) : sx(p.x);
      const cy = s.kind === 'ramp' ? sy(p.z - Math.cos(p.yaw) * r.ramps[s.index]!.length / 2) : sy(p.z);
      c.beginPath();
      c.arc(cx, cy, radius, 0, Math.PI * 2);
      c.fillStyle = 'rgba(57, 255, 20, 0.18)';
      c.fill();
      c.strokeStyle = 'rgba(57, 255, 20, 0.85)';
      c.lineWidth = 4 * k;
      c.stroke();
    }
    // the turning handle of the selection
    const h = this.handle(mpp);
    if (h && e.selection) {
      const p = poseOf(e.selection);
      const hx = d?.kind === 'rotate' ? p.x - Math.sin(p.yaw) * 34 * mpp : h.x;
      const hz = d?.kind === 'rotate' ? p.z - Math.cos(p.yaw) * 34 * mpp : h.z;
      c.beginPath();
      c.arc(sx(hx), sy(hz), 6 * k, 0, Math.PI * 2);
      c.fillStyle = '#4fe3ff';
      c.strokeStyle = '#0b1014';
      c.lineWidth = 2 * k;
      c.fill();
      c.stroke();
    }
    c.restore();
  }
}
