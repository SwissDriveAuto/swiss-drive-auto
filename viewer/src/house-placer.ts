/**
 * Placing something by hand, over walking and flying: the player's house (the
 * tool of the map's "Edit map" menu), or an object of the player's own
 * (try-object.ts), which only stands on the ground. The mouse, the keys and the gamepad (bindings.ts,
 * group `place`) move, turn and raise the house in small steps; a panel at the
 * right names them, with the fields for the direction and the height. Nothing
 * is kept before Save: closing the tool puts the house back. The place itself
 * and its history are in house-place.ts, the house in the scene is the game's
 * (`HousePlacerHost.show`).
 */
import type { ActionId } from './bindings.ts';
import type { PlaceIntent } from './gamepad.ts';
import { broughtTo, distanceBetween, FINE_STEPS, grounded, HoldSteps, moved, OFFSET_LIMIT, PlaceHistory, raised, samePlace, STEPS, turned, type HousePlace } from './house-place.ts';
import { t } from './locale.ts';
import { button, el, numberField } from './race-map.ts';
import { shortcutLetter } from './race-editor.ts';
import { closeButton, titleRow } from './ui-buttons.ts';

export interface HousePlacerHost {
  /** The element the panel is added to (the game's container), and the one with the 3D view. */
  parent: HTMLElement;
  view: HTMLElement;
  /** What is placed: its texts are `edit.<kind>.…`. An own object stands on the ground: it is not raised. */
  kind: 'house' | 'own';
  title: string;
  /** Keeps a place; rejects when it could not. */
  save(place: HousePlace): Promise<void>;
  /** The place that the house's package gives it. */
  own?: HousePlace;
  /** Shows the house at a place at once; `settle` once it stands still (walls, trees). */
  show(place: HousePlace): void;
  settle(): void;
  /** The heading of the view (0 north), how far it looks down (radians), and the metres that one pixel covers at 1 m. */
  camera(): { yaw: number; pitch: number; pixel: number };
  /** The distance to the house under a point of the window (CSS pixels), if it is there. */
  hit(x: number, y: number): number | undefined;
  /** A point (LV95) in front of the player, clear of the house's size; turns the view to it. */
  ahead(): { e: number; n: number };
  /** The keys and the pad held now. */
  held(): PlaceIntent;
  keys(id: ActionId): string;
  pad(id: ActionId): string;
  padActive(): boolean;
  /** Whether something (the map, a page, a dialog) is over the view and takes the keys. */
  covered(): boolean;
  confirm(question: string, onYes: () => void): void;
  note(text: string): void;
  /** The tool was closed. */
  closed?(): void;
}

