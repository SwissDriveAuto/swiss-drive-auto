/**
 * Performance overlay: a DOM panel on the desktop and the same text on a
 * small canvas panel that follows the head in VR. The canvas is redrawn only
 * when the text changes (twice a second), so it costs one extra draw call.
 */
import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, type Object3D } from 'three';
import { copyIconButton, type Coordinates } from './location.ts';
import { t } from './locale.ts';
import { writePadText } from './pad-picture.ts';

/** What the frame-rate box shows, group by group: the box wraps between groups only, never inside one (style.css). */
export interface StatsRows {
  /** How fast the game draws. */
  speed: string[];
  /** Where the player is: the position on the map with its copy icon (undefined: no map), then the game's own numbers. */
  position: string | undefined;
  local: string;
  /** What of the map is loaded. */
  map: string[];
}

/** The longest version text of a host (`GameOptions.versionText`) that fits the VR panel's width. */
const VERSION_CHARS = 32;

/** The frame-rate box's version (in its title row; in VR its last line) for the host's version text: one line, cut when it is too long; none without a text. */
export function versionLines(text: string | undefined): string[] {
  // by code points: a cut must not split one in two
  const chars = [...(text ?? '').replace(/\s+/g, ' ').trim()];
  if (chars.length === 0) return [];
  return [chars.length > VERSION_CHARS ? `${chars.slice(0, VERSION_CHARS - 1).join('')}…` : chars.join('')];
}

/** So long a short note stands, ms. */
export const SHORT_NOTE_MS = 4000;

export class Hud {
  /** The frame-rate box's rows and, in the second one, the position (its text and the icon that copies it). */
  private readonly speed = statsRow('speed');
  private readonly place = statsRow('place');
  private readonly map = statsRow('map');
  private readonly position = document.createElement('span');
  private readonly positionText = document.createTextNode('');
  private readonly local = document.createElement('span');
  private readonly stats: HTMLElement;
  private readonly statsBox: HTMLElement;
  private readonly message: HTMLElement;
  private readonly location: HTMLElement;
  private readonly coords: HTMLElement;
  private readonly degrees = document.createElement('span');
  private readonly grid = document.createElement('span');
  private readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: CanvasTexture;
  readonly panel: Mesh;
  /** The VR panel's lines. */
  private lines: string[] = [];
  private note = '';
  private noteMs = 0;
  private noteTimer: ReturnType<typeof setTimeout> | undefined;
  /** A short note, over `note` for as long as it stands. */
  private short = '';
  private shortTimer: ReturnType<typeof setTimeout> | undefined;
  /** The text the copy icons after the coordinates copy (the position with a link, game.ts). */
  copyText?: () => string;

