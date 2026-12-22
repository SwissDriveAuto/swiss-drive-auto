/**
 * Removing buildings and trees while a race is edited, and getting them back
 * (the records and their store are in removals.ts, the hiding in
 * world-package.ts):
 *
 * - **3D designer** (race-design.ts decides what a click or Delete is
 *   about): a click on a tree selects it (outlined); Delete asks (outlined in
 *   red), Delete again removes it in the races (every race, never on walks),
 *   the "everywhere" action (F8, pad: hold Delete) removes it from the map.
 *   The designer's panel shows the question with buttons too.
 * - **Map designer**: the "Remove object" tool: a click on a tree near the
 *   player (only there are the trees planted) outlines it and asks; a second
 *   click on it confirms.
 * - **Buildings** are not removed in the designers any more: in races every
 *   building stands (a race must not run through one). Buildings removed
 *   from the map before still hide outside races, and are listed, restored
 *   and removed again like trees.
 * - Right after a removal, "Undo removal" takes it back exactly.
 * - **On the map** removed objects are not marked, so that the map stays
 *   clear. The "Remove object" tool has a checkbox that marks them while the
 *   tool is in use, and a setting marks them always (`markersShown`):
 *   buildings by their outline, trees by a ringed cross, race-only trees
 *   orange. A click on a marker opens its box with Restore and Teleport.
 * - **Settings page**: that setting, and the list of removed objects,
 *   filtered by type and state, with Restore or Remove again, Show on map
 *   (marks that one and opens its box) and Teleport.
 *
 * What applies now: trees removed from the map, buildings removed from the
 * map while no race is in play, and, while any race is edited, test-driven
 * or raced, the trees removed in the races.
 */
import { BoxGeometry, CylinderGeometry, EdgesGeometry, LineBasicMaterial, LineSegments, Vector3, type BufferGeometry, type Object3D } from 'three';
import type { Vec2 } from '../../tools/house/types.ts';
import type { ActionId } from './bindings.ts';
import { convexHull } from './footprint.ts';
import type { XYZ } from './design-pick.ts';
import type { MapOverlay } from './map-screen.ts';
import type { WorldObjects } from './race-design.ts';
import { button, el } from './race-map.ts';
import type { Races } from './races.ts';
import { activeLocale, t } from './locale.ts';
import { appliesTo, isActive, LIMITS, type RemovalBook, type RemovalInput, type RemovalRecord, type RemovalScope, type RemovalUndo } from './removals.ts';
import { CROWN_RADIUS, TREE_HEIGHT, TREE_SPACING, type Box2, type PickedTree, type TreeRemoval } from './trees.ts';
import { closeButton, iconButton, titleRow } from './ui-buttons.ts';
import type { PickedBuilding, WorldStreamer } from './world-package.ts';

