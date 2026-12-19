/**
 * The facade look of the world package's buildings (spec §12, v0.17): Lambert
 * materials for the merged walls and roofs of a building tile, extended in
 * their shaders, so the facades cost no extra draw calls and no textures
 * beyond one small procedural detail texture.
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
 *   above the ground. Glass is dark with the sky reflected by a Fresnel term.
 * - **Roofs** keep their colour from the aerial imagery and get a pattern by
 *   their colour, slope and height: clay tiles, stone slabs, flat tiles, sheet
 *   metal with seams, or gravel on flat roofs, aligned to the slope.
 * - **Distance:** the detail fades into its average colour as one pixel
 *   covers more of the wall (derivatives), so nothing shimmers; the far boxes
 *   carry the same average tone.
 * - **Low quality:** no reflection and no roof pattern.
 */
import { BackSide, DoubleSide, MeshLambertMaterial, type BufferGeometry, type Material, type WebGLProgramParametersWithUniforms } from 'three';
import { FACADE_PALETTES, FACADE_UNIT, FLOOR0, ROOF_PATTERN_AVERAGE, SHUTTER_COLOURS, STOREY_EXTRA, WINDOW_AVERAGE, WINDOW_SHARE, type Rgb } from '../../tools/map/facade-style.ts';
import { byte, cellular, fbm, noise, tilingTexture } from './procedural.ts';

/** Side of the detail texture, px, and the wall it covers, m. */
const TEX_SIZE = 256;
const TEX_METRES = 4;

const lin = (v: number): number => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : `${v}`);
const vec3 = (c: Rgb): string => `vec3(${c.map((v) => lin(v).toFixed(4)).join(', ')})`;
const palette = (name: string, list: readonly Rgb[]): string => `const vec3 ${name}[${list.length}] = vec3[${list.length}](${list.map(vec3).join(', ')});`;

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

const PALETTES = `
${palette('VT_STONE', FACADE_PALETTES.stone)}
${palette('VT_WOOD', FACADE_PALETTES.wood)}
${palette('VT_INDUSTRIAL', FACADE_PALETTES.industrial)}
${palette('VT_MODERN', FACADE_PALETTES.modern)}
${palette('VT_SHED', FACADE_PALETTES.shed)}
${palette('VT_SHUTTER', SHUTTER_COLOURS)}
const vec3 VT_WINDOW_AVG = ${vec3(WINDOW_AVERAGE)};
const float VT_SHARE[8] = float[8](${[WINDOW_SHARE.plaster, WINDOW_SHARE.stone, WINDOW_SHARE.wood, WINDOW_SHARE.industrial, WINDOW_SHARE.modern, WINDOW_SHARE.shed, WINDOW_SHARE.block, WINDOW_SHARE.town].map(f).join(', ')});
`;

const COMMON = `
float vtHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
// 1 inside [a, b], with edges softened over w (one pixel)
float vtBox(float x, float a, float b, float w) { return clamp((x - a) / w + 0.5, 0.0, 1.0) * clamp((b - x) / w + 0.5, 0.0, 1.0); }
`;

const WALL_VERTEX_HEAD = `
attribute vec4 vtFacade;
attribute vec4 vtFacadeShape;
varying vec4 vtFa;
varying vec4 vtFs;
`;
const WALL_VERTEX_BODY = `
  // per-facade values stay in their integer units: the fragment rounds them, so they are exactly the same over a facade
  vtFa = vec4(vtFacade.xyz * ${f(FACADE_UNIT)}, vtFacade.w);
  vtFs = vtFacadeShape;
`;

const WALL_FRAGMENT_HEAD = `
varying vec4 vtFa;
varying vec4 vtFs;
uniform sampler2D vtFacadeTex;
${PALETTES}
${COMMON}
// the top edge of the facade at u: eaves at both ends rising to the ridge
float vtTop(float u, float L, float E, float Ur, float R) {
  return u <= Ur ? E + (R - E) * (Ur > 0.001 ? u / Ur : 1.0) : E + (R - E) * (L - Ur > 0.001 ? (L - u) / (L - Ur) : 1.0);
}
`;

