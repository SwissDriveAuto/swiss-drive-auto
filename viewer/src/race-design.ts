/**
 * The race designer in the 3D world (F2, or "Edit in 3D" on the map), while
 * walking, flying or driving: all gates and ramps of the edited race are
 * shown; "add here" puts a checkpoint where and how one stands (in the car:
 * exactly where and how the car stands; on foot on a road: on the road,
 * facing along it); the selection is moved here, nudged, turned, made
 * narrower or wider with keys, the pad or the number fields of a small panel;
 * a test drive starts from any checkpoint. Its keys and pad buttons win
 * while it is on (bindings.ts, group `design`); Ctrl+Z / Ctrl+Y undo and redo.
 *
 * Selecting and deleting: a click selects the gate, ramp, tree or building
 * under the mouse (with the mouse locked: in the middle of the view). Delete
 * (the key, holding the pad's L3, or the button) acts on what was selected last: a
 * clicked tree or building, else a gate or ramp clicked or chosen with the
 * select keys; with nothing chosen it picks what is in the middle of the view
 * (the pad's way), else the race's selection. It always asks first: Delete
 * again confirms (a tree goes in the races, every race), the "everywhere"
 * action (F8, pad: hold R3) takes a tree from the map. The
 * pad's short L3 click keeps running and fast flight.
 */
import type { ActionId } from './bindings.ts';
import { pickNearest, rampBox, rayBox, rayGate, type XYZ } from './design-pick.ts';
import { button, el, estimateBox, heading, numberField, orderField, toneField, yawOfHeading } from './race-map.ts';
import { editorUndoInField, sameSelection, selectionLabel, type Selection } from './race-editor.ts';
import { LIMITS, type Pose } from './race-model.ts';
import type { Races } from './races.ts';
import { BOOST_DEFAULTS, RAMP_LIMITS, type BoostMode } from './ramp.ts';

export interface Designer3dHost {
  races: Races;
  /** The element the designer's panel is added to (the game's container). */
  parent: HTMLElement;
  /** Where the player stands (or the car), its heading and the view's heading, and whether driving. */
  pose(): { x: number; z: number; yaw: number; viewYaw: number; driving: boolean };
  /** The road under (x, z), facing along it the way closest to `yaw`; undefined off the roads. */
  snap(x: number, z: number, yaw: number): Pose | undefined;
  note(text: string): void;
  keys(id: ActionId): string;
  testDrive(from?: number): void;
  /** The map, to choose a race. */
  openMap(): void;
  /** The eye and the unit direction through a point of the screen (CSS pixels of the window), else through the middle of the view. */
  ray(at?: { x: number; y: number }): { origin: XYZ; dir: XYZ };
  /** The ground height at (x, z), if loaded. */
  groundAt(x: number, z: number): number | undefined;
  /** The world's buildings and trees, to remove (removal-tool.ts; world packages only). */
  objects?: WorldObjects;
}

/** Selecting and removing the world's buildings and trees in 3D (removal-tool.ts). */
export interface WorldObjects {
  /** The building or tree the ray hits first, within range: its distance, and selecting it. */
  peek(origin: XYZ, dir: XYZ): { distance: number; select(): void } | undefined;
  /** The object selected in 3D, if any. */
  readonly selected3d: { kind: 'building' | 'tree'; label: string } | undefined;
  /** Delete: asks about the selected object, or, when asked, removes it (a tree in the races, a building from the map). */
  removeSelected(): void;
  /** Removes the tree asked about from the map; false when no tree is asked about. */
  removeEverywhere(): boolean;
  /** Forgets the selected object. */
  cancel(): void;
  /** Its part of the designer's panel, if any. */
  designPanel(): HTMLElement | undefined;
}

const STEP = 0.5;
const TURN = (5 * Math.PI) / 180;
/** A ramp added "here" stands this far ahead, m (not under the car). */
const RAMP_AHEAD = 4;
/** A delete question waits this long for Delete again, s. */
const DELETE_CONFIRM_S = 8;
/** Gates and ramps are picked within this distance, m. */
const PICK_ITEM = 400;

