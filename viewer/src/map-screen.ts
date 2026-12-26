/**
 * The full-screen map (M): the package's map tiles (map-tiles.ts), north
 * up, with the player's position and heading, the house, the destination,
 * the route and place labels. Drag pans, the wheel and + / − zoom, a click
 * sets the destination, the search box finds places by name; a gamepad pans
 * with the left stick, zooms with the triggers or the right stick and sets
 * the destination at the cross with A. The teleport icon (T, the pad's RB by
 * default: the `map-teleport` binding) takes the player to the destination
 * (teleport.ts). M or Esc closes it.
 */
import { inputHeld } from './input-hold.ts';
import { MapMenu } from './map-menu.ts';
import { buttonsDown, choosePad, type PadState } from './gamepad.ts';
import { MAP_COLOURS, MapPainter, type MapData, type MapView } from './map-tiles.ts';
import { drawPerson, mppForAll, type Person } from './people.ts';
import { pointFallback, type LabelKind } from './place-label.ts';
import type { OutlineLayer } from './map-overview.ts';
import { kindLabel, type PlaceHit, type PlaceIndex } from './places.ts';
import { copyWithFeedback, lv95Of, parsePosition, positionText, yawOf } from './location.ts';
import type { Route } from './route.ts';
import { creditLine, type MapCredits } from './credits.ts';
import { t } from './locale.ts';
import { pinch } from './touch-mapper.ts';
import { closeButton, iconButton, titleRow } from './ui-buttons.ts';
import type { Arrival } from './teleport.ts';

/** The map at a point: in the world now, in a block it can still open (`far`), or none. */
export type MapAt = 'here' | 'far' | 'none';

/** A search result: a place, or the position written in the field (a pasted link or coordinates). */
type SearchHit = Omit<PlaceHit, 'kind'> & ({ kind: PlaceHit['kind'] } | { kind: 'position'; arrival: Arrival });

export interface MapScreenHost {
  data: MapData;
  places(): PlaceIndex | undefined;
  /** The player now: position and view direction (yaw: 0 looks north, −z). */
  player(): { x: number; z: number; yaw: number };
  /** Everybody at the screen in their colours, the one whose map this is too; absent or one: a white arrow for the player. */
  people?(): readonly Person[];
  house(): { x: number; z: number } | undefined;
  destination(): { x: number; z: number; label: string; arrival?: Arrival } | undefined;
  route(): Route | undefined;
  /** What the route panel says (mode, distance, time, or why there is none). */
  routeStatus(): string;
  /** The player's location line ('' when off or unknown), shown above the route status. */
  location(): string;
  /** Sets the destination; `resolve` names it from the address layer once loaded (place-label.ts); `arrival`: how a teleport arrives there. */
  setDestination(x: number, z: number, label: string, resolve?: LabelKind, arrival?: Arrival): void;
  clearDestination(): void;
  /** Teleports the player to the destination (and closes the map); undefined: no teleport here. */
  teleport?(x: number, z: number, label: string, arrival?: Arrival): void;
  /** Whether a race is being driven, which a teleport ends (the button says so). */
  racing?(): boolean;
  /** The world's map at (x, z), for a pasted position (absent: taken as there). */
  mapAt?(x: number, z: number): MapAt;
  /** The teleport's binding: its keys (`KeyboardEvent.code`), its pad button and both as text. */
  teleportBinding?(): { keys: readonly string[]; pad: number | undefined; text: string };
  /** The pad buttons that open the map: they close it too, besides B and View. */
  mapButtons?(): readonly number[];
  /** The keys that toggle the map (the `map` binding). */
  isMapKey(code: string): boolean;
  /** The sources of the data: the short line of credits at the bottom right names them (the game shows it only there while a map exists). */
  credits: MapCredits;
  /** Opens the page with all credits, over the map. */
  openCredits(): void;
  /** The button of the game's menu (game-menu.ts), in the top line before "Races". */
  menuButton?: HTMLButtonElement;
  /** Whether a page or the menu of the game is open over the map: the keys are not the map's then. */
  covered(): boolean;
  /** The map's extent (world frame), to keep the view near it. */
  extent: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** The country outline drawn outside the loaded area (map-overview.ts); with it the view may cover its whole extent. */
  outline?(): OutlineLayer | undefined;
  /** The package origin: with it the panel shows the LV95 coordinates of the player and the destination with Copy buttons. */
  origin?: { e0: number; n0: number };
  /** The player's height and height above the ground, for the copied position. */
  playerHeight?(): { y: number; aboveGround?: number } | undefined;
  onClose(): void;
  /** Something drawn and edited over the map (the race designer, race-map.ts). */
  overlay?: MapOverlay;
}

/** An entry of the map's "Edit map" menu: a tool that changes the map (road styles, …). */
export interface MapTool {
  /** Stable, e.g. `roads`. */
  id: string;
  label: string;
  /** Cannot be used now (a race is edited or driven). */
  disabled?: boolean;
  /** Opens the tool's panel. */
  open(): void;
}

