/**
 * Facts about single buildings that OpenStreetMap does not have (yet), from a
 * file (`--looks`): the colour of the walls, the storeys, the height, the
 * roof. The import takes them as tags of the building, over the mapped ones, so
 * they go the same way as what is mapped. Each building names its source.
 * The format is described in README.md, "Looks of single buildings".
 */
import { formatId, isFormat } from '../lib/format-id.ts';
import type { OsmExtract, Tags } from './pbf.ts';

export const LOOKS_FORMAT = formatId('looks');
export const LOOKS_VERSION = 1;

const HEX = /^#[\da-f]{6}$/i;
const METRES = /^\d+(\.\d+)?$/;
const WORD = /^[a-z][a-z_-]*$/;
/** The tags that a file may set, and how their values are written. */
const KEYS: Readonly<Record<string, RegExp>> = {
  'building:colour': HEX,
  'building:levels': METRES,
  height: METRES,
  'roof:shape': WORD,
  'roof:colour': HEX,
  historic: WORD,
  'tower:type': WORD,
};

/** The tags by building: `w<id>` of a way, `r<id>` of a relation. */
export type Looks = Map<string, Tags>;

/** A height supplied in metres by the looks file, even if the mapped tags suggest otherwise. */
export const LOOKS_HEIGHT = Symbol('looks height');
export type BuildingTags = Tags & { [LOOKS_HEIGHT]?: true };

/** Reads a file of looks. What is wrong in it stops the import with the entry's name. */
export function parseLooks(text: string): Looks {
  const file = JSON.parse(text) as { format?: unknown; version?: unknown; buildings?: unknown };
  if (!isFormat(file?.format, LOOKS_FORMAT)) throw new Error(`looks: "format" is not "${LOOKS_FORMAT}"`);
  if (file.version !== LOOKS_VERSION) throw new Error(`looks: version ${String(file.version)} is not known, only ${LOOKS_VERSION}`);
  if (!Array.isArray(file.buildings)) throw new Error('looks: "buildings" is a list');
  const looks: Looks = new Map();
  file.buildings.forEach((entry: unknown, i) => {
    const b = (entry ?? {}) as { osm?: unknown; source?: unknown; tags?: unknown };
    const id = /^(way|relation)\/([1-9]\d*)$/.exec(String(b.osm));
    if (!id) throw new Error(`looks: building ${i + 1}: "osm" is way/<id> or relation/<id>`);
    const name = id[0];
    const key = `${id[1]![0]}${id[2]}`;
    if (looks.has(key)) throw new Error(`looks: ${name} is there twice`);
    if (typeof b.source !== 'string' || !b.source.trim()) throw new Error(`looks: ${name} has no "source"`);
    if (typeof b.tags !== 'object' || !b.tags || Array.isArray(b.tags) || !Object.keys(b.tags).length) throw new Error(`looks: ${name} has no "tags"`);
    const tags: Tags = {};
    for (const [tag, value] of Object.entries(b.tags)) {
      const form = Object.hasOwn(KEYS, tag) ? KEYS[tag] : undefined;
      if (!form) throw new Error(`looks: ${name}: the tag "${tag}" is not one of ${Object.keys(KEYS).join(', ')}`);
      if (typeof value !== 'string' || !form.test(value)) throw new Error(`looks: ${name}: "${tag}" cannot be ${JSON.stringify(value)}`);
      tags[tag] = value;
    }
    looks.set(key, tags);
  });
  return looks;
}

/** Puts the looks on the extract before the importer selects its buildings. */
export function applyLooks(osm: OsmExtract, looks: Looks): void {
  const relations = new Map(osm.relations.map((r) => [r.id, r]));
  for (const [key, tags] of looks) {
    const id = Number(key.slice(1));
    const el = key[0] === 'w' ? osm.ways.get(id) : relations.get(id);
    if (el) {
      const merged: BuildingTags = { ...el.tags, ...tags };
      if (tags.height !== undefined) merged[LOOKS_HEIGHT] = true;
      el.tags = merged;
    }
  }
}

/** Counts overrides used by the exported buildings, once per way or relation even when split into several models. */
export function usedLooks(looks: Looks, models: readonly { id: string }[]): { found: number; missing: string[] } {
  const used = new Set<string>();
  for (const { id } of models) {
    const [, key] = id.split('-', 2);
    if (key && looks.has(key)) used.add(key);
  }
  const missing = [...looks.keys()].filter((key) => !used.has(key)).map((key) => `${key[0] === 'w' ? 'way' : 'relation'}/${key.slice(1)}`);
  return { found: looks.size - missing.length, missing };
}
