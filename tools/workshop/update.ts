/** Brings the folder up to date with a release: see README.md. */
import { mkdir } from 'node:fs/promises';
import { fileKey } from '../blocks/publish-format.ts';
import { mapPool } from '../lib/http.ts';
import { checkFiles } from '../object/check.ts';
import { checkObjectJson } from '../object/object-json.ts';
import { bytesText, Findings } from '../object/report.ts';
import { isMapData, isNamedMeasure, KINDS, LICENCE_TXT, MODEL_GLB, OBJECT_FORMAT, OBJECT_JSON, OBJECT_VERSION, PACKAGE_LIMITS, type ObjectFile, type ObjectPlace } from '../object/standard.ts';
import { throwIfStopped, WorkshopError } from './errors.ts';
import { filesOf, fileNames, locked, notWithdrawn, objectsOf, readFileOf, readState, removeOwn, removeUnfinished, writeOwn, writeState, type Note, type State, type StoredObject, type WorkshopObjects } from './folder.ts';
import { ALL, chooser, type Choice } from './list.ts';
import { foreign, INDEX_FIELDS, type Changes, type ObjectFiles, type ReleasedObject, type ReleaseFile } from './release-format.ts';
import { listWithdrawn, openRelease, verified, type Source } from './source.ts';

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
function clean({ reality, ...object }: ObjectFile): ObjectFile {
  return {
    ...object,
    name: foreign(object.name),
    author: foreign(object.author),
    sources: object.sources.map(({ use, title, author, url, licence }) => ({
      use,
      title: foreign(title),
      ...(url === undefined ? {} : { url }),
      // (of what only gave the measures, the standard looks at these two only for OpenStreetMap)
      ...(use === 'measure' && !isNamedMeasure({ use, licence }) ? {} : { ...(author === undefined ? {} : { author: foreign(author) }), licence: licence! }),
      // (a made-up building names the map that it was measured on by its licence, and is checked again)
      ...(reality?.outside === 'made-up' && use === 'measure' && isMapData({ licence }) ? { licence: licence! } : {}),
    })),
    ...(reality ? { reality: { outside: reality.outside, ...(reality.inside === undefined ? {} : { inside: reality.inside }), ...(reality.note === undefined ? {} : { note: foreign(reality.note) }) } } : {}),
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

const withdrawnNote = (id: string): Note => leftOut(id, 'withdrawn', 'the workshop has withdrawn it');

/**
 * Takes over what the workshop has withdrawn, and deletes the own copies of these models. First the state, then the
 * files: a reader never sees an object without its file, and a stop in between leaves the names in the record.
 */
async function withdraw(dir: string, before: State, hashes: readonly string[]): Promise<State> {
  // (it only gets longer: a list that lost an entry brings nothing back)
  const withdrawn = [...new Set([...before.withdrawn, ...hashes])].sort();
  const names = new Set(withdrawn.map((sha256) => fileNames[MODEL_GLB]({ sha256 })));
  const copies = before.written.filter((name) => names.has(name));
  if (withdrawn.length === before.withdrawn.length && !copies.length) return before;
  const objects = notWithdrawn(before.objects, withdrawn);
  const gone = before.objects.filter((o) => !objects.includes(o)).map((o) => o.object.id);
  const state: State = { ...before, objects, notes: [...before.notes.filter(({ id }) => id === undefined || !gone.includes(id)), ...gone.map(withdrawnNote)], withdrawn };
  await writeState(dir, state);
  if (!copies.length) return state;
  const left = await removeOwn(dir, copies, new Set());
  const after: State = { ...state, written: [...before.written.filter((name) => !names.has(name)), ...left] };
  await writeState(dir, after);
  return after;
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
 * says which kind), and then the objects from before are still there, but for those that the workshop has withdrawn: they
 * go first, whatever happens to the rest.
 */
export async function updateObjects({ dir: folder, source, choice = ALL, release: wantedRelease, limits, signal, onProgress }: UpdateOptions): Promise<Updated> {
  throwIfStopped(signal);
  await mkdir(folder, { recursive: true });
  return locked(folder, async (dir) => {
    const before = await readState(dir);
    // also for a release with a fixed id: it still names what was withdrawn later
    const listed = await listWithdrawn(source, { signal });
    await removeUnfinished(dir, before);
    const base = await withdraw(dir, before, listed.map((file) => file.sha256));
    const release = await openRelease(source, wantedRelease, { signal });
    const notes: Note[] = [];

    // ---- the choice ----
    const records = new Map(release.places.map((record) => [record.id, record]));
    const takes = chooser(choice);
    const chosen = release.objects.filter(({ id, kind }) => takes({ id, kind, country: records.get(id)?.country }));
    const hashes = new Set(base.withdrawn);
    const isWithdrawn = ({ files }: { files: ObjectFiles }): boolean => hashes.has(files[MODEL_GLB].sha256);
    const candidates = chosen.filter((o) => !isWithdrawn(o)).map((o) => candidateOf(o, records.get(o.id)));
    if (choice.objects !== 'all') {
      const has = new Set(release.objects.map(({ id }) => id));
      for (const id of new Set(choice.objects)) if (!has.has(id)) notes.push(leftOut(id, 'unknown', 'the release does not have it'));
    }
    if (!chosen.length) notes.push({ kind: 'nothing', text: 'the release has no object of the list' });
    const max = { ...UPDATE_LIMITS, ...limits };
    const files = new Map(candidates.filter((c) => !c.note).flatMap(wantedOf).map((file) => [file.name, file]));
    const size = [...files.values()].reduce((sum, file) => sum + file.size, 0);
    if (candidates.length > max.objects || size > max.bytes) throw new WorkshopError('limit', `the list takes ${candidates.length} object(s) with ${bytesText(size)}. At most ${max.objects} with ${bytesText(max.bytes)} are allowed: choose fewer.`);

    // ---- the files that are missing ----
    let written = new Set(base.written);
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
      await writeState(dir, { ...base, written: [...written] });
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
    const old = new Map(base.objects.map((o) => [o.object.id, o]));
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

    // one note for each: that it is withdrawn says more than that the release does not have it, or that its new file is bad
    const there = new Set(objects.map((o) => o.object.id));
    const withdrawn = new Set([...chosen.filter(isWithdrawn).map(({ id }) => id), ...before.objects.filter(isWithdrawn).map((o) => o.object.id)].filter((id) => !there.has(id)));
    const said = [...notes.filter(({ id }) => id === undefined || !withdrawn.has(id)), ...[...withdrawn].map(withdrawnNote)];

    // ---- from here on it is not stopped any more ----
    throwIfStopped(signal);
    const state: State & { release: string } = { release: release.id, objects, notes: said, written: [...written], withdrawn: base.withdrawn };
    if (JSON.stringify(state) !== JSON.stringify({ release: base.release, objects: base.objects, notes: base.notes, written: base.written, withdrawn: base.withdrawn })) await writeState(dir, state);
    // a file that is right stays when its object did not pass: it is not downloaded again each time
    const left = await removeOwn(dir, state.written, new Set([...files.keys(), ...objects.flatMap((o) => filesOf(o).map(({ name }) => name))]));
    if (left.length !== written.size) await writeState(dir, { ...state, written: left });
    return { ...objectsOf(dir, state), changes: changesBetween(before.objects, objects), downloaded };
  });
}
