/**
 * The map of one person on the split screen, over their part of it: the map with all people in their colours, their
 * destination and their route. Only the cross in the middle chooses: what moves it is in split-maps.ts. The large map of
 * one player, with search, lists and tools, is map-screen.ts; both draw with map-drawing.ts.
 */
import { creditLine, type MapCredits } from './credits.ts';
import { t } from './locale.ts';
import { drawCross, drawHouse, drawLabels, drawPin, drawRoute, nameOf, onMap } from './map-drawing.ts';
import type { MapPainter, MapView } from './map-tiles.ts';
import type { Navigation } from './navigation.ts';
import { drawPerson, mppForAll, type Person } from './people.ts';
import type { Part } from './split-layout.ts';
import { closeButton, titleRow } from './ui-buttons.ts';

/** Metres for each pixel: the nearest, the farthest, and the farthest with the outline of the country. */
const MPP = { near: 0.15, start: 3, far: 80, country: 700 };
/** While nothing is moved, the map is drawn again this often, for the others who drive, ms. */
const REDRAW_MS = 100;
/** New tiles are painted this long in a frame at most: somebody else drives meanwhile, ms. */
const PAINT_MS = 4;

export interface HalfMapHost {
  nav: Navigation;
  painter(): MapPainter | undefined;
  /** Everybody at the screen; `me`: whose map it is. */
  people(): readonly Person[];
  me: number;
  house(): { x: number; z: number } | undefined;
  extent(): { minX: number; maxX: number; minZ: number; maxZ: number };
  credits(): MapCredits;
  /** What the keys or the buttons do, as one line. */
  keys(): string;
  onClose(): void;
}

export class HalfMap {
  readonly root = document.createElement('section');
  readonly view: MapView = { cx: 0, cz: 0, mpp: MPP.start, width: 1, height: 1, dpr: 1 };
  private readonly host: HalfMapHost;
  private readonly canvas = document.createElement('canvas');
  private readonly status = Object.assign(document.createElement('div'), { className: 'half-map-status' });
  private readonly help = Object.assign(document.createElement('div'), { className: 'half-map-keys' });
  private readonly credit = Object.assign(document.createElement('div'), { className: 'half-map-credit' });
  private dirty = true;
  private drawnAt = -Infinity;

  constructor(host: HalfMapHost) {
    this.host = host;
    this.root.className = 'half-map';
    this.root.hidden = true;
    this.root.setAttribute('aria-label', t('map.title'));
    this.root.append(this.canvas, titleRow(t('map.title'), closeButton(t('map.half.close'), () => host.onClose()), 'panel-title half-map-head'), this.status, this.help, this.credit);
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  /** Over `part` of the screen. `corner`: the button of the game's menu is in its corner. */
  place({ x, y, width, height }: Part, corner: boolean, colour: string): void {
    this.root.style.setProperty('--person', colour);
    Object.assign(this.root.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
    this.root.classList.toggle('corner', corner);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    Object.assign(this.view, { width, height, dpr });
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this.dirty = true;
  }

  open(): void {
    this.root.hidden = false;
    this.help.textContent = this.host.keys();
    this.credit.replaceChildren(creditLine({ sources: this.host.credits() }));
    this.centre();
    void this.host.nav.load().then(() => this.redraw());
  }

  close(): void {
    this.root.hidden = true;
  }

  redraw(): void {
    this.dirty = true;
  }

  /** Centred on the person, far enough out for everybody. */
  centre(): void {
    const { view: v, host } = this;
    const people = host.people();
    const own = people[host.me];
    if (!own) return;
    v.mpp = Math.min(this.farthest(), mppForAll(own, people.filter((p) => p !== own), v.width, v.height, v.mpp, { side: 40, top: 90 }));
    this.move(own.x - v.cx, own.z - v.cz);
  }

  /** Moves the middle by metres. */
  private move(x: number, z: number): void {
    const e = this.host.nav.country?.shapes.extent ?? this.host.extent();
    this.view.cx = Math.min(e.maxX, Math.max(e.minX, this.view.cx + x));
    this.view.cz = Math.min(e.maxZ, Math.max(e.minZ, this.view.cz + z));
    this.dirty = true;
  }

  /** Moves the cross by pixels, to the right and down. */
  pan(x: number, y: number): void {
    this.move(x * this.view.mpp, y * this.view.mpp);
  }

  /** `factor` below 1 goes nearer. */
  zoom(factor: number): void {
    this.view.mpp = Math.min(this.farthest(), Math.max(MPP.near, this.view.mpp * factor));
    this.dirty = true;
  }

  private farthest(): number {
    return this.host.nav.country ? MPP.country : MPP.far;
  }

  /** The destination at the cross. */
  pick(): void {
    const { cx, cz, mpp } = this.view;
    const label = nameOf(this.host.nav.placeIndex, cx, cz, mpp);
    this.host.nav.setDestination(cx, cz, label, { point: label });
    this.dirty = true;
  }

  clear(): void {
    this.host.nav.clearDestination();
    this.dirty = true;
  }

  /** Per frame. */
  update(now: number): void {
    if (!this.isOpen || (!this.dirty && now - this.drawnAt < REDRAW_MS)) return;
    const { host, view: v } = this;
    const painter = host.painter();
    const c = this.canvas.getContext('2d');
    if (!painter || !c) return;
    this.drawnAt = now;
    this.dirty = !painter.draw(c, v, PAINT_MS);
    const { nav } = host;
    nav.country?.draw(c, v);
    const { sx, sy } = onMap(v);
    const people = host.people();
    const own = people[host.me];
    if (nav.placeIndex) drawLabels(c, v, nav.placeIndex);
    if (nav.currentRoute && own) drawRoute(c, v, nav.currentRoute, own);
    const house = host.house();
    if (house) drawHouse(c, sx(house.x), sy(house.z), v.dpr);
    const { destination } = nav;
    if (destination) drawPin(c, sx(destination.x), sy(destination.z), v.dpr);
    for (const p of people) drawPerson(c, sx(p.x), sy(p.z), p, v.dpr);
    drawCross(c, v);
    const text = nav.status();
    if (this.status.textContent !== text) this.status.textContent = text;
  }

  dispose(): void {
    this.root.remove();
  }
}