export class Designer3d {
  readonly panel: HTMLElement;
  private readonly host: Designer3dHost;
  /** The gate or ramp asked about ("Delete … ? Delete again"), and when. */
  private confirming: { sel: Selection; at: number } | undefined;
  private confirmTimer: ReturnType<typeof setTimeout> | undefined;
  /** The race's selection was chosen (a click, the select keys, a new item): Delete acts on it, not on the middle of the view. */
  private raceChosen = false;
  /** Aborted by `dispose`: removes the window listener. */
  private readonly listening = new AbortController();

  constructor(host: Designer3dHost) {
    this.host = host;
    this.panel = el('div', { id: 'race-design', className: 'panel', hidden: true });
    host.parent.appendChild(this.panel);
    host.races.subscribe(() => this.render());
    window.addEventListener('keydown', (e) => {
      if (!this.on || !(e.ctrlKey || e.metaKey) || (e.target instanceof HTMLInputElement && !editorUndoInField(e))) return;
      const ed = host.races.editor;
      if (!ed) return;
      if (e.code === 'KeyZ' && !e.shiftKey) ed.undo();
      else if (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey)) ed.redo();
      else return;
      e.preventDefault();
    }, { signal: this.listening.signal });
  }

  /** Stops the undo / redo keys and the delete question's timer, and takes the panel off the page. */
  dispose(): void {
    this.listening.abort();
    clearTimeout(this.confirmTimer);
    this.panel.remove();
  }

  get on(): boolean {
    return this.host.races.design3d && !!this.host.races.editor;
  }

  /** Turns the designer on or off; on needs a race being edited (else the one whose start is nearest, within 500 m). */
  async toggle(on = !this.on): Promise<void> {
    const races = this.host.races;
    if (on && !races.editor) {
      const p = this.host.pose();
      const near = races
        .list()
        .filter((r) => r.start && Math.hypot(r.start.x - p.x, r.start.z - p.z) < 500)
        .sort((a, b) => Math.hypot(a.start!.x - p.x, a.start!.z - p.z) - Math.hypot(b.start!.x - p.x, b.start!.z - p.z))[0];
      if (!near) {
        this.host.note('No race to edit here: open the map (M), make or choose a race under Races, then Edit in 3D');
        return;
      }
      await races.edit(near.id);
    }
    races.design3d = on && !!races.editor;
    if (!races.design3d) this.forget();
    this.render();
    if (races.design3d) this.host.note(`Race designer: ${this.host.keys('design-add')} adds a checkpoint here, ${this.host.keys('design-prev')} ${this.host.keys('design-next')} select, ${this.host.keys('design-narrower')} ${this.host.keys('design-wider')} width, ${this.host.keys('design-save')} saves, ${this.host.keys('design')} ends`);
  }

  /** Handles a designer action; false when it is not one or the designer is off. */
  action(a: ActionId): boolean {
    if (!a.startsWith('design-')) return false;
    const e = this.host.races.editor;
    if (!this.on || !e) {
      this.host.note(`The race designer is off (${this.host.keys('design')} turns it on)`);
      return true;
    }
    const p = this.host.pose();
    const here = (): Pose => (p.driving ? { x: p.x, z: p.z, yaw: p.yaw } : (this.host.snap(p.x, p.z, p.yaw) ?? { x: p.x, z: p.z, yaw: p.yaw }));
    const sel = e.selection;
    if (a !== 'design-delete' && a !== 'design-remove-map') this.disarm();
    if (['design-add', 'design-add-ramp', 'design-prev', 'design-next', 'design-nearest'].includes(a)) {
      this.host.objects?.cancel();
      this.raceChosen = true;
    }
    switch (a) {
      case 'design-add': {
        e.addCheckpointHere(here());
        this.host.note(`${selectionLabel(e.selection)} added (${e.widthOf()} m)`);
        break;
      }
      case 'design-add-ramp': {
        const h = here();
        e.addRamp({ x: h.x - Math.sin(h.yaw) * RAMP_AHEAD, z: h.z - Math.cos(h.yaw) * RAMP_AHEAD, yaw: h.yaw });
        this.host.note(`${selectionLabel(e.selection)} added ${RAMP_AHEAD} m ahead`);
        break;
      }
      case 'design-prev':
      case 'design-next':
        e.step(a === 'design-prev' ? -1 : 1);
        break;
      case 'design-nearest':
        e.select(this.nearest(p.x, p.z));
        break;
      case 'design-narrower':
      case 'design-wider':
        e.widen(a === 'design-wider' ? STEP : -STEP);
        if (sel) this.host.note(`${selectionLabel(sel)}: ${e.widthOf()} m`);
        break;
      case 'design-default-width':
        e.useDefaultWidth();
        break;
      case 'design-move-here':
        if (sel) e.move(here().x, here().z, here().yaw);
        break;
      case 'design-nudge-forward':
      case 'design-nudge-back':
      case 'design-nudge-left':
      case 'design-nudge-right': {
        // relative to the view: forward (−sin, −cos), right (cos, −sin)
        const v = p.viewYaw;
        const [f, r] = a === 'design-nudge-forward' ? [1, 0] : a === 'design-nudge-back' ? [-1, 0] : a === 'design-nudge-left' ? [0, -1] : [0, 1];
        e.nudge((-Math.sin(v) * f + Math.cos(v) * r) * STEP, (-Math.cos(v) * f - Math.sin(v) * r) * STEP);
        break;
      }
      case 'design-turn-left':
      case 'design-turn-right':
        e.nudge(0, 0, a === 'design-turn-left' ? TURN : -TURN);
        break;
      case 'design-delete':
        this.delete();
        break;
      case 'design-save':
        void this.host.races.save();
        break;
      case 'design-test':
        this.host.testDrive(sel?.kind === 'checkpoint' ? sel.index : sel?.kind === 'finish' ? e.race.checkpoints.length : undefined);
        break;
      case 'design-remove-map':
        // without removals in this game the key does nothing
        if (this.host.objects && !this.host.objects.removeEverywhere()) this.host.note(`${this.host.keys('design-remove-map')} removes a tree everywhere once it is asked about: select the tree (click it, or aim at it), press ${this.host.keys('design-delete')}, then ${this.host.keys('design-remove-map')}`);
        break;
      default:
        return false;
    }
    return true;
  }

  /**
   * A click in the world: selects the gate, ramp, tree or building under the
   * mouse (at `at`, CSS pixels), or in the middle of the view; false when the
   * designer is off.
   */
  click(at?: { x: number; y: number }): boolean {
    if (!this.on) return false;
    this.disarm();
    const hit = this.pointAt(at);
    if (hit) this.host.note(`${hit} selected: ${this.host.keys('design-delete')} or the Delete button deletes it`);
    else this.host.note('Nothing to select there: click a gate, a ramp, a tree or a building');
    this.render();
    return true;
  }

  /** Selects what the ray through `at` (else the middle of the view) hits first; its label, undefined when nothing. */
  private pointAt(at?: { x: number; y: number }): string | undefined {
    const e = this.host.races.editor;
    if (!e) return undefined;
    const { origin, dir } = this.host.ray(at);
    const items = e.items().flatMap((sel) => {
      const p = e.pose(sel);
      if (!p) return [];
      const ground = this.host.groundAt(p.x, p.z) ?? origin.y - 1.7;
      const ramp = sel.kind === 'ramp' ? rampBox(e.race.ramps[sel.index]!, ground) : undefined;
      const width = e.widthOf(sel) ?? e.race.gateWidth;
      return [{ item: sel, hit: (o: XYZ, d: XYZ) => (ramp ? rayBox(o, d, ramp) : rayGate(o, d, p, width, ground)) }];
    });
    const item = pickNearest(origin, dir, items, PICK_ITEM);
    const obj = this.host.objects?.peek(origin, dir);
    if (obj && (!item || obj.distance < item.distance)) {
      obj.select();
      this.raceChosen = false;
      return this.host.objects?.selected3d?.label ?? 'Object';
    }
    this.host.objects?.cancel();
    if (!item) return undefined;
    e.select(item.item);
    this.raceChosen = true;
    return selectionLabel(item.item);
  }

  /** Delete: asks about the selected object or gate, or (asked) deletes it. */
  private delete(): void {
    const e = this.host.races.editor;
    if (!e) return;
    const objects = this.host.objects;
    const k = this.host.keys('design-delete');
    const c = this.confirming;
    if (c && performance.now() / 1000 - c.at <= DELETE_CONFIRM_S && sameSelection(c.sel, e.selection)) {
      this.disarm();
      e.remove(c.sel);
      this.raceChosen = false;
      this.host.note(`${selectionLabel(c.sel)} deleted (Ctrl+Z brings it back)`);
      return;
    }
    this.disarm();
    if (!objects?.selected3d && !this.raceChosen) this.pointAt();
    if (objects?.selected3d) return objects.removeSelected();
    const sel = e.selection;
    if (!sel) return this.host.note('Nothing selected: click a gate, a ramp, a tree or a building (or aim at it), then Delete');
    this.confirming = { sel, at: performance.now() / 1000 };
    this.confirmTimer = setTimeout(() => {
      this.confirming = undefined;
      this.render();
    }, DELETE_CONFIRM_S * 1000);
    this.host.note(`Delete ${selectionLabel(sel)}? Press ${k} again (or Delete in the panel)`);
    this.render();
  }

  private disarm(): void {
    clearTimeout(this.confirmTimer);
    if (!this.confirming) return;
    this.confirming = undefined;
    this.render();
  }

  /** Forgets the selection's focus, a pending question and the selected object (the designer closes). */
  private forget(): void {
    this.disarm();
    this.raceChosen = false;
    this.host.objects?.cancel();
  }

  /** The gate or ramp nearest (x, z). */
  private nearest(x: number, z: number): Selection | undefined {
    const e = this.host.races.editor;
    if (!e) return undefined;
    let best: Selection | undefined;
    let bestD = Infinity;
    for (const s of e.items()) {
      const p = e.pose(s)!;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  }

  render(): void {
    const e = this.host.races.editor;
    this.panel.hidden = !this.on || !e;
    if (this.panel.hidden || !e) return;
    const r = e.race;
    const s = e.selection;
    const p = e.pose(s);
    const k = (id: ActionId) => this.host.keys(id);
    const parts: (Node | string)[] = [el('div', { className: 'race-head' }, el('strong', { textContent: `Race designer: ${r.name}${e.dirty ? ' *' : ''}` })), el('div', { className: 'race-title', textContent: `${selectionLabel(s)} · ${r.checkpoints.length} checkpoints · ${r.ramps.length} ramps` }), el('small', { textContent: `${k('design-add')} adds ${e.insertText}` })];
    const est = estimateBox(this.host.races, r);
    if (est) parts.splice(1, 0, est);
    if (s && p) {
      const w = e.widthOf(s);
      if (w !== undefined && s.kind !== 'ramp') {
        parts.push(numberField('Width', w, { ...LIMITS.gateWidth, step: STEP, unit: 'm' }, (v) => e.setWidth(v)));
        if (s.kind !== 'start') parts.push(button('Use race default', `Back to the race default (${r.gateWidth} m) (${k('design-default-width')})`, () => e.useDefaultWidth()));
      }
      parts.push(numberField('Heading', heading(p.yaw), { min: 0, max: 359, step: 5, unit: '°' }, (v) => e.rotate(yawOfHeading(v))));
      if (s.kind === 'checkpoint') parts.push(orderField(e, s.index), toneField(e, s.index));
      if (s.kind === 'ramp') {
        const ramp = r.ramps[s.index]!;
        parts.push(numberField('Length', ramp.length, { ...RAMP_LIMITS.length, step: 0.5, unit: 'm' }, (v) => e.setRamp(s.index, { length: v })));
        parts.push(numberField('Width', ramp.width, { ...RAMP_LIMITS.width, step: 0.5, unit: 'm' }, (v) => e.setRamp(s.index, { width: v })));
        parts.push(numberField('Steepness', ramp.angle, { ...RAMP_LIMITS.angle, step: 0.5, unit: '° (higher is steeper; 0 is a flat boost pad)' }, (v) => e.setRamp(s.index, { angle: v })));
        const mode = el('select', { className: 'race-select' }, ...(['off', 'percent', 'target', 'add'] as BoostMode[]).map((m) => el('option', { value: m, textContent: { off: 'No boost', percent: 'Boost: % more', target: 'Boost: to a speed', add: 'Boost: add a speed' }[m], selected: ramp.boost.mode === m })));
        mode.addEventListener('change', () => {
          const m = mode.value as BoostMode;
          e.setRamp(s.index, { boost: { mode: m, value: m === 'off' ? ramp.boost.value : BOOST_DEFAULTS[m] } });
        });
        parts.push(mode);
        if (ramp.boost.mode !== 'off') parts.push(numberField('Boost', ramp.boost.value, { ...RAMP_LIMITS.boost[ramp.boost.mode], step: 5, unit: ramp.boost.mode === 'percent' ? '%' : 'km/h' }, (v) => e.setRamp(s.index, { boost: { mode: ramp.boost.mode, value: v } })));
      }
    }
    const obj = this.host.objects?.selected3d;
    const c = this.confirming;
    const deleteText = obj ? `Delete ${obj.kind}` : s ? `Delete ${selectionLabel(s).toLowerCase()}` : 'Delete';
    const deleteTip = obj ? `Remove ${obj.label} (${k('design-delete')}; it asks first)` : `Delete ${selectionLabel(s).toLowerCase()} from the race (${k('design-delete')}; it asks first)`;
    parts.push(
      el(
        'div',
        { className: 'map-buttons' },
        button('Add here', `A checkpoint where you stand (${k('design-add')})`, () => this.action('design-add')),
        button('Add ramp', `A ramp ahead (${k('design-add-ramp')})`, () => this.action('design-add-ramp')),
        button('Move here', `The selection to where you stand (${k('design-move-here')})`, () => this.action('design-move-here'), !s),
        button(deleteText, deleteTip, () => this.action('design-delete'), !s && !obj),
        button('Undo', 'Ctrl+Z', () => e.undo(), !e.canUndo),
        button('Redo', 'Ctrl+Y', () => e.redo(), !e.canRedo),
        button(e.dirty ? 'Save *' : 'Saved', `Save (${k('design-save')})`, () => void this.host.races.save(), !e.dirty),
        button('Test drive', `From a little before the selected checkpoint or finish, else from the start (${k('design-test')})`, () => this.action('design-test')),
        button('Map', 'The map with the race designer', () => this.host.openMap()),
        button('Close', `Designer off (${k('design')})`, () => void this.toggle(false)),
      ),
    );
    if (c && !obj)
      parts.push(
        el(
          'div',
          { className: 'race-selection removal-ask' },
          el('div', { className: 'race-title', textContent: `Delete ${selectionLabel(c.sel).toLowerCase()} from the race?` }),
          el('small', { textContent: `${k('design-delete')} again or Delete confirms; Ctrl+Z brings it back.` }),
          el('div', { className: 'map-buttons' }, button('Delete', `Delete ${selectionLabel(c.sel).toLowerCase()}`, () => this.action('design-delete')), button('Cancel', 'Keep it', () => this.disarm())),
        ),
      );
    const removal = this.host.objects?.designPanel();
    if (removal) parts.push(removal);
    const objects = !!this.host.objects;
    parts.push(el('small', { className: 'race-keys', textContent: `Click a gate${objects ? ', ramp, tree or building' : ' or ramp'} to select it · ${k('design-delete')} delete the selection (asks${objects ? `; a tree: ${k('design-remove-map')} everywhere` : ''}) · ${k('design-add')} add · ${k('design-add-ramp')} ramp · ${k('design-prev')} ${k('design-next')} select (${k('design-nearest')} nearest) · ${k('design-narrower')} ${k('design-wider')} width · ${k('design-default-width')} default · ${k('design-move-here')} move here · ${k('design-nudge-forward')} ${k('design-nudge-back')} ${k('design-nudge-left')} ${k('design-nudge-right')} nudge · ${k('design-turn-left')} ${k('design-turn-right')} turn · ${k('design-save')} save · ${k('design-test')} test. Pad: R3 add, d-pad ← → select, ↑ ↓ width, hold L3 delete what you aim at (asks; hold L3 again confirms${objects ? ', hold R3: a tree everywhere' : ''}), L3 click fast flight, View save.` }));
    this.panel.replaceChildren(...parts);
  }
}
