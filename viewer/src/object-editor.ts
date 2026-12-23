/**
 * The tool "Objects" of the map's "Edit map" menu: chooses a type of the catalogue in the picker, places it with one
 * click in a preset size or with a click on two opposite corners, and changes the object that is picked: drag it to move
 * it, a corner to resize it, the round handle to turn it, or write the numbers. Every change is saved at once
 * (object-layer.ts) and can be undone.
 */
import { t } from './locale.ts';
import { newId } from './map-doc.ts';
import type { MapOverlay, MapTool } from './map-screen.ts';
import { nearestPreset, objectType, optionsOf, type ObjectType } from './object-catalog.ts';
import { cleanName, type PlacedObject, type Size } from './object-doc.ts';
import type { ObjectLayer } from './object-layer.ts';
import { numberInput, writer } from './number-field.ts';
import { ObjectPicker } from './object-picker.ts';
import { cleanHeading, cleanSize, CORNERS, cornersOf, headingTo, onPlot, placeOfPlot, plotBetween, plotOf, pullCorner, toWorld, type Corner, type Plot } from './object-plot.ts';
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
}

/** What the next clicks on the map do: place `type` in `size`, or (without a size) between two corners. */
interface Placing {
  type: ObjectType;
  size?: Size;
  first?: { x: number; z: number };
}

type Drag = { id: string; from: Plot; plot: Plot; x: number; z: number } & ({ kind: 'move' } | { kind: 'turn' } | { kind: 'corner'; corner: Corner });

/** Handles are this big and this far from the object, in pixels. */
const HANDLE = { reach: 11, away: 26 } as const;
/** An object whose shorter side is smaller than this on the screen has no handles, which would cover it: a drag moves it, pixels. */
const SMALL = 4 * HANDLE.reach;
const TWO_CORNERS = 'two';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: Node[]): HTMLElementTagNameMap[K] => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
};
const sizeText = ([w, l]: Size): string => `${w} × ${l} m`;

export class ObjectEditor implements MapOverlay {
  readonly panel = el('div', { className: 'map-panel map-races object-editor', hidden: true });
  redraw?: () => void;
  private readonly host: ObjectEditorHost;
  private readonly picker: ObjectPicker;
  private isOpen = false;
  private placing: Placing | undefined;
  private picked: string | undefined;
  private drag: Drag | undefined;
  /** Where the mouse is on the map, for the outline of what a click would place. */
  private pointer: { x: number; z: number } | undefined;
  /** New objects look as the last one did. */
  private heading = 0;
  /** What the panel was built for (`render`), and what writes the values of now into it. */
  private built = '';
  private fresh: (() => unknown)[] = [];

  constructor(host: ObjectEditorHost) {
    this.host = host;
    this.picker = new ObjectPicker((type) => this.place(type));
    this.panel.addEventListener('keydown', (e) => this.panelKey(e));
  }

  /** The layer changed or was saved. */
  layerChanged(): void {
    if (this.picked && !this.object) this.picked = undefined;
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
    this.isOpen = true;
    this.render();
    this.redraw?.();
    if (this.host.layer.writable) this.picker.focus();
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.placing = this.picked = this.drag = undefined;
    this.render();
    this.redraw?.();
  }

  /** The picked object, if its type is one of the catalogue. */
  private get object(): PlacedObject | undefined {
    return this.picked === undefined ? undefined : this.host.layer.objects.find((o) => o.id === this.picked && objectType(o.type));
  }

  private place(type: ObjectType): void {
    this.placing = { type, size: type.presets[0] };
    this.picked = undefined;
    this.render();
    this.redraw?.();
  }

  private pickObject(id: string | undefined): void {
    this.placing = undefined;
    this.picked = id;
    this.render();
    this.redraw?.();
  }

  private change(change: Partial<PlacedObject>): void {
    if (this.object) this.host.layer.update(this.object.id, change);
  }

  // ---------------------------------------------------------------- the map

  /** What a click at the pointer would place now. */
  private outline(at = this.pointer): Plot | undefined {
    const p = this.placing;
    if (!p || !at) return undefined;
    const limits = p.type.limits;
    if (p.size) return { ...at, heading: this.heading, size: p.size };
    const [w, l] = p.type.presets[0];
    return p.first && limits ? plotBetween(p.first, at, this.heading, limits, l >= w) : undefined;
  }

