/**
 * The facade look of the world package's buildings (`tools/map/README.md` "Layout", Facades): Lambert
 * materials for the merged walls and roofs of a building tile, extended in
 * their shaders, so the facades cost no extra draw calls. They read
 * one small procedural detail texture and the photographs of photo-surfaces.ts.
 *
 * - **Walls** read two attributes the build writes per vertex
 *   (tools/map/facade-style.ts): the position along the facade and above
 *   the building's base, the ground line, the facade's length, the shape of
 *   its top edge and the building's style. From these the shader draws, in
 *   wall-local coordinates: the wall material (the building's plaster colour,
 *   stone, wood boards, industrial panels, smooth modern render), windows in
 *   rows by storey with frames, sills, mullions and shutters, a door on the
 *   ground floor here and there (gates on halls), a plinth along the ground and
 *   a darker band under the eaves. A window is drawn only where it fits whole:
 *   inside margins from the wall's ends, below the top edge (gables too) and
 *   above the ground: the real one beside the wall, which the viewer reads from
 *   the terrain (facade-ground.ts), or the ground line of the data. A door
 *   stands on it. Openings have depth: the frame, the panes, the doors and
 *   the open loggias of blocks lie behind the wall's face (the view ray is
 *   followed to their plane), with reveals and the shadow the sun throws into
 *   them. Glass is dark with the sky, its clouds and a skyline mirrored by a
 *   Fresnel term (sky-mirror.ts); close by one looks through it into rooms and shops
 *   (facade-rooms.ts). Plaster weathers: stains and dirt below the sills
 *   of old houses, and gaps with bricks behind them in a few; rain pipes at the
 *   corners, air conditioners under some windows of blocks.
 * - **Churches and chapels** (walls with a negative length) have one row of
 *   tall, narrow windows with a round or a pointed top instead of storeys, a
 *   portal and a round window in some gables, sound openings with louvres at
 *   the top of a tower, and a clock where the build found the wall of one.
 * - **Representative buildings** (a negative length too, with a storey code from
 *   GRAND_CODE on) have tall storeys and windows with hoods, those of the top
 *   floor often with round tops, pilasters between them, a stone base, joints in the
 *   ground floor's render and a deep cornice.
 * - **Airports:** terminals, hangars, towers and boarding bridges (facade-airport.ts).
 * - **Roofs** keep their colour from the aerial imagery and get a pattern by
 *   their colour, slope and height: clay tiles, stone slabs, flat tiles, sheet
 *   metal with seams, or lanes of felt on flat roofs, aligned to the slope; close by
 *   the tiles turn the normal too, so they catch the sun.
 * - **Distance:** the detail fades into its average colour as one pixel
 *   covers more of the wall (derivatives), so nothing shimmers; the far boxes
 *   carry the same average tone. Along the wall and up it count apart: down a
 *   street the fronts keep their windows much longer than their grain.
 * - **Night:** a part of the windows is lit, the same ones every time, some doors
 *   have a lamp; with distance the points of light of town-lights.ts take over.
 * - **Low quality:** no reflection and no roof pattern.
 */
import { DoubleSide, MeshLambertMaterial, type BufferGeometry, type Material, type WebGLProgramParametersWithUniforms } from 'three';
import { CHURCH_WALL, CHURCH_WINDOW_SHARE, CLOCK, FACADE_PALETTES, FACADE_UNIT, FLOOR0, GRAND_CODE, GRAND_STOREY, GRAND_WINDOW, GROUND_SILL, HALL_ACCENTS, HALL_HIGH, MODERN_COLOURS, ROOF_PATTERN_AVERAGE, SHUTTER_COLOURS, STOREY_EXTRA, TOWN_TALL, WINDOW_AVERAGE, WINDOW_CLEAR, WINDOW_MARGIN, WINDOW_SHARE, WINDOW_SIZES, type Rgb } from '../../tools/map/facade-style.ts';
import { GROUND_KNOTS, TOP_UNIT } from './facade-ground.ts';
import { AIRPORT_GLSL } from './facade-airport.ts';
import { ROOM_GLSL } from './facade-rooms.ts';
import { PHOTO_GLSL, photoLayer, photoScale, photoUniforms } from './photo-surfaces.ts';
import { byte, cellular, fbm, noise, tilingTexture } from './procedural.ts';
import { snowOn } from './snow-cover.ts';
import { shaderTables } from './shader-tables.ts';
import { SKY_MIRROR_GLSL } from './sky-mirror.ts';
import { TOWN_LIGHTS_GLSL, WINDOW_LIGHT_GLSL, WINDOW_LIGHT_UNIFORMS } from './town-lights.ts';

/** Side of the detail texture, px, and the wall it covers, m. */
const TEX_SIZE = 256;
const TEX_METRES = 4;

/** The highest step below a door, m: where the ground falls more than this across it, there is none. */
const DOOR_STEP = 0.6;

/** Modern houses with loggias: this share of them, on walls with higher eaves (above the lowest wall point) and longer than this, m. */
const BALCONY = { share: 0.5, eave: 8, length: 8 };

/** The gates of a hall stand in the middles of bays of this length, m. */
const HALL_GATE_BAY = 9;

const lin = (v: number): number => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : `${v}`);
const vec3 = (c: Rgb): string => `vec3(${c.map((v) => lin(v).toFixed(4)).join(', ')})`;
const linear = (list: readonly Rgb[]): number[][] => list.map((c) => c.map(lin));

/**
 * The detail texture: R stone masonry (stones light, joints dark), G plaster
 * grain, B wood grain (streaks along v), A a soft noise. Tiling, 4 m of wall.
 */
export function facadeTexture(anisotropy = 1): ReturnType<typeof tilingTexture> {
  const n = TEX_SIZE;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const u = x / n;
      const v = y / n;
      // rubble masonry: cells of about 25 cm, a little wider than high
      const c = cellular(u, v * 0.75 + 0.1 * noise(u, v, 8, 3), 16, 11);
      const joint = Math.min(1, (c.f2 - c.f1) / 0.12);
      const stone = (0.62 + 0.38 * c.id) * (0.85 + 0.3 * fbm(u, v, 32, 3, 5));
      const o = (y * n + x) * 4;
      data[o] = byte(joint < 1 ? 0.25 + 0.75 * joint * joint * stone : stone);
      data[o + 1] = byte(fbm(u, v, 32, 4, 21));
      data[o + 2] = byte(0.5 * noise(u, v, 128, 31) + 0.35 * noise(u, v * 0.0625 + u * 0.02, 64, 37) + 0.15 * noise(u, v, 16, 41));
      data[o + 3] = byte(fbm(u, v, 8, 3, 51));
    }
  return tilingTexture(data, n, anisotropy);
}

const TABLES = shaderTables({
  VT_STONE: linear(FACADE_PALETTES.stone),
  VT_WOOD: linear(FACADE_PALETTES.wood),
  VT_INDUSTRIAL: linear(FACADE_PALETTES.industrial),
  VT_HALL: linear(HALL_ACCENTS),
  VT_MODERN: linear(FACADE_PALETTES.modern),
  VT_MODERN_NEAR: linear(MODERN_COLOURS.flat()),
  VT_SHED: linear(FACADE_PALETTES.shed),
  VT_SHUTTER: linear(SHUTTER_COLOURS),
  // the second colour of a block's loggias, as a tint of its walls
  VT_ACCENT: [[1.02, 0.8, 0.56], [0.72, 0.84, 0.94], [0.78, 0.92, 0.74], [0.98, 0.7, 0.58]],
  // what people painted the outside of their own flat with
  VT_OWN: [[0.72, 0.68, 0.56], [0.62, 0.66, 0.6], [0.74, 0.6, 0.46], [0.7, 0.7, 0.68]],
  // the share of a wall that is windows, by its material
  VT_SHARE: [WINDOW_SHARE.plaster, WINDOW_SHARE.stone, WINDOW_SHARE.wood, WINDOW_SHARE.industrial, WINDOW_SHARE.modern, WINDOW_SHARE.shed, WINDOW_SHARE.block, WINDOW_SHARE.town],
});
const PALETTES = `
${TABLES.glsl}const vec3 VT_WINDOW_AVG = ${vec3(WINDOW_AVERAGE)};
// from the first to the second distance, m, a wall takes the colour that the map data gives its building, as the far boxes have it
const vec2 VT_MAP_COLOUR = vec2(250.0, 650.0);
`;

const COMMON = `
float vtHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
// the share of a pixel w wide that [a, b] covers: 1 inside, with soft edges
float vtBox(float x, float a, float b, float w) { return clamp((min(x + 0.5 * w, b) - max(x - 0.5 * w, a)) / w, 0.0, 1.0); }
`;

const WALL_VERTEX_HEAD = `
attribute vec4 vtFacade;
attribute vec4 vtFacadeShape;
attribute vec2 vtFacadeLook;
varying vec4 vtFa;
varying vec4 vtFs;
varying vec2 vtFl;
attribute vec4 vtGroundA;
attribute vec4 vtGroundB;
varying vec4 vtGa;
varying vec4 vtGb;
attribute vec4 vtTops;
varying vec4 vtTp;
`;
const WALL_VERTEX_BODY = `
  // per-facade values stay in their integer units: the fragment rounds them, so they are exactly the same over a facade
  vtFa = vec4(vtFacade.xyz * ${f(FACADE_UNIT)}, vtFacade.w);
  vtFs = vtFacadeShape;
  vtFl = vtFacadeLook;
  vtGa = vtGroundA;
  vtGb = vtGroundB;
  vtTp = vtTops;
`;

/**
 * Where two buildings overlap, their walls can lie in one plane and would
 * flicker in stripes: each building's walls get a depth of their own, up to
 * 1.5 mm per metre of distance nearer (never enough to show).
 */
const WALL_DEPTH_BODY = `
  gl_Position.z += projectionMatrix[3][2] * 0.0015 * fract(floor(vtFacadeShape.w / 128.0) * 0.618034);
`;
/** The same for the depth of the walls ahead of their colours (depth-first.ts). */
export const WALL_DEPTH = { head: 'attribute vec4 vtFacadeShape;', body: WALL_DEPTH_BODY } as const;

