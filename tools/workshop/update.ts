/** Brings the folder up to date with a release: see README.md. */
import { mkdir } from 'node:fs/promises';
import { fileKey } from '../blocks/publish-format.ts';
import { mapPool } from '../lib/http.ts';
import { checkFiles } from '../object/check.ts';
import { checkObjectJson } from '../object/object-json.ts';
import { bytesText, Findings } from '../object/report.ts';
import { KINDS, LICENCE_TXT, MODEL_GLB, OBJECT_FORMAT, OBJECT_JSON, OBJECT_VERSION, PACKAGE_LIMITS, type ObjectFile, type ObjectPlace } from '../object/standard.ts';
import { throwIfStopped, WorkshopError } from './errors.ts';
import { filesOf, locked, objectsOf, readFileOf, readState, removeOwn, removeUnfinished, writeOwn, writeState, type Note, type State, type StoredObject, type WorkshopObjects } from './folder.ts';
import { ALL, chooser, type Choice } from './list.ts';
import { foreign, INDEX_FIELDS, type Changes, type ObjectFiles, type ReleasedObject, type ReleaseFile } from './release-format.ts';
import { openRelease, verified, type Source } from './source.ts';

/** What one choice may have, when the caller says nothing else. */
export const UPDATE_LIMITS = { objects: 10_000, bytes: 1024 ** 3 } as const;
const AT_ONCE = 4;

/** What is still to download, and how much of it came. */
export interface Progress {
  files: number;
  allFiles: number;
  bytes: number;
  allBytes: number;
}

export interface UpdateOptions {
  /** A folder only for these objects; it is made when it is missing. */
  dir: string;
  source: Source;
  /** Default: everything. */
  choice?: Choice;
  /** The id of a release, or at least the first 8 signs of it. Default: the newest. */
  release?: string | undefined;
  limits?: Partial<Record<keyof typeof UPDATE_LIMITS, number>>;
  /** Stops the update; what came completely is not downloaded again. */
  signal?: AbortSignal | undefined;
  /** Called often: for every piece that comes. */
  onProgress?: (progress: Progress) => void;
}
export interface Updated extends WorkshopObjects {
  /** Compared with the objects that were there before. */
  changes: Changes;
  /** What was downloaded now. */
  downloaded: { files: number; bytes: number };
}

type Wanted = ReleaseFile & { name: string; key: string };
interface Candidate {
  id: string;
  object: ObjectFile;
  country?: string;
  files: ObjectFiles;
  /** Why it is left out. */
  note?: Note;
}

const leftOut = (id: string, kind: Note['kind'], text: string): Note => ({ kind, id, text });
const wantedOf = (candidate: Candidate): Wanted[] => filesOf(candidate).map((file) => ({ ...file, key: fileKey(file.sha256, file.name) }));

/** An object as its `object.json` would be, checked as far as it goes without the model: then a bad one is not even downloaded. */
function candidateOf(released: ReleasedObject, record: { country?: string; place: ObjectPlace } | undefined): Candidate {
  const { id, files } = released;
  const fields = released as unknown as Record<string, unknown>;
  const object = {
    format: OBJECT_FORMAT,
    version: OBJECT_VERSION,
    ...Object.fromEntries(INDEX_FIELDS.filter((field) => fields[field] !== undefined).map((field) => [field, fields[field]])),
    ...(record ? { place: record.place } : {}),
  } as unknown as ObjectFile;
  const candidate: Candidate = { id, object, files, ...(record?.country === undefined ? {} : { country: record.country }) };
  const bad = (text: string): Candidate => ({ ...candidate, note: leftOut(id, 'standard', text) });
  const out = new Findings();
  try {
    if (Buffer.byteLength(JSON.stringify(object)) > PACKAGE_LIMITS.json) return bad(`its fields have more than ${bytesText(PACKAGE_LIMITS.json)}`);
    if (!checkObjectJson(object, files[LICENCE_TXT] !== undefined, out)) return bad(`${out.problems[0]!.where}: ${out.problems[0]!.problem}`);
  } catch {
    // (fields that are nested too deep)
    return bad('its fields cannot be read');
  }
  const max = KINDS[object.kind].bytes;
  return files[MODEL_GLB].size > max ? bad(`${MODEL_GLB} has ${bytesText(files[MODEL_GLB].size)}, more than ${bytesText(max)}`) : candidate;
}

