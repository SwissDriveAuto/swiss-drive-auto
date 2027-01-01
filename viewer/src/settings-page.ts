/**
 * The settings page: an overlay over the viewer to re-map the keyboard and
 * the gamepad and to set the look and stick options. Usable with the mouse,
 * the keyboard (Tab, arrows, Enter, Esc) and the gamepad (d-pad or left
 * stick to move, A to choose, B to go back, LB / RB to switch tabs). The
 * viewer's own input is paused while it is open (main.ts). Every change
 * applies at once and is saved through the host. A host's menu page (the
 * `menu.pages` slot, game-menu.ts) opens in the same panel, without the tabs
 * and the foot of the settings.
 */
import { inputHeld } from './input-hold.ts';
import {
  actionLabel,
  actionNeg,
  actionPos,
  actionSpec,
  buttonName,
  assign,
  canBind,
  clearSlot,
  findConflicts,
  formatPad,
  GROUPS,
  groupLabel,
  hasRoom,
  invertSource,
  keyName,
  MODES,
  padModesOf,
  padName,
  padText,
  parsePad,
  refuseKey,
  resetBindings,
  SPECS,
  type ActionId,
  type ActionSpec,
  type Bindings,
  type Field,
  type GroupId,
  type Slot,
} from './bindings.ts';
import { colourChoice } from './colour-choice.ts';
import { decimal } from './route.ts';
import { closeButton, iconButton } from './ui-buttons.ts';
import { modelNames, type ModelOption } from './split-choice.ts';
import { modelPaint, type PaintOption } from './vehicle-paint.ts';
import { colourCode } from './web-colours.ts';
import { choosePad, shapeStick, type PadState } from './gamepad.ts';
import { formatList, LOCALE_NAMES, LOCALES, matchLocale, type Locale, type Params } from './i18n.ts';
import { activeLocale, t, type EngineKey } from './locale.ts';
import type { PluginPage } from './plugins.ts';
import { DETAIL_CHOICES, PARKED_CARS_CHOICES } from './graphics.ts';
import { BIKE_LOOKS, CAR_LOOKS, cloneSettings, DEFAULT_OPTIONS, DETAIL_OPTIONS, fromStored, MODEL_COLOUR, OPTION_RANGES, RACE_TOP_SPEED_KMH, toStored, TREE_SEASONS, URL_OPTIONS, type Options, type Settings } from './settings.ts';
import { SETTINGS_KEY } from './storage-keys.ts';

/** The options that are the id of a vehicle. */

export interface SettingsHost {
  /** The settings as stored (not including URL overrides). */
  settings(): Settings;
  /** Options the URL sets for this visit. */
  readonly url: Partial<Options>;
  /** The defaults of this device (settings.ts `defaultOptions`); those of the engine where none are given. */
  readonly defaults?: Readonly<Options>;
  /** Applies and saves new settings; false when they could not be saved. */
  apply(s: Settings): boolean;
  /** Whether the browser lets the page store settings. */
  readonly storage: boolean;
  /** Key names of the user's keyboard layout, where the browser tells them. */
  layout(): ReadonlyMap<string, string> | undefined;
  onOpen(): void;
  onClose(): void;
  /** A host's menu page shows (or no longer): what is behind it takes no focus meanwhile. */
  onPage?(shown: boolean): void;
  /** The "Removed objects" tab's content (removal-tool.ts), when there is a world package. */
  removed?: HTMLElement;
  /** Choices known only at run time (the recorded engine sounds), by option. */
  choices?(key: keyof Options): readonly string[] | undefined;
  /** The vehicles from model files that can be chosen as the car or the motorbike (vehicle-list.ts). */
  vehicles?(key: ModelOption): readonly { id: string; name: string }[];
  /** The colour that the chosen model has itself, when it comes from a file and is loaded. */
  modelPaint?(key: PaintOption): number | undefined;
  /** Options of features the game runs without (the ground look without imagery): not shown. */
  hidden?: ReadonlySet<keyof Options>;
  /** Actions of features the game runs without (removing trees everywhere without removals): not shown. */
  hiddenActions?: ReadonlySet<ActionId>;
  /** The language picker: the active language, the stored choice (undefined: the browser's) and choosing one (saves it and reloads the page); undefined: no picker (no storage). */
  language?: { readonly active: Locale; stored(): Locale | undefined; choose(locale: Locale | undefined): Promise<LanguageChange> };
  /** Extra pages after the engine's own (plugins' `settings.sections`); `refreshTabs` after they change. */
  pages?(): readonly PluginPage[];
  /** The benchmark (benchmark-run.ts): its section on the "Graphics" tab, with the routes recorded while playing; none: no section. */
  benchmark?: { running(): boolean; routes(): readonly string[]; run(opts: { kind: 'run' | 'sweep' } | { kind: 'route'; route: string }): void; stop(): void };
  /** Without the buttons that save the settings to a file and load them. */
  noFile?: boolean;
  /** The menu that holds the pages and the settings (game-menu.ts), if any: the pad's Menu button goes to it. */
  menu?: { open(): void };
}

/** What choosing a language led to: the page reloads, or nothing changed (the race draft or the choice could not be saved). */
export type LanguageChange = 'reloading' | 'draft-failed' | 'not-saved';

/** A page of the engine's own, or `plugin:<id>`. */
type Tab = 'driving' | 'graphics' | 'world' | 'keys' | 'pad' | 'removed' | `plugin:${string}`;
type Pad = PadState & { id?: string; mapping?: string };

/** How long a capture waits for a key or a pad input, ms. */
const CAPTURE_MS = 6000;
/** What takes the focus: on the settings page, and on a host's menu page, which may hold anything. */
const FOCUSABLE = 'button, input, select, summary, a[href]';
const PAGE_FOCUSABLE = `${FOCUSABLE}, textarea, a[href], iframe, audio[controls], video[controls], [tabindex], [contenteditable]:not([contenteditable="false"])`;
/** How far an arrow key or the pad scrolls a menu page, px. */
const SCROLL_STEP = 80;
/** An axis counts as moved when it is this far from where it rested when the capture began. */
const AXIS_CAPTURE = 0.6;

/**
 * How each option is shown: a percentage or the unit of its number, a note under its label, named choices. The texts are in the `settings`
 * catalog: `settings.option.<key>.label`, `.note` (`note` true, or the note's placeholder values) and
 * `.choice.<name>` (an empty list: choices the host gives at run time).
 */
