/**
 * The folder with the downloaded objects. Everything lies directly in it: `objects.json`, which says what is there, and
 * the files that it names, each called by its SHA-256. No name in it comes from a release.
 *
 * `objects.json` is replaced in one step, so a reader sees the old objects or the new ones. It also has the record of the
 * files that this code wrote. Only those are ever replaced or deleted.
 */
import { lstat, readdir, readFile, realpath, unlink } from 'node:fs/promises';
import path from 'node:path';
import { formatId } from '../lib/format-id.ts';
import { withLock, writeAtomic } from '../lib/lock.ts';
import { isObj } from '../object/report.ts';
import { LICENCE_TXT, MODEL_GLB, type ObjectFile } from '../object/standard.ts';
import { WorkshopError } from './errors.ts';
import { isId } from './list.ts';
import { creditsText, isSha256, type ObjectFiles, type ReleaseFile } from './release-format.ts';
import { sha256 } from './source.ts';

const STATE_FILE = 'objects.json';
const LOCK_FILE = 'update.lock';
const STATE_FORMAT = formatId('workshop-objects');
/** The second only while an object is made up or gone outside: a program from before that mark reads only the first, so it refuses the folder and never shows such an object as real. */
const STATE_VERSIONS = [1, 2] as const;
const versionFor = (objects: readonly StoredObject[]): (typeof STATE_VERSIONS)[number] => (objects.some(({ object }) => (object.reality?.outside ?? 'real') !== 'real') ? 2 : 1);

/** Something that the player may want to know. `kind` stays the same, so a page can say it in its own language; `text` is English. */
export interface Note {
  kind:
    /** The list names an object that the release does not have. */
    | 'unknown'
    /** The release has nothing of the list. */
    | 'nothing'
    /** A file of the object is missing, too large or not the one that the release names: left out. */
    | 'file'
    /** It does not pass the object standard: left out. */
    | 'standard'
    /** A file that this code did not write is in its place: left out. */
    | 'blocked'
    /** The workshop has withdrawn its model: left out, and deleted when it was there. */
    | 'withdrawn'
    /** Its files are gone from the folder. */
    | 'gone';
  /** The object. */
  id?: string;
  /** The new version was left out, and the version from before is still there. */
  kept?: true;
  text: string;
}

export interface StoredObject {
  object: ObjectFile;
  country?: string;
  files: ObjectFiles;
}

export interface State {
  /** The release that the objects come from; undefined while the first download is not complete. */
  release?: string;
  objects: readonly StoredObject[];
  notes: readonly Note[];
  /** The record: the files that this code wrote, or was about to write. */
  written: readonly string[];
  /** The SHA-256 of every model that the workshop was ever seen to withdraw, sorted. Only hashes: no words of the list. */
  withdrawn: readonly string[];
}
const EMPTY: State = { objects: [], notes: [], written: [], withdrawn: [] };

export const fileNames = {
  [MODEL_GLB]: ({ sha256 }: Pick<ReleaseFile, 'sha256'>): string => `${sha256}.glb`,
  [LICENCE_TXT]: ({ sha256 }: Pick<ReleaseFile, 'sha256'>): string => `${sha256}.txt`,
} as const;
const OWN_NAME = /^[0-9a-f]{64}\.(glb|txt)$/;
/** What `writeAtomic` leaves when its process was killed. */
const UNFINISHED = /^(objects\.json|[0-9a-f]{64}\.(?:glb|txt))\.\d+\.tmp$/;

/** The files of an object with their names in the folder. */
export const filesOf = ({ files }: { files: ObjectFiles }): (ReleaseFile & { name: string })[] => [
  { ...files[MODEL_GLB], name: fileNames[MODEL_GLB](files[MODEL_GLB]) },
  ...(files[LICENCE_TXT] ? [{ ...files[LICENCE_TXT], name: fileNames[LICENCE_TXT](files[LICENCE_TXT]) }] : []),
];

const isMissing = (err: unknown): boolean => (err as NodeJS.ErrnoException).code === 'ENOENT';

/** What has this name in the folder; a link is not followed. */
const look = (dir: string, name: string) =>
  lstat(path.join(dir, name)).catch((err: unknown) => {
    if (isMissing(err)) return undefined;
    throw err;
  });