/** A layer over the map with its own panel, drawing, pointer and keys (world coordinates; `k` the device pixel ratio). */
export interface MapOverlay {
  readonly panel: HTMLElement;
  /** A button of the overlay on the search's line, to its right (the races panel's). */
  readonly topButton?: HTMLElement;
  /** The overlay's entries of the "Edit map" menu, asked for each time the map is drawn or the menu opens (without any there is no menu). */
  mapTools?(): readonly MapTool[];
  /** Closes the panel of the overlay's tool, which gives its place to another overlay's (`stackOverlays`). */
  close?(): void;
  /** The map opens, centred on the player: its first drawing follows. */
  opened?(): void;
  /** Set by the map: ask for a redraw. */
  redraw?: () => void;
  draw(c: CanvasRenderingContext2D, sx: (x: number) => number, sy: (z: number) => number, k: number, mpp: number): void;
  /** A press at (x, z): true when the overlay takes it (and the drag that follows) instead of panning and setting the destination. */
  down?(x: number, z: number, e: PointerEvent, mpp: number): boolean;
  move?(x: number, z: number, e: PointerEvent): void;
  up?(x: number, z: number, e: PointerEvent, moved: boolean): void;
  /** The mouse moves over (x, z) without a button: true to draw the map again (what a click would do there). */
  hover?(x: number, z: number): boolean;
  /** A click (no drag) on the map that `down` did not take: true when used (instead of setting the destination). */
  click?(x: number, z: number, e: PointerEvent, mpp: number): boolean;
  /** A key while the map is open (not in a text field): true when used. */
  key?(e: KeyboardEvent): boolean;
  /** Whether `key` should also get this key while a field of the panel has the focus (normally fields keep their keys). */
  keyInField?(e: KeyboardEvent): boolean;
  /** The wheel at (x, z): true when used (instead of zooming). */
  wheel?(x: number, z: number, e: WheelEvent): boolean;
  /** The pad's A at the cross: true when used (instead of setting the destination). */
  pick?(x: number, z: number, mpp: number): boolean;
}

/**
 * Several overlays as one: drawn in order, the last on top; a press, a click,
 * a key, the wheel or the pad's A goes to the first that takes it (the drag
 * after a press to the one that took the press). Their panels sit side by side.
 */
export function stackOverlays(...list: MapOverlay[]): MapOverlay {
  let pressed: MapOverlay | undefined;
  const panel = el('div', { className: 'map-overlays' }, ...list.map((o) => o.panel));
  panel.style.display = 'contents';
  const topButton = list.find((o) => o.topButton)?.topButton;
  return {
    panel,
    ...(topButton ? { topButton } : {}),
    mapTools: () =>
      list.flatMap((o) =>
        (o.mapTools?.() ?? []).map((tool) => ({
          ...tool,
          open: () => {
            for (const other of list) if (other !== o) other.close?.();
            tool.open();
          },
        })),
      ),
    opened: () => {
      for (const o of list) o.opened?.();
    },
    set redraw(fn: (() => void) | undefined) {
      for (const o of list) o.redraw = fn;
    },
    get redraw() {
      return list[0]?.redraw;
    },
    draw: (c, sx, sy, k, mpp) => {
      for (const o of list) o.draw(c, sx, sy, k, mpp);
    },
    down(x, z, e, mpp) {
      pressed = list.find((o) => o.down?.(x, z, e, mpp));
      return !!pressed;
    },
    move: (x, z, e) => pressed?.move?.(x, z, e),
    up(x, z, e, moved) {
      pressed?.up?.(x, z, e, moved);
      pressed = undefined;
    },
    hover: (x, z) => list.some((o) => o.hover?.(x, z)),
    click: (x, z, e, mpp) => list.some((o) => o.click?.(x, z, e, mpp)),
    key: (e) => list.some((o) => o.key?.(e)),
    keyInField: (e) => list.some((o) => o.keyInField?.(e)),
    wheel: (x, z, e) => list.some((o) => o.wheel?.(x, z, e)),
    pick: (x, z, mpp) => list.some((o) => o.pick?.(x, z, mpp)),
  };
}

const MIN_MPP = 0.15;
/** Farthest zoom out, m per CSS pixel: the area's overview; a package with the country overview (national base) shows the whole country. */
const MAX_MPP = 80;
const MAX_MPP_COUNTRY = 700;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};

export class MapScreen {
  readonly root: HTMLElement;
  private readonly host: MapScreenHost;
  /** What the map is drawn on. */
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private painter: MapPainter;
  private readonly search: HTMLInputElement;
  private readonly results: HTMLUListElement;
  private readonly status: HTMLElement;
  private readonly here: HTMLElement;
  private readonly clearButton: HTMLButtonElement;
  private readonly teleportButton: HTMLButtonElement;
  private readonly keysHelp: HTMLElement;
  private readonly youCoords = el('span', { className: 'map-coords-text' });
  private readonly pointCoords = el('span', { className: 'map-coords-text' });
  private readonly pointRow: HTMLElement;
  private readonly scale: HTMLElement;
  private readonly credits = el('div', { className: 'map-panel map-attribution' });
  /** "Edit map" beside the search: the tools that change the map. */
  private readonly editMenu: MapMenu;
  private view: MapView = { cx: 0, cz: 0, mpp: 6, width: 1, height: 1, dpr: 1 };
  private open = false;
  private dirty = true;
  private hits: SearchHit[] = [];
  private selected = 0;
  private drag: { x: number; y: number; moved: boolean; id: number; overlay?: boolean } | undefined;
  /** A second finger beside the drag's: both move and zoom the map. */
  private second: { x: number; y: number; id: number } | undefined;
  /** Pad: buttons (`slot:button`, of all gamepads: the used one can change) held since before (they act only once released and pressed again), when the pad was last used. */
  private padHeld = new Set<string>();
  private padUsed = 0;
  private lastFrame = 0;
  /** When the map opened: the key press that opened it does not close it again. */
  private openedAt = 0;
  /** Aborted by `dispose`: removes the window listener. */
  private readonly listening = new AbortController();

