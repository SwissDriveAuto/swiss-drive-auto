/**
 * Reads a file that a player drops on the game (try-object.ts): the zip of an object, or a GLB alone. It goes through
 * the check of the object standard (tools/object), and the model is read once, so that one that the browser cannot show
 * is told at once. Nothing is sent. Loaded only when somebody drops a file.
 */
import { checkZip, type ObjectReport } from '../../tools/object/check.ts';
import { checkModel } from '../../tools/object/model.ts';
import { cleanText, Findings, type Finding } from '../../tools/object/report.ts';
import { KINDS, MAX_SIDE, MAX_TEXT, MODEL_GLB, PACKAGE_LIMITS, type ModelLimits, type ObjectFile, type ObjectSize } from '../../tools/object/standard.ts';
import { disposeObject } from './world-package.ts';
import { readExtraModel } from './extra-object-file.ts';
import type { ExtraObject } from './extra-objects.ts';

/** What of the object is kept. It never stands in for buildings and stops nobody: it is a preview. */
export type OwnModel = Pick<ExtraObject, 'kind' | 'name' | 'size' | 'sources'> & Partial<Pick<ExtraObject, 'author' | 'licence' | 'reality' | 'garage'>>;

/** Why a file cannot be shown, for a sentence in the player's language (`edit.own.problem.…`). */
export type OwnProblem =
  | { why: 'type' | 'zip' | 'glb' | 'link' | 'content' | 'compression' | 'modelSize' | 'origin' | 'vehicle' | 'broken' }
  | { why: 'files' | 'json'; where: string }
  | { why: 'large' | 'triangles' | 'materials' | 'images' | 'imageSize' | 'side'; max: number };

export type OwnFile =
  | {
      object: OwnModel;
      glb: Uint8Array<ArrayBuffer>;
      /** A GLB alone that is over the limits of a normal object, and within those of a landmark. */
      landmark?: true;
      /** The place in the file of an object with a garage. */
      home?: ExtraObject['place'];
    }
  /** `details`: what the check said, in English, for the console. */
  | { problems: OwnProblem[]; details: string[] };

const MB = 1024 * 1024;

/** No file that is larger is read at all, bytes. */
export const MAX_FILE = PACKAGE_LIMITS.bytes;
export const tooLarge = (max: number = MAX_FILE): OwnProblem => ({ why: 'large', max: max / MB });

export async function readOwnFile(name: string, bytes: Uint8Array): Promise<OwnFile> {
  const starts = (...first: number[]): boolean => first.every((b, i) => bytes[i] === b);
  const file = starts(0x67, 0x6c, 0x54, 0x46) ? readGlb(name, bytes) : starts(0x50, 0x4b) ? readZip(bytes) : { problems: [{ why: 'type' as const }], details: ['neither a GLB nor a zip'] };
  if ('problems' in file) return file;
  try {
    const { author = '', licence = '', ...object } = file.object;
    const { root } = await readExtraModel({ ...object, author, licence, id: 'own', collision: 'none', place: { map: 'lv95', at: [0, 0], heading: 0 }, model: '', sha256: '' }, file.glb);
    disposeObject(root);
    return file;
  } catch (err) {
    return { problems: [{ why: 'broken' }], details: [err instanceof Error ? err.message : String(err)] };
  }
}

function readZip(bytes: Uint8Array): OwnFile {
  const { problems, object, files, limits = KINDS.other }: ObjectReport = checkZip(bytes);
  const glb = files?.get(MODEL_GLB);
  if (object?.kind === 'vehicle' || problems.some((p) => VEHICLE.has(p.rule))) return { problems: [{ why: 'vehicle' }], details: problems.map(detail) };
  if (!object || !glb) return refused(problems, limits);
  const { kind, name, size, author, licence, sources, reality, garage, place } = object satisfies ObjectFile;
  // (its place counts only with a garage: that one is measured for it)
  const home = garage && place && { map: place.map, at: place.at, heading: place.heading, ...(place.height === undefined ? {} : { height: place.height }), ...(place.replaces ? { replaces: place.replaces } : {}) };
  return { object: { kind, name, size, author, licence, sources, ...(reality ? { reality } : {}), ...(garage ? { garage } : {}) }, glb: glb.slice(), ...(home ? { home } : {}) };
}

function readGlb(name: string, glb: Uint8Array): OwnFile {
  // with the largest limits first: a model that is over these too can be nothing
  const out = new Findings();
  const facts = checkModel(glb, KINDS.landmark, undefined, out)?.facts;
  if (!facts) return refused(out.problems, KINDS.landmark);
  const [min, max] = [facts.min, facts.max];
  const side = (v: number): number => Math.max(0.01, v);
  const size: ObjectSize = { width: side(max[0] - min[0]), length: side(max[2] - min[2]), height: side(max[1]) };
  if (Math.max(size.width, size.length, size.height) > MAX_SIDE) return { problems: [{ why: 'side', max: MAX_SIDE }], details: [`it is ${Object.values(size).map(Math.round).join(' × ')} m`] };
  const again = new Findings();
  checkModel(glb, KINDS.landmark, size, again);
  if (again.problems.length) return refused(again.problems, KINDS.landmark);
  const normal = new Findings();
  checkModel(glb, KINDS.other, size, normal);
  const landmark = normal.problems.length > 0;
  const text = cleanText(name.replace(/\.glb$/i, '').replace(/[-_\s]+/g, ' ')).trim().slice(0, MAX_TEXT.name).trim();
  return { object: { kind: landmark ? 'landmark' : 'other', name: text || MODEL_GLB, size, sources: [] }, glb: glb.slice(), ...(landmark ? { landmark } : {}) };
}

const VEHICLE: ReadonlySet<string> = new Set<Finding['rule']>(['vehicle', 'part', 'wheel', 'vehicle-size', 'paint']);
const detail = ({ where, problem, fix }: Finding): string => `${where}: ${problem}. ${fix}`;

function refused(findings: readonly Finding[], limits: ModelLimits): OwnFile {
  const seen = new Map<string, OwnProblem>();
  for (const f of findings) {
    const p = problemOf(f, limits);
    seen.set(JSON.stringify(p), p);
  }
  return { problems: seen.size ? [...seen.values()] : [{ why: 'broken' }], details: findings.map(detail) };
}

function problemOf({ rule, where }: Finding, limits: ModelLimits): OwnProblem {
  switch (rule) {
    case 'zip':
      return { why: 'zip' };
    case 'zip-size':
      return tooLarge();
    case 'path':
    case 'files':
      return { why: 'files', where };
    case 'glb':
    case 'geometry':
      return { why: 'glb' };
    case 'file-size':
      return tooLarge(limits.bytes);
    case 'outside-link':
      return { why: 'link' };
    case 'content':
    case 'compression':
    case 'origin':
      return { why: rule };
    case 'triangles':
    case 'materials':
    case 'images':
      return { why: rule, max: limits[rule] };
    case 'image-size':
      return { why: 'imageSize', max: limits.imageSide };
    case 'model-size':
      return { why: 'modelSize' };
    default:
      return { why: 'json', where };
  }
}
