/** What the check says about an object. Browser-safe. */

/** The rules an object can break; the text of a problem may change, these stay. */
export type Rule =
  | 'zip' | 'zip-size' | 'path' | 'files'
  | 'json' | 'format' | 'id' | 'kind' | 'name' | 'size' | 'author' | 'licence' | 'sources' | 'real' | 'place' | 'collision' | 'vehicle' | 'garage' | 'reality'
  | 'glb' | 'file-size' | 'outside-link' | 'content' | 'compression' | 'geometry' | 'triangles' | 'materials' | 'images' | 'image-size' | 'model-size' | 'origin'
  | 'part' | 'wheel' | 'vehicle-size' | 'paint';

export interface Finding {
  rule: Rule;
  /** The file, and the field or part in it. */
  where: string;
  /** What is wrong. */
  problem: string;
  /** What to do. */
  fix: string;
}

export class Findings {
  readonly problems: Finding[] = [];
  readonly notes: Finding[] = [];

  problem(rule: Rule, where: string, problem: string, fix: string): void {
    this.problems.push({ rule, where: cleanText(where), problem: cleanText(problem), fix });
  }
  note(rule: Rule, where: string, problem: string, fix: string): void {
    this.notes.push({ rule, where: cleanText(where), problem: cleanText(problem), fix });
  }
}

/** Text from a file on its way into a message: short, and without control characters (a terminal obeys some). */
export const cleanText = (s: string): string => s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?').slice(0, 300);

/** A value from a file as text for a message. (`String` calls a `toString` that the file itself can bring.) */
export function textOf(v: unknown): string {
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v) ?? 'nothing';
  } catch {
    return 'something with too many levels';
  }
}

export const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const isNum = (v: unknown, min = -Infinity, max = Infinity): v is number => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

/** Bytes for people. */
export const bytesText = (n: number): string => (n >= 1024 * 1024 ? `${+(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} kB`);