  click(x: number, z: number): boolean {
    return this.pick(x, z);
  }

  pick(x: number, z: number): boolean {
    if (!this.isOpen) return false;
    this.applyTyped();
    if (!this.host.layer.writable) return true;
    const { placing } = this;
    if (!placing) {
      // the smallest one there first (a bench on a square); a click on the picked one takes the next under it
      const hits = this.host.layer.objects
        .filter((o) => objectType(o.type) && onPlot(plotOf(o, this.host.origin), x, z))
        .sort((a, b) => a.size[0] * a.size[1] - b.size[0] * b.size[1]);
      this.pickObject(hits[(hits.findIndex((o) => o.id === this.picked) + 1) % hits.length]?.id);
      return true;
    }
    if (!placing.size && !placing.first) {
      placing.first = { x, z };
      this.render();
      return true;
    }
    const plot = this.outline({ x, z });
    if (!plot) return true;
    this.heading = plot.heading;
    const o: PlacedObject = { id: newId('o'), kind: 'object', type: placing.type.id, ...placeOfPlot(plot, this.host.origin) };
    this.placing = undefined;
    this.picked = o.id;
    this.host.layer.add(o);
    return true;
  }

  hover(x: number, z: number): boolean {
    if (!this.placing) return false;
    this.pointer = { x, z };
    return true;
  }

  private static hasHandles(p: Plot, mpp: number): boolean {
    return Math.min(...p.size) >= SMALL * mpp;
  }

  private turnHandle(p: Plot, mpp: number): [number, number] {
    return toWorld(p, 0, -p.size[1] / 2 - HANDLE.away * mpp);
  }

