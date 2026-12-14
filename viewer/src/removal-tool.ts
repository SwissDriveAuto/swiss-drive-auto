/**
 * Removing buildings and trees while a race is edited, and getting them back
 * (the records and their store are in removals.ts, the hiding in
 * world-package.ts):
 *
 * - **3D designer**: the remove action (F4) picks the building or tree in
 *   the middle of the view (a crosshair shows it), outlines it and asks;
 *   the same key again removes it (a building from the map, a tree only in
 *   the edited race), the "from the map" action (F8) removes a tree
 *   everywhere. The designer's panel shows the question with buttons too.
 * - **Map designer**: the "Remove object" tool: a click on a building
 *   outlines it (the 3D building where its tile is loaded, else the mapped
 *   outline) and asks; a click on a tree near the player (only there are the
 *   trees planted) likewise. A second click on the same object confirms.
 * - Right after a removal, "Undo removal" takes it back exactly.
 * - **On the map**: removed objects are marked (buildings by their outline,
 *   trees by a ringed cross; race-only trees orange; restored ones dim,
 *   behind a switch); a click on a marker shows it with Restore / Remove again.
 *   The markers are on while a race is edited, else off, unless switched.
 * - **Settings page**: the list of removed objects, filtered by type and
 *   state, with Restore, Remove again and Show on map.
 *
 * What applies now: buildings removed from the map, trees removed from the
 * map, and the trees removed only in the race edited, test-driven or raced.
 */
import { BoxGeometry, CylinderGeometry, EdgesGeometry, LineBasicMaterial, LineSegments, Vector3, type BufferGeometry, type Object3D } from 'three';
import type { Vec2 } from '../../tools/house/types.ts';
import type { ActionId } from './bindings.ts';
import { convexHull } from './footprint.ts';
import type { MapOverlay } from './map-screen.ts';
import { button, el } from './race-map.ts';
import type { Races } from './races.ts';
import { appliesTo, isActive, KIND_LABELS, LIMITS, type RemovalBook, type RemovalInput, type RemovalRecord, type RemovalScope, type RemovalUndo } from './removals.ts';
import { CROWN_RADIUS, TREE_HEIGHT, TREE_SPACING, type Box2, type PickedTree, type TreeRemoval } from './trees.ts';
import type { PickedBuilding, WorldStreamer } from './world-package.ts';

export interface RemovalHost {
  book: RemovalBook;
  world: WorldStreamer;
  races: Races;
  scene: Object3D;
  /** The eye and the unit direction through the middle of the view. */
  aim(): { origin: Vector3; dir: Vector3 };
  note(text: string): void;
  keys(id: ActionId): string;
  /** A label for an object at (x, z): its address, or where it is. */
  label(kind: 'building' | 'tree', x: number, z: number): Promise<string>;
  /** The mapped building outline under (x, z) on the map (world [x, z]), for places whose 3D tile is not loaded. */
  mapBuildingAt(x: number, z: number): [number, number][] | undefined;
  /** Opens the map centred on (x, z). */
  showOnMap(x: number, z: number): void;
  /** Teleports there (and closes the map), teleport.ts. */
  teleport?(x: number, z: number, label: string): void;
  /** The designers' panels need drawing again. */
  changed(): void;
}

/** Buildings and trees are picked within these distances of the eye, m. */
const PICK_BUILDING = 400;
const PICK_TREE = 250;
/** A question waits this long for its answer, s. */
const ASK_S = 8;
/** "Undo removal" is offered this long, s. */
const UNDO_S = 60;
/** A removed tree takes out the trees whose trunk is this close to its position, m (planted trees stand at least 1.26 m apart). */
export const TREE_REMOVAL_RADIUS = 0.6;
/** Rows of the settings list shown at first, and added by "Show more". */
const PAGE = 100;

type Target =
  | { kind: 'building'; x: number; z: number; ref?: string; ring: Vec2[]; w: number; d: number; min?: Vector3; max?: Vector3 }
  | { kind: 'tree'; x: number; y: number; z: number; tree: PickedTree };