  constructor(host: MapScreenHost) {
    this.host = host;
    this.canvas = el('canvas', { className: 'map-canvas' });
    this.ctx = this.canvas.getContext('2d')!;
    this.painter = new MapPainter(host.data);
    host.data.onLoad = () => (this.dirty = true);
    this.search = el('input', { type: 'search', placeholder: t('map.search.placeholder'), className: 'map-search', spellcheck: false, autocomplete: 'off' });
    this.editMenu = new MapMenu(t('map.button.edit'), t('map.button.edit.title'), () => host.overlay?.mapTools?.() ?? [], this.listening.signal);
    this.results = el('ul', { className: 'map-results' });
    this.status = el('div', { className: 'map-status' });
    this.here = el('div', { className: 'map-here' });
    // Teleport, Clear and Centre as icons; the tooltip (and accessible name) says what each does
    this.clearButton = iconButton('clear', t('map.button.clear.title'), () => {
      host.clearDestination();
      this.dirty = true;
    });
    this.teleportButton = iconButton('teleport', t('map.button.teleport.choose'), () => this.teleport());
    this.teleportButton.classList.add('map-teleport');
    this.teleportButton.hidden = !host.teleport;
    const centre = iconButton('centre', t('map.button.centre.title'), () => this.centreOnPlayer());
    // the side panel's title row: the map's × on its right
    const close = closeButton(t('map.button.close.title'), () => this.close());
    close.className += ' map-close';
    this.scale = el('div', { className: 'map-scale' });
    this.setCredits(host.credits);
    const copyButton = (title: string, text: () => string | undefined) => {
      const b = el('button', { type: 'button', textContent: t('map.button.copy'), title, className: 'map-copy' });
      b.addEventListener('click', () => {
        const value = text();
        if (value) copyWithFeedback(b, value);
      });
      return b;
    };
    const origin = host.origin;
    const youRow = el('div', { className: 'map-coords' }, `${t('map.coords.you')} `, this.youCoords, ' ', copyButton(t('map.coords.you.copy'), () => {
      if (!origin) return undefined;
      const p = host.player();
      const h = host.playerHeight?.();
      return positionText(origin, { x: p.x, z: p.z, yaw: p.yaw, ...(h ? { y: h.y, ...(h.aboveGround !== undefined ? { aboveGround: h.aboveGround } : {}) } : {}) });
    }));
    this.pointRow = el('div', { className: 'map-coords' }, `${t('map.coords.point')} `, this.pointCoords, ' ', copyButton(t('map.coords.point.copy'), () => {
      const d = host.destination();
      return origin && d ? positionText(origin, { x: d.x, z: d.z }) : undefined;
    }));
    youRow.hidden = !origin;
    this.pointRow.hidden = true;
    this.root = el(
      'div',
      { id: 'map-screen', hidden: true },
      this.canvas,
      el('div', { className: 'map-panel map-top' }, el('div', { className: 'map-top-line' }, this.search, this.editMenu.root, ...(host.menuButton ? [host.menuButton] : []), ...(host.overlay?.topButton ? [host.overlay.topButton] : [])), this.results),
      el('div', { className: 'map-panel map-side' }, titleRow(t('map.title'), close), this.here, youRow, this.pointRow, this.status, el('div', { className: 'map-buttons' }, this.teleportButton, this.clearButton, centre)),
      (this.keysHelp = el('div', { className: 'map-panel map-keys' })),
      // the bottom right: the scale in the corner, the credits to its left, or above it on a narrow screen
      el('div', { className: 'map-corner' }, this.scale, this.credits),
    );
    if (host.overlay) {
      this.root.appendChild(host.overlay.panel);
      host.overlay.redraw = () => (this.dirty = true);
    }
    this.listen();
  }

  get isOpen(): boolean {
    return this.open;
  }

  /** The map tiles (the race designer's removal tool finds mapped buildings in them). */
  get data(): MapData {
    return this.host.data;
  }

  /** A short message in the status line instead of the route's (until `until`, performance.now() ms). */
  private notice: { text: string; until: number } | undefined;

  /** Draws the map again at the next frame (something drawn on it changed). */
  redraw(): void {
    this.dirty = true;
  }

  /** The credits of the data on the map now (again when a block joined). */
  setCredits(credits: MapCredits): void {
    this.credits.replaceChildren(creditLine({ sources: credits, credits: () => this.host.openCredits() }));
  }

  /** The map's tiles of a world that grew: painted again from them, the view, search and destination kept. */
  setData(data: MapData): void {
    this.host.data = data;
    this.painter = new MapPainter(data);
    this.dirty = true;
  }

  openAt(): void {
    if (this.open) return;
    this.open = true;
    this.openedAt = performance.now();
    this.root.hidden = false;
    this.centreOnPlayer();
    this.showPeople();
    this.host.overlay?.opened?.();
    this.padHeld = this.padButtons();
    this.keysHelp.textContent = this.keysText();
    this.search.value = '';
    this.showResults([]);
    this.dirty = true;
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    this.root.hidden = true;
    this.editMenu.close();
    this.search.blur();
    this.drag = this.second = undefined;
    this.host.onClose();
  }

  /** The player's settings changed, maybe from the menu over the open map: what the map shows of them follows. */
  settingsChanged(): void {
    this.keysHelp.textContent = this.keysText();
    this.dirty = true;
  }

  /** The keys line at the bottom (with the teleport's current binding). */
  private keysText(): string {
    const { key, pad } = this.teleportKeys();
    return `${key ? t('map.keys.mouseTeleport', { key }) : t('map.keys.mouse')} ${pad ? t('map.keys.padTeleport', { pad }) : t('map.keys.pad')}`;
  }

  /** The teleport's key and pad button as text ('' when there is none). */
  private teleportKeys(): { key: string; pad: string } {
    const b = this.host.teleport ? this.host.teleportBinding?.() : undefined;
    const [key = '', pad = ''] = (b?.text ?? '').split(' | ').map((s) => s.trim());
    return { key, pad };
  }

  /** Teleports to the destination, if there is one. */
  teleport(): boolean {
    const d = this.host.destination();
    if (!d || !this.host.teleport) return false;
    this.host.teleport(d.x, d.z, d.label, d.arrival);
    return true;
  }

  /** Centres the map on a point (and zooms in to at most `mpp`). */
  show(x: number, z: number, mpp?: number): void {
    this.view.cx = x;
    this.view.cz = z;
    if (mpp !== undefined) this.view.mpp = Math.min(this.view.mpp, mpp);
    this.dirty = true;
  }

