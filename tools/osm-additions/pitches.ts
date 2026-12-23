/**
 * The sports pitches of an extract (`leisure=pitch`), with the shape that swissTLM3D has of the same place: the lines
 * that are painted there, where OpenStreetMap mostly has the edge of the turf. swissTLM3D does not say the sport, so a
 * place that only it knows is not here (tools/map/README.md, "Sports pitches").
 */
import { areaIn, boxOf, ringOf, type Box } from '../lib/box.ts';
import { boundingRect, pad, rectsOverlap, signedArea, type Polygon, type Rect } from '../lib/geometry.ts';
import type { LocalMap } from '../osm-import/features.ts';
import type { Tags } from '../osm-import/pbf.ts';
import { isInside } from './areas.ts';
import type { MappedPitch } from './format.ts';

/** The table of swissTLM3D with the sports places, and how far around the area it is read, m. */
export const TLM_PITCHES = 'tlm_bauten_sportbaute_ply';
export const PITCHES_REACH = 400;
/** The pitches reach over the edge of the area by this, m: two that lie on each other are seen together from both sides. */
const PITCHES_MARGIN = 150;
/** Two shapes are one place when they share this much of the one of swissTLM3D and of the one of OpenStreetMap. */
const SHARED = { tlm: 0.6, osm: 0.4 } as const;
/** A shape of swissTLM3D counts as a rectangle when it fills this much of the one round it (nearly all do). */
export const RECTANGLE = 0.9;

const isPitch = (t: Tags): boolean => t.leisure === 'pitch' && !isInside(t) && !(Number(t.layer) > 0) && !(Number(t.level) > 0) && !t.building && t.location !== 'roof';

/** The sports of a tag, each once, in its order. */
export const sportsOf = (t: Tags): string[] => [...new Set((t.sport ?? '').split(';').map((s) => s.trim()).filter(Boolean))];

/**
 * The pitches that reach into `rect` or a margin round it. Several of OpenStreetMap that fit the same shape of
 * swissTLM3D are one place with all their sports. `tlm`: the shapes of swissTLM3D up to `PITCHES_REACH` around.
 */
export function pitchesOf(map: LocalMap, tlm: readonly Polygon[], rect: Rect): MappedPitch[] {
  const wide = pad(rect, PITCHES_MARGIN);
  const near = pad(rect, PITCHES_REACH);
  const fields = tlm.flatMap((p) => {
    const box = boxOf(p[0]!);
    const size = box ? 4 * box.half[0] * box.half[1] : 0;
    return box && Math.abs(signedArea(p[0]!)) >= RECTANGLE * size ? [{ box, size, rect: boundingRect([p]) }] : [];
  });
  const number = (id: string): number => Number(id.slice(1));
  const found = [...map.areas(isPitch)]
    .flatMap((a) => a.polygons.map((p) => ({ osm: a.id, tags: a.tags, ring: p[0]!, rect: boundingRect([p]) })))
    .filter((a) => rectsOverlap(a.rect, near))
    // ways before relations
    .sort((a, b) => (a.osm[0]! > b.osm[0]! ? -1 : a.osm[0]! < b.osm[0]! ? 1 : number(a.osm) - number(b.osm)) || a.rect.minE - b.rect.minE || a.rect.minN - b.rect.minN);
  const out: MappedPitch[] = [];
  const taken = new Map<Box, MappedPitch>();
  for (const { osm, tags, ring, rect: around } of found) {
    const size = Math.abs(signedArea(ring));
    let best: { box: Box; fit: number } | undefined;
    for (const f of fields) {
      if (!rectsOverlap(f.rect, around)) continue;
      const both = areaIn(ring, f.box);
      const fit = both / (size + f.size - both);
      if (both >= SHARED.tlm * f.size && both >= SHARED.osm * size && (!best || fit > best.fit)) best = { box: f.box, fit };
    }
    const sports = sportsOf(tags);
    const known = best && taken.get(best.box);
    if (known) {
      known.sports = [...new Set([...known.sports, ...sports])];
      known.surface ??= tags.surface ?? null;
      continue;
    }
    const pitch: MappedPitch = { osm, sports, surface: tags.surface ?? null, shape: best ? 'lines' : 'area', ring: best ? ringOf(best.box) : ring };
    if (best) taken.set(best.box, pitch);
    out.push(pitch);
  }
  return out.filter((p) => rectsOverlap(boundingRect([[p.ring]]), wide));
}