/**
 * The wall: material, windows, doors, plinth and eave band into
 * `diffuseColor`; `vtGlass` is how much of the fragment is glass (for the
 * reflection added after the lighting).
 */
const WALL_FRAGMENT_BODY = `
  float vtGlass = 0.0;
  {
    float u = vtFa.x;
    float v = vtFa.y;
    float g = vtFa.z;
    float L = floor(vtFa.w + 0.5) * ${f(FACADE_UNIT)};
    float E = floor(vtFs.x + 0.5) * ${f(FACADE_UNIT)};
    float Ur = floor(vtFs.y + 0.5) * ${f(FACADE_UNIT)};
    float R = floor(vtFs.z + 0.5) * ${f(FACADE_UNIT)};
    float code = floor(vtFs.w + 0.5);
    int mat = int(mod(code, 8.0));
    float storey = 2.5 + mod(floor(code / 8.0), 16.0) * 0.07;
    float seed = floor(code / 128.0);
    int pick = int(mod(seed, 4.0));
    // metres per pixel on the wall; the detail fades out as it grows
    float pw = max(max(fwidth(u), fwidth(v)), 0.002);
    float detail = 1.0 - smoothstep(0.12, 0.4, pw);
    // the ground line's slope along the wall (g is linear in u on a facade)
    vec2 du = vec2(dFdx(u), dFdy(u));
    vec2 dg = vec2(dFdx(g), dFdy(g));
    float slope = clamp(dot(du, dg) / max(dot(du, du), 1e-8), -1.5, 1.5);
    vec4 tex = texture2D(vtFacadeTex, vec2(u, v) * ${f(1 / TEX_METRES)});
    float foot = mix(0.8, 1.0, clamp(v / max(R, 3.0), 0.0, 1.0));
    float rnd = vtHash(vec2(seed, 3.1));

    // ---- the wall material
    vec3 base = diffuseColor.rgb;
    vec3 grain = vec3(1.0);
    bool boards = false;
    if (mat == 0 || mat >= 6) {
      // Plaster receives less sky light near the local ground line.
      base *= mix(0.72, 1.0, smoothstep(0.0, 1.45, v - g));
      grain = vec3(0.95 + 0.1 * tex.g);
    } else if (mat == 1) {
      base = VT_STONE[pick] * foot;
      grain = vec3(mix(1.0, 0.45 + 0.75 * tex.r, detail));
    } else if (mat == 2 || (mat == 5 && pick < 2)) {
      base = (mat == 2 ? VT_WOOD[pick] : VT_SHED[pick]) * foot;
      boards = true;
    } else if (mat == 3) {
      base = VT_INDUSTRIAL[pick] * foot;
      // sandwich panels: a joint every metre, shallow ribs
      float joint = vtBox(fract(v + 0.5) - 0.5, -0.012, 0.012, pw);
      float rib = 0.96 + 0.04 * sin(u * 25.13);
      grain = vec3(mix(1.0, rib * (1.0 - 0.35 * joint), detail));
    } else if (mat == 4) {
      base = VT_MODERN[pick] * foot;
      grain = vec3(0.97 + 0.06 * tex.g);
    } else {
      base = VT_SHED[pick] * foot;
      grain = vec3(0.95 + 0.1 * tex.g);
    }
    if (boards) {
      // vertical boards of 16 cm with dark gaps and their own tint
      float b = u / 0.16;
      float gap = vtBox(fract(b + 0.5) - 0.5, -0.04, 0.04, pw / 0.16);
      float tint = 0.85 + 0.3 * vtHash(vec2(floor(b), seed));
      grain = vec3(mix(1.0, tint * (0.8 + 0.4 * tex.b) * (1.0 - 0.55 * gap), detail));
    }
    vec3 wall = base * grain;

    // ---- windows: per style width, height, bay, sill, shutters, doors
    float ww = 0.0; float wh = 0.0; float bay = 3.0; float sill = 0.9;
    bool shutters = false; bool band = false;
    float skip = 0.0; float doorP = 0.55; float dw = 1.1; float dh = 2.15;
    vec3 frame = vec3(0.82);
    float h1 = vtHash(vec2(seed, 1.7));
    float h2 = vtHash(vec2(seed, 2.9));
    if (mat == 0) {
      ww = 1.0 + 0.3 * h1; wh = 1.35 + 0.2 * h2;
      shutters = h1 + h2 > 0.7;
      bay = shutters ? 2.0 * ww + 0.7 + 0.5 * rnd : ww + 1.3 + 0.7 * rnd;
    } else if (mat == 1) {
      ww = 0.6 + 0.2 * h1; wh = 0.8 + 0.25 * h2; bay = 2.8 + 1.2 * rnd; sill = 1.0;
      shutters = h2 > 0.5; skip = 0.3; dw = 0.9; dh = 1.95;
      frame = vec3(0.30, 0.22, 0.15);
    } else if (mat == 2) {
      if (pick == 0) { doorP = 0.8; dw = 2.4; dh = 2.6; }
      else { ww = 0.8; wh = 0.95; bay = 2.4 + 0.6 * rnd; sill = 1.0; shutters = h1 > 0.3; skip = 0.15; }
      frame = vec3(0.80, 0.78, 0.72);
    } else if (mat == 3) {
      band = true; ww = 1.4; wh = 1.3; bay = 1.5; doorP = 0.0;
      frame = vec3(0.35, 0.36, 0.37);
    } else if (mat == 4) {
      ww = 1.6 + 0.8 * h1; wh = 1.7 + 0.4 * h2; sill = 0.5; bay = ww + 0.8 + 0.6 * rnd;
      frame = vec3(0.16, 0.16, 0.17);
    } else if (mat == 6) {
      ww = 1.45 + 0.25 * h1; wh = 1.4; bay = ww + 1.35 + 0.5 * rnd; doorP = 0.8; dw = 1.5;
      frame = vec3(0.80, 0.81, 0.82);
    } else if (mat == 7) {
      ww = 0.95 + 0.25 * h1; wh = E > 5.5 ? 1.75 + 0.2 * h2 : 1.4; bay = ww + 1.15 + 0.7 * rnd; sill = E > 5.5 ? 0.75 : 0.85;
      doorP = 0.8; dw = E > 5.5 ? 1.5 : 1.0; dh = E > 5.5 ? 2.5 : 2.1;
      frame = mix(vec3(0.82), vec3(0.28, 0.19, 0.12), step(0.7, h2));
    } else {
      doorP = 0.7; dw = L > 3.5 && pick > 1 ? 2.4 : 0.9; dh = dw > 2.0 ? 2.2 : 1.95;
    }
    vec3 shutterCol = VT_SHUTTER[int(mod(seed * 7.0, 6.0))];
    if (mat == 1 || mat == 2) shutterCol = VT_WOOD[int(mod(seed + 1.0, 4.0))] * 0.8;

    // storeys: the ground floor's floor ${f(FLOOR0)} m above the base and ${f(STOREY_EXTRA)} m taller than the rest
    float h0 = storey + ${f(STOREY_EXTRA)};
    float k = v < ${f(FLOOR0)} + h0 ? 0.0 : floor((v - ${f(FLOOR0)} - h0) / storey) + 1.0;
    float floorY = k < 0.5 ? ${f(FLOOR0)} : ${f(FLOOR0)} + h0 + (k - 1.0) * storey;
    float wb = floorY + sill + (k < 0.5 ? 0.15 : 0.0);
    if (band) {
      // halls: one band of windows under the eaves
      wb = E - 1.1 - wh;
      k = 0.0;
    }
    float wt = wb + wh;
    float side = shutters ? ww : ww * 0.5;
    float margin = max(0.5, side + 0.3);
    float n = ww > 0.0 && L - 2.0 * margin >= ww ? floor((L - 2.0 * margin - ww) / bay) + 1.0 : 0.0;
    float c0 = 0.5 * L - 0.5 * (n - 1.0) * bay;
    float j = floor((u - c0) / bay + 0.5);
    float cu = c0 + j * bay;
    float x = u - cu;
    // town houses of two storeys and more: shops or a rusticated ground floor
    bool shop = mat == 7 && E > 5.5 && k < 0.5 && h1 > 0.45;
    if (shop) {
      ww = bay - 0.55; wh = 2.1;
      wb = floorY + 0.45; wt = wb + wh;
      side = ww * 0.5;
      frame = vec3(0.17, 0.16, 0.15);
    }
    float fkey = floor(L * 3.0) + floor(E * 7.0) * 0.37 + seed * 0.13;
    // the ground at a point along the wall
    float gAt0 = g + slope * (cu - side - u);
    float gAt1 = g + slope * (cu + side - u);
    float topAt = min(vtTop(cu - side, L, E, Ur, R), vtTop(cu + side, L, E, Ur, R));
    bool win = n > 0.5 && j >= 0.0 && j < n && wt + 0.3 <= topAt && wb >= max(gAt0, gAt1) + 0.3 && (band ? E > 4.5 : true) && vtHash(vec2(j + fkey, k + seed)) >= skip;

    // a door on the ground: one per facade (halls: gates on their own grid)
    float dbay = 9.0;
    float dn = floor((L - 2.0) / dbay);
    float doff = 0.5 * (L - dn * dbay);
    float dj = mat == 3 ? floor((u - doff) / dbay) : floor(vtHash(vec2(fkey, 5.3)) * max(n, 1.0));
    float dc = mat == 3 ? doff + (dj + 0.5) * dbay : (n > 0.5 ? c0 + dj * bay : 0.5 * L);
    if (mat == 3) { dw = 4.0; dh = 4.2; doorP = 0.45; }
    float dg0 = g + slope * (dc - u);
    float dk = dg0 + 1.0 < ${f(FLOOR0)} + h0 ? 0.0 : floor((dg0 + 1.0 - ${f(FLOOR0)} - h0) / storey) + 1.0;
    float dFloor = dk < 0.5 ? ${f(FLOOR0)} : ${f(FLOOR0)} + h0 + (dk - 1.0) * storey;
    float dTop = max(dFloor, dg0) + dh;
    bool hasDoor = L >= dw + 1.2 && vtHash(vec2(fkey + (mat == 3 ? dj : 0.0), 9.1)) < doorP && dTop + 0.2 <= min(vtTop(dc - dw * 0.5, L, E, Ur, R), vtTop(dc + dw * 0.5, L, E, Ur, R)) && (mat == 3 ? dj >= 0.0 && dj < dn : true);
    // no window where the door is
    if (hasDoor && mat != 3 && abs(cu - dc) < 0.01 && k == dk) win = false;

    vec3 col = wall;
    if (mat == 7 && E > 5.5) {
      // string courses at the floors, a cornice under the eaves, joints in the ground floor's render
      vec3 trim = mix(base, vec3(0.86, 0.84, 0.79), 0.65);
      float course = k > 0.5 ? vtBox(v - floorY, -0.14, 0.12, pw) : 0.0;
      float edge = vtTop(clamp(u, 0.0, L), L, E, Ur, R) - v;
      col = mix(col, trim, max(course, vtBox(edge, 0.0, 0.42, pw)));
      col *= 1.0 - 0.3 * max(vtBox(v - floorY, -0.22, -0.14, pw) * step(0.5, k), vtBox(edge, 0.42, 0.56, pw));
      if (k < 0.5) col *= 0.9 - 0.16 * vtBox(fract((v - g) / 0.42), 0.0, 0.07, pw / 0.42);
    }
    // blocks: columns of loggias, the parapets and the strip around them in a second colour, joints between the panels
    bool loggia = false;
    if (mat == 6 && L > 6.0 && n > 2.5) {
      vec3 tints[4] = vec3[4](vec3(1.02, 0.80, 0.56), vec3(0.72, 0.84, 0.94), vec3(0.78, 0.92, 0.74), vec3(0.98, 0.70, 0.58));
      vec3 accent = base * tints[int(mod(floor(seed / 4.0), 4.0))];
      float period = h2 > 0.5 ? 3.0 : 4.0;
      loggia = j >= 0.0 && j < n && mod(j + floor(h1 * 4.0), period) < 0.5 && k > 0.5 && floorY + storey <= E + 0.1;
      bool strip = j >= 0.0 && j < n && mod(j + floor(h1 * 4.0), period) < 0.5;
      if (strip) col = mix(col, accent * grain, 0.75);
      col *= 1.0 - 0.2 * max(vtBox(abs(v - floorY), -1.0, 0.025, pw), vtBox(abs(abs(x) - 0.5 * bay), -1.0, 0.02, pw));
    }
    float glass = 0.0;
    float opening = 0.0;
    if (win) {
      float y = v - wb;
      float inWin = vtBox(x, -0.5 * ww, 0.5 * ww, pw) * vtBox(y, 0.0, wh, pw);
      float fr = 0.07;
      float inGlass = vtBox(x, -0.5 * ww + fr, 0.5 * ww - fr, pw) * vtBox(y, fr, wh - fr, pw);
      if (band) {
        // mullions every bay along the band
        inWin = vtBox(y, 0.0, wh, pw) * vtBox(u, 0.6, L - 0.6, pw);
        inGlass = vtBox(y, fr, wh - fr, pw) * (1.0 - vtBox(abs(fract(u / bay + 0.5) - 0.5) * bay, -1.0, fr, pw)) * vtBox(u, 0.6 + fr, L - 0.6 - fr, pw);
      } else {
        if (ww > 0.9) inGlass *= 1.0 - vtBox(x, -0.035, 0.035, pw);
        if (wh > 1.2 && mat != 4) inGlass *= 1.0 - vtBox(y, wh * 0.72 - 0.03, wh * 0.72 + 0.03, pw);
      }
      // the sill below, a lighter surround on old houses
      float inSill = (1.0 - inWin) * vtBox(x, -0.5 * ww - 0.06, 0.5 * ww + 0.06, pw) * vtBox(y, -0.08, 0.0, pw);
      if (((mat == 0 && h2 > 0.55) || (mat == 7 && E > 5.5 && !shop)) && !band) {
        float surround = (1.0 - inWin) * vtBox(x, -0.5 * ww - 0.13, 0.5 * ww + 0.13, pw) * vtBox(y, -0.13, wh + 0.13, pw);
        col = mix(col, mat == 7 ? mix(base, vec3(0.86, 0.84, 0.79), 0.65) : base * 1.08 + 0.03, surround);
      }
      // Ambient shade under the projecting sill and inside the top and sides of the reveal.
      float halfW = 0.5 * ww;
      float inset = halfW - abs(x);
      float head = wh - y;
      float shade = 1.0;
      if (!band) {
        float sillShade = vtBox(inset, -0.07, ww, pw) * vtBox(y, -0.22, -0.06, pw);
        col *= 1.0 - 0.38 * sillShade * smoothstep(-0.22, -0.08, y);
        float reveal = vtBox(inset, -0.09, ww, pw) * vtBox(y, 0.0, wh + 0.09, pw);
        col *= 1.0 - reveal * (0.32 + 0.24 * smoothstep(-0.04, 0.04, -head));
        shade = mix(0.58, 1.0, smoothstep(0.0, 0.26, min(head, inset * 2.0)));
      }
      col = mix(col, vec3(0.62, 0.60, 0.56), inSill);
      col = mix(col, frame * shade, inWin);
      opening = inWin;
      // One stable choice per bay and storey. Lowered blinds screen the sky reflection.
      float state = vtHash(vec2(j * 1.3 + fkey, k * 2.1));
      float drop = mix(0.22, 0.88, smoothstep(0.67, 1.0, state));
      float blind = step(0.67, state) * vtBox(head, 0.0, wh * drop, pw);
      if (band) {
        // Keep the lighter curtains within each industrial bay.
        blind = 0.5 * step(0.75, state) * vtBox(x, -halfW, halfW, pw) * vtBox(y, wh * 0.35, wh, pw);
      }
      vec3 glassCol = mix(vec3(0.035, 0.04, 0.045), vec3(0.40, 0.37, 0.31), blind);
      col = mix(col, glassCol * shade, inGlass);
      glass = inGlass * shade * (1.0 - blind * 0.8);
      if (shutters) {
        // Paired leaves either flank the opening or meet over the glass.
        bool closed = state < 0.22;
        float sx = closed ? abs(x) : -inset;
        float panel = vtBox(sx, 0.065, halfW - 0.065, pw) * vtBox(y, 0.08, wh - 0.08, pw);
        float rail = vtBox(y, wh * 0.46, wh * 0.54, pw);
        float slat = mix(0.78, 0.63 + 0.30 * smoothstep(0.0, 0.5, abs(fract(y / 0.07) - 0.5)), 1.0 - smoothstep(0.012, 0.025, pw));
        float finish = mix(1.2, slat, panel * (1.0 - rail));
        float leaf = vtBox(sx, 0.0, halfW, pw) * vtBox(y, 0.0, wh, pw);
        if (closed) {
          leaf = inWin;
          finish *= 1.0 - 0.55 * vtBox(x, -0.012, 0.012, pw);
          glass = 0.0;
        } else {
          // Soft contact at the outside edge and below the open leaves.
          float contact = vtBox(sx, 0.0, halfW + 0.045, pw + 0.05) * vtBox(y, -0.075, wh, pw + 0.06);
          col *= 1.0 - 0.36 * contact;
        }
        col = mix(col, shutterCol * finish, leaf);
      }
    }
    if (loggia) {
      // half of them are glazed in, the others open with a shaded back wall
      float y = v - floorY;
      float half0 = 0.5 * bay - 0.12;
      float inside = vtBox(x, -half0, half0, pw);
      float upper = inside * vtBox(y, 1.0, storey - 0.22, pw);
      bool glazed = vtHash(vec2(j * 2.3 + fkey, k * 3.7)) > 0.5;
      if (glazed) {
        float bars = max(vtBox(abs(fract(x / 0.75 + 0.5) - 0.5) * 0.75, -1.0, 0.035, pw), vtBox(abs(y - storey + 0.75), -1.0, 0.03, pw));
        float curtain = 0.35 * step(0.6, vtHash(vec2(floor(x / 0.75 + 0.5) + j, k)));
        col = mix(col, mix(mix(vec3(0.05, 0.06, 0.065), vec3(0.45, 0.43, 0.38), curtain), vec3(0.78), bars), upper);
        glass = mix(glass, (1.0 - bars) * (1.0 - curtain), upper);
      } else {
        float deep = smoothstep(0.0, 0.9, storey - 0.22 - y);
        col = mix(col, col * mix(0.3, 0.62, deep), upper);
        glass *= 1.0 - 0.6 * upper;
      }
      float parapet = inside * vtBox(y, 0.0, 1.0, pw);
      vec3 pc = base * mix(vec3(1.06), vec3(0.8), step(0.6, h2)) * (0.94 + 0.1 * tex.g);
      pc *= 1.0 - 0.25 * vtBox(y, 0.93, 1.0, pw);
      col = mix(col, pc, parapet);
      glass *= 1.0 - parapet;
      col *= 1.0 - 0.35 * inside * vtBox(y, -0.14, 0.0, pw);
    }
    if (hasDoor) {
      float inDoor = vtBox(u - dc, -0.5 * dw, 0.5 * dw, pw) * vtBox(v, dg0 - 1.0, dTop, pw);
      float inLeaf = vtBox(u - dc, -0.5 * dw + 0.08, 0.5 * dw - 0.08, pw) * vtBox(v, dg0 - 1.0, dTop - 0.08, pw);
      vec3 leaf = mat == 3 ? VT_INDUSTRIAL[int(mod(seed + 2.0, 4.0))] * (0.85 + 0.15 * step(0.5, fract((v - dg0) / 0.5))) : VT_WOOD[pick] * (0.75 + 0.25 * tex.b);
      col = mix(col, frame * 0.8, inDoor);
      opening = max(opening, inDoor);
      col = mix(col, leaf, inLeaf);
    }
    // plinth along the ground; stone and wood houses stand on a stone base
    float plinthH = mat == 1 ? 0.0 : mat == 2 || mat == 5 ? 0.5 : mat == 3 ? 0.3 : 0.45;
    float inPlinth = vtBox(v - g, -50.0, plinthH, pw) * (L > 0.0 ? 1.0 : 0.0);
    vec3 plinthCol = mat == 2 || mat == 5 ? VT_STONE[pick] * (0.55 + 0.6 * tex.r) : mat == 3 ? vec3(0.32, 0.32, 0.30) : base * vec3(0.62, 0.61, 0.6);
    col = mix(col, plinthCol, inPlinth * (1.0 - opening));
    // a darker band under the eaves (cornice and the roof's shade)
    float below = vtTop(clamp(u, 0.0, L), L, E, Ur, R) - v;
    if (L > 0.0) col *= mix(mix(0.8, 1.0, smoothstep(0.0, 0.9, below)), 1.0, mat == 3 ? 0.5 : 0.0) * (1.0 - 0.12 * vtBox(below, -1.0, 0.2, pw));

    // the ground takes the light from the foot of a wall; splashed dirt above it, in streaks
    if (L > 0.0) {
      float lift = max(v - g, 0.0);
      col *= mix(0.66, 1.0, smoothstep(-0.1, 1.5, lift));
      col *= 1.0 - 0.16 * smoothstep(2.6, 0.2, lift + 1.6 * tex.a) * (1.0 - opening);
    }

    // from afar: the average of wall and windows
    vec3 far = mix(base, VT_WINDOW_AVG, L > 0.0 ? VT_SHARE[mat] : 0.0);
    diffuseColor.rgb = mix(far, col, detail);
    vtGlass = glass * detail;
  }
`;

