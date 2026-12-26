/**
 * The road tool of the map ("Road styles" in the "Edit map" menu), one panel for three things:
 *
 * - A click on a road shows its box (road-facts.ts), and is the first point of a new style. A second click selects the
 *   stretch between the two. So nobody has to choose between looking and editing: each click also shows the road there.
 * - A click on one of the player's changes marks the whole change; its style row in the box edits or resets it.
 * - Without a click the panel lists the changes, the newest first.
 *
 * Zebra crossings (road-crossings.ts) lie on the map at close zoom: a click on one shows its box, with the one action
 * that it has (remove the player's, hide the game's, show a hidden one again); the player's can be dragged. A new one
 * comes from the box of a clicked road.
 */
import type { RoadLinesFile } from '../../tools/map/types.ts';
import { isStyleChange, type CrossingChange, type RoadChange, type Style, type StyleChange, type StylePart } from './road-changes.ts';
import { changeAt, changePath, changePlaces, drawable, edit, layChanges, layouts, markings, restyle, selection, surfaces, type DesignLayer, type Span } from './road-design.ts';
import { className, lineAt, roadFacts, roadName, type FoundLine, type RoadSource } from './road-facts.ts';
import { crossingAt, crossingChange, CROSSING_MIN_WIDTH, graphPlace, layCrossings, takesCrossing, type PlacedCrossing } from './road-crossings.ts';
import { stretchLength, type Stretch } from './road-place.ts';
import { RibbonDesign } from './road-ribbon.ts';
import { formatDistance, type NavGraph, type Snap } from './route.ts';
import { t } from './locale.ts';
import type { MapOverlay, MapTool } from './map-screen.ts';
import type { Crossing } from './street-life.ts';
import { closeButton, iconButton, titleRow } from './ui-buttons.ts';

const colours = ['#414852', '#807b72', '#a77145', '#bcb8a9', '#99806b', '#848e99', '#bea994', '#d5c7ad'];
/** A road is on both sides of its line on the map, or as wide as an 11 m street to the right of it: a click this near is on it, m. */
const ROAD_REACH = 11;
/** The list shows so many changes, and so many more with each click on its button. */
const LIST_STEP = 20;
/** Crossings are on the map from this zoom on, metres for each pixel. */
const CROSSING_ZOOM = 1;
/** A crossing on the map is at least this long and wide from its middle, pixels, so that it can be hit; and how long it is really, m. */
const CROSSING_PIXELS = 7;
const CROSSING_HALF = 1.5;
/** The width of a crossing on the map where the drawn road is not loaded, m. */
const CROSSING_WIDTH = 6;
/** A dragged crossing goes to the nearest road within this, m. */
const DRAG_REACH = 30;

function button(label: string, action: () => void, disabled = false) {
  const b = Object.assign(document.createElement('button'), { textContent: label, disabled });
  b.type = 'button';
  b.addEventListener('click', action);
  return b;
}
function choice(label: string, names: readonly string[], value: number, change: (v: number) => void) {
  const row = document.createElement('label');
  const select = document.createElement('select');
  select.append(...names.map((name, i) => Object.assign(document.createElement('option'), { textContent: name, value: String(i), selected: value === i })));
  select.addEventListener('change', () => change(Number(select.value)));
  row.append(label, select);
  return row;
}
const small = (text: string): HTMLElement => Object.assign(document.createElement('small'), { textContent: text });
const styleText = (s: Style): string => t('edit.road.styleText', { surface: t(`edit.road.surface.${surfaces[s.surface]!}` as const), markings: t(`edit.road.marking.${markings[s.paint]!}` as const) });
/** A line of a box with its actions on the right. */
function actionRow(text: string, ...buttons: HTMLElement[]): HTMLElement {
  const row = Object.assign(document.createElement('div'), { className: 'race-row' });
  const actions = Object.assign(document.createElement('div'), { className: 'race-actions' });
  actions.append(...buttons);
  row.append(Object.assign(document.createElement('div'), { className: 'race-title', textContent: text }), actions);
  return row;
}
const plainStyle = (): Style => ({ layout: 1, surface: 0, paint: 0 });

