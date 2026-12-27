/**
 * The tool "Objects" of the map's "Edit map" menu: chooses a type of the catalogue in the picker, places it, and changes
 * what is picked on the map. Every change is saved at once (object-layer.ts) and can be undone.
 *
 * - **One object:** one click in a preset size, or a click on two opposite corners. Drag it to move it, a corner to resize
 *   it, the round handle to turn it, or write the numbers.
 * - **A line** (a fence, a row of benches; the type says if it can be one): a click for each point; a click on the last
 *   point again (so a double click too) or Enter ends it, a click on the first point closes it. Then it is one thing:
 *   drag it, one of its points, or the small handle between two points, which adds one.
 * - **An area** that objects fill (what can stand in a row can do that too): drawn and changed as a line that is always
 *   closed. In the code below a line is either of the two.
 *
 * - **Several things:** Shift and a click (or the box "Select several") adds one or takes it out. Together they are
 *   dragged, turned, copied, deleted, made a group, and kept as a pattern to place again. A click on a thing of a group
 *   picks the group, one more click the thing itself.
 *
 * What has a state is here; the geometry is in object-plot.ts and object-line.ts.
 */
import { Color } from 'three';
import type { RoadLinesFile } from '../../tools/map/types.ts';
import { keyName } from './bindings.ts';
import { t } from './locale.ts';
import { newId } from './map-doc.ts';
import type { MapOverlay, MapTool } from './map-screen.ts';
import { isRow, isStrip, lineType, nearestPreset, optionsOf, plotsOf, plotType, rowOf, type Amount, type ColourOption, type LineType, type ObjectType, type PlotType, type RowType } from './object-catalog.ts';
import { AREA_OBJECTS, areaProblem, cleanName, lengthOf, LINE_LIMITS, lineProblem, MAX_ITEMS, MAX_SAVED, MAX_SEED, pathOf, type LineProblem, type ObjectGroup, type ObjectItem, type PlacedArea, type PlacedLine, type PlacedObject, type SavedGroup, type Size, type Thing } from './object-doc.ts';
import { boxOf, copiesOf, evenly, inLine, moved, placedGroup, savedGroup, type Motion } from './object-group.ts';
import type { ObjectLayer } from './object-layer.ts';
import { HANDLE, lineGrab, lineHandles, nearestOn, pulledLine, SMALL, startHeading, type LineGrab, type Point } from './object-line.ts';
import { numberInput, showNumber, writer } from './number-field.ts';
import { ObjectPicker } from './object-picker.ts';
import { clamp, cleanHeading, cleanSize, CORNERS, cornersOf, headingTo, inRing, onPlot, placeOfPlot, plotBetween, plotOf, pullCorner, savedPoints, tidy, toWorld, worldPoints, type Corner, type Plot, type SizeLimits } from './object-plot.ts';
import { onRoad, roadsNear, spotsOf } from './object-roads.ts';
import { edgeBeside, edgesAround, headingOf, parallelTo, Surroundings, turnedBy, type Edge } from './object-turn.ts';
import { shortcutLetter } from './race-editor.ts';
import { closeButton, iconButton, iconSvg, titleRow } from './ui-buttons.ts';

export interface ObjectEditorHost {
  layer: ObjectLayer;
  origin: { e0: number; n0: number };
  /** A race is edited or driven: the tool is off. */
  busy(): boolean;
  /** Closes the other panels of the map before this one opens. */
  opening(): void;
  confirm(question: string, onYes: () => void): void;
  /** The files with the drawn roads at a place; without it something that grows can stand on a road. */
  roadsAt?(x: number, z: number): Promise<readonly RoadLinesFile[]>;
  /** The walls `[ax, az, bx, bz]` of the buildings within `reach` m of a place; without it objects are not turned by buildings. */
  wallsNear?(x: number, z: number, reach: number): Promise<readonly (readonly [number, number, number, number])[]>;
}

type Line = PlacedLine | PlacedArea;
/** What stopped the last change. */
type Limit = LineProblem | 'items' | 'road';

const rowType = (id: string): boolean => {
  const type = plotType(id);
  return !!type && isRow(type);
};
const isArea = (l: Line): l is PlacedArea => l.kind === 'area';
const isClosed = (l: Line): boolean => isArea(l) || !!l.closed;
const problemOf = (l: Line): LineProblem | undefined => (isArea(l) ? areaProblem(l) : lineProblem(l));
const newSeed = (): number => 1 + Math.floor(Math.random() * MAX_SEED);
const areaOf = (ring: readonly Point[]): number => Math.abs(ring.reduce((sum, [x, z], i) => sum + x * ring[(i + 1) % ring.length]![1] - z * ring[(i + 1) % ring.length]![0], 0)) / 2;

/** What the next clicks on the map do: place one of `type` in `size`, or (without a size) between two corners, or draw a line. */
interface Placing {
  type: ObjectType;
  size?: Size;
  first?: { x: number; z: number };
  /** The points of the line so far. */
  line?: Point[];
  /** They are the corners of an area. */
  area?: boolean;
  /** It was clicked, and waits for what is beside it. */
  waits?: boolean;
}

type Drag = { id: string; from: Plot; plot: Plot; x: number; z: number } & ({ kind: 'move' } | { kind: 'turn'; steps: number } | { kind: 'corner'; corner: Corner });
interface LineDrag {
  id: string;
  grab: LineGrab;
  from: readonly Point[];
  points: readonly Point[];
  x: number;
  z: number;
}

/** A drag of all the selected things. */
interface GroupDrag {
  kind: 'move' | 'turn';
  motion: Motion;
  x: number;
  z: number;
}

/** Turns of the selected things with the buttons: all are made from the first state, so nothing is rounded twice. */
interface Spin {
  from: readonly Thing[];
  about: Motion['about'];
  /** The things after each turn, as text: when they are different now, something else was done. */
  states: Map<number, string>;
}

/** A click waits at most this long for the streets and buildings around it, ms; the object stands as the last one then. */
const PATIENCE = 300;
/** Something smaller than this on the screen is hit this far from its middle, pixels. */
const REACH = 8;
const TWO_CORNERS = 'two';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: Node[]): HTMLElementTagNameMap[K] => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};
const sizeText = ([w, l]: Size): string => `${w} × ${l} m`;
const ONE = 'one';
const ROW = 'row';
const AREA = 'area';

export class ObjectEditor implements MapOverlay {
  readonly panel = el('div', { className: 'map-panel object-editor', hidden: true });
  redraw?: () => void;
  private readonly host: ObjectEditorHost;
  private readonly picker: ObjectPicker;
  private isOpen = false;
  private placing: Placing | undefined;
  private picked: string | undefined;
  /** The things that are selected together: more than one, or those of a group. Then nothing is `picked`. */
  private chosen: readonly string[] = [];
  /** A click adds to the selection, as with Shift. */
  private several = false;
  private groupDrag: GroupDrag | undefined;
  private spin: Spin | undefined;
  private readonly around: Surroundings;
  /** The objects that turn in steps from north although a street or a building is beside them. For the visit: only the direction itself is saved. */
  private readonly byNorth = new Set<string>();
  /** The saved group that the next click places. */
  private stamp: SavedGroup | undefined;
  /** The player saved it; the others are of the catalogue. */
  private stampSaved = false;
  /** The selection was just saved as a group. */
  private kept = false;
  /** The picked point of the picked line. */
  private point: number | undefined;
  private drag: Drag | undefined;
  private lineDrag: LineDrag | undefined;
  private limit: Limit | undefined;
  /** Counts what the player does: an answer about the roads that comes after something else is not used. */
  private step = 0;
  /** m per pixel of the map, as last drawn or pressed. */
  private mpp = 1;
  /** Where the mouse is on the map, for the outline of what a click would place. */
  private pointer: { x: number; z: number } | undefined;
  /** New objects with nothing beside them look as the last one did that was not turned by itself. */
  private heading = 0;
  /** Of the next area. */
  private seed = newSeed();
  /** What the panel was built for (`render`), and what writes the values of now into it. */
  private built = '';
  /** The thing that the panel shows. */
  private top: string | undefined;
  private fresh: (() => unknown)[] = [];