export interface RemovalHost {
  book: RemovalBook;
  world: WorldStreamer;
  races: Races;
  scene: Object3D;
  note(text: string): void;
  keys(id: ActionId): string;
  /** A label for an object at (x, z): its address, or where it is. */
  label(kind: 'building' | 'tree', x: number, z: number): Promise<string>;
  /** The mapped building outline under (x, z) on the map (world [x, z]), for places whose 3D tile is not loaded. */
  mapBuildingAt(x: number, z: number): [number, number][] | undefined;
  /** Opens the map centred on (x, z). */
  showOnMap(x: number, z: number): void;
  /** The setting "Show removed objects on the map" is on. */
  showRemoved(): boolean;
  /** The map designer's "Remove object" tool is in use. */
  removeTool(): boolean;
  /** The road style editor has the map's clicks. */
  roadTool(): boolean;
  /** Teleports there (and closes the settings page and the map), teleport.ts. */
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

/**
 * Whether the map marks the removed objects: always with the setting, else only while the "Remove object" tool of a race
 * being edited is in use and its checkbox is ticked. With any other tool, and without a race, the map stays clear.
 */
export const markersShown = (o: { always: boolean; removeTool: boolean; ticked: boolean }): boolean => o.always || (o.removeTool && o.ticked);

/** The radius of a tree's crown, as its marker and its highlight draw it [m]. */
const crownRadius = (t: { species: keyof typeof CROWN_RADIUS; scale: number }): number => CROWN_RADIUS[t.species] * t.scale;

/**
 * Whether a click `distance` metres from the tree asked about says yes to its removal. Around the tree there is some room
 * for a click beside it; on a marker (`marker`: how far its middle is) only a click on the tree's own highlight counts,
 * and only nearer to the tree than to the marker.
 */
export const confirmsTree = (o: { distance: number; radius: number; mpp: number; marker?: number }): boolean =>
  o.marker === undefined ? o.distance <= Math.max(3, 8 * o.mpp) : o.distance <= Math.max(7 * o.mpp, o.radius) && o.distance <= o.marker;

type Target =
  | { kind: 'building'; x: number; z: number; ref?: string; ring: Vec2[]; w: number; d: number; min?: Vector3; max?: Vector3 }
  | { kind: 'tree'; x: number; y: number; z: number; tree: PickedTree };

/** The object picked: in 3D selected first (`asking` false), then asked about; on the map asked about at once. */
interface Ask {
  target: Target;
  where: '3d' | 'map';
  asking: boolean;
  /** When it was asked (the question times out). */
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

/** A kind's name for the player (an unknown kind as it is written). */
const kindLabel = (kind: string): string => (kind === 'building' ? t('edit.removal.kind.building') : kind === 'tree' ? t('edit.removal.kind.tree') : kind);
/** The removals' last read or save error, for the player ('' none). */
function bookError(book: RemovalBook): string {
  const e = book.error;
  if (!e) return '';
  return e.action === 'read' ? t('edit.removal.notRead', { doc: e.doc, error: e.detail }) : t('edit.removal.notSaved', { error: e.detail });
}
const fmtTime = (iso: string | undefined) => (iso ? new Date(iso).toLocaleString(activeLocale()) : '');
const speciesName = (tree: PickedTree | RemovalRecord['tree']) => (tree?.species === 'conifer' ? t('edit.tree.conifer') : t('edit.tree.broadleaf'));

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

const SELECTED_COLOUR = 0x4fe3ff;
const ASKING_COLOUR = 0xff3b30;

export class RemovalTool implements MapOverlay, WorldObjects {
  /** The map's box of the picked record (hidden without one). */
  readonly panel: HTMLElement;
  redraw?: () => void;
  /** The settings page's section (kept and drawn again on changes). */
  readonly list: HTMLElement;
  private readonly host: RemovalHost;
  private ask: Ask | undefined;
  private lastUndo: { undo: RemovalUndo; label: string; until: number } | undefined;
  private readonly highlight: LineSegments<BufferGeometry, LineBasicMaterial>;
  private racingInSync: boolean | null = null;
  private treesApplied: TreeRemoval[] = [];
  /** "Show removed objects" of the "Remove object" tool (for the visit). */
  private ticked = false;
  /** The record whose box is open on the map: always marked, also without the other markers. */
  private picked: string | undefined;
  private filter = { kind: 'all', state: 'all', shown: PAGE };

  constructor(host: RemovalHost) {
    this.host = host;
    this.panel = el('div', { className: 'map-panel map-removals' });
    this.list = el('div', { className: 'removals-list' });
    this.highlight = new LineSegments(undefined, new LineBasicMaterial({ color: ASKING_COLOUR, depthTest: false, transparent: true }));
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
    this.renderAll();
  }

  private get origin(): { e0: number; n0: number } {
    return this.host.world.origin;
  }

  private toWorld(r: Pick<RemovalRecord, 'e' | 'n'>): { x: number; z: number } {
    return { x: r.e - this.origin.e0, z: this.origin.n0 - r.n };
  }

  /** A race is in play (raced, test-driven, being placed on the line, or edited): the race removals apply and every building stands. */
  private inPlay(): boolean {
    const races = this.host.races;
    return races.racing || races.raceRules || !!races.editor;
  }