const OPTION_META: Record<keyof Options, { percent?: boolean; unit?: 'km/h' | 'm'; note?: true | (() => Params); choices?: readonly string[] }> = {
  mouseLook: { percent: true },
  invertMouseY: {},
  padLook: { percent: true, note: true },
  padMove: { percent: true },
  padSteer: { percent: true, note: true },
  deadZone: { percent: true, note: true },
  moveCurve: { note: true },
  lookCurve: { note: true },
  invertY: {},
  groundLook: { note: true, choices: ['game', 'imageryLow', 'imageryHigh'] },
  buildingLook: { note: true, choices: ['facades', 'coloured', 'plain'] },
  xmasEdition: { note: true },
  snowing: { note: true },
  evening: { note: true },
  night: { note: true },
  treeSeason: { note: () => ({ xmas: t('settings.option.xmasEdition.label') }), choices: TREE_SEASONS },
  showStats: { note: true },
  helpLevel: { note: true, choices: ['none', 'driving', 'full'] },
  notes: { note: true, choices: ['all', 'noKeyHints', 'none'] },
  shortNotes: { note: true },
  showCoords: {},
  showAddress: { note: true },
  minimap: { note: true },
  compass: {},
  trainSpeed: {},
  showRemoved: { note: true },
  treeCollisions: { note: true },
  parkedCars: { note: true, choices: PARKED_CARS_CHOICES },
  guardrails: { note: true },
  roadHumps: { note: true },
  trains: { note: true },
  realisticRaces: { note: true },
  ghostCar: { note: true },
  showRaceStarts: { note: true },
  raceStarts: { note: true, choices: ['near', 'everywhere'] },
  raceStartsRange: { unit: 'm', note: () => ({ choice: t('settings.option.raceStarts.choice.near') }) },
  carTopSpeed: { unit: 'km/h', note: () => ({ race: RACE_TOP_SPEED_KMH }) },
  bikeTopSpeed: { unit: 'km/h', note: () => ({ race: RACE_TOP_SPEED_KMH }) },
  vehicle: { note: true, choices: ['car', 'motorbike', 'kart'] },
  hillStrength: { choices: ['weak', 'medium', 'strong', 'veryStrong', 'extreme'] },
  carModel: { note: true, choices: CAR_LOOKS },
  bikeModel: { note: true, choices: BIKE_LOOKS },
  carPaint: {},
  bikePaint: {},
  kartPaint: {},
  sound: { note: true },
  soundVolume: { percent: true },
  carSound: { choices: [] },
  bikeSound: { choices: [], note: () => ({ path: 'viewer/public/sounds/README.md' }) },
  kartSound: { choices: [] },
  flySpeed: { unit: 'km/h', note: true },
  quality: { note: true, choices: ['lowest', 'low', 'medium', 'high'] },
  resolution: { percent: true, note: true },
  autoResolution: { note: true },
  trees: { note: true },
  treeDetail: { note: true },
  grassDetail: { note: true },
  surfaces: { note: true },
  photoLeaves: { note: true },
  pavements: { note: true },
  streetDetails: { note: true },
  softShade: { note: true },
  sky: { note: true },
  photoSky: { note: true },
  waterMirror: { note: true },
  farBuildings: { note: true },
  shadows: { note: true },
  antialias: { note: true },
};
export const optionLabel = (key: keyof Options): string => t(`settings.option.${key}.label` as EngineKey);
function optionNote(key: keyof Options): string | undefined {
  const note = OPTION_META[key].note;
  return note && t(`settings.option.${key}.note` as EngineKey, note === true ? undefined : note());
}
/** The named choices of an option; a detail level's are the same for every kind, up to the end of its range. */
export function optionChoices(key: keyof Options): string[] | undefined {
  const range = OPTION_RANGES[key];
  if (DETAIL_OPTIONS.has(key) && typeof range !== 'string') return DETAIL_CHOICES.slice(0, range.max + 1).map((c) => t(`settings.detail.${c}`));
  return OPTION_META[key].choices?.map((c) => t(`settings.option.${key}.choice.${c}` as EngineKey));
}
/**
 * A slider's number as the player reads it: a percentage, else with the decimals of its step (none for whole steps) in
 * the language's way, and its unit.
 */
export function formatOption(key: keyof Options, v: number): string {
  const { percent, unit } = OPTION_META[key];
  if (percent) return `${Math.round(v * 100)} %`;
  const range = OPTION_RANGES[key];
  if (range === 'colour') return v < 0 ? t('settings.colour.model') : colourCode(v);
  const digits = typeof range === 'string' ? 0 : (String(range.step).split('.')[1]?.length ?? 0);
  const text = decimal(v, digits);
  return unit ? `${text} ${unit}` : text;
}
const VEHICLE_OPTIONS: (keyof Options)[] = ['vehicle', 'carModel', 'carPaint', 'bikeModel', 'bikePaint', 'kartPaint', 'carTopSpeed', 'bikeTopSpeed', 'hillStrength'];
/** Where race starts show: at rest while they are off. */
const RACE_START_OPTIONS: (keyof Options)[] = ['raceStarts', 'raceStartsRange'];
const RACE_OPTIONS: (keyof Options)[] = ['realisticRaces', 'ghostCar', 'showRaceStarts', ...RACE_START_OPTIONS];
const SOUND_OPTIONS: (keyof Options)[] = ['sound', 'soundVolume', 'carSound', 'bikeSound', 'kartSound'];
const GRAPHICS_OPTIONS: (keyof Options)[] = ['quality', 'resolution', 'autoResolution', 'trees', 'treeDetail', 'grassDetail', 'surfaces', 'photoLeaves', 'pavements', 'streetDetails', 'softShade', 'sky', 'photoSky', 'waterMirror', 'farBuildings', 'shadows', 'antialias', 'parkedCars'];
const VIEW_OPTIONS: (keyof Options)[] = ['groundLook', 'buildingLook', 'xmasEdition', 'snowing', 'evening', 'night', 'treeSeason', 'helpLevel', 'notes', 'shortNotes', 'showStats', 'showCoords', 'showAddress', 'minimap', 'compass', 'trainSpeed'];
const MOVING_OPTIONS: (keyof Options)[] = ['flySpeed', 'treeCollisions', 'guardrails', 'roadHumps', 'trains'];
/** On the "Removed objects" page, above the list. */
const REMOVED_OPTIONS: (keyof Options)[] = ['showRemoved'];
const MOUSE_OPTIONS: (keyof Options)[] = ['mouseLook', 'invertMouseY'];
const PAD_OPTIONS: (keyof Options)[] = ['padLook', 'padMove', 'padSteer', 'deadZone', 'moveCurve', 'lookCurve', 'invertY'];
/** The ways of moving in which the action's button works; none when the heading of its group says it already. */
export function padPlaces(a: ActionSpec): ('walk' | 'fly' | 'drive')[] {
  const works = (['walk', 'fly', 'drive'] as const).filter((m) => padModesOf(a).includes(m));
  const group = GROUPS[a.group].modes.filter((m) => MODES.includes(m));
  return a.group !== 'general' && works.length === group.length && works.every((m) => group.includes(m)) ? [] : works;
}

/** Key groups shown open on the keyboard and gamepad pages (the others fold away). */
const OPEN_GROUPS: readonly GroupId[] = ['foot', 'drive'];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { className?: string } = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  Object.assign(e, props);
  e.append(...children);
  return e;
}
const button = (text: string, onClick: () => void, className = '', title = ''): HTMLButtonElement => {
  const b = el('button', { type: 'button', className, title }, text);
  b.addEventListener('click', onClick);
  return b;
};

/** What a key press is really on: inside a shadow root too, where `target` and `document.activeElement` are only its host. */
const keyTarget = (e: KeyboardEvent): EventTarget | null => e.composedPath()[0] ?? e.target;
/** Whether a comma is typed into this element of a host's page (or picks in it). */
const takesText = (e: EventTarget | null): boolean => (e instanceof HTMLInputElement && e.type !== 'range' && e.type !== 'checkbox') || e instanceof HTMLTextAreaElement || e instanceof HTMLSelectElement || (e instanceof HTMLElement && e.isContentEditable);
/** Whether a modal dialog or a popover of the host's is open: the browser closes it on Escape. `e`: a key press, whose path also knows one inside a shadow root. */
function hostOverlayOpen(e: KeyboardEvent): boolean {
  return ['dialog:modal', '[popover]:not([popover="manual"]):popover-open'].some((state) => {
    try {
      return !!document.querySelector(state) || e.composedPath().some((n) => n instanceof HTMLElement && n.matches(state));
    } catch {
      return false; // a browser that does not know it has none
    }
  });
}
/** Whether up and down do nothing of their own on this element of a host's page, so that they may move the focus: a button, a link, a checkbox; not a field, a choice or a widget of the host's. */
function leavesArrows(e: EventTarget | null): boolean {
  if (!(e instanceof HTMLElement) || !['button', 'link', 'checkbox', null].includes(e.getAttribute('role'))) return false;
  return ['BUTTON', 'A', 'SUMMARY'].includes(e.tagName) || (e instanceof HTMLInputElement && ['button', 'submit', 'reset', 'checkbox'].includes(e.type));
}

function readPad(): Pad | undefined {
  try {
    return choosePad((navigator.getGamepads?.() ?? []) as readonly (Pad | null)[]);
  } catch {
    return undefined;
  }
}

interface Capture {
  slot: Slot;
  device: 'keys' | 'pad';
  /** Axis actions on the pad: the source is for the negative direction. */
  negative: boolean;
  until: number;
  rest: number[];
  spent: Set<string>;
  message: HTMLElement;
}

