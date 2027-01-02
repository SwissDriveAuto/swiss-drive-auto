/**
 * The trees with real leaves (leafy-trees.ts) as pictures, for the cards of the trees further away (tree-impostors.ts).
 *
 * - **Taken by the game** (`takeTreePictures`), once the photographs of the leaves are there: the near trees are drawn
 *   from the side and from above, unlit and without the tint that each tree has for itself. So a card shows the tree
 *   that stood there in 3D a moment before, and no picture has to be loaded. There are eight (`PICTURES`): two
 *   broadleaf trees with oval leaves, two with those of a maple, two firs, and one of each kind from above.
 * - **Two textures:** the colour with how much is covered, and the way the leaves face with how much of the sky they
 *   see. Their smaller copies keep the cover of each picture (`coverMips`): a tree of a few pixels does not dissolve.
 * - **Light** (`CARD_FRAGMENT`): as on the near trees, also the sun that shines through the leaves. The crown shades
 *   itself, by where a point of the card is on it. The shadow map is asked a little towards the sun, outside of the
 *   tree's own shadow: so a tree behind a house stands in its shade.
 * - **Cards** face the eye, not the screen, and stay upright: also when a camera or a head leans to one side.
 */
import { DataTexture, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, LinearMipmapLinearFilter, Mesh, NoColorSpace, OrthographicCamera, RGBAFormat, Scene, UnsignedByteType, Vector2, Vector3, Vector4, WebGLRenderTarget, type BufferGeometry, type Material, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from 'three';
import { leafyMaterials, THROUGH_LEAVES, type LeafUniforms } from './leafy-trees.ts';
import { SNOW_GLSL } from './ground-material.ts';
import { SNOW_UP_GLSL } from './snow-cover.ts';
import { NEAR_EYES, type NearUniforms } from './tree-near.ts';
import { DENSITY_GLSL, type TreeUniforms } from './tree-shaders.ts';

/** The side of one picture, px, and how many times as large it is drawn before it is made smaller. */
export const PICTURE = 256;
const FINER = 2;
/** The pictures stand in so many columns and rows. */
export const COLUMNS = 4;
export const ROWS = 2;
/** What a picture shows, m: its width and height (from the foot of the tree), the middle of the crown above the foot, and half the width of the picture from above. */
export const FRAMES = {
  broadleaf: { width: 10.4, height: 14.8, middle: 8.4, half: 5.2 },
  conifer: { width: 7.2, height: 18.8, middle: 7.5, half: 3.6 },
} as const;
/** Colours are stored × this (they are dark linear values). */
const BRIGHTER = 3;

/** The pictures by their place, row by row. `turn`: which of the trees it is, as a share of a full turn (it decides the leaves too: `LEAF_KIND`). */
const PICTURES: readonly { of: keyof typeof FRAMES; above: boolean; turn: number }[] = [
  { of: 'broadleaf', above: false, turn: 0.07 },
  { of: 'broadleaf', above: false, turn: 0.41 },
  { of: 'broadleaf', above: false, turn: 0.19 },
  { of: 'broadleaf', above: false, turn: 0.77 },
  { of: 'conifer', above: false, turn: 0.15 },
  { of: 'conifer', above: false, turn: 0.6 },
  { of: 'broadleaf', above: true, turn: 0.41 },
  { of: 'conifer', above: true, turn: 0.15 },
];

export interface TreePictures {
  /** Colour × `BRIGHTER` (linear), and the cover. */
  colour: DataTexture;
  /** The normal in the picture's own frame (0.5 + 0.5 n), and the share of the sky. */
  normal: DataTexture;
}

// ------------------------------------------------------------------ taking them

/** Makes what was drawn `finer` times as large into the picture at (x0, y0) of the textures: the mean of what is covered, and how much of each pixel is. Pixels without a tree get the mean of all, so that nothing darker comes in at its edge. */
export function shrink(colour: Uint8Array, normal: Uint8Array, finer: number, to: { colour: Uint8Array; normal: Uint8Array; width: number }, cell: number, x0: number, y0: number): void {
  const side = cell * finer;
  const parts = finer * finer;
  let red = 0;
  let green = 0;
  let blue = 0;
  let sky = 0;
  let count = 0;
  const empty: number[] = [];
  for (let y = 0; y < cell; y++)
    for (let x = 0; x < cell; x++) {
      // (plain numbers: this runs a quarter of a million times)
      let r = 0;
      let g = 0;
      let b = 0;
      let nx = 0;
      let ny = 0;
      let nz = 0;
      let s = 0;
      let n = 0;
      for (let j = 0; j < finer; j++)
        for (let i = 0, o = ((y * finer + j) * side + x * finer) * 4; i < finer; i++, o += 4) {
          if (colour[o + 3]! < 128) continue;
          n++;
          r += colour[o]!;
          g += colour[o + 1]!;
          b += colour[o + 2]!;
          nx += normal[o]! - 127.5;
          ny += normal[o + 1]! - 127.5;
          nz += normal[o + 2]! - 127.5;
          s += normal[o + 3]!;
        }
      const at = ((y0 + y) * to.width + x0 + x) * 4;
      to.colour[at + 3] = (n / parts) * 255 + 0.5;
      if (!n) {
        empty.push(at);
        continue;
      }
      const long = 127.5 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
      to.colour[at] = r / n + 0.5;
      to.colour[at + 1] = g / n + 0.5;
      to.colour[at + 2] = b / n + 0.5;
      to.normal[at] = 128 + nx * long;
      to.normal[at + 1] = 128 + ny * long;
      to.normal[at + 2] = 128 + nz * long;
      to.normal[at + 3] = s / n + 0.5;
      red += r;
      green += g;
      blue += b;
      sky += s;
      count += n;
    }
  const mean = [red, green, blue, sky].map((v) => Math.round(v / Math.max(1, count)));
  for (const at of empty) {
    to.colour[at] = mean[0]!;
    to.colour[at + 1] = mean[1]!;
    to.colour[at + 2] = mean[2]!;
    to.normal[at] = to.normal[at + 1] = 128;
    to.normal[at + 2] = 255;
    to.normal[at + 3] = mean[3]!;
  }
}

/** A picture half as large: the means of what is covered (`cover`: how much, per pixel). Where nothing is, the mean of all four. */
function half(from: Uint8Array, cover: Uint8Array, w: number, h: number): Uint8Array<ArrayBuffer> {
  const nw = Math.max(1, w >> 1);
  const nh = Math.max(1, h >> 1);
  const to = new Uint8Array(nw * nh * 4);
  const right = w > 1 ? 1 : 0;
  const below = h > 1 ? w : 0;
  for (let y = 0, o = 0; y < nh; y++)
    for (let x = 0; x < nw; x++, o += 4) {
      const a = y * 2 * w + x * 2;
      const b = a + right;
      const c = a + below;
      const d = c + right;
      let ka = cover[a]!;
      let kb = cover[b]!;
      let kc = cover[c]!;
      let kd = cover[d]!;
      const all = ka + kb + kc + kd;
      if (!all) ka = kb = kc = kd = 1;
      const by = 1 / (all || 4);
      for (let k = 0; k < 4; k++) to[o + k] = (from[a * 4 + k]! * ka + from[b * 4 + k]! * kb + from[c * 4 + k]! * kc + from[d * 4 + k]! * kd) * by + 0.5;
    }
  return to;
}

/** The smaller copies of the colours, down to one pixel, and how much each pixel of each of them covers. In every picture of `cell` px as many pixels are covered by half or more as in the first: averaging alone would thin the trees out. */
export function coverMips(colour: Uint8Array<ArrayBuffer>, width: number, height: number, cell: number): { levels: Uint8Array<ArrayBuffer>[]; covers: Uint8Array[] } {
  const levels = [colour];
  const columns = width / cell;
  const count = new Uint32Array(256);
  /** How the cover of a picture is spread: pixels for each value. */
  const spread = (cover: Uint8Array, w: number, side: number, c: number): void => {
    count.fill(0);
    const [x0, y0] = [(c % columns) * side, Math.floor(c / columns) * side];
    for (let y = 0; y < side; y++) for (let x = 0, o = (y0 + y) * w + x0; x < side; x++, o++) count[cover[o]!]!++;
  };
  const covers = [new Uint8Array(width * height)];
  for (let i = 0; i < covers[0]!.length; i++) covers[0]![i] = colour[i * 4 + 3]!;
  const want = Array.from({ length: (width * height) / cell ** 2 }, (_, c) => {
    spread(covers[0]!, width, cell, c);
    return count.reduce((n, k, v) => (v > 127 ? n + k : n), 0) / (cell * cell);
  });
  for (let w = width, h = height, side = cell; w > 1 || h > 1; ) {
    const before = covers[covers.length - 1]!;
    const to = half(levels[levels.length - 1]!, before, w, h);
    const [nw, right, below] = [Math.max(1, w >> 1), w > 1 ? 1 : 0, h > 1 ? w : 0];
    const cover = new Uint8Array(to.length / 4);
    for (let i = 0; i < cover.length; i++) {
      const a = Math.floor(i / nw) * 2 * w + (i % nw) * 2;
      to[i * 4 + 3] = cover[i] = (before[a]! + before[a + right]! + before[a + below]! + before[a + below + right]! + 2) >> 2;
    }
    side >>= 1;
    for (let c = 0; side >= 1 && c < want.length; c++) {
      spread(cover, nw, side, c);
      // the value above which the wanted share lies becomes the half
      let left = want[c]! * side * side;
      let v = 255;
      while (v > 8 && left > count[v]!) left -= count[v--]!;
      const [x0, y0] = [(c % columns) * side, Math.floor(c / columns) * side];
      for (let y = 0; y < side; y++) for (let x = 0, o = (y0 + y) * nw + x0; x < side; x++, o++) to[o * 4 + 3] = Math.min(255, (cover[o]! * 128) / v);
    }
    levels.push(to);
    covers.push(cover);
    [w, h] = [nw, Math.max(1, h >> 1)];
  }
  return { levels, covers };
}

/** The smaller copies of what belongs to the same pictures. */
export function sameMips(first: Uint8Array<ArrayBuffer>, covers: readonly Uint8Array[], width: number, height: number): Uint8Array<ArrayBuffer>[] {
  const levels = [first];
  for (let i = 0; i + 1 < covers.length; i++) levels.push(half(levels[i]!, covers[i]!, Math.max(1, width >> i), Math.max(1, height >> i)));
  return levels;
}

function texture(levels: Uint8Array<ArrayBuffer>[], width: number, height: number): DataTexture {
  const t = new DataTexture(levels[0], width, height, RGBAFormat, UnsignedByteType);
  t.mipmaps = levels.map((data, i) => ({ data, width: Math.max(1, width >> i), height: Math.max(1, height >> i) })) as unknown as DataTexture['mipmaps'];
  t.generateMipmaps = false;
  t.colorSpace = NoColorSpace;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.flipY = false;
  t.needsUpdate = true;
  return t;
}

/** The near trees' material, writing the bare colour (`vtWhat` 0) or the normal and the share of the sky (1). The size and the tint that a tree has for itself are left out: its card has them. */
function pictureMaterial(uniforms: TreeUniforms & NearUniforms & LeafUniforms, what: { value: number }): Material {
  const { material, depth } = leafyMaterials(uniforms);
  depth.dispose();
  const own = material.onBeforeCompile;
  material.alphaToCoverage = false;
  material.toneMapped = false;
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer: WebGLRenderer) => {
    own.call(material, shader, renderer);
    shader.uniforms.vtWhat = what;
    shader.vertexShader = shader.vertexShader.replaceAll(' * vtBareTint(vtR)', '').replaceAll(' * vtTreeTint(vtR)', '').replace('vtTreeAxes(vtR) * vtSize', 'vtSize');
    shader.fragmentShader = `#define vtSnow 0.0\n${shader.fragmentShader.replace('#define VT_MSAA\n', '')}`
      .replace('#include <common>', '#include <common>\nuniform float vtWhat;')
      .replace('#include <opaque_fragment>', `gl_FragColor = vtWhat < 0.5 ? vec4(diffuseColor.rgb * ${BRIGHTER.toFixed(1)}, 1.0) : vec4(0.5 + 0.5 * normalize(normal), clamp(vtLook.a, 0.0, 1.0));`);
  };
  material.customProgramCacheKey = () => 'vt-trees-leafy-picture';
  return material;
}

