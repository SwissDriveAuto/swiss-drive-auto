/**
 * Lights, sky, fog, tone mapping and sun shadows for the viewer, switched by
 * the graphics quality (graphics.ts: low = the old look, medium, high).
 *
 * - **Sun:** three.js `SunLight` (two cascaded shadow maps fitted to the view,
 *   snapped to the texel grid so they do not shimmer) at a fixed late-morning
 *   position that matches the shadows in the SWISSIMAGE aerial imagery.
 *   Buildings, the house and the car cast; the terrain does not (its photo
 *   already has the terrain's own shading), so the terrain gets no shadow acne.
 * - **Terrain and roads:** shown as before, unlit, but through a "photo"
 *   material that multiplies the image by the sun's shadow term only (no
 *   lighting): new shadows darken it towards a skylight tint, less where the
 *   image is already dark, so shadows the photo already has are not darkened
 *   twice. `adoptTerrain` swaps any unlit (`MeshBasicMaterial`) terrain or road
 *   material for such a copy (map, colour, vertex colours, polygon offset,
 *   side and any `onBeforeCompile` patch are kept); lit road materials simply
 *   receive shadows.
 * - **Sky and haze:** a gradient sky dome with a sun glow, drawn behind
 *   everything; exponential haze fog of the horizon colour; and an edge fade
 *   that turns the last few hundred metres of the map area into the
 *   same colour, so the square's edge disappears into the horizon.
 * - **Clouds:** fair-weather clouds drawn on the sky dome from a noise texture
 *   on a plane `CLOUD_HEIGHT` above the sea, drifting with the wind; the same
 *   clouds dim the sun on the ground, the trees and the buildings under them.
 *   The haze takes the sun's glow on the sunny side. By day a photographed sky
 *   can take their place (`setSkyPhoto`, sky-photo.ts); its clouds stand
 *   still, and only their shadows on the ground move.
 * - **Light looks:** the colours and strengths of all this come as one set of
 *   values per weather (light-looks.ts): the sunny day, and the closed grey sky
 *   of "Snowing" with its falling snow (snowfall.ts), each by day or by night.
 *   `setLook` changes it.
 * - **Night:** the moon takes the sun's place, with its shadow maps; the sky
 *   has stars. No light is added to the scene, so no shader is built again:
 *   the headlights and the lamps of rooms and tunnels are uniforms
 *   (headlights.ts). What is unlit by day is multiplied by the night's light;
 *   low and lowest show their photo copies for that.
 * - **Indoors:** the hemisphere fill rises while the camera is inside the
 *   house, like eyes adapting, so rooms the sun does not reach stay readable.
 *
 * In a WebXR session the level is forced to low (no real-time
 * shadows or post-processing on the Quest 2).
 */
import {
  BackSide,
  Color,
  DoubleSide,
  DirectionalLight,
  Fog,
  FogExp2,
  HemisphereLight,
  Material,
  MathUtils,
  Mesh,
  MeshDepthMaterial,
  MeshLambertMaterial,
  NoToneMapping,
  PCFShadowMap,
  ShaderMaterial,
  SphereGeometry,
  SRGBColorSpace,
  Vector2,
  Vector3,
  Vector4,
  type Camera,
  type MeshBasicMaterial,
  type Texture,
  type Object3D,
  type Scene,
  type WebGLProgramParametersWithUniforms,
  type WebGLRenderer,
} from 'three';
import { SunLight } from 'three/examples/jsm/lights/SunLight.js';
import { filmToneMapping } from './film-tone.ts';
import { smoothShadowEdges } from './shadow-edge.ts';
import { byte, fbm, tilingTexture } from './procedural.ts';
import { CachedSunShadow } from './sun-shadow.ts';
import { Headlights, lightAtNight, nightUniforms, type HeadlightPose, type LampUniforms, type NightUniforms } from './headlights.ts';
import { lightLook, type LightLook, type LightLookName } from './light-looks.ts';
import { snowOn } from './snow-cover.ts';
import { photoTextures, photoUniforms, type PhotoUniforms } from './photo-surfaces.ts';
import { skyMirrorUniforms } from './sky-mirror.ts';
import { SKY_PHOTO_GLSL, SKY_PHOTOS, skyPhoto, type SkyPhoto, type SkyPhotoUniforms } from './sky-photo.ts';
import { Snowfall, SnowView, type Shelters } from './snowfall.ts';
import { WaterMirror, waterMirrorUniforms, type WaterMirrorUniforms } from './water-mirror.ts';
import { LOWEST_VIEW, QUALITY_SETTINGS, shadowDistance, sunDirection, type Quality, type QualitySettings } from './graphics.ts';

/** The atmospheric look (medium, high), what is the same in every light look (light-looks.ts has the rest). */
const ATMOS = {
  /** Haze: fog density per metre over the map, and over the house's own ground plane. */
  fogDensity: 3.6e-4,
  fogDensityHouse: 5e-3,
  /** Near the ground in game mode, separate wooded ridges with at least 14% haze at 3 km. */
  gameFogDensity: 1.3e-4,
  /** New shadows on the photo: the tint at full shadow (linear), and the photo brightness (linear luma) below which they fade out. */
  shadowTint: [0.42, 0.47, 0.58],
  photoDark: [0.015, 0.09],
  /** Width of the edge fade of the map area, m. */
  edgeWidth: 350,
} as const;

/** The tone mapping of medium and high (its curve is in the shaders before the first material is compiled). */
const FILM = filmToneMapping();
smoothShadowEdges();

/**
 * How buildings throw their shadow (`Mesh.customDepthMaterial`): with all their faces, a little behind where they are,
 * and the more so the flatter the sun shines on them. So lit walls and roofs do not shadow themselves (acne). With only
 * the faces turned away from the sun, the inside of a house was sunny in the shadow map, and the soft edge drew a bright
 * line along the foot of its shady walls.
 */
const SOLID_DEPTH = new MeshDepthMaterial({ polygonOffset: true, polygonOffsetFactor: 3, polygonOffsetUnits: 4 });

/** Height of the clouds above the sea, m. */
const CLOUD_HEIGHT = 1900;
/** The clouds stay at least this far above the camera, m, so the roads over the high passes have them too; above `CLOUD_LEAVE` … `CLOUD_GONE` (only a flight gets there) they fade away. */
const CLOUD_ABOVE = 700;
const CLOUD_LEAVE = 2800;
const CLOUD_GONE = 3400;
/** How much of the direct sun the middle of a cloud takes away from the ground. */
const CLOUD_SHADE = 0.4;