/** The house stands still this long before the walls and the trees follow, ms. */
const SETTLE_MS = 250;
/** Turns of the wheel closer together than this are undone together, ms. */
const WHEEL_GESTURE_MS = 600;
const away = (a: HousePlace, b: HousePlace): string => {
  const metres = distanceBetween(a, b);
  return metres.toFixed(metres < 100 ? 1 : 0);
};
const message = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export class HousePlacer {
  readonly panel: HTMLElement;
  on = false;
  private readonly host: HousePlacerHost;
  private readonly history: PlaceHistory;
  private readonly steps = { forward: new HoldSteps(), side: new HoldSteps(), turn: new HoldSteps(), raise: new HoldSteps() };
  /** The held keys now, as one gesture of the history. */
  private holding: object | undefined;
  private drag: { id: number; raise: boolean; x: number; y: number; distance: number } | undefined;
  private wheel = { sum: 0, at: 0, gesture: {} };
  /** When the house last moved, while the walls and trees have not followed yet. */
  private movedAt: number | undefined;
  private saving = false;
  private padShown = false;
  /** Aborted by `dispose`: removes the listeners. */
  private readonly listening = new AbortController();

  /** `saved`: where the house stands now (the stored place, else the package's own). */
  constructor(host: HousePlacerHost, saved: HousePlace) {
    this.host = host;
    this.history = new PlaceHistory(saved);
    this.panel = el('div', { id: host.kind === 'house' ? 'house-place' : 'object-place', className: 'panel', hidden: true });
    this.panel.addEventListener('pointerdown', (e) => e.stopPropagation());
    host.parent.appendChild(this.panel);
    const { signal } = this.listening;
    window.addEventListener('keydown', (e) => this.key(e), { signal });
    // before the view's own listeners: a drag of the house does not turn the view
    const early = { capture: true, signal };
    host.view.addEventListener('pointerdown', (e) => this.down(e), early);
    host.view.addEventListener('pointermove', (e) => this.move(e), early);
    for (const type of ['pointerup', 'pointercancel'] as const) host.view.addEventListener(type, (e) => this.up(e), early);
    host.view.addEventListener('wheel', (e) => this.turnWheel(e), { ...early, passive: false });
  }

  dispose(): void {
    this.listening.abort();
    this.panel.remove();
  }

  private get raises(): boolean {
    return this.host.kind === 'house';
  }

  get place(): HousePlace {
    return this.history.now;
  }

  open(): void {
    this.on = true;
    this.render();
  }

  /** Closes the tool; a place that is not saved is dropped, after a question. */
  close(): void {
    if (!this.on || this.saving) return;
    const leave = () => {
      const back = this.history.dirty;
      this.history.reset();
      if (back) this.shown();
      this.end();
    };
    if (this.history.dirty) this.host.confirm(t(`edit.${this.host.kind}.discard`), leave);
    else leave();
  }

  /** Closes the tool without a question: what it places is gone. */
  drop(): void {
    if (!this.on) return;
    this.history.reset();
    this.end();
  }

  /** A button action of the group `place`. */
  action(a: ActionId): void {
    if (!this.on || this.saving) return;
    if (a === 'place-ground') this.change(grounded(this.place));
    else if (a === 'place-here') this.bringHere();
    else if (a === 'place-undo') this.back('undo');
    else if (a === 'place-save') void this.save();
  }

  bringHere(): void {
    const { e, n } = this.host.ahead();
    this.change(broughtTo(this.place, e, n));
  }

  /** Per frame while the 3D view has the keys; `now` in ms. */
  update(now: number): void {
    if (this.on && !this.saving) {
      const h = this.host.held();
      const step = h.fine ? FINE_STEPS : STEPS;
      const by = { forward: this.steps.forward.update(h.forward, now), side: this.steps.side.update(h.side, now), turn: this.steps.turn.update(h.turn, now), raise: this.steps.raise.update(this.raises ? h.raise : 0, now) };
      if (!h.forward && !h.side && !h.turn && !(this.raises && h.raise)) this.holding = undefined;
      if (by.forward || by.side || by.turn || by.raise) {
        const { yaw } = this.host.camera();
        let next = this.along(this.place, yaw, by.side * step.move, by.forward * step.move);
        next = raised(turned(next, by.turn * step.turn), by.raise * step.raise);
        this.change(next, (this.holding ??= {}));
      }
      if (this.host.padActive() !== this.padShown) this.render();
    }
    if (this.movedAt !== undefined && !this.drag && now - this.movedAt > SETTLE_MS) this.settle();
  }

  /** Moved `right` and `forward` m as one looks with heading `yaw`. */
  private along(p: HousePlace, yaw: number, right: number, forward: number): HousePlace {
    const s = Math.sin(yaw);
    const c = Math.cos(yaw);
    return moved(p, c * right - s * forward, -s * right - c * forward);
  }

  private change(next: HousePlace, gesture?: object): void {
    if (!this.history.set(next, gesture)) return;
    this.shown();
    this.render();
  }

  private back(way: 'undo' | 'redo'): void {
    if (!this.history[way]()) return;
    this.holding = undefined;
    this.shown();
    this.render();
  }

  private shown(): void {
    this.host.show(this.place);
    this.movedAt = performance.now();
  }

  private settle(): void {
    if (this.movedAt === undefined) return;
    this.movedAt = undefined;
    this.host.settle();
  }

  private end(): void {
    this.on = false;
    this.drag = this.holding = undefined;
    this.settle();
    this.render();
    this.host.closed?.();
  }

  /** Keeps the place (the package's own: nothing is kept) and closes the tool. */
  private async save(): Promise<void> {
    if (this.history.dirty) {
      this.saving = true;
      this.render();
      try {
        const place = this.place;
        await this.host.save(place);
        this.history.saved = place;
      } catch (err) {
        this.host.note(t(`edit.${this.host.kind}.saveFailed`, { error: message(err) }));
        return;
      } finally {
        this.saving = false;
        this.render();
      }
    }
    this.history.reset();
    this.end();
  }

  // ---------------------------------------------------------------- mouse and keys

  private down(e: PointerEvent): void {
    if (!this.on || this.saving || this.drag || this.host.covered() || (e.button !== 0 && !(this.raises && e.button === 2)) || document.pointerLockElement) return;
    const distance = this.host.hit(e.clientX, e.clientY);
    if (distance === undefined) return;
    e.stopPropagation();
    this.drag = { id: e.pointerId, raise: e.button === 2, x: e.clientX, y: e.clientY, distance };
    (e.target as Element).setPointerCapture?.(e.pointerId);
  }

  private move(e: PointerEvent): void {
    const d = this.drag;
    if (!d || e.pointerId !== d.id) return;
    e.stopPropagation();
    const { yaw, pitch, pixel } = this.host.camera();
    // what the pointer moved, at the distance of the grabbed point; the fine key makes it a tenth
    const scale = pixel * d.distance * (this.host.held().fine ? 0.1 : 1);
    const right = (e.clientX - d.x) * scale;
    const up = (d.y - e.clientY) * scale;
    d.x = e.clientX;
    d.y = e.clientY;
    // up on the screen is away from the viewer: further, the flatter the view (up to a limit)
    this.change(d.raise ? raised(this.place, up) : this.along(this.place, yaw, right, up / Math.max(0.35, Math.sin(-pitch))), d);
  }

  private up(e: PointerEvent): void {
    if (!this.drag || e.pointerId !== this.drag.id) return;
    e.stopPropagation();
    this.drag = undefined;
    this.history.endGesture();
  }

  private turnWheel(e: WheelEvent): void {
    if (!this.on || this.saving || this.host.covered()) return;
    e.preventDefault();
    e.stopPropagation();
    const w = this.wheel;
    // with Shift some browsers scroll sideways
    const delta = (e.deltaY || e.deltaX) * (e.deltaMode === 0 ? 1 : 40);
    const now = performance.now();
    if (now - w.at > WHEEL_GESTURE_MS || Math.sign(delta) !== Math.sign(w.sum)) w.sum = 0;
    if (now - w.at > WHEEL_GESTURE_MS) w.gesture = {};
    w.at = now;
    w.sum += delta;
    // a notch is 100 to 120 px in most browsers; a touchpad sends many small ones
    const notches = Math.trunc(w.sum / 100);
    if (!notches) return;
    w.sum -= notches * 100;
    this.change(turned(this.place, Math.sign(notches) * (this.host.held().fine ? FINE_STEPS : STEPS).turn), w.gesture);
  }

  private key(e: KeyboardEvent): void {
    if (!this.on || this.host.covered()) return;
    const field = e.target instanceof HTMLInputElement;
    if (e.key === 'Escape') {
      // in a field: leaves the field first
      if (field) (e.target as HTMLElement).blur();
      else this.close();
      return;
    }
    if (!(e.ctrlKey || e.metaKey) || field || this.saving) return;
    const letter = shortcutLetter(e);
    if (letter === 'z' && !e.shiftKey) this.back('undo');
    else if (letter === 'y' || (letter === 'z' && e.shiftKey)) this.back('redo');
    else return;
    e.preventDefault();
  }

  // ---------------------------------------------------------------- the panel

  render(): void {
    this.panel.hidden = !this.on;
    if (!this.on) return;
    const { host } = this;
    const { own, kind } = host;
    const p = this.place;
    const { dirty } = this.history;
    this.padShown = host.padActive();
    const k = (id: ActionId) => (this.padShown ? host.pad(id) : host.keys(id));
    const words = { move: `${k('place-forward')} ${k('place-side')}`, turn: k('place-turn'), raise: k('place-raise'), fine: k('place-fine') };
    this.panel.replaceChildren(
      titleRow(`${host.title}${dirty ? ' *' : ''}`, closeButton(t(`edit.${kind}.close`), () => this.close())),
      ...(own
        ? [
            el('div', { textContent: samePlace(p, own) ? t('edit.house.atOwn') : t('edit.house.moved', { metres: away(p, own) }) }),
            el('div', { textContent: p.anchor.height_ln02 === null ? t('edit.house.onGround') : t('edit.house.fixed') }),
          ]
        : []),
      numberField(t('edit.house.direction'), (360 - p.rotation_deg) % 360, { min: 0, max: 359.5, step: FINE_STEPS.turn, unit: '°' }, (v) => this.change({ ...p, rotation_deg: turned({ ...p, rotation_deg: 0 }, v).rotation_deg })),
      ...(this.raises ? [numberField(t('edit.house.height'), p.anchor.height_offset, { min: -OFFSET_LIMIT, max: OFFSET_LIMIT, step: 0.05, unit: 'm' }, (v) => this.change(raised(p, v - p.anchor.height_offset)))] : []),
      el(
        'div',
        { className: 'map-buttons' },
        ...(this.raises ? [button(t('edit.house.ground'), t('edit.house.groundTip', { key: k('place-ground') }), () => this.action('place-ground'))] : []),
        button(t('edit.house.here'), t(`edit.${kind}.hereTip`, { key: k('place-here') }), () => this.action('place-here')),
        ...(own ? [button(t('edit.house.own'), t('edit.house.ownTip'), () => this.change(own), samePlace(p, own))] : []),
        button(t('edit.house.save'), t('edit.house.saveTip', { key: k('place-save') }), () => void this.save(), (!dirty && !!own) || this.saving),
      ),
      el('small', { className: 'race-keys', textContent: t(`edit.${kind}.mouse`) }),
      el('small', {
        className: 'race-keys',
        textContent: this.padShown ? t(`edit.${kind}.pad`, { ...words, ground: k('place-ground'), here: k('place-here'), undo: k('place-undo'), save: k('place-save') }) : t(`edit.${kind}.keys`, words),
      }),
    );
  }
}