/** The bytes of the file when it is complete and right; `wrong`: it has other contents; `other`: a link or a folder has its name. */
export async function readFileOf(dir: string, { name, size, sha256: hash }: ReleaseFile & { name: string }): Promise<Uint8Array | 'wrong' | 'other' | undefined> {
  const found = await look(dir, name);
  if (!found) return undefined;
  if (!found.isFile()) return 'other';
  if (found.size !== size) return 'wrong';
  const bytes = await readFile(path.join(dir, name));
  return sha256(bytes) === hash ? bytes : 'wrong';
}

/** The objects without those whose model is withdrawn. */
export const notWithdrawn = (objects: readonly StoredObject[], withdrawn: readonly string[]): StoredObject[] => {
  const hashes = new Set(withdrawn);
  return objects.filter(({ files }) => !hashes.has(files[MODEL_GLB].sha256));
};

/** What the folder has. An object with a withdrawn model is never in it, so nobody who reads the folder can show one. */
export async function readState(dir: string): Promise<State> {
  const wrong = (): never => {
    throw new WorkshopError('folder', `${path.join(dir, STATE_FILE)} is not a file of the workshop objects that this version can read. Use another folder, or move this file away.`);
  };
  const found = await look(dir, STATE_FILE);
  if (!found) return EMPTY;
  if (!found.isFile()) return wrong();
  let json: unknown;
  try {
    json = JSON.parse(await readFile(path.join(dir, STATE_FILE), 'utf8'));
  } catch (err) {
    if (err instanceof SyntaxError) return wrong();
    throw err;
  }
  if (!isObj(json) || json.format !== STATE_FORMAT || !(STATE_VERSIONS as readonly unknown[]).includes(json.version)) return wrong();
  const { release, objects, notes, written, withdrawn = [] } = json;
  const isFile = (f: unknown): boolean => isObj(f) && isSha256(f.sha256) && Number.isInteger(f.size);
  const isStored = (o: unknown): boolean => isObj(o) && isObj(o.object) && isId(o.object.id) && isObj(o.files) && isFile(o.files[MODEL_GLB]) && (o.files[LICENCE_TXT] === undefined || isFile(o.files[LICENCE_TXT]));
  if ((release !== undefined && !isSha256(release)) || !Array.isArray(objects) || !objects.every(isStored) || !Array.isArray(notes) || !notes.every(isObj)) return wrong();
  if (!Array.isArray(written) || !written.every((name) => typeof name === 'string' && OWN_NAME.test(name))) return wrong();
  if (!Array.isArray(withdrawn) || !withdrawn.every(isSha256)) return wrong();
  return { ...(release === undefined ? {} : { release: release as string }), objects: notWithdrawn(objects as StoredObject[], withdrawn), notes: notes as unknown as Note[], written: written as string[], withdrawn };
}

export const writeState = (dir: string, { release, objects, notes, written, withdrawn }: State): Promise<void> =>
  writeAtomic(path.join(dir, STATE_FILE), `${JSON.stringify({ format: STATE_FORMAT, version: versionFor(objects), release, objects, notes, written, ...(withdrawn.length ? { withdrawn } : {}) })}\n`);

export const writeOwn = (dir: string, name: string, bytes: Uint8Array): Promise<void> => writeAtomic(path.join(dir, name), bytes);

/** Deletes files of the record, except `keep`. The names that are left in the record come back. */
export async function removeOwn(dir: string, written: readonly string[], keep: ReadonlySet<string>): Promise<string[]> {
  const left: string[] = [];
  for (const name of written) {
    const found = await look(dir, name);
    if (!found) continue;
    // (a link or a folder with this name is somebody else's)
    if (!found.isFile()) continue;
    // a file that cannot be deleted now stays in the record, for the next time
    if (keep.has(name) || !(await unlink(path.join(dir, name)).then(() => true, isMissing))) left.push(name);
  }
  return left;
}

/** Deletes what a killed process left half written. */
export async function removeUnfinished(dir: string, state: State): Promise<void> {
  if (state === EMPTY) return;
  const own = new Set([STATE_FILE, ...state.written]);
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const name = UNFINISHED.exec(entry.name)?.[1];
    if (name && own.has(name) && entry.isFile()) await unlink(path.join(dir, entry.name)).catch(() => {});
  }
}

