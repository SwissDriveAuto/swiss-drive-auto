/**
 * The look of the roads: one lit, standard material for every road
 * chunk (MeshStandardMaterial, so it takes the scene's lights and shadows),
 * extended in its shader with
 *
 * - asphalt, gravel and earth from one procedural 512 px tiling texture made
 *   here at load time (no downloaded assets): asphalt grain with stones and
 *   fine cracks in red, pebbles in green, earth in blue, a smooth macro noise
 *   in alpha. Sampled in world x/z, so it never stretches in bends and runs
 *   on seamlessly through junctions and chunk edges; a second, turned sample
 *   at another scale and the macro noise hide the tiling (repairs, wear,
 *   colour drift). A stretched sample along the road adds roller grain
 *   between junctions, where the wheel paths follow the lanes.
 * - at the qualities with photographed surfaces (photo-surfaces.ts) the grain
 *   and the relief of real asphalt instead, and its wear: cracks, seams
 *   sealed with tar, patches, stains and tyre marks, from a panel for each
 *   16 m of road, the same at every visit. The relief catches a low sun, and
 *   at a flat angle the road takes on some of the sky. Covers over shafts lie
 *   on the lanes and grates over gullies at the edge (`vtIron`), and close by
 *   the asphalt breaks off in a sharp, crumbled line.
 * - painted markings from the road coordinates of the package (u across,
 *   v along the road in metres; see `ROAD_STYLE_CODES`): centre, lane, edge
 *   and hard-shoulder lines, dashed or solid, slightly worn. They are
 *   box-filtered analytically per pixel, so they neither stretch in bends
 *   nor shimmer in the distance. Junction patches, caps and openings (where roads merge) have none.
 * - a soft, ragged edge: the road fades out over its shoulder (paved roads
 *   through a gravelly verge), so it blends into the aerial imagery.
 * - with snow on the land (`vtSnow` of lighting.ts) a thin white edge outside
 *   the lanes and their lines; the lanes stay clear.
 * - more or fewer lanes than the style has (style code plus ROAD_LANES_CODE
 *   times their number): the lane lines and the wheel tracks follow them;
 * - on a motorway also slip lanes, with their lines and arrows (`lanesCode`,
 *   tools/map/road-lanes.ts), and the bars of the gore beside a ramp;
 * - in a tunnel (style code plus ROAD_TUNNEL_CODE): darker, in pools of
 *   light under the tube's lamps (tunnel-mesh.ts).
 *
 * The material is transparent without depth writes; the package orders each
 * chunk's triangles (narrow to wide, then junctions, then bridges), so
 * overlapping roads never flicker. Road meshes of older packages
 * (no road coordinates) keep the plain unlit vertex colours.
 */
import { DoubleSide, MeshBasicMaterial, MeshStandardMaterial, type BufferAttribute, type BufferGeometry, type DataTexture, type Material, type Mesh } from 'three';
import { ROAD_SHOULDERS, ROAD_STYLE_CODES, ROAD_LANES_CODE, ROAD_TUNNEL_CODE } from '../../tools/map/types.ts';
import { DRIVABLE_WIDTH } from './roadnet.ts';
import { LAMP_SPACING } from './tunnel-mesh.ts';
import { pavingData, pavingShader } from './paving.ts';
import { SNOW_GLSL } from './ground-material.ts';
import { PHOTO_GLSL, photoLayer, photoScale, photoUniforms, WEAR } from './photo-surfaces.ts';
import { byte, cellular, fbm, hash, noise, tilingTexture } from './procedural.ts';
import { SKY_MIRROR_GLSL, skyMirrorUniforms } from './sky-mirror.ts';

/** Side of the road texture, px; RGBA8 with mipmaps is about 1.4 MB of GPU memory. */
export const ROAD_TEXTURE_SIZE = 512;