  constructor(host: ObjectEditorHost) {
    this.host = host;
    this.picker = new ObjectPicker((type) => this.place(type), {
      list: () => host.layer.savedGroups,
      place: (group) => this.placeGroup(group),
      remove: (group) => host.layer.writable && host.confirm(t('edit.object.askForget', { name: group.name }), () => host.layer.remove(group.id)),
    });
    this.around = new Surroundings((x, z, reach) => this.readEdges(x, z, reach), () => {
      if (!this.isOpen) return;
      this.render();
      this.redraw?.();
    });
    this.panel.addEventListener('keydown', (e) => this.panelKey(e));
  }

  /** The layer changed or was saved. */
  layerChanged(): void {
    if (this.picked && !this.item) this.picked = undefined;
    const there = this.members;
    if (there.length !== this.chosen.length) this.choose(there.map((m) => m.id));
    // (one that the player removed from their groups; those of the catalogue stay)
    if (this.stamp && this.stampSaved && !this.host.layer.savedGroups.includes(this.stamp)) this.stamp = undefined;
    if (this.point !== undefined && this.point >= (this.line?.points.length ?? 0)) this.point = undefined;
    if (this.isOpen) this.render();
    this.redraw?.();
  }

  mapTools(): MapTool[] {
    if (!this.host.layer.editable) return [];
    return [{ id: 'objects', label: t('edit.object.open'), disabled: this.host.busy(), open: () => this.open() }];
  }

  open(): void {
    if (this.isOpen) return;
    this.host.opening();
    this.host.layer.retry();
    // (the map may have grown)
    this.around.clear();
    this.isOpen = true;
    this.render();
    this.redraw?.();
    if (this.host.layer.writable) this.picker.focus();
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.clear();
    this.several = false;
    this.render();
    this.redraw?.();
  }

  /** The objects and lines that can be changed here: their types are of the catalogue. */
  private get objects(): PlacedObject[] {
    return this.host.layer.objects.filter((o) => plotType(o.type));
  }
  private get lines(): Line[] {
    const { lines, areas } = this.host.layer;
    return [...lines.filter((l) => lineType(l.type)), ...areas.filter((a) => rowType(a.type))];
  }
  /** The picked object or line. */
  private get object(): PlacedObject | undefined {
    return this.picked === undefined ? undefined : this.objects.find((o) => o.id === this.picked);
  }
  private get line(): Line | undefined {
    return this.picked === undefined ? undefined : this.lines.find((l) => l.id === this.picked);
  }
  private get item(): Thing | undefined {
    return this.object ?? this.line;
  }
  /** All that can be changed here. */
  private get things(): Thing[] {
    return [...this.objects, ...this.lines];
  }
  /** The selected things. */
  private get members(): Thing[] {
    if (!this.chosen.length) return [];
    const ids = new Set(this.chosen);
    return this.things.filter((thing) => ids.has(thing.id));
  }
  private groupOf(thing: Thing): ObjectGroup | undefined {
    return thing.group === undefined ? undefined : this.host.layer.groups.find((g) => g.id === thing.group);
  }
  private idsOf(group: ObjectGroup): string[] {
    return this.things.filter((thing) => thing.group === group.id).map((thing) => thing.id);
  }
  /** The group that the selected things are, all of it and nothing else. */
  private get group(): ObjectGroup | undefined {
    const [first, ...others] = this.members;
    const group = first && this.groupOf(first);
    return group && others.every((m) => m.group === group.id) && this.idsOf(group).length === this.chosen.length ? group : undefined;
  }

  /** Nothing is picked, placed or dragged. */
  private clear(): void {
    this.step++;
    this.placing = this.stamp = this.picked = this.point = this.drag = this.lineDrag = this.groupDrag = this.limit = undefined;
    this.chosen = [];
    this.kept = false;
  }

  /** Selects these things: one alone is picked, unless it is a whole group. */
  private choose(ids: readonly string[]): void {
    this.clear();
    this.chosen = ids;
    if (ids.length === 1 && !this.group) [this.picked, this.chosen] = [ids[0], []];
  }

  private place(type: ObjectType, how = ONE): void {
    this.clear();
    this.placing = isStrip(type) || how !== ONE ? { type, line: [], area: how === AREA } : { type, size: type.presets[0] };
    this.render();
    this.redraw?.();
  }

  private placeGroup(group: SavedGroup): void {
    this.clear();
    this.stamp = group;
    this.stampSaved = this.host.layer.savedGroups.includes(group);
    this.render();
    this.redraw?.();
  }

  private select(ids: readonly string[]): void {
    this.choose(ids);
    this.render();
    this.redraw?.();
  }

  private change(change: Partial<PlacedObject> | Partial<PlacedLine> | Partial<PlacedArea>): void {
    const { item } = this;
    if (item) this.offRoad([{ ...item, ...change } as Thing], () => this.host.layer.update(item.id, change));
  }

  /** Changes the picked line, unless it would go over a limit: the panel says so then. */
  private changeLine(change: Partial<PlacedLine> | Partial<PlacedArea>): boolean {
    const { line } = this;
    if (!line) return false;
    this.limit = problemOf({ ...line, ...change } as Line);
    if (this.limit) this.render();
    else this.change(change);
    return !this.limit;
  }

  /** Adds these things and selects them (`keepSelection`: only adds them), unless there would be too many on the map. */
  private add(items: readonly (Thing | ObjectGroup)[], keepSelection = false): void {
    const { layer } = this.host;
    if (layer.items.length + items.length > MAX_ITEMS) {
      this.limit = 'items';
      return this.render();
    }
    this.offRoad(items, () => {
      if (keepSelection) return layer.add(...items);
      this.clear();
      const ids = items.filter((i) => i.kind !== 'group').map((i) => i.id);
      if (ids.length === 1) this.picked = ids[0];
      else this.chosen = ids;
      layer.add(...items);
    });
  }

  /** Puts these things in the place of those with their ids. */
  private replace(things: readonly Thing[]): void {
    this.offRoad(things, () => this.host.layer.replace(things));
  }

  /** Goes on, unless one of these things grows and would come to stand on a road: the panel says so then. The roads may have to be read first; when they cannot be, nothing is refused. */
  private offRoad(items: readonly ObjectItem[], go: () => void): void {
    const { roadsAt, origin } = this.host;
    const step = ++this.step;
    if (this.limit === 'road') this.limit = undefined;
    // (one that stands on a road already, from an older version, can still change its colour)
    const before = new Map(this.things.map((thing) => [thing.id, thing]));
    const spots = roadsAt ? items.flatMap((item) => {
      const [now, was] = [spotsOf(item, origin), before.get(item.id)];
      return was && JSON.stringify(spotsOf(was, origin)) === JSON.stringify(now) ? [] : now;
    }) : [];
    if (!spots.length) return go();
    void roadsNear(spots, roadsAt!)
      .catch(() => [])
      .then((files) => {
        if (step !== this.step || !this.isOpen) return;
        if (!onRoad(spots, files)) return go();
        this.limit = 'road';
        this.render();
        this.redraw?.();
      });
  }

  // ---------------------------------------------------------------- what is beside an object