/** After the lighting: the sky mirrored in the glass (Fresnel), not on low. */
const WALL_REFLECTION = `
#ifndef VT_FACADE_LOW
  if (vtGlass > 0.0) {
    vec3 vdir = normalize(vViewPosition);
    vec3 r = reflect(-vdir, normal);
    // to the world: the inverse of the view rotation
    vec3 rw = (vec4(r, 0.0) * viewMatrix).xyz;
    vec3 sky = rw.y > 0.0 ? mix(vec3(0.56, 0.69, 0.80), vec3(0.12, 0.29, 0.66), smoothstep(0.0, 0.7, rw.y)) : vec3(0.10, 0.10, 0.09);
    float fresnel = 0.15 + 0.85 * pow(1.0 - clamp(dot(vdir, normal), 0.0, 1.0), 4.0);
    totalEmissiveRadiance += sky * fresnel * vtGlass * 0.55;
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
`;
const ROOF_FRAGMENT_BODY = `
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
    if (abs(nr.y) > 0.99 || sinT < 0.14) {
      // flat: gravel and membrane seams
      vec4 t = texture2D(vtFacadeTex, vtRoofP.xz * 0.5);
      p = 0.86 + 0.22 * t.g * (0.8 + 0.4 * t.a);
      // felt in overlapping lanes, each weathered a little differently, with darker repairs
      vec2 lane = vec2(floor(vtRoofP.x), floor(vtRoofP.z / 7.5 + 0.5 * mod(floor(vtRoofP.x), 2.0)));
      p *= 0.9 + 0.2 * vtHash(lane);
      p *= 1.0 - 0.3 * step(0.95, vtHash(lane + 3.7));
      p *= 1.0 - 0.18 * vtBox(abs(fract(vtRoofP.x + 0.5) - 0.5), -1.0, 0.025, pw);
      scale = 0.6;
    } else if (rc.r > rc.g * 1.2 && rc.r > rc.b * 1.3) {
      // clay tiles: round tiles in columns of 20 cm, courses of 38 cm
      float c = fract(a / 0.2);
      float r = fract(s / 0.38);
      float id = vtHash(vec2(floor(a / 0.2), floor(s / 0.38)));
      p = (0.78 + 0.3 * sin(c * 3.1416)) * (1.0 - 0.35 * smoothstep(0.82, 1.0, r)) * (0.88 + 0.24 * id);
      scale = 0.2;
    } else if (sat < 0.16 && lum > 0.2) {
      // sheet metal: standing seams every 60 cm
      float c = abs(fract(a / 0.6 + 0.5) - 0.5) * 0.6;
      p = 1.0 + 0.25 * vtBox(c, -1.0, 0.02, pw) - 0.12 * vtBox(c, 0.02, 0.05, pw);
      p *= 0.96 + 0.06 * texture2D(vtFacadeTex, vec2(a * 0.05, s * 0.5)).a;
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
      p = (0.9 + 0.2 * id) * (1.0 - 0.4 * edge);
      scale = 0.3;
    }
    pattern = mix(p, ${f(ROOF_PATTERN_AVERAGE)}, smoothstep(0.08, 0.35, pw / scale));
    // weathering patches of a few metres, seen from further away (averaging 1)
    float weather = texture2D(vtFacadeTex, vtRoofP.xz * 0.0625 + vec2(0.37, 0.71)).a;
    pattern *= mix(0.86 + 0.28 * weather, 1.0, smoothstep(0.6, 2.0, pw));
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
  const make = (name: string, compile: (shader: WebGLProgramParametersWithUniforms) => void): MeshLambertMaterial => {
    const m = new MeshLambertMaterial({ color: 0xffffff, vertexColors: true, side: DoubleSide });
    m.name = name;
    m.defines = {};
    m.onBeforeCompile = (shader) => {
      shader.uniforms.vtFacadeTex = { value: tex };
      compile(shader);
    };
    m.customProgramCacheKey = () => `${name}${'VT_FACADE_LOW' in m.defines! ? '-low' : ''}`;
    // as the other building materials: the faces turned away from the sun cast (no acne)
    m.shadowSide = BackSide;
    patch(m);
    return m;
  };
  const walls = make('vt-facade-walls', (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>${WALL_VERTEX_HEAD}`).replace('#include <begin_vertex>', `#include <begin_vertex>${WALL_VERTEX_BODY}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>${WALL_FRAGMENT_HEAD}`)
      .replace('#include <color_fragment>', `#include <color_fragment>${WALL_FRAGMENT_BODY}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>${WALL_REFLECTION}`);
  });
  const roofs = make('vt-facade-roofs', (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>${ROOF_VERTEX_HEAD}`).replace('#include <begin_vertex>', `#include <begin_vertex>${ROOF_VERTEX_BODY}`);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>${ROOF_FRAGMENT_HEAD}`).replace('#include <color_fragment>', `#include <color_fragment>${ROOF_FRAGMENT_BODY}`);
  });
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
 * Hands a wall mesh's facade attributes (`_FACADE`, `_FACADE_SHAPE` in the
 * GLB, loaded as `_facade`, `_facade_shape`) to the shader under its own
 * names; false when the tile has none (built before v0.17).
 */
export function prepareFacadeGeometry(g: BufferGeometry): boolean {
  const a = g.getAttribute('_facade');
  const s = g.getAttribute('_facade_shape');
  if (!a || !s) return false;
  g.setAttribute('vtFacade', a);
  g.setAttribute('vtFacadeShape', s);
  g.deleteAttribute('_facade');
  g.deleteAttribute('_facade_shape');
  return true;
}