  /** The race in play (raced or test-driven, else edited): a new removal in the races records it. */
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
    const racing = this.inPlay();
    this.racingInSync = racing;
    const records = this.host.book.records().filter((r) => appliesTo(r, racing));
    // in races every building stands
    this.host.world.setBuildingRemovals(
      records
        .filter((r) => r.kind === 'building' && !racing)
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

  /** Applies the removals for a race in play or not, when that changed (per frame, and at once when the race rules begin or end). */
  syncPlay(): void {
    if (this.inPlay() !== this.racingInSync) {
      this.sync();
    }
  }

  /** Per frame: whether a race is in play (the trees removed in the races), the question's time-out (in 3D the object stays selected). */
  update(): void {
    this.syncPlay();
    const now = this.now();
    const a = this.ask;
    if (a?.asking && now - a.at > ASK_S) {
      if (a.where === 'map') this.cancel();
      else {
        a.asking = false;
        this.showHighlight(a.target);
        this.renderAll();
      }
    }
    if (this.lastUndo && now > this.lastUndo.until) {
      this.lastUndo = undefined;
      this.host.changed();
    }
  }

  // ---------------------------------------------------------------- asking and removing

  private setAsk(target: Target, where: Ask['where'], asking = true): void {
    const fallback = target.kind === 'tree' ? speciesName(target.tree) : t('edit.removal.buildingSize', { w: Math.round(target.w), d: Math.round(target.d) });
    const ask: Ask = { target, where, asking, at: this.now(), label: fallback, labelled: Promise.resolve(fallback) };
    ask.labelled = this.host
      .label(target.kind, target.x, target.z)
      .then((l) => {
        const text = target.kind === 'tree' ? (l ? t('edit.removal.treePlace', { tree: speciesName(target.tree), place: l }) : speciesName(target.tree)) : l || fallback;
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
    this.highlight.material.color.setHex(this.ask?.asking ? ASKING_COLOUR : SELECTED_COLOUR);
    this.highlight.visible = this.ask?.where === '3d';
  }

  // ---------------------------------------------------------------- the 3D designer (WorldObjects)

  /** The tree the ray (`dir` a unit vector) hits first, within the pick range and before any building: its distance, and selecting it. */
  peek(origin: XYZ, dir: XYZ): { distance: number; select(): void } | undefined {
    const o = new Vector3(origin.x, origin.y, origin.z);
    const d = new Vector3(dir.x, dir.y, dir.z);
    const w = this.host.world;
    const b = w.pickBuilding(o, d, PICK_BUILDING);
    const t = w.pickTree(o, d, Math.min(PICK_TREE, b?.distance ?? Infinity));
    if (t) return { distance: o.distanceTo(new Vector3(t.x, t.y, t.z)), select: () => this.setAsk({ kind: 'tree', x: t.x, y: t.y, z: t.z, tree: t }, '3d', false) };
    return undefined;
  }

  /** The object selected in 3D, if any. */
  get selected3d(): { kind: 'building' | 'tree'; label: string } | undefined {
    const a = this.ask;
    return a?.where === '3d' ? { kind: a.target.kind, label: a.label } : undefined;
  }

  /** Delete: asks about the object selected in 3D, or, when asked, removes it (a tree in the races, a building from the map). */
  removeSelected(): void {
    const a = this.ask;
    if (a?.where !== '3d') return;
    if (a.asking) return void this.commit(a.target.kind === 'building' ? 'map' : 'race');
    a.asking = true;
    a.at = this.now();
    this.showHighlight(a.target);
    this.renderAll();
    const k = (id: ActionId) => this.host.keys(id);
    if (a.target.kind === 'tree') this.host.note(t('edit.removal.askTree', { deleteKey: k('design-delete'), mapKey: k('design-remove-map') }));
    else this.host.note(t('edit.removal.askBuilding', { deleteKey: k('design-delete') }));
  }

  /** Removes the tree asked about in 3D from the map; false when no tree is asked about. */
  removeEverywhere(): boolean {
    const a = this.ask;
    if (a?.where !== '3d' || !a.asking) return false;
    void this.commit('map');
    return true;
  }

  designPanel(): HTMLElement | undefined {
    return this.designerPanel('3d');
  }

  /** The map designer's tool: a click at (x, z) asks about the tree there; a second click on it removes it. */
  mapClick(x: number, z: number, mpp: number): void {
    const a = this.ask;
    const marker = this.recordAt(x, z, mpp);
    if (a?.where === 'map' && a.asking && this.targetHit(a.target, x, z, mpp, marker?.distance)) {
      void this.commit(a.target.kind === 'building' ? 'map' : 'race');
      return;
    }
    const w = this.host.world;
    const tree = w.pickTree(new Vector3(x, 9000, z), new Vector3(0, -1, 0), 20000);
    const treeDistance = tree ? Math.hypot(tree.x - x, tree.z - z) : Infinity;
    // a marker nearer to the click than a standing tree: its box, to restore it
    if (marker && marker.distance < treeDistance) {
      this.cancel();
      return this.pickRecord(marker.id);
    }
    this.closePicked();
    if (tree && treeDistance <= Math.max(3, 8 * mpp)) return this.setAsk({ kind: 'tree', x: tree.x, y: tree.y, z: tree.z, tree }, 'map');
    this.cancel();
    if (w.buildingAt(x, z) || (this.host.mapBuildingAt(x, z)?.length ?? 0) >= 3) return this.host.note(t('edit.removal.noBuildings'));
    this.host.note(t('edit.removal.noTree'));
  }

  private targetHit(t: Target, x: number, z: number, mpp: number, marker?: number): boolean {
    if (t.kind === 'tree') return confirmsTree({ distance: Math.hypot(t.x - x, t.z - z), radius: crownRadius(t.tree), mpp, marker });
    return insideRing(t.ring, x, z);
  }

  /** Removes the asked-about object in `scope` (`race`: in the races, recording the race in play; none in play: from the map). */
  async commit(scope: RemovalScope): Promise<void> {
    const a = this.ask;
    if (!a) return;
    this.ask = undefined;
    this.highlight.visible = false;
    const target = a.target;
    const race = this.race();
    if (scope === 'race' && !race) scope = 'map';
    const label = await Promise.race([a.labelled, new Promise<string>((r) => setTimeout(() => r(a.label), 800))]);
    const o = this.origin;
    const lv = (x: number, z: number): [number, number] => [Math.round((x + o.e0) * 100) / 100, Math.round((o.n0 - z) * 100) / 100];
    const [e, n] = lv(target.x, target.z);
    let input: RemovalInput;
    if (target.kind === 'building') {
      let ring = convexHull(target.ring);
      if (ring.length > LIMITS.ring) ring = ring.filter((_, i) => i % Math.ceil(ring.length / LIMITS.ring) === 0);
      input = { kind: 'building', scope: 'map', e, n, label, building: { w: Math.round(target.w * 100) / 100, d: Math.round(target.d * 100) / 100, ring: ring.map(([x, z]) => lv(x, z)) }, ...(target.ref !== undefined ? { ref: target.ref } : {}) };
    } else {
      const p = target.tree;
      input = { kind: 'tree', scope, ...(scope === 'race' ? { race: race! } : {}), e, n, label, tree: { species: p.species, scale: Math.round(p.scale * 1000) / 1000, rank: p.rank, grid: [Math.floor(p.x / TREE_SPACING), Math.floor(p.z / TREE_SPACING)] } };
    }
    try {
      const res = await this.host.book.remove(input);
      if (!res) this.host.note(t('edit.removal.already', { label }));
      else {
        this.lastUndo = { undo: res.undo, label, until: this.now() + UNDO_S };
        this.host.note(t(target.kind === 'tree' ? (scope === 'race' ? 'edit.removal.removedRaces' : 'edit.removal.removedEverywhere') : 'edit.removal.removedBuilding', { label }));
      }
    } catch (err) {
      this.host.note(t('edit.removal.saveFailed', { error: err instanceof Error ? err.message : String(err) }));
    }
    this.renderAll();
  }

  async undoLast(): Promise<void> {
    const u = this.lastUndo;
    if (!u) return;
    this.lastUndo = undefined;
    try {
      await this.host.book.undo(u.undo);
      this.host.note(t('edit.removal.back', { label: u.label }));
    } catch (err) {
      this.host.note(t('edit.removal.undoFailed', { error: err instanceof Error ? err.message : String(err) }));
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
    if (a && a.where === where && !a.asking) {
      parts.push(el('div', { className: 'race-title', textContent: t('edit.removal.selected', { label: a.label }) }));
      parts.push(el('small', { textContent: t('edit.removal.selectedHint', { deleteKey: this.host.keys('design-delete') }) }));
    } else if (a && a.where === where) {
      const tree = a.target.kind === 'tree';
      const again = where === '3d' ? this.host.keys('design-delete') : t('edit.removal.clickAgain');
      parts.push(el('div', { className: 'race-title', textContent: t('edit.removal.ask', { label: a.label }) }));
      parts.push(el('small', { textContent: tree ? t('edit.removal.askTreeHelp') : t('edit.removal.askBuildingHelp') }));
      parts.push(
        el(
          'div',
          { className: 'map-buttons' },
          ...(tree
            ? [
                button(t('edit.removal.inRaces'), t('edit.removal.inRacesTitle', { again }), () => void this.commit('race')),
                button(t('edit.removal.everywhere'), where === '3d' ? t('edit.removal.everywhereTitleKey', { mapKey: this.host.keys('design-remove-map') }) : t('edit.removal.everywhereTitle'), () => void this.commit('map')),
              ]
            : [button(t('edit.removal.remove'), t('edit.removal.removeTitle', { again }), () => void this.commit('map'))]),
          button(t('edit.removal.cancel'), t('edit.removal.cancelTitle'), () => this.cancel()),
        ),
      );
    } else if (where === 'map' && toolOn) parts.push(el('small', { textContent: t('edit.removal.toolHint') }));
    if (this.lastUndo) parts.push(el('div', { className: 'map-buttons' }, button(t('edit.removal.undo'), t('edit.removal.undoTitle', { label: this.lastUndo.label }), () => void this.undoLast())));
    const markers = where === 'map' && toolOn ? this.markersSwitch() : undefined;
    if (markers) parts.push(markers);
    if (this.host.book.error) parts.push(el('small', { className: 'warn', textContent: bookError(this.host.book) }));
    return parts.length ? el('div', { className: 'race-selection removal-ask' }, ...parts) : undefined;
  }

  private renderAll(): void {
    this.host.changed();
    this.renderPanel();
    this.renderList();
    this.redraw?.();
  }

  // ---------------------------------------------------------------- the map

  /** Whether the removed objects are marked on the map now. */
  get markersOn(): boolean {
    return markersShown({ always: this.host.showRemoved(), removeTool: this.host.removeTool(), ticked: this.ticked });
  }

  /** The records drawn on the map: the objects gone now while the markers are on, and the picked one (also when it was restored). */
  private shownRecords(): RemovalRecord[] {
    const on = this.markersOn;
    return this.host.book.records().filter((r) => r.id === this.picked || (on && isActive(r)));
  }

  private scopeText(r: RemovalRecord): string {
    if (r.scope === 'map') return t('edit.removal.scope.map');
    const name = this.host.races.list().find((x) => x.id === r.race)?.name;
    return name ? t('edit.removal.scope.racesNamed', { race: name }) : t('edit.removal.scope.races');
  }

  /** The picked record's box on the map; without one the map shows no panel. */
  private renderPanel(): void {
    const r = this.picked ? this.host.book.get(this.picked) : undefined;
    this.panel.hidden = !r;
    if (!r) return this.panel.replaceChildren();
    const title = el('div', { className: 'race-title', textContent: t('edit.removal.recordTitle', { kind: kindLabel(r.kind), label: r.label }) });
    this.panel.replaceChildren(titleRow(title, closeButton(t('races.button.closeBox'), () => this.closePicked())), el('small', { textContent: this.facts(r) }), this.actions(r, false));
  }

  /** Marks one record on the map and opens its box there. */
  private pickRecord(id: string): void {
    this.picked = id;
    this.renderPanel();
    this.redraw?.();
  }

  /** Closes the picked record's box (its ×, Escape, and when the map closes). */
  closePicked(): void {
    if (!this.picked) return;
    this.picked = undefined;
    this.renderPanel();
    this.redraw?.();
  }

  /** The setting that always shows the markers, or the tool in use, may have changed: draws again. */
  refresh(): void {
    this.host.changed();
    this.redraw?.();
  }

  /** The checkbox of the "Remove object" tool that shows the markers; none when there is nothing to show or the setting shows them anyway. */
  private markersSwitch(): HTMLElement | undefined {
    const count = this.host.book.records().filter(isActive).length;
    if (!count || this.host.showRemoved()) return undefined;
    const box = el('input', { type: 'checkbox', checked: this.ticked });
    box.addEventListener('change', () => {
      this.ticked = box.checked;
      this.redraw?.();
    });
    return el('label', { className: 'race-field' }, box, el('span', { textContent: t('edit.removal.showMarkers', { count }) }));
  }

  /** Where a record applies, and when it was removed and restored. */
  private facts(r: RemovalRecord): string {
    return [this.scopeText(r), t('edit.removal.removedOn', { date: fmtTime(r.deletedAt) }), ...(r.restoredAt ? [t('edit.removal.restoredOn', { date: fmtTime(r.restoredAt) })] : [])].join(' · ');
  }

  /** A record's icon buttons: Restore or Remove again, whichever applies; Show on map (the settings list); Teleport there. */
  private actions(r: RemovalRecord, mapButton: boolean): HTMLElement {
    const p = this.toWorld(r);
    return el(
      'div',
      { className: 'race-actions' },
      isActive(r) ? iconButton('restore', t('edit.removal.restore'), () => void this.restore(r.id)) : iconButton('delete', t('edit.removal.removeAgain'), () => void this.redo(r.id)),
      ...(mapButton
        ? [
            iconButton('centre', t('edit.removal.showOnMap'), () => {
              this.host.showOnMap(p.x, p.z);
              this.pickRecord(r.id);
            }),
          ]
        : []),
      ...(this.host.teleport ? [iconButton('teleport', t('edit.removal.teleport'), () => this.host.teleport!(p.x, p.z, r.label))] : []),
    );
  }

  /** A record's row of the settings list. */
  private row(r: RemovalRecord): HTMLElement {
    return el(
      'li',
      { className: `removal-row${isActive(r) ? '' : ' restored'}` },
      el('div', {}, el('div', { className: 'race-title', textContent: t('edit.removal.recordTitle', { kind: kindLabel(r.kind), label: r.label }) }), el('small', { textContent: this.facts(r) })),
      this.actions(r, true),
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
    const W = c.canvas.width;
    const H = c.canvas.height;
    for (const r of this.shownRecords()) {
      const p = this.toWorld(r);
      const X = sx(p.x);
      const Y = sy(p.z);
      if (X < -50 || Y < -50 || X > W + 50 || Y > H + 50) continue;
      const active = isActive(r);
      const selected = r.id === this.picked;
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
        c.arc(X, Y, Math.max(6 * k, ((r.tree ? crownRadius(r.tree) : 3) / mpp) * k), 0, Math.PI * 2);
        c.fill();
        c.stroke();
        cross(X, Y, 3.5 * k);
      }
    }
    c.globalAlpha = 1;
    c.setLineDash([]);
    // the object asked about on the map
    const a = this.ask;
    if (a?.where === 'map') {
      c.strokeStyle = '#4fe3ff';
      c.fillStyle = 'rgba(79, 227, 255, 0.3)';
      c.lineWidth = 3 * k;
      if (a.target.kind === 'building') ring(a.target.ring);
      else {
        c.beginPath();
        c.arc(sx(a.target.x), sy(a.target.z), Math.max(7 * k, (crownRadius(a.target.tree) / mpp) * k), 0, Math.PI * 2);
      }
      c.fill();
      c.stroke();
    }
    c.restore();
  }

  /** The marked record under (x, z), nearest first, and how far its marker is. */
  private recordAt(x: number, z: number, mpp: number): { id: string; distance: number } | undefined {
    let best: { id: string; distance: number } | undefined;
    for (const r of this.shownRecords()) {
      const p = this.toWorld(r);
      let distance = Math.hypot(p.x - x, p.z - z);
      const pts = r.building?.ring?.map(([e, n]): Vec2 => [e - this.origin.e0, this.origin.n0 - n]);
      if (pts && insideRing(pts, x, z)) distance = Math.min(distance, 2 * mpp);
      // the whole drawn circle of a tree counts, also when it is large on a near map
      const reach = Math.max(10 * mpp, r.tree ? crownRadius(r.tree) : 0);
      if (distance <= reach && distance < (best?.distance ?? Infinity)) best = { id: r.id, distance };
    }
    return best;
  }

  /** A click on a marker opens its box. While a race is edited or road styles are painted the click is that tool's (`mapClick` for "Remove object"). */
  click(x: number, z: number, _e: PointerEvent, mpp: number): boolean {
    return this.pick(x, z, mpp);
  }

  /** The pad's A at the cross, as a click. */
  pick(x: number, z: number, mpp: number): boolean {
    if (this.host.races.editor || this.host.roadTool()) return false;
    const hit = this.recordAt(x, z, mpp);
    if (hit) this.pickRecord(hit.id);
    return !!hit;
  }

  /** Escape while a record's box is open is the box's, also with the focus in a field of the panel (the markers' checkbox). */
  keyInField(e: KeyboardEvent): boolean {
    return !!this.picked && e.code === 'Escape' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
  }

  /** Escape closes the picked record's box first. */
  key(e: KeyboardEvent): boolean {
    if (!this.keyInField(e)) return false;
    this.closePicked();
    return true;
  }

  // ---------------------------------------------------------------- the settings page

  private renderList(): void {
    const book = this.host.book;
    const all = book.records();
    const f = this.filter;
    const rows = all.filter((r) => (f.kind === 'all' || r.kind === f.kind) && (f.state === 'all' || (f.state === 'removed') === isActive(r)));
    const select = (value: string, options: [string, string][], set: (v: string) => void) => {
      const s = el('select', {}, ...options.map(([v, text]) => el('option', { value: v, textContent: text, selected: v === value })));
      s.addEventListener('change', () => {
        set(s.value);
        f.shown = PAGE;
        this.renderList();
      });
      return s;
    };
    const kinds: [string, string][] = [['all', t('edit.removal.filter.allKinds')], ['building', t('edit.removal.filter.buildings')], ['tree', t('edit.removal.filter.trees')]];
    const states: [string, string][] = [['all', t('edit.removal.filter.allStates')], ['removed', t('edit.removal.filter.removed')], ['restored', t('edit.removal.filter.restored')]];
    const head = el(
      'div',
      { className: 'settings-actions' },
      select(f.kind, kinds, (v) => (f.kind = v)),
      select(f.state, states, (v) => (f.state = v)),
      el('span', { className: 'small', textContent: t('edit.removal.shownOf', { shown: rows.length, total: all.length }) }),
    );
    const list = el('ul', { className: 'removal-list' }, ...rows.slice(0, f.shown).map((r) => this.row(r)));
    const parts: Node[] = [
      el('p', { className: 'small' }, t('edit.removal.listIntro', { files: 'removals/buildings.json, removals/trees.json' })),
      head,
      list,
    ];
    if (rows.length > f.shown)
      parts.push(
        el(
          'div',
          { className: 'settings-actions' },
          button(t('edit.removal.showMore', { count: Math.min(PAGE, rows.length - f.shown) }), '', () => {
            f.shown += PAGE;
            this.renderList();
          }),
        ),
      );
    if (!all.length) parts.push(el('p', { className: 'small', textContent: t('edit.removal.empty') }));
    if (book.error) parts.push(el('p', { className: 'small warn', textContent: bookError(book) }));
    this.list.replaceChildren(...parts);
  }
}
