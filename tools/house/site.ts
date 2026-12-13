import { readFileSync } from 'node:fs';

/**
 * The house part of the owner's private site file (`data/personal/site.json`),
 * read in place. Only the fields the house tools need are typed here.
 */
export interface HouseSite {
  egid?: number | null;
  lv95_e: number;
  lv95_n: number;
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function readHouseSite(file: string): HouseSite {
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new Error(`cannot read site file ${file}: ${(e as Error).message}`);
  }
  const house = (json as { house?: Record<string, unknown> }).house;
  if (!house || !isNum(house.lv95_e) || !isNum(house.lv95_n)) throw new Error(`site file ${file} has no house.lv95_e / house.lv95_n`);
  return { lv95_e: house.lv95_e, lv95_n: house.lv95_n, egid: isNum(house.egid) ? house.egid : null };
}