const WALL_FRAGMENT_HEAD = `
varying vec4 vtFa;
varying vec4 vtFs;
varying vec2 vtFl;
varying vec4 vtGa;
varying vec4 vtGb;
varying vec4 vtTp;
uniform sampler2D vtFacadeTex;
${PALETTES}
${COMMON}
${PHOTO_GLSL}
${SKY_MIRROR_GLSL}
${WINDOW_LIGHT_GLSL}
${TOWN_LIGHTS_GLSL}
${AIRPORT_GLSL}
${ROOM_GLSL}
// an opening hw to each side of x = 0 and h high from y = 0, with a round or a pointed top
float vtArch(float x, float y, float hw, float h, bool pointed, float w) {
  float s = h - (pointed ? 1.732 * hw : hw);
  float d = y < s ? abs(x) - hw : pointed ? length(vec2(abs(x) + hw, y - s)) - 2.0 * hw : length(vec2(x, y - s)) - hw;
  return clamp(0.5 - d / w, 0.0, 1.0) * clamp(y / w + 0.5, 0.0, 1.0);
}
// a clock face of radius r: 0 the wall, 1 the face, 2 its ring, marks and hands
float vtClock(vec2 p, float r, float time, float w) {
  float d = length(p) / r;
  float px = w / r;
  float dark = vtBox(d, 0.93, 1.0, px);
  float turn = atan(p.x, p.y) / 6.2832 * 12.0;
  dark = max(dark, vtBox(d, 0.74, 0.87, px) * vtBox(abs(fract(turn + 0.5) - 0.5) * 0.52 * d, -1.0, 0.035, px));
  for (int i = 0; i < 2; i++) {
    float a = i == 0 ? time / 12.0 * 6.2832 : fract(time) * 6.2832;
    vec2 dir = vec2(sin(a), cos(a));
    float along = dot(p, dir) / r;
    dark = max(dark, vtBox(along, -0.12, i == 0 ? 0.48 : 0.74, px) * vtBox(abs(dot(p, vec2(dir.y, -dir.x))) / r, -1.0, i == 0 ? 0.05 : 0.035, px));
  }
  return clamp(0.5 - (d - 1.0) / px, 0.0, 1.0) * (1.0 + dark);
}
// the ground beside the wall from u = a to b (facade-ground.ts): its lowest and highest point, and 1 where the wall reaches it all the way
vec3 vtLand(vec4 ga, vec4 gb, float L, float a, float b) {
  float t0 = clamp(a / L, 0.0, 1.0) * ${f(GROUND_KNOTS - 1)};
  float t1 = clamp(b / L, 0.0, 1.0) * ${f(GROUND_KNOTS - 1)};
  vec3 land = vec3(1e4, -1e4, 1.0);
  for (int i = 0; i < ${GROUND_KNOTS - 1}; i++) {
    float t = float(i);
    if (t1 < t || t0 > t + 1.0) continue;
    vec2 k = i < 3 ? vec2(ga[i], ga[i + 1]) : i == 3 ? vec2(ga.w, gb.x) : vec2(gb[i - 4], gb[i - 3]);
    vec2 y = floor(k * 0.5) * ${f(FACADE_UNIT)};
    vec2 ends = vec2(mix(y.x, y.y, clamp(t0 - t, 0.0, 1.0)), mix(y.x, y.y, clamp(t1 - t, 0.0, 1.0)));
    vec2 on = mod(k, 2.0);
    land = vec3(min(land.x, min(ends.x, ends.y)), max(land.y, max(ends.x, ends.y)), min(land.z, min(on.x, on.y)));
  }
  return land;
}
// the real top edge from u = a to b where it is higher than the data says (facade-ground.ts), at its lowest; 0 elsewhere
float vtRealTop(vec4 tops, float L, float a, float b) {
  int from = int(clamp(a / L, 0.0, 0.999) * ${f(GROUND_KNOTS)});
  int to = int(clamp(b / L, 0.0, 0.999) * ${f(GROUND_KNOTS)});
  float y = 1e4;
  for (int i = from; i <= to; i++) {
    float two = tops[i / 2];
    y = min(y, i % 2 == 0 ? mod(two, 128.0) : floor(two / 128.0));
  }
  return y * ${f(TOP_UNIT)};
}
// the top edge of the facade at u: eaves at both ends rising to the ridge
float vtTop(float u, float L, float E, float Ur, float R) {
  return u <= Ur ? E + (R - E) * (Ur > 0.001 ? u / Ur : 1.0) : E + (R - E) * (L - Ur > 0.001 ? (L - u) / (L - Ur) : 1.0);
}
`;

/**
 * The wall: material, windows, doors, plinth and eave band into
 * `diffuseColor`; `vtGlass` is how much of the fragment is glass (for the
 * reflection added after the lighting), `vtRoom` the light of the rooms by night.
 */