/** The road texture: R asphalt, G gravel, B earth (detail around 0.5), A macro noise; tiling in both directions. */
export function roadTextureData(size = ROAD_TEXTURE_SIZE): Uint8Array {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      // asphalt: fine grain, light and dark stones, a few meandering hairline cracks in some areas
      const h = hash(x, y, 7);
      let asphalt = 0.5 + 0.16 * (fbm(u, v, 64, 3, 1) - 0.5) + 0.12 * (noise(u, v, 256, 3) - 0.5);
      if (h > 0.94) asphalt += 0.25 * ((h - 0.94) / 0.06);
      else if (h < 0.05) asphalt -= 0.18;
      const crack = 1 - Math.min(1, Math.abs(fbm(u, v, 6, 3, 11) - 0.5) / 0.008);
      const crackArea = Math.max(0, (noise(u, v, 4, 13) - 0.55) / 0.45);
      asphalt -= 0.3 * crack * crackArea;
      // gravel: pebbles with dark gaps, each its own brightness
      const c = cellular(u, v, 40, 21);
      const pebble = Math.min(1, (c.f2 - c.f1) * 4);
      const gravel = 0.3 + 0.45 * pebble * (0.55 + 0.45 * c.id) + 0.08 * (noise(u, v, 128, 23) - 0.5);
      // earth: soft clods and a few small stones
      const s = cellular(u, v, 24, 31);
      let earth = 0.5 + 0.22 * (fbm(u, v, 16, 3, 33) - 0.5) + 0.08 * (noise(u, v, 128, 35) - 0.5);
      if (s.id > 0.75 && s.f1 < 0.22) earth += 0.18 * (1 - s.f1 / 0.22);
      const macro = fbm(u, v, 4, 4, 41);
      const o = (y * size + x) * 4;
      data[o] = byte(asphalt);
      data[o + 1] = byte(gravel);
      data[o + 2] = byte(earth);
      data[o + 3] = byte(0.5 + (macro - 0.5) * 1.6);
    }
  return data;
}

export function roadTexture(anisotropy = 1, size = ROAD_TEXTURE_SIZE): DataTexture {
  return tilingTexture(roadTextureData(size), size, anisotropy);
}

const S = ROAD_STYLE_CODES;
const f = (v: number) => v.toFixed(3);

const VERTEX_HEAD = /* glsl */ `
attribute vec2 vtRoadUv;
attribute vec4 vtRoadStyle;
varying vec2 vtUv;
varying vec4 vtStyle;
varying vec2 vtXZ;`;

/** Covers over shafts, on the lanes, and grates over gullies, at the edge: how often each is asked for along a street, m, and how many of those there are. */
const COVERS = { every: 22, share: 0.6, radius: 0.33 };
const GRATES = { every: 24, share: 0.85 };

/**
 * `vtIron(u, v, hw, seed, px)`: the covers and the grates of a street at (u, v), with pixels of `px` m; x: how much of
 * the pixel is iron, y: how bright it is (1: the iron), z: the joint around it.
 */
const IRON_GLSL = /* glsl */ `
vec3 vtIron(float u, float v, float hw, float seed, float px) {
  float close = smoothstep(0.03, 0.006, px);
  vec3 o = vec3(0.0, 1.0, 0.0);
  float k = floor(v / ${f(COVERS.every)});
  vec3 h = fract(sin((k + seed * 7.0) * vec3(12.9898, 78.233, 39.425)) * 43758.5453);
  if (h.x < ${f(COVERS.share)}) {
    vec2 d = vec2(u - (h.y - 0.5) * 1.1 * hw, v - (k + 0.2 + 0.6 * h.z) * ${f(COVERS.every)});
    float r = length(d);
    float on = smoothstep(px, -px, r - ${f(COVERS.radius)});
    // studs in rows, a rim, and two holes to lift it by
    vec2 stud = abs(fract(mat2(0.707, 0.707, -0.707, 0.707) * d * 14.0) - 0.5);
    float raised = smoothstep(0.36, 0.28, max(stud.x, stud.y)) * step(r, 0.27) + step(0.29, r);
    float hole = smoothstep(0.03, 0.02, length(vec2(abs(d.x) - 0.2, d.y)));
    o = vec3(on, mix(0.85, (0.45 + 1.1 * raised) * (1.0 - 0.8 * hole), close), smoothstep(0.03 + px, 0.0, abs(r - 0.35)) * (1.0 - on));
  }
  float side = sign(u);
  k = floor(v / ${f(GRATES.every)});
  h = fract(sin((k * side + 0.37 + seed * 3.0) * vec3(26.651, 53.147, 91.73)) * 43758.5453);
  // (beside the gutter of a street with kerbs: sidewalks.ts)
  vec2 g = abs(vec2(abs(u) - hw + 0.36, v - (k + 0.15 + 0.7 * h.y) * ${f(GRATES.every)}));
  if (h.x < ${f(GRATES.share)}) {
    vec2 e = g - vec2(0.17, 0.25);
    float on = smoothstep(px, -px, max(e.x, e.y));
    // bars across, with the dark of the shaft between them
    float bar = smoothstep(0.3, 0.2, abs(fract(v * 18.0) - 0.5)) * step(g.x, 0.14) * step(g.y, 0.22);
    o = max(o * vec3(1.0, 1.0, 1.0 - on), vec3(on, 0.0, 0.0));
    o.y = mix(o.y, mix(0.45, 1.2 - 1.15 * bar, close), on);
    o.z = max(o.z, smoothstep(0.05 + px, 0.0, max(e.x, e.y)) * (1.0 - on) * 0.7);
  }
  return o;
}`;