  private async readEdges(x: number, z: number, reach: number): Promise<Edge[]> {
    const { roadsAt, wallsNear } = this.host;
    const square: Point[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [x + i! * reach, z + j! * reach]);
    const spots = [{ path: [[x, z] as const], half: 0 }, { path: pathOf(square, true), half: 0 }];
    const [files, walls] = await Promise.all([roadsAt ? roadsNear(spots, roadsAt).catch(() => []) : [], wallsNear ? wallsNear(x, z, reach).catch(() => []) : []]);
    return edgesAround(files, walls, x, z, reach);
  }

  /** The street or the wall beside a plot; null: nothing is near, undefined: not known yet. */
  private beside({ x, z, size }: Omit<Plot, 'heading'>): Edge | null | undefined {
    if (!this.host.roadsAt && !this.host.wallsNear) return null;
    const edges = this.around.at(x, z, size);
    return edges instanceof Promise ? undefined : (edgeBeside(edges, x, z, size) ?? null);
  }

  /** The heading from which the steps of an object count. */
  private stepsOf(o: PlacedObject): number {
    const edge = this.byNorth.has(o.id) ? null : this.beside(plotOf(o, this.host.origin));
    return edge ? headingOf(edge) : 0;
  }

  /** Where something new will stand, for `beside`: between two corners the first one counts. */
  private placeOf({ size, first }: Placing, at: { x: number; z: number }): Omit<Plot, 'heading'> {
    return { ...(first ?? at), size: size ?? [0, 0] };
  }

  // ---------------------------------------------------------------- the map

  /** What a click at the pointer would place now. */
  private outline(at = this.pointer, p = this.placing): Plot | undefined {
    if (!p || !at || p.line || isStrip(p.type)) return undefined;
    const { limits, row } = p.type;
    const [w, l] = p.size ?? p.type.presets[0];
    const place = this.placeOf(p, at);
    const edge = this.beside(place);
    const heading = edge ? parallelTo(edge, place.x, place.z, row?.turn ?? (l > w ? undefined : 90), this.heading) : this.heading;
    if (p.size) return { ...at, heading, size: p.size };
    return p.first && limits ? plotBetween(p.first, at, heading, limits, l >= w) : undefined;
  }

  /** A line of the type through these points of the world, as it is saved. */
  private newLine({ type, area }: Placing, points: readonly Point[], closed: boolean): Line {
    if (area && isRow(type)) return { id: newId('a'), kind: 'area', type: type.id, points: savedPoints(points, this.host.origin), every: type.row.every.standard, heading: this.heading, size: type.presets[0], seed: this.seed };
    if (!isStrip(type) && !isRow(type)) throw new Error(`no line of ${type.id}`);
    return {
      id: newId('l'),
      kind: 'line',
      type: type.id,
      points: savedPoints(points, this.host.origin),
      ...(closed ? { closed } : {}),
      ...(isStrip(type) ? { height: type.height.standard } : { every: type.row.every.standard, size: type.presets[0], heading: cleanHeading(type.row.turn), along: true }),
    };
  }

  private isNear(p: Point | undefined, x: number, z: number): boolean {
    return !!p && Math.hypot(p[0] - x, p[1] - z) < HANDLE.reach * this.mpp;
  }

  /** The line that a click at (x, z) would leave: with one more point, closed, or as it is. */
  private drawn(x: number, z: number): { points: readonly Point[]; closed: boolean; ends: boolean } {
    const points = this.placing?.line ?? [];
    if (this.isNear(points.at(-1), x, z)) return { points, closed: false, ends: points.length > (this.placing?.area ? 2 : 1) };
    // (two corners and the way back are no area)
    if ((points.length > 2 || (this.placing?.area && points.length)) && this.isNear(points[0], x, z)) return { points, closed: true, ends: points.length > 2 };
    return { points: [...points, [x, z]], closed: false, ends: false };
  }

  /** A click while a line is drawn. */
  private drawTo(placing: Placing, x: number, z: number): void {
    const { points, closed, ends } = this.drawn(x, z);
    const line = this.newLine(placing, points, closed);
    this.limit = problemOf(line);
    if (ends && !this.limit) {
      this.seed = newSeed();
      return this.add([line]);
    }
    if (!this.limit) placing.line = [...points];
    this.render();
  }

  click(x: number, z: number, e: PointerEvent, mpp: number): boolean {
    return this.pick(x, z, mpp, e.shiftKey);
  }

  pick(x: number, z: number, mpp = this.mpp, more = false): boolean {
    if (!this.isOpen) return false;
    this.mpp = mpp;
    this.applyTyped();
    if (!this.host.layer.writable) return true;
    const { placing, stamp } = this;
    if (stamp) {
      this.add(placedGroup(stamp, savedPoints([[x, z]], this.host.origin)[0]!));
      return true;
    }
    if (!placing) {
      this.pickAt(x, z, more || this.several);
      return true;
    }
    if (placing.line) return this.drawTo(placing, x, z), true;
    if (!placing.size && !placing.first) {
      placing.first = { x, z };
      this.render();
      return true;
    }
    this.placeAt(placing, { x, z });
    return true;
  }

  /** Places one object, when it is known what is beside it: normally at once. Afterwards nothing turns it by itself. */
  private placeAt(placing: Placing, at: { x: number; z: number }): void {
    // (the second click of a double click)
    if (placing.waits) return;
    const place = this.placeOf(placing, at);
    const go = (moved: boolean): void => {
      const plot = this.outline(at, placing);
      if (!plot) return;
      if (!this.beside(place)) this.heading = plot.heading;
      this.add([{ id: newId('o'), kind: 'object', type: placing.type.id, ...placeOfPlot(plot, this.host.origin) }], moved);
    };
    if (this.beside(place) !== undefined) return go(false);
    placing.waits = true;
    void Promise.race([this.around.at(place.x, place.z, place.size), new Promise((done) => setTimeout(done, PATIENCE))]).then(() => {
      placing.waits = false;
      // the click counts, also when the player has gone on since: then nothing else changes
      go(this.placing !== placing);
    });
  }

  /** Picks what is at (x, z), the smallest first (a bench on a square); a click on the picked one takes the next under it. `more`: adds it to the selection, or takes it out. */
  private pickAt(x: number, z: number, more: boolean): void {
    const by = new Map(this.things.map((thing) => [thing.id, thing]));
    const hits = this.hitsAt(x, z).map((id) => by.get(id)!);
    if (more) {
      const now = this.picked === undefined ? this.chosen : [this.picked];
      const group = hits[0] && this.groupOf(hits[0]);
      const unit = group ? this.idsOf(group) : hits.slice(0, 1).map((h) => h.id);
      return this.select(unit.some((id) => now.includes(id)) ? now.filter((id) => !unit.includes(id)) : [...now, ...unit]);
    }
    // a group before the thing in it
    const targets = new Map<string, string[]>();
    for (const thing of hits) {
      const group = this.groupOf(thing);
      if (group) targets.set(group.id, this.idsOf(group));
      targets.set(thing.id, [thing.id]);
    }
    const keys = [...targets.keys()];
    const next = keys[(keys.indexOf(this.group?.id ?? this.picked ?? '') + 1) % keys.length];
    this.select(targets.get(next ?? '') ?? []);
    // (a thing alone out of a group of one)
    if (next !== undefined && next === targets.get(next)?.[0] && this.chosen.length === 1) [this.picked, this.chosen] = [next, []];
    this.render();
  }

