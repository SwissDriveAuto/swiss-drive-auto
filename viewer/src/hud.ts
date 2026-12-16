/**
 * Performance overlay: a DOM panel on the desktop and the same text on a
 * small canvas panel that follows the head in VR. The canvas is redrawn only
 * when the text changes (twice a second), so it costs one extra draw call.
 */
import { CanvasTexture, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, type Object3D } from 'three';
import { copyWithFeedback } from './location.ts';

export class Hud {
  private readonly stats: HTMLElement;
  private readonly statsBox: HTMLElement;
  private readonly message: HTMLElement;
  private readonly location: HTMLElement;
  private readonly canvas = document.createElement('canvas');
  private readonly ctx: CanvasRenderingContext2D;
  private readonly texture: CanvasTexture;
  readonly panel: Mesh;
  private lines: string[] = [];
  private note = '';
  /** The text the frame-rate box's Copy position button copies (the position with a link, main.ts). */
  copyText?: () => string;

  /** `stats` gets the text and `statsBox` (around it, with its close button) shows or hides; `location` holds two lines: the location line and the coordinates (desktop only). */
  constructor(stats: HTMLElement, statsBox: HTMLElement, message: HTMLElement, location: HTMLElement) {
    this.stats = stats;
    this.statsBox = statsBox;
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.id = 'stats-copy';
    copy.textContent = 'Copy position';
    copy.title = 'Copy the position (LV95, height, heading and a link that opens the viewer here)';
    copy.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (this.copyText) copyWithFeedback(copy, this.copyText());
    });
    statsBox.appendChild(copy);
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

  setStats(lines: string[]): void {
    if (lines.join('\n') === this.lines.join('\n')) return;
    this.lines = lines;
    this.stats.textContent = lines.join('\n');
    this.redraw();
  }

  /** Shows or hides the frame-rate box (the VR panel keeps its own toggle). */
  set statsVisible(v: boolean) {
    this.statsBox.hidden = !v;
  }

  get statsVisible(): boolean {
    return !this.statsBox.hidden;
  }

  /** The location line and the coordinates line; the panel hides when both are empty. */
  setLocation(address: string, coords: string): void {
    const [a, c] = [this.location.children[0]!, this.location.children[1]!];
    if (a.textContent === address && c.textContent === coords) return;
    a.textContent = address;
    c.textContent = coords;
    this.location.hidden = !address && !coords;
  }

  /** No notes at all (the notes setting); clearing one still works. */
  notesOff = false;

  /** A longer message (e.g. a measurement result); shown in the DOM panel and on the VR panel. */
  setNote(text: string): void {
    if (this.notesOff && text) return;
    this.note = text;
    this.message.textContent = text;
    this.message.hidden = text === '';
    this.redraw();
  }

  private redraw(): void {
    const c = this.ctx;
    c.clearRect(0, 0, 512, 256);
    c.fillStyle = 'rgba(0, 0, 0, 0.65)';
    c.fillRect(0, 0, 512, 256);
    c.fillStyle = '#ffffff';
    c.font = '26px monospace';
    this.lines.forEach((l, i) => c.fillText(l, 14, 34 + i * 32));
    if (this.note) {
      c.fillStyle = '#ffe680';
      c.font = '19px monospace';
      wrap(this.note, 52).slice(0, 4).forEach((l, i) => c.fillText(l, 14, 34 + this.lines.length * 32 + i * 24));
    }
    this.texture.needsUpdate = true;
  }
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