/** Draws the trees with these leaves (`shapes`: as they are close by), a picture at a time between the frames of the game. */
export async function takeTreePictures(renderer: WebGLRenderer, leaves: DataTexture, shapes: Readonly<Record<keyof typeof FRAMES, BufferGeometry>>): Promise<TreePictures> {
  const uniforms: TreeUniforms & NearUniforms & LeafUniforms = {
    vtTreeEye: { value: new Vector3() },
    vtTreeBudget: { value: new Vector4(1e5, 1e6, 0, 1) },
    vtTreeSolidTo: { value: 1e6 },
    vtTreeSolidFrom: { value: 1e6 },
    vtTreeShadow: { value: 0 },
    vtTreeTime: { value: 0 },
    vtTreeLow: { value: 0 },
    vtTreeNear: { value: Array.from({ length: NEAR_EYES }, () => new Vector3()) },
    vtTreeLods: { value: new Vector2(1e5, 1e6) },
    vtLeaves: { value: leaves },
  };
  const what = { value: 0 };
  const material = pictureMaterial(uniforms, what);
  const tree = new InstancedBufferAttribute(new Float32Array([0, 0.3, 0, 1]), 4);
  const other = new InstancedBufferAttribute(new Float32Array([0, 0, 1]), 3);
  const cell = new InstancedBufferAttribute(new Float32Array([1, 0]), 2);
  const mesh = new Mesh<InstancedBufferGeometry>();
  mesh.material = material as Mesh['material'];
  mesh.frustumCulled = false;
  const geometries = Object.fromEntries(Object.entries(shapes).map(([name, shape]) => {
    const g = new InstancedBufferGeometry();
    // (its attributes stay those of the near trees)
    for (const [k, a] of Object.entries(shape.attributes)) g.setAttribute(k, a);
    g.setIndex(shape.index);
    g.setAttribute('vtTree', tree).setAttribute('vtTree2', other).setAttribute('vtCell', cell);
    g.instanceCount = 1;
    return [name, g];
  })) as Record<keyof typeof FRAMES, InstancedBufferGeometry>;
  mesh.geometry = geometries.broadleaf;
  const scene = new Scene();
  scene.add(mesh);
  const camera = new OrthographicCamera();
  const side = PICTURE * FINER;
  const target = new WebGLRenderTarget(side, side, { colorSpace: NoColorSpace, generateMipmaps: false, depthBuffer: true, stencilBuffer: false, samples: 0 });
  const [width, height] = [COLUMNS * PICTURE, ROWS * PICTURE];
  const to = { colour: new Uint8Array(width * height * 4), normal: new Uint8Array(width * height * 4), width };
  const [seen, facing] = [new Uint8Array(side * side * 4), new Uint8Array(side * side * 4)];
  /** Does it with the renderer set to the picture, and puts everything back. */
  const inPicture = <T>(act: () => T): T => {
    const was = { target: renderer.getRenderTarget(), xr: renderer.xr.enabled, clear: renderer.getClearAlpha(), auto: renderer.autoClear };
    try {
      renderer.xr.enabled = false;
      renderer.autoClear = true;
      renderer.setClearAlpha(0);
      renderer.setRenderTarget(target);
      return act();
    } finally {
      renderer.setRenderTarget(was.target);
      renderer.setClearAlpha(was.clear);
      renderer.autoClear = was.auto;
      renderer.xr.enabled = was.xr;
    }
  };
  try {
    // (nobody waits for the shader; one for the screen would be another one, with other colours)
    await inPicture(() => renderer.compileAsync(scene, camera));
    for (const [i, { of, above, turn }] of PICTURES.entries()) {
      const f = FRAMES[of];
      mesh.geometry = geometries[of];
      other.setX(0, turn * Math.PI * 2);
      other.needsUpdate = true;
      const [across, low, high] = above ? [f.half, -f.half, f.half] : [f.width / 2, 0, f.height];
      Object.assign(camera, { left: -across, right: across, bottom: low, top: high, near: 0.1, far: 90 });
      camera.updateProjectionMatrix();
      camera.position.set(0, above ? 45 : 0, above ? 0 : 45);
      camera.up.set(0, above ? 0 : 1, above ? -1 : 0);
      camera.lookAt(0, 0, 0);
      uniforms.vtTreeEye.value.set(0, above ? 300 : f.height / 2, above ? 0 : 300);
      for (const [k, into] of [seen, facing].entries()) {
        what.value = k;
        inPicture(() => renderer.render(scene, camera));
        await renderer.readRenderTargetPixelsAsync(target, 0, 0, side, side, into);
      }
      shrink(seen, facing, FINER, to, PICTURE, (i % COLUMNS) * PICTURE, Math.floor(i / COLUMNS) * PICTURE);
      await new Promise((r) => setTimeout(r));
    }
  } finally {
    target.dispose();
    material.dispose();
    for (const g of Object.values(geometries)) {
      for (const k of ['position', 'normal', 'color', 'uv', 'twig']) g.deleteAttribute(k);
      g.setIndex(null);
      g.dispose();
    }
  }
  // (in two steps, so that no frame waits for both)
  const { levels, covers } = coverMips(to.colour, width, height, PICTURE);
  await new Promise((r) => setTimeout(r));
  return { colour: texture(levels, width, height), normal: texture(sameMips(to.normal, covers, width, height), width, height) };
}

