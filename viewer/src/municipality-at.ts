/**
 * In which municipality of Switzerland or Liechtenstein a place lies, and in which country elsewhere. No page and no three.js: for servers and tools
 * too. The borders (400 KB) are in this module alone, the entry `./municipalities` of the package; the game loads it
 * only for the places of the player's own races (own-race-places.ts).
 */
import { lv95ToWgs84 } from '../../tools/lib/lv95.ts';
import { countriesAt } from './country-at.ts';
import { MUNICIPALITIES, MUNICIPALITY_BORDERS, MUNICIPALITY_BORDERS_ORIGIN, MUNICIPALITY_BORDERS_UNIT } from './municipalities-data.ts';

export interface Municipality {
  /** Its name as the source writes it, for example `Wil (SG)`. */
  name: string;
  /** Two letters, `TI`; undefined outside Switzerland. */
  canton?: string;
  /** ISO code: `CH`, `LI`, and `DE` and `IT` for the two enclaves. */
  country: string;
}

interface Border {
  /** The municipality on this side, looking along the line; undefined: none. */
  left: Municipality | undefined;
  right: Municipality | undefined;
  minN: number;
  maxN: number;
  maxE: number;
  /** Flat e, n, in units. */
  line: Int32Array;
}

let borders: Border[] | undefined;
const STEP = 100;

/** Undoes `packBorders` (tools/blocks/municipalities.ts), in steps of `STEP` borders. */
function* decoding(): Generator<undefined, Border[]> {
  const all = MUNICIPALITIES.split('\n').map((row): Municipality => {
    const [name, region] = row.split('|') as [string, string];
    return region === region.toUpperCase() ? { name, canton: region, country: 'CH' } : { name, country: region.toUpperCase() };
  });
  const packed = atob(MUNICIPALITY_BORDERS);
  yield;
  // (`Uint8Array.from` takes ten times as long)
  const bytes = new Uint8Array(packed.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = packed.charCodeAt(i);
  yield;
  let at = 0;
  const read = (): number => {
    let v = 0;
    for (let f = 1; ; f *= 128) {
      const b = bytes[at++]!;
      v += (b & 127) * f;
      if (b < 128) return v;
    }
  };
  const signed = (): number => {
    const v = read();
    return v % 2 ? -(v + 1) / 2 : v / 2;
  };
  const out: Border[] = [];
  let [e, n, left] = [0, 0, 0];
  while (at < bytes.length) {
    left += signed();
    const right = left + signed();
    const line = new Int32Array(read() * 2);
    let [minN, maxN, maxE] = [Infinity, -Infinity, -Infinity];
    for (let i = 0; i < line.length; i += 2) {
      line[i] = e += signed();
      line[i + 1] = n += signed();
      minN = Math.min(minN, n);
      maxN = Math.max(maxN, n);
      maxE = Math.max(maxE, e);
    }
    out.push({ left: all[left], right: all[right], minN, maxN, maxE, line });
    if (out.length % STEP === 0) yield;
  }
  return out;
}

/** Reads the borders now, for a page that must not stop for it (about 0.1 s): `rest` is awaited between short steps, and ends the reading when it answers false. Without it the first `municipalityAt` reads them. */
export async function readBorders(rest: () => Promise<boolean | void>): Promise<void> {
  if (borders) return;
  const steps = decoding();
  let step = steps.next();
  for (; !step.done; step = steps.next()) if ((await rest()) === false) return;
  borders ??= step.value;
}

function decode(): Border[] {
  const steps = decoding();
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/**
 * The municipality at a place in LV95, right to about 20 m at its borders. Undefined where there is none, never the
 * nearest one: abroad, on the parts of the large lakes that belong to no municipality, and on the few pieces of land that
 * two municipalities share.
 */
export function municipalityAt(place: { e: number; n: number }): Municipality | undefined {
  borders ??= decode();
  const e = (place.e - MUNICIPALITY_BORDERS_ORIGIN.e) / MUNICIPALITY_BORDERS_UNIT;
  const n = (place.n - MUNICIPALITY_BORDERS_ORIGIN.n) / MUNICIPALITY_BORDERS_UNIT;
  // the first border east of the place has the place on one of its sides
  let nearest = Infinity;
  let found: Municipality | undefined;
  for (const b of borders) {
    if (n < b.minN || n > b.maxN || e > b.maxE) continue;
    const { line } = b;
    for (let i = 0; i + 3 < line.length; i += 2) {
      const [e0, n0, e1, n1] = [line[i]!, line[i + 1]!, line[i + 2]!, line[i + 3]!];
      if (n0 > n === n1 > n) continue;
      const at = e0 + ((n - n0) * (e1 - e0)) / (n1 - n0);
      if (at <= e || at >= nearest) continue;
      nearest = at;
      found = n1 > n0 ? b.left : b.right;
    }
  }
  return found;
}

/**
 * The country of a place in LV95, as ISO code: exactly for Switzerland (its lakes too) and Liechtenstein, of the other
 * countries that the engine knows (country-at.ts) to about 2 km. Undefined where two of those are too near to tell, and
 * where none is.
 */
export function countryAt(place: { e: number; n: number }): string | undefined {
  const home = municipalityAt(place);
  if (home) return home.country;
  const countries = countriesAt(lv95ToWgs84(place));
  return countries.length === 1 ? countries[0] : undefined;
}