export interface RoadEditorHost {
  /** Draws the styles in the 3D world. */
  show(design?: RibbonDesign): void;
  /** Paints the player's crossings there, and leaves out the hidden ones. */
  showCrossings?(crossings: readonly PlacedCrossing[]): void;
  /** The crossings on the drawn roads that are loaded (street-life.ts `crossingsNear`): those of the game are known only there. */
  crossings?(): readonly Crossing[];
  /** The files of road lines at a point (world-package.ts `roadLinesAt`); without it the box has the facts of the graph only. */
  linesAt?(x: number, z: number): Promise<readonly RoadLinesFile[]>;
  /** Where all roads of the world come from, when that is one source. */
  source?(): RoadSource | undefined;
  /** Shows a box of the map whole, beside or below the panel (map-screen.ts `fit`). */
  fit?(box: { minX: number; minZ: number; maxX: number; maxZ: number }, opts: { minMpp?: number; cover?: number; below?: number }): void;
}

/** The road clicked last. */
interface Clicked {
  snap: Snap;
  state: 'loading' | 'ready' | 'failed';
  found?: FoundLine;
}

/** A crossing on the map: one of the drawn roads, or of the player's changes on the graph (`hidden`: a place where one is hidden). */
type MapCrossing = Omit<Crossing, 'bars' | 'source'> & { source: Crossing['source'] | 'hidden' };

export class RoadEditor implements MapOverlay {
  readonly panel = document.createElement('div');
  readonly layer: DesignLayer;
  private readonly host: RoadEditorHost;
  /** Whether the graph has the roads of this point: only there can a road be gone. */
  private covers: (x: number, z: number) => boolean = () => false;
  redraw?: () => void;
  open = false;
  graph?: NavGraph;
  private style = plainStyle();
  private points: Snap[] = [];
  private path: Span[] = [];
  private via = false;
  private message = '';
  private preview?: RibbonDesign;
  private gone: ReadonlySet<Stretch> = new Set();
  private saving = false;
  private saved: Span[] = [];
  private clicked?: Clicked;
  private box?: HTMLElement;
  /** The change marked on the map: the one clicked, shown from the list or edited. */
  private marked?: string;
  private markedSpans: Span[] = [];
  /** The marked change gets another style (`style`). */
  private editing = false;
  private listed = LIST_STEP;
  /** The player's crossings and hidden places on the graph. */
  private laid: readonly PlacedCrossing[] = [];
  /** The changes of a picture that is opened, in place of the player's. */
  private picture?: readonly RoadChange[];
  private laidFrom?: { graph: NavGraph; changes: readonly RoadChange[] };
  /** The crossing clicked last. */
  private crossing?: MapCrossing;
  /** The player's crossing that is dragged, and where it would go. */
  private drag?: { crossing: MapCrossing; to?: Snap };

