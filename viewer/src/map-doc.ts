/**
 * What the documents of a player's changes to a map have in common, the road styles (road-changes.ts) and the placed
 * objects (object-doc.ts). Pure, shared with the viewer's server.
 *
 * - One document per system of coordinates (`mapDocId`), so changes show from every start block.
 * - `revision` is new with each save and `replaces` names the one the save was made from. A store refuses a save that
 *   was made from another revision than the one it has (`assertReplaces`), so two tabs cannot overwrite each other.
 */
import type { LocalFrame } from '../../tools/lib/tmerc.ts';

export interface Revisioned {
  revision: string;
  /** The revision this one was made from; absent in the first. */
  replaces?: string;
}

/** The document of a map: `lv95` for every Swiss map (a place has the same coordinates in each), else one per projection. */
export const mapDocId = (projection: Pick<LocalFrame, 'lat0' | 'lon0'> | undefined): string =>
  projection ? `local-${[projection.lat0, projection.lon0].map((v, i) => `${(v < 0 ? 'sw' : 'ne')[i]}${Math.abs(v).toFixed(5).replace('.', '-')}`).join('-')}` : 'lv95';

/** A new id that starts with `letter`. */
export const newId = (letter: string): string =>
  `${letter}-${Date.now().toString(36)}-${Math.floor(Math.random() * 36 ** 6)
    .toString(36)
    .padStart(6, '0')}`;
export const newRevision = (): string => newId('r');

/**
 * Refuses a document that would overwrite a save it does not know: when the stored one has a `revision`, the new one
 * must name it in `replaces` (road styles, placed objects; documents without revisions pass). A backend calls it right
 * before it writes.
 */
export function assertReplaces(stored: unknown, next: unknown): void {
  const revision = (stored as { revision?: unknown } | undefined)?.revision;
  if (revision !== undefined && (next as { replaces?: unknown }).replaces !== revision) throw new Error('changed meanwhile: the stored document is another revision than the one this was made from');
}

export type SaveProblem = 'conflict' | 'failed';

/** Writes `next` as a new revision made from the revision `was` (undefined: there was no document), and gives what was written. `label` starts the warning. */
export async function writeRevision<D extends Revisioned>(shelf: { read(): Promise<D | undefined>; write(doc: D): Promise<void> }, next: Omit<D, keyof Revisioned>, was: string | undefined, label: string): Promise<D | SaveProblem> {
  const { replaces: _, ...rest } = next as D;
  const doc = { ...rest, revision: newRevision(), ...(was ? { replaces: was } : {}) } as D;
  try {
    // a host's store may not compare the revisions itself
    assertReplaces(await shelf.read(), doc);
    await shelf.write(doc);
  } catch (err) {
    const there = await shelf.read().catch(() => undefined);
    // written, only the answer was lost
    if (there?.revision !== doc.revision) {
      console.warn(`${label} not saved:`, err);
      return there && there.revision !== was ? 'conflict' : 'failed';
    }
  }
  return doc;
}