interface Ask {
  target: Target;
  where: '3d' | 'map';
  at: number;
  label: string;
  labelled: Promise<string>;
}

/** The plan's box: centre and extent. */
function planBox(ring: readonly Vec2[]): { x: number; z: number; w: number; d: number } {
  const xs = ring.map((p) => p[0]);
  const zs = ring.map((p) => p[1]);
  const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
  return { x: (x0 + x1) / 2, z: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0 };
}

function buildingTarget(b: PickedBuilding): Target {
  return { kind: 'building', ...planBox(b.hull), ref: b.ref, ring: b.hull, min: b.min, max: b.max };
}

const fmtTime = (iso: string | undefined) => (iso ? new Date(iso).toLocaleString() : '');
const speciesName = (t: PickedTree | RemovalRecord['tree']) => (t?.species === 'conifer' ? 'Conifer' : 'Broadleaf tree');

/** Whether (x, z) is inside a ring (any orientation). */
function insideRing(ring: readonly Vec2[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i]!;
    const [xj, zj] = ring[j]!;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

export class RemovalTool implements MapOverlay {
  /** The map's panel: the markers switch and the chosen marker. */
  readonly panel: HTMLElement;
  redraw?: () => void;
  /** The settings page's section (kept and drawn again on changes). */
  readonly list: HTMLElement;
  private readonly host: RemovalHost;
  private ask: Ask | undefined;
  private lastUndo: { undo: RemovalUndo; label: string; until: number } | undefined;
  private readonly highlight: LineSegments;
  private raceInPlay: string | undefined | null = null;
  private treesApplied: TreeRemoval[] = [];
  /** Markers on the map: undefined follows the editing (on while a race is edited). */
  private markers: boolean | undefined;
  private showRestored = false;
  private selected: string | undefined;
  private filter = { kind: 'all', state: 'all', shown: PAGE };

  constructor(host: RemovalHost) {
    this.host = host;
    this.panel = el('div', { className: 'map-panel map-removals' });
    this.list = el('div', { className: 'removals-list' });
    this.highlight = new LineSegments(undefined, new LineBasicMaterial({ color: 0xff3b30, depthTest: false, transparent: true }));
    this.highlight.renderOrder = 20;
    this.highlight.frustumCulled = false;
    this.highlight.visible = false;
    this.highlight.name = 'removal-highlight';
    host.scene.add(this.highlight);
    host.book.subscribe(() => {
      this.sync();
      this.renderAll();
    });
    host.world.onBuildingResolved = (key, ref) => void host.book.resolve(key, ref).catch(() => undefined);
    host.races.subscribe(() => this.renderPanel());
    this.renderAll();
  }

  private get origin(): { e0: number; n0: number } {
    return this.host.world.origin;
  }

  private toWorld(r: Pick<RemovalRecord, 'e' | 'n'>): { x: number; z: number } {
    return { x: r.e - this.origin.e0, z: this.origin.n0 - r.n };
  }

  /** The race whose race-only removals apply: the one raced or test-driven, else the one edited. */
  private race(): string | undefined {
    const races = this.host.races;
    return races.run?.race.id ?? races.editor?.race.id;
  }

  private now(): number {
    return performance.now() / 1000;
  }

  // ---------------------------------------------------------------- applying to the world

  /** Hands the world the buildings and trees removed now. */
  private sync(): void {
    const race = this.race();
    this.raceInPlay = race;
    const records = this.host.book.records().filter((r) => appliesTo(r, race));
    this.host.world.setBuildingRemovals(
      records
        .filter((r) => r.kind === 'building')
        .map((r) => ({ key: r.id, ...(r.ref !== undefined ? { ref: r.ref } : {}), ...this.toWorld(r), w: r.building?.w ?? 10, d: r.building?.d ?? 10 })),
    );
    const trees: TreeRemoval[] = records.filter((r) => r.kind === 'tree').map((r) => ({ ...this.toWorld(r), r: TREE_REMOVAL_RADIUS }));
    const key = (t: TreeRemoval) => `${t.x.toFixed(2)},${t.z.toFixed(2)}`;
    const before = new Set(this.treesApplied.map(key));
    const after = new Set(trees.map(key));
    const changed = [...trees.filter((t) => !before.has(key(t))), ...this.treesApplied.filter((t) => !after.has(key(t)))];
    this.treesApplied = trees;
    if (changed.length) this.host.world.setTreeEdits(trees.length ? { removed: trees, placed: [] } : undefined, changed.map((t): Box2 => ({ minX: t.x - 2, maxX: t.x + 2, minZ: t.z - 2, maxZ: t.z + 2 })));
  }

  /** Per frame: the race in play (race-only trees), the question's time-out. */
  update(): void {
    if (this.race() !== this.raceInPlay) {
      this.sync();
      this.renderPanel();
    }
    const now = this.now();
    if (this.ask && now - this.ask.at > ASK_S) this.cancel();
    if (this.lastUndo && now > this.lastUndo.until) {
      this.lastUndo = undefined;
      this.renderPanel();
    }
  }

  // ---------------------------------------------------------------- asking and removing

  private setAsk(target: Target, where: Ask['where']): void {
    const fallback = target.kind === 'tree' ? speciesName(target.tree) : `Building ${Math.round(target.w)} × ${Math.round(target.d)} m`;
    const ask: Ask = { target, where, at: this.now(), label: fallback, labelled: Promise.resolve(fallback) };
    ask.labelled = this.host
      .label(target.kind, target.x, target.z)
      .then((l) => {
        const text = target.kind === 'tree' ? `${speciesName(target.tree)}${l ? `, ${l}` : ''}` : l || fallback;
        ask.label = text;
        if (this.ask === ask) this.renderAll();
        return text;
      })
      .catch(() => fallback);
    this.ask = ask;
    this.showHighlight(target);
    this.renderAll();
  }

  cancel(): void {
    if (!this.ask) return;
    this.ask = undefined;
    this.highlight.visible = false;
    this.renderAll();
  }

  private showHighlight(t: Target): void {
    let geo: BufferGeometry;
    const at = new Vector3();
    if (t.kind === 'tree') {
      const r = CROWN_RADIUS[t.tree.species] * t.tree.scale * 0.8;
      const h = TREE_HEIGHT[t.tree.species] * t.tree.scale;
      geo = new EdgesGeometry(new CylinderGeometry(r, r, h, 12, 1, true));
      at.set(t.x, t.y + h / 2, t.z);
    } else if (t.min && t.max) {
      const size = t.max.clone().sub(t.min);
      geo = new EdgesGeometry(new BoxGeometry(size.x + 0.6, size.y + 0.6, size.z + 0.6));
      at.copy(t.min).add(t.max).multiplyScalar(0.5);
    } else {
      this.highlight.visible = false;
      return;
    }
    this.highlight.geometry.dispose();
    this.highlight.geometry = geo;
    this.highlight.position.copy(at);
    this.highlight.updateMatrixWorld();
    this.highlight.visible = this.ask?.where === '3d';
  }

  /** The designer's remove actions: ask about the object in the middle of the view, or answer the question (`map`: a tree from the map). */
  action(map: boolean): void {
    const a = this.ask;
    if (a && a.where === '3d') {
      void this.commit(a.target.kind === 'building' || map ? 'map' : 'race');
      return;
    }
    const { origin, dir } = this.host.aim();
    const w = this.host.world;
    const b = w.pickBuilding(origin, dir, PICK_BUILDING);
    const t = w.pickTree(origin, dir, Math.min(PICK_TREE, b?.distance ?? Infinity));
    if (t) this.setAsk({ kind: 'tree', x: t.x, y: t.y, z: t.z, tree: t }, '3d');
    else if (b) this.setAsk(buildingTarget(b), '3d');
    else return this.host.note(`Nothing to remove: aim the middle of the view at a building (within ${PICK_BUILDING} m) or a tree (within ${PICK_TREE} m; trees only in the game look)`);
    const k = (id: ActionId) => this.host.keys(id);
    if (t) this.host.note(`Remove this tree? ${k('design-remove')} again: only in this race · ${k('design-remove-map')}: from the map (everywhere)`);
    else this.host.note(`Remove this building from the map (for every race and walk)? Press ${k('design-remove')} again`);
  }

  /** The map designer's tool: a click at (x, z) asks about the building or tree there; a second click on it removes it. */
  mapClick(x: number, z: number, mpp: number): void {
    const a = this.ask;
    if (a?.where === 'map' && this.targetHit(a.target, x, z, mpp)) {
      void this.commit(a.target.kind === 'building' ? 'map' : 'race');
      return;
    }
    const w = this.host.world;
    const b = w.buildingAt(x, z);
    if (b) return this.setAsk(buildingTarget(b), 'map');
    const mapped = this.host.mapBuildingAt(x, z);
    if (mapped && mapped.length >= 3) return this.setAsk({ kind: 'building', ...planBox(mapped), ring: mapped }, 'map');
    const t = w.pickTree(new Vector3(x, 9000, z), new Vector3(0, -1, 0), 20000);
    if (t && Math.hypot(t.x - x, t.z - z) <= Math.max(3, 8 * mpp)) return this.setAsk({ kind: 'tree', x: t.x, y: t.y, z: t.z, tree: t }, 'map');
    this.cancel();
    this.host.note('No building or tree there. Trees can be picked on the map only near you (where they are planted); elsewhere remove them in 3D');
  }

  private targetHit(t: Target, x: number, z: number, mpp: number): boolean {
    if (t.kind === 'tree') return Math.hypot(t.x - x, t.z - z) <= Math.max(3, 8 * mpp);
    return insideRing(t.ring, x, z);
  }

  /** Removes the asked-about object in `scope` (a tree only in the race when one is edited). */
  async commit(scope: RemovalScope): Promise<void> {
    const a = this.ask;
    if (!a) return;
    this.ask = undefined;
    this.highlight.visible = false;
    const t = a.target;
    const race = this.race();
    if (scope === 'race' && !race) scope = 'map';
    const label = await Promise.race([a.labelled, new Promise<string>((r) => setTimeout(() => r(a.label), 800))]);
    const o = this.origin;
    const lv = (x: number, z: number): [number, number] => [Math.round((x + o.e0) * 100) / 100, Math.round((o.n0 - z) * 100) / 100];
    const [e, n] = lv(t.x, t.z);
    let input: RemovalInput;
    if (t.kind === 'building') {
      let ring = convexHull(t.ring);
      if (ring.length > LIMITS.ring) ring = ring.filter((_, i) => i % Math.ceil(ring.length / LIMITS.ring) === 0);
      input = { kind: 'building', scope: 'map', e, n, label, building: { w: Math.round(t.w * 100) / 100, d: Math.round(t.d * 100) / 100, ring: ring.map(([x, z]) => lv(x, z)) }, ...(t.ref !== undefined ? { ref: t.ref } : {}) };
    } else {
      const p = t.tree;
      input = { kind: 'tree', scope, ...(scope === 'race' ? { race: race! } : {}), e, n, label, tree: { species: p.species, scale: Math.round(p.scale * 1000) / 1000, rank: p.rank, grid: [Math.floor(p.x / TREE_SPACING), Math.floor(p.z / TREE_SPACING)] } };
    }
    try {
      const res = await this.host.book.remove(input);
      if (!res) this.host.note(`${label}: removed already`);
      else {
        this.lastUndo = { undo: res.undo, label, until: this.now() + UNDO_S };
        this.host.note(`Removed ${label}${t.kind === 'tree' ? (scope === 'race' ? ' (only in this race)' : ' (from the map)') : ''}. Undo: the button in the panel`);
      }
    } catch (err) {
      this.host.note(`Could not save the removal: ${err instanceof Error ? err.message : String(err)}`);
    }
    this.renderAll();
  }

  async undoLast(): Promise<void> {
    const u = this.lastUndo;
    if (!u) return;
    this.lastUndo = undefined;
    try {
      await this.host.book.undo(u.undo);
      this.host.note(`${u.label}: back`);
    } catch (err) {
      this.host.note(`Could not undo: ${err instanceof Error ? err.message : String(err)}`);
    }
    this.renderAll();
  }

  private async restore(id: string): Promise<void> {
    await this.host.book.restore(id).catch((err: unknown) => this.host.note(String(err)));
  }

  private async redo(id: string): Promise<void> {
    await this.host.book.redo(id).catch((err: unknown) => this.host.note(String(err)));
  }

  // ---------------------------------------------------------------- the designers' panels

  /** The part of a designer's panel about removing (undefined when there is nothing to say). */
  designerPanel(where: '3d' | 'map', toolOn = true): HTMLElement | undefined {
    const parts: (Node | string)[] = [];
    const a = this.ask;
    if (a && a.where === where) {
      const tree = a.target.kind === 'tree';
      parts.push(el('div', { className: 'race-title', textContent: `Remove ${a.label}?` }));
      parts.push(el('small', { textContent: tree ? 'A tree can go only in this race (it stays on the map for walks and other races) or from the map.' : 'A building goes from the map: for every race and walk. It can be restored on the settings page or the map.' }));
      parts.push(
        el(
          'div',
          { className: 'map-buttons' },
          ...(tree
            ? [button('Only in this race', `Remove it while this race is edited or driven (${where === '3d' ? this.host.keys('design-remove') : 'click it again'})`, () => void this.commit('race')), button('From the map', `Remove it everywhere${where === '3d' ? ` (${this.host.keys('design-remove-map')})` : ''}`, () => void this.commit('map'))]
            : [button('Remove', `Remove it from the map (${where === '3d' ? this.host.keys('design-remove') : 'click it again'})`, () => void this.commit('map'))]),
          button('Cancel', 'Keep it', () => this.cancel()),
        ),
      );
    } else if (where === 'map' && toolOn) parts.push(el('small', { textContent: 'Remove object: click a building, then click it again (or Remove) to remove it from the map. Trees: only those near you can be picked here (they are planted near you); elsewhere remove trees in 3D.' }));
    if (this.lastUndo) parts.push(el('div', { className: 'map-buttons' }, button('Undo removal', `Bring back ${this.lastUndo.label}`, () => void this.undoLast())));
    if (this.host.book.error) parts.push(el('small', { className: 'warn', textContent: this.host.book.error }));
    return parts.length ? el('div', { className: 'race-selection removal-ask' }, ...parts) : undefined;
  }

  private renderAll(): void {
    this.host.changed();
    this.renderPanel();
    this.renderList();
    this.redraw?.();
  }

  // ---------------------------------------------------------------- the map

  /** Whether the markers are shown: as switched, else while a race is edited. */
  get markersOn(): boolean {
    return this.markers ?? !!this.host.races.editor;
  }

  private shownRecords(): RemovalRecord[] {
    return this.host.book.records().filter((r) => isActive(r) || this.showRestored);
  }

  private scopeText(r: RemovalRecord): string {
    if (r.scope === 'map') return 'from the map';
    const name = this.host.races.list().find((x) => x.id === r.race)?.name;
    return name ? `only in the race ${name}` : 'only in a race that was deleted';
  }

  private renderPanel(): void {
    const on = this.markersOn;
    const box = el('input', { type: 'checkbox', checked: on });
    box.addEventListener('change', () => {
      this.markers = box.checked;
      this.renderPanel();
      this.redraw?.();
    });
    const restored = el('input', { type: 'checkbox', checked: this.showRestored, disabled: !on });
    restored.addEventListener('change', () => {
      this.showRestored = restored.checked;
      this.redraw?.();
    });
    const n = this.host.book.records().filter(isActive).length;
    const parts: Node[] = [el('label', { className: 'race-field' }, box, el('span', { textContent: `Removed objects (${n})` })), el('label', { className: 'race-field' }, restored, el('span', { textContent: 'Also the restored ones' }))];
    const r = this.selected ? this.host.book.get(this.selected) : undefined;
    if (r && on) parts.push(this.details(r, false));
    this.panel.replaceChildren(...parts);
  }

  /** A record's details and its buttons. */
  private details(r: RemovalRecord, mapButton: boolean): HTMLElement {
    const active = isActive(r);
    return el(
      'div',
      { className: `removal-row${active ? '' : ' restored'}` },
      el('div', { className: 'race-title', textContent: `${KIND_LABELS[r.kind] ?? r.kind}: ${r.label}` }),
      el('small', { textContent: `${this.scopeText(r)} · removed ${fmtTime(r.deletedAt)}${r.restoredAt ? ` · restored ${fmtTime(r.restoredAt)}` : ''}` }),
      el(
        'div',
        { className: 'map-buttons' },
        button('Restore', 'Bring it back (undelete); the record stays, with its dates', () => void this.restore(r.id), !active),
        button('Remove again', 'Remove it again (keeps the first removal date)', () => void this.redo(r.id), active),
        ...(mapButton
          ? [
              button('Show on map', 'Open the map there', () => {
                const p = this.toWorld(r);
                this.selected = r.id;
                this.markers = true;
                if (!active) this.showRestored = true;
                this.host.showOnMap(p.x, p.z);
                this.renderPanel();
              }),
            ]
          : []),
        ...(!mapButton && this.host.teleport
          ? [
              button('Teleport there', 'Close the map and teleport to where it stood', () => {
                const p = this.toWorld(r);
                this.host.teleport!(p.x, p.z, r.label);
              }),
            ]
          : []),
      ),
    );
  }

  draw(c: CanvasRenderingContext2D, sx: (x: number) => number, sy: (z: number) => number, k: number, mpp: number): void {
    c.save();
    c.lineJoin = 'round';
    const ring = (pts: readonly Vec2[]) => {
      c.beginPath();
      pts.forEach(([x, z], i) => (i ? c.lineTo(sx(x), sy(z)) : c.moveTo(sx(x), sy(z))));
      c.closePath();
    };
    const cross = (x: number, y: number, s: number) => {
      c.beginPath();
      c.moveTo(x - s, y - s);
      c.lineTo(x + s, y + s);
      c.moveTo(x + s, y - s);
      c.lineTo(x - s, y + s);
      c.stroke();
    };
    if (this.markersOn) {
      const W = c.canvas.width;
      const H = c.canvas.height;
      for (const r of this.shownRecords()) {
        const p = this.toWorld(r);
        const X = sx(p.x);
        const Y = sy(p.z);
        if (X < -50 || Y < -50 || X > W + 50 || Y > H + 50) continue;
        const active = isActive(r);
        const selected = r.id === this.selected;
        const colour = selected ? '#4fe3ff' : !active ? '#8a949b' : r.scope === 'race' ? '#ff9f1a' : '#ff3b30';
        c.globalAlpha = active ? 1 : 0.6;
        c.strokeStyle = colour;
        c.fillStyle = `${colour}55`;
        c.lineWidth = 2 * k;
        c.setLineDash(active ? [] : [4 * k, 3 * k]);
        if (r.kind === 'building') {
          const pts = r.building?.ring?.map(([e, n]): Vec2 => [e - this.origin.e0, this.origin.n0 - n]);
          if (pts && pts.length >= 3 && (r.building?.w ?? 0) / mpp > 6) {
            ring(pts);
            c.fill();
            c.stroke();
          }
          cross(X, Y, 6 * k);
        } else {
          c.beginPath();
          c.arc(X, Y, Math.max(6 * k, ((r.tree ? CROWN_RADIUS[r.tree.species] * r.tree.scale : 3) / mpp) * k), 0, Math.PI * 2);
          c.fill();
          c.stroke();
          cross(X, Y, 3.5 * k);
        }
      }
      c.globalAlpha = 1;
      c.setLineDash([]);
    }
    // the object asked about on the map
    const a = this.ask;
    if (a?.where === 'map') {
      c.strokeStyle = '#4fe3ff';
      c.fillStyle = 'rgba(79, 227, 255, 0.3)';
      c.lineWidth = 3 * k;
      if (a.target.kind === 'building') ring(a.target.ring);
      else {
        c.beginPath();
        c.arc(sx(a.target.x), sy(a.target.z), Math.max(7 * k, ((CROWN_RADIUS[a.target.tree.species] * a.target.tree.scale) / mpp) * k), 0, Math.PI * 2);
      }
      c.fill();
      c.stroke();
    }
    c.restore();
  }

  /** A click on a marker shows it (when the markers are on). */
  click(x: number, z: number, _e: PointerEvent, mpp: number): boolean {
    if (!this.markersOn) return false;
    let best: RemovalRecord | undefined;
    let bestD = 10 * mpp;
    for (const r of this.shownRecords()) {
      const p = this.toWorld(r);
      let d = Math.hypot(p.x - x, p.z - z);
      const pts = r.building?.ring?.map(([e, n]): Vec2 => [e - this.origin.e0, this.origin.n0 - n]);
      if (pts && insideRing(pts, x, z)) d = Math.min(d, 2 * mpp);
      if (d < bestD) {
        bestD = d;
        best = r;
      }
    }
    if (!best) return false;
    this.selected = best.id;
    this.renderPanel();
    return true;
  }

  // ---------------------------------------------------------------- the settings page

  private renderList(): void {
    const book = this.host.book;
    const all = book.records();
    const f = this.filter;
    const rows = all.filter((r) => (f.kind === 'all' || r.kind === f.kind) && (f.state === 'all' || (f.state === 'removed') === isActive(r)));
    const select = (value: string, options: [string, string][], set: (v: string) => void) => {
      const s = el('select', {}, ...options.map(([v, t]) => el('option', { value: v, textContent: t, selected: v === value })));
      s.addEventListener('change', () => {
        set(s.value);
        f.shown = PAGE;
        this.renderList();
      });
      return s;
    };
    const kinds: [string, string][] = [['all', 'All types'], ['building', 'Buildings'], ['tree', 'Trees']];
    const states: [string, string][] = [['all', 'Removed and restored'], ['removed', 'Removed'], ['restored', 'Restored']];
    const head = el(
      'div',
      { className: 'settings-actions' },
      select(f.kind, kinds, (v) => (f.kind = v)),
      select(f.state, states, (v) => (f.state = v)),
      el('span', { className: 'small', textContent: `${rows.length} of ${all.length}` }),
    );
    const list = el('ul', { className: 'removal-list' }, ...rows.slice(0, f.shown).map((r) => el('li', {}, this.details(r, true))));
    const parts: Node[] = [
      el('p', { className: 'small' }, 'Buildings and trees removed in the race designers (key F4 in 3D, the Remove object tool on the map). Restore brings one back; the record stays with its first removal date, so Remove again is one click. Saved as JSON in the user folder (removals/buildings.json, removals/trees.json).'),
      head,
      list,
    ];
    if (rows.length > f.shown)
      parts.push(
        el(
          'div',
          { className: 'settings-actions' },
          button(`Show ${Math.min(PAGE, rows.length - f.shown)} more`, '', () => {
            f.shown += PAGE;
            this.renderList();
          }),
        ),
      );
    if (!all.length) parts.push(el('p', { className: 'small', textContent: 'Nothing removed yet.' }));
    if (book.error) parts.push(el('p', { className: 'small warn', textContent: book.error }));
    this.list.replaceChildren(...parts);
  }
}