const WALL_FRAGMENT_BODY = `
  float vtGlass = 0.0;
  vec3 vtRoom = vec3(0.0);
  // metres per pixel, and whether the building has windows
  float vtPw = 0.0;
  float vtHomes = 0.0;
  // along and up the wall in view space, a metre each, and how its surface leans along them
  vec3 vtTu = vec3(0.0);
  vec3 vtTv = vec3(0.0);
  vec2 vtWallSlope = vec2(0.0);
  {
    float u = vtFa.x;
    float v = vtFa.y;
    float g = vtFa.z;
    // a church's walls have a negative length, those without a facade one unit of it
    float rawL = floor(vtFa.w + 0.5) * ${f(FACADE_UNIT)};
    float L = abs(rawL) > 0.5 ? abs(rawL) : 0.0;
    float E = floor(vtFs.x + 0.5) * ${f(FACADE_UNIT)};
    float Ur = floor(vtFs.y + 0.5) * ${f(FACADE_UNIT)};
    float R = floor(vtFs.z + 0.5) * ${f(FACADE_UNIT)};
    float code = floor(vtFs.w + 0.5);
    // the walls of airports have a look of their own (tools/map/airport-style.ts)
    bool airport = code < 0.0;
    if (airport) code += 32768.0;
    int mat = int(mod(code, 8.0));
    float level = mod(floor(code / 8.0), 16.0);
    // so have those of a representative building, whose storey code is one that no church has
    bool grand = rawL < 0.0 && !airport && level > ${f(GRAND_CODE - 0.5)};
    bool church = rawL < 0.0 && !grand;
    vec2 look = floor(vtFl + 0.5);
    float rows = grand ? floor(look.x * 0.5) : 0.0;
    bool knownColour = mod(look.x, 2.0) > 0.5;
    float storey = 2.5 + level * 0.07;
    if (grand) storey = rows > 0.0 ? look.y * ${f(FACADE_UNIT)} : ${f(GRAND_STOREY.least)} + (level - ${f(GRAND_CODE)}) * ${f(GRAND_STOREY.step)};
    float seed = floor(code / 128.0);
    int pick = int(mod(seed, 4.0));
    // the wall is higher than the data says: it has windows up there too (the last value is 1 where the attribute is missing)
    vec4 tops = floor(vtTp + 0.5);
    bool higher = L > 0.0 && !church && any(notEqual(tops.xyz, vec3(0.0)));
    // metres per pixel along the wall and up it, and the larger one
    float pu = max(fwidth(u), 0.002);
    float pv = max(fwidth(v), 0.002);
    float pw = max(pu, pv);
    // the detail fades out as they grow. Down a street a pixel covers much of a wall's length but little of its height:
    // the windows, metres apart, stay for as long as the rows and columns can be told apart (every shape is averaged over
    // the pixel), and only the fine grain and the depth of the openings go earlier
    float fine = 1.0 - smoothstep(0.12, 0.4, pw);
    float close = (1.0 - smoothstep(0.12, 0.4, pv)) * (1.0 - smoothstep(0.4, 1.1, pu));
    float detail = (1.0 - smoothstep(0.5, 1.2, pv)) * (1.0 - smoothstep(0.5, 1.2, pu));
    // (the tall windows of a church are seen from further away; airports count in the larger one)
    if (church) detail = 1.0 - smoothstep(0.5, 1.5, pw);
    if (airport) detail = fine;
    // the ground line's slope along the wall (g is linear in u on a facade)
    vec2 du = vec2(dFdx(u), dFdy(u));
    vec2 dg = vec2(dFdx(g), dFdy(g));
    float slope = clamp(dot(du, dg) / max(dot(du, du), 1e-8), -1.5, 1.5);
    vec4 tex = texture2D(vtFacadeTex, vec2(u, v) * ${f(1 / TEX_METRES)});
    float foot = mix(0.8, 1.0, clamp(v / max(R, 3.0), 0.0, 1.0));
    float rnd = vtHash(vec2(seed, 3.1));
    // by night: the share of its windows this house lights
    float home = vtWindowLight.r > 0.0 && !church ? vtHomeLight(mat, seed) : 0.0;
    vec3 room = vec3(0.0);
    // how far a point moves along and up the wall per metre of depth behind it, seen from the eye and from the sun:
    // openings are drawn as recesses with their own reveals and shadows
    vec2 eyeK = vec2(0.0);
    vec2 sunK = vec2(0.0);
    float sunOn = 0.0;
#ifndef VT_FACADE_LOW
    {
      vec3 px = dFdx(vViewPosition);
      vec3 py = dFdy(vViewPosition);
      vec2 dv = vec2(dFdx(v), dFdy(v));
      float det = du.x * dv.y - du.y * dv.x;
      if (abs(det) > 1e-12) {
        // along and up the wall in view space (vViewPosition points from the wall to the eye)
        vec3 tu = -(px * dv.y - py * dv.x) / det;
        vec3 tv = -(py * du.x - px * du.y) / det;
        vtTu = tu;
        vtTv = tv;
        vec3 tn = normalize(cross(tu, tv));
        vec3 eye = normalize(vViewPosition);
        tn *= dot(tn, eye) < 0.0 ? -1.0 : 1.0;
        eyeK = vec2(dot(eye, tu), dot(eye, tv)) / max(dot(eye, tn), 0.12) * close;
#ifdef VT_CLOUDS
        vec3 sun = (viewMatrix * vec4(vtSunDir, 0.0)).xyz;
        float sn = dot(sun, tn);
        sunOn = smoothstep(0.02, 0.1, sn) * vtDirectSun;
        sunK = vec2(dot(sun, tu), dot(sun, tv)) / max(sn, 0.05);
#endif
      }
    }
#endif

    // ---- the wall material
    float mapColour = smoothstep(VT_MAP_COLOUR.x, VT_MAP_COLOUR.y, length(vViewPosition));
    // high halls: more rows of windows, a lower part in a second colour, or stripes and columns
    bool high = mat == 3 && !airport && E > ${f(HALL_HIGH)};
    int hallLook = int(mod(floor(seed / 4.0), 3.0));
    vec3 stripe = vec3(0.0);
    vec3 base = diffuseColor.rgb;
    vec3 grain = vec3(1.0);
    bool boards = false;
    if (mat == 0 || mat >= 6) {
      // Plaster receives less sky light near the local ground line.
      base *= mix(0.72, 1.0, smoothstep(0.0, 1.45, v - g));
      grain = vec3(0.95 + 0.1 * tex.g);
    } else if (mat == 1) {
      base = (knownColour ? base : VT_STONE[pick]) * foot;
      grain = vec3(mix(1.0, 0.45 + 0.75 * tex.r, church ? detail : fine));
    } else if (mat == 2 || (mat == 5 && pick < 2)) {
      base = (knownColour ? base : mat == 2 ? VT_WOOD[pick] : VT_SHED[pick]) * foot;
      boards = true;
    } else if (mat == 3) {
      base = (knownColour ? base : VT_INDUSTRIAL[pick]) * foot;
      if (high) {
        vec3 accent = knownColour ? 0.75 * base : VT_HALL[int(mod(floor(seed / 12.0), 6.0))] * foot;
        vec3 second = mix(accent, base, mapColour);
        // (the walls of swissBUILDINGS3D reach about 3 m into the ground)
        float split = 3.0 + min(4.5, (E - 3.0) * mix(0.3, 0.55, rnd));
        float under = E - ${f(WINDOW_SIZES.hall.below + WINDOW_SIZES.hall.height)};
        float part = hallLook == 1 ? vtBox(v, -50.0, split, pv) : hallLook == 2 ? max(vtBox(v, under - 1.3, under - 0.3, pv), vtBox(v, split - 0.4, split, pv)) : 0.0;
        // (a stripe on the lower part has the colour of the upper one)
        stripe = hallLook == 1 ? mix(second, base, part) : second;
        base = mix(base, second, part);
        // a rail where the colour changes, and columns between the gates
        if (hallLook == 1) base *= 1.0 - 0.45 * vtBox(v, split, split + 0.12, pv);
        if (hallLook == 2) {
          float c = abs(fract((u - 0.5 * L) / ${f(HALL_GATE_BAY)} + 0.5 * mod(floor((L - 2.0) / ${f(HALL_GATE_BAY)}), 2.0) + 0.5) - 0.5) * ${f(HALL_GATE_BAY)};
          base = mix(base, second, vtBox(c, -1.0, 0.16, pu)) * (1.0 - 0.3 * vtBox(c, 0.16, 0.3, pu));
        }
      }
      // sandwich panels: a joint every metre, shallow ribs
      float joint = vtBox(fract(v + 0.5) - 0.5, -0.012, 0.012, pv);
      float rib = 0.96 + 0.04 * sin(u * 25.13);
      grain = vec3(mix(1.0, rib * (1.0 - 0.35 * joint), fine));
    } else if (mat == 4) {
      base = (knownColour ? base : mix(VT_MODERN_NEAR[pick * 3 + int(mod(floor(seed / 4.0), 3.0))], VT_MODERN[pick], mapColour)) * foot;
      grain = vec3(0.97 + 0.06 * tex.g);
    } else {
      base = (knownColour ? base : VT_SHED[pick]) * foot;
      grain = vec3(0.95 + 0.1 * tex.g);
    }
    if (boards) {
      // vertical boards of 16 cm with dark gaps and their own tint
      float b = u / 0.16;
      float gap = vtBox(fract(b + 0.5) - 0.5, -0.04, 0.04, pu / 0.16);
      float tint = 0.85 + 0.3 * vtHash(vec2(floor(b), seed));
      grain = vec3(mix(1.0, tint * (0.8 + 0.4 * tex.b) * (1.0 - 0.55 * gap), fine));
    }
    // plaster weathers: broad patches, and rain streaks down the wall
    float age = airport ? 0.0 : vtHash(vec2(seed, 8.3));
    float worn = mat == 4 || airport ? 0.0 : smoothstep(0.3, 1.0, age) * (grand || church ? 0.3 : 1.0);
    // how much of the wall something lies over: trims, sills, a pipe
    float cover = 0.0;
    float streaks = 0.5;
    float bricks = 0.0;
    vec3 wall = base * grain;
    if (mat == 0 || mat == 4 || mat >= 6) {
      float patches = texture2D(vtFacadeTex, vec2(u, v) * 0.043 + seed * 0.17).a;
      streaks = texture2D(vtFacadeTex, vec2(u * 0.31, v * 0.019) + seed * 0.11).g;
      grain *= 0.86 + 0.2 * patches + 0.07 * streaks;
      // the oldest houses have lost some of their plaster, most of it near the ground: a crisp edge, and bricks behind it
      float gap = 0.5 * patches + 0.5 * tex.a + 0.07 * smoothstep(1.6, 0.0, v - g) - 0.03 * streaks;
      float edge = mix(0.71, 0.66, smoothstep(0.8, 1.0, age));
      if (vtPhotoOn > 0.5 && age > 0.8 && (mat == 0 || mat == 7) && !grand && !church) bricks = smoothstep(edge, edge + max(0.006, 0.6 * pw), gap) * fine;
      bool old = worn > 0.0;
      vec2 at = vec2(u, -v) + vec2(fract(seed * 0.37), fract(seed * 0.71)) * 3.0;
      vec4 photo = vtPhotoAt(bricks > 0.5 ? ${photoLayer('brick')} : old ? ${photoLayer('stains')} : ${photoLayer('plaster')}, at * (old ? ${photoScale('stains')} : ${photoScale('plaster')}));
      // (stronger in some places than in others: so the picture's three metres do not repeat along a front)
      float much = vtPhotoOn * (old ? 0.9 * worn * smoothstep(0.35, 0.7, patches + 0.2 * smoothstep(3.0, 0.0, v - g)) : 0.85);
      grain *= mix(1.0, photo.x, much) * (1.0 + much * (photo.w - 0.5) * vec3(0.12, 0.0, -0.14));
      vtWallSlope = photo.yz * vtPhotoOn * mix(0.55, 1.0, bricks);
      wall = base * grain;
      if (bricks > 0.0) {
        // (the plaster is two centimetres thick: its upper edge throws a shadow)
        float rim = smoothstep(edge + 0.02, edge, gap);
        vec3 brick = vec3(0.33, 0.155, 0.10) * photo.x * (1.0 + (photo.w - 0.5) * vec3(0.5, 0.0, -0.4)) * (1.0 - 0.45 * rim);
        wall = mix(wall, brick, bricks);
      }
    }

    // ---- windows: per style width, height, bay, sill, shutters, doors
    float ww = 0.0; float wh = 0.0; float bay = 3.0; float sill = ${f(WINDOW_SIZES.plaster.sill)};
    bool shutters = false; bool band = false;
    float skip = 0.0; float doorP = 0.55; float dw = 1.1; float dh = 2.15;
    vec3 frame = vec3(0.82);
    float h1 = vtHash(vec2(seed, 1.7));
    float h2 = vtHash(vec2(seed, 2.9));
    if (mat == 0) {
      ww = ${f(WINDOW_SIZES.plaster.width)} + 0.3 * h1; wh = ${f(WINDOW_SIZES.plaster.height)} + 0.2 * h2;
      shutters = h1 + h2 > 0.7;
      bay = shutters ? 2.0 * ww + 0.7 + 0.5 * rnd : ww + 1.3 + 0.7 * rnd;
    } else if (mat == 1) {
      ww = ${f(WINDOW_SIZES.stone.width)} + 0.2 * h1; wh = ${f(WINDOW_SIZES.stone.height)} + 0.25 * h2; bay = 2.8 + 1.2 * rnd; sill = ${f(WINDOW_SIZES.stone.sill)};
      shutters = h2 > 0.5; skip = 0.3; dw = 0.9; dh = 1.95;
      frame = vec3(0.30, 0.22, 0.15);
    } else if (mat == 2) {
      if (pick == 0) { doorP = 0.8; dw = 2.4; dh = 2.6; }
      else { ww = ${f(WINDOW_SIZES.wood.width)}; wh = ${f(WINDOW_SIZES.wood.height)}; bay = 2.4 + 0.6 * rnd; sill = ${f(WINDOW_SIZES.wood.sill)}; shutters = h1 > 0.3; skip = 0.15; }
      frame = vec3(0.80, 0.78, 0.72);
    } else if (mat == 3) {
      band = true; ww = ${f(WINDOW_SIZES.hall.width)}; wh = ${f(WINDOW_SIZES.hall.height)}; bay = 1.5; doorP = 0.0;
      frame = vec3(0.35, 0.36, 0.37);
    } else if (mat == 4) {
      ww = ${f(WINDOW_SIZES.modern.width)} + 0.8 * h1; wh = ${f(WINDOW_SIZES.modern.height)} + 0.4 * h2; sill = ${f(WINDOW_SIZES.modern.sill)}; bay = ww + 0.8 + 0.6 * rnd;
      frame = vec3(0.16, 0.16, 0.17);
    } else if (mat == 6) {
      ww = ${f(WINDOW_SIZES.block.width)} + 0.25 * h1; wh = ${f(WINDOW_SIZES.block.height)}; sill = ${f(WINDOW_SIZES.block.sill)}; bay = ww + 1.35 + 0.5 * rnd; doorP = 0.8; dw = 1.5;
      frame = vec3(0.80, 0.81, 0.82);
    } else if (mat == 7) {
      ww = ${f(WINDOW_SIZES.town.width)} + 0.25 * h1; wh = E > ${f(TOWN_TALL)} ? ${f(WINDOW_SIZES.townTall.height)} + 0.2 * h2 : ${f(WINDOW_SIZES.town.height)}; bay = ww + 1.15 + 0.7 * rnd; sill = E > ${f(TOWN_TALL)} ? ${f(WINDOW_SIZES.townTall.sill)} : ${f(WINDOW_SIZES.town.sill)};
      doorP = 0.8; dw = E > 5.5 ? 1.5 : 1.0; dh = E > 5.5 ? 2.5 : 2.1;
      frame = mix(vec3(0.82), vec3(0.28, 0.19, 0.12), step(0.7, h2));
    } else {
      doorP = 0.7; dw = L > 3.5 && pick > 1 ? 2.4 : 0.9; dh = dw > 2.0 ? 2.2 : 1.95;
    }
    if (grand) {
      ww = ${f(GRAND_WINDOW.width)} + 0.2 * h1; wh = min(${f(GRAND_WINDOW.height)} * storey, ${f(GRAND_WINDOW.most)}); bay = ww + 1.75 + 0.6 * rnd; sill = ${f(GRAND_WINDOW.sill)} * storey;
      doorP = L > 14.0 ? 1.0 : 0.25; dw = 2.2; dh = min(3.3, storey - 0.4);
      frame = mix(vec3(0.16, 0.11, 0.08), vec3(0.62), step(0.75, h2));
    }
    // a church: one row of windows as high as its walls are, from the ground to the eaves
    bool pointed = h1 > 0.6;
    float low = max(g - slope * u, g + slope * (L - u));
    float tall = E - low;
    float kind = church ? mod(floor(code / 8.0), 16.0) : 0.0;
    bool tower = kind > 0.5;
    // some gables are the front, with the portal
    bool front = church && !tower && R > E + 1.0 && vtHash(vec2(floor(L * 3.0), seed)) < 0.6;
    if (church) {
      shutters = false; skip = 0.0;
      wh = tower ? clamp(0.55 * L, 1.0, 2.4) : clamp(0.44 * tall, 1.1, 6.0);
      ww = tower ? 0.42 * wh : clamp(0.14 * wh + 0.45, 0.55, 1.3);
      bay = tower ? L : ww + 1.6 + 0.2 * wh + 0.6 * rnd;
      doorP = front ? 1.0 : 0.0; dw = clamp(0.2 * L, 1.1, 2.2); dh = 1.55 * dw + 0.2;
    }
    vec3 shutterCol = VT_SHUTTER[int(mod(seed * 7.0, 6.0))];
    if (mat == 1 || mat == 2) shutterCol = VT_WOOD[int(mod(seed + 1.0, 4.0))] * 0.8;

    // storeys: the ground floor's floor ${f(FLOOR0)} m above the base and ${f(STOREY_EXTRA)} m taller than the rest
    float h0 = storey + ${f(STOREY_EXTRA)};
    float k = v < ${f(FLOOR0)} + h0 ? 0.0 : floor((v - ${f(FLOOR0)} - h0) / storey) + 1.0;
    float floorY = k < 0.5 ? ${f(FLOOR0)} : ${f(FLOOR0)} + h0 + (k - 1.0) * storey;
    float wb = floorY + sill + (k < 0.5 ? ${f(GROUND_SILL)} : 0.0);
    float hallTop = E;
    if (band) {
      // halls: a band of windows under the eaves, and in some high ones more below it (k counts down)
      float pitch = mix(3.4, 4.6, rnd);
      if (higher) for (int i = 0; i < ${GROUND_KNOTS}; i++) hallTop = max(hallTop, vtRealTop(tops, L, (float(i) + 0.5) * L / ${f(GROUND_KNOTS)}, (float(i) + 0.5) * L / ${f(GROUND_KNOTS)}));
      k = higher || (high && (hallLook == 0 || E > 15.0)) ? max(0.0, floor((hallTop - ${f(WINDOW_SIZES.hall.below)} + 0.3 - v) / pitch)) : 0.0;
      wb = hallTop - ${f(WINDOW_SIZES.hall.below)} - wh - k * pitch;
    }
    float clockR = kind > ${f(CHURCH_WALL.tower + 0.5)} ? clamp(${f(CLOCK.share)} * L, ${f(CLOCK.least)}, ${f(CLOCK.most)}) : 0.0;
    if (church) {
      wb = E - wh - (tower ? 0.5 + (clockR > 0.0 ? ${f(CLOCK.above)} + 2.0 * clockR : 0.0) : 0.1 * tall + 0.3);
      k = 0.0;
    }
    float wt = wb + wh;
    // the real ground beside the wall, where it is known: openings keep to it instead of the wall's lower edge
    vec4 ga = floor(vtGa + 0.5);
    vec4 gb = floor(vtGb + 0.5);
    bool land = L > 0.0 && any(notEqual(ga.xyz, vec3(0.0)));
    if (land && church) {
      // the whole row starts higher where the ground would cut it
      float foot = vtLand(ga, gb, L, 0.0, L).y;
      if (wb < foot + ${f(WINDOW_CLEAR)}) wb = foot + 1.0;
      wh = wt - wb;
    }
    float side = shutters ? ww : ww * 0.5;
    float margin = max(${f(WINDOW_MARGIN.least)}, side + ${f(WINDOW_MARGIN.beyond)});
    float n = ww > 0.0 && L - 2.0 * margin >= ww ? floor((L - 2.0 * margin - ww) / bay) + 1.0 : 0.0;
    float c0 = 0.5 * L - 0.5 * (n - 1.0) * bay;
    float j = floor((u - c0) / bay + 0.5);
    float cu = c0 + j * bay;
    float x = u - cu;
    // town houses of two storeys and more: shops or a rusticated ground floor
    bool shop = mat == 7 && !grand && E > ${f(TOWN_TALL)} && k < 0.5 && h1 > 0.45;
    if (shop) {
      ww = bay - 0.55; wh = ${f(WINDOW_SIZES.shop.height)};
      wb = floorY + ${f(WINDOW_SIZES.shop.sill)}; wt = wb + wh;
      side = ww * 0.5;
      frame = vec3(0.17, 0.16, 0.15);
    }
    float fkey = floor(L * 3.0) + floor(E * 7.0) * 0.37 + seed * 0.13;
    // the highest ground under the window
    float gAt = land ? vtLand(ga, gb, L, cu - side, cu + side).y : max(g + slope * (cu - side - u), g + slope * (cu + side - u));
    float topAt = min(vtTop(cu - side, L, E, Ur, R), vtTop(cu + side, L, E, Ur, R));
    if (higher) topAt = max(topAt, vtRealTop(tops, L, cu - side, cu + side));
    bool win = n > 0.5 && j >= 0.0 && j < n && wt + ${f(WINDOW_CLEAR)} <= topAt && wb >= gAt + ${f(WINDOW_CLEAR)} && (band ? hallTop > ${f(WINDOW_SIZES.hall.eave)} : true) && vtHash(vec2(j + fkey, k + seed)) >= skip;
    bool withinRows = rows < 0.5 || k < rows;
    win = win && withinRows;
    if (church) win = win && tall > 2.4 && wh > ww && !(front && abs(cu - Ur) < 0.5 * (dw + ww) + 0.4);

    // a door on the ground: one per facade (halls: gates on their own grid)
    float dbay = ${f(HALL_GATE_BAY)};
    float dn = floor((L - 2.0) / dbay);
    float doff = 0.5 * (L - dn * dbay);
    float dj = mat == 3 ? floor((u - doff) / dbay) : floor(vtHash(vec2(fkey, 5.3)) * max(n, 1.0));
    // (in the middle of a representative front)
    if (grand && L > 14.0) dj = floor(0.5 * n);
    float dc = mat == 3 ? doff + (dj + 0.5) * dbay : (n > 0.5 ? c0 + dj * bay : 0.5 * L);
    if (mat == 3) { dw = 4.0; dh = 4.2; doorP = 0.45; }
    if (church) dc = clamp(Ur, 0.5 * dw, max(L - 0.5 * dw, 0.5 * dw));
    float dg0 = g + slope * (dc - u);
    float dk = dg0 + 1.0 < ${f(FLOOR0)} + h0 ? 0.0 : floor((dg0 + 1.0 - ${f(FLOOR0)} - h0) / storey) + 1.0;
    float dFloor = dk < 0.5 ? ${f(FLOOR0)} : ${f(FLOOR0)} + h0 + (dk - 1.0) * storey;
    if (church) dFloor = dg0;
    float dTop = max(dFloor, dg0) + dh;
    float dFoot = dg0 - 1.0;
    bool stands = true;
    if (land) {
      // on the higher side of a slope, with a step down to the lower one; none where that is a climb, or without ground
      vec3 at = vtLand(ga, gb, L, dc - 0.5 * dw, dc + 0.5 * dw);
      dg0 = at.y;
      dFoot = dg0;
      dTop = dg0 + dh;
      stands = at.z > 0.5 && at.y - at.x < ${f(DOOR_STEP)};
    }
    bool hasDoor = stands && L >= dw + 1.2 && vtHash(vec2(fkey + (mat == 3 ? dj : 0.0), 9.1)) < doorP && dTop + 0.2 <= max(min(vtTop(dc - dw * 0.5, L, E, Ur, R), vtTop(dc + dw * 0.5, L, E, Ur, R)), higher ? vtRealTop(tops, L, dc - dw * 0.5, dc + dw * 0.5) : 0.0) && (mat == 3 ? dj >= 0.0 && dj < dn : true);
    // the lower bands stand well above the ground, and stop beside a gate
    if (band && k > 0.5) win = win && wb >= gAt + 1.6 && !(hasDoor && wb < dTop + 0.3 && abs(cu - dc) < 0.5 * (dw + bay) + 0.2);
    // no window where the door is
    if (hasDoor && mat != 3 && abs(cu - dc) < 0.01 && (land ? wb < dTop + 0.25 && wt > dg0 - 0.1 : k == dk)) win = false;

    vec3 col = wall;
    // a short wall of a high hall has no room for windows: a painted stripe goes on at their height
    if (high && n < 0.5) col = mix(col, stripe * grain, vtBox(v, wb, wt, pv));
    if (mat == 7 && E > 5.5) {
      // string courses at the floors, a cornice under the eaves, joints in the ground floor's render
      vec3 trim = mix(base, vec3(0.86, 0.84, 0.79), 0.65);
      float course = k > 0.5 && withinRows ? vtBox(v - floorY, -0.14, 0.12, pv) : 0.0;
      float edge = vtTop(clamp(u, 0.0, L), L, E, Ur, R) - v;
      cover = max(course, vtBox(edge, 0.0, 0.42, pv));
      col = mix(col, trim, cover);
      col *= 1.0 - 0.3 * max(withinRows ? vtBox(v - floorY, -0.22, -0.14, pv) * step(0.5, k) : 0.0, vtBox(edge, 0.42, 0.56, pv));
      if (k < 0.5) col *= 0.9 - 0.16 * vtBox(fract((v - g) / 0.42), 0.0, 0.07, pv / 0.42);
    }
    // the windows of the top floor of a representative building: often with round tops
    bool arched = grand && k > 0.5 && h2 > 0.3 && (rows > 0.0 ? k == rows - 1.0 : wt + 0.75 * storey > E);
    if (grand && L > 3.0) {
      vec3 trim = mix(base, vec3(0.86, 0.84, 0.79), 0.72);
      float edge = vtTop(clamp(u, 0.0, L), L, E, Ur, R) - v;
      if (k > 0.5 && n > 0.5) {
        // pilasters between the windows, from the first floor to the cornice, with a base and a capital
        float p = 0.5 * bay - abs(x);
        float shaft = vtBox(v, ${f(FLOOR0)} + h0 + 0.12, E - 0.85, pv);
        float ends = max(vtBox(edge, 0.85, 1.25, pv), vtBox(v, ${f(FLOOR0)} + h0 + 0.12, ${f(FLOOR0)} + h0 + 0.45, pv));
        col *= 1.0 - 0.24 * shaft * vtBox(p, 0.2, 0.36, pu + 0.05);
        col = mix(col, trim * (0.97 + 0.06 * tex.g), shaft * vtBox(p, -1.0, 0.2, pu));
        col = mix(col, trim * 1.05, ends * vtBox(p, -1.0, 0.29, pu));
        cover = max(shaft * vtBox(p, -1.0, 0.2, pu), ends * vtBox(p, -1.0, 0.29, pu));
      }
      // the cornice: a frieze, a row of small blocks and the ledge over them with its shadow
      col = mix(col, trim, vtBox(edge, 0.0, 0.85, pv));
      cover = max(cover, vtBox(edge, 0.0, 0.85, pv));
      col *= 1.0 - 0.34 * vtBox(edge, 0.3, 0.52, pv) * mix(0.5, step(0.5, fract(u / 0.42)), fine);
      col *= 1.0 - 0.3 * vtBox(edge, 0.85, 1.05, pv);
      if (k < 0.5) {
        // blocks of render: the upright joints, moved by half a block in every other row
        float row = floor((v - g) / 0.42);
        col *= 1.0 - 0.14 * vtBox(fract(u / 1.1 + 0.5 * mod(row, 2.0)), 0.0, 0.03, pu / 1.1);
      }
    }
    // blocks, and some modern houses: columns of loggias, the parapets and the strip around them in a second colour, joints between the panels
    bool loggia = false;
    bool balconies = mat == 4 && !airport && E > ${f(BALCONY.eave)} && L > ${f(BALCONY.length)} && vtHash(vec2(seed, 5.9)) < ${f(BALCONY.share)};
    if ((mat == 6 || balconies) && L > 6.0 && n > 2.5) {
      // (light on the modern houses that have a colour)
      vec3 accent = mat == 4 && mod(floor(seed / 4.0), 3.0) > 0.5 ? vec3(0.76, 0.75, 0.71) * foot : base * VT_ACCENT[int(mod(floor(seed / 4.0), 4.0))];
      float period = h2 > 0.5 ? 3.0 : 4.0;
      loggia = j >= 0.0 && j < n && mod(j + floor(h1 * 4.0), period) < 0.5 && k > 0.5 && floorY + storey <= max(E + 0.1, higher ? topAt : 0.0);
      // not in the ground, nor over the door
      if (loggia && (floorY < gAt + ${f(WINDOW_CLEAR)} || (hasDoor && abs(cu - dc) < 0.01 && floorY < dTop + 0.1))) loggia = false;
      // (a modern house has the strip only where there is a loggia)
      bool strip = loggia || (mat == 6 && j >= 0.0 && j < n && mod(j + floor(h1 * 4.0), period) < 0.5);
      if (strip) col = mix(col, accent * grain, mix(0.75, 0.0, mapColour));
      if (mat == 6) col *= 1.0 - 0.2 * max(vtBox(abs(v - floorY), -1.0, 0.025, pv), vtBox(abs(abs(x) - 0.5 * bay), -1.0, 0.02, pu));
    }
    // in a block some people had their own flat insulated and painted, in a colour of their own
    if (mat == 6 && !airport && worn > 0.2 && n > 1.5 && j >= 0.0 && j < n && k > 0.5 && !loggia) {
      float own = vtHash(vec2(floor((j + floor(h1 * 2.0)) * 0.5) + fkey, k * 3.3));
      if (own < 0.09 && floorY + storey < topAt + 0.6) col = mix(col, VT_OWN[int(own * 44.0)] * (0.96 + 0.08 * tex.g), 0.75 * (1.0 - mapColour));
    }
    float glass = 0.0;
    float opening = 0.0;
    if (tower && tall > 30.0 && v < wb - 0.8) {
      // the long shaft of a high tower: a ledge every few metres, and a narrow window between two of them
      float part = (wb - 0.8 - low) / floor((wb - 0.8 - low) / 8.0);
      float y = mod(v - low, part);
      col = mix(col, mix(base, vec3(0.86, 0.84, 0.79), 0.5), vtBox(y, part - 0.45, part, pv));
      col *= 1.0 - 0.3 * vtBox(y, part - 0.68, part - 0.45, pv);
      vec2 at = vec2(u - 0.5 * L, y - 0.45 * part);
      float slit = v - low > part ? vtArch(at.x, at.y, 0.32, 1.7, false, pw) : 0.0;
      col = mix(col, mix(base, vec3(0.86, 0.84, 0.79), 0.5), v - low > part ? vtArch(at.x, at.y + 0.16, 0.48, 2.02, false, pw) : 0.0);
      col = mix(col, vec3(0.05, 0.055, 0.06), slit);
      opening = slit;
    }
    if (church) {
      // the windows, a round one over the portal, and the louvres of a tower
      float ox = u - Ur;
      float oy = v - max(E, dTop + 0.9) - 0.1 * (R - E);
      float or0 = clamp(0.07 * L, 0.35, 1.2);
      bool rose = front && abs(ox) < or0 + 0.4 && L > 4.0 && E + 0.1 * (R - E) + 2.2 * or0 < vtTop(Ur - or0, L, E, Ur, R) && v > dTop + 0.3;
      if (win || rose) {
        vec2 at = rose ? vec2(ox, oy - or0) : vec2(x, v - wb);
        vec2 inner = at - 0.32 * eyeK;
        vec2 lit = inner + 0.32 * sunK;
        #define vtHole(p, grow) (rose ? clamp(0.5 - (length(p) - or0 - (grow)) / pw, 0.0, 1.0) : vtArch((p).x, (p).y + (grow), 0.5 * ww + (grow), wh + 2.0 * (grow), pointed, pw))
        float hole = vtHole(at, 0.0);
        // a light surround of stone
        col = mix(col, mat == 1 ? base * 1.25 : mix(base, vec3(0.62, 0.60, 0.55), 0.55), vtHole(at, 0.16) * (1.0 - hole) * 0.8);
        vec3 pane;
        if (tower) {
          // louvres before the bells
          float slat = fract(inner.y / 0.22);
          pane = vec3(0.13, 0.10, 0.075) * mix(0.8, 0.35 + 1.1 * slat, 1.0 - smoothstep(0.05, 0.15, pw));
        } else {
          // leaded panes, some a little coloured
          float lead = max(vtBox(abs(fract(inner.x / 0.3) - 0.5) * 0.3, 0.135, 1.0, pw), vtBox(abs(fract(inner.y / 0.42) - 0.5) * 0.42, 0.195, 1.0, pw));
          float tint = vtHash(floor(inner / vec2(0.3, 0.42)) + seed);
          pane = mix(vec3(0.05, 0.06, 0.07), vec3(0.10, 0.085, 0.06), tint) * (1.0 - 0.55 * lead);
        }
        float open = vtHole(inner, -0.05);
        pane *= 1.0 - 0.4 * sunOn * (1.0 - vtHole(lit, 0.0));
        col = mix(col, mix(base * 0.55, pane, open), hole);
        opening = hole;
        if (!tower) glass = hole * open * 0.8;
      }
    } else if (win) {
      float y = v - wb;
      float inWin = vtBox(x, -0.5 * ww, 0.5 * ww, pu) * vtBox(y, 0.0, wh, pv);
      float fr = 0.07;
      // the frame and the panes sit behind the wall's face: the point of that plane seen through this fragment
      float deep = band ? 0.0 : shop ? 0.2 : mat == 1 ? 0.22 : mat == 4 || mat == 6 ? 0.13 : 0.16;
      float xi = x - deep * eyeK.x;
      float yi = y - deep * eyeK.y;
      float within = band ? 1.0 : vtBox(xi, -0.5 * ww, 0.5 * ww, pu) * vtBox(yi, 0.0, wh, pv);
      float inGlass = vtBox(xi, -0.5 * ww + fr, 0.5 * ww - fr, pu) * vtBox(yi, fr, wh - fr, pv);
      if (band) {
        // mullions every bay along the band
        inWin = vtBox(y, 0.0, wh, pv) * vtBox(u, 0.6, L - 0.6, pu);
        inGlass = vtBox(y, fr, wh - fr, pv) * (1.0 - vtBox(0.5 * bay - abs(x), -1.0, fr, pu)) * vtBox(u, 0.6 + fr, L - 0.6 - fr, pu);
      } else {
        if (ww > 0.9) inGlass *= 1.0 - vtBox(xi, -0.035, 0.035, pu);
        if (wh > 1.2 && mat != 4) inGlass *= 1.0 - vtBox(yi, wh * 0.72 - 0.03, wh * 0.72 + 0.03, pv);
      }
      if (arched) {
        inWin *= vtArch(x, y, 0.5 * ww, wh, false, pw);
        within *= vtArch(xi, yi, 0.5 * ww, wh, false, pw);
        inGlass *= vtArch(xi, yi, 0.5 * ww - fr, wh - fr, false, pw);
      }
      // the sill below, a lighter surround on old houses
      float inSill = (1.0 - inWin) * vtBox(x, -0.5 * ww - 0.06, 0.5 * ww + 0.06, pu) * vtBox(y, -0.08, 0.0, pv);
      if (((mat == 0 && h2 > 0.55) || (mat == 7 && E > 5.5 && !shop)) && !band) {
        float surround = (1.0 - inWin) * (arched ? vtArch(x, y + 0.13, 0.5 * ww + 0.13, wh + 0.26, false, pw) : vtBox(x, -0.5 * ww - 0.13, 0.5 * ww + 0.13, pu) * vtBox(y, -0.13, wh + 0.13, pv));
        col = mix(col, mat == 7 ? mix(base, vec3(0.86, 0.84, 0.79), 0.65) : base * 1.08 + 0.03, surround);
        cover = max(cover, surround);
      }
      if (grand && k > 0.5 && !arched) {
        // a hood over the window, its shadow, and a panel under the sill
        float across = x / (0.5 * ww + 0.32);
        float rise = h1 > 0.35 ? 0.34 * sqrt(max(0.0, 1.0 - across * across)) : 0.34 * max(0.0, 1.0 - abs(across));
        vec3 trim = mix(base, vec3(0.86, 0.84, 0.79), 0.72);
        float wide = vtBox(across, -1.0, 1.0, pu);
        col = mix(col, trim, wide * vtBox(y - wh, 0.2, 0.34 + rise, pv));
        cover = max(cover, wide * vtBox(y - wh, 0.2, 0.34 + rise, pv));
        col *= 1.0 - 0.3 * wide * vtBox(y - wh, 0.08, 0.2, pv);
        col = mix(col, trim, 0.7 * vtBox(x, -0.5 * ww, 0.5 * ww, pu) * vtBox(y, -0.5, -0.16, pv));
      }
      // Ambient shade under the projecting sill and inside the top and sides of the reveal.
      float halfW = 0.5 * ww;
      float inset = halfW - abs(x);
      float head = wh - y;
      float shade = 1.0;
      if (!band && !shop) {
        // what the rain washes off the sill runs down the wall, most of it at the sill's ends
        float run = vtBox(x, -halfW - 0.09, halfW + 0.09, pu + 0.06) * smoothstep(-1.5, -0.08, y) * (1.0 - vtBox(y, -0.08, 100.0, pv));
        col *= 1.0 - run * (0.1 + 0.9 * worn) * clamp(0.1 + 1.6 * (streaks - 0.42) + 0.12 * smoothstep(0.2, 0.0, inset), 0.0, 0.42) * vtPhotoOn;
      }
      if (!band) {
        float sillShade = vtBox(inset, -0.07, ww, pu) * vtBox(y, -0.22, -0.06, pv);
        col *= 1.0 - 0.38 * sillShade * smoothstep(-0.22, -0.08, y);
        float reveal = arched ? vtArch(x, y, halfW + 0.09, wh + 0.09, false, pw) : vtBox(inset, -0.09, ww, pu) * vtBox(y, 0.0, wh + 0.09, pv);
        col *= 1.0 - reveal * (0.32 + 0.24 * smoothstep(-0.04, 0.04, -head));
        shade = mix(0.7, 1.0, smoothstep(0.0, 0.26, min(wh - yi, (halfW - abs(xi)) * 2.0)));
        // the edge of the opening throws its shadow on the frame
        float sx = xi + deep * sunK.x;
        float sy = yi + deep * sunK.y;
        shade *= 1.0 - 0.5 * sunOn * (1.0 - vtBox(sx, -halfW, halfW, pu + 0.015) * vtBox(sy, -1.0, wh, pv + 0.015));
      }
      col = mix(col, vec3(0.62, 0.60, 0.56), inSill);
      cover = max(cover, inSill);
      // the reveal: its sides, the dark head and the light sill
      vec3 reveal = base * (yi < 0.0 ? 0.86 : yi > wh ? 0.42 : 0.62);
      col = mix(col, mix(reveal, frame * shade, within), inWin);
      opening = inWin;
      // One stable choice per bay and storey. Lowered blinds screen the sky reflection.
      float state = vtHash(vec2(j * 1.3 + fkey, k * 2.1));
      float drop = mix(0.22, 0.88, smoothstep(0.67, 1.0, state));
      float blind = step(shop ? 0.9 : 0.67, state) * vtBox(wh - yi, 0.0, wh * drop, pv);
      if (band) {
        // Keep the lighter curtains within each industrial bay.
        blind = 0.5 * step(0.75, state) * vtBox(x, -halfW, halfW, pu) * vtBox(y, wh * 0.35, wh, pv);
      }
      // close by one looks into a room (facade-rooms.ts)
      vec3 behind = vec3(0.035, 0.04, 0.045);
      vec3 lampLit = vec3(1.0);
      float roomy = 0.0;
#ifndef VT_FACADE_LOW
      roomy = band ? 0.0 : (1.0 - smoothstep(0.06, 0.14, pw)) * vtPhotoOn;
      if (roomy > 0.0 && blind < 0.99 && inGlass * inWin > 0.0) {
        float away = length(vViewPosition) / sqrt(1.0 + dot(eyeK, eyeK));
        // (a shop lies behind three windows)
        float span = shop ? 3.0 : 1.0;
        vec4 size = vec4(0.5 * span * bay - 0.06, floorY - wb, floorY + (k < 0.5 ? h0 : storey) - 0.25 - wb, vtHash(vec2(floor(j / span) * 5.1 + fkey, k * 2.7 + 0.4)));
        vec2 at = vec2(xi + (shop ? (mod(j, 3.0) - 1.0) * bay : 0.0), yi);
        behind = mix(behind, vtInside(at, eyeK, sunK, size, vec4(halfW, wh, sunOn, shop ? bay : 100.0), shop, vec2(pu, pv), away, lampLit), roomy);
      }
#endif
      vec3 glassCol = mix(behind, vec3(0.40, 0.37, 0.31) * (0.9 + 0.1 * step(0.5, fract(yi / 0.09))), blind);
      // net curtains drawn to the sides of many rooms
      float net = 0.0;
      if (!band && !shop && mat != 4) {
        // (the folds go before they are thinner than a pixel)
        float fold = 1.0 - smoothstep(0.015, 0.045, pu);
        net = step(0.3, vtHash(vec2(j * 3.1 + fkey, k * 1.9))) * smoothstep(0.16, 0.3, abs(xi) / ww + 0.04 * fold * sin(xi * 70.0));
        glassCol = mix(glassCol, vec3(0.30, 0.295, 0.28) * (0.85 + 0.15 * fold * sin(xi * 90.0)), net * (1.0 - blind) * 0.75);
      }
      col = mix(col, glassCol * shade, inGlass * inWin);
      glass = inGlass * inWin * (1.0 - blind * 0.6);
      if (shutters) {
        // Paired leaves either flank the opening or meet over the glass.
        bool closed = state < 0.22;
        float sx = closed ? abs(x) : -inset;
        float panel = vtBox(sx, 0.065, halfW - 0.065, pu) * vtBox(y, 0.08, wh - 0.08, pv);
        float rail = vtBox(y, wh * 0.46, wh * 0.54, pv);
        float slat = mix(0.78, 0.63 + 0.30 * smoothstep(0.0, 0.5, abs(fract(y / 0.07) - 0.5)), 1.0 - smoothstep(0.012, 0.025, pv));
        float finish = mix(1.2, slat, panel * (1.0 - rail));
        float leaf = vtBox(sx, 0.0, halfW, pu) * vtBox(y, 0.0, wh, pv);
        if (closed) {
          leaf = inWin;
          finish *= 1.0 - 0.55 * vtBox(x, -0.012, 0.012, pu);
          glass = 0.0;
        } else {
          // Soft contact at the outside edge and below the open leaves.
          float contact = vtBox(sx, 0.0, halfW + 0.045, pu + 0.05) * vtBox(y, -0.075, wh, pv + 0.06);
          col *= 1.0 - 0.36 * contact;
        }
        col = mix(col, shutterCol * finish, leaf);
      }
      if (home > 0.0 && !(shutters && state < 0.22)) {
        // each window by its place in the wall; halls light several bays in one
        float h = vtHash(band ? vec2(floor(j / 5.0) * 3.7 + fkey, 1.0 + k * 5.3) : vec2((shop ? floor(j / 3.0) : j) * 7.7 + fkey, k * 5.3 + 0.7));
        if (h < (shop ? 0.85 : home)) {
          // the lamp hangs from the ceiling; curtains and blinds screen it
          float look = 0.6 + 0.4 * clamp(yi / wh, 0.0, 1.0);
          if (!band && !shop) look *= 1.0 - 0.45 * smoothstep(0.18, 0.42, abs(xi) / ww + 0.03 * sin(xi * 60.0 + h * 90.0));
          look *= 1.0 - 0.45 * blind;
          // from afar the share of the pixel that is window
          float seen = 0.85 * vtBox(x, -0.5 * ww, 0.5 * ww, pu) * vtBox(y, 0.0, wh, pv);
          room = vtRoomColour(fract(h * 17.3)) * mix(vec3(look), lampLit, roomy * (1.0 - blind) * (1.0 - 0.75 * net)) * mix(seen, inGlass * inWin, smoothstep(0.35, 0.12, pw));
        }
      }
    }
    if (loggia) {
      // half of them are glazed in, the others open with a shaded back wall
      float y = v - floorY;
      float half0 = 0.5 * bay - 0.12;
      float inside = vtBox(x, -half0, half0, pu);
      float upper = inside * vtBox(y, 1.0, storey - 0.22, pv);
      bool glazed = vtHash(vec2(j * 2.3 + fkey, k * 3.7)) > 0.5;
      float lamp = vtHash(vec2(j * 7.7 + fkey, k * 5.3 + 0.7));
      vec3 roomLight = lamp < home ? vtRoomColour(fract(lamp * 17.3)) : vec3(0.0);
      if (glazed) {
        float bars = max(vtBox(abs(fract(x / 0.75 + 0.5) - 0.5) * 0.75, -1.0, 0.035, pu), vtBox(abs(y - storey + 0.75), -1.0, 0.03, pv));
        float curtain = 0.35 * step(0.6, vtHash(vec2(floor(x / 0.75 + 0.5) + j, k)));
        col = mix(col, mix(mix(vec3(0.05, 0.06, 0.065), vec3(0.45, 0.43, 0.38), curtain), vec3(0.78), bars), upper);
        glass = mix(glass, (1.0 - bars) * (1.0 - curtain), upper);
        room = mix(room, roomLight * ((1.0 - bars) * (0.65 - 0.6 * curtain)), upper);
      } else {
        // a room of air 1.1 m deep: the ray from the eye meets its back wall, a side, the ceiling or the floor
        float far0 = 1.1;
        float headY = storey - 0.22;
        float tx = (abs(eyeK.x) > 1e-4 ? (eyeK.x > 0.0 ? x + half0 : half0 - x) / abs(eyeK.x) : 99.0);
        float ty = (abs(eyeK.y) > 1e-4 ? (eyeK.y > 0.0 ? y : headY - y) / abs(eyeK.y) : 99.0);
        float t = min(far0, min(tx, ty));
        vec2 hit = vec2(x, y) - t * eyeK;
        bool back = t > far0 - 1e-3;
        vec3 air = base * grain * (back ? 0.62 : ty < tx ? (eyeK.y > 0.0 ? 0.5 : 0.36) : 0.5);
        // darker towards the corners
        air *= mix(0.62, 1.0, smoothstep(0.0, 0.5, min(half0 - abs(hit.x), headY - hit.y))) * mix(1.0, 0.8, t / far0);
        float pane = 0.0;
        if (back) {
          // the balcony door with its window beside it
          float dx = hit.x - (h1 > 0.5 ? 0.3 : -0.3);
          float leafs = vtBox(dx, -0.95, 0.95, pu) * vtBox(hit.y, 0.0, 2.15, pv);
          pane = leafs * (1.0 - vtBox(abs(abs(dx) - 0.47), 0.4, 1.0, pu)) * vtBox(hit.y, dx < 0.0 ? 0.12 : 0.85, 2.05, pv);
          air = mix(air, frame * 0.6, leafs);
          air = mix(air, dx < 0.0 || hit.y > 0.85 ? vec3(0.035, 0.04, 0.045) : base * 0.55, pane);
        }
        // the sun reaches in as far as the parapet, the sides and the slab above let it
        vec2 light = hit + t * sunK;
        float lit = sunOn * vtBox(light.x, -half0, half0, pu + 0.03) * vtBox(light.y, 1.0, headY, pv + 0.03);
        air *= 1.0 + 0.75 * lit;
        col = mix(col, air, upper);
        glass = mix(glass, pane * 0.6, upper);
        // (it shines through the balcony door onto the loggia's own walls)
        room = mix(room, roomLight * mix(air * 0.7, vec3(0.85), pane), upper);
      }
      float parapet = inside * vtBox(y, 0.0, 1.0, pv);
      vec3 pc = base * mix(vec3(1.06), vec3(0.8), step(0.6, h2)) * (0.94 + 0.1 * tex.g);
      pc *= 1.0 - 0.25 * vtBox(y, 0.93, 1.0, pv);
      col = mix(col, pc, parapet);
      cover = max(cover, max(parapet, upper));
      glass *= 1.0 - parapet;
      room *= 1.0 - parapet;
      col *= 1.0 - 0.35 * inside * vtBox(y, -0.14, 0.0, pv);
    }
    if (hasDoor) {
      float inDoor = vtBox(u - dc, -0.5 * dw, 0.5 * dw, pu) * vtBox(v, dFoot, dTop, pv);
      float dUnder = land ? dg0 : dg0 - 2.0;
      float ddeep = mat == 3 ? 0.1 : 0.2;
      float xd = u - dc - ddeep * eyeK.x;
      float yd = v - ddeep * eyeK.y;
      float behind = vtBox(xd, -0.5 * dw, 0.5 * dw, pu) * vtBox(yd, dUnder, dTop, pv);
      float inLeaf = inDoor * vtBox(xd, -0.5 * dw + 0.08, 0.5 * dw - 0.08, pu) * vtBox(yd, dUnder, dTop - 0.08, pv);
      vec3 leaf = mat == 3 ? VT_INDUSTRIAL[int(mod(seed + 2.0, 4.0))] * (0.85 + 0.15 * step(0.5, fract((v - dg0) / 0.5))) : VT_WOOD[pick] * (0.75 + 0.25 * tex.b);
      float dy = yd - (dTop - dh);
      float dglass = 0.0;
      if (mat != 3 && mat != 5) {
        // two leaves on a wide door; raised panels, or glass in the upper half
        float half1 = dw > 1.3 ? 0.25 * dw : 0.5 * dw;
        float xl = dw > 1.3 ? abs(xd) - half1 : xd;
        float panelX = half1 - 0.2;
        float low = vtBox(xl, -panelX, panelX, pu) * vtBox(dy, 0.2, 0.85, pv);
        float high = vtBox(xl, -panelX, panelX, pu) * vtBox(dy, 1.02, dh - 0.3, pv);
        leaf *= 1.0 - 0.28 * (low + high) * (1.0 - vtBox(xl, -panelX + 0.04, panelX - 0.04, pu) * max(vtBox(dy, 0.24, 0.81, pv), vtBox(dy, 1.06, dh - 0.34, pv)));
        if (!church && (mat >= 6 || h1 > 0.6)) {
          dglass = high;
          leaf = mix(leaf, vec3(0.04, 0.045, 0.05), high);
        }
        if (dw > 1.3) leaf *= 1.0 - 0.6 * vtBox(xd, -0.012, 0.012, pu);
        leaf *= 1.0 - 0.45 * sunOn * (1.0 - vtBox(xd + ddeep * sunK.x, -0.5 * dw, 0.5 * dw, pu + 0.015) * vtBox(yd + ddeep * sunK.y, -100.0, dTop, pv + 0.015));
      }
      col = mix(col, mix(base * (yd > dTop ? 0.4 : 0.6), frame * 0.8, behind), inDoor);
      glass = mix(glass, dglass, inLeaf);
      opening = max(opening, inDoor);
      col = mix(col, leaf, inLeaf);
      if (land) {
        // the steps below it, seen where the ground falls away
        float inStep = vtBox(u - dc, -0.5 * dw - 0.15, 0.5 * dw + 0.15, pu) * vtBox(v, dg0 - 1.0, dg0, pv);
        float tread = fract((dg0 - v) / 0.17) * 0.17;
        col = mix(col, vec3(0.36, 0.35, 0.33) * (0.75 + 0.35 * tex.r) * mix(0.6, 1.0, smoothstep(0.0, 0.05, tread)), inStep);
        opening = max(opening, inStep);
      }
      float porch = vtHash(vec2(fkey, 12.7));
      if (home > 0.0 && mat != 3) {
        // the hall behind the glass, and at every other door a lamp above it that lights the wall
        room = mix(room, vtRoomColour(0.4) * (0.28 + 0.3 * smoothstep(1.0, 2.2, dy)), dglass * inLeaf);
        vec2 at = vec2(u - dc, v - dTop - 0.25);
        float r2 = dot(at, at);
        if (porch < 0.55) room += vtRoomColour(porch) * fine * (col * 0.9 * exp(-0.9 * r2) + 1.1 * smoothstep(0.013, 0.005, r2));
      }
    }
    // plinth along the ground; stone and wood houses stand on a stone base
    float plinthH = mat == 1 ? 0.0 : mat == 2 || mat == 5 ? 0.5 : mat == 3 ? 0.3 : grand ? 0.9 : 0.45;
    float inPlinth = vtBox(v - g, -50.0, plinthH, pv) * (L > 0.0 ? 1.0 : 0.0);
    vec3 plinthCol = mat == 2 || mat == 5 || grand ? VT_STONE[pick] * (0.55 + 0.6 * tex.r) : mat == 3 ? vec3(0.32, 0.32, 0.30) : base * vec3(0.62, 0.61, 0.6);
    col = mix(col, plinthCol, inPlinth * (1.0 - opening));
    // a darker band under the eaves (cornice and the roof's shade)
    float below = vtTop(clamp(u, 0.0, L), L, E, Ur, R) - v;
    // (the edge of the data is no edge where the wall goes on above it)
    if (higher && vtRealTop(tops, L, u, u) > below + v + 0.5) below = 9.0;
    if (L > 0.0) col *= mix(mix(0.8, 1.0, smoothstep(0.0, 0.9, below)), 1.0, mat == 3 ? 0.5 : 0.0) * (1.0 - 0.12 * vtBox(below, -1.0, 0.2, pv));

#ifndef VT_FACADE_LOW
    if (L > 5.0 && !church && (mat == 0 || mat >= 6)) {
      // a zinc rain pipe beside the corner, round, with its shadow
      float at = seed < 128.0 ? u - 0.28 : L - 0.28 - u;
      float pipeU = seed < 128.0 ? 0.28 : L - 0.28;
      float top = max(vtTop(pipeU, L, E, Ur, R), higher ? vtRealTop(tops, L, pipeU, pipeU) : 0.0) - 0.1;
      float run = vtBox(v, g - 1.0, top, pv);
      col *= 1.0 - 0.3 * run * vtBox(at, -0.14, 0.12, pu + 0.05);
      float pipe = run * vtBox(at, -0.05, 0.05, pu);
      col = mix(col, vec3(0.34, 0.35, 0.36) * (0.62 + 0.5 * sqrt(max(0.0, 1.0 - at * at * 400.0))) * (1.0 - 0.35 * vtBox(fract(v / 2.0), 0.0, 0.02, pv / 2.0)), pipe);
      cover = max(cover, pipe);
    }
    if (mat == 6 && win && !loggia && vtHash(vec2(j * 5.7 + fkey, k * 7.3)) > 0.86 && k > 0.5) {
      // an air conditioner under some windows
      float ax = x - 0.1;
      float ay = v - wb + 0.62;
      col *= 1.0 - 0.4 * vtBox(ax, -0.36, 0.5, pu + 0.06) * vtBox(ay, -0.42, 0.24, pv + 0.06);
      float unit = vtBox(ax, -0.4, 0.4, pu) * vtBox(ay, -0.27, 0.27, pv);
      float r = length(vec2(ax + 0.1, ay));
      vec3 uc = vec3(0.62, 0.62, 0.6) * (1.0 - 0.2 * vtBox(ay, -0.27, -0.2, pv));
      uc = mix(uc, vec3(0.1) + 0.12 * step(0.5, fract(r / 0.045)), vtBox(r, -1.0, 0.21, pw));
      col = mix(col, uc, unit);
      glass *= 1.0 - unit;
    }
#endif

    vec3 far = mix(base, VT_WINDOW_AVG, L > 0.0 ? church ? ${f(CHURCH_WINDOW_SHARE)} : VT_SHARE[mat] : 0.0);
    if (airport) vtAirport(mat, mod(floor(code / 8.0), 16.0), seed, vec2(u, v), L, vtTop(clamp(u, 0.0, L), L, E, Ur, R), E, pw, eyeK, tex, col, glass, room, far);

    // the ground takes the light from the foot of a wall; splashed dirt above it, in streaks
    if (L > 0.0) {
      float lift = max(v - g, 0.0);
      col *= mix(0.66, 1.0, smoothstep(-0.1, 1.5, lift));
      col *= 1.0 - 0.16 * smoothstep(2.6, 0.2, lift + 1.6 * tex.a) * (1.0 - opening);
    }

    // from afar: the average of wall and windows
    diffuseColor.rgb = mix(far, col, detail);
    if (clockR > 0.0) {
      // the clock on a church tower, lit by night; it shows for longer than the windows
      vec2 at = vec2(u - 0.5 * L, v - (E - ${f(CLOCK.above)} - clockR));
      float dial = vtClock(at, clockR, 12.0 * vtHash(vec2(seed, 7.7)), pw);
      float seen = 1.0 - smoothstep(0.8, 1.6, pw);
      vec3 face = mix(vec3(0.80, 0.78, 0.70), vec3(0.05, 0.05, 0.06), clamp(dial - 1.0, 0.0, 1.0));
      diffuseColor.rgb = mix(diffuseColor.rgb, face, min(dial, 1.0) * seen);
      room += vtWindowLight * face * min(dial, 1.0) * 0.45;
    }
    vtGlass = glass * detail;
    vtWallSlope *= 1.0 - max(opening, 0.85 * cover);
    vtRoom = room;
    vtPw = pw;
    // (the rows of a terminal stay rows from afar, not the points of homes)
    vtHomes = airport ? -1.0 : mat == 5 || church ? 0.0 : 1.0;
  }
`;