/** The object as it is kept, without the signs that turn the direction of writing. */
function clean(object: ObjectFile): ObjectFile {
  return {
    ...object,
    name: foreign(object.name),
    author: foreign(object.author),
    sources: object.sources.map(({ use, title, author, url, licence }) => ({
      use,
      title: foreign(title),
      ...(url === undefined ? {} : { url }),
      // (of what only gave the measures, the standard does not look at these two)
      ...(use === 'measure' ? {} : { author: foreign(author!), licence: licence! }),
    })),
  };
}

/** Checks an object with its files in the folder. */
async function check(dir: string, candidate: Candidate): Promise<StoredObject | Note> {
  const { id, object, country, files, note } = candidate;
  if (note) return note;
  const parts = new Map<string, Uint8Array>([[OBJECT_JSON, new TextEncoder().encode(JSON.stringify(object))]]);
  for (const file of filesOf(candidate)) {
    const bytes = await readFileOf(dir, file);
    if (!(bytes instanceof Uint8Array)) return leftOut(id, 'file', `${file.name} is not in the folder as the release names it`);
    parts.set(file.name.endsWith('.glb') ? MODEL_GLB : LICENCE_TXT, bytes);
  }
  const [problem] = checkFiles(parts, id).problems;
  if (problem) return leftOut(id, 'standard', `${problem.where}: ${problem.problem}`);
  return { object: clean(object), ...(country === undefined ? {} : { country }), files };
}

function changesBetween(before: readonly StoredObject[], after: readonly StoredObject[]): Changes {
  const texts = (objects: readonly StoredObject[]): Map<string, string> => new Map(objects.map((o) => [o.object.id, JSON.stringify(o)]));
  const [old, now] = [texts(before), texts(after)];
  return {
    new: [...now.keys()].filter((id) => !old.has(id)),
    changed: [...now].filter(([id, text]) => old.has(id) && old.get(id) !== text).map(([id]) => id),
    removed: [...old.keys()].filter((id) => !now.has(id)),
  };
}

/**
 * Downloads what is new or changed in a release, and removes what is no longer in it or no longer chosen. A bad object is
 * left out with a note; when its earlier version is there, that one stays. Every other error is thrown (`WorkshopError`
 * says which kind), and then the objects from before are still there.
 */
