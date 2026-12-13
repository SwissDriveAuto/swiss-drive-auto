import {
  boundingRect,
  rectToPolygon,
  wgs84BboxToRect,
  type MultiPolygon,
  type Polygon,
  type Rect,
} from '../lib/geometry.ts';
import { fetchJson, FatalError, type FetchFn, type RetryOptions } from '../lib/http.ts';
import type { StacItem } from './stac.ts';

/** An area of interest in LV95. */
export interface Area {
  label: string;
  polygon: MultiPolygon;
  rect: Rect;
}

export function rectArea(label: string, rect: Rect): Area {
  return { label, polygon: rectToPolygon(rect), rect };
}

const CANTON_LAYER = 'ch.swisstopo.swissboundaries3d-kanton-flaeche.fill';
const GEOADMIN_API = 'https://api3.geo.admin.ch/rest/services/api/MapServer/find';

interface FindResponse {
  results: {
    properties: { ak?: string; name?: string };
    geometry: { type: 'Polygon'; coordinates: Polygon } | { type: 'MultiPolygon'; coordinates: MultiPolygon };
  }[];
}

/** Canton outline in LV95, from the public geo.admin.ch API, by canton code (e.g. "TI"). */
export async function cantonArea(
  fetchFn: FetchFn,
  code: string,
  opts: { retry?: RetryOptions; apiUrl?: string } = {},
): Promise<Area> {
  const params = new URLSearchParams({
    layer: CANTON_LAYER,
    searchText: code,
    searchField: 'ak',
    contains: 'false',
    returnGeometry: 'true',
    geometryFormat: 'geojson',
    sr: '2056',
  });
  const res = await fetchJson<FindResponse>(fetchFn, `${opts.apiUrl ?? GEOADMIN_API}?${params}`, opts.retry);
  const hit = res.results.find((r) => r.properties.ak?.toUpperCase() === code.toUpperCase());
  if (!hit) throw new FatalError(`canton not found: ${code}`);
  const polygon = hit.geometry.type === 'Polygon' ? [hit.geometry.coordinates] : hit.geometry.coordinates;
  return { label: `canton ${hit.properties.name ?? code}`, polygon, rect: boundingRect(polygon) };
}

/**
 * LV95 footprint of an item. swissALTI3D and SWISSIMAGE item ids end in the
 * 1 km grid cell (`_EEEE-NNNN`, kilometres), which is exact; other items fall
 * back to their WGS84 bbox, which slightly over-covers.
 */
export function itemRect(item: StacItem): Rect {
  const m = /_(\d{4})-(\d{4})$/.exec(item.id);
  if (m) {
    const e = Number(m[1]) * 1000;
    const n = Number(m[2]) * 1000;
    return { minE: e, minN: n, maxE: e + 1000, maxN: n + 1000 };
  }
  return wgs84BboxToRect(item.bbox);
}