/** Runs `fn` while nobody else changes the folder, which must exist. It does not wait: an update can take minutes. */
export async function locked<T>(dir: string, fn: (dir: string) => Promise<T>): Promise<T> {
  const real = await realpath(dir);
  let started = false;
  try {
    return await withLock(path.join(real, LOCK_FILE), 'the folder of the workshop objects', () => {
      started = true;
      return fn(real);
    }, { waitMs: 0 });
  } catch (err) {
    // (an error of the disk has a code)
    if (started || (err as NodeJS.ErrnoException).code) throw err;
    throw new WorkshopError('busy', (err as Error).message, { cause: err });
  }
}

export interface LocalFile extends ReleaseFile {
  /** Absolute. */
  path: string;
}
export interface WorkshopObject {
  /** As in its `object.json`: name, author, licence, sources, size, collision and, when it stands somewhere, `place`. */
  object: ObjectFile;
  /** Two small letters, when it is known. */
  country?: string;
  model: LocalFile;
  /** The text of its licence, to show with the credits. */
  licenceText?: LocalFile;
}
export interface WorkshopObjects {
  release: string;
  objects: WorkshopObject[];
  /** Of the last update, and what is gone since. */
  notes: Note[];
  /** Plain text to show to players: names in it are words of strangers. */
  credits: string;
}

export function objectsOf(dir: string, { release, objects, notes }: State & { release: string }): WorkshopObjects {
  const local = (file: ReleaseFile, name: string): LocalFile => ({ ...file, path: path.join(dir, name) });
  return {
    release,
    objects: objects.map(({ object, country, files }) => {
      const text = files[LICENCE_TXT];
      return {
        object,
        ...(country === undefined ? {} : { country }),
        model: local(files[MODEL_GLB], fileNames[MODEL_GLB](files[MODEL_GLB])),
        ...(text ? { licenceText: local(text, fileNames[LICENCE_TXT](text)) } : {}),
      };
    }),
    notes: [...notes],
    credits: objects.length ? creditsText(objects.map(({ object, files }) => ({ ...object, files })), objects.some(({ object }) => object.place), (hash) => `${hash}.txt`) : '',
  };
}

/**
 * The objects that are there, without a connection; undefined when none were downloaded yet. It looks whether each file
 * is there and has its size; whoever loads a model compares its SHA-256.
 */
export async function readObjects(folder: string): Promise<WorkshopObjects | undefined> {
  const dir = await realpath(folder).catch((err: unknown) => {
    if (isMissing(err)) return undefined;
    throw err;
  });
  if (dir === undefined) return undefined;
  const state = await readState(dir);
  if (state.release === undefined) return undefined;
  const there: StoredObject[] = [];
  const gone: Note[] = [];
  for (const stored of state.objects) {
    const found = await Promise.all(filesOf(stored).map(async ({ name, size }) => ((s) => s?.isFile() === true && s.size === size)(await look(dir, name))));
    if (found.every(Boolean)) there.push(stored);
    else gone.push({ kind: 'gone', id: stored.object.id, text: 'its files are not in the folder any more: the next update gets them again' });
  }
  return objectsOf(dir, { ...state, release: state.release, objects: there, notes: [...state.notes, ...gone] });
}

/** Removes all objects: the files of the record and `objects.json`, also what it remembers as withdrawn (the next update reads that list first). Everything else in the folder stays. */
export async function removeObjects(folder: string): Promise<void> {
  const dir = await realpath(folder).catch((err: unknown) => {
    if (isMissing(err)) return undefined;
    throw err;
  });
  if (dir === undefined || !(await look(dir, STATE_FILE))) return;
  await locked(dir, async () => {
    const state = await readState(dir);
    const { written } = state;
    // first the objects, then their files: a reader never sees an object without its file
    await writeState(dir, { ...EMPTY, written });
    await removeUnfinished(dir, state);
    const left = await removeOwn(dir, written, new Set());
    if (left.length) await writeState(dir, { ...EMPTY, written: left });
    else await unlink(path.join(dir, STATE_FILE));
  });
}
