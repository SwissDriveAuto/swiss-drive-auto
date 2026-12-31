/**
 * The motorbike's wheelie meter on the driving dashboard: a bar from flat
 * to the loop-out angle with the balance point marked (green below it, red
 * past it), the angle now, and a counter of the wheelie in progress, the last
 * one and the best of the session (time and distance). Shown only on the bike.
 */
import { BIKE, type Bike } from './bike.ts';
import { t } from './locale.ts';
import { hide } from './page-writes.ts';

/** The bar's fill (0…1 of the loop-out angle) and its look for a wheelie angle (rad; negative: a stoppie, shown as none). */
export function wheelieGauge(angle: number): { fill: number; zone: 'flat' | 'ok' | 'over' } {
  const W = BIKE.wheelie;
  const fill = Math.max(0, Math.min(1, angle / W.loopOut));
  return { fill, zone: angle <= W.counts ? 'flat' : angle < W.balance ? 'ok' : 'over' };
}

const run = (r: { time: number; distance: number }) => ({ time: r.time.toFixed(1), distance: r.distance.toFixed(0) });

/** The counter's text: the wheelie in progress, else the last and the best. */
export function wheelieText(b: Pick<Bike, 'wheelieRun' | 'lastWheelie' | 'bestWheelie' | 'crash'>): string {
  if (b.crash) return t('game.wheelie.crashed');
  if (b.wheelieRun.time > 0) return t('game.wheelie.run', run(b.wheelieRun));
  if (b.lastWheelie) return b.bestWheelie && b.bestWheelie !== b.lastWheelie ? t('game.wheelie.lastBest', { ...run(b.lastWheelie), best: b.bestWheelie.distance.toFixed(0) }) : t('game.wheelie.last', run(b.lastWheelie));
  return t('game.wheelie.howTo');
}

export class WheelieMeter {
  private readonly root: HTMLElement;
  private readonly fill: HTMLElement;
  private readonly text: HTMLElement;
  private shownText = '';

  constructor(parent: HTMLElement) {
    this.root = document.createElement('div');
    this.root.id = 'wheelie-meter';
    this.root.hidden = true;
    const bar = document.createElement('div');
    bar.className = 'wheelie-bar';
    this.fill = document.createElement('div');
    this.fill.className = 'wheelie-fill';
    const mark = document.createElement('div');
    mark.className = 'wheelie-balance';
    mark.style.left = `${(BIKE.wheelie.balance / BIKE.wheelie.loopOut) * 100}%`;
    mark.title = t('game.wheelie.balance');
    bar.append(this.fill, mark);
    this.text = document.createElement('div');
    this.text.className = 'wheelie-text';
    this.root.append(bar, this.text);
    parent.appendChild(this.root);
  }

  update(b: Bike | undefined): void {
    hide(this.root, !b);
    if (!b) return;
    const g = wheelieGauge(b.grounded ? b.wheelie : 0);
    this.fill.style.width = `${(g.fill * 100).toFixed(1)}%`;
    this.fill.className = `wheelie-fill ${g.zone}`;
    const t = wheelieText(b);
    if (t !== this.shownText) this.text.textContent = this.shownText = t;
  }
}
