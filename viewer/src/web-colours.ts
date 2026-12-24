/** The named colours of the web, and reading a colour that somebody typed. */
import { Color } from 'three';

const NAMES = Color.NAMES as Readonly<Record<string, number>>;

/** About two dozen that look good on a vehicle, by hue; the rest is behind "More colours". */
export const VEHICLE_COLOURS: readonly string[] = [
  'crimson', 'red', 'darkred', 'orangered', 'darkorange', 'gold', 'yellow', 'limegreen', 'forestgreen', 'darkgreen', 'teal', 'turquoise',
  'deepskyblue', 'royalblue', 'mediumblue', 'navy', 'purple', 'deeppink', 'saddlebrown', 'white', 'silver', 'gray', 'darkslategray', 'black',
];

/** Second names of a colour in the list: shown once, under the other name. */
const isSecondName = (name: string): boolean => name.includes('grey') || name === 'aqua' || name === 'fuchsia';

/** Sorts by hue in twelve steps, light to dark in each; the greys and what is nearly white come last. */
function order(name: string): number {
  const { h, s, l } = new Color(NAMES[name]).getHSL({ h: 0, s: 0, l: 0 }, 'srgb');
  return (s < 0.1 || l > 0.93 ? 12 : Math.round(h * 12) % 12) - l * 0.99;
}

/** Every named colour, each once. */
export const ALL_COLOURS: readonly string[] = Object.keys(NAMES).filter((name) => !isSecondName(name)).sort((a, b) => order(a) - order(b));

export const colourOf = (name: string): number => NAMES[name]!;

/** A colour as a code: `#c0392b`. */
export const colourCode = (v: number): string => `#${v.toString(16).padStart(6, '0')}`;

/** The colour in a typed text: a code (`#c0392b`, `c0392b`, `#c33`) or the name of a web colour, in small or capital letters. */
export function parseColour(text: string): number | undefined {
  const word = text.toLowerCase().replace(/\s+/g, '');
  if (Object.hasOwn(NAMES, word)) return NAMES[word];
  const digits = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(word)?.[1];
  if (!digits) return undefined;
  return parseInt(digits.length === 3 ? digits.replace(/./g, '$&$&') : digits, 16);
}