  /**
   * Shows a box (world coordinates) whole, with a margin, zoomed in to at most `minMpp` (a single point: centred at that
   * zoom) and out within the map's limits. `cover`: where a panel on the left of the map ends (viewport x, CSS pixels,
   * as `getBoundingClientRect().right`): the box is fitted into the rest, beside the map's own side panel on the right.
   * `below`: where that panel ends at the bottom (viewport y): on a screen too narrow for a place between the two panels,
   * the box goes under it, or, when it is too long for that, beside it and under the map's own panel.
   */
  fit(box: { minX: number; minZ: number; maxX: number; maxZ: number }, opts: { minMpp?: number; cover?: number; below?: number } = {}): void {
    const v = this.view;
    const { left: origin, top: over, width, height } = this.canvas.getBoundingClientRect();
    // the map can have opened just now, before its first frame
    v.width = width;
    v.height = height;
    const side = this.root.querySelector<HTMLElement>('.map-side');
    const sideBox = side?.offsetWidth ? side.getBoundingClientRect() : undefined;
    const right = sideBox ? Math.max(0, v.width - (sideBox.left - origin)) : 0;
    const left = opts.cover !== undefined ? Math.max(0, opts.cover - origin) : 0;
    const under = opts.below !== undefined ? Math.max(0, opts.below - over) : 0;
    const underSide = sideBox ? Math.max(0, sideBox.bottom - over) : 0;
    const free =
      v.width - left - right > 160
        ? { left, right, top: 0 }
        : under && v.height - under > 160
          ? { left: 0, right: 0, top: under }
          : under && v.width - left > 160 && v.height - underSide > 160
            ? { left, right: 0, top: underSide }
            : // no place beside the panels (a phone): the whole map, the panels over it
              { left: 0, right: 0, top: 0 };
    const margin = 40;
    const w = Math.max(80, v.width - free.left - free.right - 2 * margin);
    const h = Math.max(80, v.height - free.top - 2 * margin);
    const max = this.maxMpp();
    const mpp = Math.min(max, Math.max(MIN_MPP, opts.minMpp ?? 4, (box.maxX - box.minX) / w, (box.maxZ - box.minZ) / h));
    v.mpp = mpp;
    // the box's centre in the middle of the free part
    v.cx = (box.minX + box.maxX) / 2 - ((free.left - free.right) / 2) * mpp;
    v.cz = (box.minZ + box.maxZ) / 2 - (free.top / 2) * mpp;
    this.clampView();
    this.dirty = true;
  }

  /** The widest zoom out, m per CSS pixel: a country map goes further. */
  private maxMpp(): number {
    return this.host.outline?.() || this.host.data.manifest.levels[0]!.size > 8000 ? MAX_MPP_COUNTRY : MAX_MPP;
  }

  centreOnPlayer(): void {
    const p = this.host.player();
    this.show(p.x, p.z);
  }

  /** Far enough out for everybody at the screen, unless they are too far apart. */
  private showPeople(): void {
    const people = this.host.people?.() ?? [];
    if (people.length < 2) return;
    const { width, height } = this.canvas.getBoundingClientRect();
    // (the panels are at the top and at both sides)
    this.view.mpp = Math.min(this.maxMpp(), mppForAll(this.host.player(), people, width, height, this.view.mpp, { side: Math.min(320, width / 4), top: 80 }));
  }

  /** The view (tests). */
  get state(): MapView {
    return { ...this.view };
  }

  /** Per frame while open: the pad, then a redraw when something changed (the player moves, tiles arrive). */
  /** A dialog over the map (confirm-dialog.ts) has the pad: the map leaves it alone. */
  padPaused = false;

  update(now: number): void {
    if (!this.open) return;
    const dt = Math.min(0.1, Math.max(0, (now - (this.lastFrame || now)) / 1000));
    this.lastFrame = now;
    this.pollPad(dt, now);
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (this.canvas.width !== Math.round(r.width * dpr) || this.canvas.height !== Math.round(r.height * dpr)) {
      this.canvas.width = Math.round(r.width * dpr);
      this.canvas.height = Math.round(r.height * dpr);
      this.dirty = true;
    }
    this.view.width = r.width;
    this.view.height = r.height;
    this.view.dpr = dpr;
    // the player's arrow moves (a car keeps rolling): redraw a few times a second anyway
    if (!this.dirty && now - this.lastDraw < 250) return;
    this.draw(now);
  }
  private lastDraw = 0;