// ------------------------------------------------------------------ showing them

const frame = ({ width, height, middle, half }: (typeof FRAMES)[keyof typeof FRAMES]): string => `vec4(${[width, height, middle, half].map((v) => v.toFixed(2)).join(', ')})`;

export const CARD_HEAD = /* glsl */ `
attribute vec4 vtTree;
attribute vec3 vtTree2;
attribute vec2 vtCell;
uniform vec3 vtSunDir;
varying vec4 vtAt;
varying vec4 vtKind;
varying vec4 vtTint;
varying vec3 vtRight;
varying vec3 vtUp;
float vtOutside;
${DENSITY_GLSL}`;

// a card that faces the eye, at the tree's place and size: the side picture standing on the ground, turning into the crown seen from above as the view looks down
export const CARD_VERTEX = /* glsl */ `
  {
    float fir = vtTree.w < 0.0 ? 1.0 : 0.0;
    float r = vtTree2.x / 6.28318530718;
    float d = max(distance(vtTree.xz, vtTreeEye.xz), 1.0);
    float grow = vtTreeGrowth(d, vtTree2.y);
    // it goes where a 3D tree stands whole, and comes with the cell (its new ranks only; out while it is replaced)
    float fade = vtTreeCard(d) * (vtTree2.y < vtCell.y ? 1.0 : abs(vtCell.x));
    vec3 axes = vtTreeAxes(r) * (abs(vtTree.w) * grow * vtTreeScale(d) * mix(1.0, vtTree2.z, vtTreeLow));
    vec4 frame = fir > 0.5 ? ${frame(FRAMES.conifer)} : ${frame(FRAMES.broadleaf)};
    vec3 base = vtTree.xyz - vec3(0.0, 0.3, 0.0);
    vec3 toEye = normalize(cameraPosition - (base + vec3(0.0, frame.z * axes.y, 0.0)));
    float top = smoothstep(0.5, 0.85, toEye.y);
    vec3 centre = base + vec3(0.0, mix(0.5 * frame.y, frame.z, top) * axes.y, 0.0);
    vec2 size = mix(vec2(frame.x * axes.x, frame.y * axes.y), vec2(2.0 * frame.w * axes.x), top);
    vec3 right = normalize(vec3(toEye.z, 0.0, -toEye.x) + 1e-4 * vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]));
    vec3 up = cross(toEye, right);
    // (one whose place a 3D tree has costs nothing)
    transformed = fade * grow > 0.0 ? centre + right * (position.x * size.x) + up * (position.y * size.y) : vec3(0.0);
    vtRight = mat3(viewMatrix) * right;
    vtUp = mat3(viewMatrix) * up;
    // which picture: a maple stays a maple; half of the trees mirrored
    float pick = fir > 0.5 ? step(0.5, fract(r * 23.7)) : 2.0 * step(0.5, fract(r * 29.3)) + step(0.5, fract(r * 23.7));
    vtAt = vec4(position.xy + 0.5, fract(r * 17.0) < 0.5 ? 1.0 : -1.0, top);
    vtKind = vec4(pick, fir, vtTree2.x + atan(right.z, right.x), vtTreeScale(d));
    vtTint = vec4(vtTreeTint(r), fade);
    vtOutside = 1.7 * frame.w * axes.x;
  }`;

