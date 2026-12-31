/**
 * What vehicles are made of, for all of them alike: paint under clear varnish, tinted glass that one can see through,
 * metal, and the dark spot where a vehicle stands on the road.
 *
 * There is no map of the surroundings to mirror (it would have to be drawn again all the time): what shines asks
 * `vtSkyMirror` (sky-mirror.ts) for the sky, its clouds and the skyline in a direction, sharp in the varnish and blurred
 * in metal. The sun's own reflection comes from the light of the scene.
 */
import { Color, DataTexture, LinearFilter, Mesh, MeshBasicMaterial, MeshPhysicalMaterial, MeshStandardMaterial, PlaneGeometry, type ColorRepresentation, type Material, type Side } from 'three';
import { SKY_MIRROR_GLSL, skyMirrorUniforms } from './sky-mirror.ts';
import { PAINT } from './vehicle-paint.ts';

interface Shine {
  /** The varnish: how much of the sky it mirrors face on, and × what it mirrors at all. */
  faceOn: number;
  strength: number;
  /** How much of a blurred sky the colour itself gives back (metal, and the flakes in paint). */
  metal: number;
  /** Over this height above the vehicle's ground point all of the light reaches it, m; 0: everywhere (what turns). */
  foot: number;
  /** Glass: it covers what is behind it more where it mirrors more. */
  glass?: boolean;
}

const f = (v: number): string => v.toFixed(3);

/** Adds the mirrored sky, and the shade near the ground, to a standard or physical material. Call it before `Graphics` adopts the material. */
function shine(material: MeshStandardMaterial, s: Shine): void {
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    Object.assign(shader.uniforms, skyMirrorUniforms());
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying float vtUp;').replace('#include <project_vertex>', '#include <project_vertex>\n  vtUp = (modelMatrix * vec4(transformed, 1.0)).y - modelMatrix[3].y;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying float vtUp;${SKY_MIRROR_GLSL}`)
      // under the sills and behind the bumpers little of the sky comes in
      .replace(
        '#include <aomap_fragment>',
        `vec3 vtTo = normalize(vViewPosition);
  vec3 vtUpright = (vec4(normal, 0.0) * viewMatrix).xyz;
  vec3 vtRay = (vec4(reflect(-vtTo, normal), 0.0) * viewMatrix).xyz;
  float vtOpen = ${s.foot > 0 ? `mix(0.22, 1.0, smoothstep(0.06, ${f(s.foot)}, vtUp))` : '1.0'};
  vtOpen = mix(vtOpen, 1.0, 0.7 * clamp(vtUpright.y, 0.0, 1.0));
  #ifdef USE_COLOR_ALPHA
    // (the file says how much light reaches the point: little in the gaps and behind the wheels)
    vtOpen *= vColor.a * vColor.a;
  #endif
  reflectedLight.indirectDiffuse *= vtOpen;
#include <aomap_fragment>`,
      )
      .replace(
        '#include <opaque_fragment>',
        `{
    // (next to a gap the normals already turn into it: how flat one looks at the surface itself decides there)
    vec3 vtFlat = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
    float vtFacing = max(dot(vtTo, normal), abs(dot(vtTo, vtFlat)));
    float vtFresnel = ${f(s.faceOn)} + ${f(1 - s.faceOn)} * pow(1.0 - clamp(vtFacing, 0.0, 1.0), 5.0);
    vec3 vtCoat = vtSkyMirror(vtRay, cameraPosition) * (vtFresnel * ${f(s.strength)} * smoothstep(-0.3, 0.1, dot(vtTo, normal)));
    outgoingLight += diffuseColor.rgb * vtSkySoft(vtRay) * (vtOpen * ${f(s.metal)});
    // (what mirrors the road near the ground mirrors the vehicle's own shade)
    outgoingLight = outgoingLight * (1.0 - vtFresnel * ${f(Math.min(1, s.strength))}) + vtCoat * mix(vtOpen, 1.0, smoothstep(-0.1, 0.1, vtRay.y));
    #ifdef USE_COLOR_ALPHA
      vtCoat *= smoothstep(0.45, 0.9, vColor.a);
    #endif
    ${s.glass ? 'float vtCover = clamp(diffuseColor.a + (1.0 - diffuseColor.a) * vtFresnel, 0.0, 1.0);\n    outgoingLight = (outgoingLight * diffuseColor.a + vtCoat * (1.0 - diffuseColor.a)) / vtCover;\n    diffuseColor.a = vtCover;' : ''}
  }
#include <opaque_fragment>`,
      );
  };
  const key = material.customProgramCacheKey;
  material.customProgramCacheKey = () => `${key.call(material)}|vt-shine-${s.faceOn}-${s.strength}-${s.metal}-${s.foot}-${!!s.glass}`;
}

export interface Common {
  name?: string;
  color?: ColorRepresentation;
  vertexColors?: boolean;
  side?: Side;
}

/** The height over which the shade of the vehicle itself no longer darkens it, m. */
const FOOT = 0.62;

