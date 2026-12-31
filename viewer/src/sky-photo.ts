/**
 * A photographed sky for a sunny day and for an evening (tools/textures/skies.mjs, authors in CREDITS.md): real clouds
 * on the sky dome (lighting.ts), and the same ones in window panes, car paint and water (sky-mirror.ts).
 *
 * - **The picture** is a disc: the zenith in its middle, the horizon on its rim, the sun to the right. The shaders turn
 *   it to where the sun of the light look stands. Towards the rim it is finer, because one mostly looks there.
 * - **Near the horizon** the dome's own colours take over, which are also those of the haze, so nothing changes where
 *   the land ends.
 * - **Optional:** a file is fetched when its look is first shown. Until it is there, and without it, `vtSkyPhotoOn` is 0
 *   and the dome draws its own clouds. By night and in falling snow it always does.
 */
import { DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, Texture, Vector2 } from 'three';

/** How far from the middle a height over the horizon lies: (angle from the zenith / 90°) to this power. */
export const SKY_RIM = 1.5;

/** The light looks (light-looks.ts) that have a photograph, by day only. */
export const SKY_PHOTOS = { sunny: 'sky-day', evening: 'sky-evening' } as const;
export type SkyPhoto = keyof typeof SKY_PHOTOS;

const NONE = new DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
NONE.needsUpdate = true;

export interface SkyPhotoUniforms {
  vtSkyPhoto: { value: Texture };
  /** 1 while the photograph is shown, else 0. */
  vtSkyPhotoOn: { value: number };
  /** The way to the sun in plan (x east, z south). */
  vtSkySun: { value: Vector2 };
}

/** The values of a material that no game has taken over: no photograph. */
export const skyPhotoUniforms = (): SkyPhotoUniforms => ({ vtSkyPhoto: { value: NONE }, vtSkyPhotoOn: { value: 0 }, vtSkySun: { value: new Vector2(1, 0) } });

/** `vtSkyPlace(d)`: where the sky in direction `d` is in the photograph; below the horizon, its rim. */
export const SKY_PHOTO_GLSL = /* glsl */ `
uniform sampler2D vtSkyPhoto;
uniform float vtSkyPhotoOn;
uniform vec2 vtSkySun;
vec2 vtSkyPlace(vec3 d) {
  float r = pow(acos(clamp(d.y, 0.0, 1.0)) * 0.636620, ${SKY_RIM.toFixed(2)});
  vec2 h = d.xz / max(length(d.xz), 1e-5);
  return 0.5 + 0.4985 * r * vec2(dot(h, vtSkySun), h.y * vtSkySun.x - h.x * vtSkySun.y);
}`;

/** The same place in numbers: `d` a unit vector, `sun` a unit vector in plan. */
export function skyPlace([x, y, z]: readonly [number, number, number], [sx, sz]: readonly [number, number]): [number, number] {
  const r = ((Math.acos(Math.min(1, Math.max(0, y))) * 2) / Math.PI) ** SKY_RIM;
  const l = Math.max(Math.hypot(x, z), 1e-5);
  const [hx, hz] = [x / l, z / l];
  return [0.5 + 0.4985 * r * (hx * sx + hz * sz), 0.5 + 0.4985 * r * (hz * sx - hx * sz)];
}

async function load(url: string, anisotropy: number): Promise<Texture> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const image = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const t = new Texture(image);
  t.flipY = false;
  // (display colours, as the dome writes them)
  t.colorSpace = NoColorSpace;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

const loading = new Map<SkyPhoto, Promise<Texture | undefined>>();

/** The photograph of a light look, fetched at the first call; undefined when it cannot be had (a host without the files): the dome then keeps its own clouds. */
export function skyPhoto(look: SkyPhoto, folder = './textures/', anisotropy = 4): Promise<Texture | undefined> {
  let t = loading.get(look);
  if (!t) {
    t = load(`${folder}${SKY_PHOTOS[look]}.jpg`, anisotropy).catch((e: unknown) => {
      console.info(`no photographed sky: ${e instanceof Error ? e.message : String(e)}`);
      return undefined;
    });
    loading.set(look, t);
  }
  return t;
}