/** After three.js has found the place whose shadow counts: out of the tree's own. */
export const CARD_SHADE = /* glsl */ `
#if defined(USE_SHADOWMAP) && NUM_SUN_LIGHT_SHADOWS > 0
  vSunShadowWorldPosition.xyz += vtSunDir * vtOutside;
  vSunShadowWorldNormal = vec3(0.0);
#endif`;

export const CARD_FRAGMENT_HEAD = /* glsl */ `
uniform sampler2D vtAtlasC;
uniform sampler2D vtAtlasN;
varying vec4 vtAt;
varying vec4 vtKind;
varying vec4 vtTint;
varying vec3 vtRight;
varying vec3 vtUp;
vec4 vtFace;
vec3 vtRound;
${SNOW_UP_GLSL}
vec3 vtFromCard(vec3 n) {
  return n.x * vtRight + n.y * vtUp + n.z * cross(vtRight, vtUp);
}`;

const cellOf = (picture: string, row: string): string => `vec2(${picture}, ${row})`;
const GRID = `vec2(${(1 / COLUMNS).toFixed(4)}, ${(1 / ROWS).toFixed(4)})`;

export const CARD_COLOUR = /* glsl */ `
  {
    float fir = step(0.5, vtKind.y);
    float top = vtAt.w;
    vec2 p = vtAt.xy;
    // (as far from the edge of a picture as its smaller copies are coarse: the next one would show)
    vec2 rim = min(fwidth(p), 0.45);
    vec2 side = clamp(vec2(vtAt.z > 0.0 ? p.x : 1.0 - p.x, p.y), rim, 1.0 - rim);
    vec2 sideUv = (${cellOf('floor(vtKind.x + 0.5)', 'fir')} + side) * ${GRID};
    // from above: turned as the tree is
    float c = cos(vtKind.z);
    float s = sin(vtKind.z);
    vec2 q = p - 0.5;
    q = vec2(c * q.x + s * q.y, c * q.y - s * q.x);
    vec2 topUv = (${cellOf('2.0 + fir', '1.0')} + clamp(q + 0.5, rim, 1.0 - rim)) * ${GRID};
    vec4 there = texture2D(vtAtlasC, topUv);
    there.a *= step(max(abs(q.x), abs(q.y)), 0.49);
    vec4 seen = mix(texture2D(vtAtlasC, sideUv), there, top);
    vec4 ns = texture2D(vtAtlasN, sideUv);
    vec4 nt = texture2D(vtAtlasN, topUv);
    ns.xyz = (2.0 * ns.xyz - 1.0) * vec3(vtAt.z, 1.0, 1.0);
    nt.xyz = 2.0 * nt.xyz - 1.0;
    nt.xy = vec2(c * nt.x - s * nt.y, s * nt.x + c * nt.y);
    vtFace = mix(ns, nt, top);
    // the crown as a whole: which way it faces here
    vec2 on = fir > 0.5
      ? vec2((p.x - 0.5) * ${(FRAMES.conifer.width / 3.6).toFixed(3)} / max(1.05 - p.y, 0.08), 0.3)
      : vec2((p.x - 0.5) * ${(FRAMES.broadleaf.width / 6).toFixed(3)}, (p.y - ${(FRAMES.broadleaf.middle / FRAMES.broadleaf.height).toFixed(3)}) * ${(FRAMES.broadleaf.height / 6).toFixed(3)});
    on = mix(on, (p - 0.5) * 2.2, top);
    vtRound = normalize(vec3(on, sqrt(max(1.0 - dot(on, on), 0.02))));
    // crisp edges close up, soft (alpha to coverage) far away
    float cover = clamp((seen.a - 0.5) / max(fwidth(seen.a), 1e-4) + 0.5, 0.0, 1.0) * vtTint.w;
    #ifndef VT_MSAA
      cover = step(fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), cover * 0.999);
    #endif
    if (cover < 0.02) discard;
    diffuseColor.rgb *= seen.rgb * ${(1 / BRIGHTER).toFixed(6)} * vtTint.rgb;
    diffuseColor.a = cover;
    if (vtSnow > 0.0) {
      // the branches of a fir carry it, a crown in leaf only a little
      float up = vtSnowUp(normalize(vtFromCard(mix(vtRound, vtFace.xyz, 0.5))));
      float rough = fir > 0.5 ? 4.0 * seen.g - 0.5 : 2.2 * seen.g - 0.5;
      float lie = fir > 0.5 ? 0.9 * smoothstep(0.1, 0.65, up + 0.9 * rough) : 0.5 * smoothstep(0.1, 0.7, up + 0.9 * rough);
      diffuseColor.rgb = mix(diffuseColor.rgb, ${SNOW_GLSL}, lie * vtSnow);
    }
  }`;