const FRAGMENT_HEAD = /* glsl */ `
${SKY_MIRROR_GLSL}
${PHOTO_GLSL}
uniform sampler2DArray vtWear;
// the relief of the surface (its slope to the east and to the south), and how rough it is
vec2 vtRoadSlope = vec2(0.0);
float vtRoadRough = 0.92;
uniform sampler2D vtRoadTex;
uniform float vtStreetDetails;
#ifdef ROAD_DESIGN
uniform sampler2D vtPaving;
#endif
varying vec2 vtUv;
varying vec4 vtStyle;
varying vec2 vtXZ;
// the tunnels' lamps (lighting.ts), and whether this is a road in a tunnel
uniform vec3 vtTunnelLight;
float vtInTunnel = 0.0;
// no light from the street above comes in (headlights.ts)
#define VT_OPEN (1.0 - vtInTunnel)
// coverage of the band [a, b] by the pixel's footprint around x (box filter: no shimmer at a distance)
float vtBand(float x, float a, float b) {
  float w = max(fwidth(x), 1e-4);
  return clamp((min(x + 0.5 * w, b) - max(x - 0.5 * w, a)) / w, 0.0, 1.0);
}
float vtLine(float u, float centre, float width) { return vtBand(u, centre - 0.5 * width, centre + 0.5 * width); }
// integral of a dash pattern (on for 'on' m of every 'period' m)
float vtDashInt(float x, float period, float on) { return floor(x / period) * on + min(mod(x, period), on); }
float vtDash(float v, float period, float on) {
  float w = max(fwidth(v), 1e-4);
  return clamp((vtDashInt(v + 0.5 * w, period, on) - vtDashInt(v - 0.5 * w, period, on)) / w, 0.0, 1.0);
}
// an arrow of 8 m from a = 0 on, 'lean' m to the left for each metre
float vtArrow(float x, float a, float lean) {
  float d = x - lean * (a - 4.0);
  return max(vtBand(d, -0.1, 0.1) * vtBand(a, 0.0, 5.8), vtBand(d, -0.5 * (8.0 - a) / 2.4, 0.5 * (8.0 - a) / 2.4) * vtBand(a, 5.6, 8.0));
}
// lanes: in the direction of the line (on the right, u < 0) and against it; (0, 0): the ones the style always has
float vtPaint(float style, float u, float v, float hw, vec2 lanes) {
  float p = 0.0;
  float edge = hw - 0.25;
  if (style == ${f(S['centre-dashed'])} || style == ${f(S['centre-dashed-edges'])}) p = max(p, vtLine(u, 0.0, 0.12) * vtDash(v, 9.0, 3.0));
  if (style == ${f(S['centre-solid-edges'])}) {
    if (lanes.x + lanes.y == 0.0) p = max(p, vtLine(u, 0.0, 0.15));
    else p = max(p, vtLine(u, -edge + 2.0 * edge * lanes.x / (lanes.x + lanes.y), 0.15));
  }
  if (style == ${f(S['lanes-edges'])} && lanes.x + lanes.y == 0.0) p = max(p, vtLine(u, 0.0, 0.12) * vtDash(v, 9.0, 3.0));
  if (style != ${f(S.motorway)} && lanes.x + lanes.y > 0.0) {
    // the line between two lanes nearest to here, but not the one between the directions
    float w = 2.0 * edge / (lanes.x + lanes.y);
    float k = floor((u + edge) / w + 0.5);
    if (k > 0.5 && k < lanes.x + lanes.y - 0.5 && (k != lanes.x || lanes.y == 0.0)) p = max(p, vtLine(u, -edge + k * w, 0.12) * vtDash(v, 9.0, 3.0));
  }
  if (style == ${f(S['centre-dashed-edges'])} || style == ${f(S['centre-solid-edges'])} || style == ${f(S['lanes-edges'])} || style == ${f(S.edges)})
    p = max(p, max(vtLine(u, edge, 0.15), vtLine(u, -edge, 0.15)));
  if (style == ${f(S.motorway)}) {
    // the carriageway's own left: edge line; 3.75 m lanes, two unless the code counts them; the hard shoulder on the right
    // (widths and lengths of the lines: Swiss signal ordinance, SR 741.21, annex 1 part VI)
    float left = hw - 0.6;
    p = max(p, vtLine(u, left, 0.25));
    float n = lanes.x + lanes.y > 0.0 ? lanes.x + lanes.y : 2.0;
    float k = floor((left - u) / 3.75 + 0.5);
    float slip = min(lanes.x, lanes.y);
    float right = n;
    if (slip > 0.0) {
      bool leaves = lanes.x >= lanes.y;
      float through = leaves ? lanes.x : lanes.y;
      slip = n - through;
      // the slip lane opens from the edge line, by as much as the road is wider there (tools/map/slip-lanes.ts)
      float open = clamp((2.0 * hw - 4.0 - 3.5 * through) / (3.75 * slip + 0.25 * through - 3.15), 0.0, 1.0);
      right = through + slip * open;
      if (k == through && open > 0.1) {
        float at = left - 3.75 * through;
        // an exit: short dashes; an entry: a solid line on the side of the lanes that go through, long dashes beside it
        p = max(p, leaves ? vtLine(u, at, 0.2) * vtDash(v, 6.0, 3.0) : max(vtLine(u, at + 0.16, 0.2), vtLine(u, at - 0.16, 0.2) * vtDash(v, 18.0, 6.0)));
        k = 0.0;
      }
      float x = u - left + 3.75 * (clamp(floor((left - u) / 3.75), through, n - 1.0) + 0.5);
      if (open > 0.97 && abs(x) < 1.8) p = max(p, leaves ? vtArrow(x, mod(v, 66.0) - 30.0, 0.0) : vtArrow(x, mod(v, 33.0) - 12.0, 0.15));
      if (k > right - 0.5) k = 0.0;
    }
    if (k > 0.5 && k < n - 0.5) p = max(p, vtLine(u, left - 3.75 * k, 0.2) * vtDash(v, 18.0, 6.0));
    // (where the road has not its whole width yet, the line follows its edge)
    p = max(p, vtLine(u, left - 3.75 * min(right, (2.0 * hw - 0.85) / 3.75), 0.25));
  }
  return p;
}
${IRON_GLSL}`;

