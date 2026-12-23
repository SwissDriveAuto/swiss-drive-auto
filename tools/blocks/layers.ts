/** A build of some layers of a built block (`build --layers`): what to say before it, and the list of its jobs. */
import type { Layer } from '../map/world/build.ts';
import type { WorldManifest } from '../map/world/types.ts';

/** The manifest key that says whether a package has a layer. */
const KEY: Readonly<Record<Layer, keyof WorldManifest>> = { terrain: 'terrain', imagery: 'imagery', buildings: 'buildings', roads: 'roads', far: 'buildingsFar', map: 'map', ground: 'ground', address: 'address', objects: 'objects', rails: 'rails', walls: 'walls' };

/** The layers that a change of the roads reaches, and why. (A build of the terrain makes the road network again.) */
const ON_ROADS: Readonly<Partial<Record<Layer, string>>> = {
  terrain: 'it is fitted to the roads, so the old ground can cover them',
  ground: 'its pavements and road edges follow the roads',
  map: 'it draws the roads and its routes follow them',
  address: 'the location line finds the roads by their place',
  buildings: 'the mouths of the tunnels open the buildings over them',
  objects: 'they stand on the roads',
  walls: 'they stand beside the drawn roads',
  rails: 'the level crossings have the heights of the roads',
};

/** The layers with something of the cadastral survey in them, and those with the lanes and widths or objects of OpenStreetMap. */
const WITH_SURVEY: readonly Layer[] = ['terrain', 'roads', 'ground', 'map', 'address', 'objects', 'rails', 'walls'];
const WITH_OSM: readonly Layer[] = ['terrain', 'roads', 'ground', 'objects', 'rails', 'walls'];

/** What does not fit together after a build of `layers` alone, for the package `built`. */
export function layerWarnings(layers: readonly Layer[], built: WorldManifest, now: { survey: boolean; osm: boolean }): string[] {
  const out: string[] = [];
  const stays = (l: Layer): boolean => !!built[KEY[l]] && !layers.includes(l) && (l !== 'buildings' || !!built.tunnels);
  const roads = layers.includes('roads') || layers.includes('terrain');
  if (roads) for (const [l, why] of Object.entries(ON_ROADS) as [Layer, string][]) if (stays(l)) out.push(`${l} is not in the list: ${why}`);
  if (layers.includes('terrain') && stays('roads')) out.push('roads is not in the list: where the road network changed, the road tiles are built again too, to fit the terrain');
  const onRoads = layers.filter((l) => l === 'ground' || l === 'map' || l === 'address');
  if (!roads && onRoads.length && built.roads) out.push(`${onRoads.join(', ')} without roads and terrain: built for the roads as a build makes them now; roads of an older build may not fit`);
  if (layers.includes('buildings')) {
    if (!layers.includes('roads') && built.tunnels) out.push('buildings without roads: only a build with both opens the buildings over the mouths of the tunnels');
    if (!roads && stays('ground')) out.push('ground is not in the list: it has the surroundings of the buildings');
    if (stays('far')) out.push('far is not in the list: it is made from the buildings');
  }
  for (const [option, had, has, those] of [
    ['--survey', !!built.survey, now.survey, WITH_SURVEY],
    ['--osm', !!built.osm, now.osm, WITH_OSM],
  ] as const) {
    const chosen = those.filter((l) => layers.includes(l));
    if (had === has || !chosen.length) continue;
    const left = those.filter(stays);
    if (had) out.push(`the block was built with ${option}, this build is without it: ${chosen.join(', ')} lose what came from it`);
    else if (left.length) out.push(`the block was built without ${option}: ${left.join(', ')} stay without it and may not fit`);
  }
  return out;
}

/** The layer that a kind of job belongs to; the heights and the network of the roads are also what the terrain is fitted to. */
function layerOf(kind: string): string {
  const [name] = kind.split(':') as [string];
  if (name === 'heights' || name.startsWith('roads')) return 'roads';
  if (name === 'fill' || name === 'dhm25') return 'terrain';
  if (name === 'sheet') return 'buildings';
  if (name === 'nav' || name === 'border') return 'map';
  return name;
}

/** The jobs of a dry run, one line for each layer. */
export function previewLines(preview: Readonly<Record<string, { build: number; skip: number }>>): string[] {
  const layers = new Map<string, { build: number; skip: number }>();
  for (const [kind, n] of Object.entries(preview)) {
    const sum = layers.get(layerOf(kind)) ?? { build: 0, skip: 0 };
    layers.set(layerOf(kind), { build: sum.build + n.build, skip: sum.skip + n.skip });
  }
  return [...layers].map(([layer, n]) => `  ${layer.padEnd(10)} ${String(n.build).padStart(5)} jobs to do, ${n.skip} up to date`);
}