export const CARD_NORMAL = /* glsl */ `
  normal = normalize(vtFromCard(vtFace.xyz) + 1e-4);
  vtRound = vtFromCard(vtRound);`;

/** The sun on a tree, as on the near ones: on its leaves, through them from behind, and less where the crown is in its own way. The numbers are fitted to the near trees on the ground, which throw shadows on themselves, from all sides with the sun of the day and of the evening. */
export const CARD_LIGHT = /* glsl */ `
void vtCardDirect(const in IncidentLight light, const in vec3 at, const in vec3 n, const in vec3 eye, const in vec3 coat, const in LambertMaterial material, inout ReflectedLight reflected) {
  float nl = dot(n, light.direction);
  float against = saturate(-dot(eye, light.direction));
  vec3 lit = saturate(nl) * material.diffuseColor;
  bool fir = vtKind.y > 0.5;
  lit += (fir ? 0.8 : 0.7) * saturate(0.3 - 0.8 * nl) * (0.45 + 0.9 * against * against * against) * material.diffuseColor * ${THROUGH_LEAVES};
  float side = dot(vtRound, light.direction);
  reflected.directDiffuse += (fir ? mix(0.5, 1.0, smoothstep(-0.5, 0.4, side)) : mix(0.22, 1.09, smoothstep(-0.8, 0.1, side))) * lit * light.color * RECIPROCAL_PI;
}
#undef RE_Direct
#define RE_Direct vtCardDirect`;

/** Puts all of it into the shaders of a Lambert material. */
export function patchPictureCards(shader: WebGLProgramParametersWithUniforms, msaa: boolean): void {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>${CARD_HEAD}`)
    .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 0.0, 1.0);')
    .replace('#include <begin_vertex>', `#include <begin_vertex>${CARD_VERTEX}`)
    .replace('#include <shadowmap_vertex>', `#include <shadowmap_vertex>${CARD_SHADE}`);
  shader.fragmentShader = `${msaa ? '#define VT_MSAA\n' : ''}${shader.fragmentShader}`
    .replace('#include <common>', `#include <common>${CARD_FRAGMENT_HEAD}`)
    .replace('#include <map_fragment>', `#include <map_fragment>${CARD_COLOUR}`)
    .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>${CARD_NORMAL}`)
    .replace('#include <lights_lambert_pars_fragment>', `#include <lights_lambert_pars_fragment>${CARD_LIGHT}`)
    .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n  reflectedLight.indirectDiffuse *= vtFace.w * (vtKind.y > 0.5 ? 1.0 : 0.93);');
}