const FRAGMENT_BODY = /* glsl */ `
  {
    float hw = vtStyle.x;
    float code = floor(vtStyle.y + 0.5);
    float laneCode = floor(code / ${ROAD_LANES_CODE.toFixed(1)} + 0.001);
    code -= ${ROAD_LANES_CODE.toFixed(1)} * laneCode;
    vec2 lanes = vec2(mod(laneCode, 8.0), floor(laneCode / 8.0 + 0.01));
    float tunnel = step(${(ROAD_TUNNEL_CODE - 0.5).toFixed(1)}, code);
    code -= ${ROAD_TUNNEL_CODE.toFixed(1)} * tunnel;
    vtInTunnel = tunnel;
    float style = floor(code / 4.0 + 0.01);
    float surface = code - style * 4.0;
    float u = vtUv.x;
    float au = abs(u);
    vec2 wp = vtXZ;
    vec4 fine = texture2D(vtRoadTex, wp * 0.25);
    vec4 fine2 = texture2D(vtRoadTex, mat2(0.8, 0.6, -0.6, 0.8) * wp * 0.37 + 0.31);
    float macro = texture2D(vtRoadTex, wp * 0.027).a;
    float mid = texture2D(vtRoadTex, mat2(0.6, -0.8, 0.8, 0.6) * wp * 0.071 + 0.53).a;
    // real asphalt, and what years have left on it: one of the panels for each stretch, mirrored or not (on a junction by the place)
    vec4 photo = vtPhotoAt(${photoLayer('asphalt')}, wp * ${photoScale('asphalt')});
    vec2 stretch = style < ${f(S.junction)} ? vec2(u, vtUv.y) : mat2(0.8, 0.6, -0.6, 0.8) * wp;
    stretch = stretch / vec2(${WEAR.across.toFixed(1)}, ${WEAR.along.toFixed(1)}) + vec2(0.5, 0.0);
    // which street it is, by its width: rounded, for many widths lie exactly on a step, and would change from frame to frame there
    float street = floor(hw * 16.0 + 0.5);
    float pick = fract(sin(dot(floor(stretch) + street, vec2(12.9898, 78.233))) * 43758.5453);
    // how near one is, for what is only a few centimetres wide
    float across = fwidth(u);
    float near = vtPhotoOn * smoothstep(0.3, 0.08, across);
    float pixel = max(across, fwidth(vtUv.y));
    vec4 worn = vec4(0.0, 0.5, 0.0, 1.0);
    if (vtPhotoOn > 0.5) worn = texture(vtWear, vec3(stretch * sign(fract(pick * vec2(17.0, 31.0)) - 0.5), floor(pick * ${WEAR.panels.toFixed(1)})));
    vec3 col;
    float shoulder;
    if (style == ${f(S['deck-side'])}) {
      col = vec3(0.30, 0.30, 0.29) * (0.85 + 0.3 * fine.b);
      shoulder = -1.0;
    } else if (surface < 0.5) {
      shoulder = ${f(ROAD_SHOULDERS.paved)};
      // Coarse aggregate and finer chips share the world-space mip chain, including across junctions.
      float grain = mix(fine.r, fine2.r, 0.35) - 0.5;
      float stone = fine2.g - 0.54;
      float fleck = mix(2.0 * grain + 0.23 * stone, photo.x - 1.0, vtPhotoOn);
      // (some streets are older than others)
      float age = vtPhotoOn * mix(0.45, 1.0, smoothstep(0.35, 0.65, macro)) * (style == ${f(S.motorway)} ? 0.4 : style < ${f(S.junction)} ? 1.0 : 0.6);
      float crack = worn.r * age;
      float tar = worn.b * age;
      vtRoadSlope = photo.yz * vtPhotoOn * (1.0 - tar);
      vtRoadRough = mix(0.92, 0.8, vtPhotoOn);
      // Weathered, dusty binder gives way to cooler resurfaced areas with broken, soft boundaries.
      float mottling = mix(fine.a, fine2.a, 0.4) - 0.5;
      float repair = smoothstep(0.42, 0.83, mix(mid, macro, 0.38) + 0.24 * mottling);
      col = mix(vec3(0.112, 0.111, 0.109), vec3(0.083, 0.086, 0.091), repair);
      col *= 1.0 + fleck + 0.18 * mottling;
      col *= (1.0 + 1.1 * age * (2.0 * worn.g - 1.0)) * (1.0 - 0.8 * crack);
      col = mix(col, vec3(0.02, 0.02, 0.021), 0.85 * tar);
      vtRoadRough = mix(vtRoadRough, 0.42, tar);
      vec3 iron = vec3(0.0);
      if (style < ${f(S.junction)}) {
        // Longitudinal roller grain, broken up by the world-space paving underneath.
        float roll = texture2D(vtRoadTex, vec2(u * 0.61, vtUv.y * 0.085) + 0.12 * mid).a - 0.5;
        float lane = hw >= 2.5 ? hw * 0.5 : 0.0;
        float d = abs(au - lane);
        if (style == ${f(S.motorway)}) {
          float n = laneCode > 0.0 ? lanes.x + lanes.y : 2.0;
          d = abs(u - (hw - 0.6 - 3.75 * (clamp(floor((hw - 0.6 - u) / 3.75), 0.0, n - 1.0) + 0.5)));
        } else if (laneCode > 0.0) {
          float w = 2.0 * (hw - 0.25) / (lanes.x + lanes.y);
          d = abs(u + hw - 0.25 - w * (clamp(floor((u + hw - 0.25) / w), 0.0, lanes.x + lanes.y - 1.0) + 0.5));
        }
        float wheels = 1.0 - smoothstep(0.04, 0.62, abs(d - 0.8 + 0.22 * (mid - 0.5)));
        col *= 1.0 + 0.14 * roll + (0.5 - wheels) * (0.12 + 0.12 * mottling);
        // Keep the box-filtered stripe silhouette, with aggregate showing through the paint.
        float paint = vtPaint(style, u, vtUv.y, hw, lanes);
        float wear = smoothstep(0.2, 0.7, 0.5 * (fine2.r + mid));
        paint *= clamp(0.65 + 0.25 * wear + 0.52 * fleck, 0.35, 1.0) * (1.0 - 0.85 * crack) * (1.0 - 0.9 * tar);
        col = mix(col, vec3(0.72, 0.72, 0.70), paint);
        // traffic has polished its tracks
        vtRoadRough -= 0.08 * wheels * vtPhotoOn * (1.0 - tar);
        // covers and grates, on the streets that have a surface of their own (not on a motorway, in a tunnel or on a narrow way)
        if (vtStreetDetails > 0.5 && vtPhotoOn > 0.5 && hw > 2.4 && tunnel == 0.0 && style != ${f(S.motorway)}) {
          iron = vtIron(u, vtUv.y, hw, street, pixel);
          col = mix(col, vec3(0.03), 0.85 * iron.z);
          col = mix(col, vec3(0.06, 0.055, 0.05) * iron.y * (0.8 + 0.4 * mid), iron.x);
          vtRoadSlope = mix(vtRoadSlope, vec2(0.0), iron.x);
          vtRoadRough = mix(vtRoadRough, 0.68, iron.x);
        }
      } else if (style == ${f(S.gore)}) {
        // bars of 1 m, 2 m apart, that point against the traffic
        float bars = vtDash((vtUv.y - au) * 0.7071, 3.0, 1.0);
        col = mix(col, vec3(0.72, 0.72, 0.70), bars * clamp(0.65 + 0.25 * smoothstep(0.2, 0.7, 0.5 * (fine2.r + mid)) + 0.52 * fleck, 0.35, 1.0));
      }
      // On unmarked roads, let loose grit reach onto the asphalt before
      // the shoulder fades into grass. Vary the worn edge with the gravel.
      float verge = au - hw;
      // dust and grit gather along the edge
      col = mix(col, vec3(0.135, 0.125, 0.105) * (1.0 + fleck), vtPhotoOn * 0.45 * smoothstep(-0.75, -0.08, verge) * smoothstep(0.25, 0.6, mid + 0.4 * (fine2.a - 0.5)));
      if (style == ${f(S.none)} && tunnel == 0.0) {
        verge += 0.17 + 0.24 * (mid - 0.5) + 0.16 * (fine2.g - 0.5);
      }
      // close by the asphalt breaks off in a line, and grit lies beyond it
      float soft = max(0.04, across);
      float broken = verge - 0.04 + near * (0.14 * (fine2.g - 0.5) + 0.1 * (photo.x - 1.0));
      col = mix(col, vec3(0.215, 0.205, 0.185) * (0.75 + 0.5 * fine2.g), smoothstep(mix(-0.1, -0.5 * soft, near), mix(0.25, 0.5 * soft, near), broken) * 0.8 * (1.0 - iron.x));
      col *= 1.0 - 0.3 * near * smoothstep(0.05, 0.0, abs(broken + 0.01)) * smoothstep(0.08, 0.03, across);
    } else if (surface < 1.5) {
      shoulder = ${f(ROAD_SHOULDERS.track)};
      col = vec3(0.42, 0.36, 0.25) * (0.62 + 0.7 * mix(fine.g, fine2.g, 0.3));
      // a grassy strip between the wheel tracks
      float strip = smoothstep(0.45, 0.2, au) * smoothstep(0.35, 0.6, mid);
      col = mix(col, vec3(0.14, 0.17, 0.07) * (0.8 + 0.4 * fine.b), strip * 0.6);
    } else {
      shoulder = ${f(ROAD_SHOULDERS.path)};
      col = vec3(0.30, 0.235, 0.15) * (0.7 + 0.6 * mix(fine.b, fine2.b, 0.3));
    }
    ${pavingShader}
    col *= 0.9 + 0.2 * macro;
    // in a tunnel: dark, brighter under each lamp
    float lampD = abs(mod(vtUv.y, ${LAMP_SPACING.toFixed(1)}) - ${(LAMP_SPACING / 2).toFixed(1)});
    col *= mix(1.0, 0.4 + 0.45 * (1.0 - smoothstep(0.0, ${(LAMP_SPACING / 2).toFixed(1)}, lampD)), tunnel);
    // snow on the edges, box-filtered like the paint; on tracks some on the strip between the wheels too
    if (vtSnow > 0.0 && shoulder > 0.0) {
      // (the painted edge lines end 0.175 m inside the edge)
      float from = hw - 0.17 + 0.3 * fine2.a;
      float lie = 0.85 * vtBand(au, from, from + 2.0);
      bool track = surface > 0.5 && surface < 1.5;
      #ifdef ROAD_DESIGN
        // a road style's own surface counts: earth and gravel (paving.ts)
        if (vtStyle.z > 0.5) {
          float kind = mod(floor(vtStyle.z + 0.5) - 1.0, 8.0);
          track = kind > 1.5 && kind < 3.5;
        }
      #endif
      if (track) lie = max(lie, 0.45 * smoothstep(0.45, 0.2, au) * smoothstep(0.35, 0.6, mid));
      col = mix(col, ${SNOW_GLSL} * (0.9 + 0.2 * mid), vtSnow * lie * (1.0 - tunnel));
    }
    float alpha = 1.0;
    if (shoulder > 0.0) {
      // soft, ragged edge over the shoulder
      float ragged = (mid - 0.5) * 0.6 + (fine2.a - 0.5) * 0.3;
      float beyond = au - hw + ragged * shoulder;
      alpha = 1.0 - smoothstep(-0.4 * shoulder, shoulder, beyond);
      // (close by a real edge, of crumbs and tufts, where the soft one is half gone; asphalt breaks off more evenly than gravel)
      float crumbs = au - hw - 0.3 * shoulder + (surface < 0.5 ? 0.35 : 1.0) * (ragged * shoulder + 0.34 * (fine2.g - 0.5) + 0.3 * (fine.b - 0.5));
      float thin = max(0.03, 0.5 * across);
      alpha = mix(alpha, 1.0 - smoothstep(-thin, thin, crumbs), near);
    }
    diffuseColor.rgb *= col;
    diffuseColor.a *= alpha;
  }`;

