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
 * - **Indoors:** the hemisphere fill rises while the camera is inside the
 *   house, like eyes adapting, so rooms the sun does not reach stay readable.
 *
 * In a WebXR session the level is forced to low (spec §4: no real-time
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
  MeshLambertMaterial,
  NeutralToneMapping,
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
import { LOWEST_VIEW, QUALITY_SETTINGS, shadowDistance, sunDirection, type Quality, type QualitySettings } from './graphics.ts';

/**
 * The sun: bearing and height above the horizon, degrees. Read from the
 * aerial imagery (top-down views, north up): tree and building shadows point
 * north-west (bearing about 310°), about as long as the objects are high or
 * a little shorter, i.e. a summer late-morning sun in the south-east.
 */
export const SUN_AZIMUTH_DEG = 130;
export const SUN_ELEVATION_DEG = 48;

/** The old look (quality low), unchanged: a flat sky colour, a bright hemisphere and a weak directional light. */
const OLD = { sky: 0xbfd6ea, hemiSky: 0xffffff, hemiGround: 0xc9c1b2, hemi: 2.4, sun: 1.0 } as const;

/** The atmospheric look (medium, high). Sky colours are sRGB display values. */
const ATMOS = {
  zenith: 0x5f93d6,
  horizon: 0xc6d7e6,
  sunColour: 0xfff1df,
  sun: 3.1,
  hemiSky: 0xbcd3ec,
  hemiGround: 0xb9ad96,
  hemi: 1.5,
  /** Inside the house the hemisphere becomes the old look's bright one (rooms the sun does not reach stay as readable as before). */
  indoorSky: OLD.hemiSky,
  indoorGround: OLD.hemiGround,
  indoor: 2.6,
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

const HEMI = {
  sky: new Color(ATMOS.hemiSky),
  ground: new Color(ATMOS.hemiGround),
  indoorSky: new Color(ATMOS.indoorSky),
  indoorGround: new Color(ATMOS.indoorGround),
};

/** Uniforms shared by every patched material (one update reaches all of them). */
interface WorldUniforms {
  vtShadowTint: { value: Vector3 };
  vtPhotoDark: { value: Vector2 };
  /** (centre x, centre z, half-size in x, half-size in z) of the area. */
  vtEdge: { value: Vector4 };
  /** Width of the edge fade, m; 0 turns it off. */
  vtEdgeWidth: { value: number };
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
      .replace('#include <common>', '#include <common>\nvarying vec2 vtWorldXZ;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvtWorldXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
    let fragment = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vtWorldXZ;\nuniform vec4 vtEdge;\nuniform float vtEdgeWidth;')
      .replace(
        '#include <fog_fragment>',
        `#include <fog_fragment>
#ifdef USE_FOG
  if (vtEdgeWidth > 0.0) {
    vec2 vtD = abs(vtWorldXZ - vtEdge.xy) - vtEdge.zw;
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, smoothstep(-vtEdgeWidth, 0.0, max(vtD.x, vtD.y)));
  }
#endif`,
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
  return m;
}

const srgb = (hex: number): Vector3 => {
  const c = new Color(hex);
  const v = { r: 0, g: 0, b: 0 };
  c.getRGB(v, SRGBColorSpace);
  return new Vector3(v.r, v.g, v.b);
};

/** A sky dome around the camera: a gradient from the horizon haze to the zenith, a glow and a disc around the sun (display colours, no tone mapping). */
function makeSky(sun: Vector3): Mesh {
  const material = new ShaderMaterial({
    uniforms: {
      zenith: { value: srgb(ATMOS.zenith) },
      horizon: { value: srgb(ATMOS.horizon) },
      sunColour: { value: srgb(ATMOS.sunColour) },
      sunDir: { value: sun.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 zenith;
      uniform vec3 horizon;
      uniform vec3 sunColour;
      uniform vec3 sunDir;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        // below the horizon the haze colour, which is also the fog and edge colour
        vec3 c = mix(horizon, zenith, pow(max(d.y, 0.0), 0.5));
        float s = max(dot(d, sunDir), 0.0);
        c += sunColour * (0.18 * pow(s, 8.0) + 0.3 * pow(s, 90.0));
        c = mix(c, vec3(1.0), smoothstep(0.99996, 0.99999, s));
        // dither against banding in the smooth gradient
        c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
        gl_FragColor = vec4(min(c, vec3(1.0)), 1.0);
      }`,
    side: BackSide,
    depthTest: false,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  const sky = new Mesh(new SphereGeometry(1, 32, 16), material);
  sky.name = 'sky';
  sky.frustumCulled = false;
  sky.renderOrder = -1000;
  return sky;
}

/** Normal offset of the shadow lookup, in texels of the far cascade (whose texels are about shadow distance / map size). */
const NORMAL_BIAS_TEXELS = 1.5;

/** What `update` needs to know each frame. */
export interface FrameState {
  /** Camera height above the ground under it, m (an estimate is fine). */
  heightAboveGround: number;
  /** Whether the camera is inside the house. */
  indoor: boolean;
  gameGround: boolean;
}

export class Graphics {
  /** The level shown now (low while in a WebXR session). */
  quality: Quality;
  /** The level chosen on the desktop. */
  private chosen: Quality;
  private xr = false;
  /** Sun shadows allowed (the settings' switch); off drops them at every level. */
  private shadowsOn = true;
  private settings: QualitySettings;
  readonly sun = new SunLight(ATMOS.sunColour, ATMOS.sun);
  private readonly hemi = new HemisphereLight(ATMOS.hemiSky, ATMOS.hemiGround, ATMOS.hemi);
  private readonly oldHemi = new HemisphereLight(OLD.hemiSky, OLD.hemiGround, OLD.hemi);
  private readonly oldSun = new DirectionalLight(0xffffff, OLD.sun);
  private readonly sky: Mesh;
  private readonly uniforms: WorldUniforms = {
    vtShadowTint: { value: new Vector3(...ATMOS.shadowTint) },
    vtPhotoDark: { value: new Vector2(...ATMOS.photoDark) },
    vtEdge: { value: new Vector4(0, 0, 0, 0) },
    vtEdgeWidth: { value: 0 },
  };
  /** The map area: centre and half-sizes, once known. */
  private square: { cx: number; cz: number; hx: number; hz: number } | undefined;
  private oldFog: Fog | undefined;
  /** The lowest level's fog: it hides the edge of the terrain it loads (LOWEST_VIEW). */
  private readonly lowestFog = new Fog(OLD.sky, LOWEST_VIEW * 0.3, LOWEST_VIEW * 0.92);
  private atmosFog = new FogExp2(ATMOS.horizon, ATMOS.fogDensityHouse);
  private baseDensity = this.atmosFog.density;
  /** Meshes whose unlit material is swapped for its photo copy at medium and high. */
  private readonly swaps = new Set<{ mesh: Mesh; unlit: Material; photo: Material; other?: Material }>();
  private readonly photoOf = new Map<Material, Material>();
  private edgeWidth: number = ATMOS.edgeWidth;
  private readonly patched = new WeakSet<Material>();
  private indoor = 0;
  private readonly renderer: WebGLRenderer;
  private readonly scene: Scene;

  constructor(renderer: WebGLRenderer, scene: Scene, quality: Quality) {
    this.renderer = renderer;
    this.scene = scene;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    const d = sunDirection(SUN_AZIMUTH_DEG, SUN_ELEVATION_DEG);
    const dir = new Vector3(d.x, d.y, d.z);
    this.sun.name = 'sun';
    this.sun.position.copy(dir);
    // a tiny depth bias: casters render their back faces and lit surfaces get a normal offset, so a larger one would only let light leak under thin roofs and slabs
    this.sun.shadow.bias = -0.00002;
    this.oldSun.position.set(6, 10, 4);
    this.sky = makeSky(dir);
    scene.add(this.sun, this.hemi, this.oldHemi, this.oldSun, this.sky);
    this.chosen = this.quality = quality;
    this.settings = QUALITY_SETTINGS[quality];
    this.apply();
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
    this.oldFog = new Fog(OLD.sky, Math.min(size * 0.8, 12000), Math.min(size * 2.5, 30000));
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
        mesh.material = this.settings.atmosphere ? photo : mat;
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
      mesh.material = material ?? (this.settings.atmosphere ? sw.photo : sw.unlit);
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
    // overrides adopt's two-sided casting: the walls are double-sided: let only the faces turned away from the sun cast, so lit walls and roofs never shadow themselves (acne)
    root.traverse((c) => {
      if ((c as Mesh).isMesh) ((c as Mesh).material as Material).shadowSide = BackSide;
    });
  }

  /** Forgets the meshes under `root` (a tile being unloaded) and disposes the photo materials made for them. */
  release(root: Object3D): void {
    const gone = new Set<Object3D>();
    root.traverse((c) => gone.add(c));
    for (const sw of [...this.swaps]) {
      if (!gone.has(sw.mesh)) continue;
      this.swaps.delete(sw);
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
   */
  adopt(root: Object3D, opts: { cast?: boolean; edge?: boolean } = {}): void {
    root.traverse((c) => {
      const mesh = c as Mesh;
      if (!mesh.isMesh) return;
      const mat = mesh.material as Material;
      mesh.receiveShadow = true;
      mesh.castShadow = (opts.cast ?? true) && !mat.transparent;
      const kind = (mat.userData.surface as { kind?: string } | undefined)?.kind ?? '';
      if (mesh.castShadow && kind.startsWith('roof')) mat.shadowSide = DoubleSide;
      if (opts.edge) this.patch(mat);
    });
  }

  /** Lets a material fade into the haze at the edge of the area like the terrain and the buildings (it keeps its own lighting). */
  fadeAtEdge(mat: Material): void {
    this.patch(mat);
  }

  private patch(mat: Material, mode: 'lit' | 'ground' = 'lit'): void {
    if (this.patched.has(mat)) return;
    this.patched.add(mat);
    patchWorldMaterial(mat, this.uniforms, mode);
  }

  /** Per frame: the sky follows the camera, the shadows reach as far as the height asks, the indoor fill adapts. */
  update(camera: Camera & { far: number }, state: FrameState, dt: number): void {
    const s = this.settings;
    if (this.sky.visible) {
      // Keep the package's visibility for aerial imagery and high flight.
      const ground = state.gameGround ? 1 - MathUtils.smoothstep(state.heightAboveGround, 30, 500) : 0;
      this.atmosFog.density = this.baseDensity + ground * Math.max(0, ATMOS.gameFogDensity - this.baseDensity);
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
    this.indoor += ((state.indoor ? 1 : 0) - this.indoor) * Math.min(1, dt * 4);
    const k = this.indoor;
    this.hemi.intensity = ATMOS.hemi + (ATMOS.indoor - ATMOS.hemi) * k;
    this.hemi.color.lerpColors(HEMI.sky, HEMI.indoorSky, k);
    this.hemi.groundColor.lerpColors(HEMI.ground, HEMI.indoorGround, k);
  }

  private apply(): void {
    const q: Quality = this.xr && this.chosen !== 'lowest' ? 'low' : this.chosen;
    this.quality = q;
    const base = QUALITY_SETTINGS[q];
    const s = (this.settings = this.shadowsOn || !base.shadows ? base : { ...base, shadows: false });
    const atmos = s.atmosphere;
    this.renderer.toneMapping = atmos ? NeutralToneMapping : NoToneMapping;
    this.oldHemi.visible = this.oldSun.visible = !atmos;
    this.hemi.visible = this.sun.visible = this.sky.visible = atmos;
    this.scene.background = atmos ? new Color(ATMOS.horizon) : new Color(OLD.sky);
    this.scene.fog = atmos ? this.atmosFog : q === 'lowest' && this.oldFog ? this.lowestFog : (this.oldFog ?? null);
    const sq = this.square;
    this.uniforms.vtEdge.value.set(sq?.cx ?? 0, sq?.cz ?? 0, sq?.hx ?? 0, sq?.hz ?? 0);
    this.uniforms.vtEdgeWidth.value = atmos && sq ? this.edgeWidth : 0;
    for (const sw of this.swaps) sw.mesh.material = sw.other ?? (atmos ? sw.photo : sw.unlit);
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
    }
  }
}