export async function updateObjects({ dir: folder, source, choice = ALL, release: wantedRelease, limits, signal, onProgress }: UpdateOptions): Promise<Updated> {
  throwIfStopped(signal);
  await mkdir(folder, { recursive: true });
  return locked(folder, async (dir) => {
    const before = await readState(dir);
    const release = await openRelease(source, wantedRelease, { signal });
    const notes: Note[] = [];

    // ---- the choice ----
    const records = new Map(release.places.map((record) => [record.id, record]));
    const takes = chooser(choice);
    const candidates = release.objects.filter(({ id, kind }) => takes({ id, kind, country: records.get(id)?.country })).map((o) => candidateOf(o, records.get(o.id)));
    if (choice.objects !== 'all') {
      const has = new Set(release.objects.map(({ id }) => id));
      for (const id of new Set(choice.objects)) if (!has.has(id)) notes.push(leftOut(id, 'unknown', 'the release does not have it'));
    }
    if (!candidates.length) notes.push({ kind: 'nothing', text: 'the release has no object of the list' });
    const max = { ...UPDATE_LIMITS, ...limits };
    const files = new Map(candidates.filter((c) => !c.note).flatMap(wantedOf).map((file) => [file.name, file]));
    const size = [...files.values()].reduce((sum, file) => sum + file.size, 0);
    if (candidates.length > max.objects || size > max.bytes) throw new WorkshopError('limit', `the list takes ${candidates.length} object(s) with ${bytesText(size)}. At most ${max.objects} with ${bytesText(max.bytes)} are allowed: choose fewer.`);

    // ---- the files that are missing ----
    await removeUnfinished(dir, before);
    let written = new Set(before.written);
    const missing: Wanted[] = [];
    const failed = new Map<string, Omit<Note, 'id'>>();
    for (const file of files.values()) {
      throwIfStopped(signal);
      const there = await readFileOf(dir, file);
      if (there === undefined || (there === 'wrong' && written.has(file.name))) missing.push(file);
      else if (!(there instanceof Uint8Array)) failed.set(file.name, { kind: 'blocked', text: `a file that is not from the workshop has the name ${file.name} in the folder` });
    }
    const downloaded = { files: 0, bytes: 0 };
    if (missing.length) {
      // in the record before they are written: also when this process is killed, the next one knows whose they are
      written = new Set([...written, ...missing.map(({ name }) => name)]);
      await writeState(dir, { ...before, written: [...written] });
      await fetchAll(missing);
    }

    async function fetchAll(wanted: readonly Wanted[]): Promise<void> {
      const progress: Progress = { files: 0, allFiles: wanted.length, bytes: 0, allBytes: wanted.reduce((sum, file) => sum + file.size, 0) };
      const tell = (): void => onProgress?.({ ...progress });
      tell();
      // the first real error stops the others, and all have ended before the folder is free again
      const stop = new AbortController();
      const either = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
      let error: { value: unknown } | undefined;
      await mapPool(wanted, AT_ONCE, async (file) => {
        if (error) return;
        let came = 0;
        try {
          const bytes = await verified(source, file.key, file, file.name.endsWith('.glb') ? MODEL_GLB : LICENCE_TXT, {
            signal: either,
            onBytes: (n) => {
              came += n;
              progress.bytes += n;
              tell();
            },
          });
          throwIfStopped(either);
          await writeOwn(dir, file.name, bytes);
          downloaded.files++;
          downloaded.bytes += bytes.byteLength;
        } catch (err) {
          if (!(err instanceof WorkshopError && err.code === 'file')) {
            error ??= { value: err };
            return stop.abort();
          }
          failed.set(file.name, { kind: 'file', text: err.message });
        }
        progress.files++;
        progress.bytes += file.size - came;
        tell();
      });
      if (error) throw error.value;
    }

    // ---- the check, also of what was there: a newer version of the standard can say something else ----
    const old = new Map(before.objects.map((o) => [o.object.id, o]));
    const objects: StoredObject[] = [];
    for (const candidate of candidates) {
      throwIfStopped(signal);
      const failure = candidate.note ? undefined : filesOf(candidate).map(({ name }) => failed.get(name)).find(Boolean);
      const result = failure ? { ...failure, id: candidate.id } : await check(dir, candidate);
      if ('object' in result) {
        objects.push(result);
        continue;
      }
      const earlier = old.get(candidate.id);
      const stays = earlier !== undefined && !('kind' in (await check(dir, { ...earlier, id: candidate.id })));
      if (stays) objects.push(earlier);
      notes.push(stays ? { ...result, kept: true } : result);
    }

    // ---- from here on it is not stopped any more ----
    throwIfStopped(signal);
    const state: State & { release: string } = { release: release.id, objects, notes, written: [...written] };
    if (JSON.stringify(state) !== JSON.stringify({ release: before.release, objects: before.objects, notes: before.notes, written: before.written })) await writeState(dir, state);
    // a file that is right stays when its object did not pass: it is not downloaded again each time
    const left = await removeOwn(dir, state.written, new Set([...files.keys(), ...objects.flatMap((o) => filesOf(o).map(({ name }) => name))]));
    if (left.length !== written.size) await writeState(dir, { ...state, written: left });
    return { ...objectsOf(dir, state), changes: changesBetween(before.objects, objects), downloaded };
  });
}