/**
 * Lets paint with a shape of its own on the road (the bars of a crossing, the lines of a car park) look like the
 * painted lines above: worn off in patches, and first where the stones of the asphalt stand out. Call it before
 * `Graphics` adopts the material.
 */
export function wearPaint(material: Material): void {
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    Object.assign(shader.uniforms, photoUniforms());
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vtPaintAt;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n  vec4 vtPaintOn = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\n  vtPaintOn = instanceMatrix * vtPaintOn;\n#endif\n  vtPaintAt = (modelMatrix * vtPaintOn).xz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec2 vtPaintAt;\nuniform sampler2DArray vtWear;\n${PHOTO_GLSL}\nvec2 vtPaintSlope = vec2(0.0);`)
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
  if (vtPhotoOn > 0.5) {
    vec4 stones = vtPhotoAt(${photoLayer('asphalt')}, vtPaintAt * ${photoScale('asphalt')});
    float broad = texture(vtWear, vec3(vtPaintAt * vec2(0.13, 0.09), 1.0), 1.5).g + 0.5 * texture(vtWear, vec3(vtPaintAt.yx * vec2(0.031, 0.043), 2.0), 3.0).g - 0.75;
    float thin = smoothstep(-0.02, 0.16, broad);
    float left = clamp(1.0 - 0.75 * thin - (0.35 + 1.3 * thin) * max(stones.x - 1.0, 0.0), 0.12, 1.0);
    diffuseColor.rgb = mix(vec3(0.1) * stones.x, diffuseColor.rgb * (0.86 + 0.1 * stones.x), left);
    vtPaintSlope = 0.8 * stones.yz;
  }`)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n  normal = normalize(normal + (viewMatrix * vec4(vtPaintSlope.x, 0.0, vtPaintSlope.y, 0.0)).xyz);');
  };
  const key = material.customProgramCacheKey;
  material.customProgramCacheKey = () => `${key.call(material)}|vt-paint`;
}

/** The map and edited shaders share asphalt. Legacy packages keep plain colours. */
export interface RoadMaterials {
  textured: MeshStandardMaterial;
  designed: MeshStandardMaterial;
  plain: MeshBasicMaterial;
  setStreetDetails(on: boolean): void;
  dispose(): void;
}

/** The relief in the light of the sun and the lamps. */
const NORMAL = /* glsl */ `#include <normal_fragment_maps>
  normal = normalize(normal + (viewMatrix * vec4(vtRoadSlope.x, 0.0, vtRoadSlope.y, 0.0)).xyz);`;

/** What a rough surface mirrors of the sky, more at a flat angle (the usual fit for a dielectric, after Karis). */
const SHEEN = /* glsl */ `
  if (vtPhotoOn > 0.0) {
    vec3 vtTo = normalize(vViewPosition);
    float vtNv = clamp(dot(vtTo, normal), 0.0, 1.0);
    vec4 vtR = roughnessFactor * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
    float vtA = min(vtR.x * vtR.x, exp2(-9.28 * vtNv)) * vtR.x + vtR.y;
    vec2 vtAB = vec2(-1.04, 1.04) * vtA + vtR.zw;
    reflectedLight.indirectSpecular += vtSkySoft((vec4(reflect(-vtTo, normal), 0.0) * viewMatrix).xyz) * max(0.04 * vtAB.x + vtAB.y, 0.0) * VT_OPEN;
  }`;

export function createRoadMaterials(anisotropy = 1): RoadMaterials {
  const tex = roadTexture(anisotropy);
  const streetDetails = { value: 1 };
  // drawn just in front of the terrain in depth, so the ribbons never flicker with it
  const offset = { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 } as const;
  const textured = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0, side: DoubleSide, transparent: true, depthWrite: false, ...offset });
  textured.name = 'road';
  // one draw per chunk: three.js would draw a transparent double-sided material twice (back faces, then front)
  textured.forceSinglePass = true;
  textured.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, skyMirrorUniforms(), photoUniforms());
    shader.uniforms.vtRoadTex = { value: tex };
    shader.uniforms.vtStreetDetails = streetDetails;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>${VERTEX_HEAD}`)
      .replace('#include <project_vertex>', '#include <project_vertex>\n  vtUv = vtRoadUv;\n  vtStyle = vtRoadStyle;\n  vtXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>${FRAGMENT_HEAD}`).replace('#include <color_fragment>', `#include <color_fragment>${FRAGMENT_BODY}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n  roughnessFactor = vtRoadRough;')
      .replace('#include <normal_fragment_maps>', NORMAL)
      .replace('#include <lights_fragment_end>', '#include <lights_fragment_end>\n  // in a tunnel only its lamps, by day too: no sun, and no blue of the sky\n  reflectedLight.directDiffuse *= VT_OPEN;\n  reflectedLight.indirectDiffuse = reflectedLight.indirectDiffuse * VT_OPEN + diffuseColor.rgb * vtTunnelLight * vtInTunnel;' + SHEEN);
  };
  textured.customProgramCacheKey = () => 'vt-road';
  const designed = textured.clone();
  designed.defines = { ...designed.defines, ROAD_DESIGN: 1 };
  const compile = textured.onBeforeCompile;
  let paving: DataTexture | undefined;
  designed.onBeforeCompile = (shader, renderer) => {
    compile.call(designed, shader, renderer);
    paving ??= tilingTexture(pavingData(512),512,anisotropy);
    shader.uniforms.vtPaving = { value: paving };
  };
  designed.customProgramCacheKey = () => 'vt-road-designed';
  const plain = new MeshBasicMaterial({ vertexColors: true, side: DoubleSide, ...offset });
  plain.name = 'road-plain';
  return {
    textured, designed,
    plain,
    setStreetDetails(on) {
      streetDetails.value = on ? 1 : 0;
    },
    dispose() {
      paving?.dispose();
      designed.dispose();
      tex.dispose();
      textured.dispose();
      plain.dispose();
    },
  };
}

