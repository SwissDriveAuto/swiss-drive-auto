import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Rect } from './geometry.ts';

/**
 * The owner's private site configuration, read in place from
 * `<data-dir>/personal/site.json` (git-ignored, never copied). Only the
 * fields the tools need are typed here.
 */
export interface SiteConfig {
  aoi: {
    center_lv95_e: number;
    center_lv95_n: number;
    size_m: number;
  };
}

export type SiteResult = { ok: true; site: SiteConfig } | { ok: false; reason: string };

export function resolveDataDir(flag: string | undefined, env: NodeJS.ProcessEnv = process.env): string {
  const dir = flag ?? env.VT_DATA_DIR;
  if (!dir) throw new Error('No data folder given: pass --data-dir <path> or set VT_DATA_DIR.');
  return path.resolve(dir);
}

export function defaultSitePath(dataDir: string): string {
  return path.join(dataDir, 'personal', 'site.json');
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Reads site.json; reports "not filled in" instead of throwing when values are missing. */
export async function readSite(file: string): Promise<SiteResult> {
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch {
    return { ok: false, reason: `site file not found: ${file}` };
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, reason: `site file is not valid JSON: ${file}` };
  }
  const aoi = (json as { aoi?: Record<string, unknown> }).aoi;
  if (!aoi || !isNum(aoi.center_lv95_e) || !isNum(aoi.center_lv95_n) || !isNum(aoi.size_m) || aoi.size_m <= 0) {
    return { ok: false, reason: 'site file is not filled in yet (aoi.center_lv95_e, aoi.center_lv95_n, aoi.size_m)' };
  }
  return { ok: true, site: json as SiteConfig };
}

/** Square area of interest centred on the site. */
export function siteRect(site: SiteConfig): Rect {
  const h = site.aoi.size_m / 2;
  const { center_lv95_e: e, center_lv95_n: n } = site.aoi;
  return { minE: e - h, minN: n - h, maxE: e + h, maxN: n + h };
}
