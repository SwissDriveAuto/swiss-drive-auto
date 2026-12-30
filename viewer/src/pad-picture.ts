/**
 * A small picture of the D-pad with the arm marked that is meant, beside its name in the help and the notes: "D-pad →" alone does not
 * say to everybody where that is on the gamepad. It works on the finished text, so every text that names the D-pad can have it; names of other
 * buttons ("RB", "X") are printed on the gamepad and stay as they are.
 */
import { buttonName } from './bindings.ts';

/** The buttons of the D-pad in the standard mapping, each with its arm in a picture of 16 × 16. */
const ARMS: readonly (readonly [button: number, arm: string])[] = [
  [12, 'M6 1h4v5H6z'],
  [13, 'M6 10h4v5H6z'],
  [14, 'M1 6h5v4H1z'],
  [15, 'M10 6h5v4h-5z'],
];
const CROSS = 'M6 1h4v5h5v4h-5v5H6v-5H1V6h5z';

export interface TextPart {
  text: string;
  /** The button of the D-pad that it names. */
  button?: number;
}

/** `text` cut at the names of the D-pad's arms, in the active language. */
export function padParts(text: string): TextPart[] {
  let parts: TextPart[] = [{ text }];
  for (const [button] of ARMS) {
    const name = buttonName(button);
    parts = parts.flatMap((p) => (p.button !== undefined ? [p] : p.text.split(name).flatMap((piece, i) => [...(i ? [{ text: name, button }] : []), ...(piece ? [{ text: piece }] : [])])));
  }
  return parts;
}

function picture(button: number): SVGSVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('class', 'dpad-picture');
  // (the name stands beside it)
  svg.setAttribute('aria-hidden', 'true');
  for (const [d, name] of [[CROSS, 'cross'], [ARMS.find(([b]) => b === button)![1], 'arm']] as const) {
    const path = svg.appendChild(document.createElementNS(NS, 'path'));
    path.setAttribute('d', d);
    path.setAttribute('class', name);
  }
  return svg;
}

/** Writes `text` into `el`, with the pictures. */
export function writePadText(el: HTMLElement, text: string): void {
  el.replaceChildren(
    ...padParts(text).map((p) => {
      if (p.button === undefined) return p.text;
      const name = document.createElement('span');
      name.className = 'dpad-name';
      name.append(picture(p.button), p.text);
      return name;
    }),
  );
}