/**
 * How much higher than its place a vehicle is drawn, m: the roads are drawn 3 cm over the ground that it stands on, and
 * a tyre is flat where it stands.
 */
export const STAND = 0.02;

/**
 * Car paint: metal flakes in the colour, and a clear varnish over it. `flakes` 0: plain gloss (black trim). `foot`: see
 * `Shine`; 0 for what is in a group of its own, whose height says nothing about the ground (the bars of a motorbike).
 */
export function paintMaterial(o: Common = {}, flakes = 0.42, foot = FOOT): MeshPhysicalMaterial {
  const m = new MeshPhysicalMaterial({ name: PAINT, ...o, metalness: flakes * 0.8, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.09 });
  shine(m, { faceOn: 0.05, strength: 0.95, metal: flakes, foot });
  return m;
}

/** Tinted glass. A model can supply its own textures and alpha settings. */
export function glassMaterial(o: Common & Partial<Pick<MeshStandardMaterial, 'map' | 'alphaMap' | 'alphaTest' | 'transparent' | 'depthWrite'>> = {}, opacity = 0.6): MeshStandardMaterial {
  const transparent = o.transparent ?? opacity < 1;
  const m = new MeshStandardMaterial({ name: 'glass', depthWrite: !transparent, ...o, metalness: 0, roughness: 0.08, transparent, opacity });
  // Keep texture and vertex alpha as authored, including fully clear pixels at grazing angles.
  shine(m, { faceOn: 0.07, strength: 1, metal: 0, foot: 0, glass: transparent && !m.map && !m.alphaMap && !m.vertexColors });
  return m;
}

/** Bare or varnished metal, dull at `roughness` 0.6. */
export function metalMaterial(o: Common = {}, roughness = 0.25): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ ...o, metalness: 0.85, roughness });
  shine(m, { faceOn: 0.02, strength: Math.max(0, 0.7 - roughness), metal: 1 - 0.4 * roughness, foot: 0 });
  return m;
}

// ---------------------------------------------------------------- the spot on the ground

/** The size of the picture of the shade, px, and how far it goes beyond the vehicle, m. */
const SHADE = { width: 48, length: 96, beyond: 0.45 } as const;

/** How dark the ground is under and beside a vehicle, 0 … 255: nearly black under the floor, soft at its edge. */
export function shadeUnder(width: number, length: number): Uint8Array {
  const data = new Uint8Array(SHADE.width * SHADE.length);
  const [w, l] = [width / 2 - 0.12, length / 2 - 0.12];
  for (let j = 0; j < SHADE.length; j++)
    for (let i = 0; i < SHADE.width; i++) {
      const x = Math.abs((i + 0.5) / SHADE.width - 0.5) * (width + 2 * SHADE.beyond);
      const z = Math.abs((j + 0.5) / SHADE.length - 0.5) * (length + 2 * SHADE.beyond);
      // the distance to a rounded rectangle, negative inside it
      const r = 0.38;
      const [dx, dz] = [x - (w - r), z - (l - r)];
      const d = Math.hypot(Math.max(dx, 0), Math.max(dz, 0)) + Math.min(Math.max(dx, dz), 0) - r;
      const edge = 1 - Math.min(1, Math.max(0, (d + 0.3) / (SHADE.beyond + 0.3)));
      data[j * SHADE.width + i] = Math.round(255 * edge * edge * (3 - 2 * edge));
    }
  return data;
}

/** The dark spot on the ground under a vehicle; its middle is the vehicle's ground point. `own` disposes with the model. `opacity`: less under what is open. */
export function groundShade(width: number, length: number, own: (part: { dispose(): void }) => void, opacity = 0.8): Mesh {
  const red = shadeUnder(width, length);
  const data = new Uint8Array(red.length * 4);
  red.forEach((v, i) => data.fill(v, i * 4, i * 4 + 4));
  const map = new DataTexture(data, SHADE.width, SHADE.length);
  map.magFilter = map.minFilter = LinearFilter;
  map.needsUpdate = true;
  const geometry = new PlaneGeometry(width + 2 * SHADE.beyond, length + 2 * SHADE.beyond).rotateX(-Math.PI / 2);
  const material = new MeshBasicMaterial({ color: 0x000000, alphaMap: map, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 });
  for (const part of [map, geometry, material]) own(part);
  const mesh = new Mesh(geometry, material);
  mesh.name = 'ground-shade';
  mesh.position.y = 0.035;
  mesh.renderOrder = 1;
  return mesh;
}

/** The game's material for paint or glass of a file; undefined for the others. `foot` as in `paintMaterial`. */
export function fileMaterial(m: MeshStandardMaterial, foot?: number): Material | undefined {
  const common = { name: m.name, color: new Color().copy(m.color), side: m.side, vertexColors: m.vertexColors };
  if (m.name === PAINT) return paintMaterial(common, undefined, foot);
  if (m.name === 'glass') {
    const { map, alphaMap, alphaTest, transparent, depthWrite, opacity } = m;
    return glassMaterial({ ...common, map, alphaMap, alphaTest, transparent, depthWrite }, opacity);
  }
  return undefined;
}