  /** `stats` gets the text and `statsBox` (around it, with its close button) shows or hides; `location` holds two lines: the location line and the coordinates (desktop only). */
  constructor(stats: HTMLElement, statsBox: HTMLElement, message: HTMLElement, location: HTMLElement) {
    this.statsBox = statsBox;
    const copy = (): HTMLButtonElement => {
      const button = copyIconButton(t('game.stats.copy.title'), () => this.copyText?.());
      button.classList.add('position-copy');
      // a click must not leave the focus here: the next Space or Enter is for the game. The keyboard keeps it
      button.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (ev.detail) button.blur();
      });
      // with the focus, these two press it: the game would take them for its own (start a race, jump)
      button.addEventListener('keydown', (ev) => {
        if (ev.code === 'Enter' || ev.code === 'NumpadEnter' || ev.code === 'Space') ev.stopPropagation();
      });
      return button;
    };
    this.stats = stats;
    this.position.append(this.positionText, copy());
    this.position.hidden = true;
    this.place.append(this.position, this.local);
    stats.replaceChildren(this.speed, this.place, this.map);
    this.coords = location.children[1] as HTMLElement;
    this.coords.append(this.degrees, separator(), this.grid, copy());
    this.coords.hidden = true;
    this.message = message;
    this.location = location;
    this.canvas.width = 512;
    this.canvas.height = 256;
    this.ctx = this.canvas.getContext('2d')!;
    this.texture = new CanvasTexture(this.canvas);
    this.texture.colorSpace = SRGBColorSpace;
    const mat = new MeshBasicMaterial({ map: this.texture, transparent: true, depthTest: false, depthWrite: false });
    this.panel = new Mesh(new PlaneGeometry(0.36, 0.18), mat);
    this.panel.renderOrder = 999;
    this.panel.frustumCulled = false;
    this.panel.position.set(0, -0.22, -0.7);
    this.panel.rotation.x = -0.3;
    this.panel.visible = false;
  }

  /** Puts the VR panel in front of `camera` (it moves with the head). */
  attachTo(camera: Object3D): void {
    camera.add(this.panel);
  }

  /** `rows` for the box; `lines` for the VR panel. Only the texts change: the copy icon stays, with its focus. */
  setStats(rows: StatsRows, lines: string[]): void {
    setGroups(this.speed, rows.speed);
    this.position.hidden = rows.position === undefined;
    setText(this.positionText, rows.position ?? '');
    if (this.local.textContent !== rows.local) this.local.textContent = rows.local;
    setGroups(this.map, rows.map);
    // with a map the box keeps one width, whatever the numbers
    this.stats.classList.toggle('with-map', rows.position !== undefined);
    if (lines.join('\n') === this.lines.join('\n')) return;
    this.lines = lines;
    this.redraw();
  }

  /** Shows or hides the frame-rate box (the VR panel keeps its own toggle). */
  set statsVisible(v: boolean) {
    this.statsBox.hidden = !v;
  }

  get statsVisible(): boolean {
    return !this.statsBox.hidden;
  }

  /** The location line and the coordinates; the panel hides when both are empty. */
  setLocation(address: string, coords?: Coordinates): void {
    const a = this.location.children[0]!;
    if (a.textContent === address && this.degrees.textContent === (coords?.degrees ?? '') && this.grid.textContent === (coords?.grid ?? '')) return;
    a.textContent = address;
    this.degrees.textContent = coords?.degrees ?? '';
    this.grid.textContent = coords?.grid ?? '';
    this.coords.hidden = !coords;
    this.location.hidden = !address && !coords;
  }

  /** No notes at all (the notes setting); clearing one still works. */
  notesOff = false;

  /** A longer message (e.g. a measurement result); shown in the DOM panel and on the VR panel. `always`: also with the notes off. */
  setNote(text: string, always = false): void {
    if (this.notesOff && text && !always) return;
    this.note = text;
    // (a new note is news; one that only goes leaves a short one alone)
    if (text) this.short = '';
    this.showNote();
    this.timeNote();
  }

  /** No short notes (their own setting: they also come with the other notes off). */
  shortOff = false;

  /** A note that goes by itself after a few seconds, counted from the last one. The note that stood there comes back. '' takes it away. */
  setShortNote(text: string): void {
    if (this.shortOff && text) return;
    clearTimeout(this.shortTimer);
    if (text) this.shortTimer = setTimeout(() => this.setShortNote(''), SHORT_NOTE_MS);
    this.short = text;
    this.showNote();
  }

  private showNote(): void {
    const text = this.short || this.note;
    writePadText(this.message, text);
    this.message.hidden = text === '';
    this.redraw();
  }

  /** From now on a note goes after `ms`, also the one on the screen; 0: later ones stay until the next one. */
  letNotesGo(ms: number): void {
    this.noteMs = ms;
    if (ms) this.timeNote();
  }

  private timeNote(): void {
    clearTimeout(this.noteTimer);
    if (this.noteMs && this.note) this.noteTimer = setTimeout(() => this.setNote(''), this.noteMs);
  }

  /** Whether `note` is the one on the screen. */
  shows(note: string): boolean {
    return (this.short || this.note) === note;
  }

  /** Shows `text` in the place of `note`, unless another note has taken it already. */
  replaceNote(note: string, text: string): void {
    if (this.note === note) this.setNote(text);
  }

  private redraw(): void {
    const c = this.ctx;
    c.clearRect(0, 0, 512, 256);
    c.fillStyle = 'rgba(0, 0, 0, 0.65)';
    c.fillRect(0, 0, 512, 256);
    c.fillStyle = '#ffffff';
    c.font = '26px monospace';
    this.lines.forEach((l, i) => c.fillText(l, 14, 34 + i * 32));
    const note = this.short || this.note;
    if (note) {
      c.fillStyle = '#ffe680';
      c.font = '19px monospace';
      wrap(note, 52).slice(0, 4).forEach((l, i) => c.fillText(l, 14, 34 + this.lines.length * 32 + i * 24));
    }
    this.texture.needsUpdate = true;
  }
}

function statsRow(name: string): HTMLElement {
  const row = document.createElement('div');
  row.className = `stats-row stats-${name}`;
  return row;
}

/** One span for each group, and only the changed texts are written. */
function setGroups(row: HTMLElement, groups: readonly string[]): void {
  while (row.children.length > groups.length) row.lastChild!.remove();
  while (row.children.length < groups.length) row.append(document.createElement('span'));
  groups.forEach((text, i) => {
    if (row.children[i]!.textContent !== text) row.children[i]!.textContent = text;
  });
  row.hidden = groups.length === 0;
}

function setText(node: Text, text: string): void {
  if (node.data !== text) node.data = text;
}

/** Between the two parts of the coordinates; a narrow window shows them below each other, without it (style.css). */
function separator(): HTMLElement {
  const dot = document.createElement('span');
  dot.className = 'coords-separator';
  dot.textContent = '  ·  ';
  return dot;
}

function wrap(text: string, width: number): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    if (line && line.length + word.length + 1 > width) {
      out.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  if (line) out.push(line);
  return out;
}