/**
 * The cloud cover (0 clear … 1 thick) at a point of the cloud plane, metres.
 * Shared by the sky and by everything the sun lights, so a cloud and its shadow belong together.
 * `vtClouds` 0 (the setting "Clouds and haze" off) clears the sky everywhere at once.
 */
const CLOUD_GLSL = /* glsl */ `
#define VT_CLOUDS
uniform sampler2D vtCloudTex;
uniform float vtTime;
uniform vec3 vtSunDir;
uniform float vtClouds;
float vtCloudCover(vec2 p) {
  if (vtClouds == 0.0) return 0.0;
  vec2 q = (p + vtTime * vec2(9.0, 4.0)) / 14000.0;
  float big = texture2D(vtCloudTex, q).r;
  float small = texture2D(vtCloudTex, mat2(0.8, 0.6, -0.6, 0.8) * q * 4.3 + 0.31).g;
  return smoothstep(0.56, 0.92, big * 0.72 + small * 0.34);
}`;

/** The clear sky along a direction, from the horizon's colour to the zenith's (display colours): the sky dome (`blue` 1) and the haze before it. */
const GRADIENT_GLSL = /* glsl */ `
uniform vec3 vtZenith;
vec3 vtSkyGradient(vec3 d, vec3 horizon, float blue) { return mix(horizon, vtZenith, min(blue * sqrt(max(d.y, 0.0)), 1.0)); }`;
/** How much further than the sky the haze before it goes towards the zenith's colour, so that the farthest ridge is still a shade darker than the sky. */
const RIDGE_BLUE = 1.6;

/** The clouds' noise: two fractal fields, tiling (14 km of sky). */
function cloudTexture(): ReturnType<typeof tilingTexture> {
  const n = 256;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const o = (y * n + x) * 4;
      data[o] = byte(0.5 + (fbm(x / n, y / n, 6, 5, 811) - 0.5) * 1.8);
      data[o + 1] = byte(0.5 + (fbm(x / n, y / n, 8, 5, 823) - 0.5) * 1.8);
      data[o + 3] = 255;
    }
  return tilingTexture(data, n);
}

/** Uniforms shared by every patched material (one update reaches all of them). */
interface WorldUniforms extends NightUniforms, PhotoUniforms, SkyPhotoUniforms, WaterMirrorUniforms {
  vtShadowTint: { value: Vector3 };
  vtPhotoDark: { value: Vector2 };
  /** (centre x, centre z, half-size in x, half-size in z) of the area. */
  vtEdge: { value: Vector4 };
  /** Width of the edge fade, m; 0 turns it off. */
  vtEdgeWidth: { value: number };
  vtCloudTex: { value: Texture };
  /** 1 with clouds, 0 a clear sky (`Graphics.setSky`); the water keeps its waves either way. */
  vtClouds: { value: number };
  /** Seconds since the start (clouds, water). */
  vtTime: { value: number };
  vtSunDir: { value: Vector3 };
  /** Share of the sun a cloud takes; 0 turns the cloud shadows off (low quality). */
  vtCloudShade: { value: number };
  /** The sun's glow in the haze (display colour). */
  vtGlow: { value: Vector3 };
  /** The sky overhead, which the haze takes on above the horizon (display colour). */
  vtZenith: { value: Vector3 };
  /** The snow on the land, 0 (none) … 1 (the setting "Xmas Edition"). */
  vtSnow: { value: number };
  /** Whether the sun shines directly (1) or not (0): the shadows the walls' shader draws itself. */
  vtDirectSun: { value: number };
  /** The sky water mirrors, low and overhead, and the sun's glints on it (linear). */
  vtWaterLow: { value: Vector3 };
  vtWaterHigh: { value: Vector3 };
  vtWaterSun: { value: Vector3 };
  /** The sky panes and paint mirror (sky-mirror.ts). */
  vtMirrorLow: { value: Vector3 };
  vtMirrorHigh: { value: Vector3 };
  vtMirrorCloud: { value: Vector3 };
  vtMirrorLand: { value: Vector3 };
  /** The lamps of the tunnels on the road in them, the same by day and at night (road-material.ts). */
  vtTunnelLight: { value: Vector3 };
}

/**
 * Patches a three.js material (any built-in one) to fade into the fog
 * colour near the map edge and, in photo mode, to show its colour unlit
 * times the sun's shadow term. Earlier `onBeforeCompile` patches are kept.
 */
function patchWorldMaterial(material: Material, uniforms: WorldUniforms, mode: 'lit' | 'ground' | 'photo'): void {
  const previous = material.onBeforeCompile;
  const previousKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer: WebGLRenderer) => {
    previous.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vtWorldPos;')
      // (an instance's own place counts too: the parked cars and lamps are instances)
      .replace('#include <project_vertex>', '#include <project_vertex>\nvec4 vtLocal = vec4(transformed, 1.0);\n#ifdef USE_INSTANCING\nvtLocal = instanceMatrix * vtLocal;\n#endif\nvtWorldPos = (modelMatrix * vtLocal).xyz;');
    let fragment = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vtWorldPos;\nuniform vec4 vtEdge;\nuniform float vtEdgeWidth;\nuniform float vtCloudShade;\nuniform vec3 vtGlow;\nuniform float vtSnow;\nuniform float vtDirectSun;\nuniform vec3 vtWaterLow;\nuniform vec3 vtWaterHigh;\nuniform vec3 vtWaterSun;${CLOUD_GLSL}${GRADIENT_GLSL}`)
      .replace(
        '#include <fog_fragment>',
        `#include <fog_fragment>
#ifdef USE_FOG
  // the haze is brighter towards the sun and bluer above the horizon, like the sky, and a little darker than the sky behind it: a far ridge stays in sight and never shines before the sky
  vec3 vtView = normalize(vtWorldPos - cameraPosition);
  vec3 vtGlowing = vtGlow * pow(max(dot(vtView, vtSunDir), 0.0), 8.0);
  gl_FragColor.rgb += (min(vtSkyGradient(vtView, fogColor, ${RIDGE_BLUE}) + vtGlowing, vec3(1.0)) - fogColor) * fogFactor;
  if (vtEdgeWidth > 0.0) {
    vec2 vtD = abs(vtWorldPos.xz - vtEdge.xy) - vtEdge.zw;
    gl_FragColor.rgb = mix(gl_FragColor.rgb, min(vtSkyGradient(vtView, fogColor, 1.0) + vtGlowing, vec3(1.0)), smoothstep(-vtEdgeWidth, 0.0, max(vtD.x, vtD.y)));
  }
#endif`,
      );
    if (mode !== 'photo')
      fragment = fragment.replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
  if (vtCloudShade > 0.0) reflectedLight.directDiffuse *= 1.0 - vtCloudShade * vtCloudCover(vtWorldPos.xz + vtSunDir.xz / vtSunDir.y * (${CLOUD_HEIGHT}.0 - vtWorldPos.y));`,
      );
    if (mode !== 'lit') {
      // Terrain and roads only receive shadows. Offsetting the lookup along
      // the normal would leave a strip of light at the foot of each caster.
      shader.vertexShader = shader.vertexShader.replace(
        '#include <shadowmap_vertex>',
        `#include <shadowmap_vertex>