export class SettingsPage {
  readonly root: HTMLElement;
  private readonly host: SettingsHost;
  private readonly panel: HTMLElement;
  private readonly body: HTMLElement;
  private readonly status: HTMLElement;
  /** What changes between the settings and a menu page. */
  private readonly title: HTMLElement;
  private readonly bottom: HTMLElement;
  private readonly menuHint: HTMLElement;
  private readonly closeX: HTMLButtonElement;
  /** The host's menu page shown instead of the settings. */
  private page: PluginPage | undefined;
  private readonly head: HTMLElement;
  /** The key press on its way through a menu page: the page it began in, and whether a dialog or popover of the host's was open then. */
  private pageKey: { e: KeyboardEvent; page: PluginPage; overlay: boolean } | undefined;
  /** The first and last stop of Tab on a menu page: they pass the focus on, so it goes round in the panel whatever the page holds. */
  private readonly edges: readonly [HTMLElement, HTMLElement];
  private readonly tabs = new Map<Tab, HTMLButtonElement>();
  private readonly tabBar: HTMLElement;
  /** Aborted by `dispose`: removes the window listener. */
  private readonly listening = new AbortController();
  private tab: Tab = 'driving';
  /** The key groups unfolded on the keyboard and gamepad pages. */
  private readonly unfolded = new Set<string>(OPEN_GROUPS.flatMap((g) => [`keys:${g}`, `pad:${g}`]));
  /** The colour options that show all web colours (remembered while the page lives). */
  private readonly allColours = new Set<keyof Options>();
  /** The colour option whose choice is open. */
  private openColour: keyof Options | undefined;
  private capture: Capture | undefined;
  private dialog: { root: HTMLElement; cancel: () => void } | undefined;
  private padView: { name: HTMLElement; buttons: HTMLElement; axes: HTMLElement; preview: HTMLElement } | undefined;
  /** Pad inputs held (for navigation edges) and when navigation may repeat. */
  private navHeld = new Set<string>();
  private navRepeat = 0;

  constructor(host: SettingsHost) {
    this.host = host;
    this.status = el('p', { className: 'settings-status small' });
    const tabBar = (this.tabBar = el('div', { className: 'settings-tabs' }));
    tabBar.setAttribute('role', 'tablist');
    this.refreshTabs();
    this.body = el('div', { className: 'settings-body' });
    this.title = el('h2', {}, t('settings.title'));
    // one × for the settings and a host's menu pages: `frame` says what it closes
    this.closeX = closeButton('', () => this.close());
    this.closeX.className += ' settings-close';
    this.menuHint = el('span', { hidden: true }, t('settings.foot.menu'));
    this.bottom = el(
      'div',
      { className: 'settings-bottom' },
      this.status,
      el(
        'div',
        { className: 'settings-foot small' },
        el('span', {}, t('settings.foot.help'), ' ', this.menuHint),
        el(
          'span',
          { className: 'settings-actions' },
          ...(host.noFile
            ? []
            : [
                button(t('settings.foot.export'), () => this.exportFile(), '', t('settings.foot.export.title')),
                button(t('settings.foot.import'), () => this.importFile(), '', t('settings.foot.import.title')),
              ]),
          button(t('settings.foot.resetAll'), () => this.confirmReset('all'), '', t('settings.foot.resetAll.title')),
        ),
      ),
    );
    this.head = el('div', { className: 'settings-head' }, this.title, tabBar, this.closeX);
    this.edges = [el('span', { tabIndex: 0, hidden: true }), el('span', { tabIndex: 0, hidden: true })];
    this.panel = el('div', { className: 'settings-panel' }, this.edges[0], this.head, this.body, this.bottom, this.edges[1]);
    this.edges.forEach((edge, i) =>
      edge.addEventListener('focus', (e) => {
        // from a control of the panel: round to the other end; from outside, or the panel itself: in at this end
        const from = e.relatedTarget as Node | null;
        const inside = from !== this.panel && this.panel.contains(from);
        const items = this.focusable();
        this.focusFirst(inside === (i === 0) ? items.reverse() : items);
      }),
    );
    // a menu page without a control of its own: the panel takes the focus
    this.panel.tabIndex = -1;
    this.root = el('div', { id: 'settings', hidden: true }, this.panel);
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', t('settings.title'));
    // clicks on the dimmed background close the page
    this.root.addEventListener('pointerdown', (e) => e.target === this.root && !this.dialog && !this.capture && this.close());
    window.addEventListener('keydown', (e) => this.onKey(e), { capture: true, signal: this.listening.signal });
    // a menu page's own handlers come first, then the panel; the game behind hears nothing of a key pressed in the page
    this.root.addEventListener('keydown', (e) => this.afterPage(e));
    window.addEventListener('keydown', (e) => this.afterPage(e), { signal: this.listening.signal });
    if (!host.storage) this.setStatus(t('settings.status.noStorage'), true);
  }

  /** Stops listening to the keyboard and takes the page off the screen. */
  dispose(): void {
    this.listening.abort();
    if (this.page) this.body.replaceChildren();
    this.host.onPage?.(false);
    this.root.remove();
  }

  /** Builds the tab bar again (the plugins' pages changed); an open plugin page that went away falls back to the first page. */
  refreshTabs(): void {
    this.tabs.clear();
    const pages = this.host.pages?.() ?? [];
    const list: [Tab, string][] = [
      ['driving', t('settings.tab.driving')],
      ['graphics', t('settings.tab.graphics')],
      ['world', t('settings.tab.world')],
      ['keys', t('settings.tab.keys')],
      ['pad', t('settings.tab.pad')],
      ...(this.host.removed ? ([['removed', t('settings.tab.removed')]] as [Tab, string][]) : []),
      ...pages.map((p): [Tab, string] => [`plugin:${p.id}`, p.title]),
    ];
    this.tabBar.replaceChildren(
      ...list.map(([t, label]) => {
        const b = button(label, () => this.show(t));
        b.setAttribute('role', 'tab');
        this.tabs.set(t, b);
        return b;
      }),
    );
    if (!this.tabs.has(this.tab)) this.tab = 'driving';
    if (this.root?.hidden === false && !this.page && !this.capture && !this.dialog) this.show(this.tab);
  }

  /** The plugin page a tab stands for. */
  private pluginPage(tab: Tab): PluginPage | undefined {
    return tab.startsWith('plugin:') ? this.host.pages?.().find((p) => `plugin:${p.id}` === tab) : undefined;
  }

