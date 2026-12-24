/** Compass directions in the tags of OpenStreetMap. */
const POINTS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

/** The compass direction of a `direction` tag, degrees; null for a side of the road, a range or nothing. */
export function compassOf(v: string | undefined): number | null {
  if (!v) return null;
  const name = v.trim().toUpperCase();
  const point = POINTS.indexOf({ NORTH: 'N', EAST: 'E', SOUTH: 'S', WEST: 'W' }[name] ?? name);
  if (point >= 0) return point * 22.5;
  return /^\d{1,3}(\.\d+)?$/.test(v.trim()) && Number(v) <= 360 ? Number(v) % 360 : null;
}