  private draw(now: number): void {
    this.lastDraw = now;
    this.dirty = !this.painter.draw(this.ctx, this.view, 12);
    this.host.outline?.()?.draw(this.ctx, this.view);
    const c = this.ctx;
    const v = this.view;
    const k = v.dpr;
    const sx = (x: number) => ((x - v.cx) / v.mpp + v.width / 2) * k;
    const sy = (z: number) => ((z - v.cz) / v.mpp + v.height / 2) * k;
    this.drawLabels(sx, sy);
    // the route: a bright line with a dark edge, and a dashed line where the road ends before the destination
    const route = this.host.route();
    if (route && route.cum.length > 1) {
      c.lineJoin = 'round';
      c.lineCap = 'round';
      c.beginPath();
      const pts = route.pts;
      // skip points closer than a pixel
      let lx = Infinity;
      let ly = Infinity;
      for (let i = 0; i < pts.length; i += 3) {
        const x = sx(pts[i]!);
        const y = sy(pts[i + 1]!);
        if (i > 0 && i < pts.length - 3 && Math.abs(x - lx) + Math.abs(y - ly) < 1.5) continue;
        if (i === 0) c.moveTo(x, y);
        else c.lineTo(x, y);
        lx = x;
        ly = y;
      }
      const w = Math.max(4, Math.min(12, 8 / v.mpp)) * k;
      c.strokeStyle = MAP_COLOURS.routeCasing;
      c.lineWidth = w + 3 * k;
      c.stroke();
      c.strokeStyle = MAP_COLOURS.route;
      c.lineWidth = w;
      c.stroke();
      const end = pts.length - 3;
      if (route.dest.gap > 2) this.dashed(sx(pts[end]!), sy(pts[end + 1]!), sx(route.dest.x), sy(route.dest.z));
      const p = this.host.player();
      if (Math.hypot(p.x - pts[0]!, p.z - pts[1]!) > 3) this.dashed(sx(p.x), sy(p.z), sx(pts[0]!), sy(pts[1]!));
    }
    this.host.overlay?.draw(c, sx, sy, k, v.mpp);
    const house = this.host.house();
    if (house) this.houseMarker(sx(house.x), sy(house.z), k);
    const dest = this.host.destination();
    if (dest) this.pin(sx(dest.x), sy(dest.z), k);
    const p = this.host.player();
    const people = this.host.people?.() ?? [];
    for (const o of people.length ? people : [{ ...p, colour: '#ffffff' }]) drawPerson(c, sx(o.x), sy(o.z), o, k);
    // the pad's cross in the middle
    if (now - this.padUsed < 4000) {
      const cx = (v.width / 2) * k;
      const cy = (v.height / 2) * k;
      c.strokeStyle = '#ffffff';
      c.lineWidth = 2 * k;
      c.beginPath();
      c.moveTo(cx - 12 * k, cy);
      c.lineTo(cx + 12 * k, cy);
      c.moveTo(cx, cy - 12 * k);
      c.lineTo(cx, cy + 12 * k);
      c.stroke();
    }
    this.status.textContent = this.notice && now < this.notice.until ? this.notice.text : this.host.routeStatus();
    this.here.textContent = this.host.location();
    if (this.host.origin) {
      const you = lv95Of(this.host.origin, p.x, p.z);
      this.youCoords.textContent = `E ${you.e} N ${you.n}`;
      this.pointRow.hidden = !dest;
      if (dest) {
        const pt = lv95Of(this.host.origin, dest.x, dest.z);
        this.pointCoords.textContent = `E ${pt.e} N ${pt.n}`;
      }
    }
    this.editMenu.update();
    this.clearButton.disabled = !dest;
    this.teleportButton.disabled = !dest;
    this.teleportButton.title = dest ? this.teleportTitle(dest.label) : t('map.button.teleport.choose');
    this.teleportButton.setAttribute('aria-label', this.teleportButton.title);
    this.updateScale();
  }

  /** The teleport button's tooltip: the place and the teleport's key and pad button. */
  private teleportTitle(place: string): string {
    const { key, pad } = this.teleportKeys();
    const keys = key && pad ? t('map.binding.keyPad', { key, pad }) : pad ? t('map.binding.pad', { pad }) : key;
    const title = keys ? t('map.button.teleport.titleKeys', { place, keys }) : t('map.button.teleport.title', { place });
    return this.host.racing?.() ? `${title}\n${t('map.button.teleport.endsRace')}` : title;
  }

  private dashed(x0: number, y0: number, x1: number, y1: number): void {
    const c = this.ctx;
    const k = this.view.dpr;
    c.save();
    c.setLineDash([6 * k, 6 * k]);
    c.strokeStyle = MAP_COLOURS.route;
    c.lineWidth = 3 * k;
    c.beginPath();
    c.moveTo(x0, y0);
    c.lineTo(x1, y1);
    c.stroke();
    c.restore();
  }

  private pin(x: number, y: number, k: number): void {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.beginPath();
    c.moveTo(0, 0);
    c.bezierCurveTo(-4 * k, -8 * k, -10 * k, -12 * k, -10 * k, -20 * k);
    c.arc(0, -20 * k, 10 * k, Math.PI, 0);
    c.bezierCurveTo(10 * k, -12 * k, 4 * k, -8 * k, 0, 0);
    c.fillStyle = '#ffd23f';
    c.strokeStyle = '#1a1300';
    c.lineWidth = 2 * k;
    c.fill();
    c.stroke();
    c.beginPath();
    c.arc(0, -20 * k, 4 * k, 0, Math.PI * 2);
    c.fillStyle = '#1a1300';
    c.fill();
    c.restore();
  }

  private houseMarker(x: number, y: number, k: number): void {
    const c = this.ctx;
    c.save();
    c.translate(x, y);
    c.beginPath();
    c.moveTo(0, -11 * k);
    c.lineTo(10 * k, -2 * k);
    c.lineTo(7 * k, -2 * k);
    c.lineTo(7 * k, 8 * k);
    c.lineTo(-7 * k, 8 * k);
    c.lineTo(-7 * k, -2 * k);
    c.lineTo(-10 * k, -2 * k);
    c.closePath();
    c.fillStyle = '#7cff9a';
    c.strokeStyle = '#06210e';
    c.lineWidth = 2 * k;
    c.fill();
    c.stroke();
    c.restore();
  }

