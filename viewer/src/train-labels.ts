/**
 * What a person reads about trains over their picture: a label at the train that they look at, with the button and the
 * way it goes, and on the split screen the line of keys (a player alone has it with the keys of the car). An element for
 * each part of the screen; the page is written to only when a text changes, and the label moves by a transform.
 */
import { Vector3, type PerspectiveCamera } from 'three';
import type { Part } from './split-layout.ts';
import { personColour } from './people.ts';

/** The label stands on the train, at the place that is looked at, inside this part of the picture (shares of the height; the boxes of the game are at the top), this far from its sides, px. */
const PLACE = { top: 0.3, bottom: 0.68, side: 130 } as const;

interface View {
  root: HTMLElement;
  label: HTMLButtonElement;
  line: HTMLElement;
}

const p = new Vector3();

export class TrainLabels {
  readonly root = document.createElement('div');
  private parts: readonly Part[] | undefined;
  private views: View[] = [];
  private readonly onTap: (person: number) => void;

  /** `onTap`: a label was touched (on a touch screen it is the button). */
  constructor(onTap: (person: number) => void) {
    this.root.id = 'train-labels';
    this.onTap = onTap;
  }

  /** Per frame, first: where the pictures are. True when all labels and lines are new, and empty. */
  place(parts: readonly Part[]): boolean {
    if (parts === this.parts) return false;
    this.parts = parts;
    this.views = parts.map((part, i) => {
      const root = Object.assign(document.createElement('div'), { className: 'train-part' });
      if (parts.length > 1) root.style.setProperty('--person', personColour(i));
      Object.assign(root.style, { left: `${part.x}px`, top: `${part.y}px`, width: `${part.width}px`, height: `${part.height}px` });
      const label = Object.assign(document.createElement('button'), { type: 'button', tabIndex: -1, className: 'panel train-label', hidden: true });
      label.addEventListener('click', () => this.onTap(i));
      const line = Object.assign(document.createElement('div'), { className: 'panel small train-line', hidden: true });
      root.append(label, line);
      return { root, label, line };
    });
    this.root.replaceChildren(...this.views.map((v) => v.root));
    return true;
  }

  /** The label of a person for filling, shown or hidden; `touch`: it is a button for the finger. */
  label(person: number, shown: boolean, touch: boolean): HTMLElement | undefined {
    const el = this.views[person]?.label;
    if (!el) return undefined;
    el.replaceChildren();
    el.hidden = !shown;
    el.classList.toggle('touch', touch);
    return el;
  }

  /** The line of keys of a person in their part, for filling. */
  line(person: number, shown: boolean): HTMLElement | undefined {
    const el = this.views[person]?.line;
    if (!el) return undefined;
    el.replaceChildren();
    el.hidden = !shown;
    return el;
  }

  /** Fades the line of a person out, or shows it again. */
  quiet(person: number, on: boolean): void {
    this.views[person]?.line.classList.toggle('quiet', on);
  }

  /** Per frame: the label of a person goes to a place on the train. */
  move(person: number, at: Vector3, camera: PerspectiveCamera): void {
    const part = this.parts?.[person];
    const el = this.views[person]?.label;
    if (!part || !el) return;
    p.copy(at).project(camera);
    const side = Math.min(PLACE.side, part.width / 2);
    const x = Math.max(side, Math.min(part.width - side, ((p.x + 1) / 2) * part.width));
    const y = Math.max(part.height * PLACE.top, Math.min(part.height * PLACE.bottom, ((1 - p.y) / 2) * part.height));
    el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
  }
}
