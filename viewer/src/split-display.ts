/** What each person reads in their part of the split screen: who they are, and the speed. */
import type { Seat } from './game-seat.ts';
import { t } from './locale.ts';
import { PERSON_COLOURS } from './split-dialog.ts';
import type { Part } from './split-layout.ts';

export class SplitDisplay {
  readonly root = document.createElement('div');
  private parts: readonly Part[] = [];
  private readonly speeds: HTMLElement[] = [];

  constructor() {
    this.root.id = 'split-display';
    this.root.hidden = true;
  }

  /** Per frame: over the parts where the pictures are (one part: nothing). */
  update(parts: readonly Part[], seats: readonly Pick<Seat, 'driving'>[]): void {
    if (parts !== this.parts) this.place(parts);
    this.speeds.forEach((e, i) => {
      const text = Math.round(Math.abs(seats[i]?.driving?.vehicle.speed ?? 0) * 3.6).toString();
      if (e.textContent !== text) e.textContent = text;
    });
  }

  private place(parts: readonly Part[]): void {
    this.parts = parts;
    const shown = parts.length > 1 ? parts : [];
    this.root.hidden = !shown.length;
    this.speeds.length = 0;
    this.root.replaceChildren(
      ...shown.map((p, i) => {
        const part = document.createElement('div');
        part.className = 'split-part';
        Object.assign(part.style, { left: `${p.x}px`, top: `${p.y}px`, width: `${p.width}px`, height: `${p.height}px` });
        const box = Object.assign(document.createElement('div'), { className: 'panel split-dash' });
        box.style.borderColor = PERSON_COLOURS[i] ?? '';
        const speed = Object.assign(document.createElement('span'), { className: 'split-kmh', textContent: '0' });
        this.speeds.push(speed);
        box.append(Object.assign(document.createElement('div'), { className: 'split-name', textContent: t('game.split.player', { number: i + 1 }) }), speed, Object.assign(document.createElement('small'), { textContent: ' km/h' }));
        part.append(box);
        return part;
      }),
    );
  }
}