  /** Settlement, station and stop names by zoom, without overlaps (the bigger first). */
  private drawLabels(sx: (x: number) => number, sy: (z: number) => number): void {
    const index = this.host.places();
    if (!index) return;
    const v = this.view;
    const k = v.dpr;
    const c = this.ctx;
    const W = v.width * k;
    const H = v.height * k;
    const wanted: { p: PlaceHit; size: number; prio: number }[] = [];
    for (const p of index.places) {
      let size = 0;
      let prio = 0;
      if (p.kind === 'town') {
        // bigger places from farther out
        const shown = p.rank >= 8 ? 800 : p.rank >= 7 ? 400 : p.rank >= 6 ? 200 : p.rank >= 5 ? 80 : p.rank >= 4 ? 40 : p.rank >= 3 ? 18 : p.rank >= 1 ? 7 : 3.5;
        if (v.mpp > shown) continue;
        size = 12 + Math.min(6, p.rank);
        prio = 10 + p.rank;
      } else if (p.kind === 'locality') {
        if (v.mpp > 2.5) continue;
        size = 11;
        prio = 5;
      } else if (p.kind === 'station') {
        if (v.mpp > 8) continue;
        size = 11;
        prio = 8;
      } else if (p.kind === 'stop' || p.kind === 'pier' || p.kind === 'lift') {
        if (v.mpp > 1.2) continue;
        size = 10;
        prio = 2;
      } else continue;
      const x = sx(p.x);
      const y = sy(p.z);
      if (x < -200 || y < -50 || x > W + 200 || y > H + 50) continue;
      wanted.push({ p, size, prio });
    }
    wanted.sort((a, b) => b.prio - a.prio);
    const boxes: [number, number, number, number][] = [];
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    for (const { p, size } of wanted) {
      const x = sx(p.x);
      const y = sy(p.z);
      const stop = p.kind !== 'town' && p.kind !== 'locality';
      c.font = `${p.kind === 'town' ? 600 : 500} ${size * k}px system-ui, sans-serif`;
      const w = c.measureText(p.name).width;
      const ty = stop ? y - 10 * k : y;
      const box: [number, number, number, number] = [x - w / 2 - 3 * k, ty - size * 0.7 * k, x + w / 2 + 3 * k, ty + size * 0.7 * k];
      if (boxes.some((b) => b[0] < box[2] && b[2] > box[0] && b[1] < box[3] && b[3] > box[1])) continue;
      boxes.push(box);
      if (stop) {
        c.beginPath();
        c.arc(x, y, (p.kind === 'station' ? 4.5 : 3) * k, 0, Math.PI * 2);
        c.fillStyle = p.kind === 'station' ? '#ff6b6b' : p.kind === 'pier' ? '#6bc5ff' : '#ffffff';
        c.strokeStyle = '#0b1014';
        c.lineWidth = 1.5 * k;
        c.fill();
        c.stroke();
      }
      c.strokeStyle = 'rgba(10, 14, 18, 0.85)';
      c.lineWidth = 3.5 * k;
      c.strokeText(p.name, x, ty);
      c.fillStyle = p.kind === 'town' ? '#ffffff' : stop ? '#e6e6e6' : '#cfd8de';
      c.fillText(p.name, x, ty);
    }
  }

  private updateScale(): void {
    // a round length about 120 px long
    const target = this.view.mpp * 120;
    const pow = 10 ** Math.floor(Math.log10(target));
    const m = [1, 2, 5, 10].map((f) => f * pow).filter((x) => x <= target).pop() ?? pow;
    this.scale.style.width = `${m / this.view.mpp}px`;
    this.scale.textContent = m >= 1000 ? `${m / 1000} km` : `${m} m`;
  }

  /** Zooms by `factor` (> 1 zooms out) keeping the world point under (px, py) (CSS pixels from the canvas' top left) in place. */
  zoom(factor: number, px = this.view.width / 2, py = this.view.height / 2): void {
    const v = this.view;
    const mpp = Math.min(this.maxMpp(), Math.max(MIN_MPP, v.mpp * factor));
    const wx = v.cx + (px - v.width / 2) * v.mpp;
    const wz = v.cz + (py - v.height / 2) * v.mpp;
    v.cx = wx - (px - v.width / 2) * mpp;
    v.cz = wz - (py - v.height / 2) * mpp;
    v.mpp = mpp;
    this.clampView();
    this.dirty = true;
  }

  private pan(dxCss: number, dyCss: number): void {
    this.view.cx -= dxCss * this.view.mpp;
    this.view.cz -= dyCss * this.view.mpp;
    this.clampView();
    this.dirty = true;
  }

  private clampView(): void {
    const e = this.host.outline?.()?.shapes.extent ?? this.host.extent;
    this.view.cx = Math.min(e.maxX, Math.max(e.minX, this.view.cx));
    this.view.cz = Math.min(e.maxZ, Math.max(e.minZ, this.view.cz));
  }

  /** The world point under (px, py) CSS pixels of the canvas. */
  private worldAt(px: number, py: number): { x: number; z: number } {
    const v = this.view;
    return { x: v.cx + (px - v.width / 2) * v.mpp, z: v.cz + (py - v.height / 2) * v.mpp };
  }