  /** The ids of what is at (x, z), the smallest first. */
  private hitsAt(x: number, z: number): string[] {
    const { origin } = this.host;
    const reach = REACH * this.mpp;
    const objects = this.objects.flatMap((o) => (onPlot(plotOf(o, origin), x, z, Math.max(0, reach - Math.min(...o.size) / 2)) ? [{ id: o.id, area: o.size[0] * o.size[1] }] : []));
    const lines = this.lines.flatMap((l) => {
      const points = worldPoints(l.points, origin);
      const path = pathOf(points, isClosed(l));
      const width = this.widthOf(l);
      if (nearestOn(path, x, z).distance > Math.max(reach, width / 2) && !(isArea(l) && inRing(points, x, z))) return [];
      return [{ id: l.id, area: isArea(l) ? areaOf(points) : lengthOf(path) * width }];
    });
    return [...objects, ...lines].sort((a, b) => a.area - b.area).map((h) => h.id);
  }

  /** How wide a line is on the map; the boundary of an area is only a line. */
  private widthOf(l: Line): number {
    if (isArea(l)) return 0;
    const type = lineType(l.type)!;
    return isStrip(type) ? type.width : Math.max(...rowOf(type, l).size);
  }

  hover(x: number, z: number): boolean {
    if (!this.placing && !this.stamp) return false;
    this.pointer = { x, z };
    return true;
  }

  /** Whether its corners can be pulled: on a small one their handles would cover it. The handle that turns it stands beside it and is always there. */
  private static hasCorners(p: Plot, mpp: number): boolean {
    return Math.min(...p.size) >= SMALL * mpp;
  }

  private turnHandle(p: Plot, mpp: number): [number, number] {
    return toWorld(p, 0, -p.size[1] / 2 - HANDLE.away * mpp);
  }

