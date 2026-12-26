/** What each person reads in their part of the split screen: who they are, and the speed. */
import type { Seat } from './game-seat.ts';
import { PERSON_COLOURS } from './split-dialog.ts';
import type { Part } from './split-layout.ts';

export class SplitDisplay {
  readonly root = document.createElement('div');
  private parts: readonly Part[] = [];
  private readonly speeds: HTMLElement[] = [];
  private readonly names: HTMLElement[] = [];
  /** The element over each part (new ones after a change of the parts); none while there is one picture. */
  views: readonly HTMLElement[] = [];

  constructor() {
    this.root.id = 'split-display';
    this.root.hidden = true;
  }

  /** Per frame: over the parts where the pictures are (one part: nothing). */
  update(parts: readonly Part[], seats: readonly Pick<Seat, 'driving'>[], names: readonly string[]): void {
    if (parts !== this.parts) this.place(parts);
    this.names.forEach((e, i) => {
      if (e.textContent !== names[i]) e.textContent = names[i] ?? '';
    });
    this.speeds.forEach((e, i) => {
      const text = Math.round(Math.abs(seats[i]?.driving?.vehicle.speed ?? 0) * 3.6).toString();
      if (e.textContent !== text) e.textContent = text;
    });
  }

  private place(parts: readonly Part[]): void {
    this.parts = parts;
    const shown = parts.length > 1 ? parts : [];
    this.root.hidden = !shown.length;
    this.speeds.length = this.names.length = 0;
    this.views = shown.map((p, i) => {
      const part = document.createElement('div');
      part.style.setProperty('--person', PERSON_COLOURS[i] ?? '');
      part.className = 'split-part';
      Object.assign(part.style, { left: `${p.x}px`, top: `${p.y}px`, width: `${p.width}px`, height: `${p.height}px` });
      const box = Object.assign(document.createElement('div'), { className: 'panel split-dash' });
      const speed = Object.assign(document.createElement('span'), { className: 'split-kmh', textContent: '0' });
      this.speeds.push(speed);
      const name = Object.assign(document.createElement('div'), { className: 'split-name' });
      this.names.push(name);
      box.append(name, speed, Object.assign(document.createElement('small'), { textContent: ' km/h' }));
      part.append(box);
      return part;
    });
    this.root.replaceChildren(...this.views);
  }
}
