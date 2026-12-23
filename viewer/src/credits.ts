/**
 * The credits of the map data on screen: on the map screen (M), or over the 3D view of a world without a map. Several
 * joined blocks, or one across a border, have many of them, so each has its own line and none is shortened.
 */
import { creditsIn, mergeAttributions } from '../../tools/lib/credits.ts';
import type { WorldManifest } from '../../tools/map/world/types.ts';
import { t } from './locale.ts';
import type { SourceCredits } from './world-package.ts';

export interface MapCredits {
  /** One credit per line, word for word as the data's terms ask for it. */
  lines: string[];
  /** Links to the terms of use. */
  terms: string[];
}

/** The credits of a world as it is now (joined blocks included), with those of its source. */
export function mapCredits(m: WorldManifest, source?: SourceCredits): MapCredits {
  const credits = creditsIn(mergeAttributions([m.attribution, ...(source?.attribution ? [source.attribution] : [])]));
  // (open data in LV95 has no projection of its own; its datasets say so; blocks across the border hold both)
  const open = m.sources.filter((s) => s.collection === 'open-data').length;
  const mapSource = !open ? 'swissTLM3D' : open === m.sources.length ? 'OpenStreetMap' : 'swissTLM3D and OpenStreetMap';
  const datasets = m.sources.map((s) => `${s.dataset} ${s.dates.join('/')}`.trim()).join(', ');
  return {
    lines: [...credits, [datasets && `Geodata: ${datasets}`, m.map && `map, roads and names: ${mapSource}`].filter(Boolean).join('; ')].filter(Boolean),
    terms: [...new Set(source?.terms ?? [])].filter((url) => /^https?:\/\//.test(url) && URL.canParse(url)),
  };
}

/** The credits as elements: a line for each, and one with the terms pages, each named by its site. */
export function creditElements({ lines, terms }: MapCredits): HTMLElement[] {
  const line = (...content: (Node | string)[]) => {
    const div = document.createElement('div');
    div.append(...content);
    return div;
  };
  const links = terms.flatMap((url) => [' · ', Object.assign(document.createElement('a'), { href: url, title: url, target: '_blank', rel: 'noopener noreferrer', textContent: new URL(url).hostname.replace(/^www\d*\./, '') })]);
  return [...lines.map((l) => line(l)), ...(links.length ? [line(t('game.credits.terms'), ...links)] : [])];
}
