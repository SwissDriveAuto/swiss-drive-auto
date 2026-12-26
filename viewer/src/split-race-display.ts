/** What each person reads in their part of the split screen while they race: the countdown, their time and place, the gap to the other one, and the way to the next gate. */

/** What one part shows; what is missing is not there. */
export interface RaceView {
  time: string;
  place?: string;
  /** The lap and the next gate. */
  facts: string;
  /** The gap to the other person; `fresh`: measured a moment ago. */
  gap?: { text: string; ahead: boolean; fresh: boolean };
  distance?: string;
  /** Large in the middle: 3, 2, 1, or who has won. */
  big?: string;
  message?: string;
  /** To the next gate when it is not in the picture: radians to the left of where the person looks. */
  arrow?: { left: number; text: string };
}

const LINES = ['big', 'message', 'arrow', 'place', 'time', 'facts', 'gap', 'distance'] as const;
type Line = (typeof LINES)[number];

/** The lines of one part. */
class PartView {
  readonly nodes = {} as Record<Line, HTMLElement>;
  private readonly pointer = Object.assign(document.createElement('span'), { className: 'split-race-pointer', textContent: '▲' });
  private readonly way = document.createElement('span');

  constructor(part: HTMLElement) {
    for (const line of LINES) this.nodes[line] = Object.assign(document.createElement('div'), { className: `split-race-${line}` });
    const { big, message, arrow, ...box } = this.nodes;
    arrow.append(this.pointer, this.way);
    const panel = Object.assign(document.createElement('div'), { className: 'panel split-race' });
    panel.append(...Object.values(box));
    const middle = Object.assign(document.createElement('div'), { className: 'split-race-middle' });
    middle.append(big, message, arrow);
    part.append(panel, middle);
  }

  show(v: RaceView): void {
    const text: Record<Exclude<Line, 'arrow'>, string> = { big: v.big ?? '', message: v.message ?? '', place: v.place ?? '', time: v.time, facts: v.facts, gap: v.gap?.text ?? '', distance: v.distance ?? '' };
    for (const [line, s] of Object.entries(text) as [Line, string][]) {
      const e = this.nodes[line];
      if (e.textContent !== s) e.textContent = s;
      if (e.hidden !== !s) e.hidden = !s;
    }
    const { gap, arrow } = this.nodes;
    gap.classList.toggle('ahead', !!v.gap?.ahead);
    gap.classList.toggle('fresh', !!v.gap?.fresh);
    arrow.hidden = !v.arrow;
    if (!v.arrow) return;
    this.pointer.style.transform = `rotate(${(-v.arrow.left).toFixed(2)}rad)`;
    if (this.way.textContent !== v.arrow.text) this.way.textContent = v.arrow.text;
  }

  remove(): void {
    this.nodes.time.parentElement!.remove();
    this.nodes.big.parentElement!.remove();
  }
}

export class SplitRaceDisplay {
  private parts: readonly HTMLElement[] = [];
  private views: PartView[] = [];
  /** The race that each person can start where they are: one line. */
  private lines: HTMLElement[] = [];

  /** Per frame: `views` over the `parts` of the screen (split-display.ts); undefined: there is no race. `starts`: without a race, what each person can start where they are ('': nothing). */
  update(parts: readonly HTMLElement[], views: readonly RaceView[] | undefined, starts: readonly string[] = []): void {
    this.showStarts(parts, views ? [] : starts);
    if (!views) {
      for (const v of this.views) v.remove();
      this.views = [];
      return;
    }
    if (this.parts !== parts || this.views.length !== parts.length) {
      for (const v of this.views) v.remove();
      this.parts = parts;
      this.views = parts.map((p) => new PartView(p));
    }
    this.views.forEach((v, i) => views[i] && v.show(views[i]));
  }

  private showStarts(parts: readonly HTMLElement[], starts: readonly string[]): void {
    parts.forEach((part, i) => {
      const line = (this.lines[i] ??= Object.assign(document.createElement('div'), { className: 'panel split-race-start' }));
      if (line.parentElement !== part) part.append(line);
      const text = starts[i] ?? '';
      if (line.textContent !== text) line.textContent = text;
      line.hidden = !text;
    });
  }
}