#if defined(USE_SHADOWMAP) && NUM_SUN_LIGHT_SHADOWS > 0
  vSunShadowWorldNormal = vec3(0.0);
#endif`,
      );
    }
    if (mode === 'photo') {
      // Unlit meshes may have no normals.
      shader.vertexShader = shader.vertexShader.replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);');
      fragment = fragment
        .replace('#include <shadowmap_pars_fragment>', '#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>\nuniform vec3 vtShadowTint;\nuniform vec2 vtPhotoDark;')
        .replace(
          '#include <opaque_fragment>',
          `{
  // unlit: the photo (or road colour) itself, darkened only by the sun's shadow
  float vtShade = 0.0;
  #ifdef USE_SHADOWMAP
    float vtLuma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
    vtShade = (1.0 - getShadowMask()) * smoothstep(vtPhotoDark.x, vtPhotoDark.y, vtLuma);
  #endif
  outgoingLight = diffuseColor.rgb * mix(vec3(1.0), vtShadowTint, vtShade);
}
#include <opaque_fragment>`,
        );
    }
    shader.fragmentShader = fragment;
  };
  material.customProgramCacheKey = () => `${previousKey.call(material)}|vt-world-${mode}`;
  material.needsUpdate = true;
}

/** A Lambert copy of an unlit material that shows its colour unlit times the sun's shadow term (see `patchWorldMaterial`). */
function photoMaterial(source: MeshBasicMaterial, uniforms: WorldUniforms): MeshLambertMaterial {
  const m = new MeshLambertMaterial();
  // the base Material fields: side, blending, depth, polygon offset, transparency, vertex colours, name, …
  Material.prototype.copy.call(m, source);
  m.color.copy(source.color);
  m.map = source.map;
  m.alphaMap = source.alphaMap;
  m.fog = source.fog;
  m.onBeforeCompile = source.onBeforeCompile;
  m.customProgramCacheKey = source.customProgramCacheKey;
  patchWorldMaterial(m, uniforms, 'photo');
  lightAtNight(m, uniforms, { unlit: true });
  return m;
}

const lamp = (): LampUniforms => ({ light: { value: new Vector3() }, beam: { value: 1 }, street: { value: 1 } });

const srgb = (hex: number): Vector3 => {
  const c = new Color(hex);
  const v = { r: 0, g: 0, b: 0 };
  c.getRGB(v, SRGBColorSpace);
  return new Vector3(v.r, v.g, v.b);
};