  /** Takes what is still being typed in a field of the panel: the map gets the press before the field loses the focus. */
  private applyTyped(): void {
    if (this.panel.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  }

  down(x: number, z: number, e: PointerEvent, mpp: number): boolean {
    this.mpp = mpp;
    if (this.isOpen) this.applyTyped();
    if (!this.isOpen || this.placing || this.stamp || !this.host.layer.writable) return false;
    // (a press that adds to the selection drags nothing; with Shift a handle still turns, freely)
    if (this.several) return false;
    if (this.chosen.length) return this.pressGroup(x, z, e.shiftKey);
    const { line, object: o } = this;
    if (e.shiftKey && !o) return false;
    if (line) {
      const from = worldPoints(line.points, this.host.origin);
      const grab = lineGrab(from, isClosed(line), this.widthOf(line), x, z, mpp) ?? (isArea(line) && inRing(from, x, z) ? { kind: 'move' as const } : undefined);
      if (grab) this.lineDrag = { id: line.id, grab, from, points: from, x, z };
      return !!grab;
    }
    if (!o) return false;
    const plot = plotOf(o, this.host.origin);
    const near = ([hx, hz]: readonly [number, number]): boolean => Math.hypot(hx - x, hz - z) < HANDLE.reach * mpp;
    const corners = ObjectEditor.hasCorners(plot, mpp);
    const corner = corners && plotType(o.type)!.limits ? cornersOf(plot).findIndex(near) : -1;
    const kind = near(this.turnHandle(plot, mpp)) ? { kind: 'turn' as const, steps: this.stepsOf(o) } : e.shiftKey ? undefined : corner >= 0 ? { kind: 'corner' as const, corner: CORNERS[corner]! } : onPlot(plot, x, z, corners ? 0 : HANDLE.reach * mpp) ? { kind: 'move' as const } : undefined;
    if (!kind) return false;
    this.drag = { ...kind, id: o.id, from: plot, plot, x, z };
    return true;
  }

  /** The middle of the selected things and the handle that turns them, in the world. */
  private groupHandles(members: readonly Thing[], mpp: number): { middle: Point; top: Point; handle: Point } {
    const { max, middle } = boxOf(members);
    const { e0, n0 } = this.host.origin;
    const [x, z, top] = [middle[0] - e0, n0 - middle[1], n0 - max[1]];
    return { middle: [x, z], top: [x, top], handle: [x, top - HANDLE.away * mpp] };
  }

  private pressGroup(x: number, z: number, onlyTurn: boolean): boolean {
    const { members } = this;
    const turn = this.isNear(this.groupHandles(members, this.mpp).handle, x, z);
    if (!turn && (onlyTurn || !this.hitsAt(x, z).some((id) => this.chosen.includes(id)))) return false;
    this.groupDrag = { kind: turn ? 'turn' : 'move', motion: { about: boxOf(members).middle, turn: 0, by: [0, 0] }, x, z };
    return true;
  }

  move(x: number, z: number, e: PointerEvent): void {
    const g = this.groupDrag;
    if (g?.kind === 'move') g.motion = { ...g.motion, by: [x - g.x, g.z - z] };
    else if (g) {
      const [mx, mz] = worldPoints([g.motion.about], this.host.origin)[0]!;
      // (things together have no direction of their own: the steps count from how they stand)
      g.motion = { ...g.motion, turn: headingTo({ x: mx, z: mz }, x, z, e.shiftKey ? undefined : 0) };
    }
    const l = this.lineDrag;
    if (l) l.points = pulledLine(l.from, l.grab, x - l.x, z - l.z);
    const d = this.drag;
    if (!d) return;
    const limits = plotType(this.object?.type ?? '')?.limits;
    if (d.kind === 'move') d.plot = { ...d.from, x: d.from.x + x - d.x, z: d.from.z + z - d.z };
    else if (d.kind === 'turn') d.plot = { ...d.from, heading: headingTo(d.from, x, z, e.shiftKey ? undefined : d.steps) };
    else if (limits) d.plot = pullCorner(d.from, d.corner, x, z, limits);
  }

  up(x: number, z: number, e: PointerEvent, dragged: boolean): void {
    const [d, l, g] = [this.drag, this.lineDrag, this.groupDrag];
    this.drag = this.lineDrag = this.groupDrag = undefined;
    if (g && dragged) return this.replace(this.members.map((m) => moved(m, g.motion)));
    if (g) return void this.pick(x, z, this.mpp, e.shiftKey);
    if (l) return this.lineUp(l, x, z, dragged);
    // a click, perhaps on something that lies on the picked object
    if (d && !dragged) return void this.pick(x, z, this.mpp, e.shiftKey);
    if (!d || d.id !== this.object?.id) return;
    if (d.kind === 'turn') this.heading = d.plot.heading;
    this.change(placeOfPlot(d.plot, this.host.origin));
  }

  private lineUp({ id, grab, points }: LineDrag, x: number, z: number, dragged: boolean): void {
    // a click on a point picks it, one beside the points perhaps something that lies there
    if (!dragged && grab.kind !== 'point') return void this.pick(x, z);
    if (id !== this.line?.id) return;
    // (after a drag nothing is left picked, so that Delete is about the line)
    this.point = dragged || grab.kind !== 'point' ? undefined : grab.index;
    if (dragged) this.changeLine({ points: savedPoints(points, this.host.origin) });
    this.render();
    this.redraw?.();
  }

  /** Takes back the last point of the line that is being drawn. */
  private undoPoint(): boolean {
    const line = this.placing?.line;
    if (!line?.length) return false;
    this.placing!.line = line.slice(0, -1);
    this.limit = undefined;
    this.render();
    this.redraw?.();
    return true;
  }

  private undo(): void {
    if (!this.undoPoint()) this.host.layer.undo();
  }

  private redo(): void {
    // (not under a line that is being drawn)
    if (!this.placing?.line?.length) this.host.layer.redo();
  }

  key(e: KeyboardEvent): boolean {
    if (!this.isOpen) return false;
    const line = this.placing?.line;
    if (e.ctrlKey || e.metaKey) {
      const letter = shortcutLetter(e);
      if (letter === 'z' && !e.shiftKey) return this.undo(), true;
      if (letter === 'y' || (letter === 'z' && e.shiftKey)) return this.redo(), true;
      return false;
    }
    if (e.altKey) return false;
    if (e.code === 'Escape') {
      // the line or the first corner that is being drawn, what is being placed or the picked point, the picked item, then the panel
      if (line?.length) this.placing!.line = [];
      else if (this.placing?.first) delete this.placing.first;
      else if (this.point !== undefined) this.point = undefined;
      else if (this.placing || this.stamp || this.picked || this.chosen.length) return this.select([]), true;
      else return this.close(), true;
      this.limit = undefined;
      return this.render(), true;
    }
    // (Enter on a button presses it)
    if ((e.code === 'Enter' || e.code === 'NumpadEnter') && line && line.length > 1 && !(e.target instanceof HTMLButtonElement)) return this.drawTo(this.placing!, ...line.at(-1)!), true;
    if (e.code === 'Delete' || e.code === 'Backspace') {
      if (!this.undoPoint()) this.deletePicked();
      return true;
    }
    return false;
  }

  /** A point of the picked line is picked that the line can do without. */
  private get sparePoint(): boolean {
    return this.point !== undefined && !!this.line && this.line.points.length > (isArea(this.line) ? 3 : 2);
  }

  /** Removes the picked point, else the picked item, after a question. */
  private deletePicked(): void {
    const { line, point } = this;
    if (!line || !this.sparePoint) return this.askDelete();
    this.point = undefined;
    this.changeLine({ points: line.points.filter((_, i) => i !== point) });
  }

  /** Places the same thing once more beside the picked one, and picks it. */
  private duplicate(): void {
    const { object, line, members } = this;
    const { origin, layer } = this.host;
    if (!layer.writable) return;
    if (members.length) {
      const { min, max, middle } = boxOf(members);
      // (a copy of a group is a group of its own)
      const group: ObjectGroup | undefined = this.group && { ...this.group, id: newId('g') };
      return this.add([...(group ? [group] : []), ...copiesOf(members, { about: middle, turn: 0, by: [max[0] - min[0] + 2, 0] }, group?.id)]);
    }
    if (object) {
      const plot = plotOf(object, origin);
      const [x, z] = toWorld(plot, plot.size[0] + 1, 0);
      this.add([{ ...object, id: newId('o'), ...placeOfPlot({ ...plot, x, z }, origin) }]);
    } else if (line) {
      const points = worldPoints(line.points, origin);
      const [dx, dz] = isArea(line) ? [Math.max(...points.map((p) => p[0])) - Math.min(...points.map((p) => p[0])) + 2, 0] : toWorld({ x: 0, z: 0, heading: startHeading(points) }, this.widthOf(line) + 2, 0);
      this.add([{ ...line, id: newId(isArea(line) ? 'a' : 'l'), points: savedPoints(points.map(([x, z]) => [x + dx, z + dz]), origin) }]);
    }
  }

  private askDelete(): void {
    const { chosen, group } = this;
    const { layer, confirm } = this.host;
    if (chosen.length) {
      const all = t('edit.object.askDeleteAll', { count: chosen.length });
      if (layer.writable) confirm(group?.name ? t('edit.object.askDelete', { object: group.name }) : all, () => layer.remove(...chosen));
      return;
    }
    const o = this.item;
    if (!o || !this.host.layer.writable) return;
    this.host.confirm(t('edit.object.askDelete', { object: this.nameOf(o) }), () => this.host.layer.remove(o.id));
  }

  // ---------------------------------------------------------------- the panel

  private nameOf(o: Thing): string {
    return o.name || t((plotType(o.type) ?? lineType(o.type)!).name);
  }

  /** Keys in the panel: text fields keep theirs, all others are the tool's; none of them pans or centres the map. */
  private panelKey(e: KeyboardEvent): void {
    const { target } = e;
    const typing = target instanceof HTMLInputElement && target.type !== 'checkbox';
    if (e.code === 'Escape' && (typing || target instanceof HTMLSelectElement)) {
      // out of the field first
      target.blur();
      e.preventDefault();
    } else if (!typing && this.key(e)) e.preventDefault();
    // (other keys, such as M, still do what they do on the map)
    else if (!typing && target instanceof HTMLButtonElement && e.code !== 'Space' && e.code !== 'Enter') return;
    e.stopPropagation();
  }

  /**
   * Shows the panel for the state of now. While the same thing is picked or placed only the values are written into the
   * fields that are there, so the focus stays where it is.
   */
  private render(): void {
    this.panel.hidden = !this.isOpen;
    const { layer } = this.host;
    const { item, object, placing, stamp, chosen, group } = this;
    const beside = object && this.beside(plotOf(object, this.host.origin));
    this.picker.mark(stamp?.id ?? placing?.type.id);
    const built = !this.isOpen ? '' : JSON.stringify([layer.state, item?.id, item?.type, stamp?.id, chosen, group?.id, this.kept, layer.savedGroups.length, this.limit, object && [beside === undefined, beside?.kind, this.byNorth.has(object.id)], placing && [placing.type.id, placing.size, !!placing.first, placing.area, placing.line && Math.min(placing.line.length, 3)]]);
    if (built === this.built) return this.fresh.forEach((write) => write());
    this.built = built;
    this.fresh = [];
    if (!this.isOpen) return void this.panel.replaceChildren();
    const parts: HTMLElement[] = [titleRow(t('edit.object.open'), closeButton(t('edit.object.close'), () => this.close()))];
    const note = (text: string): HTMLElement => el('small', { textContent: text });
    if (layer.state === 'unreadable') parts.push(note(t('edit.object.unreadable')));
    else if (layer.state === 'conflict') parts.push(note(t('edit.object.conflict')));
    else {
      parts.push(note(this.hint()));
      if (this.limit) {
        const alert = note(this.limitText(this.limit));
        alert.className = 'object-limit';
        alert.setAttribute('role', 'alert');
        parts.push(alert);
      }
      if (chosen.length) parts.push(...this.groupParts(group), this.turnRow(el('span', { textContent: t('edit.object.turn') }), (by) => this.turnAll(by)));
      else if (item) parts.push(...this.itemParts(item));
      else parts.push(this.picker.root, ...(placing ? this.choices(placing) : []));
      if (item || chosen.length || this.several) parts.push(this.severalBox());
      const step = (label: string, able: () => boolean, run: () => void): HTMLButtonElement => {
        const b = el('button', { type: 'button', textContent: label });
        b.addEventListener('click', run);
        this.fresh.push(() => (b.disabled = !able()));
        return b;
      };
      parts.push(el('div', { className: 'map-buttons' }, step(t('edit.object.undo'), () => !!this.placing?.line?.length || layer.canUndo, () => this.undo()), step(t('edit.object.redo'), () => !this.placing?.line?.length && layer.canRedo, () => this.redo())), note(t('edit.object.onlyLook')));
    }
    const focused = this.panel.contains(document.activeElement) ? (document.activeElement as HTMLElement) : undefined;
    this.panel.replaceChildren(...parts);
    // another thing begins at its title, also when the list before was scrolled
    const top = item?.id ?? chosen[0];
    if (top !== this.top) this.panel.scrollTop = 0;
    this.top = top;
    this.fresh.forEach((write) => write());
    // (the search field moved with the panel)
    if (focused && this.panel.contains(focused)) focused.focus();
  }

  private hint(): string {
    const { object, placing } = this;
    if (this.stamp) return t('edit.object.hint.placeGroup');
    if (this.chosen.length) return t('edit.object.hint.several');
    if (object) return t(plotType(object.type)!.limits ? 'edit.object.hint.edit' : 'edit.object.hint.editFixed');
    if (this.line) return t(isArea(this.line) ? 'edit.object.hint.editArea' : 'edit.object.hint.editLine', { deleteKey: keyName('Delete') });
    if (!placing) return t('edit.object.hint.choose');
    if (placing.area) return t(placing.line!.length > 2 ? 'edit.object.hint.areaEnd' : placing.line!.length ? 'edit.object.hint.areaNext' : 'edit.object.hint.areaStart');
    if (placing.line) return t(placing.line.length > 2 ? 'edit.object.hint.lineClose' : placing.line.length > 1 ? 'edit.object.hint.lineEnd' : placing.line.length ? 'edit.object.hint.lineNext' : 'edit.object.hint.lineStart');
    if (placing.size) return t('edit.object.hint.place');
    return t(placing.first ? 'edit.object.hint.secondCorner' : 'edit.object.hint.firstCorner');
  }

  private limitText(limit: Limit): string {
    if (limit === 'road') return t('edit.object.limit.road');
    if (limit === 'items') return t('edit.object.limit.items', { max: showNumber(MAX_ITEMS) });
    if (this.placing?.area || (this.line && isArea(this.line))) return t('edit.object.limit.area', { points: showNumber(LINE_LIMITS.points), length: showNumber(LINE_LIMITS.length), objects: showNumber(AREA_OBJECTS) });
    const max = showNumber(LINE_LIMITS[limit]);
    return t(({ points: 'edit.object.limit.points', length: 'edit.object.limit.length', objects: 'edit.object.limit.objects' } as const)[limit], { max });
  }

  private row(label: string, field: HTMLInputElement | HTMLSelectElement): HTMLElement {
    return el('label', {}, el('span', { textContent: label }), field);
  }

  /** What can be chosen before the first click: one, a row or an area, and the size of one. */
  private choices({ type, ...placing }: Placing): HTMLElement[] {
    if (isStrip(type)) return [];
    const out: HTMLElement[] = [];
    if (isRow(type)) {
      const select = el('select');
      select.add(new Option(t('edit.object.placement.one'), ONE, false, !placing.line));
      select.add(new Option(t('edit.object.placement.row'), ROW, false, !!placing.line && !placing.area));
      select.add(new Option(t('edit.object.placement.area'), AREA, false, !!placing.area));
      select.addEventListener('change', () => this.place(type, select.value));
      out.push(this.row(t('edit.object.placement'), select));
    }
    if (!placing.line && (type.limits || type.presets.length > 1)) out.push(this.sizeChoice(type, placing));
    return out;
  }

  /** The size of what is being placed: a preset, or two corners on the map. */
  private sizeChoice(type: PlotType, placing: Omit<Placing, 'type'>): HTMLElement {
    const select = el('select');
    const { presets, limits } = type;
    presets.forEach((s, i) => select.add(new Option(sizeText(s), String(i), false, s === placing.size)));
    if (limits) select.add(new Option(t('edit.object.twoCorners'), TWO_CORNERS, false, !placing.size));
    select.addEventListener('change', () => {
      const size = presets[Number(select.value)];
      this.placing = { type, ...(size ? { size } : {}) };
      this.render();
      this.redraw?.();
    });
    return this.row(t('edit.object.size'), select);
  }

  /** The box that does what Shift does, for a finger. */
  private severalBox(): HTMLElement {
    const box = el('input', { type: 'checkbox' });
    box.addEventListener('change', () => (this.several = box.checked));
    this.fresh.push(() => (box.checked = this.several));
    return this.row(t('edit.object.several'), box);
  }

  /** The selected things together: what can be done with them, and the name and the sight of a group. */
  private groupParts(group: ObjectGroup | undefined): HTMLElement[] {
    const { layer } = this.host;
    const count = this.chosen.length;
    const change = (part: Partial<ObjectGroup>): void => this.group && layer.update(this.group.id, part);
    const makeOrEnd = group
      ? iconButton('ungroup', t('edit.object.ungroup'), () => layer.ungroup(group.id))
      : iconButton('group', t('edit.object.makeGroup'), () => layer.makeGroup(newId('g'), this.chosen));
    const parts: HTMLElement[] = [
      el(
        'div',
        { className: 'object-row' },
        el('strong', { textContent: t('edit.object.selected', { count }) }),
        // (two are always in one line)
        ...(this.units.length > 2
          ? [iconButton('inLine', t('edit.object.inLine'), () => this.replace(inLine(this.units))), iconButton('evenly', t('edit.object.evenly'), () => this.replace(evenly(this.units)))]
          : []),
        makeOrEnd,
        iconButton('keep', t('edit.object.saveGroup'), () => this.saveGroup(), this.kept || count > MAX_SAVED),
        iconButton('duplicate', t('edit.object.duplicateAll'), () => this.duplicate()),
        iconButton('delete', t('edit.object.deleteAll'), () => this.askDelete()),
      ),
    ];
    if (this.kept) {
      const said = el('small', { textContent: t('edit.object.groupSaved', { list: t('edit.object.myGroups') }) });
      said.setAttribute('role', 'status');
      parts.push(said);
    }
    if (!group) return parts;
    const name = el('input', { type: 'text', maxLength: 80, autocomplete: 'off' });
    const writeName = writer(name);
    name.addEventListener('change', () => change({ name: cleanName(name.value) }));
    const seen = el('input', { type: 'checkbox' });
    seen.addEventListener('change', () => change({ hidden: seen.checked ? undefined : true }));
    this.fresh.push(() => {
      writeName(this.group?.name ?? '');
      seen.checked = !this.group?.hidden;
    });
    return [...parts, this.row(t('edit.object.name'), name), this.row(t('edit.object.visible'), seen)];
  }

  /** The selected things by what stays together: each whole group is one, unless it is all that is selected. */
  private get units(): Thing[][] {
    const { members } = this;
    if (this.group) return members.map((m) => [m]);
    const units = new Map<string, Thing[]>();
    for (const m of members) {
      const key = this.groupOf(m)?.id ?? m.id;
      units.set(key, [...(units.get(key) ?? []), m]);
    }
    return [...units.values()];
  }

  /** Keeps the selected things as a pattern to place again. */
  private saveGroup(): void {
    const { members, group } = this;
    const { layer } = this.host;
    if (!members.length || !layer.writable) return;
    this.kept = true;
    layer.add(savedGroup(members, group?.name ?? t('edit.object.groupNumber', { number: layer.savedGroups.length + 1 })));
  }

  /** The picked item: its name and actions, its numbers and its options. The fields are filled in after each change (`fresh`), while the item is there. */
  private itemParts(item: Thing): HTMLElement[] {
    const type = (item.kind === 'object' ? plotType(item.type) : lineType(item.type))!;
    const icon = iconSvg(type.icon);
    const name = el('input', { type: 'text', maxLength: 80, autocomplete: 'off' });
    const writeName = writer(name);
    name.addEventListener('change', () => this.change({ name: cleanName(name.value) }));
    this.follow(() => writeName(this.item!.name ?? ''));
    const remove = iconButton('delete', '', () => this.deletePicked());
    this.follow(() => {
      remove.title = t(this.sparePoint ? 'edit.object.deletePoint' : 'edit.object.delete');
      remove.setAttribute('aria-label', remove.title);
    });
    return [
      el(
        'div',
        { className: 'object-row' },
        ...(icon ? [icon] : []),
        el('strong', { textContent: t(type.name) }),
        ...(item.kind === 'object' && !isStrip(type) ? this.resetButton(type) : []),
        iconButton('duplicate', t('edit.object.duplicate'), () => this.duplicate()),
        remove,
      ),
      this.row(t('edit.object.name'), name),
      ...(item.kind === 'object' ? this.objectFields(type as PlotType) : this.lineFields(type as LineType)),
      ...type.options.map((option) => {
        const choose = (v: boolean | string): void => this.change({ options: { ...this.item?.options, [option.id]: v } });
        const now = (): unknown => optionsOf(type, this.item!.options)[option.id];
        if (option.sort === 'colour') return this.swatches(option, now as () => string, choose);
        const box = el('input', { type: 'checkbox' });
        box.addEventListener('change', () => choose(box.checked));
        this.follow(() => (box.checked = now() === true));
        return this.row(t(option.name), box);
      }),
    ];
  }

  /** Calls `write` now and after each change while the item is there. */
  private follow(write: () => void): void {
    this.fresh.push(() => {
      if (this.item) write();
    });
  }

  private number(label: string, step: number, [min, max]: readonly [number, number], read: () => number, apply: (v: number) => void): HTMLElement {
    const { input, show } = numberInput({ min, max, step }, (v) => {
      if (this.item) apply(v);
      // (what cannot be is written back as what it became)
      this.render();
    });
    this.follow(() => show(read()));
    return this.row(label, input);
  }

  /** The button back to the nearest preset size, for a type that has other sizes. */
  private resetButton(type: PlotType): HTMLButtonElement[] {
    if (!type.limits && type.presets.length < 2) return [];
    const reset = iconButton('resetSize', '', () => this.object && this.change({ size: nearestPreset(type, this.object.size) }));
    this.follow(() => {
      const { size } = this.object!;
      const standard = nearestPreset(type, size);
      reset.disabled = standard[0] === size[0] && standard[1] === size[1];
      reset.title = t('edit.object.resetSize', { size: sizeText(standard) });
      reset.setAttribute('aria-label', reset.title);
    });
    return [reset];
  }

  private sizeFields(limits: SizeLimits | undefined, size: () => Size): HTMLElement[] {
    if (!limits) return [];
    return [
      this.number(t('edit.object.width'), 0.1, limits.width, () => size()[0], (v) => this.change({ size: cleanSize([v, size()[1]], limits) })),
      this.number(t('edit.object.length'), 0.1, limits.length, () => size()[1], (v) => this.change({ size: cleanSize([size()[0], v], limits) })),
    ];
  }

  /** The buttons that turn by 45° and by 180°, on the right of `what`. */
  private turnRow(what: HTMLElement, turn: (by: number) => void): HTMLElement {
    return el(
      'div',
      { className: 'object-row object-turn' },
      what,
      iconButton('turnLeft', t('edit.object.turnLeft'), () => turn(-45)),
      iconButton('turnRight', t('edit.object.turnRight'), () => turn(45)),
      iconButton('turnAround', t('edit.object.turnAround'), () => turn(180)),
    );
  }

  /** Turns the selected things together around their middle. */
  private turnAll(by: number): void {
    const { members } = this;
    const now = JSON.stringify(members);
    let start = [...(this.spin?.states ?? [])].find(([, state]) => state === now)?.[0];
    if (!this.spin || start === undefined) {
      this.spin = { from: members, about: boxOf(members).middle, states: new Map([[0, now]]) };
      start = 0;
    }
    const { from, about, states } = this.spin;
    const turn = turnedBy(start, by);
    const things = turn ? from.map((thing) => moved(thing, { about, turn, by: [0, 0] })) : from;
    states.set(turn, JSON.stringify(things));
    this.replace(things);
  }

  private objectFields(type: PlotType): HTMLElement[] {
    const look = (heading: number): void => {
      this.heading = heading;
      this.change({ heading });
    };
    const heading = this.number(t('edit.object.heading'), 1, [-360, 360], () => this.object!.heading, (v) => look(cleanHeading(v)));
    return [
      ...this.sizeFields(type.limits, () => this.object!.size),
      this.turnRow(heading, (by) => this.object && look(turnedBy(this.object.heading, by))),
      ...this.besideParts(this.object!),
    ];
  }

  /** What the direction of the object counts from. With a street or a building beside it, a box to count from north instead. */
  private besideParts(o: PlacedObject): HTMLElement[] {
    const edge = this.beside(plotOf(o, this.host.origin));
    if (edge === undefined) return [];
    const parts: HTMLElement[] = [];
    if (edge) {
      const box = el('input', { type: 'checkbox', checked: !this.byNorth.has(o.id) });
      box.addEventListener('change', () => {
        if (box.checked) this.byNorth.delete(o.id);
        else this.byNorth.add(o.id);
        this.render();
      });
      parts.push(this.row(t(edge.kind === 'street' ? 'edit.object.align.street' : 'edit.object.align.building'), box));
    }
    if (!edge || this.byNorth.has(o.id)) parts.push(el('small', { textContent: t('edit.object.align.north') }));
    return parts;
  }

  private amount(label: string, { range }: Pick<Amount, 'range'>, read: () => number, apply: (v: number) => void): HTMLElement {
    return this.number(label, 0.1, range, read, (v) => apply(clamp(tidy(v, 2), range)));
  }

  private everyField(type: RowType, read: () => number): HTMLElement {
    return this.amount(t('edit.object.every'), type.row.every, read, (every) => this.changeLine({ every }));
  }

  private areaFields(type: RowType): HTMLElement[] {
    const now = () => this.line as PlacedArea;
    const seed = this.number(t('edit.object.seed'), 1, [0, MAX_SEED], () => now().seed ?? 0, (v) => this.change({ seed: Math.round(v) }));
    // (without disorder all arrangements are the same)
    this.follow(() => (seed.querySelector('input')!.disabled = !now().scatter));
    return [
      this.lengthNote(),
      this.everyField(type, () => now().every),
      ...this.sizeFields(type.limits, () => now().size ?? type.presets[0]),
      this.number(t('edit.object.heading'), 1, [-360, 360], () => now().heading, (v) => this.changeLine({ heading: cleanHeading(v) })),
      this.number(t('edit.object.scatter'), 5, [0, 100], () => Math.round((now().scatter ?? 0) * 100), (v) => this.change({ scatter: Math.round(v) / 100 })),
      seed,
    ];
  }

  private lineFields(type: LineType): HTMLElement[] {
    if (isStrip(type)) return [this.lengthNote(), this.amount(t('edit.object.height'), type.height, () => (this.line as PlacedLine).height ?? type.height.standard, (height) => this.change({ height }))];
    if (this.line && isArea(this.line)) return this.areaFields(type);
    const now = () => rowOf(type, this.line as PlacedLine);
    const box = el('input', { type: 'checkbox' });
    box.addEventListener('change', () => {
      const { line } = this;
      if (!line) return;
      // the first one keeps looking where it does
      const start = startHeading(worldPoints(line.points, this.host.origin));
      this.change({ along: box.checked, heading: cleanHeading(now().heading + (box.checked ? -start : start)) });
    });
    this.follow(() => (box.checked = now().along));
    return [
      this.lengthNote(),
      this.everyField(type, () => now().every),
      ...this.sizeFields(type.limits, () => now().size),
      this.number(t('edit.object.heading'), 1, [-360, 360], () => now().heading, (v) => this.change({ heading: cleanHeading(v), along: now().along })),
      this.row(t('edit.object.along'), box),
    ];
  }

  /** How long the picked line is, and how many objects it has. */
  private lengthNote(): HTMLElement {
    const note = el('small');
    this.follow(() => (note.textContent = this.lineText(this.line!)));
    return note;
  }

  /** The length of a line or the size of an area, and how many objects it has. */
  private lineText(line: Line): string {
    const type = lineType(line.type)!;
    const points = worldPoints(line.points, this.host.origin);
    if (isArea(line)) return t('edit.object.areaCount', { count: plotsOf(type as RowType, line, points).length, area: showNumber(Math.round(areaOf(points))) });
    const path = pathOf(points, line.closed);
    const length = showNumber(tidy(lengthOf(path), 1));
    return isStrip(type) ? `${length} m` : t('edit.object.lineCount', { count: plotsOf(type, line, points).length, length });
  }

  private swatches(option: ColourOption, now: () => string, choose: (id: string) => void): HTMLElement {
    const group = el('div', { className: 'object-colours' });
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', t(option.name));
    for (const colour of option.colours) {
      const b = el('button', { type: 'button', title: t(colour.name) });
      b.setAttribute('aria-label', b.title);
      b.style.setProperty('--colour', new Color(...colour.rgb).getStyle());
      b.addEventListener('click', () => choose(colour.id));
      this.follow(() => b.setAttribute('aria-pressed', String(now() === colour.id)));
      group.append(b);
    }
    return el('div', { className: 'object-field' }, el('span', { textContent: t(option.name) }), group);
  }

  // ---------------------------------------------------------------- drawing

  draw(c: CanvasRenderingContext2D, sx: (x: number) => number, sy: (z: number) => number, k: number, mpp: number): void {
    this.mpp = mpp;
    if (!this.isOpen) return;
    c.save();
    c.lineJoin = c.lineCap = 'round';
    const path = (points: readonly (readonly [number, number])[]): void => {
      c.beginPath();
      points.forEach(([x, z], i) => (i ? c.lineTo(sx(x), sy(z)) : c.moveTo(sx(x), sy(z))));
      c.closePath();
    };
    const box = (p: Plot, colour: string, width: number): void => {
      path(cornersOf(p));
      c.fillStyle = 'rgba(90, 170, 80, 0.45)';
      c.fill();
      c.strokeStyle = colour;
      c.lineWidth = width * k;
      c.stroke();
    };
    const label = (text: string, wx: number, wz: number): void => {
      const [x, y] = [sx(wx), sy(wz)];
      c.font = `600 ${13 * k}px system-ui, sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.lineWidth = 3.5 * k;
      c.strokeStyle = 'rgba(10, 14, 18, 0.85)';
      c.strokeText(text, x, y);
      c.fillStyle = '#ffffff';
      c.fillText(text, x, y);
    };
    /** Its size on an object, or beside a small one, which it would cover: above or below, where the handle is not. */
    const sizeLabel = (p: Plot): void => {
      const beside = Math.max(...p.size) / 2 + 18 * mpp;
      label(sizeText(p.size), p.x, p.z + (ObjectEditor.hasCorners(p, mpp) ? 0 : Math.cos((p.heading * Math.PI) / 180) < -0.01 ? -beside : beside));
    };
    const dot = (x: number, z: number, colour: string, radius = 6): void => {
      c.beginPath();
      c.arc(sx(x), sy(z), radius * k, 0, 2 * Math.PI);
      c.fillStyle = colour;
      c.fill();
      c.lineWidth = 1.5 * k;
      c.strokeStyle = '#142330';
      c.stroke();
    };
    const stroke = (points: readonly Point[], colour: string, width: number): void => {
      c.beginPath();
      points.forEach(([x, z], i) => (i ? c.lineTo(sx(x), sy(z)) : c.moveTo(sx(x), sy(z))));
      c.strokeStyle = colour;
      c.lineWidth = width * k;
      c.stroke();
    };
    /** A line and what stands along it. */
    const along = (line: Line, points: readonly Point[], colour: string): void => {
      const type = lineType(line.type)!;
      const way = pathOf(points, isClosed(line));
      if (isStrip(type)) {
        const wide = Math.max(2.5, type.width / mpp);
        stroke(way, colour, wide + 3);
        return stroke(way, '#4d8f45', wide);
      }
      if (isArea(line)) {
        path(points);
        c.fillStyle = 'rgba(90, 170, 80, 0.2)';
        c.fill();
      }
      stroke(way, colour, isArea(line) ? 2 : 1);
      const small = Math.max(...(line.size ?? type.presets[0])) < 4 * mpp;
      for (const plot of plotsOf(type, line, points)) small ? dot(plot.x, plot.z, colour, 2) : box(plot, colour, 1.5);
    };
    const { object: picked, line, members } = this;
    const { origin } = this.host;
    const chosen = new Set(this.chosen);
    const hidden = new Set(this.host.layer.groups.filter((g) => g.hidden).map((g) => g.id));
    const things = (list: readonly Thing[], colour: string, width: number): void => {
      for (const thing of list) {
        // (what is hidden in the game can still be found here)
        c.globalAlpha = thing.group !== undefined && hidden.has(thing.group) ? 0.4 : 1;
        if (thing.kind === 'object') box(plotOf(thing, origin), colour, width);
        else along(thing, worldPoints(thing.points, origin), colour);
      }
      c.globalAlpha = 1;
    };
    things([...this.lines, ...this.objects].filter((thing) => thing.id !== line?.id && thing.id !== picked?.id && !chosen.has(thing.id)), '#ffffff', 1.5);
    if (members.length) {
      const motion = this.groupDrag?.motion;
      things(motion ? members.map((m) => moved(m, motion)) : members, '#00e6ff', 2.5);
      if (!motion && !this.several) {
        const { top, handle } = this.groupHandles(members, mpp);
        stroke([top, handle], '#00e6ff', 2.5);
        dot(...handle, '#ffd23f');
      }
    }
    if (this.stamp && this.pointer) {
      const [, ...copies] = placedGroup(this.stamp, savedPoints([[this.pointer.x, this.pointer.z]], origin)[0]!);
      things(copies, '#00e6ff', 2);
    }
    if (picked) {
      const plot = this.drag?.plot ?? plotOf(picked, origin);
      box(plot, '#00e6ff', 2.5);
      const handle = this.turnHandle(plot, mpp);
      stroke([toWorld(plot, 0, -plot.size[1] / 2), handle], '#00e6ff', 2.5);
      dot(...handle, '#ffd23f');
      if (ObjectEditor.hasCorners(plot, mpp) && plotType(picked.type)!.limits) for (const [x, z] of cornersOf(plot)) dot(x, z, '#00e6ff');
      sizeLabel(plot);
    }
    if (line) {
      const points = this.lineDrag?.points ?? worldPoints(line.points, origin);
      along(line, points, '#00e6ff');
      const handles = lineHandles(points, isClosed(line), mpp);
      for (const h of handles) dot(h.x, h.z, h.kind === 'new' ? '#ffffff' : h.index === this.point && !this.lineDrag ? '#ffd23f' : '#00e6ff', h.kind === 'new' ? 4 : 6);
      const [x, z] = points.reduce((a, b) => (b[1] < a[1] ? b : a));
      label(this.lineText({ ...line, points: savedPoints(points, origin) } as Line), x, z - 18 * mpp);
    }
    const next = this.outline();
    if (next) {
      box(next, '#00e6ff', 2);
      sizeLabel(next);
    }
    if (this.placing?.first) dot(this.placing.first.x, this.placing.first.z, '#00e6ff');
    if (this.placing?.line) {
      const { line: points } = this.placing;
      const at = this.pointer ?? (points.length ? { x: points.at(-1)![0], z: points.at(-1)![1] } : undefined);
      const to = at && this.drawn(at.x, at.z);
      if (to && points.length) {
        const draft = this.newLine(this.placing, to.points, to.closed);
        along(draft, to.points, '#00e6ff');
        label(this.lineText(draft), at.x, at.z - 18 * mpp);
      }
      for (const [x, z] of points) dot(x, z, '#00e6ff');
    }
    c.restore();
  }
}