  /** Draws the page again (choices known later, such as the recorded engines). */
  refresh(): void {
    if (this.isOpen && !this.page && !this.capture && !this.dialog) this.render();
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  open(tab: Tab = this.tab): void {
    if (this.isOpen && !this.page) return;
    this.reveal(undefined);
    this.show(tab);
  }

  /** Opens a host's menu page in the panel (in place of the settings, or of another page). */
  openPage(page: PluginPage): void {
    if (this.isOpen && this.page === page) return;
    this.cancelCapture();
    this.dialog?.cancel();
    this.reveal(page);
    this.padView = undefined;
    this.body.replaceChildren(page.content);
    this.panel.scrollTop = 0;
    this.panel.focus();
    this.shown(page, 'menu');
  }

  /** The host's menu pages changed: a page that went away closes. */
  refreshPage(pages: readonly PluginPage[]): void {
    if (this.isOpen && this.page && !pages.includes(this.page)) this.close();
    else if (this.isOpen) this.frame();
  }

  /** Shows the overlay, framed for `page` or for the settings. */
  private reveal(page: PluginPage | undefined): void {
    this.page = page;
    this.host.onPage?.(!!page);
    this.frame();
    if (!this.isOpen) {
      this.root.hidden = false;
      this.host.onOpen();
    }
    // buttons held while opening (Menu after its long press) do nothing until released
    this.navHeld = new Set(this.padDown(readPad()));
  }

  /** The title row and the foot: those of the settings, or only the title and the × of a menu page. */
  private frame(): void {
    const page = this.page;
    const title = page ? page.title : t('settings.title');
    this.title.textContent = title;
    this.root.setAttribute('aria-label', title);
    this.panel.classList.toggle('menu-page', !!page);
    this.tabBar.hidden = this.bottom.hidden = !!page;
    for (const edge of this.edges) edge.hidden = !page;
    const menu = !!this.host.menu;
    this.menuHint.hidden = !menu;
    this.closeX.title = page ? t('settings.page.close.title', { name: title }) : t(menu ? 'settings.close.titleMenu' : 'settings.close.title');
    this.closeX.setAttribute('aria-label', this.closeX.title);
  }

  close(): void {
    if (!this.isOpen) return;
    this.cancelCapture();
    this.dialog?.cancel();
    this.root.hidden = true;
    // the host's content does not stay behind
    if (this.page) this.body.replaceChildren();
    this.page = undefined;
    this.host.onPage?.(false);
    // nothing keeps the focus (the gear button would take Space or Enter meant for the viewer)
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.host.onClose();
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  /** Per frame while open: the live pad view, pad navigation and pad capture. `covered`: a question or dialog over the page takes the pad. */
  update(now: number, covered = false): void {
    if (!this.isOpen) return;
    const pad = readPad();
    if (covered) {
      this.navHeld = new Set(this.padDown(pad));
      return;
    }
    this.updatePadView(pad);
    if (this.capture) {
      if (now > this.capture.until) {
        this.cancelCapture(t('settings.status.noInput', { seconds: CAPTURE_MS / 1000 }));
        return;
      }
      this.capture.message.textContent = this.capturePrompt(this.capture, Math.ceil((this.capture.until - now) / 1000));
      if (this.capture.device === 'pad' && pad) this.padCapture(this.capture, pad);
      // pad navigation pauses during a capture; buttons used for it count as held
      this.navHeld = new Set(this.padDown(pad));
      return;
    }
    this.padNavigate(pad, now);
  }

  // ---------------------------------------------------------------- tabs

  private show(tab: Tab): void {
    this.tab = tab;
    this.openColour = undefined;
    for (const [t, b] of this.tabs) {
      b.setAttribute('aria-selected', String(t === tab));
      b.classList.toggle('active', t === tab);
    }
    this.render();
    this.panel.scrollTop = 0;
    this.tabs.get(tab)?.focus();
    const page = this.pluginPage(tab);
    if (page) this.shown(page, 'settings');
  }

  /** Tells a plugin that its page came into view. */
  private shown(page: PluginPage, where: 'settings' | 'menu'): void {
    try {
      page.onShow?.();
    } catch (err) {
      console.error(`[plugins] onShow of the ${where} page "${page.id}" failed`, err);
    }
  }

  private render(): void {
    // a plugin that hears of a changed setting may have opened its page in place of the settings
    if (this.page) return;
    const focusKey = (document.activeElement as HTMLElement | null)?.dataset?.key;
    this.padView = undefined;
    const s = this.host.settings();
    if (this.tab === 'keys') this.body.replaceChildren(...this.keyboardTab(s));
    else if (this.tab === 'pad') this.body.replaceChildren(...this.padTab(s));
    else if (this.tab === 'removed' && this.host.removed) this.body.replaceChildren(el('h3', {}, t('settings.heading.removed')), this.optionsTable(s, REMOVED_OPTIONS), this.host.removed);
    else if (this.pluginPage(this.tab)) this.body.replaceChildren(el('h3', {}, this.pluginPage(this.tab)!.title), this.pluginPage(this.tab)!.content);
    else if (this.tab === 'graphics') this.body.replaceChildren(...this.graphicsTab(s));
    else if (this.tab === 'world') this.body.replaceChildren(...this.worldTab(s));
    else this.body.replaceChildren(...this.drivingTab(s));
    // keep the focus on the same control after a re-render
    if (focusKey) (this.body.querySelector(`[data-key="${CSS.escape(focusKey)}"]`) as HTMLElement | null)?.focus();
  }

  /** Applies and saves `s`; `message` (what changed) is followed by whether it was saved. */
  private save(s: Settings, message?: string): void {
    const ok = this.host.apply(s);
    const status = ok ? (message ? t('settings.status.savedAfter', { message }) : t('settings.status.saved')) : message ? t('settings.status.notSavedAfter', { message }) : t('settings.status.notSaved');
    this.setStatus(status, !ok);
    this.render();
  }

  private setStatus(text: string, warn = false): void {
    this.status.textContent = text;
    this.status.classList.toggle('warn', warn);
  }

  // ---------------------------------------------------------------- keyboard tab

  /** A key group that folds away: its heading opens and closes it (remembered while the page lives). */
  private fold(id: string, title: string, ...content: Node[]): HTMLDetailsElement {
    const summary = el('summary', {}, title);
    summary.dataset.key = `fold:${id}`;
    const d = el('details', { className: 'settings-fold', open: this.unfolded.has(id) }, summary, ...content);
    d.addEventListener('toggle', () => (d.open ? this.unfolded.add(id) : this.unfolded.delete(id)));
    return d;
  }

  private keyboardTab(s: Settings): Node[] {
    const b = s.bindings;
    const out: Node[] = [el('h3', {}, t('settings.heading.mouse')), this.optionsTable(s, MOUSE_OPTIONS), el('h3', {}, t('settings.heading.keys'))];
    for (const group of Object.keys(GROUPS) as GroupId[]) {
      const table = el('table', { className: 'settings-table' });
      for (const a of SPECS) {
        if (a.group !== group || a.only === 'pad' || this.host.hiddenActions?.has(a.id as ActionId)) continue;
        const id = a.id as ActionId;
        if (a.kind === 'axis') {
          this.keyRow(table, a, t('settings.binding.axis', { action: actionLabel(a), direction: actionPos(a) }), { id, field: 'keys', index: 0 }, b);
          this.keyRow(table, a, t('settings.binding.axis', { action: actionLabel(a), direction: actionNeg(a) }), { id, field: 'neg', index: 0 }, b);
        } else this.keyRow(table, a, actionLabel(a), { id, field: 'keys', index: 0 }, b);
      }
      if (table.rows.length) out.push(this.fold(`keys:${group}`, groupLabel(group), table));
    }
    out.push(
      el('p', { className: 'small' }, t('settings.keys.note')),
      el('div', { className: 'settings-actions' }, button(t('settings.keys.reset'), () => this.confirmReset('keys'))),
    );
    return out;
  }

  private keyRow(table: HTMLTableElement, a: ActionSpec, label: string, base: Pick<Slot, 'id' | 'field'> & { index: number }, b: Bindings): void {
    const tr = table.insertRow();
    tr.insertCell().textContent = label;
    const keys = b[base.id][base.field];
    for (let i = 0; i < 2; i++) {
      const cell = tr.insertCell();
      const code = keys[i];
      const slot: Slot = { ...base, index: i };
      const k = `k:${base.id}:${base.field}:${i}`;
      if (a.fixed) {
        cell.append(el('span', { className: 'binding fixed', title: t('settings.binding.fixed.title') }, code ? t('settings.binding.fixed', { key: keyName(code, this.host.layout()) }) : ''));
        continue;
      }
      if (code === undefined && i > keys.length) continue;
      const bind = button(code ? keyName(code, this.host.layout()) : i === keys.length ? t('settings.binding.add') : '', () => this.startCapture(slot, 'keys', false), code ? 'binding' : 'binding empty', t('settings.binding.chooseKey'));
      bind.dataset.key = k;
      cell.append(bind);
      if (code) {
        const clear = button('×', () => this.save({ ...this.host.settings(), bindings: clearSlot(this.host.settings().bindings, slot) }, t('settings.binding.removed', { key: keyName(code), action: label })), 'clear', t('settings.binding.removeKey', { key: keyName(code) }));
        clear.dataset.key = `${k}:x`;
        clear.setAttribute('aria-label', t('settings.binding.removeFrom', { key: keyName(code), action: label }));
        cell.append(clear);
      }
    }
  }

  // ---------------------------------------------------------------- gamepad tab

  private padTab(s: Settings): Node[] {
    const b = s.bindings;
    const name = el('p', { className: 'pad-name' });
    const buttons = el('div', { className: 'pad-buttons' });
    const axes = el('div', { className: 'pad-axes' });
    const preview = el('p', { className: 'small pad-preview' });
    this.padView = { name, buttons, axes, preview };
    const out: Node[] = [
      el('h3', {}, t('settings.heading.sticks')),
      this.optionsTable(s, PAD_OPTIONS),
      el('p', { className: 'small' }, t('settings.pad.tryIt')),
      preview,
      this.fold('pad:live', t('settings.heading.liveView'), name, el('p', { className: 'small' }, t('settings.pad.liveNote')), buttons, axes),
      el('h3', {}, t('settings.heading.buttons')),
    ];
    for (const group of Object.keys(GROUPS) as GroupId[]) {
      const table = el('table', { className: 'settings-table' });
      for (const a of SPECS) {
        if (a.group !== group || (!canBind(a, 'pad') && !(a.fixed && a.pad)) || this.host.hiddenActions?.has(a.id as ActionId)) continue;
        this.padRow(table, a, b);
      }
      if (table.rows.length) out.push(this.fold(`pad:${group}`, groupLabel(group), table));
    }
    out.push(
      el('p', { className: 'small' }, t('settings.pad.note')),
      el('div', { className: 'settings-actions' }, button(t('settings.pad.reset'), () => this.confirmReset('pad'))),
    );
    return out;
  }

  private padRow(table: HTMLTableElement, a: ActionSpec, b: Bindings): void {
    const id = a.id as ActionId;
    const tr = table.insertRow();
    const label = actionLabel(a);
    const places = padPlaces(a);
    tr.insertCell().append(label, ...(places.length ? [el('div', { className: 'small' }, t('settings.pad.where', { places: formatList(activeLocale(), places.map((m) => t(`settings.pad.where.${m}`))) }))] : []));
    const cell = tr.insertCell();
    cell.className = 'pad-cell';
    const list = b[id].pad;
    if (a.fixed) {
      cell.append(el('span', { className: 'binding fixed', title: t('settings.binding.fixed.title') }, t('settings.binding.fixedHold', { buttons: formatList(activeLocale(), list.map((s) => padName(parsePad(a.kind, s)!))) })));
      return;
    }
    list.forEach((s, index) => {
      const r = parsePad(a.kind, s);
      if (!r) return;
      const slot: Slot = { id, field: 'pad', index };
      const k = `p:${id}:${index}`;
      const sign = a.kind === 'axis' ? (r.invert ? '−' : '+') : '';
      const text = a.kind === 'axis' && r.type === 'axis' && r.invert ? t('settings.binding.inverted', { name: padName(r) }) : padName(r);
      const chip = button(`${sign}${text}`, () => this.startCapture(slot, 'pad', r.type === 'button' && !!r.invert), 'binding', t('settings.binding.choosePad'));
      chip.dataset.key = k;
      cell.append(chip);
      if (a.kind === 'axis') {
        const inv = button('⇅', () => this.save({ ...this.host.settings(), bindings: invertSource(this.host.settings().bindings, slot) }), 'clear', t('settings.binding.invert'));
        inv.dataset.key = `${k}:i`;
        inv.setAttribute('aria-label', t('settings.binding.invertName', { name: padName(r) }));
        cell.append(inv);
      }
      const clear = button('×', () => this.save({ ...this.host.settings(), bindings: clearSlot(this.host.settings().bindings, slot) }, t('settings.binding.removed', { key: padName(r), action: label })), 'clear', t('settings.binding.remove'));
      clear.dataset.key = `${k}:x`;
      clear.setAttribute('aria-label', t('settings.binding.removeFrom', { key: padName(r), action: label }));
      cell.append(clear);
    });
    if (hasRoom({ id, field: 'pad' }, b)) {
      const slot: Slot = { id, field: 'pad', index: list.length };
      if (a.kind === 'axis') {
        for (const negative of [false, true]) {
          const add = button(t('settings.binding.addDirection', { direction: negative ? actionNeg(a) : actionPos(a) }), () => this.startCapture(slot, 'pad', negative), 'binding empty');
          add.dataset.key = `p:${id}:add${negative ? '-' : '+'}`;
          cell.append(add);
        }
      } else {
        const add = button(t('settings.binding.add'), () => this.startCapture(slot, 'pad', false), 'binding empty');
        add.dataset.key = `p:${id}:add`;
        cell.append(add);
      }
    }
  }

  private updatePadView(pad: Pad | undefined): void {
    const v = this.padView;
    if (!v) return;
    const name = pad ? t(pad.mapping === 'standard' ? 'settings.pad.standard' : 'settings.pad.nonStandard', { name: pad.id ?? t('settings.pad.gamepad') }) : t('settings.pad.none');
    if (v.name.textContent !== name) v.name.textContent = name;
    const n = pad?.buttons.length ?? 0;
    if (v.buttons.childElementCount !== n) v.buttons.replaceChildren(...Array.from({ length: n }, (_, i) => el('span', { className: 'pad-button', title: t('bindings.pad.button', { n: i }) }, pad?.mapping === 'standard' ? buttonName(i) : String(i))));
    pad?.buttons.forEach((b, i) => {
      const e = v.buttons.children[i] as HTMLElement;
      e.style.setProperty('--v', String(b.pressed ? Math.max(b.value, 0.6) : b.value));
      e.classList.toggle('on', b.pressed);
    });
    const m = pad?.axes.length ?? 0;
    if (v.axes.childElementCount !== m)
      v.axes.replaceChildren(...Array.from({ length: m }, (_, i) => el('span', { className: 'pad-axis' }, el('span', { className: 'pad-axis-label' }, padName({ type: 'axis', index: i })), el('span', { className: 'pad-axis-bar' }, el('i')), el('span', { className: 'pad-axis-value' }))));
    pad?.axes.forEach((a, i) => {
      const e = v.axes.children[i] as HTMLElement;
      const bar = (e.children[1]!.firstChild as HTMLElement).style;
      const x = Math.max(-1, Math.min(1, a));
      bar.left = `${50 + Math.min(0, x) * 50}%`;
      bar.width = `${Math.abs(x) * 50}%`;
      e.children[2]!.textContent = a.toFixed(2);
    });
  }

  // ---------------------------------------------------------------- general tab

  private drivingTab(s: Settings): Node[] {
    return [
      el('h3', {}, t('settings.heading.vehicles')),
      this.optionsTable(s, VEHICLE_OPTIONS),
      el('h3', {}, t('settings.heading.races')),
      this.optionsTable(s, RACE_OPTIONS),
      el('h3', {}, t('settings.heading.sound')),
      this.optionsTable(s, SOUND_OPTIONS),
    ];
  }

  /** The language picker (first on the world tab): automatic (the browser's) or a language; a change reloads the page. */
  private languagePicker(): Node[] {
    const lang = this.host.language;
    if (!lang) return [];
    const browser = typeof navigator === 'undefined' ? undefined : matchLocale(navigator.languages ?? [navigator.language]);
    const select = el('select', { id: 'opt-language' });
    select.append(el('option', { value: '', selected: !lang.stored() }, t('settings.language.auto', { name: LOCALE_NAMES[browser ?? 'en'] })));
    for (const l of LOCALES) select.append(el('option', { value: l, selected: lang.stored() === l, lang: l }, LOCALE_NAMES[l]));
    const before = select.value;
    select.addEventListener('change', () => {
      select.disabled = true;
      void lang.choose((select.value || undefined) as Locale | undefined).then((outcome) => {
        if (outcome === 'reloading') return;
        // nothing changed: the picker shows the language still in use, and says why
        select.value = before;
        select.disabled = false;
        this.setStatus(t(outcome === 'draft-failed' ? 'settings.language.draftFailed' : 'settings.language.notSaved'), true);
      });
    });
    const table = el('table', { className: 'settings-table options' });
    const tr = table.insertRow();
    const labelCell = tr.insertCell();
    labelCell.append(el('label', { htmlFor: 'opt-language' }, t('settings.language')), el('div', { className: 'small' }, t('settings.language.note')));
    tr.insertCell().append(select);
    return [el('h3', {}, t('settings.language')), table];
  }

  private graphicsTab(s: Settings): Node[] {
    return [el('h3', {}, t('settings.heading.graphics')), this.optionsTable(s, GRAPHICS_OPTIONS), el('p', { className: 'small' }, t('settings.world.slowComputer')), ...this.benchmarkSection()];
  }

  private worldTab(s: Settings): Node[] {
    return [
      ...this.languagePicker(),
      el('h3', {}, t('settings.heading.shown')),
      this.optionsTable(s, VIEW_OPTIONS),
      el('h3', {}, t('settings.heading.moving')),
      this.optionsTable(s, MOVING_OPTIONS),
      el(
        'p',
        { className: 'small' },
        t('settings.world.storage', {
          key: SETTINGS_KEY,
          params: Object.values(URL_OPTIONS)
            .map((p) => `?${p}=`)
            .join(', '),
        }),
      ),
    ];
  }

  /** The benchmark's buttons (stop while it runs) and the recorded routes, each with its run button. */
  private benchmarkSection(): Node[] {
    const b = this.host.benchmark;
    if (!b) return [];
    const running = b.running();
    const out: Node[] = [
      el('h3', {}, t('settings.heading.benchmark')),
      el('p', { className: 'small' }, t('settings.bench.note')),
      el('div', { className: 'settings-actions' }, ...(running ? [button(t('settings.bench.stop'), () => b.stop())] : [button(t('settings.bench.run'), () => b.run({ kind: 'run' })), button(t('settings.bench.sweep'), () => b.run({ kind: 'sweep' }))])),
    ];
    const routes = b.routes();
    if (routes.length && !running) {
      const table = el('table', { className: 'settings-table' });
      for (const id of routes) {
        const tr = table.insertRow();
        tr.insertCell().textContent = id;
        tr.insertCell().append(iconButton('start', t('settings.bench.runRoute', { name: id }), () => b.run({ kind: 'route', route: id })));
      }
      out.push(table);
    }
    return out;
  }

  private get defaults(): Readonly<Options> {
    return this.host.defaults ?? DEFAULT_OPTIONS;
  }

  /** The hint of the hill's strength names the key and the button in use now. */
  private hillNote({ bindings }: Settings): string {
    const key = bindings['hill-strength'].keys[0];
    const keys = [key && keyName(key, this.host.layout()), padText(bindings, 'hill-strength')].filter(Boolean).join(' / ');
    return keys ? t('settings.option.hillStrength.note', { keys }) : t('settings.option.hillStrength.noKey');
  }

  private optionsTable(s: Settings, keys: (keyof Options)[]): HTMLTableElement {
    const table = el('table', { className: 'settings-table options' });
    for (const key of keys) {
      if (this.host.hidden?.has(key)) continue;
      const label = optionLabel(key);
      const note = key === 'hillStrength' ? this.hillNote(s) : optionNote(key);
      const choices = this.host.choices?.(key) ?? optionChoices(key);
      const range = OPTION_RANGES[key];
      // the sound's own settings rest while the sound is off, those of the race starts while no start shows
      const now = { ...s.options, ...this.host.url };
      const off = (key !== 'sound' && SOUND_OPTIONS.includes(key) && !now.sound) || (RACE_START_OPTIONS.includes(key) && !now.showRaceStarts);
      const fromUrl = key in this.host.url;
      const value = fromUrl ? this.host.url[key]! : s.options[key];
      const tr = table.insertRow();
      const labelCell = tr.insertCell();
      const id = `opt-${key}`;
      labelCell.append(el('label', { htmlFor: id }, label));
      if (note) labelCell.append(el('div', { className: 'small' }, note));
      if (fromUrl) labelCell.append(el('div', { className: 'small warn' }, t('settings.option.fromUrl', { param: URL_OPTIONS[key] ?? key })));
      const cell = tr.insertCell();
      const commit = (v: Options[keyof Options]) => {
        const next = cloneSettings(this.host.settings());
        (next.options as unknown as Record<string, Options[keyof Options]>)[key] = v;
        this.host.apply(next);
        this.setStatus(t('settings.status.optionSaved', { label, value: format(v) }));
      };
      /** The vehicles to choose, by id: the built-in ones, those from files, and the saved one when it is not there now. */
      const vehicles = range === 'id' ? modelNames(key as ModelOption, value as string, this.host.vehicles?.(key as ModelOption) ?? []) : undefined;
      const format = (v: Options[keyof Options]) => (typeof v === 'boolean' ? t(v ? 'settings.on' : 'settings.off') : typeof v === 'string' ? (vehicles?.get(v) ?? v) : choices ? (choices[v] ?? String(v)) : formatOption(key, v));
      if (vehicles) {
        const select = el('select', { id, disabled: fromUrl });
        select.dataset.key = id;
        for (const [vehicle, name] of vehicles) select.append(el('option', { value: vehicle, selected: vehicle === value }, name));
        select.addEventListener('change', () => {
          commit(select.value);
          // the colour of the model goes with it
          this.render();
        });
        cell.append(select);
      } else if (choices) {
        const select = el('select', { id, disabled: fromUrl || off });
        select.dataset.key = id;
        choices.forEach((text, i) => select.append(el('option', { value: String(i), selected: i === value }, text)));
        select.addEventListener('change', () => commit(Number(select.value)));
        cell.append(select);
      } else if (range === 'boolean') {
        const box = el('input', { type: 'checkbox', id, checked: value as boolean, disabled: fromUrl });
        box.dataset.key = id;
        box.addEventListener('change', () => {
          commit(box.checked);
          // options that depend on this one (the sound's, the race starts') follow
          this.render();
        });
        cell.append(box);
      } else if (range === 'colour') {
        const model = this.host.modelPaint?.(key as PaintOption) ?? modelPaint(key as PaintOption, { ...s.options, ...this.host.url });
        const chosen = value as number;
        const { line, panel } = colourChoice({
          id,
          label,
          value: chosen < 0 ? undefined : chosen,
          own: model,
          disabled: fromUrl,
          open: this.openColour === key,
          onOpen: (open) => this.showColours(key, open),
          all: this.allColours.has(key),
          onAll: (all) => void (all ? this.allColours.add(key) : this.allColours.delete(key)),
          choose: (colour) => commit(colour ?? MODEL_COLOUR),
        });
        cell.append(line);
        if (panel) {
          tr.className = 'colour-open';
          const wide = table.insertRow().insertCell();
          wide.colSpan = 2;
          wide.append(panel);
        }
      } else if (range !== 'id') {
        const out = el('output', { className: 'option-value' }, format(value as number));
        const slider = el('input', { type: 'range', id, min: String(range.min), max: String(range.max), step: String(range.step), value: String(value), disabled: fromUrl || off });
        slider.dataset.key = id;
        slider.addEventListener('input', () => {
          out.textContent = format(Number(slider.value));
          commit(Number(slider.value));
        });
        const reset = button(t('settings.option.default'), () => {
          commit(this.defaults[key] as number);
          this.render();
        }, 'clear', t('settings.option.default.title', { value: format(this.defaults[key]) }));
        reset.dataset.key = `${id}:d`;
        reset.disabled = fromUrl || off;
        cell.append(slider, out, reset);
      }
    }
    return table;
  }

  /** Opens or closes the choice of a colour; only one is open. Its swatch has the focus then, and stays where it was on the screen. */
  private showColours(key: keyof Options, open: boolean): void {
    const swatch = () => this.body.querySelector<HTMLElement>(`#opt-${key}`)!;
    const top = swatch().getBoundingClientRect().top;
    this.openColour = open ? key : undefined;
    this.render();
    swatch().focus({ preventScroll: true });
    this.panel.scrollTop += swatch().getBoundingClientRect().top - top;
  }

  /** Back (Escape, or B on a gamepad): closes what is on top. */
  private back(): void {
    if (this.dialog) this.dialog.cancel();
    else if (this.openColour) this.showColours(this.openColour, false);
    else this.close();
  }

  private updatePreview(pad: Pad | undefined): void {
    const p = this.padView?.preview;
    if (!p) return;
    if (!pad) {
      p.textContent = t('settings.pad.noneShort');
      return;
    }
    const o = { ...this.host.settings().options, ...this.host.url };
    const ax = (i: number) => pad.axes[i] ?? 0;
    const look = shapeStick(ax(2), ax(3), o.deadZone, o.lookCurve);
    const move = shapeStick(ax(0), ax(1), o.deadZone, o.moveCurve);
    const steer = shapeStick(ax(0), ax(1), o.deadZone, o.moveCurve / o.padSteer);
    const pct = (v: number) => `${Math.round(v * 100)} %`;
    p.textContent = t('settings.pad.preview', { turn: pct(Math.abs(look.x) * o.padLook), tilt: pct(Math.abs(look.y) * o.padLook), walk: pct(Math.hypot(move.x, move.y) * o.padMove), steer: pct(Math.abs(steer.x)) });
  }

  // ---------------------------------------------------------------- export, import, reset

  private exportFile(): void {
    const json = `${JSON.stringify({ ...toStored(this.host.settings(), this.defaults), exported: new Date().toISOString() }, null, 2)}\n`;
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const file = 'your-map-your-rules-settings.json';
    const a = el('a', { href: url, download: file });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    this.setStatus(t('settings.status.exported', { file }));
  }

  private importFile(): void {
    const input = el('input', { type: 'file', accept: '.json,application/json' });
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      if (!file) return;
      let raw: unknown;
      try {
        raw = JSON.parse(await file.text());
      } catch {
        this.setStatus(t('settings.status.notJson', { file: file.name }), true);
        return;
      }
      const { settings, warnings } = fromStored(raw, this.defaults);
      // the warnings are diagnostics for the console; the page says how many there were
      if (warnings.length) console.warn(`[viewer] imported settings ${file.name}: ${warnings.join('; ')}`);
      if (warnings.some((w) => w.includes('unknown version') || w.includes('not an object'))) {
        this.setStatus(t('settings.status.notSettings', { file: file.name }), true);
        return;
      }
      this.save(settings, warnings.length ? t('settings.status.importedIgnored', { file: file.name, count: warnings.length }) : t('settings.status.imported', { file: file.name }));
    });
    input.click();
  }