/** After the lighting: the lit rooms, and the sky mirrored in the glass (Fresnel), not on low. */
const WALL_REFLECTION = `
  if (vtWindowLight.r > 0.0) {
    vec3 n = (vec4(normal, 0.0) * viewMatrix).xyz;
    vec3 afar = vtHomes < 0.0 ? vtRoom : vtHomes * vtTownLights(n, vtTownPlace(vtWorldPos, n), max(vtPw, 0.4));
    totalEmissiveRadiance += mix(vtRoom, afar, smoothstep(0.55, 1.2, vtPw));
  }
#ifndef VT_FACADE_LOW
  if (vtGlass > 0.0) {
    vec3 vdir = normalize(vViewPosition);
    vec3 r = reflect(-vdir, normal);
    // to the world: the inverse of the view rotation
    vec3 rw = (vec4(r, 0.0) * viewMatrix).xyz;
    // old panes are never quite flat: each bends the picture a little its own way
    vec2 bend = (texture2D(vtFacadeTex, vtFa.xy * 0.21).ga - 0.5) * 0.05;
    vec3 sky = vtSkyMirror(normalize(rw + vec3(bend.x, bend.y, -bend.x)), cameraPosition);
    float fresnel = 0.16 + 0.84 * pow(1.0 - clamp(dot(vdir, normal), 0.0, 1.0), 4.0);
    totalEmissiveRadiance += sky * fresnel * vtGlass * 0.7;
  }
#endif
`;

