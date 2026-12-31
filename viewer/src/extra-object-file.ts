/**
 * The check of an extra object: its entry by the rules of `object.json`, and its model by those of the kind. Loaded
 * only when a host gives extra objects.
 */
import type { Group } from 'three';
import { isSlug } from '../../tools/lib/slug.ts';
import { checkModel } from '../../tools/object/model.ts';
import { checkObjectJson } from '../../tools/object/object-json.ts';
import { cleanText, Findings, isObj, textOf } from '../../tools/object/report.ts';
import { KINDS, OBJECT_FORMAT, OBJECT_VERSION, type CollisionShape } from '../../tools/object/standard.ts';
import type { CheckedObject, ExtraObject, PluginObject } from './extra-objects.ts';
import type { ModelCost } from './landmark-layer.ts';
import { readModel } from './landmark-file.ts';

/** The entry of a host, checked; or in a sentence why it is left out. */
export function checkExtraObject(raw: unknown): CheckedObject | string {
  const named = isObj(raw) ? cleanText(textOf(raw.id)) : 'an entry';
  const no = (why: string): string => `"${named}" is left out: ${why}`;
  if (!isObj(raw)) return no('it is not a list of fields');
  const { id, kind, name, size, author, licence, sources, collision, place, model, sha256, state, reality, garage } = raw as Record<keyof ExtraObject, unknown>;
  const out = new Findings();
  // (an invented object may stand on a map of a host, also a made-up building on free ground, and a licence text is a matter of whoever passes the model on)
  const object = checkObjectJson({ format: OBJECT_FORMAT, version: OBJECT_VERSION, id, kind, name, size, author, licence, sources, collision, place, real: !isObj(reality) || reality.outside === 'real', reality, garage }, true, out, true);
  const problem = out.problems[0];
  if (problem || !object) return no(problem ? `${problem.where}: ${problem.problem}` : 'it is not an object');
  if (!object.place) return no('it has no place');
  // (a host says what stands in its game; what is gone from the map is for the landmarks that were reviewed with it)
  if (object.place.clears) return no('an extra object cannot take buildings or pitches of the map away ("place.clears")');
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) return no('"sha256" is not a SHA-256');
  if (typeof model !== 'string' || !isAddress(model)) return no('"model" is not an address');
  if (state !== undefined && state !== 'normal' && state !== 'preview') return no('"state" is not "normal" or "preview"');
  const entry = { id: object.id, kind: object.kind, name: object.name, size: object.size, author: object.author, licence: object.licence, sources: object.sources, collision: object.collision, place: object.place, model, sha256, state: state ?? 'normal', ...(object.reality ? { reality: object.reality } : {}), ...(object.garage ? { garage: object.garage } : {}) } satisfies ExtraObject;
  const solid = state === 'preview' ? undefined : solidOf(entry);
  return { entry, ...(solid ? { solid } : {}) };
}

/** The same for an object that a plugin shows. */
export function checkPluginObject(raw: PluginObject): PluginObject | string {
  const checked = checkExtraObject(raw);
  if (typeof checked === 'string') return checked;
  const { insteadOf, hidesBuildings } = raw as { insteadOf?: unknown; hidesBuildings?: unknown };
  const no = (why: string): string => `"${checked.entry.id}" is left out: ${why}`;
  if (insteadOf !== undefined && (typeof insteadOf !== 'string' || !isSlug(insteadOf))) return no('"insteadOf" is not an id');
  if (hidesBuildings !== undefined && typeof hidesBuildings !== 'boolean') return no('"hidesBuildings" is not true or false');
  return { ...checked.entry, ...(insteadOf === undefined ? {} : { insteadOf }), ...(hidesBuildings ? { hidesBuildings } : {}) };
}

function solidOf({ collision, size }: ExtraObject): readonly CollisionShape[] | undefined {
  if (collision === 'box') return [{ shape: 'box', at: [0, 0], ...size }];
  return typeof collision === 'object' ? collision : undefined;
}

function isAddress(model: string): boolean {
  if (model.length > 2000) return false;
  try {
    return ['http:', 'https:', 'blob:'].includes(new URL(model, globalThis.document?.baseURI ?? 'http://localhost/').protocol);
  } catch {
    return false;
  }
}

/** Checks the model of an entry and reads it, with what it costs to draw. Throws with the first problem. */
export async function readExtraModel({ kind, size }: ExtraObject, glb: Uint8Array): Promise<{ root: Group; cost: ModelCost }> {
  const out = new Findings();
  const facts = checkModel(glb, KINDS[kind], size, out)?.facts;
  const problem = out.problems[0];
  if (problem || !facts) throw new Error(problem ? problem.problem : 'the model cannot be read');
  const root = await readModel(glb);
  return { root, cost: { objects: 1, triangles: facts.triangles, parts: root.children.length, pixels: facts.images.reduce((sum, i) => sum + i.width * i.height, 0) } };
}
