/**
 * The rows of a vineyard as the ground shows them (ground-material.ts): which row a pixel lies in, and the bands that stand
 * for the vines where vines.ts draws none.
 */
import { DIRECTIONS, ROW_SPACING, rowAt, type GroundTile } from '../../tools/map/world/ground-format.ts';
import { VINE_COLOURS, VINE_TOP, VINE_WIDTH } from './vine-model.ts';

/** A place of the national grid (LV95), m: where the world's x and z are 0. */
export interface Origin {
  e0: number;
  n0: number;
}
/** The direction of the rows at a pixel; at the edge of a vineyard, where the pixel itself has none, that beside it. */
export function rowsOf(g: GroundTile, c: number, r: number): number | undefined {
  const { vines: v, size: n } = g;
  if (!v) return undefined;
  const k = r * n + c;
  if (v[k]) return v[n * n + k]!;
  let [most, best] = [0, undefined as number | undefined];
  for (let dr = -1; dr <= 1; dr++)
    for (let dc = -1; dc <= 1; dc++) {
      const [cc, rr] = [c + dc, r + dr];
      if (cc < 0 || rr < 0 || cc >= n || rr >= n || v[rr * n + cc]! <= most) continue;
      [most, best] = [v[rr * n + cc]!, v[n * n + rr * n + cc]!];
    }
  return best;
}

/**
 * What the texture of the rows holds for a tile whose north-west corner is at (E, N): per pixel the direction of its rows,
 * and where that corner lies between two of them (0 … 255). The shader counts from the corner, so its numbers stay small
 * and exact however far the tile is from the origin of the grid. Read without a filter: a mean of two directions is a third.
 */
export function rowTexels(g: GroundTile, corner: Origin): Uint8Array {
  const out = new Uint8Array(g.size * g.size * 2);
  const phase = Uint8Array.from({ length: DIRECTIONS }, (_, d) => {
    const at = rowAt(d, corner.e0, corner.n0);
    return Math.round((at - Math.floor(at)) * 256) & 255;
  });
  for (let r = 0; r < g.size; r++)
    for (let c = 0; c < g.size; c++) {
      const d = rowsOf(g, c, r) ?? 0;
      out.set([d, phase[d]!], (r * g.size + c) * 2);
    }
  return out;
}

export const vec3 = (c: readonly number[]): string => `vec3(${c.map((x) => x.toFixed(4)).join(', ')})`;
export const f = (x: number): string => x.toFixed(4);

/** The bands are averaged over this many pixels: with one, rows that are two pixels apart would crawl along the grid of pixels while the camera moves. */
const SOFT = 1.7;

/** From this share of the reach on the vines sink into the ground. */
const SINK = 0.65;

/** `vtVineSink(dist, reach)`: how much of its height a vine still has at a distance (0 where only the bands show it). */
export const SINK_GLSL = /* glsl */ `
float vtVineSink(float dist, float reach) {
  return reach > 0.0 ? 1.0 - smoothstep(reach * ${f(SINK)}, reach, dist) : 0.0;
}`;

/**
 * `vtVineBands(gc, …)`: the ground of a vineyard, where the grass between the rows would be `gc`. `q`: the place from the
 * tile's north-west corner (m, east and south), `rows`: a texel of `rowTexels`, `fw`: how much a pixel sees along east and
 * south (m), `d`: from the eye to the place, `n`: the ground's normal. A band is everything that the wall of leaves of a
 * row hides, drawn by its share of the pixel and a little around it, so it neither flickers nor beats against the grid of pixels. `grain`:
 * light and dark of the leaves, around 1; `white`: the colour of snow.
 */
export const vineBandsGlsl = (white: string): string => /* glsl */ `
uniform float vtVineReach;
${SINK_GLSL}
// the share of the stretch t - fw/2 … t + fw/2 that lies in the bands lo … hi of every row
float vtInRows(float t, float lo, float hi, float fw) {
  float c = min(hi - lo, 1.0);
  float b = t - lo + 0.5 * fw;
  float a = b - fw;
  float share = (c * (floor(b) - floor(a)) + min(fract(b), c) - min(fract(a), c)) / fw;
  return mix(share, c, smoothstep(1.0, 2.5, fw));
}
// how far across the rows (in rows) the top of the leaves is moved by a view or a light along d
float vtRowShift(vec3 d, vec3 n, vec2 across, float h) {
  return clamp(h * n.y / max(-dot(d, n), 0.02) * dot(d.xz, across) / ${f(ROW_SPACING)}, -1.0, 1.0);
}
vec3 vtVineBands(vec3 gc, vec2 q, vec2 rows, vec2 dx, vec2 dy, vec3 d, float dist, vec3 n, float bare, float shade, float snow, float grain) {
  float angle = floor(rows.x * 255.0 + 0.5) * ${(Math.PI / DIRECTIONS).toPrecision(9)};
  vec2 across = vec2(-sin(angle), -cos(angle));
  float t = dot(q, across) / ${f(ROW_SPACING)} + rows.y * (255.0 / 256.0);
  float fw = max((abs(dot(dx, across)) + abs(dot(dy, across))) * ${f(SOFT / ROW_SPACING)}, 0.02);
  float up = 1.0 - vtVineSink(dist, vtVineReach);
  float w = ${f(VINE_WIDTH / 2 / ROW_SPACING)};
  // the soil under the row, kept open
  // (each plot has its own shade of grass)
  gc *= 0.86 + 0.34 * fract(rows.x * 255.0 * 0.381);
  float soil = vtInRows(t, -w, w, fw);
  vec3 col = mix(gc, mix(${vec3(VINE_COLOURS.soil)}, ${white}, snow * 0.5), soil * 0.75);
  // the shadow of the leaves
  float light = vtRowShift(-vtSunDir, n, across, ${f(VINE_TOP)});
  float dark = vtInRows(t, min(light, 0.0) - w * 0.7, max(light, 0.0) + w * 0.7, fw) * shade * mix(0.5, 0.2, bare);
  col *= 1.0 - dark;
  // the leaves, as high as the vines have sunk; at the feet of the player there is no wall to look at
  float see = vtRowShift(d, n, across, ${f(VINE_TOP)} * up * smoothstep(3.0, 30.0, dist));
  float leaves = vtInRows(t, min(see, 0.0) - w, max(see, 0.0) + w, fw) * up * mix(0.92, 0.45, bare);
  vec3 vine = mix(${vec3(VINE_COLOURS.leaves)}, ${vec3(VINE_COLOURS.bare)}, bare) * grain;
  return mix(col, mix(vine, ${white}, snow * 0.3), leaves);
}`;
