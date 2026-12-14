/**
 * The race designer in the 3D world (F2, or "Edit in 3D" on the map), while
 * walking, flying or driving: all gates and ramps of the edited race are
 * shown; "add here" puts a checkpoint where and how one stands (in the car:
 * exactly where and how the car stands; on foot on a road: on the road,
 * facing along it); the selection is moved here, nudged, turned, made
 * narrower or wider with keys, the pad or the number fields of a small panel;
 * a test drive starts from any checkpoint. Its keys and pad buttons win
 * while it is on (bindings.ts, group `design`); Ctrl+Z / Ctrl+Y undo and redo.
 */
import type { ActionId } from './bindings.ts';
import { button, el, heading, numberField, orderField, yawOfHeading } from './race-map.ts';
import { selectionLabel, type Selection } from './race-editor.ts';
import { LIMITS, type Pose } from './race-model.ts';
import type { Races } from './races.ts';
import { BOOST_DEFAULTS, RAMP_LIMITS, type BoostMode } from './ramp.ts';

export interface Designer3dHost {
  races: Races;
  /** Where the player stands (or the car), its heading and the view's heading, and whether driving. */
  pose(): { x: number; z: number; yaw: number; viewYaw: number; driving: boolean };
  /** The road under (x, z), facing along it the way closest to `yaw`; undefined off the roads. */
  snap(x: number, z: number, yaw: number): Pose | undefined;
  note(text: string): void;
  keys(id: ActionId): string;
  testDrive(from?: number): void;
  /** The map, to choose a race. */
  openMap(): void;
  /** Removing the building or tree in the middle of the view (removal-tool.ts); `map`: a tree from the map. */
  remove?(map: boolean): void;
  /** The removal part of the panel, if any. */
  removalPanel?(): HTMLElement | undefined;
}

const STEP = 0.5;
const TURN = (5 * Math.PI) / 180;
/** A ramp added "here" stands this far ahead, m (not under the car). */
const RAMP_AHEAD = 4;
const DELETE_CONFIRM_S = 3;

export class Designer3d {
  readonly panel: HTMLElement;
  private readonly host: Designer3dHost;
  private deleteArmed = 0;

  constructor(host: Designer3dHost) {
    this.host = host;
    this.panel = el('div', { id: 'race-design', className: 'panel', hidden: true });
    document.body.appendChild(this.panel);
    host.races.subscribe(() => this.render());
    window.addEventListener('keydown', (e) => {
      if (!this.on || !(e.ctrlKey || e.metaKey) || e.target instanceof HTMLInputElement) return;
      const ed = host.races.editor;
      if (!ed) return;
      if (e.code === 'KeyZ' && !e.shiftKey) ed.undo();
      else if (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey)) ed.redo();
      else return;
      e.preventDefault();
    });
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
      case 'design-delete': {
        if (!sel) break;
        const now = performance.now() / 1000;
        if (now - this.deleteArmed > DELETE_CONFIRM_S) {
          this.deleteArmed = now;
          this.host.note(`Delete ${selectionLabel(sel)}? Press ${this.host.keys('design-delete')} again`);
          break;
        }
        this.deleteArmed = 0;
        e.remove();
        this.host.note(`${selectionLabel(sel)} deleted`);
        break;
      }
      case 'design-save':
        void this.host.races.save();
        break;
      case 'design-test':
        this.host.testDrive(sel?.kind === 'checkpoint' ? sel.index : sel?.kind === 'finish' ? e.race.checkpoints.length : undefined);
        break;
      case 'design-remove':
      case 'design-remove-map':
        this.host.remove?.(a === 'design-remove-map');
        break;
      default:
        return false;
    }
    return true;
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
    if (s && p) {
      const w = e.widthOf(s);
      if (w !== undefined && s.kind !== 'ramp') {
        parts.push(numberField('Width', w, { ...LIMITS.gateWidth, step: STEP, unit: 'm' }, (v) => e.setWidth(v)));
        if (s.kind !== 'start') parts.push(button('Use race default', `Back to the race default (${r.gateWidth} m) (${k('design-default-width')})`, () => e.useDefaultWidth()));
      }
      parts.push(numberField('Heading', heading(p.yaw), { min: 0, max: 359, step: 5, unit: '°' }, (v) => e.rotate(yawOfHeading(v))));
      if (s.kind === 'checkpoint') parts.push(orderField(e, s.index));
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
    parts.push(
      el(
        'div',
        { className: 'map-buttons' },
        button('Add here', `A checkpoint where you stand (${k('design-add')})`, () => this.action('design-add')),
        button('Add ramp', `A ramp ahead (${k('design-add-ramp')})`, () => this.action('design-add-ramp')),
        button('Move here', `The selection to where you stand (${k('design-move-here')})`, () => this.action('design-move-here'), !s),
        button('Delete', `Delete the selection (${k('design-delete')}, twice)`, () => this.action('design-delete'), !s),
        button('Undo', 'Ctrl+Z', () => e.undo(), !e.canUndo),
        button('Redo', 'Ctrl+Y', () => e.redo(), !e.canRedo),
        button(e.dirty ? 'Save *' : 'Saved', `Save (${k('design-save')})`, () => void this.host.races.save(), !e.dirty),
        button('Test drive', `From a little before the selected checkpoint or finish, else from the start (${k('design-test')})`, () => this.action('design-test')),
        button('Map', 'The map with the race designer', () => this.host.openMap()),
        button('Close', `Designer off (${k('design')})`, () => void this.toggle(false)),
      ),
    );
    const removal = this.host.removalPanel?.();
    if (removal) parts.push(removal);
    parts.push(el('small', { className: 'race-keys', textContent: `${k('design-remove')} remove building or tree (${k('design-remove-map')} tree from the map) · ${k('design-add')} add · ${k('design-add-ramp')} ramp · ${k('design-prev')} ${k('design-next')} select (${k('design-nearest')} nearest) · ${k('design-narrower')} ${k('design-wider')} width · ${k('design-default-width')} default · ${k('design-move-here')} move here · ${k('design-nudge-forward')} ${k('design-nudge-back')} ${k('design-nudge-left')} ${k('design-nudge-right')} nudge · ${k('design-turn-left')} ${k('design-turn-right')} turn · ${k('design-delete')} delete · ${k('design-save')} save · ${k('design-test')} test. Pad: R3 add, d-pad ← → select, ↑ ↓ width, L3 delete (twice), View save.` }));
    this.panel.replaceChildren(...parts);
  }
}
