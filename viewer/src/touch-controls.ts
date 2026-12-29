/**
 * The controls on a touch screen: a stick for the left thumb, pedals for the right one and a few buttons; a drag on the
 * free picture looks around (input.ts). They show once the screen is touched on a device whose first pointer is a
 * finger, and go when a key or a gamepad button is pressed. What the fingers mean is in touch-mapper.ts; this is the
 * page around it: where each finger is put and lifted, and what lets go of everything. The page is written to only when
 * something changes, and the knob moves by a transform, so a frame costs no layout.
 */
import { actionLabel, actionNeg, actionPos, actionSpec, type ActionId } from './bindings.ts';
import { NO_PAD_INTENT, type PadIntent } from './gamepad.ts';
import { activeLocale, t } from './locale.ts';
import { TouchMapper, type TouchControl, type TouchMode } from './touch-mapper.ts';
import { iconButton, iconSvg, type IconName } from './ui-buttons.ts';

/** What the player does now: it decides which controls there are. */
export interface TouchView {
  mode: TouchMode;
  /** The vehicle in use, or the one to get into. */
  bike: boolean;
  /** There are roads to drive on, and a map to open. */
  roads: boolean;
  map: boolean;
  /** A race is on the line or running; after its finish only `finished`. */
  racing: boolean;
  finished: boolean;
  /** On a train that stands. */
  stands?: boolean;
}

interface Button {
  action: ActionId;
  icon(v: TouchView): IconName;
  label(v: TouchView): string;
  /** How the notes name the button: its picture as a character, else its label. */
  sign?: string;
  shown(v: TouchView): boolean;
}

const capital = (text: string): string => text.charAt(0).toLocaleUpperCase(activeLocale()) + text.slice(1);
const inside = (v: TouchView): boolean => v.mode === 'drive' || v.mode === 'ride';

/** From the left; the one used most is at the thumb. */
export const TOUCH_BUTTONS: readonly Button[] = [
  { action: 'drive-run', icon: () => 'restart', label: () => actionLabel(actionSpec('drive-run')), sign: '↻', shown: (v) => v.racing || v.finished },
  { action: 'drive-reset', icon: () => 'road', label: () => actionLabel(actionSpec('drive-reset')), shown: (v) => v.mode === 'drive' },
  { action: 'map', icon: () => 'map', label: () => t('map.title'), shown: (v) => v.map },
  { action: 'fly', icon: () => 'walk', label: () => t('game.touch.land'), shown: (v) => v.mode === 'fly' },
  { action: 'jump', icon: (v) => (v.stands ? 'gas' : 'handbrake'), label: (v) => capital(t(v.stands ? 'game.train.do.goOn' : 'game.train.do.stop')), shown: (v) => v.mode === 'ride' },
  // it asks first; getting out would end the race at once
  { action: 'race-abort', icon: () => 'clear', label: () => t('races.run.end'), sign: '✕', shown: (v) => v.racing },
  {
    action: 'drive',
    icon: (v) => (inside(v) ? 'exit' : v.bike ? 'bike' : 'car'),
    label: (v) => (inside(v) ? capital(t('bindings.help.getOut')) : t('game.touch.getIn')),
    shown: (v) => (inside(v) ? !v.racing : v.roads),
  },
];

const PEDALS: readonly { control: TouchControl; icon: IconName; label(): string }[] = [
  { control: 'handbrake', icon: 'handbrake', label: () => actionLabel(actionSpec('handbrake')) },
  { control: 'brake', icon: 'brake', label: () => capital(actionNeg(actionSpec('throttle'))) },
  { control: 'throttle', icon: 'gas', label: () => capital(actionPos(actionSpec('throttle'))) },
];

const FIELD = 'input, select, textarea, [contenteditable]';

export class TouchControls {
  readonly root = document.createElement('div');
  readonly mapper = new TouchMapper();
  private readonly coarse = window.matchMedia('(pointer: coarse)');
  private readonly knob = document.createElement('i');
  private readonly row = document.createElement('div');
  private readonly pedals = document.createElement('div');
  private readonly onAction: (a: ActionId) => void;
  private readonly onRelease: () => void;
  /** The screen was touched, and no key or pad button pressed since. */
  private touched = false;
  /** A key or a pad button was the last thing used. */
  private otherInput = false;
  private padDown = false;
  /** The stick's middle and radius while a finger is on it, CSS px. */
  private stick = { x: 0, y: 0, r: 1 };
  /** Fingers on the buttons of the row. */
  private readonly tapped = new Map<number, HTMLElement>();
  /** The view as last drawn; undefined: hidden. */
  private view: TouchView | undefined;
  private readonly listening = new AbortController();

