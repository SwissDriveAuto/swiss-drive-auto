/**
 * The settings page: an overlay over the viewer to re-map the keyboard and
 * the gamepad and to set the look and stick options. Usable with the mouse,
 * the keyboard (Tab, arrows, Enter, Esc) and the gamepad (d-pad or left
 * stick to move, A to choose, B to go back, LB / RB to switch tabs). The
 * viewer's own input is paused while it is open (main.ts). Every change
 * applies at once and is saved through the host.
 */
import {
  actionSpec,
  buttonName,
  assign,
  canBind,
  clearSlot,
  findConflicts,
  formatPad,
  GROUPS,
  hasRoom,
  invertSource,
  keyName,
  padName,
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
import { choosePad, shapeStick, type PadState } from './gamepad.ts';
import { LOCALE_NAMES, LOCALES, matchLocale, type Locale } from './i18n.ts';
import { t } from './locale.ts';
import type { PluginPage } from './plugins.ts';
import { cloneSettings, DEFAULT_OPTIONS, fromStored, OPTION_RANGES, RACE_TOP_SPEED_KMH, toStored, URL_OPTIONS, type Options, type Settings } from './settings.ts';
import { SETTINGS_KEY } from './storage-keys.ts';

export interface SettingsHost {
  /** The settings as stored (not including URL overrides). */
  settings(): Settings;
  /** Options the URL sets for this visit. */
  readonly url: Partial<Options>;
  /** Applies and saves new settings; false when they could not be saved. */
  apply(s: Settings): boolean;
  /** Whether the browser lets the page store settings. */
  readonly storage: boolean;
  /** Key names of the user's keyboard layout, where the browser tells them. */
  layout(): ReadonlyMap<string, string> | undefined;
  onOpen(): void;
  onClose(): void;
  /** The "Removed objects" tab's content (removal-tool.ts), when there is a world package. */
  removed?: HTMLElement;
  /** Choices known only at run time (the recorded engine sounds), by option. */
  choices?(key: keyof Options): readonly string[] | undefined;
  /** Options of features the game runs without (the ground look without imagery): not shown. */
  hidden?: ReadonlySet<keyof Options>;
  /** Actions of features the game runs without (removing trees everywhere without removals): not shown. */
  hiddenActions?: ReadonlySet<ActionId>;
  /** The language picker: the active language, the stored choice (undefined: the browser's) and choosing one (saves it and reloads the page); undefined: no picker (no storage). */
  language?: { readonly active: Locale; stored(): Locale | undefined; choose(locale: Locale | undefined): void };
  /** Extra pages after the engine's own (plugins' `settings.sections`); `refreshTabs` after they change. */
  pages?(): readonly PluginPage[];
}

/** A page of the engine's own, or `plugin:<id>`. */
type Tab = 'driving' | 'world' | 'keys' | 'pad' | 'removed' | `plugin:${string}`;
type Pad = PadState & { id?: string; mapping?: string };

/** How long a capture waits for a key or a pad input, ms. */
const CAPTURE_MS = 6000;
/** An axis counts as moved when it is this far from where it rested when the capture began. */
const AXIS_CAPTURE = 0.6;

const OPTION_LABELS: Record<keyof Options, { label: string; percent?: boolean; note?: string; choices?: readonly string[] }> = {
  mouseLook: { label: 'Mouse look speed', percent: true },
  invertMouseY: { label: 'Invert mouse up / down' },
  padLook: { label: 'Right stick: look speed (turn and up / down)', percent: true, note: 'lower turns more slowly' },
  padMove: { label: 'Left stick: walking and flying speed', percent: true },
  padSteer: { label: 'Left stick: steering sensitivity', percent: true, note: 'lower is gentler around the centre; full stick still steers fully' },
  deadZone: { label: 'Stick dead zone', percent: true, note: 'raise it if the view drifts with the stick let go' },
  moveCurve: { label: 'Left stick response curve', note: '1 is linear; higher is finer near the centre' },
  lookCurve: { label: 'Right stick response curve', note: '1 is linear; higher is finer near the centre' },
  invertY: { label: 'Invert right stick up / down' },
  groundLook: {
    label: 'Ground of world packages',
    note: 'Y cycles it; the imagery is a reference layer: low is about 2 m per pixel everywhere, high the finest downloaded (low where there is none)',
    choices: ['Game look: textures and trees', 'Aerial imagery, low', 'Aerial imagery, high'],
  },
  buildingLook: { label: 'Buildings of world packages', note: 'B cycles it', choices: ['Facades: windows, walls and roof tiles', 'Coloured: roofs from the imagery, plaster walls', 'Plain: one wall and one roof colour'] },
  showStats: { label: 'Frame-rate box (top left)', note: 'also its ×' },
  helpLevel: { label: 'Key help on screen', note: 'H steps through it: while driving full, driving keys only, none', choices: ['None', 'Driving keys only', 'Full help'] },
  notes: { label: 'Notes at the top (what happened, key hints)', note: 'key hints: at the start, getting in and out of the car, a gamepad connected', choices: ['All notes', 'No key hints', 'None'] },
  showCoords: { label: 'Coordinates: latitude and longitude, LV95 east and north, height above sea level' },
  showAddress: { label: 'Location line: address, street, motorway and exit, or locality', note: 'world packages with the address layer' },
  minimap: { label: 'Minimap (bottom right): roads, route and race gates', note: 'while driving close up, while flying zoomed out' },
  compass: { label: 'Compass (top) while flying' },
  treeCollisions: { label: 'Tree collisions: trunks stop the walker and the car', note: 'game look of world packages; flying never collides; races always collide with them' },
  ghostCar: { label: 'Ghost car: replay the best run of a race', note: 'a translucent car, no collision' },
  raceStarts: { label: 'Race starts in the world and on the minimap', note: 'the full map shows them with its race list', choices: ['Only near them', 'Everywhere'] },
  raceStartsRange: { label: 'Race starts: shown within, m', note: 'with “Only near them”: how near a start must be to show' },
  carTopSpeed: { label: 'Car: top speed on paved roads, km/h', note: `120 is the built-in car; high speeds outrun the loading of the world; races always use ${RACE_TOP_SPEED_KMH}` },
  bikeTopSpeed: { label: 'Motorbike: top speed on paved roads, km/h', note: `100 is the built-in motocross bike; it is quicker off the road than the car; races always use ${RACE_TOP_SPEED_KMH}` },
  vehicle: { label: 'Vehicle to drive', note: 'the switch-vehicle key changes it, also while driving', choices: ['Car', 'Motocross motorbike'] },
  sound: { label: 'Driving sound: engine, tyres and wind', note: 'the browser starts it after a key press or a click on the page' },
  soundVolume: { label: 'Volume', percent: true },
  carSound: { label: 'Car engine', choices: [] },
  bikeSound: { label: 'Motorbike engine', choices: [], note: 'recorded engines are added as files: see viewer/public/sounds/README.md' },
  flySpeed: { label: 'Flying speed over the map, km/h', note: 'also the faster / slower flying keys; the run key flies five times faster, up to 2000 km/h' },
  quality: {
    label: 'Graphics quality',
    note: 'O cycles it; lowest and low have no shadows and a plain sky, lowest also the shortest view and the fewest trees (for old integrated graphics)',
    choices: ['Lowest: shortest view, fewest trees', 'Low: plain look, no shadows', 'Medium: sun shadows, sky and haze', 'High: sharper, longer shadows'],
  },
  resolution: { label: 'Render resolution', percent: true, note: 'of the screen’s; lower draws fewer pixels and is much faster on high-resolution screens, at the cost of a softer picture' },
  trees: { label: 'Trees', note: 'the game look’s 3D trees and the tree cards beyond them; races without trees keep their own best times and ghosts' },
  farBuildings: { label: 'Distant buildings', note: 'simple boxes beyond the detailed buildings' },
  shadows: { label: 'Sun shadows', note: 'medium and high only' },
  antialias: { label: 'Smooth edges (antialiasing)', note: 'takes effect the next time the game starts (reload the page)' },
};
const VEHICLE_OPTIONS: (keyof Options)[] = ['vehicle', 'carTopSpeed', 'bikeTopSpeed'];
const RACE_OPTIONS: (keyof Options)[] = ['ghostCar', 'raceStarts', 'raceStartsRange'];
const SOUND_OPTIONS: (keyof Options)[] = ['sound', 'soundVolume', 'carSound', 'bikeSound'];
const GRAPHICS_OPTIONS: (keyof Options)[] = ['quality', 'resolution', 'trees', 'farBuildings', 'shadows', 'antialias'];
const VIEW_OPTIONS: (keyof Options)[] = ['groundLook', 'buildingLook', 'helpLevel', 'notes', 'showStats', 'showCoords', 'showAddress', 'minimap', 'compass'];
const MOVING_OPTIONS: (keyof Options)[] = ['flySpeed', 'treeCollisions'];
const MOUSE_OPTIONS: (keyof Options)[] = ['mouseLook', 'invertMouseY'];
const PAD_OPTIONS: (keyof Options)[] = ['padLook', 'padMove', 'padSteer', 'deadZone', 'moveCurve', 'lookCurve', 'invertY'];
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
  private readonly tabs = new Map<Tab, HTMLButtonElement>();
  private readonly tabBar: HTMLElement;
  /** Aborted by `dispose`: removes the window listener. */
  private readonly listening = new AbortController();
  private tab: Tab = 'driving';
  /** The key groups unfolded on the keyboard and gamepad pages. */
  private readonly unfolded = new Set<string>(OPEN_GROUPS.flatMap((g) => [`keys:${g}`, `pad:${g}`]));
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
    const close = button('Close', () => this.close(), 'settings-close', 'Close (Esc or the comma key; gamepad B or Menu)');
    this.panel = el(
      'div',
      { className: 'settings-panel' },
      el('div', { className: 'settings-head' }, el('h2', {}, 'Settings'), tabBar, close),
      this.body,
      el(
        'div',
        { className: 'settings-bottom' },
        this.status,
        el(
          'div',
          { className: 'settings-foot small' },
        el('span', {}, 'Every change applies at once and is saved in this browser. Gamepad: d-pad to move, A to choose, B back, LB / RB for the pages.'),
          el('span', { className: 'settings-actions' }, button('Export', () => this.exportFile(), '', 'Save the settings to a file'), button('Import', () => this.importFile(), '', 'Load settings from a file'), button('Reset all', () => this.confirmReset('all'), '', 'Everything back to the defaults')),
        ),
      ),
    );
    this.root = el('div', { id: 'settings', hidden: true }, this.panel);
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', 'Settings');
    // clicks on the dimmed background close the page
    this.root.addEventListener('pointerdown', (e) => e.target === this.root && !this.dialog && !this.capture && this.close());
    window.addEventListener('keydown', (e) => this.onKey(e), { capture: true, signal: this.listening.signal });
    if (!host.storage) this.setStatus('This browser does not let the page store settings (private mode?): changes last until the page is reloaded.', true);
  }

  /** Stops listening to the keyboard and takes the page off the screen. */
  dispose(): void {
    this.listening.abort();
    this.root.remove();
  }

  /** Builds the tab bar again (the plugins' pages changed); an open plugin page that went away falls back to the first page. */
  refreshTabs(): void {
    this.tabs.clear();
    const pages = this.host.pages?.() ?? [];
    const list: [Tab, string][] = [
      ['driving', 'Driving and sound'],
      ['world', 'World and display'],
      ['keys', 'Keyboard and mouse'],
      ['pad', 'Gamepad'],
      ...(this.host.removed ? ([['removed', 'Removed objects']] as [Tab, string][]) : []),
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
    if (this.root?.hidden === false && !this.capture && !this.dialog) this.show(this.tab);
  }

  /** The plugin page a tab stands for. */
  private pluginPage(tab: Tab): PluginPage | undefined {
    return tab.startsWith('plugin:') ? this.host.pages?.().find((p) => `plugin:${p.id}` === tab) : undefined;
  }

  /** Draws the page again (choices known later, such as the recorded engines). */
  refresh(): void {
    if (this.isOpen && !this.capture && !this.dialog) this.render();
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  open(tab: Tab = this.tab): void {
    if (this.isOpen) return;
    this.root.hidden = false;
    this.host.onOpen();
    // buttons held while opening (Menu after its long press) do nothing until released
    this.navHeld = new Set(this.padDown(readPad()));
    this.show(tab);
  }

  close(): void {
    if (!this.isOpen) return;
    this.cancelCapture();
    this.dialog?.cancel();
    this.root.hidden = true;
    // nothing keeps the focus (the gear button would take Space or Enter meant for the viewer)
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.host.onClose();
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  /** Per frame while open: the live pad view, pad navigation and pad capture. */
  update(now: number): void {
    if (!this.isOpen) return;
    const pad = readPad();
    this.updatePadView(pad);
    if (this.capture) {
      if (now > this.capture.until) {
        this.cancelCapture('No input within 6 s: nothing changed.');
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
    for (const [t, b] of this.tabs) {
      b.setAttribute('aria-selected', String(t === tab));
      b.classList.toggle('active', t === tab);
    }
    this.render();
    this.panel.scrollTop = 0;
    this.tabs.get(tab)?.focus();
    const page = this.pluginPage(tab);
    if (page?.onShow) {
      try {
        page.onShow();
      } catch (err) {
        console.error(`[plugins] onShow of the settings page "${page.id}" failed`, err);
      }
    }
  }

  private render(): void {
    const focusKey = (document.activeElement as HTMLElement | null)?.dataset?.key;
    this.padView = undefined;
    const s = this.host.settings();
    if (this.tab === 'keys') this.body.replaceChildren(...this.keyboardTab(s));
    else if (this.tab === 'pad') this.body.replaceChildren(...this.padTab(s));
    else if (this.tab === 'removed' && this.host.removed) this.body.replaceChildren(el('h3', {}, 'Removed buildings and trees'), this.host.removed);
    else if (this.pluginPage(this.tab)) this.body.replaceChildren(el('h3', {}, this.pluginPage(this.tab)!.title), this.pluginPage(this.tab)!.content);
    else if (this.tab === 'world') this.body.replaceChildren(...this.worldTab(s));
    else this.body.replaceChildren(...this.drivingTab(s));
    // keep the focus on the same control after a re-render
    if (focusKey) (this.body.querySelector(`[data-key="${CSS.escape(focusKey)}"]`) as HTMLElement | null)?.focus();
  }

  private save(s: Settings, message = 'Saved.'): void {
    const ok = this.host.apply(s);
    this.setStatus(ok ? message : `${message.replace(/ ?Saved\.$/, '')} Applied, but not saved: the browser does not let the page store settings.`, !ok);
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
    const out: Node[] = [el('h3', {}, 'Mouse'), this.optionsTable(s, MOUSE_OPTIONS), el('h3', {}, 'Keys')];
    for (const group of Object.keys(GROUPS) as GroupId[]) {
      const table = el('table', { className: 'settings-table' });
      for (const a of SPECS) {
        if (a.group !== group || a.only === 'pad' || this.host.hiddenActions?.has(a.id as ActionId)) continue;
        const id = a.id as ActionId;
        if (a.kind === 'axis') {
          this.keyRow(table, a, `${a.label}: ${a.pos}`, { id, field: 'keys', index: 0 }, b);
          this.keyRow(table, a, `${a.label}: ${a.neg}`, { id, field: 'neg', index: 0 }, b);
        } else this.keyRow(table, a, a.label, { id, field: 'keys', index: 0 }, b);
      }
      out.push(this.fold(`keys:${group}`, GROUPS[group].label, table));
    }
    out.push(
      el('p', { className: 'small' }, 'Up to two keys per action; actions without a key can get one here. The same key may do one thing on foot and another in the car. Esc, Tab, F5, F11, F12, Ctrl, Alt and the system key stay the browser’s.'),
      el('div', { className: 'settings-actions' }, button('Reset keyboard to defaults', () => this.confirmReset('keys'))),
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
        cell.append(el('span', { className: 'binding fixed', title: 'Fixed, so the settings are always reachable' }, code ? `${keyName(code, this.host.layout())} (fixed)` : ''));
        continue;
      }
      if (code === undefined && i > keys.length) continue;
      const bind = button(code ? keyName(code, this.host.layout()) : i === keys.length ? 'add' : '', () => this.startCapture(slot, 'keys', false), code ? 'binding' : 'binding empty', 'Choose to press a new key');
      bind.dataset.key = k;
      cell.append(bind);
      if (code) {
        const clear = button('×', () => this.save({ ...this.host.settings(), bindings: clearSlot(this.host.settings().bindings, slot) }, `${keyName(code)} removed from “${label}”. Saved.`), 'clear', `Remove ${keyName(code)}`);
        clear.dataset.key = `${k}:x`;
        clear.setAttribute('aria-label', `Remove ${keyName(code)} from ${label}`);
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
      el('h3', {}, 'Sticks'),
      this.optionsTable(s, PAD_OPTIONS),
      el('p', { className: 'small' }, 'Try it: move the sticks now; the line below shows what reaches the viewer with these values (100 % is the built-in behaviour).'),
      preview,
      this.fold('pad:live', 'Connected gamepad (live view)', name, el('p', { className: 'small' }, 'What the browser reports: lit buttons are pressed, bars show the axes. Pads without the standard mapping use other numbers; bind them here by pressing them.'), buttons, axes),
      el('h3', {}, 'Buttons'),
    ];
    for (const group of Object.keys(GROUPS) as GroupId[]) {
      const table = el('table', { className: 'settings-table' });
      for (const a of SPECS) {
        if (a.group !== group || (!canBind(a, 'pad') && !(a.fixed && a.pad)) || this.host.hiddenActions?.has(a.id as ActionId)) continue;
        this.padRow(table, a, b);
      }
      out.push(this.fold(`pad:${group}`, GROUPS[group].label, table));
    }
    out.push(
      el('p', { className: 'small' }, 'Axes (moving, looking, throttle, steering) take up to four sources: a stick axis or a trigger, each with ⇅ to invert it; they add up. Buttons take one button, or a stick pushed one way. The same button may do one thing on foot and another in the car. VR controllers (Quest) keep their own layout and are not re-mapped here.'),
      el('div', { className: 'settings-actions' }, button('Reset gamepad to defaults', () => this.confirmReset('pad'))),
    );
    return out;
  }

  private padRow(table: HTMLTableElement, a: ActionSpec, b: Bindings): void {
    const id = a.id as ActionId;
    const tr = table.insertRow();
    tr.insertCell().textContent = a.label;
    const cell = tr.insertCell();
    cell.className = 'pad-cell';
    const list = b[id].pad;
    if (a.fixed) {
      cell.append(el('span', { className: 'binding fixed', title: 'Fixed, so the settings are always reachable' }, `${list.map((s) => padName(parsePad(a.kind, s)!)).join(', ')} (hold, fixed)`));
      return;
    }
    list.forEach((s, index) => {
      const r = parsePad(a.kind, s);
      if (!r) return;
      const slot: Slot = { id, field: 'pad', index };
      const k = `p:${id}:${index}`;
      const sign = a.kind === 'axis' ? (r.invert ? '−' : '+') : '';
      const chip = button(`${sign}${padName(r)}${a.kind === 'axis' && r.type === 'axis' && r.invert ? ' (inverted)' : ''}`, () => this.startCapture(slot, 'pad', r.type === 'button' && !!r.invert), 'binding', 'Choose to press a new button or move a stick');
      chip.dataset.key = k;
      cell.append(chip);
      if (a.kind === 'axis') {
        const inv = button('⇅', () => this.save({ ...this.host.settings(), bindings: invertSource(this.host.settings().bindings, slot) }), 'clear', 'Invert this source');
        inv.dataset.key = `${k}:i`;
        inv.setAttribute('aria-label', `Invert ${padName(r)}`);
        cell.append(inv);
      }
      const clear = button('×', () => this.save({ ...this.host.settings(), bindings: clearSlot(this.host.settings().bindings, slot) }, `${padName(r)} removed from “${a.label}”. Saved.`), 'clear', 'Remove');
      clear.dataset.key = `${k}:x`;
      clear.setAttribute('aria-label', `Remove ${padName(r)} from ${a.label}`);
      cell.append(clear);
    });
    if (hasRoom({ id, field: 'pad' }, b)) {
      const slot: Slot = { id, field: 'pad', index: list.length };
      if (a.kind === 'axis') {
        for (const negative of [false, true]) {
          const add = button(`add: ${negative ? a.neg : a.pos}`, () => this.startCapture(slot, 'pad', negative), 'binding empty');
          add.dataset.key = `p:${id}:add${negative ? '-' : '+'}`;
          cell.append(add);
        }
      } else {
        const add = button('add', () => this.startCapture(slot, 'pad', false), 'binding empty');
        add.dataset.key = `p:${id}:add`;
        cell.append(add);
      }
    }
  }

  private updatePadView(pad: Pad | undefined): void {
    const v = this.padView;
    if (!v) return;
    const name = pad ? `${pad.id ?? 'Gamepad'}${pad.mapping === 'standard' ? ' (standard mapping)' : ' (no standard mapping: button numbers may differ)'}` : 'No gamepad seen yet: connect one and press a button on it (browsers show a pad to the page only after a press).';
    if (v.name.textContent !== name) v.name.textContent = name;
    const n = pad?.buttons.length ?? 0;
    if (v.buttons.childElementCount !== n) v.buttons.replaceChildren(...Array.from({ length: n }, (_, i) => el('span', { className: 'pad-button', title: `button ${i}` }, pad?.mapping === 'standard' ? buttonName(i) : String(i))));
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
    return [el('h3', {}, 'Vehicles'), this.optionsTable(s, VEHICLE_OPTIONS), el('h3', {}, 'Races'), this.optionsTable(s, RACE_OPTIONS), el('h3', {}, 'Sound'), this.optionsTable(s, SOUND_OPTIONS)];
  }

  /** The language picker (first on the world tab): automatic (the browser's) or a language; a change reloads the page. */
  private languagePicker(): Node[] {
    const lang = this.host.language;
    if (!lang) return [];
    const browser = typeof navigator === 'undefined' ? undefined : matchLocale(navigator.languages ?? [navigator.language]);
    const select = el('select', { id: 'opt-language' });
    select.append(el('option', { value: '', selected: !lang.stored() }, t('settings.language.auto', { name: LOCALE_NAMES[browser ?? 'en'] })));
    for (const l of LOCALES) select.append(el('option', { value: l, selected: lang.stored() === l, lang: l }, LOCALE_NAMES[l]));
    select.addEventListener('change', () => lang.choose((select.value || undefined) as Locale | undefined));
    const table = el('table', { className: 'settings-table options' });
    const tr = table.insertRow();
    const labelCell = tr.insertCell();
    labelCell.append(el('label', { htmlFor: 'opt-language' }, t('settings.language')), el('div', { className: 'small' }, t('settings.language.note')));
    tr.insertCell().append(select);
    return [el('h3', {}, t('settings.language')), table];
  }

  private worldTab(s: Settings): Node[] {
    return [
      ...this.languagePicker(),
      el('h3', {}, 'Graphics'),
      this.optionsTable(s, GRAPHICS_OPTIONS),
      el('p', { className: 'small' }, 'For a slow computer: quality lowest, resolution 50 %, trees and distant buildings off. The frame-rate box (top left) shows the effect.'),
      el('h3', {}, 'What is shown'),
      this.optionsTable(s, VIEW_OPTIONS),
      el('h3', {}, 'Walking and flying'),
      this.optionsTable(s, MOVING_OPTIONS),
      el('p', { className: 'small' }, `Saved in this browser only (localStorage, key “${SETTINGS_KEY}”), as the differences from the defaults. Address options (${Object.values(URL_OPTIONS)
        .map((p) => `?${p}=`)
        .join(', ')}) override the saved values for one visit.`),
    ];
  }

  private optionsTable(s: Settings, keys: (keyof Options)[]): HTMLTableElement {
    const table = el('table', { className: 'settings-table options' });
    for (const key of keys) {
      if (this.host.hidden?.has(key)) continue;
      const meta = OPTION_LABELS[key];
      const choices = this.host.choices?.(key) ?? meta.choices;
      const range = OPTION_RANGES[key];
      // the sound's own settings rest while the sound is off
      const off = key !== 'sound' && SOUND_OPTIONS.includes(key) && !({ ...s.options, ...this.host.url }).sound;
      const fromUrl = key in this.host.url;
      const value = fromUrl ? this.host.url[key]! : s.options[key];
      const tr = table.insertRow();
      const labelCell = tr.insertCell();
      const id = `opt-${key}`;
      labelCell.append(el('label', { htmlFor: id }, meta.label));
      if (meta.note) labelCell.append(el('div', { className: 'small' }, meta.note));
      if (fromUrl) labelCell.append(el('div', { className: 'small warn' }, `Set by ?${URL_OPTIONS[key]}= in the address for this visit.`));
      const cell = tr.insertCell();
      const commit = (v: number | boolean) => {
        const next = cloneSettings(this.host.settings());
        (next.options as unknown as Record<string, number | boolean>)[key] = v;
        this.host.apply(next);
        this.setStatus(`${meta.label}: ${format(v)}. Saved.`);
      };
      const format = (v: number | boolean) => (typeof v === 'boolean' ? (v ? 'on' : 'off') : choices ? (choices[v] ?? String(v)) : meta.percent ? `${Math.round(v * 100)} %` : v.toFixed(1));
      if (choices) {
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
          // options that depend on this one (the sound's) follow
          this.render();
        });
        cell.append(box);
      } else {
        const out = el('output', { className: 'option-value' }, format(value as number));
        const slider = el('input', { type: 'range', id, min: String(range.min), max: String(range.max), step: String(range.step), value: String(value), disabled: fromUrl || off });
        slider.dataset.key = id;
        slider.addEventListener('input', () => {
          out.textContent = format(Number(slider.value));
          commit(Number(slider.value));
        });
        const reset = button('default', () => {
          commit(DEFAULT_OPTIONS[key] as number);
          this.render();
        }, 'clear', `Back to ${format(DEFAULT_OPTIONS[key])}`);
        reset.dataset.key = `${id}:d`;
        reset.disabled = fromUrl || off;
        cell.append(slider, out, reset);
      }
    }
    return table;
  }

  private updatePreview(pad: Pad | undefined): void {
    const p = this.padView?.preview;
    if (!p) return;
    if (!pad) {
      p.textContent = 'No gamepad seen yet.';
      return;
    }
    const o = { ...this.host.settings().options, ...this.host.url };
    const ax = (i: number) => pad.axes[i] ?? 0;
    const look = shapeStick(ax(2), ax(3), o.deadZone, o.lookCurve);
    const move = shapeStick(ax(0), ax(1), o.deadZone, o.moveCurve);
    const steer = shapeStick(ax(0), ax(1), o.deadZone, o.moveCurve / o.padSteer);
    const pct = (v: number) => `${Math.round(v * 100)} %`;
    p.textContent = `Turn rate ${pct(Math.abs(look.x) * o.padLook)}, tilt rate ${pct(Math.abs(look.y) * o.padLook)} of the built-in full speed · walking ${pct(Math.hypot(move.x, move.y) * o.padMove)} · steering ${pct(Math.abs(steer.x))} of full lock`;
  }

  // ---------------------------------------------------------------- export, import, reset

  private exportFile(): void {
    const json = `${JSON.stringify({ ...toStored(this.host.settings()), exported: new Date().toISOString() }, null, 2)}\n`;
    const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
    const a = el('a', { href: url, download: 'your-map-your-rules-settings.json' });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    this.setStatus('Exported to your-map-your-rules-settings.json (your downloads folder).');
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
        this.setStatus(`${file.name} is not a JSON file: nothing changed.`, true);
        return;
      }
      const { settings, warnings } = fromStored(raw);
      if (warnings.some((w) => w.includes('unknown version') || w.includes('not an object'))) {
        this.setStatus(`${file.name}: ${warnings.join('; ')}. Nothing changed.`, true);
        return;
      }
      this.save(settings, `Imported ${file.name}${warnings.length ? ` (ignored: ${warnings.join('; ')})` : ''}. Saved.`);
    });
    input.click();
  }

  private confirmReset(what: 'keys' | 'pad' | 'all'): void {
    const text = { keys: 'Reset all keyboard bindings to the defaults?', pad: 'Reset all gamepad bindings to the defaults?', all: 'Reset everything (keyboard, gamepad and options) to the defaults?' }[what];
    this.ask(text, [
      ['Reset', () => {
        const s = cloneSettings(this.host.settings());
        s.bindings = resetBindings(s.bindings, what);
        if (what === 'all') s.options = { ...DEFAULT_OPTIONS };
        this.save(s, `${what === 'keys' ? 'Keyboard' : what === 'pad' ? 'Gamepad' : 'Everything'} reset to the defaults. Saved.`);
      }],
      ['Cancel', () => undefined],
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
    const cancel = button('Cancel (Esc)', () => this.cancelCapture('Cancelled: nothing changed.'));
    const root = el('div', { className: 'settings-dialog capture' }, el('div', { className: 'panel-box' }, message, cancel));
    this.panel.append(root);
    this.dialog = { root, cancel: () => this.cancelCapture() };
    cancel.focus();
  }

  private capturePrompt(c: Capture, seconds: number): string {
    const a = actionSpec(c.slot.id);
    const what = a.kind === 'axis' ? `${a.label}: ${c.slot.field === 'neg' || c.negative ? a.neg : a.pos}` : a.label;
    const how = c.device === 'keys' ? 'Press a key' : a.kind === 'axis' ? `Move a stick or pull a trigger the way that should mean “${c.negative ? a.neg : a.pos}”` : 'Press a button on the gamepad (or push a stick one way)';
    return `${how} for “${what}”… (${seconds} s; Esc cancels)`;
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
    const target = actionSpec(slot.id).label;
    const apply = (resolve: 'replace' | 'swap') => this.save({ ...this.host.settings(), bindings: assign(this.host.settings().bindings, slot, input, resolve) }, `${name} now: ${target}. Saved.`);
    if (!conflicts.length) {
      apply('replace');
      return;
    }
    const users = [...new Set(conflicts.map((x) => `${actionSpec(x.id).label} (${GROUPS[actionSpec(x.id).group].label})`))].join(', ');
    const previous = b[slot.id][slot.field][slot.index];
    const choices: [string, () => void][] = [];
    if (previous !== undefined) choices.push([`Swap: they get ${c.device === 'keys' ? keyName(previous, this.host.layout()) : padName(parsePad(actionSpec(slot.id).kind, previous)!)}`, () => apply('swap')]);
    choices.push(['Replace: take it from them', () => apply('replace')], ['Cancel', () => this.setStatus('Cancelled: nothing changed.')]);
    this.ask(`${name} is already used for: ${users}.`, choices);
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
    if (!this.isOpen) return;
    const c = this.capture;
    if (c) {
      e.preventDefault();
      e.stopPropagation();
      if (e.repeat) return;
      if (e.code === 'Escape') return this.cancelCapture('Cancelled: nothing changed.');
      if (c.device !== 'keys') return;
      const reason = refuseKey(this.host.settings().bindings, e.code, { ctrl: e.ctrlKey && e.code !== 'ControlLeft' && e.code !== 'ControlRight', alt: e.altKey && !e.code.startsWith('Alt'), meta: e.metaKey && !e.code.startsWith('Meta') });
      if (reason) {
        c.until = performance.now() + CAPTURE_MS;
        this.setStatus(`${keyName(e.code, this.host.layout())} cannot be used: ${reason}. Press another key.`, true);
        return;
      }
      this.finishCapture(c, e.code);
      return;
    }
    if (e.code === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (this.dialog) this.dialog.cancel();
      else this.close();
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

  /** Keeps Tab inside the page (or its open question). */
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
    return [...scope.querySelectorAll<HTMLElement>('button, input, select, summary')].filter((x) => !(x as HTMLButtonElement).disabled && x.offsetParent !== null && !(this.dialog === undefined && x.closest('.settings-dialog')));
  }

  private moveFocus(step: number): void {
    const items = this.focusable();
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next = items[(i < 0 ? 0 : i + step + items.length) % items.length]!;
    next.focus();
    next.scrollIntoView({ block: 'nearest' });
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
      else if (x === 'b1') {
        if (this.dialog) this.dialog.cancel();
        else this.close();
      } else if (x === 'b9' && !this.dialog) this.close();
      else if ((x === 'b4' || x === 'b5') && !this.dialog) {
        const order = [...this.tabs.keys()];
        this.show(order[(order.indexOf(this.tab) + (x === 'b5' ? 1 : order.length - 1)) % order.length]!);
      }
    }
  }
}