  private confirmReset(what: 'keys' | 'pad' | 'all'): void {
    const text = t(({ keys: 'settings.reset.keys', pad: 'settings.reset.pad', all: 'settings.reset.all' } as const)[what]);
    this.ask(text, [
      [t('settings.reset.confirm'), () => {
        const s = cloneSettings(this.host.settings());
        s.bindings = resetBindings(s.bindings, what);
        if (what === 'all') s.options = { ...this.defaults };
        this.save(s, t(({ keys: 'settings.reset.doneKeys', pad: 'settings.reset.donePad', all: 'settings.reset.doneAll' } as const)[what]));
      }],
      [t('settings.cancel'), () => undefined],
    ]);
  }

  // ---------------------------------------------------------------- capture

  private startCapture(slot: Slot, device: 'keys' | 'pad', negative: boolean): void {
    this.cancelCapture();
    const pad = readPad();
    const message = el('p', { className: 'capture-text' });
    const capture: Capture = { slot, device, negative, until: performance.now() + CAPTURE_MS, rest: [...(pad?.axes ?? [])], spent: new Set(this.padDown(pad)), message };
    this.capture = capture;
    message.textContent = this.capturePrompt(capture, CAPTURE_MS / 1000);
    const cancel = button(t('settings.capture.cancel'), () => this.cancelCapture(t('settings.status.cancelled')));
    const root = el('div', { className: 'settings-dialog capture' }, el('div', { className: 'panel-box' }, message, cancel));
    this.panel.append(root);
    this.dialog = { root, cancel: () => this.cancelCapture() };
    cancel.focus();
  }