  /** Sets the destination at a point: named by the address there once the address tiles are loaded (else after a place within 40 pixels, else "Point on the map"); `arrival`: how a teleport arrives there. */
  pick(x: number, z: number, arrival?: Arrival): void {
    let label = pointFallback();
    let best = (40 * this.view.mpp) ** 2;
    for (const p of this.host.places()?.places ?? []) {
      if (p.kind === 'street') continue;
      const d = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d < best) {
        best = d;
        label = t('map.near', { place: p.name });
      }
    }
    this.host.setDestination(x, z, label, { point: label }, arrival);
    this.dirty = true;
  }

  /** Sets the destination at a search result; a far one (an area not loaded yet: no map or route there) is teleported to at once. */
  private choose(hit: SearchHit): void {
    // a block may have joined since the position was typed
    if (hit.kind === 'position') hit = this.positionHit(this.search.value) ?? hit;
    const name = hit.area ? `${hit.name}, ${hit.area}` : hit.name;
    // nothing published there: shown on the country outline, no destination (no map or route there)
    if (hit.noMap) {
      this.show(hit.x, hit.z);
      // out far enough for the outline's roads and lakes and the towns around (the map is otherwise empty there)
      this.view.mpp = hit.kind === 'town' ? 15 + hit.rank * 5 : 15;
      this.clampView();
      this.search.value = hit.name;
      this.showResults([]);
      this.search.blur();
      this.notice = { text: t('map.noMap', { place: name }), until: performance.now() + 6000 };
      this.redraw();
      return;
    }
    if (hit.kind === 'position') {
      // named like a clicked point (after the address or a place there), never by its numbers
      this.show(hit.x, hit.z, 1.5);
      this.search.value = hit.far ? '' : hit.name;
      this.showResults([]);
      this.search.blur();
      this.pick(hit.x, hit.z, hit.arrival);
      if (hit.far) this.teleport();
      return;
    }
    this.host.setDestination(hit.x, hit.z, name, { named: name }, { aim: 'ground' });
    if (hit.far && this.host.teleport) {
      this.search.value = '';
      this.showResults([]);
      this.search.blur();
      this.host.teleport(hit.x, hit.z, name, { aim: 'ground' });
      return;
    }
    this.show(hit.x, hit.z, hit.kind === 'street' ? 1.5 : 4);
    this.search.value = hit.name;
    this.showResults([]);
    this.search.blur();
  }

  /** The position written in the search field (a link, or coordinates), as its one result; undefined: a name. */
  private positionHit(text: string): SearchHit | undefined {
    const origin = this.host.origin;
    const p = origin && parsePosition(text);
    if (!p) return undefined;
    const x = p.e - origin.e0;
    const z = origin.n0 - p.n;
    const map = this.host.mapAt?.(x, z) ?? 'here';
    const arrival: Arrival = { ...(p.above !== undefined ? { above: p.above } : {}), ...(p.heading !== undefined ? { yaw: yawOf(p.heading) } : {}) };
    return { name: `${p.e}, ${p.n}`, kind: 'position', x, z, rank: 0, arrival, ...(map === 'far' ? { far: true } : map === 'none' ? { noMap: true } : {}) };
  }

  private showResults(hits: SearchHit[]): void {
    this.hits = hits;
    this.selected = 0;
    this.results.replaceChildren(
      ...hits.map((h, i) => {
        const li = el('li', { className: i === 0 ? 'selected' : '' }, el('span', { textContent: h.name }), el('small', { textContent: ` ${this.resultNote(h)}` }));
        li.addEventListener('pointerdown', (e) => {
          // a finger may scroll the list; its tap is a click
          if (e.pointerType === 'touch') return;
          e.preventDefault();
          this.choose(h);
        });
        li.addEventListener('click', () => this.choose(h));
        return li;
      }),
    );
  }

  /** The kind, area and state of a search result ("station, Area · not loaded yet"). */
  private resultNote(h: SearchHit): string {
    const kind = h.kind === 'position' ? t('map.kind.position') : kindLabel(h.kind);
    const what = h.area ? `${kind}, ${h.area}` : kind;
    const state = h.far ? t(this.host.teleport ? 'map.result.farTeleport' : 'map.result.far') : h.noMap ? t('map.result.noMap') : '';
    return state ? `${what} · ${state}` : what;
  }

  private listen(): void {
    const cv = this.canvas;
    const at = (e: MouseEvent) => {
      const r = cv.getBoundingClientRect();
      return this.worldAt(e.clientX - r.left, e.clientY - r.top);
    };
    cv.addEventListener('pointerdown', (e) => {
      const first = this.drag;
      if (first && e.pointerType === 'touch') {
        // a further finger: with the first it moves and zooms the map, unless the overlay has that one
        if (first.overlay || this.second) return;
        this.second = { x: e.clientX, y: e.clientY, id: e.pointerId };
        first.moved = true;
        cv.setPointerCapture?.(e.pointerId);
        return;
      }
      const w = at(e);
      const overlay = e.button === 0 && !!this.host.overlay?.down?.(w.x, w.z, e, this.view.mpp);
      this.drag = { x: e.clientX, y: e.clientY, moved: false, id: e.pointerId, overlay };
      cv.setPointerCapture?.(e.pointerId);
      this.search.blur();
      (document.activeElement as HTMLElement | null)?.blur?.();
      if (overlay) this.dirty = true;
    });
    cv.addEventListener('pointermove', (e) => {
      const d = this.drag;
      const s = this.second;
      if (d && s && (e.pointerId === d.id || e.pointerId === s.id)) {
        const to = { x: e.clientX, y: e.clientY };
        const p = e.pointerId === d.id ? pinch(d, s, to, s) : pinch(d, s, d, to);
        Object.assign(e.pointerId === d.id ? d : s, to);
        this.pan(p.dx, p.dy);
        const r = cv.getBoundingClientRect();
        this.zoom(p.factor, p.x - r.left, p.y - r.top);
        return;
      }
      if (!d && this.host.overlay?.hover) {
        const w = at(e);
        if (this.host.overlay.hover(w.x, w.z)) this.dirty = true;
      }
      if (!d || d.id !== e.pointerId) return;
      if (d.overlay) {
        if (!d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 3) return;
        d.moved = true;
        const w = at(e);
        this.host.overlay?.move?.(w.x, w.z, e);
        this.dirty = true;
        return;
      }
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      // a finger is never quite still: its tap may move further
      if (!d.moved && Math.hypot(dx, dy) < (e.pointerType === 'touch' ? 10 : 5)) return;
      d.moved = true;
      this.pan(dx, dy);
      d.x = e.clientX;
      d.y = e.clientY;
    });
    const end = (e: PointerEvent) => {
      const d = this.drag;
      if (d && this.second && (e.pointerId === d.id || e.pointerId === this.second.id)) {
        // the finger that stays goes on moving the map
        if (e.pointerId === d.id) Object.assign(d, this.second);
        this.second = undefined;
        return;
      }
      if (!d || d.id !== e.pointerId) return;
      this.drag = undefined;
      if (d.overlay) {
        const w = at(e);
        this.host.overlay?.up?.(w.x, w.z, e, d.moved);
        this.dirty = true;
        return;
      }
      if (!d.moved && e.type === 'pointerup' && e.button === 0) {
        const r = cv.getBoundingClientRect();
        const w = this.worldAt(e.clientX - r.left, e.clientY - r.top);
        if (this.host.overlay?.click?.(w.x, w.z, e, this.view.mpp)) this.dirty = true;
        else this.pick(w.x, w.z);
      }
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
    // the lift of a finger may not come any more
    document.addEventListener('visibilitychange', () => {
      this.second = undefined;
      if (!this.drag?.overlay) this.drag = undefined;
    }, { signal: this.listening.signal });
    cv.addEventListener('contextmenu', (e) => e.preventDefault());
    cv.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const r = cv.getBoundingClientRect();
        const w = at(e);
        if (this.host.overlay?.wheel?.(w.x, w.z, e)) {
          this.dirty = true;
          return;
        }
        const lines = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 400 : 1;
        this.zoom(Math.exp(e.deltaY * lines * 0.0015), e.clientX - r.left, e.clientY - r.top);
      },
      { passive: false },
    );
    this.search.addEventListener('input', () => {
      const position = this.positionHit(this.search.value);
      if (position) return this.showResults([position]);
      const p = this.host.player();
      this.showResults(this.host.places()?.search(this.search.value, 8, p) ?? []);
    });
    this.search.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!this.hits.length) return;
        this.selected = (this.selected + (e.key === 'ArrowDown' ? 1 : this.hits.length - 1)) % this.hits.length;
        [...this.results.children].forEach((li, i) => li.classList.toggle('selected', i === this.selected));
      } else if (e.key === 'Enter') {
        const h = this.hits[this.selected];
        if (h) this.choose(h);
      } else if (e.key === 'Escape') {
        if (this.search.value) {
          this.search.value = '';
          this.showResults([]);
        } else this.search.blur();
      }
    });
    // keys while the map is open (the viewer's own keys are paused)
    window.addEventListener('keydown', (e) => {
      // (the press that closed what was over the map is spent too)
      if (!this.open || inputHeld(this.root) || e.target === this.search || e.timeStamp < this.openedAt || e.defaultPrevented || this.host.covered()) return;
      // the open menu is on top: Escape closes it first
      if (e.code === 'Escape' && this.editMenu.isOpen) {
        e.preventDefault();
        return this.editMenu.close();
      }
      // typing in a field of the overlay's panel
      if ((e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement || e.target instanceof HTMLTextAreaElement) && !this.host.overlay?.keyInField?.(e)) return;
      if (this.host.overlay?.key?.(e)) {
        e.preventDefault();
        this.dirty = true;
        return;
      }
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      if (!e.repeat && this.host.teleportBinding?.().keys.includes(e.code) && this.teleport()) {
        e.preventDefault();
        return;
      }
      const step = 120;
      let used = true;
      if (e.code === 'Escape' || (this.host.isMapKey(e.code) && !e.repeat)) this.close();
      else if (e.code === 'Equal' || e.code === 'NumpadAdd' || e.key === '+') this.zoom(1 / 1.5);
      else if (e.code === 'Minus' || e.code === 'NumpadSubtract' || e.key === '-') this.zoom(1.5);
      else if (e.code === 'ArrowLeft' || e.code === 'KeyA') this.pan(step, 0);
      else if (e.code === 'ArrowRight' || e.code === 'KeyD') this.pan(-step, 0);
      else if (e.code === 'ArrowUp' || e.code === 'KeyW') this.pan(0, step);
      else if (e.code === 'ArrowDown' || e.code === 'KeyS') this.pan(0, -step);
      else if (e.code === 'KeyC' || e.code === 'Space') this.centreOnPlayer();
      else if (e.code === 'Delete' || e.code === 'Backspace') {
        this.host.clearDestination();
        this.dirty = true;
      } else if (e.code === 'Slash' || e.code === 'KeyF') {
        e.preventDefault();
        this.search.focus();
        this.search.select();
      } else used = false;
      if (used) e.preventDefault();
    }, { signal: this.listening.signal });
  }

  /** Stops listening to the keyboard and takes the map off the page. */
  dispose(): void {
    this.listening.abort();
    this.root.remove();
  }

  // ---------------------------------------------------------------- gamepad

  private pads(): readonly (PadState | null)[] {
    try {
      return navigator.getGamepads?.() ?? [];
    } catch {
      return [];
    }
  }

  /** The buttons that are down on every gamepad, as `slot:button`. */
  private padButtons(): Set<string> {
    return new Set(this.pads().flatMap((p, slot) => (p?.connected ? buttonsDown(p).map((b) => `${slot}:${b}`) : [])));
  }

  private pollPad(dt: number, now: number): void {
    const pads = this.pads();
    const p = choosePad(pads);
    if (!p) return;
    const pressed = this.padButtons();
    if (this.padPaused) {
      // a dialog over the map has the pad: what is held now must be let go before it acts on the map
      this.padHeld = pressed;
      return;
    }
    const dead = (v: number | undefined) => (v === undefined || Math.abs(v) < 0.18 ? 0 : (v - Math.sign(v) * 0.18) / 0.82);
    const lx = dead(p.axes[0]);
    const ly = dead(p.axes[1]);
    const ry = dead(p.axes[3]);
    const zoomIn = (p.buttons[7]?.value ?? 0) + Math.max(0, -ry);
    const zoomOut = (p.buttons[6]?.value ?? 0) + Math.max(0, ry);
    if (lx || ly) {
      this.pan(-lx * 700 * dt, -ly * 700 * dt);
      this.padUsed = now;
    }
    if (zoomIn > 0.05 || zoomOut > 0.05) {
      this.zoom(Math.exp((zoomOut - zoomIn) * 2.2 * dt));
      this.padUsed = now;
    }
    // buttons act on a new press only (those held when the map opened must be let go first)
    for (const b of [...this.padHeld]) if (!pressed.has(b)) this.padHeld.delete(b);
    const slot = pads.indexOf(p);
    const press = (i: number) => pressed.has(`${slot}:${i}`) && !this.padHeld.has(`${slot}:${i}`) && (this.padHeld.add(`${slot}:${i}`), true);
    if (press(0)) {
      if (!this.host.overlay?.pick?.(this.view.cx, this.view.cz, this.view.mpp)) this.pick(this.view.cx, this.view.cz);
      this.dirty = true;
      this.padUsed = now;
    }
    if (press(2)) {
      this.host.clearDestination();
      this.dirty = true;
    }
    if (press(3)) this.centreOnPlayer();
    const tp = this.host.teleportBinding?.().pad;
    if (tp !== undefined && press(tp)) this.teleport();
    if (press(1) || press(8) || this.host.mapButtons?.().some(press)) this.close();
  }
}
