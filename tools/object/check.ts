/**
 * Checks an object that somebody made for the map against the standard (standard.ts, docs/make-an-object.md).
 *
 * Browser-safe: no Node imports, so a web page and a server run the same check as `npm run object -- check`. It reads
 * bytes only: it starts nothing, asks the network for nothing and does not decode images. The files may come from a
 * stranger; it never throws because of what is in them.
 *
 * What no check can see, a person must: readable brands, faces, number plates, private homes, and whether the sources
 * are the true ones (`LOOK_YOURSELF`).
 */
import { checkModel, type ModelFacts } from './model.ts';
import { checkObjectJson } from './object-json.ts';
import { bytesText, Findings, isObj, type Finding } from './report.ts';
import { isKind, isVehicleType, KINDS, LICENCE_TXT, MODEL_GLB, OBJECT_JSON, PACKAGE_LIMITS, SOURCE_DIR, type ModelLimits, type ObjectFile, type ObjectSize } from './standard.ts';
import { checkVehicle, type VehicleParts } from './vehicle.ts';
import { isSafePath, isSystemFile, unpackZip } from './unpack.ts';

export type { ModelFacts } from './model.ts';
export type { Finding, Rule } from './report.ts';
export type { VehicleParts } from './vehicle.ts';
export { GARAGE_LIMITS, garageKey, type ObjectGarage } from './garage-format.ts';
export { mapFor, metresBetween, placeAt, PLACE_MAPS, WGS84, type PlaceMap } from './place.ts';
export * from './standard.ts';

export interface ObjectReport {
  /** The object may be used only when this is empty. */
  problems: Finding[];
  /** Worth a look, but allowed. */
  notes: Finding[];
  /** Only without problems. */
  object?: ObjectFile;
  model?: ModelFacts;
  /** What the model may have: of the kind that object.json names, else of `other`. */
  limits?: ModelLimits;
  /** Of a vehicle: where its parts are; only without problems. */
  vehicle?: VehicleParts;
  /** The files that belong to the object, by their path in its folder; only without problems. */
  files?: ReadonlyMap<string, Uint8Array>;
}

export const LOOK_YOURSELF = 'The check cannot see everything. Look yourself: no readable brand, no face, no number plate, no private home. A vehicle has an invented name and no logo.';

/** Checks the files of an object, by their path in its folder (`object.json`, `source/make.py`). `folder`: its name, when it has one. */
export function checkFiles(files: ReadonlyMap<string, Uint8Array>, folder?: string): ObjectReport {
  return check(files, folder, new Findings());
}

/** Checks a zip: of the folder, or of the files in it. */
export function checkZip(zip: Uint8Array): ObjectReport {
  const out = new Findings();
  const all = unpackZip(zip, out);
  if (!all) return { problems: out.problems, notes: out.notes };
  const files = new Map([...all].filter(([p]) => !isSystemFile(p)));
  // one folder around all of it
  const top = new Set([...files.keys()].map((p) => (p.includes('/') ? p.slice(0, p.indexOf('/')) : '')));
  const [folder] = top;
  if (top.size !== 1 || !folder || files.has(OBJECT_JSON)) return check(files, undefined, out);
  return check(new Map([...files].map(([p, b]) => [p.slice(folder.length + 1), b])), folder, out);
}

function check(all: ReadonlyMap<string, Uint8Array>, folder: string | undefined, out: Findings): ObjectReport {
  const files = new Map([...all].filter(([p]) => !isSystemFile(p)));
  checkNames(files, out);
  const text = files.get(OBJECT_JSON);
  const json = text && parse(text, out);
  const object = json === undefined ? undefined : checkObjectJson(json, files.has(LICENCE_TXT), out);
  if (object && folder !== undefined && folder !== object.id) out.note('id', OBJECT_JSON, `the folder has the name "${folder}" and the object the id "${object.id}"`, 'Give both the same name.');
  const glb = files.get(MODEL_GLB);
  // with a wrong field, the model is checked as far as the others allow
  const fields = isObj(json) ? json : {};
  const size = isObj(fields.size) && ['width', 'length', 'height'].every((k) => Number.isFinite((fields.size as Record<string, unknown>)[k])) ? (fields.size as unknown as ObjectSize) : undefined;
  const limits = KINDS[isKind(fields.kind) ? fields.kind : 'other'];
  const model = glb && checkModel(glb, limits, size, out);
  const vehicle = model && fields.kind === 'vehicle' && isVehicleType(fields.vehicle) ? checkVehicle(model, fields.vehicle, out) : undefined;
  const { problems, notes } = out;
  return { problems, notes, limits, ...(model ? { model: model.facts } : {}), ...(problems.length || !object ? {} : { object, files, ...(vehicle ? { vehicle } : {}) }) };
}

function checkNames(files: ReadonlyMap<string, Uint8Array>, out: Findings): void {
  for (const name of [OBJECT_JSON, MODEL_GLB]) if (!files.has(name)) out.problem('files', name, 'the file is missing', `Put it into the folder of the object with exactly this name: ${name}.`);
  let total = 0;
  const seen = new Set<string>();
  for (const [path, bytes] of files) {
    total += bytes.byteLength;
    if (!isSafePath(path)) out.problem('path', path, 'the path can leave the folder, or is not allowed on every computer', 'Use simple file names, inside the folder.');
    else if (seen.has(path.toLowerCase())) out.problem('path', path, 'two files differ only in capital letters', 'Rename one of them.');
    else if (![OBJECT_JSON, MODEL_GLB, LICENCE_TXT].includes(path) && !path.startsWith(SOURCE_DIR)) out.problem('files', path, 'this file does not belong to an object', `Remove it, or move it to ${SOURCE_DIR} when the model was made with it.`);
    seen.add(path.toLowerCase());
  }
  if (files.size > PACKAGE_LIMITS.files) out.problem('files', 'the folder', `more than ${PACKAGE_LIMITS.files} files`, 'Leave out what the object does not need.');
  if (total > PACKAGE_LIMITS.bytes) out.problem('files', 'the folder', `it has ${bytesText(total)}, more than ${bytesText(PACKAGE_LIMITS.bytes)}`, `Leave large files out of ${SOURCE_DIR}.`);
}

function parse(bytes: Uint8Array, out: Findings): unknown {
  if (bytes.byteLength > PACKAGE_LIMITS.json) out.problem('json', OBJECT_JSON, `it has ${bytesText(bytes.byteLength)}, more than ${bytesText(PACKAGE_LIMITS.json)}`, 'Keep only the fields of the standard.');
  else {
    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
    } catch (err) {
      out.problem('json', OBJECT_JSON, `it is not valid JSON (${(err as Error).message})`, 'Look for a missing comma or quotation mark.');
    }
  }
  return undefined;
}
