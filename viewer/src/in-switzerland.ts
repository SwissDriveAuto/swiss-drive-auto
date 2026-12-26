/**
 * Whether a place lies in Switzerland or Liechtenstein, whose road paint
 * differs from that of their neighbours (yellow pedestrian crossings). Decided
 * by the place alone, from the border in the engine (swiss-border.ts): so it
 * works in every map, across the border, with swisstopo data or without, and
 * no map needs a build for it. Right to about 20 m.
 */
import { wgs84ToLv95, type Wgs84 } from '../../tools/lib/lv95.ts';
import { localToWgs84, type LocalFrame } from '../../tools/lib/tmerc.ts';
import { decodeLine } from '../../tools/blocks/overview-format.ts';
import { SWISS_BORDER, SWISS_BORDER_FRAME } from './swiss-border.ts';

/** The edges of the border (e0, n0, e1, n1), by the rows of `ROW` m that they pass; decoded at the first question. */
let rows: Map<number, number[]> | undefined;
const ROW = 1000;

function borderRows(): Map<number, number[]> {
  const { unit, anchor } = SWISS_BORDER_FRAME;
  const out = new Map<number, number[]>();
  for (const text of SWISS_BORDER.split('\n')) {
    const l = decodeLine(text.split(' ').map(Number)).map((v, i) => v * unit + (i % 2 ? anchor.n : anchor.e));
    for (let i = 0; i + 3 < l.length; i += 2) {
      const [n0, n1] = [l[i + 1]!, l[i + 3]!];
      for (let r = Math.floor(Math.min(n0, n1) / ROW); r <= Math.floor(Math.max(n0, n1) / ROW); r++) {
        const row = out.get(r) ?? [];
        out.set(r, row);
        row.push(l[i]!, n0, l[i + 2]!, n1);
      }
    }
  }
  return out;
}

/** Whether (e, n), LV95, lies in Switzerland or Liechtenstein. */
export function lv95InSwitzerland(e: number, n: number): boolean {
  const row = (rows ??= borderRows()).get(Math.floor(n / ROW)) ?? [];
  let inside = false;
  for (let i = 0; i < row.length; i += 4) {
    const [e0, n0, e1, n1] = [row[i]!, row[i + 1]!, row[i + 2]!, row[i + 3]!];
    if (n0 > n !== n1 > n && e < e0 + ((e1 - e0) * (n - n0)) / (n1 - n0)) inside = !inside;
  }
  return inside;
}

/** The same for any place on Earth. */
export function wgs84InSwitzerland(w: Wgs84): boolean {
  // the formulas of LV95 hold only around Switzerland
  if (w.lat < 45 || w.lat > 48.5 || w.lon < 5 || w.lon > 11.5) return false;
  const { e, n } = wgs84ToLv95(w);
  return lv95InSwitzerland(e, n);
}

/** The same for the places (x, z) of a world: in LV95, or in its own local frame (`projection`). */
export function inSwitzerland(origin: { e0: number; n0: number }, projection?: LocalFrame): (x: number, z: number) => boolean {
  return (x, z) => {
    const p = { e: origin.e0 + x, n: origin.n0 - z };
    if (!projection) return lv95InSwitzerland(p.e, p.n);
    return wgs84InSwitzerland(localToWgs84(projection, p));
  };
}
