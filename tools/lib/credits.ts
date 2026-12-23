/**
 * The credits of several maps as one: what blocks joined into one world must
 * show, and the place overview made from them. Browser-safe.
 */
import type { Credits, LayerLicence } from '../blocks/publish-format.ts';

/**
 * The single credits of an attribution, in order. They are joined with "; " (tools/osm-import, `withSurveyCredits`); the
 * notice of the Copernicus DEM has one inside, and a notice is never cut.
 */
export const creditsIn = (attribution: string): string[] => attribution.split(/; (?!all rights reserved)/).filter(Boolean);

/** The attributions as one: every credit once, word for word. A credit that is part of another one is said by it. A manifest may have none: its block index then has the credit. */
export function mergeAttributions(attributions: readonly (string | undefined)[]): string {
  const all = [...new Set(attributions.flatMap((a) => creditsIn(a ?? '')))];
  return all.filter((a) => !all.some((b) => b !== a && b.includes(a))).join('; ');
}

/** The credits of joined blocks: every credit, dataset, terms page and licence of each. One block's credits stay as they are. */
export function mergeCredits(list: readonly Credits[]): Credits {
  if (list.length === 1) return list[0]!;
  const datasets = new Map<string, Credits['datasets'][number]>();
  const licences = new Map<string, LayerLicence>();
  for (const c of list) {
    for (const d of c.datasets) {
      const key = `${d.collection} ${d.dataset}`;
      datasets.set(key, { ...d, dates: [...new Set([...(datasets.get(key)?.dates ?? []), ...d.dates])].sort() });
    }
    for (const l of c.licences ?? []) {
      const had = licences.get(l.licence);
      // every file of each block, the shared ones once
      const data = new Map([...(had?.data ?? []), ...(l.data ?? [])].map((d) => [`${d.sha256} ${d.name}`, d]));
      licences.set(l.licence, { ...l, layers: [...new Set([...(had?.layers ?? []), ...l.layers])], ...(data.size ? { data: [...data.values()] } : {}) });
    }
  }
  return {
    attribution: mergeAttributions(list.map((c) => c.attribution)),
    datasets: [...datasets.values()],
    terms: [...new Set(list.flatMap((c) => c.terms))],
    ...(licences.size ? { licences: [...licences.values()] } : {}),
  };
}