  constructor(layer: DesignLayer, host: RoadEditorHost) {
    this.layer = layer;
    this.host = host;
    this.panel.className = 'road-editor';
    this.render();
  }
  setGraph(graph: NavGraph, covers: (x: number, z: number) => boolean) {
    this.graph = graph;
    this.covers = covers;
    this.clear();
  }
  /** Draws the changes of a picture that is opened, or the player's own again (undefined). The saved ones stay as they are. */
  showPicture(changes: readonly RoadChange[] | undefined) {
    this.picture = changes;
    this.refresh();
  }
  /** How many changes have a stretch that is no longer on the map. */
  get goneCount(): number {
    return this.gone.size;
  }
  private clear(message = '') {
    this.points = [];
    this.via = false;
    this.clicked = undefined;
    this.marked = undefined;
    this.crossing = undefined;
    this.drag = undefined;
    this.editing = false;
    this.message = message;
    this.refresh();
  }
  /** The editor's entry of the "Edit map" menu (none when the layer is read-only). */
  mapTools(): MapTool[] {
    if (!this.layer.writable) return [];
    return [{ id: 'roads', label: this.gone.size ? t('edit.road.openStale', { count: this.gone.size }) : t('edit.road.open'), open: () => this.openPanel() }];
  }
  private openPanel() {
    if (this.open) return;
    this.open = true;
    this.listed = LIST_STEP;
    this.clear();
  }
  close() {
    if (!this.open) return;
    this.open = false;
    this.clear();
  }
  /** Escape closes what is on top: the clicked road or crossing, or the edited change first, then the tool. */
  key(ev: KeyboardEvent): boolean {
    if (!this.open || ev.code !== 'Escape' || ev.ctrlKey || ev.altKey || ev.metaKey || ev.shiftKey) return false;
    if (this.points.length || this.marked || this.crossing) this.clear();
    else this.close();
    return true;
  }
  /** The changes, the edited one with the style chosen now. */
  private get shown(): readonly RoadChange[] {
    return this.picture ?? (this.editing ? restyle(this.layer.changes, this.marked!, this.style) : this.layer.changes);
  }
  private refresh(restyled = false) {
    const g = this.graph;
    const previous = this.path;
    this.path = [];
    this.markedSpans = [];
    if (g) {
      const { origin } = this.layer.frame;
      const { spans: active, gone } = layChanges(g, origin, this.shown, this.covers);
      this.saved = active;
      this.gone = gone;
      const changes = this.picture ?? this.layer.changes;
      if (this.laidFrom?.graph !== g || this.laidFrom.changes !== changes) {
        this.laidFrom = { graph: g, changes };
        this.laid = layCrossings(g, origin, changes);
        this.host.showCrossings?.(this.laid);
      }
      if (this.marked) this.markedSpans = layChanges(g, origin, this.shown.filter((c) => c.id === this.marked), this.covers).spans;
      if (this.points.length >= 2) {
        const path = restyled && previous.length ? previous.map((p) => ({ ...p, ...this.style })) : selection(g, this.points, this.style);
        if (path) this.path = path;
        else if (this.points.length > 2) {
          this.message = t('edit.road.disconnected');
          this.points.splice(1);
        } else {
          // no way between the two: the road clicked last is the first point now
          const [from, to] = this.points as [Snap, Snap];
          if (from.edge !== to.edge) this.message = t('edit.road.newStart');
          this.points = [to];
          this.mark(to);
        }
      }
      const spans = edit(active, this.path);
      this.preview = spans.length ? new RibbonDesign(g, spans) : undefined;
      this.host.show(this.preview);
    }
    this.render();
    this.redraw?.();
  }
  /** Marks the player's change at a first point. */
  private mark(at: Snap) {
    const { origin } = this.layer.frame;
    const change = changeAt(this.graph!, origin, this.layer.changes, at);
    this.marked = change?.id;
    this.markedSpans = change ? layChanges(this.graph!, origin, [change], this.covers).spans : [];
  }
  pick(x: number, z: number, mpp: number) {
    if (!this.open || !this.layer.writable) return false;
    if (this.saving) return true;
    this.message = '';
    if (!this.graph) {
      this.render();
      return true;
    }
    const crossing = this.via ? undefined : this.crossingNear(x, z, mpp);
    if (crossing) {
      this.select(crossing);
      return true;
    }
    this.crossing = undefined;
    // 9 pixels, and close up the width of a street: a click beside its line is on it too
    const [snap, next] = this.graph.projections(x, z, Math.min(12, Math.max(ROAD_REACH, 9 * mpp)));
    if (!snap || (next && next.distance - snap.distance < Math.max(0.15, mpp * 0.5))) {
      this.message = snap ? t('edit.road.ambiguous') : t('edit.road.tooFar');
      this.render();
      return true;
    }
    if (this.via) {
      this.points.splice(1, this.points.length - 2, snap);
      this.via = false;
    } else {
      this.editing = false;
      if (this.points.length >= 2) this.points = [];
      this.points.push(snap);
      if (this.points.length === 1) this.mark(snap);
      else this.marked = undefined;
      this.look(snap);
    }
    this.refresh();
    return true;
  }
  click(x: number, z: number, _ev: PointerEvent, mpp: number) {
    return this.pick(x, z, mpp);
  }
  /** A press on one of the player's crossings: the drag that follows moves it. */
  down(x: number, z: number, _ev: PointerEvent, mpp: number): boolean {
    if (!this.open || !this.layer.writable || !this.graph || this.saving || this.via) return false;
    const crossing = this.crossingNear(x, z, mpp);
    if (crossing?.source !== 'player') return false;
    this.drag = { crossing };
    return true;
  }
  move(x: number, z: number) {
    if (!this.drag) return;
    const to = this.graph!.projections(x, z, DRAG_REACH).find((p) => takesCrossing(this.graph!, p.edge));
    // off the roads it stays where it was last
    if (to) this.drag.to = to;
  }
  up(_x: number, _z: number, ev: PointerEvent, moved: boolean) {
    const { crossing, to } = this.drag ?? {};
    this.drag = undefined;
    if (!crossing || ev.type === 'pointercancel') return;
    this.message = '';
    if (moved && to) void this.saveCrossing('crossing', to, crossing.id);
    else this.select(crossing);
  }
  /** What of the crossings the map shows: the player's everywhere, on the drawn road where that is loaded, and the game's where they are. */
  private crossingsShown(): MapCrossing[] {
    const drawn = this.host.crossings?.() ?? [];
    const own = this.laid.map((p): MapCrossing => {
      const on = drawn.find((c) => c.id === p.id);
      return on ?? { x: p.x, z: p.z, ux: p.dx, uz: p.dz, half: CROSSING_WIDTH / 2, source: p.hidden ? 'hidden' : 'player', id: p.id };
    });
    return [...own.filter((c) => c.source === 'player'), ...drawn.filter((c) => c.source !== 'player'), ...own.filter((c) => c.source === 'hidden')];
  }
  private crossingNear(x: number, z: number, mpp: number): MapCrossing | undefined {
    if (mpp > CROSSING_ZOOM) return undefined;
    const least = CROSSING_PIXELS * mpp;
    return this.crossingsShown().find((c) => Math.abs((x - c.x) * c.ux + (z - c.z) * c.uz) <= Math.max(CROSSING_HALF, least) && Math.abs((x - c.x) * c.uz - (z - c.z) * c.ux) <= Math.max(c.half, least));
  }
  private select(crossing?: MapCrossing) {
    this.points = [];
    this.clicked = undefined;
    this.marked = undefined;
    this.editing = false;
    this.crossing = crossing;
    this.refresh();
  }
  /** Saves a crossing, or the place of a hidden one; with `id` the change that moves. */
  private async saveCrossing(kind: CrossingChange['kind'], at: Pick<Snap, 'edge' | 'along'>, id?: string) {
    const change = crossingChange(this.graph!, this.layer.frame.origin, at, kind, id);
    const { changes } = this.layer;
    if (await this.commit(id ? changes.map((c) => (c.id === id ? change : c)) : [...changes, change])) {
      this.crossing = this.crossingsShown().find((c) => c.id === change.id);
      this.render();
      this.redraw?.();
    }
  }
  /** Shows the box of a road: what the graph knows at once, the rest when the tile of its line is read. */
  private look(snap: Snap) {
    const g = this.graph!;
    const clicked: Clicked = { snap, state: this.host.linesAt ? 'loading' : 'ready' };
    this.clicked = clicked;
    void this.host
      .linesAt?.(snap.x, snap.z)
      .then(
        (files) => {
          const found = lineAt(g, snap, files);
          if (found) clicked.found = found;
          clicked.state = 'ready';
        },
        (err: unknown) => {
          console.warn('[road tool] the road lines there could not be read:', err);
          clicked.state = 'failed';
        },
      )
      .then(() => {
        // only the box: an open list of the panel stays open
        if (this.clicked === clicked && this.box) this.box.replaceWith((this.box = this.clickedBox(clicked)));
      });
  }
  private async commit(next: RoadChange[], action: 'apply' | 'undo' | 'redo' = 'apply') {
    if (this.saving) return false;
    this.saving = true;
    this.render();
    const saved = await this.layer.save(next, action);
    this.saving = false;
    if (saved) this.clear(t('edit.road.saved'));
    else {
      this.message = this.layer.conflict ? t('edit.road.conflict') : t('edit.road.saveFailed');
      this.render();
      this.redraw?.();
    }
    return saved;
  }
  /** The changes with the selected path as a new one, or cut out. */
  private changed(reset = false): RoadChange[] {
    return changePath(this.graph!, this.layer.frame.origin, this.layer.changes, this.path, reset);
  }
  private resetChange(id: string) {
    void this.commit(this.layer.changes.filter((c) => c.id !== id));
  }
  private editChange(c: StyleChange) {
    this.points = [];
    this.crossing = undefined;
    this.via = false;
    this.clicked = undefined;
    this.message = '';
    this.marked = c.id;
    this.editing = true;
    this.style = { layout: c.layout, surface: c.surface, paint: c.paint };
    this.refresh();
  }
  /** Marks a change and moves the map to it. */
  private goTo(c: StyleChange) {
    this.points = [];
    this.clicked = undefined;
    this.message = '';
    this.marked = c.id;
    this.refresh();
    const { e0, n0 } = this.layer.frame.origin;
    const at = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };
    for (const { line } of c.parts)
      for (const [e, n] of line) {
        at.minX = Math.min(at.minX, e - e0);
        at.maxX = Math.max(at.maxX, e - e0);
        at.minZ = Math.min(at.minZ, n0 - n);
        at.maxZ = Math.max(at.maxZ, n0 - n);
      }
    const panel = (this.panel.closest('.map-panel') ?? this.panel).getBoundingClientRect();
    this.host.fit?.(at, { minMpp: 1, ...(panel.width ? { cover: panel.right, below: panel.bottom } : {}) });
  }

  /** The icon buttons of a change, at the right of its row. */
  private changeActions(c: StyleChange, show: boolean): HTMLElement {
    const actions = document.createElement('div');
    actions.className = 'race-actions';
    if (show) actions.append(iconButton('centre', t('edit.removal.showOnMap'), () => this.goTo(c)));
    actions.append(
      iconButton('edit', t('edit.road.edit'), () => this.editChange(c), this.saving),
      iconButton('restore', t('edit.road.resetChange'), () => this.resetChange(c.id), this.saving),
    );
    return actions;
  }

  /** The box of the clicked road: its name, what the map knows about it, and the player's style. */
  private clickedBox({ snap, state, found }: Clicked): HTMLElement {
    const g = this.graph!;
    const box = document.createElement('div');
    box.className = 'road-box';
    const facts = roadFacts(g, snap.edge, found, this.host.source?.());
    const name = roadName(g, snap.edge);
    // the first point's box closes with its own ×; beside a selected stretch that has it
    box.append(titleRow(name || facts[0]!.value, this.path.length ? undefined : closeButton(t('edit.road.boxClose'), () => this.clear())));
    const list = document.createElement('dl');
    for (const f of name ? facts : facts.slice(1)) list.append(Object.assign(document.createElement('dt'), { textContent: f.label }), Object.assign(document.createElement('dd'), { textContent: f.value }));
    box.append(list);
    if (state !== 'ready') box.append(small(t(state === 'loading' ? 'edit.road.fact.loading' : 'edit.road.fact.failed')));
    const change = changeAt(g, this.layer.frame.origin, this.layer.changes, snap);
    if (change) {
      const row = document.createElement('div');
      row.className = 'race-row';
      row.append(Object.assign(document.createElement('div'), { className: 'race-title', textContent: t('edit.road.yourStyle', { style: styleText(change) }) }), this.changeActions(change, false));
      box.append(row);
    }
    const line = found?.line;
    if (!this.path.length && takesCrossing(g, snap.edge) && (!line || (line.surface === 'paved' && line.width >= CROSSING_MIN_WIDTH)))
      box.append(actionRow(t('edit.crossing.title'), iconButton('crossing', t('edit.crossing.add'), () => void this.saveCrossing('crossing', snap), this.saving || state === 'loading')));
    return box;
  }

  /** The box of the clicked crossing: whose it is, and what can be done with it. */
  private crossingBox(c: MapCrossing): HTMLElement {
    const box = document.createElement('div');
    box.className = 'road-box';
    box.append(titleRow(t('edit.crossing.title'), closeButton(t('edit.crossing.close'), () => this.clear())));
    const text = t(`edit.crossing.${c.source}` as const);
    const drop = () => void this.commit(this.layer.changes.filter((d) => d.id !== c.id));
    if (c.source === 'player') box.append(actionRow(text, iconButton('delete', t('edit.crossing.remove'), drop, this.saving)));
    else if (c.source === 'hidden') box.append(actionRow(text, iconButton('restore', t('edit.crossing.show'), drop, this.saving)));
    else {
      const at = graphPlace(this.graph!, c);
      box.append(actionRow(text, ...(at ? [iconButton('hide', t('edit.crossing.hide'), () => void this.saveCrossing('no-crossing', at), this.saving)] : [])));
    }
    return box;
  }

  /** The player's changes, the newest first. */
  private changeList(): HTMLElement[] {
    const changes = this.layer.changes.filter(drawable).reverse();
    if (!changes.length) return [];
    const title = Object.assign(document.createElement('strong'), { textContent: t('edit.road.list', { count: changes.length }) });
    const list = document.createElement('ul');
    list.className = 'road-changes';
    for (const c of changes.slice(0, this.listed)) {
      const row = document.createElement('li');
      row.className = 'race-row';
      row.classList.toggle('marked', c.id === this.marked);
      const text = document.createElement('div');
      text.className = 'race-title';
      const places = this.graph ? changePlaces(this.graph, this.layer.frame.origin, c) : [];
      const name = places.map((p) => roadName(this.graph!, p.edge)).find(Boolean) ?? className(c.parts[0]!.cls);
      const m = Math.round(c.parts.reduce((sum, p) => sum + stretchLength(p), 0));
      const length = m < 1000 ? `${m} m` : formatDistance(m);
      const facts = [styleText(c), length, ...(c.parts.every((p) => this.gone.has(p)) ? [t('edit.road.gone')] : [])];
      text.append(name || t('edit.road.class.road'), small(facts.join(' · ')));
      row.append(text, this.changeActions(c, true));
      list.append(row);
    }
    const more = Math.min(LIST_STEP, changes.length - this.listed);
    return [
      title,
      list,
      ...(more > 0
        ? [
            button(t('edit.removal.showMore', { count: more }), () => {
              this.listed += LIST_STEP;
              this.render();
            }),
          ]
        : []),
    ];
  }

  /** The choice of the style, for a selected stretch or an edited change. */
  private styleForm(): HTMLElement[] {
    const style = this.style;
    const swatches = document.createElement('div');
    swatches.className = 'road-swatches';
    surfaces.forEach((name, i) => {
      const b = button(t(`edit.road.surface.${name}` as const), () => {
        this.style = { ...style, surface: i };
        this.refresh(true);
      });
      b.setAttribute('aria-pressed', String(style.surface === i));
      b.style.setProperty('--surface', colours[i]!);
      swatches.append(b);
    });
    return [
      choice(
        t('edit.road.field.layout'),
        layouts.map((l) => t(`edit.road.layout.${l[0]}` as const)),
        style.layout,
        (layout) => {
          const [, surface, paint] = layouts[layout]!;
          this.style = { layout, surface, paint };
          this.refresh(true);
        },
      ),
      swatches,
      choice(t('edit.road.field.markings'), markings.map((m) => t(`edit.road.marking.${m}` as const)), style.paint, (paint) => {
        this.style = { ...style, paint };
        this.refresh(true);
      }),
    ];
  }

  private hint(): string {
    if (!this.graph) return t('edit.road.hint.waiting');
    if (this.via) return t('edit.road.hint.via');
    const spans = this.editing ? this.markedSpans : this.path;
    if (this.editing || spans.length) return t('edit.road.hint.preview', { length: Math.round(spans.reduce((d, p) => d + p.hi - p.lo, 0)) });
    return t(this.points.length ? 'edit.road.hint.end' : 'edit.road.hint.start');
  }

  render() {
    const panel = this.panel,
      layer = this.layer;
    panel.replaceChildren();
    this.box = undefined;
    if (!layer.writable) {
      panel.textContent = layer.error || (this.gone.size ? t('edit.road.stale', { count: this.gone.size }) : '');
      panel.hidden = !panel.textContent;
      return;
    }
    // closed: nothing here, the map's "Edit map" menu opens it (`mapTools`)
    panel.hidden = !this.open;
    if (!this.open) return;
    // open: its title with the × on the right (AGENTS.md "User interface")
    panel.append(titleRow(t('edit.road.open'), closeButton(t('edit.road.close'), () => this.close())));
    const styling = this.editing || this.path.length > 0;
    if (styling) panel.append(titleRow(t(this.editing ? 'edit.road.changeTitle' : 'edit.road.newTitle'), closeButton(t('edit.road.discard'), () => this.clear()), 'panel-title road-section'));
    panel.append(small(this.hint()));
    if (this.graph && !styling && !this.clicked && !this.crossing) panel.append(small(t('edit.crossing.hint')));
    if (this.message) panel.append(small(this.message));
    const actions = document.createElement('div');
    actions.className = 'map-buttons';
    if (styling) {
      panel.append(...this.styleForm());
      const id = this.marked!;
      const off = this.via || this.saving;
      if (this.editing)
        actions.append(
          button(t('edit.road.apply'), () => void this.commit(restyle(layer.changes, id, this.style)), off),
          button(t('edit.road.reset'), () => this.resetChange(id), off),
        );
      else
        actions.append(
          button(
            t('edit.road.via'),
            () => {
              this.via = true;
              this.render();
            },
            off,
          ),
          button(t('edit.road.apply'), () => void this.commit(this.changed()), off),
          button(t('edit.road.reset'), () => void this.commit(this.changed(true)), off),
        );
    }
    if (layer.undo.length) actions.append(button(t('edit.road.undo'), () => void this.commit(layer.undo.at(-1)!, 'undo'), this.saving));
    if (layer.redo.length) actions.append(button(t('edit.road.redo'), () => void this.commit(layer.redo.at(-1)!, 'redo'), this.saving));
    if (this.clicked && this.graph) this.box = this.clickedBox(this.clicked);
    if (this.crossing && this.graph) this.box = this.crossingBox(this.crossing);
    const parts = [this.box, actions.children.length ? actions : undefined].filter((n) => !!n);
    // the buttons stay beside the choice that they are for
    panel.append(...(styling ? parts.reverse() : parts));
    if (!styling && !this.clicked && !this.crossing) panel.append(...this.changeList());
    const notes = [
      layer.notice,
      this.gone.size ? t('edit.road.stale', { count: this.gone.size }) : '',
      this.preview?.skipped ? t('edit.road.unmatched') : '',
      styling && this.preview?.narrow ? t('edit.road.narrow') : '',
      styling ? t('edit.road.widthNote') : '',
    ].filter(Boolean);
    if (notes.length) panel.append(small(notes.join(' ')));
    if (this.gone.size && this.graph) panel.append(button(t('edit.road.removeStale'), () => void this.commit(layer.without(this.gone)), this.saving));
  }
  draw(c: CanvasRenderingContext2D, sx: (x: number) => number, sy: (z: number) => number, k: number, mpp: number) {
    const g = this.graph;
    if (!this.open || !g) return;
    c.save();
    c.lineCap = 'butt';
    c.lineJoin = 'round';
    const trace = (edge: number, lo: number, hi: number) => {
      const pts: number[] = [];
      g.slice(edge, lo, hi, pts);
      c.beginPath();
      c.moveTo(sx(pts[0]!), sy(pts[1]!));
      for (let i = 3; i < pts.length; i += 3) c.lineTo(sx(pts[i]!), sy(pts[i + 1]!));
    };
    // under the styles: the selected stretch or the marked change, else the road that the box is about
    c.strokeStyle = '#00e6ff';
    c.lineWidth = 11 * k;
    for (const s of [...this.path, ...this.markedSpans]) {
      trace(s.edge, s.lo, s.hi);
      c.stroke();
    }
    if (this.clicked && !this.path.length && !this.marked) {
      trace(this.clicked.snap.edge, 0, g.planLength[this.clicked.snap.edge]!);
      c.lineWidth = 3 * k;
      c.stroke();
    }
    for (const s of [...this.saved, ...this.path]) {
      trace(s.edge, s.lo, s.hi);
      c.strokeStyle = colours[s.surface]!;
      c.lineWidth = 6 * k;
      c.stroke();
      if (s.paint) {
        // Schematic striping at map scale. The shader uses the measured width.
        if (s.paint >= 2) {
          c.strokeStyle = '#fff';
          c.lineWidth = 5 * k;
          c.stroke();
          c.strokeStyle = colours[s.surface]!;
          c.lineWidth = 3.6 * k;
          c.stroke();
        }
        if (s.paint !== 4) {
          c.strokeStyle = '#fff';
          c.lineWidth = (s.paint === 6 ? 2.4 : 1) * k;
          if (s.paint !== 3) c.setLineDash([4 * k, 4 * k]);
          c.stroke();
          if (s.paint === 6) {
            c.strokeStyle = colours[s.surface]!;
            c.lineWidth = k;
            c.stroke();
          }
          c.setLineDash([]);
        }
      }
    }
    if (mpp <= CROSSING_ZOOM) this.drawCrossings(c, sx, sy, k, mpp);
    for (const p of this.points) {
      c.beginPath();
      c.arc(sx(p.x), sy(p.z), 5 * k, 0, 2 * Math.PI);
      c.fillStyle = '#00e6ff';
      c.fill();
      c.lineWidth = 1.5 * k;
      c.strokeStyle = '#142330';
      c.stroke();
    }
    c.restore();
  }
  /** Bars across the road, with a blue edge for the player's; a hidden one is an empty frame with a line through it. */
  private drawCrossings(c: CanvasRenderingContext2D, sx: (x: number) => number, sy: (z: number) => number, k: number, mpp: number) {
    const { drag } = this;
    const to = drag?.to && crossingAt(this.graph!, drag.to, drag.crossing.id!);
    for (const at of this.crossingsShown().reverse()) {
      const q = to && at.id === to.id ? { ...at, x: to.x, z: to.z, ux: to.dx, uz: to.dz } : at;
      const chosen = q.id !== undefined ? q.id === (drag?.crossing ?? this.crossing)?.id : !!this.crossing && q.x === this.crossing.x && q.z === this.crossing.z;
      const [long, wide] = [Math.max(CROSSING_HALF / mpp, CROSSING_PIXELS) * k, Math.max(q.half / mpp, CROSSING_PIXELS) * k];
      c.save();
      c.translate(sx(q.x), sy(q.z));
      c.rotate(Math.atan2(q.uz, q.ux));
      c.fillStyle = q.source === 'hidden' ? 'rgba(20, 35, 48, 0.35)' : '#2b3238';
      c.fillRect(-long, -wide, 2 * long, 2 * wide);
      if (q.source !== 'hidden') {
        c.fillStyle = '#fff';
        const bars = 2 * Math.max(1, Math.round(wide / (4 * k))) + 1;
        for (let i = 0; i < bars; i += 2) c.fillRect(-long, -wide + (2 * wide * i) / bars, 2 * long, (2 * wide) / bars);
      }
      c.lineWidth = (chosen ? 4 : 2) * k;
      c.strokeStyle = chosen || q.source === 'player' ? '#00e6ff' : '#142330';
      c.strokeRect(-long, -wide, 2 * long, 2 * wide);
      if (q.source === 'hidden') {
        c.beginPath();
        c.moveTo(-long, -wide);
        c.lineTo(long, wide);
        c.stroke();
      }
      c.restore();
    }
  }
}