/** All triangles of a road mesh, also those that `showPathSides` left out. */
export const wholeIndex = (g: BufferGeometry): BufferAttribute | null => (g.userData.whole as BufferAttribute | undefined) ?? g.index;

/** Draws the sides that the package has for the bridges of paths, or leaves them out where the viewer has drawn a bridge with sides of its own (`pathBridgeMeshes`). */
export function showPathSides(g: BufferGeometry, show: boolean): void {
  const whole = wholeIndex(g);
  const style = g.getAttribute('vtRoadStyle');
  if (!whole || !style || show === (g.index === whole)) return;
  if (show) {
    g.setIndex(whole);
    return;
  }
  const side = (i: number) => style.getX(i) < DRIVABLE_WIDTH / 2 - 0.01 && Math.floor((style.getY(i) % ROAD_TUNNEL_CODE) / 4) === S['deck-side'];
  const rest: number[] = [];
  for (let i = 0; i < whole.count; i += 3) if (!side(whole.getX(i))) rest.push(whole.getX(i), whole.getX(i + 1), whole.getX(i + 2));
  if (rest.length === whole.count) return;
  g.userData.whole = whole;
  g.setIndex(rest);
}

/**
 * Gives a road chunk mesh its material: the textured one when its geometry
 * has the road coordinates (`TEXCOORD_0`/`TEXCOORD_1`, loaded as `uv`/`uv1`),
 * which are handed to the shader under their own names, and normals for the
 * lighting; otherwise the plain vertex colours. Returns whether it is textured.
 */
export function prepareRoadMesh(mesh: Mesh, materials: RoadMaterials): boolean {
  const g = mesh.geometry;
  const uv = g.getAttribute('uv');
  const style = g.getAttribute('uv1');
  (mesh.material as Material).dispose();
  if (!uv || !style) {
    mesh.material = materials.plain;
    return false;
  }
  g.setAttribute('vtRoadUv', uv);
  g.setAttribute('vtRoadStyle', style);
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  mesh.material = materials.textured;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return true;
}