  private capturePrompt(c: Capture, seconds: number): string {
    const a = actionSpec(c.slot.id);
    const action = a.kind === 'axis' ? t('settings.binding.axis', { action: actionLabel(a), direction: c.slot.field === 'neg' || c.negative ? actionNeg(a) : actionPos(a) }) : actionLabel(a);
    if (c.device === 'keys') return t('settings.capture.key', { action, seconds });
    if (a.kind === 'axis') return t('settings.capture.padAxis', { action, seconds, direction: c.negative ? actionNeg(a) : actionPos(a) });
    return t('settings.capture.padButton', { action, seconds });
  }

  private cancelCapture(message?: string): void {
    if (!this.capture) return;
    this.capture = undefined;
    this.dialog?.root.remove();
    this.dialog = undefined;
    if (message) this.setStatus(message);
    (this.body.querySelector('[data-key]') as HTMLElement | null)?.focus();
    this.render();
  }

  private padCapture(c: Capture, pad: Pad): void {
    const kind = actionSpec(c.slot.id).kind;
    let found: string | undefined;
    pad.buttons.forEach((b, i) => {
      if (found || !b.pressed || c.spent.has(`b${i}`)) return;
      found = formatPad(kind, { type: 'button', index: i, invert: c.negative });
    });
    if (!found) {
      pad.axes.forEach((v, i) => {
        const d = v - (c.rest[i] ?? 0);
        if (found || Math.abs(d) < AXIS_CAPTURE || c.spent.has(`a${i}${v > 0 ? '+' : '-'}`)) return;
        const dir = d > 0 ? 1 : -1;
        found = formatPad(kind, kind === 'axis' ? { type: 'axis', index: i, invert: (dir < 0) !== c.negative } : { type: 'axis', index: i, dir });
      });
    }
    // released inputs can be captured again
    for (const s of [...c.spent]) if (!this.padDown(pad).includes(s)) c.spent.delete(s);
    if (found) this.finishCapture(c, found);
  }