/** A sky dome around the camera: a gradient from the horizon haze to the zenith, a glow and a disc around the sun (display colours, no tone mapping). The light look sets its colours (`showLook`). */
function makeSky(shared: WorldUniforms): Mesh<SphereGeometry, ShaderMaterial> {
  const material = new ShaderMaterial({
    uniforms: {
      vtZenith: shared.vtZenith,
      horizon: { value: new Vector3() },
      sunColour: { value: new Vector3() },
      sunGlow: { value: 1 },
      sunDisc: { value: 1 },
      cloudLit: { value: new Vector3() },
      cloudThick: { value: new Vector3() },
      sunDir: shared.vtSunDir,
      stars: { value: 0 },
      vtCloudTex: shared.vtCloudTex,
      vtClouds: shared.vtClouds,
      vtTime: shared.vtTime,
      vtSunDir: shared.vtSunDir,
      vtSkyPhoto: shared.vtSkyPhoto,
      vtSkyPhotoOn: shared.vtSkyPhotoOn,
      vtSkySun: shared.vtSkySun,
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        // at the far end of the depth range, drawn after everything solid: only where nothing hides it
        #ifdef USE_REVERSED_DEPTH_BUFFER
          gl_Position.z = 0.0;
        #else
          gl_Position.z = gl_Position.w;
        #endif
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 horizon;
      uniform vec3 sunColour;
      uniform float sunGlow;
      uniform float sunDisc;
      uniform vec3 cloudLit;
      uniform vec3 cloudThick;
      uniform vec3 sunDir;
      uniform float stars;
      varying vec3 vDir;
      ${CLOUD_GLSL}
      ${GRADIENT_GLSL}
      ${SKY_PHOTO_GLSL}
      float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
      // at most one star in each cell of a grid on a cube around the eye, mostly faint ones; none is smaller than a pixel, so they do not flicker
      vec3 starlight(vec3 d, float pixel) {
        vec3 a = abs(d);
        vec3 q = a.y > a.x && a.y > a.z ? vec3(d.xz / a.y, sign(d.y)) : a.x > a.z ? vec3(d.yz / a.x, 3.0 * sign(d.x)) : vec3(d.xy / a.z, 5.0 * sign(d.z));
        vec3 cell = vec3(floor(q.xy * 45.0), q.z);
        if (hash(cell) < 0.62) return vec3(0.0);
        vec2 star = (cell.xy + 0.15 + 0.7 * vec2(hash(cell + 3.1), hash(cell + 7.7))) / 45.0;
        float bright = hash(cell + 21.9);
        bright *= bright;
        bright = 0.1 + 0.9 * bright * bright * bright;
        float away = length(q.xy - star) / (max(pixel, 0.0009) * (0.6 + 0.35 * bright));
        return mix(vec3(1.0, 0.86, 0.7), vec3(0.76, 0.86, 1.0), hash(cell + 31.3)) * bright * exp(-away * away);
      }
      void main() {
        vec3 d = normalize(vDir);
        float pixel = 0.7 * length(fwidth(d));
        // below the horizon the haze colour, which is also the fog and edge colour
        vec3 c = vtSkyGradient(d, horizon, 1.0);
        float s = max(dot(d, sunDir), 0.0);
        c += sunColour * sunGlow * (0.18 * pow(s, 8.0) + 0.3 * pow(s, 90.0));
        float disc = smoothstep(0.99996, 0.99999, s) * sunDisc;
        vec3 face = vec3(1.0);
        if (stars > 0.0) {
          // the moon, a little larger than the real one, with its dark plains
          vec3 right = normalize(vec3(-sunDir.z, 0.0, sunDir.x));
          vec2 m = vec2(dot(d, right), dot(d, cross(right, sunDir))) / 0.0125;
          float r = length(m);
          disc = s > 0.0 ? 1.0 - smoothstep(1.0 - pixel / 0.0125, 1.0, r) : 0.0;
          face = vec3(0.96, 0.95, 0.9) * (1.0 - 0.45 * smoothstep(0.45, 0.75, texture2D(vtCloudTex, m * 0.11 + 0.37).r) - 0.12 * r * r);
          c += starlight(d, pixel) * stars * (1.0 - disc) * smoothstep(0.02, 0.3, d.y);
        }
        // clouds on a plane above: bright where the sun comes through, grey in the thick middle and on the side away from it
        float height = ${CLOUD_HEIGHT}.0 - cameraPosition.y;
        float above = max(height, ${CLOUD_ABOVE}.0);
        float near = 1.0 - smoothstep(${CLOUD_LEAVE}.0, ${CLOUD_GONE}.0, cameraPosition.y);
        if (vtSkyPhotoOn > 0.0) {
          // (the haze of the horizon lies before it)
          c = mix(c, texture2D(vtSkyPhoto, vtSkyPlace(d)).rgb, near * smoothstep(0.0, 0.14, d.y));
        } else if (d.y > 0.015 && near > 0.0) {
          // (also where they are lifted, the cloud before the sun is the one whose shadow lies on the camera)
          vec2 p = cameraPosition.xz + d.xz / d.y * above + sunDir.xz / sunDir.y * (height - above);
          float cover = vtCloudCover(p);
          float behind = vtCloudCover(p + sunDir.xz * 420.0);
          vec3 cloud = mix(cloudLit, cloudThick, clamp(0.35 * cover + 1.1 * (behind - 0.5 * cover), 0.0, 1.0));
          cloud += sunColour * sunGlow * 0.12 * pow(s, 12.0) * (1.0 - cover);
          // they dissolve into the haze towards the horizon
          float a = (1.0 - exp(-3.2 * cover)) * smoothstep(0.015, 0.2, d.y) * near;
          c = mix(c, cloud, a);
          disc *= 1.0 - a;
        }
        c = mix(c, face, disc);
        // dither against banding in the smooth gradient
        c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
        gl_FragColor = vec4(min(c, vec3(1.0)), 1.0);
      }`,
    side: BackSide,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  const sky = new Mesh(new SphereGeometry(1, 32, 16), material);
  sky.name = 'sky';
  sky.frustumCulled = false;
  sky.renderOrder = 1000;
  return sky;
}

/** Normal offset of the shadow lookup, in texels of the far cascade (whose texels are about shadow distance / map size). */
const NORMAL_BIAS_TEXELS = 1.5;

/** What one camera keeps from frame to frame: its eyes adapt, and the snow streaks past it. */
export class LightView {
  /** How far the eyes have adapted to the house and to a tunnel, 0 … 1. */
  indoor = 0;
  inTunnel = 0;
  readonly snow = new SnowView();
}

/** What `aim` needs to know of a view. */
export interface ViewState {
  /** Camera height above the ground under it, m (an estimate is fine). */
  heightAboveGround: number;
  /** Whether the camera is inside the house. */
  indoor: boolean;
  /** Whether the ground shows the game look (not the aerial imagery), or there is no map at all. */
  gameGround: boolean;
  /** The covered places within r of (x, z), the nearest first: no snow falls there. */
  shelters: Shelters;
  /** Whether the vehicle of this view is in a tunnel. */
  inTunnel?: boolean;
}

/** The light of the tunnels' lamps on the road: that of the walls, which are the same by day and at night (tunnel-mesh.ts). */
const TUNNEL_ROADS = [1.4, 1.36, 1.26] as const;

/** Whose light a thing gets at night besides the moon's and the headlights': the rooms' lamps, the tunnels' (vehicles), or always one of its own (what must be found). */
export type NightLamps = 'rooms' | 'vehicle' | 'marks';

export class Graphics {
  /** The level shown now (low while in a WebXR session). */
  quality: Quality;
  /** The level chosen on the desktop. */
  private chosen: Quality;
  private xr = false;
  /** Sun shadows allowed (the settings' switch); off drops them at every level. */
  private shadowsOn = true;
  /** The clouds and the haze of the levels with the atmosphere (the settings' switch); off: a clear sky. */
  private skyOn = true;
  private settings: QualitySettings;
  /** The light look shown (light-looks.ts); `apply` sets its values. */
  private look: LightLook = lightLook('sunny', false);
  private weather: LightLookName = 'sunny';
  readonly sun = new SunLight();
  private readonly sunShadow: CachedSunShadow;
  private readonly hemi = new HemisphereLight();
  /** The fill light of the look, outdoors and inside the house. */
  private readonly fill = { sky: new Color(), ground: new Color(), indoorSky: new Color(), indoorGround: new Color() };
  private readonly oldHemi = new HemisphereLight();
  private readonly oldSun = new DirectionalLight(0xffffff);
  private readonly sky: Mesh<SphereGeometry, ShaderMaterial>;
  /** The falling snow, made when it first snows. */
  private snowfall: Snowfall | undefined;
  private readonly headlights = new Headlights();
  private readonly lamps: Readonly<Record<NightLamps, LampUniforms>> = { rooms: lamp(), vehicle: lamp(), marks: lamp() };
  private readonly uniforms: WorldUniforms = {
    vtShadowTint: { value: new Vector3(...ATMOS.shadowTint) },
    vtPhotoDark: { value: new Vector2(...ATMOS.photoDark) },
    vtEdge: { value: new Vector4(0, 0, 0, 0) },
    vtEdgeWidth: { value: 0 },
    vtCloudTex: { value: cloudTexture() },
    vtClouds: { value: 1 },
    vtTime: { value: 0 },
    vtSunDir: { value: new Vector3(0, 1, 0) },
    vtCloudShade: { value: 0 },
    vtGlow: { value: new Vector3() },
    vtZenith: { value: new Vector3() },
    vtSnow: { value: 0 },
    vtDirectSun: { value: 1 },
    vtWaterLow: { value: new Vector3() },
    vtWaterHigh: { value: new Vector3() },
    vtWaterSun: { value: new Vector3() },
    ...skyMirrorUniforms(),
    ...photoUniforms(),
    ...waterMirrorUniforms(),
    ...nightUniforms(),
    ...this.headlights.uniforms,
    vtTunnelLight: { value: new Vector3() },
  };
  /** What the night's own unlit things read (the tunnels, the flakes), and the photographed surfaces for those that have them (the garages). */
  readonly night: NightUniforms & PhotoUniforms = this.uniforms;
  /** Where the sun is, and whether it shines itself: for the shade that is drawn on the ground (foot-shade.ts). */
  readonly sunlight: Pick<WorldUniforms, 'vtSunDir' | 'vtDirectSun'> = this.uniforms;
  /** Unlit materials whose own colour the night darkens. */
  private readonly dimmed = new Map<MeshBasicMaterial, Color>();
  /** The map area: centre and half-sizes, once known. */
  private square: { cx: number; cz: number; hx: number; hz: number } | undefined;
  /** The low level's fog, and where it lies on this map (none without a map). */
  private readonly oldFog = new Fog(0);
  private oldFogRange: { near: number; far: number } | undefined;
  private readonly atmosFog = new FogExp2(0, ATMOS.fogDensityHouse);
  private baseDensity = this.atmosFog.density;
  /** Meshes whose unlit material is swapped for its photo copy at medium and high. */
  private readonly swaps = new Set<{ mesh: Mesh; unlit: Material; photo: Material; other?: Material }>();
  private readonly photoOf = new Map<Material, Material>();
  /** Materials that shine by night only: lamps, and what they light. */
  private readonly glowing = new Set<MeshLambertMaterial>();
  private edgeWidth: number = ATMOS.edgeWidth;
  private readonly patched = new WeakSet<Material>();
  private readonly nightly = new WeakSet<Material>();
  private readonly snowy = new WeakSet<Material>();
  /** The snow asked for, 0 … 1; it lies only in the game look (`aim`). */
  private snow = 0;
  private wantsSurfaces = false;
  private hasSurfaces = false;
  private wantsSkyPhoto = false;
  /** What stands at the water, mirrored in it: whoever draws the scene calls its `draw` before. */
  readonly waterMirror: WaterMirror;
  private readonly skyPhotos = new Map<SkyPhoto, Texture>();
  private readonly renderer: WebGLRenderer;
  private readonly scene: Scene;

  constructor(renderer: WebGLRenderer, scene: Scene, quality: Quality) {
    this.renderer = renderer;
    this.scene = scene;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    this.sun.name = 'sun';
    this.sun.shadow = this.sunShadow = new CachedSunShadow(renderer);
    // a tiny depth bias: casters render their back faces and lit surfaces get a normal offset, so a larger one would only let light leak under thin roofs and slabs
    this.sun.shadow.bias = -0.00002;
    this.oldSun.position.set(6, 10, 4);
    this.sky = makeSky(this.uniforms);
    scene.add(this.sun, this.hemi, this.oldHemi, this.oldSun, this.sky);
    this.chosen = this.quality = quality;
    this.settings = QUALITY_SETTINGS[quality];
    this.waterMirror = new WaterMirror(renderer, scene, this.uniforms);
    this.apply();
  }

  /** Shows the photographed surfaces or not, at the qualities that have them; they are fetched when one first does. */
  setSurfaces(on: boolean): void {
    if (on === this.wantsSurfaces) return;
    this.wantsSurfaces = on;
    this.apply();
  }

  /** Shows the photographed sky or the drawn one, by day at the levels with a sky; a picture is fetched when it is first shown. */
  setSkyPhoto(on: boolean): void {
    if (on === this.wantsSkyPhoto) return;
    this.wantsSkyPhoto = on;
    this.apply();
  }

  /** Mirrors what stands at the water, at the levels with a sky, or only the sky. */
  setWaterMirror(on: boolean): void {
    this.waterMirror.wanted = on;
  }

  /** Chooses the desktop level (shown at once unless in a WebXR session). */
  setQuality(q: Quality): void {
    this.chosen = q;
    this.apply();
  }

  /** Allows or forbids the sun shadows (they still need a level that has them). */
  setShadows(on: boolean): void {
    if (on === this.shadowsOn) return;
    this.shadowsOn = on;
    this.apply();
  }

  /** For something that stands (still.ts) and was moved: its shadow follows within some frames, or at once. */
  renewShadows(atOnce = false): void {
    this.sunShadow.renew(atOnce);
  }

  /** Allows or forbids the clouds (with their shadows) and the haze of medium and high; the weather's own fog stays. */
  setSky(on: boolean): void {
    if (on === this.skyOn) return;
    this.skyOn = on;
    this.uniforms.vtClouds.value = on ? 1 : 0;
    this.apply();
  }

  /** The time that moves the water, the grass and the clouds, s: the steps of the world since the start. */
  get waterTime(): number {
    return this.uniforms.vtTime.value;
  }
  set waterTime(time: number) {
    this.uniforms.vtTime.value = time;
  }

  /** Whether a WebXR session shows the picture now (its quality caps the detail levels, graphics.ts `detailLevel`). */
  get inXr(): boolean {
    return this.xr;
  }

  /** How much snow lies on the land, 0 … 1. The aerial imagery stays as photographed: snow shows in the game look only. */
  setSnow(amount: number): void {
    this.snow = MathUtils.clamp(amount, 0, 1);
  }

  /** Whether snow lies in the picture now. */
  get snowLies(): boolean {
    return this.uniforms.vtSnow.value > 0;
  }

  /** Whether it is night. */
  get dark(): boolean {
    return !!this.look.night;
  }

  /** Shows another light look (the weather, by day or by night), at once. */
  setLook(weather: LightLookName, night = false): void {
    const look = lightLook(weather, night);
    if (this.look === look) return;
    this.look = look;
    this.weather = weather;
    for (const mat of this.glowing) mat.emissiveIntensity = Number(this.dark);
    this.apply();
  }

  /** Whether unlit terrain and roads show their photo copies: for the sun's shadows, and at night for its light. */
  private get photos(): boolean {
    return this.settings.atmosphere || !!this.look.night;
  }

  /** Entering or leaving a WebXR session: the session always gets the cheap path. */
  setXr(presenting: boolean): void {
    this.xr = presenting;
    this.apply();
  }

  /**
   * The map area (fog distances, edge fade); call once the map is loaded. A
   * large world package passes a thinner haze and a wider edge fade.
   */
  setArea(size: number, bounds: { minX: number; maxX: number; minZ: number; maxZ: number }, atmosphere: { fogDensity?: number; edgeWidth?: number } = {}): void {
    this.square = { cx: (bounds.minX + bounds.maxX) / 2, cz: (bounds.minZ + bounds.maxZ) / 2, hx: (bounds.maxX - bounds.minX) / 2, hz: (bounds.maxZ - bounds.minZ) / 2 };
    this.edgeWidth = atmosphere.edgeWidth ?? ATMOS.edgeWidth;
    // the old look: fog from 0.8 to 2.5 times the square size (at most 30 km away on a large world)
    this.oldFogRange = { near: Math.min(size * 0.8, 12000), far: Math.min(size * 2.5, 30000) };
    this.baseDensity = atmosphere.fogDensity ?? ATMOS.fogDensity;
    this.atmosFog.density = this.baseDensity;
    this.apply();
  }

  /** Terrain or road meshes under `root` (one tile, as it is loaded): the photo material, receiving shadows. */
  adoptTerrain(root: Object3D): void {
    root.traverse((c) => {
      const mesh = c as Mesh;
      if (!mesh.isMesh) return;
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      const mat = mesh.material as Material;
      if ((mat as MeshBasicMaterial).isMeshBasicMaterial) {
        let photo = this.photoOf.get(mat);
        if (!photo) {
          photo = photoMaterial(mat as MeshBasicMaterial, this.uniforms);
          this.photoOf.set(mat, photo);
        }
        const swap = { mesh, unlit: mat, photo };
        this.swaps.add(swap);
        mesh.material = this.photos ? photo : mat;
      } else this.patch(mat, 'ground');
    });
  }

  /**
   * Gives a terrain mesh taken over by `adoptTerrain` another, lit material
   * at every quality (the game look's ground), or its own again with
   * `undefined`. The other material fades at the edge like the buildings.
   */
  setTerrainMaterial(mesh: Mesh, material: Material | undefined): void {
    for (const sw of this.swaps) {
      if (sw.mesh !== mesh) continue;
      if (material) {
        this.patch(material, 'ground');
        sw.other = material;
      } else delete sw.other;
      mesh.material = material ?? (this.photos ? sw.photo : sw.unlit);
      return;
    }
  }

  /**
   * Gives a terrain mesh taken over by `adoptTerrain` an image (and colour) of
   * its own unlit look, in both its unlit and its photo material (a world
   * package's imagery layer, chosen after the tile was loaded).
   */
  setTerrainMap(mesh: Mesh, map: Texture | null, colour: number): void {
    for (const sw of this.swaps) {
      if (sw.mesh !== mesh) continue;
      for (const m of [sw.unlit, sw.photo] as (MeshBasicMaterial | MeshLambertMaterial)[]) {
        if (!m.map !== !map) m.needsUpdate = true;
        m.map = map;
        m.color.set(colour);
      }
      return;
    }
  }

  /** Building meshes under `root` (one tile): cast and receive, fade at the edge; `cast: false` for far boxes. */
  adoptBuildings(root: Object3D, opts: { cast?: boolean } = {}): void {
    this.adopt(root, { edge: true, cast: opts.cast ?? true });
    root.traverse((c) => {
      const mesh = c as Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material as Material;
      // (what has openings throws its shadow in its own way: barrier-material.ts, and leaves cut out of a picture)
      if (!mat.alphaTest && !mat.alphaToCoverage) mesh.customDepthMaterial ??= SOLID_DEPTH;
      mat.shadowSide = mesh.customDepthMaterial === SOLID_DEPTH ? DoubleSide : BackSide;
    });
  }

  /** Forgets the meshes under `root` (a tile being unloaded) and disposes the photo materials made for them. */
  release(root: Object3D): void {
    const gone = new Set<Object3D>();
    root.traverse((c) => {
      gone.add(c);
      this.glowing.delete((c as Mesh).material as MeshLambertMaterial);
    });
    for (const sw of [...this.swaps]) {
      if (!gone.has(sw.mesh)) continue;
      this.swaps.delete(sw);
      // (other tiles may still show the shared photo copy: what is disposed with this mesh is its own material)
      if (!sw.other) sw.mesh.material = sw.unlit;
      if (this.photoOf.get(sw.unlit) === sw.photo && ![...this.swaps].some((o) => o.photo === sw.photo)) {
        this.photoOf.delete(sw.unlit);
        sw.photo.dispose();
      }
    }
  }

  /**
   * Lets the opaque meshes under `root` cast and receive sun shadows (house,
   * car); `cast: false` only receives (a ground plane); `edge` also fades
   * them at the map edge. Closed solids (walls with a thickness, the car)
   * cast with their back faces, so lit faces never shadow themselves; the
   * house's roof sheets cast with both faces, since with only the underside
   * casting the sun leaked in where the roof does not meet the walls.
   * `lamps`: the light it gets at night besides the moon's and the headlights'.
   */
  adopt(root: Object3D, opts: { cast?: boolean; edge?: boolean; lamps?: NightLamps } = {}): void {
    root.traverse((c) => {
      const mesh = c as Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material as Material;
      mesh.receiveShadow = true;
      mesh.castShadow = (opts.cast ?? true) && !mat.transparent;
      const kind = (mat.userData.surface as { kind?: string } | undefined)?.kind ?? '';
      if (mesh.castShadow && kind.startsWith('roof')) mat.shadowSide = DoubleSide;
      if (kind === 'roof-top') this.snowOn(mat);
      if (opts.edge) this.patch(mat);
      else this.lightAtNight(mat, opts.lamps);
    });
  }

  /** Lets the headlights, and `lamps`, light a material that is not patched like the world's own (what takes no light stays as it is). */
  lightAtNight(mat: Material, lamps?: NightLamps): void {
    const lit = mat as { isMeshLambertMaterial?: boolean; isMeshPhongMaterial?: boolean; isMeshStandardMaterial?: boolean };
    if (this.nightly.has(mat) || !(lit.isMeshLambertMaterial || lit.isMeshPhongMaterial || lit.isMeshStandardMaterial)) return;
    this.nightly.add(mat);
    lightAtNight(mat, this.uniforms, { lamps: lamps && this.lamps[lamps] });
  }

  /** As `lightAtNight`, for all meshes under `root`. */
  lightTree(root: Object3D, lamps: NightLamps): void {
    root.traverse((c) => {
      if ((c as Mesh).isMesh) this.lightAtNight((c as Mesh).material as Material, lamps);
    });
  }

  /** Lets the night darken the colour of an unlit material (the edge of the map). */
  dimAtNight(mat: MeshBasicMaterial): void {
    this.dimmed.set(mat, mat.color.clone());
    this.dim();
  }

  /** Lets a material shine in its own `emissive` by night, and not by day (the floodlights of a landmark). */
  glowAtNight(mat: MeshLambertMaterial): void {
    if (!mat.emissive.getHex()) return;
    this.glowing.add(mat);
    mat.emissiveIntensity = Number(this.dark);
  }

  private dim(): void {
    const { x, y, z } = this.uniforms.vtUnlit.value;
    for (const [mat, day] of this.dimmed) mat.color.setRGB(day.r * x, day.g * y, day.b * z);
  }

  /** Lets a material fade into the haze at the edge of the area like the terrain and the buildings (it keeps its own lighting). */
  fadeAtEdge(mat: Material): void {
    this.patch(mat);
  }

  /** Lets the snow lie on a material that is not patched like the world's own (bridges, the player's house). */
  snowOn(mat: Material, opts: { rims?: boolean } = {}): void {
    if (this.snowy.has(mat)) return;
    this.snowy.add(mat);
    snowOn(mat, { ...opts, snow: this.uniforms.vtSnow });
    mat.needsUpdate = true;
  }

  private patch(mat: Material, mode: 'lit' | 'ground' = 'lit'): void {
    if (this.patched.has(mat)) return;
    this.patched.add(mat);
    patchWorldMaterial(mat, this.uniforms, mode);
    this.lightAtNight(mat);
  }

  /** Once per frame, for all views: the wind, the falling snow and the headlights (one place in `vehicles` for each person). `worldDt`: the step of the world, 0 while it stands still. */
  step(vehicles: readonly (HeadlightPose | undefined)[], dt: number, worldDt = dt): void {
    const { night, flakes } = this.look;
    this.uniforms.vtTime.value += worldDt;
    this.headlights.update(vehicles, night?.headlights, dt, night?.tail);
    if (flakes) this.snowfall?.step(worldDt);
  }

  /** Before `camera` is drawn: the sky follows it, the shadows reach as far as its height asks, its indoor fill adapts. */
  aim(view: LightView, camera: Camera & { far: number }, state: ViewState, dt: number, worldDt = dt): void {
    const s = this.settings;
    this.uniforms.vtSnow.value = state.gameGround ? this.snow : 0;
    if (this.sky.visible) {
      // Keep the package's visibility for aerial imagery and high flight.
      const ground = state.gameGround ? 1 - MathUtils.smoothstep(state.heightAboveGround, 30, 500) : 0;
      const haze = this.skyOn ? this.baseDensity + ground * Math.max(0, ATMOS.gameFogDensity - this.baseDensity) : 0;
      this.atmosFog.density = Math.max(this.look.atmosphere.minFogDensity, haze);
      camera.getWorldPosition(this.sky.position);
      this.sky.scale.setScalar(camera.far * 0.5);
      this.sky.updateMatrixWorld();
    }
    if (s.shadows) {
      const far = shadowDistance(s, state.heightAboveGround);
      if (this.sun.shadow.camera.far !== far) {
        this.sun.shadow.camera.far = far;
        // about one texel of the far cascade: no acne on roofs and walls, and little peter-panning near the camera
        this.sun.shadow.normalBias = (NORMAL_BIAS_TEXELS * far) / s.shadowMapSize;
      }
    }
    // eyes adapt in about half a second
    view.indoor += ((state.indoor ? 1 : 0) - view.indoor) * Math.min(1, dt * 4);
    const k = view.indoor;
    const { hemi, indoor } = this.look.atmosphere;
    this.hemi.intensity = hemi + (indoor - hemi) * k;
    this.hemi.color.lerpColors(this.fill.sky, this.fill.indoorSky, k);
    this.hemi.groundColor.lerpColors(this.fill.ground, this.fill.indoorGround, k);
    view.inTunnel += ((state.inTunnel ? 1 : 0) - view.inTunnel) * Math.min(1, dt * 6);
    const night = this.look.night;
    if (night) {
      this.lamps.rooms.light.value.fromArray(night.rooms).multiplyScalar(k);
      this.lamps.vehicle.light.value.fromArray(night.tunnels).multiplyScalar(view.inTunnel);
    }
    // (the house has walls and the light no shadows: seen from inside, none of it comes in, but it still lights the land outside)
    this.lamps.rooms.beam.value = this.lamps.rooms.street.value = 1 - k;
    this.lamps.vehicle.street.value = 1 - view.inTunnel;
    if (this.look.flakes) this.snowfall?.aim(view.snow, camera, worldDt, state.shelters);
  }

  private apply(): void {
    const q: Quality = this.xr && this.chosen !== 'lowest' ? 'low' : this.chosen;
    this.quality = q;
    const base = QUALITY_SETTINGS[q];
    const s = (this.settings = (this.shadowsOn && this.look.atmosphere.shadows) || !base.shadows ? base : { ...base, shadows: false });
    const atmos = s.atmosphere;
    this.renderer.toneMapping = atmos ? FILM : NoToneMapping;
    this.oldHemi.visible = this.oldSun.visible = !atmos;
    this.hemi.visible = this.sun.visible = this.sky.visible = atmos;
    this.showLook(atmos, q);
    const sq = this.square;
    this.uniforms.vtEdge.value.set(sq?.cx ?? 0, sq?.cz ?? 0, sq?.hx ?? 0, sq?.hz ?? 0);
    this.uniforms.vtEdgeWidth.value = atmos && sq ? this.edgeWidth : 0;
    this.uniforms.vtCloudShade.value = atmos ? CLOUD_SHADE : 0;
    this.applySurfaces(this.wantsSurfaces && base.surfaces);
    this.applySkyPhoto(this.wantsSkyPhoto && this.skyOn && atmos);
    this.waterMirror.level = q === 'medium' || q === 'high' ? q : undefined;
    for (const sw of this.swaps) sw.mesh.material = sw.other ?? (this.photos ? sw.photo : sw.unlit);
    const shadow = this.sun.shadow;
    this.sun.castShadow = s.shadows;
    if (s.shadows) {
      if (shadow.mapSize.x !== s.shadowMapSize) {
        shadow.map?.dispose();
        shadow.map = null;
        shadow.mapSize.set(s.shadowMapSize, s.shadowMapSize);
      }
      shadow.radius = s.shadowRadius;
      shadow.camera.far = s.shadowNear;
      shadow.normalBias = (NORMAL_BIAS_TEXELS * s.shadowNear) / s.shadowMapSize;
    } else this.sunShadow.free();
  }

  private applySurfaces(on: boolean): void {
    this.uniforms.vtPhotoOn.value = on && this.hasSurfaces ? 1 : 0;
    if (!on || this.hasSurfaces) return;
    void photoTextures().then((t) => {
      if (!t || this.hasSurfaces) return;
      this.hasSurfaces = true;
      this.uniforms.vtPhoto.value = t.surfaces;
      this.uniforms.vtWear.value = t.wear;
      this.apply();
    });
  }

  private applySkyPhoto(on: boolean): void {
    const u = this.uniforms;
    const look = on && !this.look.night && this.weather in SKY_PHOTOS ? (this.weather as SkyPhoto) : undefined;
    const picture = look && this.skyPhotos.get(look);
    u.vtSkyPhotoOn.value = picture ? 1 : 0;
    if (picture) u.vtSkyPhoto.value = picture;
    u.vtSkySun.value.set(u.vtSunDir.value.x, u.vtSunDir.value.z).normalize();
    if (!look || picture) return;
    void skyPhoto(look).then((t) => {
      if (!t || this.skyPhotos.has(look)) return;
      this.skyPhotos.set(look, t);
      this.apply();
    });
  }

  /** Sets every light, colour and distance of the light look. */
  private showLook(atmos: boolean, q: Quality): void {
    const { flat, atmosphere: a, mirror, water, flakes, night } = this.look;
    this.oldHemi.color.set(flat.hemiSky);
    this.oldHemi.groundColor.set(flat.hemiGround);
    this.oldHemi.intensity = flat.hemi;
    this.oldSun.intensity = flat.sun;
    const d = sunDirection(a.sunAzimuth, a.sunElevation);
    this.uniforms.vtSunDir.value.set(d.x, d.y, d.z);
    this.sun.position.copy(this.uniforms.vtSunDir.value);
    this.sun.color.set(a.sunColour);
    this.sun.intensity = a.sun;
    this.fill.sky.set(a.hemiSky);
    this.fill.ground.set(a.hemiGround);
    this.fill.indoorSky.set(a.indoorSky);
    this.fill.indoorGround.set(a.indoorGround);

    this.scene.background = new Color(atmos ? a.horizon : flat.sky);
    this.atmosFog.color.set(a.horizon);
    this.oldFog.color.set(flat.sky);
    // the lowest level's fog hides the edge of the terrain it loads (LOWEST_VIEW)
    const range = q === 'lowest' && this.oldFogRange ? { near: LOWEST_VIEW * 0.3, far: LOWEST_VIEW * 0.92 } : this.oldFogRange;
    if (range) {
      this.oldFog.near = Math.min(range.near, flat.fogNear);
      this.oldFog.far = Math.min(range.far, flat.fogFar);
    }
    this.scene.fog = atmos ? this.atmosFog : range ? this.oldFog : null;

    const sky = this.sky.material.uniforms;
    const sun = srgb(a.sunColour);
    sky.horizon!.value.copy(srgb(a.horizon));
    sky.sunColour!.value.copy(sun);
    sky.sunGlow!.value = a.sunGlow;
    sky.sunDisc!.value = a.sunDisc;
    sky.stars!.value = night?.stars ?? 0;
    sky.cloudLit!.value.set(...a.cloudLit);
    sky.cloudThick!.value.set(...a.cloudThick);

    const u = this.uniforms;
    // (low and lowest have one sky colour, which is also their fog)
    u.vtZenith.value.copy(srgb(atmos ? a.zenith : flat.sky));
    u.vtGlow.value.copy(sun).multiplyScalar(0.18 * a.sunGlow);
    u.vtDirectSun.value = a.shadows ? 1 : 0;
    u.vtMirrorLow.value.set(...mirror.low);
    u.vtMirrorHigh.value.set(...mirror.high);
    u.vtMirrorCloud.value.set(...mirror.cloud);
    u.vtMirrorLand.value.set(...mirror.land);
    u.vtWaterLow.value.set(...water.low);
    u.vtWaterHigh.value.set(...water.high);
    u.vtWaterSun.value.set(...water.sun);
    u.vtUnlit.value.set(...(night?.unlit ?? [1, 1, 1]));
    u.vtStreetLight.value.set(...(night?.street ?? [0, 0, 0]));
    u.vtWindowLight.value.set(...(night?.windows ?? [0, 0, 0]));
    u.vtTunnelLight.value.set(...TUNNEL_ROADS);
    this.dim();
    this.lamps.marks.light.value.set(...(night?.marks ?? [0, 0, 0]));
    if (!night) for (const { light } of [this.lamps.rooms, this.lamps.vehicle]) light.value.set(0, 0, 0);

    if (flakes && !this.snowfall) this.scene.add((this.snowfall = new Snowfall(this.uniforms)).mesh);
    this.snowfall?.show(flakes, q);
  }
}