  /** `onRelease`: everything was let go of; the finger that looks around too. */
  constructor(onAction: (a: ActionId) => void, onRelease: () => void) {
    this.onAction = onAction;
    this.onRelease = onRelease;
    const { root, knob, row, pedals } = this;
    const { signal } = this.listening;
    root.id = 'touch-controls';
    root.hidden = true;
    const stick = document.createElement('div');
    stick.className = 'touch-stick';
    stick.setAttribute('role', 'img');
    stick.setAttribute('aria-label', t('game.touch.stick'));
    stick.dataset.control = 'stick' satisfies TouchControl;
    stick.append(knob);
    row.className = 'touch-row';
    pedals.className = 'touch-pedals';
    for (const { control, icon, label } of PEDALS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `touch-pedal touch-${control}`;
      b.dataset.control = control;
      b.title = label();
      b.setAttribute('aria-label', label());
      b.append(iconSvg(icon)!);
      pedals.append(b);
    }
    root.append(row, stick, pedals);

    root.addEventListener('pointerdown', (e) => this.down(e));
    root.addEventListener('pointermove', (e) => this.mapper.move(e.pointerId, (e.clientX - this.stick.x) / this.stick.r, (this.stick.y - e.clientY) / this.stick.r) && this.drawKnob());
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) root.addEventListener(type, (e) => this.up(e));
    // no click after a touch: it would come after what the touch did, on whatever is under the finger by then
    root.addEventListener('touchend', (e) => e.cancelable && e.preventDefault(), { passive: false });
    root.addEventListener('contextmenu', (e) => e.preventDefault());

    window.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' || !this.coarse.matches) return;
      this.touched = true;
      this.otherInput = false;
    }, { capture: true, signal });
    window.addEventListener('keydown', (e) => {
      // not the keyboard on the screen: it types into a field, and its keys have no place on a keyboard
      if (!e.code || (e.target as Element | null)?.closest?.(FIELD)) return;
      this.otherUsed();
    }, { capture: true, signal });
    const release = (): void => this.release();
    window.addEventListener('blur', release, { signal });
    window.addEventListener('pagehide', release, { signal });
    document.addEventListener('visibilitychange', release, { signal });
    window.matchMedia('(orientation: portrait)').addEventListener('change', release, { signal });
  }

  /** A finger is what the player uses (before the first touch too, on such a device): the prompts name no keys. */
  get inUse(): boolean {
    return this.coarse.matches && !this.otherInput;
  }

  get shown(): boolean {
    return !this.root.hidden;
  }

  /** How a note names the button of an action on the screen; undefined: use the key. */
  sign(action: ActionId): string | undefined {
    const b = this.inUse ? TOUCH_BUTTONS.find((x) => x.action === action) : undefined;
    return b && (b.sign ?? b.label({ mode: 'walk', bike: false, roads: true, map: true, racing: false, finished: false }));
  }

  /** Per frame: the view (undefined: something is open over the game) and whether a button of the gamepad is down. */
  update(view: TouchView | undefined, padDown = false): void {
    if (padDown && !this.padDown) this.otherUsed();
    this.padDown = padDown;
    const next = view && this.touched && this.coarse.matches ? view : undefined;
    const last = this.view;
    if (next === last || (next && last && (Object.keys(next) as (keyof TouchView)[]).every((k) => next[k] === last[k]))) return;
    this.view = next;
    // another vehicle, on foot, hidden: what is held was meant for before
    if (next?.mode !== last?.mode || next?.bike !== last?.bike) this.release();
    this.root.hidden = !next;
    if (!next) return;
    this.root.dataset.mode = next.mode;
    this.tapped.clear();
    this.row.replaceChildren(
      ...TOUCH_BUTTONS.filter((b) => b.shown(next)).map((b) => {
        const button = iconButton(b.icon(next), b.label(next), () => this.onAction(b.action));
        button.dataset.action = b.action;
        return button;
      }),
    );
  }

  /** What the fingers want now. */
  get intent(): PadIntent {
    return this.view ? this.mapper.intent(this.view.mode) : NO_PAD_INTENT;
  }

  /** Lets go of everything. */
  release(): void {
    this.mapper.releaseAll();
    this.tapped.clear();
    for (const e of this.root.querySelectorAll('.down')) e.classList.remove('down');
    this.drawKnob();
    this.onRelease();
  }

  dispose(): void {
    this.listening.abort();
    this.root.remove();
  }

  private otherUsed(): void {
    this.otherInput = true;
    this.touched = false;
  }

  private drawKnob(): void {
    const { x, y } = this.mapper.knob;
    // the knob is half as wide as the stick: 100 % of it is the radius
    this.knob.style.transform = `translate(${(x * 100).toFixed(1)}%, ${(-y * 100).toFixed(1)}%)`;
  }

  private down(e: PointerEvent): void {
    const target = (e.target as Element).closest<HTMLElement>('[data-control], [data-action]');
    if (!target) return;
    const control = target.dataset.control as TouchControl | undefined;
    if (!control) {
      // with a mouse the button's own click does it
      if (e.pointerType === 'touch') this.tapped.set(e.pointerId, target);
      else return;
    } else if (!this.mapper.press(e.pointerId, control)) return;
    target.setPointerCapture?.(e.pointerId);
    target.classList.add('down');
    if (control !== 'stick') return;
    const r = target.getBoundingClientRect();
    this.stick = { x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.width / 2 };
    this.mapper.move(e.pointerId, (e.clientX - this.stick.x) / this.stick.r, (this.stick.y - e.clientY) / this.stick.r);
    this.drawKnob();
  }

  private up(e: PointerEvent): void {
    const target = e.target as HTMLElement;
    this.mapper.release(e.pointerId);
    const button = this.tapped.get(e.pointerId);
    this.tapped.delete(e.pointerId);
    const control = target.dataset.control as TouchControl | undefined;
    if (!control || !this.mapper.held(control)) target.classList.remove('down');
    if (control === 'stick') this.drawKnob();
    // a button acts when the finger is lifted on it, so sliding off cancels
    if (!button || e.type !== 'pointerup') return;
    const r = button.getBoundingClientRect();
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) this.onAction(button.dataset.action as ActionId);
  }
}