  private finishCapture(c: Capture, input: string): void {
    const slot = c.slot;
    this.capture = undefined;
    this.dialog?.root.remove();
    this.dialog = undefined;
    const b = this.host.settings().bindings;
    const conflicts = findConflicts(b, slot, input).filter((x) => !(x.id === slot.id && x.field === slot.field));
    const name = c.device === 'keys' ? keyName(input, this.host.layout()) : padName(parsePad(actionSpec(slot.id).kind, input)!);
    const target = actionLabel(actionSpec(slot.id));
    const apply = (resolve: 'replace' | 'swap') => this.save({ ...this.host.settings(), bindings: assign(this.host.settings().bindings, slot, input, resolve) }, t('settings.binding.now', { key: name, action: target }));
    if (!conflicts.length) {
      apply('replace');
      return;
    }
    const users = formatList(activeLocale(), [...new Set(conflicts.map((x) => t('settings.conflict.user', { action: actionLabel(actionSpec(x.id)), group: groupLabel(actionSpec(x.id).group) })))]);
    const previous = b[slot.id][slot.field][slot.index];
    const choices: [string, () => void][] = [];
    if (previous !== undefined) choices.push([t('settings.conflict.swap', { key: c.device === 'keys' ? keyName(previous, this.host.layout()) : padName(parsePad(actionSpec(slot.id).kind, previous)!) }), () => apply('swap')]);
    choices.push([t('settings.conflict.replace'), () => apply('replace')], [t('settings.cancel'), () => this.setStatus(t('settings.status.cancelled'))]);
    this.ask(t('settings.conflict.text', { key: name, actions: users }), choices);
  }

  /** A small in-page question with buttons; Esc or B picks the last (cancel). */
  private ask(text: string, choices: [string, () => void][]): void {
    this.dialog?.cancel();
    const box = el('div', { className: 'panel-box' }, el('p', {}, text));
    const root = el('div', { className: 'settings-dialog' }, box);
    root.setAttribute('role', 'alertdialog');
    const done = (f: () => void) => {
      root.remove();
      this.dialog = undefined;
      f();
    };
    const buttons = choices.map(([label, f]) => button(label, () => done(f)));
    box.append(el('div', { className: 'settings-actions' }, ...buttons));
    this.panel.append(root);
    this.dialog = { root, cancel: () => done(choices[choices.length - 1]![1]) };
    buttons[0]!.focus();
  }

  // ---------------------------------------------------------------- keyboard and pad navigation