  /** Takes what is still being typed in a field of the panel: the map gets the press before the field loses the focus. */
  private applyTyped(): void {
    if (this.panel.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  }

  down(x: number, z: number, _e: PointerEvent, mpp: number): boolean {
    if (this.isOpen) this.applyTyped();
    const o = this.isOpen && !this.placing && this.host.layer.writable ? this.object : undefined;
    if (!o) return false;
    const plot = plotOf(o, this.host.origin);
    const near = ([hx, hz]: readonly [number, number]): boolean => Math.hypot(hx - x, hz - z) < HANDLE.reach * mpp;
    const handles = ObjectEditor.hasHandles(plot, mpp);
    const corner = handles && objectType(o.type)!.limits ? cornersOf(plot).findIndex(near) : -1;
    const kind = handles && near(this.turnHandle(plot, mpp)) ? { kind: 'turn' as const } : corner >= 0 ? { kind: 'corner' as const, corner: CORNERS[corner]! } : onPlot(plot, x, z, handles ? 0 : HANDLE.reach * mpp) ? { kind: 'move' as const } : undefined;
    if (!kind) return false;
    this.drag = { ...kind, id: o.id, from: plot, plot, x, z };
    return true;
  }

  move(x: number, z: number, e: PointerEvent): void {
    const d = this.drag;
    if (!d) return;
    const limits = objectType(this.object?.type ?? '')?.limits;
    if (d.kind === 'move') d.plot = { ...d.from, x: d.from.x + x - d.x, z: d.from.z + z - d.z };
    else if (d.kind === 'turn') d.plot = { ...d.from, heading: headingTo(d.from, x, z, e.shiftKey) };
    else if (limits) d.plot = pullCorner(d.from, d.corner, x, z, limits);
  }

  up(x: number, z: number, _e: PointerEvent, moved: boolean): void {
    const d = this.drag;
    this.drag = undefined;
    // a click, perhaps on something that lies on the picked object
    if (d && !moved) return void this.pick(x, z);
    if (!d || d.id !== this.object?.id) return;
    this.heading = d.plot.heading;
    this.change(placeOfPlot(d.plot, this.host.origin));
  }

  key(e: KeyboardEvent): boolean {
    if (!this.isOpen) return false;
    const { layer } = this.host;
    if (e.ctrlKey || e.metaKey) {
      const letter = shortcutLetter(e);
      if (letter === 'z' && !e.shiftKey) return layer.undo(), true;
      if (letter === 'y' || (letter === 'z' && e.shiftKey)) return layer.redo(), true;
      return false;
    }
    if (e.altKey) return false;
    if (e.code === 'Escape') {
      // the first corner, what is being placed, the picked object, then the panel
      if (this.placing?.first) delete this.placing.first;
      else if (this.placing || this.picked) return this.pickObject(undefined), true;
      else return this.close(), true;
      return this.render(), true;
    }
    if (e.code === 'Delete' || e.code === 'Backspace') return this.askDelete(), true;
    return false;
  }

  private askDelete(): void {
    const o = this.object;
    if (!o || !this.host.layer.writable) return;
    this.host.confirm(t('edit.object.askDelete', { object: this.nameOf(o) }), () => this.host.layer.remove(o.id));
  }

  // ---------------------------------------------------------------- the panel

  private nameOf(o: PlacedObject): string {
    return o.name || t(objectType(o.type)!.name);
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
    const { object, placing } = this;
    this.picker.mark(placing?.type);
    const built = !this.isOpen ? '' : JSON.stringify([layer.state, object?.id, object?.type, placing && [placing.type.id, placing.size, !!placing.first]]);
    if (built === this.built) return this.fresh.forEach((write) => write());
    this.built = built;
    this.fresh = [];
    if (!this.isOpen) return void this.panel.replaceChildren();
    const parts: HTMLElement[] = [titleRow(t('edit.object.open'), closeButton(t('edit.object.close'), () => this.close()))];
    const note = (text: string): HTMLElement => el('small', { textContent: text });
    if (layer.state === 'unreadable') parts.push(note(t('edit.object.unreadable')));
    else if (layer.state === 'conflict') parts.push(note(t('edit.object.conflict')));
    else {
      parts.push(note(this.hint(object)));
      if (object) parts.push(...this.objectParts(objectType(object.type)!));
      else parts.push(this.picker.root, ...(placing ? [this.sizeChoice(placing)] : []));
      const step = (label: string, able: () => boolean, run: () => void): HTMLButtonElement => {
        const b = el('button', { type: 'button', textContent: label });
        b.addEventListener('click', run);
        this.fresh.push(() => (b.disabled = !able()));
        return b;
      };
      parts.push(el('div', { className: 'map-buttons' }, step(t('edit.object.undo'), () => layer.canUndo, () => layer.undo()), step(t('edit.object.redo'), () => layer.canRedo, () => layer.redo())), note(t('edit.object.onlyLook')));
    }
    const focused = this.panel.contains(document.activeElement) ? (document.activeElement as HTMLElement) : undefined;
    this.panel.replaceChildren(...parts);
    this.fresh.forEach((write) => write());
    // (the search field moved with the panel)
    if (focused && this.panel.contains(focused)) focused.focus();
  }

  private hint(object: PlacedObject | undefined): string {
    if (object) return t(objectType(object.type)!.limits ? 'edit.object.hint.edit' : 'edit.object.hint.editFixed');
    if (!this.placing) return t('edit.object.hint.choose');
    if (this.placing.size) return t('edit.object.hint.place');
    return t(this.placing.first ? 'edit.object.hint.secondCorner' : 'edit.object.hint.firstCorner');
  }

  private row(label: string, field: HTMLInputElement | HTMLSelectElement): HTMLElement {
    return el('label', {}, el('span', { textContent: label }), field);
  }

  /** The size of what is being placed: a preset, or two corners on the map. */
  private sizeChoice(placing: Placing): HTMLElement {
    const select = el('select');
    const { presets, limits } = placing.type;
    presets.forEach((s, i) => select.add(new Option(sizeText(s), String(i), false, s === placing.size)));
    if (limits) select.add(new Option(t('edit.object.twoCorners'), TWO_CORNERS, false, !placing.size));
    select.addEventListener('change', () => {
      const size = presets[Number(select.value)];
      this.placing = { type: placing.type, ...(size ? { size } : {}) };
      this.render();
      this.redraw?.();
    });
    return this.row(t('edit.object.size'), select);
  }

  /** The picked object: its name and actions, its numbers and its options. */
  private objectParts(type: ObjectType): HTMLElement[] {
    const { limits } = type;
    const icon = iconSvg(type.icon);
    /** Calls `write` now and after each change, with the object as it is then. */
    const follow = (write: (o: PlacedObject) => void): void => {
      this.fresh.push(() => {
        const o = this.object;
        if (o) write(o);
      });
    };
    const reset = iconButton('resetSize', '', () => this.object && this.change({ size: nearestPreset(type, this.object.size) }));
    follow((o) => {
      const standard = nearestPreset(type, o.size);
      reset.disabled = standard[0] === o.size[0] && standard[1] === o.size[1];
      reset.title = t('edit.object.resetSize', { size: sizeText(standard) });
      reset.setAttribute('aria-label', reset.title);
    });
    const name = el('input', { type: 'text', maxLength: 80, autocomplete: 'off' });
    const writeName = writer(name);
    name.addEventListener('change', () => this.change({ name: cleanName(name.value) }));
    follow((o) => writeName(o.name ?? ''));
    const number = (label: string, step: number, range: readonly [number, number], read: (o: PlacedObject) => number, apply: (v: number, o: PlacedObject) => void): HTMLElement => {
      const { input, show } = numberInput({ min: range[0], max: range[1], step }, (v) => {
        if (this.object) apply(v, this.object);
        // (what cannot be is written back as what it became)
        this.render();
      });
      follow((o) => show(read(o)));
      return this.row(label, input);
    };
    return [
      el('div', { className: 'object-row' }, ...(icon ? [icon] : []), el('strong', { textContent: t(type.name) }), reset, iconButton('delete', t('edit.object.delete'), () => this.askDelete())),
      this.row(t('edit.object.name'), name),
      ...(limits
        ? [
            number(t('edit.object.width'), 0.1, limits.width, (o) => o.size[0], (v, o) => this.change({ size: cleanSize([v, o.size[1]], limits) })),
            number(t('edit.object.length'), 0.1, limits.length, (o) => o.size[1], (v, o) => this.change({ size: cleanSize([o.size[0], v], limits) })),
          ]
        : []),
      number(t('edit.object.heading'), 1, [-360, 360], (o) => o.heading, (v) => {
        this.heading = cleanHeading(v);
        this.change({ heading: this.heading });
      }),
      ...type.options.map((option) => {
        const box = el('input', { type: 'checkbox' });
        box.addEventListener('change', () => this.object && this.change({ options: { ...this.object.options, [option.id]: box.checked } }));
        follow((o) => (box.checked = optionsOf(type, o.options)[option.id] === true));
        return this.row(t(option.name), box);
      }),
    ];
  }

  // ---------------------------------------------------------------- drawing

  draw(c: CanvasRenderingContext2D, sx: (x: number) => number, sy: (z: number) => number, k: number, mpp: number): void {
    if (!this.isOpen) return;
    c.save();
    c.lineJoin = 'round';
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
    const label = (p: Plot): void => {
      const [x, y] = [sx(p.x), sy(p.z)];
      c.font = `600 ${13 * k}px system-ui, sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.lineWidth = 3.5 * k;
      c.strokeStyle = 'rgba(10, 14, 18, 0.85)';
      c.strokeText(sizeText(p.size), x, y);
      c.fillStyle = '#ffffff';
      c.fillText(sizeText(p.size), x, y);
    };
    const dot = (x: number, z: number, colour: string): void => {
      c.beginPath();
      c.arc(sx(x), sy(z), 6 * k, 0, 2 * Math.PI);
      c.fillStyle = colour;
      c.fill();
      c.lineWidth = 1.5 * k;
      c.strokeStyle = '#142330';
      c.stroke();
    };
    const picked = this.object;
    for (const o of this.host.layer.objects) if (o !== picked && objectType(o.type)) box(plotOf(o, this.host.origin), '#ffffff', 1.5);
    if (picked) {
      const plot = this.drag?.plot ?? plotOf(picked, this.host.origin);
      box(plot, '#00e6ff', 2.5);
      if (ObjectEditor.hasHandles(plot, mpp)) {
        const [hx, hz] = this.turnHandle(plot, mpp);
        const [fx, fz] = toWorld(plot, 0, -plot.size[1] / 2);
        c.beginPath();
        c.moveTo(sx(fx), sy(fz));
        c.lineTo(sx(hx), sy(hz));
        c.stroke();
        dot(hx, hz, '#ffd23f');
        if (objectType(picked.type)!.limits) for (const [x, z] of cornersOf(plot)) dot(x, z, '#00e6ff');
      }
      label(plot);
    }
    const next = this.outline();
    if (next) {
      box(next, '#00e6ff', 2);
      label(next);
    }
    if (this.placing?.first) dot(this.placing.first.x, this.placing.first.z, '#00e6ff');
    c.restore();
  }
}
