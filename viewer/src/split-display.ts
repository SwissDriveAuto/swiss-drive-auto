/** What each person reads in their part of the split screen: who they are, the speed, and in the air the height. */
import type { Seat } from './game-seat.ts';
import { formatDistance } from './route.ts';
import { PERSON_COLOURS } from './split-dialog.ts';
import type { Flight } from './split-fly.ts';
import type { Part } from './split-layout.ts';

export class SplitDisplay {
  readonly root = document.createElement('div');
  private parts: readonly Part[] = [];
  private readonly speeds: HTMLElement[] = [];
  /** The speed with its unit. */
  private readonly rates: HTMLElement[] = [];
  private readonly names: HTMLElement[] = [];
  private readonly heights: HTMLElement[] = [];
  /** The element over each part (new ones after a change of the parts); none while there is one picture. */
  views: readonly HTMLElement[] = [];

  constructor() {
    this.root.id = 'split-display';
    this.root.hidden = true;
  }

  /** Per frame: over the parts where the pictures are (one part: nothing). `flight`: of who is in the air. */
  update(parts: readonly Part[], seats: readonly Seat[], names: readonly string[], flight: (s: Seat) => Flight | undefined): void {
    if (parts !== this.parts) this.place(parts);
    this.names.forEach((e, i) => {
      if (e.textContent !== names[i]) e.textContent = names[i] ?? '';
    });
    this.speeds.forEach((e, i) => {
      const s = seats[i];
      const air = s && flight(s);
      const hidden = !!air && air.speed === undefined;
      if (this.rates[i]!.hidden !== hidden) this.rates[i]!.hidden = hidden;
      const text = Math.round(Math.abs(air?.speed ?? s?.driving?.vehicle.speed ?? 0) * 3.6).toString();
      if (e.textContent !== text) e.textContent = text;
      const height = air ? `↕ ${formatDistance(air.height)}` : '';
      const h = this.heights[i]!;
      if (h.textContent !== height) h.textContent = height;
    });
  }

  private place(parts: readonly Part[]): void {
    this.parts = parts;
    const shown = parts.length > 1 ? parts : [];
    this.root.hidden = !shown.length;
    this.speeds.length = this.rates.length = this.names.length = this.heights.length = 0;
    this.views = shown.map((p, i) => {
      const part = document.createElement('div');
      part.style.setProperty('--person', PERSON_COLOURS[i] ?? '');
      part.className = 'split-part';
      Object.assign(part.style, { left: `${p.x}px`, top: `${p.y}px`, width: `${p.width}px`, height: `${p.height}px` });
      const box = Object.assign(document.createElement('div'), { className: 'panel split-dash' });
      const speed = Object.assign(document.createElement('span'), { className: 'split-kmh', textContent: '0' });
      this.speeds.push(speed);
      const rate = document.createElement('div');
      rate.append(speed, Object.assign(document.createElement('small'), { textContent: ' km/h' }));
      this.rates.push(rate);
      const name = Object.assign(document.createElement('div'), { className: 'split-name' });
      this.names.push(name);
      const height = Object.assign(document.createElement('div'), { className: 'split-height' });
      this.heights.push(height);
      box.append(name, rate, height);
      part.append(box);
      return part;
    });
    this.root.replaceChildren(...this.views);
  }
}