  private onKey(e: KeyboardEvent): void {
    if (!this.isOpen || inputHeld(this.root)) return;
    if (this.page) {
      this.pageKey = { e, page: this.page, overlay: hostOverlayOpen(e) };
      // with the focus nowhere no field of the page wants them, and the race editor would undo on Ctrl+Z
      if ((e.ctrlKey || e.metaKey) && !this.root.contains(e.target as Node | null)) e.stopPropagation();
      return;
    }
    const c = this.capture;
    if (c) {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      if (e.code === 'Escape') return this.cancelCapture(t('settings.status.cancelled'));
      if (c.device !== 'keys') return;
      const reason = refuseKey(this.host.settings().bindings, e.code, { ctrl: e.ctrlKey && e.code !== 'ControlLeft' && e.code !== 'ControlRight', alt: e.altKey && !e.code.startsWith('Alt'), meta: e.metaKey && !e.code.startsWith('Meta') });
      if (reason) {
        c.until = performance.now() + CAPTURE_MS;
        this.setStatus(t('settings.status.refused', { key: keyName(e.code, this.host.layout()), reason }), true);
        return;
      }
      this.finishCapture(c, e.code);
      return;
    }
    if (e.code === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.back();
      return;
    }
    if (e.code === 'Comma' && !this.dialog && !(e.target instanceof HTMLInputElement && e.target.type !== 'range' && e.target.type !== 'checkbox')) {
      e.preventDefault();
      // stopped here, or the viewer (no longer paused) would take the same key press and open the page again
      e.stopPropagation();
      this.close();
      return;
    }
    if (e.code === 'ArrowDown' || e.code === 'ArrowUp') {
      if (document.activeElement instanceof HTMLInputElement && document.activeElement.type === 'range') return;
      e.preventDefault();
      this.moveFocus(e.code === 'ArrowDown' ? 1 : -1);
    }
    if (e.code === 'Tab') this.trapTab(e);
  }

  /** A key press of a menu page after the page's own handlers: does what they left to the panel, and goes no further. */
  private afterPage(e: KeyboardEvent): void {
    const key = this.pageKey;
    if (key?.e !== e) return;
    this.pageKey = undefined;
    e.stopPropagation();
    // the press closed its page: what the browser does with it would go to the menu button, which may have the focus now
    if (!this.isOpen) return e.preventDefault();
    // handled by the page, for its dialog, a browser shortcut, or the keys of an input method (a name in another script)
    if (e.defaultPrevented || this.page !== key.page || key.overlay || e.ctrlKey || e.metaKey || e.isComposing) return;
    const target = keyTarget(e);
    const step = e.code === 'ArrowDown' ? 1 : e.code === 'ArrowUp' ? -1 : 0;
    if (e.code === 'Escape') this.close();
    // the comma goes to the settings, as everywhere else
    else if (e.code === 'Comma' && !takesText(target)) this.open();
    // Tab goes its own way, up to `edges`; only back from the panel itself it would leave
    else if (e.code === 'Tab' && e.shiftKey && target === this.panel) this.focusFirst(this.focusable().reverse());
    else if (step && (target === this.panel || target === document.body || leavesArrows(target))) this.movePage(step);
    else return;
    e.preventDefault();
  }

  /** Keeps Tab inside the settings (or their open question); a menu page has `edges`. */
  private trapTab(e: KeyboardEvent): void {
    const items = this.focusable();
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.shiftKey && i <= 0) {
      e.preventDefault();
      items[items.length - 1]!.focus();
    } else if (!e.shiftKey && i === items.length - 1) {
      e.preventDefault();
      items[0]!.focus();
    }
  }

  private focusable(): HTMLElement[] {
    const scope = this.dialog?.root ?? this.panel;
    const shown = [...scope.querySelectorAll<HTMLElement>(this.page ? PAGE_FOCUSABLE : FOCUSABLE)].filter((x) => !(x as HTMLButtonElement).disabled && x.offsetParent !== null);
    if (this.page) return shown.filter((x) => x.getAttribute('tabindex') !== '-1' && !this.edges.includes(x));
    return shown.filter((x) => !(this.dialog === undefined && x.closest('.settings-dialog')));
  }

  private moveFocus(step: number): void {
    if (this.page) return this.movePage(step);
    const items = this.focusable();
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next = items[(i < 0 ? 0 : i + step + items.length) % items.length]!;
    next.focus();
    next.scrollIntoView({ block: 'nearest' });
  }

  /** Up and down on a menu page: to the next control that way when it is in view, else the page scrolls. */
  private movePage(step: number): void {
    const panel = this.panel;
    const active = panel.contains(document.activeElement) ? document.activeElement! : panel;
    const which = step > 0 ? Node.DOCUMENT_POSITION_FOLLOWING : Node.DOCUMENT_POSITION_PRECEDING;
    const ahead = this.focusable().filter((x) => x !== this.closeX && active.compareDocumentPosition(x) & which);
    // the × is the last stop upwards
    if (step < 0) ahead.reverse().push(this.closeX);
    // what shows of the content: below the title row, which stays
    const top = this.head.getBoundingClientRect().bottom;
    const bottom = panel.getBoundingClientRect().bottom;
    // controls the page was scrolled past are not next
    const next = ahead.filter((x) => (step > 0 ? x.getBoundingClientRect().bottom > top : x.getBoundingClientRect().top < bottom));
    const inView = (x: HTMLElement) => (step > 0 ? x.getBoundingClientRect().top < bottom : x.getBoundingClientRect().bottom > top);
    const before = panel.scrollTop;
    if (this.focusFirst(next.filter(inView))) return;
    panel.scrollTop += step * SCROLL_STEP;
    if (panel.scrollTop === before) this.focusFirst(next);
  }

  /** Focuses the first of `items` that takes the focus (a button in a disabled group does not); false when none does. */
  private focusFirst(items: readonly HTMLElement[]): boolean {
    for (const x of items) {
      x.focus();
      if (document.activeElement !== x) continue;
      x.scrollIntoView({ block: 'nearest' });
      return true;
    }
    return false;
  }

  private padDown(pad: Pad | undefined): string[] {
    if (!pad) return [];
    const out: string[] = [];
    pad.buttons.forEach((b, i) => b.pressed && out.push(`b${i}`));
    pad.axes.forEach((v, i) => {
      if (i < 4 && v > 0.5) out.push(`a${i}+`);
      else if (i < 4 && v < -0.5) out.push(`a${i}-`);
    });
    return out;
  }

  private padNavigate(pad: Pad | undefined, now: number): void {
    this.updatePreview(pad);
    const down = this.padDown(pad);
    const fresh = down.filter((x) => !this.navHeld.has(x));
    // a held direction repeats after a short wait
    const dirs = ['b12', 'b13', 'b14', 'b15', 'a1-', 'a1+', 'a0-', 'a0+'];
    const heldDir = down.find((x) => dirs.includes(x) && this.navHeld.has(x));
    if (fresh.some((x) => dirs.includes(x))) this.navRepeat = now + 400;
    else if (heldDir && now > this.navRepeat) {
      this.navRepeat = now + 110;
      fresh.push(heldDir);
    }
    this.navHeld = new Set(down);
    for (const x of fresh) {
      const active = document.activeElement as HTMLElement | null;
      const slider = active instanceof HTMLInputElement && active.type === 'range' ? active : undefined;
      if (x === 'b12' || x === 'a1-') this.moveFocus(-1);
      else if (x === 'b13' || x === 'a1+') this.moveFocus(1);
      else if (x === 'b14' || x === 'a0-' || x === 'b15' || x === 'a0+') {
        const step = x === 'b14' || x === 'a0-' ? -1 : 1;
        if (slider) {
          if (step < 0) slider.stepDown();
          else slider.stepUp();
          slider.dispatchEvent(new Event('input'));
        } else this.moveFocus(step);
      } else if (x === 'b0') active?.click();
      else if (x === 'b1') this.back();
      else if (x === 'b9' && !this.dialog) {
        this.close();
        if (this.host.menu) this.host.menu.open();
      } else if ((x === 'b4' || x === 'b5') && !this.dialog && !this.page) {
        const order = [...this.tabs.keys()];
        this.show(order[(order.indexOf(this.tab) + (x === 'b5' ? 1 : order.length - 1)) % order.length]!);
      }
    }
  }
}