const ROOF_VERTEX_HEAD = `
varying vec3 vtRoofP;
varying vec3 vtRoofN;
`;
const ROOF_VERTEX_BODY = `
  vtRoofP = (modelMatrix * vec4(transformed, 1.0)).xyz;
  vtRoofN = normalize(mat3(modelMatrix) * objectNormal);
`;
const ROOF_FRAGMENT_HEAD = `
varying vec3 vtRoofP;
varying vec3 vtRoofN;
uniform sampler2D vtFacadeTex;
${COMMON}
${PHOTO_GLSL}
`;
const ROOF_FRAGMENT_BODY = `
  // what the tiles add to the normal, world space
  vec3 vtBump = vec3(0.0);
  {
    vec3 rc = diffuseColor.rgb;
    float pattern = ${f(ROOF_PATTERN_AVERAGE)};
#ifndef VT_FACADE_LOW
    vec3 nr = normalize(vtRoofN);
    float sinT = length(nr.xz);
    // across the slope and up it (rows are level, so they meet at hips)
    vec2 hd = sinT > 1e-3 ? nr.xz / sinT : vec2(1.0, 0.0);
    float a = dot(vtRoofP.xz, vec2(-hd.y, hd.x));
    float s = vtRoofP.y / max(sinT, 0.1);
    float pw = max(max(fwidth(a), fwidth(s)), 0.002);
    float lum = dot(rc, vec3(0.2126, 0.7152, 0.0722));
    float mx = max(rc.r, max(rc.g, rc.b));
    float sat = (mx - min(rc.r, min(rc.g, rc.b))) / max(mx, 1e-3);
    float p = 1.0;
    float scale = 0.3;
    bool clay = rc.r > rc.g * 1.2 && rc.r > rc.b * 1.3;
    // (the roofs of a building have one colour: a number of its own)
    float house = vtHash(floor(rc.rg * 600.0) + floor(rc.b * 600.0) * 0.37);
    vec3 across = vec3(-hd.y, 0.0, hd.x);
    vec3 upward = vec3(-hd.x * nr.y, sinT, -hd.y * nr.y);
    bool level = abs(nr.y) > 0.99 || sinT < 0.14;
    if (level) {
      // flat: gravel and membrane seams
      vec4 t = texture2D(vtFacadeTex, vtRoofP.xz * 0.5);
      p = 0.86 + 0.22 * t.g * (0.8 + 0.4 * t.a);
      // felt in overlapping lanes, each weathered a little differently, with darker repairs
      vec2 lane = vec2(floor(vtRoofP.x), floor(vtRoofP.z / 7.5 + 0.5 * mod(floor(vtRoofP.x), 2.0)));
      p *= 0.95 + 0.1 * vtHash(lane);
      p *= 1.0 - 0.17 * step(0.96, vtHash(lane + 3.7));
      p *= 1.0 - 0.3 * vtBox(abs(fract(vtRoofP.x + 0.5) - 0.5), -1.0, 0.03, pw);
      // (the lanes are a metre wide: they show from further away than tiles)
      scale = 2.4;
    } else if (clay) {
      // clay tiles: round tiles in columns of 20 cm, courses of 38 cm
      float c = fract(a / 0.2);
      float r = fract(s / 0.38);
      float id = vtHash(vec2(floor(a / 0.2), floor(s / 0.38)));
      p = (0.78 + 0.3 * sin(c * 3.1416)) * (1.0 - 0.35 * smoothstep(0.82, 1.0, r)) * (0.88 + 0.24 * id);
      // some tiles were replaced, some are dark with age
      p *= id > 0.98 ? 1.15 : id < 0.03 ? 0.78 : 1.0;
      vtBump = across * (cos(c * 3.1416) * -0.55) + upward * (0.5 * smoothstep(0.8, 1.0, r) - 0.12 + 0.12 * (id - 0.5));
      scale = 0.2;
    } else if (sat < 0.16 && lum > 0.2) {
      // sheet metal: standing seams every 60 cm
      float c = abs(fract(a / 0.6 + 0.5) - 0.5) * 0.6;
      p = 1.0 + 0.25 * vtBox(c, -1.0, 0.02, pw) - 0.12 * vtBox(c, 0.02, 0.05, pw);
      p *= 0.96 + 0.06 * texture2D(vtFacadeTex, vec2(a * 0.05, s * 0.5)).a;
      vtBump = across * (0.5 * sign(fract(a / 0.6 + 0.5) - 0.5) * vtBox(c, 0.0, 0.04, pw));
      scale = 0.6;
    } else if (sat < 0.2 && vtRoofP.y > 500.0) {
      // stone slabs in irregular courses
      float row = floor(s / 0.45);
      float hr = vtHash(vec2(row, 1.0));
      float cc = a / (0.5 + 0.3 * hr) + hr * 7.0;
      float id = vtHash(vec2(floor(cc), row));
      float edge = max(vtBox(fract(s / 0.45), 0.9, 1.1, pw / 0.45), vtBox(abs(fract(cc + 0.5) - 0.5), -1.0, 0.04, pw / 0.5));
      vec4 t = texture2D(vtFacadeTex, vec2(a, s) * 0.25);
      p = (0.7 + 0.5 * id) * (0.8 + 0.4 * t.r) * (1.0 - 0.55 * edge);
      scale = 0.45;
    } else {
      // flat tiles: courses of 33 cm, joints staggered
      float row = floor(s / 0.33);
      float cc = a / 0.3 + 0.5 * mod(row, 2.0);
      float id = vtHash(vec2(floor(cc), row));
      float edge = max(vtBox(fract(s / 0.33), 0.86, 1.1, pw / 0.33), vtBox(abs(fract(cc + 0.5) - 0.5), -1.0, 0.03, pw / 0.3));
      p = (0.86 + 0.28 * id) * (1.0 - 0.4 * edge);
      vtBump = across * (0.1 * (fract(id * 7.0) - 0.5)) + upward * (0.12 * (id - 0.5) + 0.35 * smoothstep(0.82, 1.0, fract(s / 0.33)));
      scale = 0.3;
    }
    float gone = smoothstep(0.08, 0.35, pw / scale);
    pattern = mix(p, ${f(ROOF_PATTERN_AVERAGE)}, gone);
    vtBump *= 1.0 - gone;
    if (vtPhotoOn > 0.5 && sinT >= 0.14 && abs(nr.y) <= 0.99 && !(sat < 0.16 && lum > 0.2) && !(sat < 0.2 && vtRoofP.y > 500.0)) {
      // tiles from a photograph: flat ones, or on some clay roofs pantiles (it fades into its mean by itself)
      bool pan = clay && house > 0.45;
      vec4 photo = vtPhotoAt(pan ? ${photoLayer('pantiles')} : ${photoLayer('tiles')}, vec2(a, -s) * (pan ? ${photoScale('pantiles')} : ${photoScale('tiles')}));
      pattern = ${f(ROOF_PATTERN_AVERAGE)} * mix(1.0, photo.x, 0.9);
      vtBump = across * photo.y * 0.8 - upward * photo.z * 0.8;
      rc *= 1.0 + (photo.w - 0.5) * vec3(0.45, -0.02, -0.35);
    }
    // weathering patches of a few metres, seen from further away (averaging 1)
    float weather = texture2D(vtFacadeTex, vtRoofP.xz * 0.0625 + vec2(0.37, 0.71)).a;
    float stains = level ? 0.2 : 0.44;
    pattern *= mix(1.0 - 0.5 * stains + stains * weather, 1.0, smoothstep(0.8, 2.5, pw));
    // rain darkens a roof in streaks down its slope
    if (sinT >= 0.14) {
      float run = texture2D(vtFacadeTex, vec2(a * 0.11, s * 0.012)).a;
      pattern *= mix(0.84 + 0.32 * run, 1.0, smoothstep(0.5, 1.6, pw));
    }
#endif
    diffuseColor.rgb = rc * pattern;
  }
`;

export interface FacadeMaterials {
  walls: MeshLambertMaterial;
  roofs: MeshLambertMaterial;
  /** Low quality: no glass reflection, no roof pattern. */
  setLow(low: boolean): void;
  dispose(): void;
}

/** The facade wall and roof materials (one each, shared by every building tile). `patch` lets the lighting add its edge fade. */
export function createFacadeMaterials(anisotropy = 1, patch: (m: Material) => void = () => {}): FacadeMaterials {
  const tex = facadeTexture(anisotropy);
  const make = (name: string, compile: (shader: WebGLProgramParametersWithUniforms) => void, snow = false): MeshLambertMaterial => {
    const m = new MeshLambertMaterial({ color: 0xffffff, vertexColors: true, side: DoubleSide });
    m.name = name;
    m.defines = {};
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, photoUniforms(), TABLES.uniforms, WINDOW_LIGHT_UNIFORMS, { vtFacadeTex: { value: tex } });
      compile(shader);
    };
    m.customProgramCacheKey = () => `${name}${'VT_FACADE_LOW' in m.defines! ? '-low' : ''}`;
    // as the other building materials (`Graphics.adoptBuildings`)
    m.shadowSide = DoubleSide;
    if (snow) snowOn(m, { rims: true });
    patch(m);
    return m;
  };
  const walls = make('vt-facade-walls', (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>${WALL_VERTEX_HEAD}`).replace('#include <begin_vertex>', `#include <begin_vertex>${WALL_VERTEX_BODY}`).replace('#include <project_vertex>', `#include <project_vertex>${WALL_DEPTH_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${WALL_FRAGMENT_HEAD}`)
      .replace('#include <color_fragment>', `#include <color_fragment>${WALL_FRAGMENT_BODY}`)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n  normal = normalize(normal + vtWallSlope.x * vtTu - vtWallSlope.y * vtTv);')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>${WALL_REFLECTION}`);
  });
  // Tiles built without the optional attribute use their original palette and storey code.
  Object.assign(walls, { defaultAttributeValues: { vtFacadeLook: [0, 0] } });
  const roofs = make('vt-facade-roofs', (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>${ROOF_VERTEX_HEAD}`).replace('#include <begin_vertex>', `#include <begin_vertex>${ROOF_VERTEX_BODY}`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>${ROOF_FRAGMENT_HEAD}`).replace('#include <color_fragment>', `#include <color_fragment>${ROOF_FRAGMENT_BODY}`)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n  normal = normalize(normal + (viewMatrix * vec4(vtBump, 0.0)).xyz);');
  }, true);
  return {
    walls,
    roofs,
    setLow(low) {
      for (const m of [walls, roofs]) {
        const has = 'VT_FACADE_LOW' in m.defines!;
        if (has === low) continue;
        if (low) m.defines!.VT_FACADE_LOW = '';
        else delete m.defines!.VT_FACADE_LOW;
        m.needsUpdate = true;
      }
    },
    dispose() {
      tex.dispose();
      walls.dispose();
      roofs.dispose();
    },
  };
}

/**
 * Hands a wall mesh's GLB facade attributes to the shader under its own names.
 * False when the tile was built before the facades.
 */
export function prepareFacadeGeometry(g: BufferGeometry): boolean {
  const a = g.getAttribute('_facade');
  const s = g.getAttribute('_facade_shape');
  if (!a || !s) return false;
  g.setAttribute('vtFacade', a);
  g.setAttribute('vtFacadeShape', s);
  const look = g.getAttribute('_facade_look');
  if (look) {
    g.setAttribute('vtFacadeLook', look);
    g.deleteAttribute('_facade_look');
  }
  g.deleteAttribute('_facade');
  g.deleteAttribute('_facade_shape');
  return true;
}
