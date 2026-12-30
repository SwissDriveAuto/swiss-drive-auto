/**
 * What streets, pavements, lawns, walls and roofs are made of close up: photographs of real surfaces, and the wear of
 * the roads (tools/textures/, their authors in CREDITS.md). The shaders of the world keep their own colours and take
 * from here only what a photograph has more: how bright each stone is, how it turns towards the light, and how its tint
 * differs.
 *
 * - **Two textures for all materials:** `vtPhoto` with a layer for each surface, `vtWear` with a panel of road wear in
 *   each layer. A material asks for them with `photoUniforms()` and reads them with `vtPhotoAt`; `Graphics` gives every
 *   material of the world its own values.
 * - **Optional:** the files are fetched once per page, when a game first shows a quality with them (`QUALITY_SETTINGS`).
 *   Until they are there, and without them, `vtPhotoOn` is 0 and the shaders draw their own patterns.
 */
import { DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RepeatWrapping, RGBAFormat, UnsignedByteType } from 'three';

/** The surfaces: the side of the square that the picture shows, m. Their order is that of the layers. */
export const PHOTO_SURFACES = {
  asphalt: 2,
  slabs: 1.8,
  setts: 1.5,
  gravel: 3,
  grass: 2,
  plaster: 2,
  tiles: 2.6,
  pantiles: 4,
  brick: 3,
  stains: 3,
} as const;
export type PhotoSurface = keyof typeof PHOTO_SURFACES;
const NAMES = Object.keys(PHOTO_SURFACES) as PhotoSurface[];

/** The side of a surface, px. */
export const SURFACE_SIZE = 512;
/** The panels of road wear: how many, their size, px, and what they show, m. */
export const WEAR = { panels: 4, width: 512, height: 1024, across: 8, along: 16 } as const;

/** A texture of layers that repeats, with small copies for the distance. */
function layers(data: Uint8Array<ArrayBuffer>, width: number, height: number, depth: number, anisotropy = 1): DataArrayTexture {
  const t = new DataArrayTexture(data, width, height, depth);
  t.format = RGBAFormat;
  t.type = UnsignedByteType;
  t.colorSpace = NoColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = width > 1 ? LinearMipmapLinearFilter : LinearFilter;
  t.generateMipmaps = width > 1;
  t.anisotropy = anisotropy;
  t.needsUpdate = true;
  return t;
}

/** Even surfaces of one pixel, and roads without wear: what stands in until the pictures are there. */
const even = (depth: number, pixel: readonly number[]): DataArrayTexture => layers(new Uint8Array(Array.from({ length: depth }, () => pixel).flat()), 1, 1, depth);
const NO_SURFACES = even(NAMES.length, [128, 128, 128, 128]);
const NO_WEAR = even(WEAR.panels, [0, 128, 0, 255]);

export interface PhotoUniforms {
  vtPhoto: { value: DataArrayTexture };
  vtWear: { value: DataArrayTexture };
  /** 1 while the pictures are shown, else 0. */
  vtPhotoOn: { value: number };
}

/** The values of a material that no game has taken over: no pictures. */
export const photoUniforms = (): PhotoUniforms => ({ vtPhoto: { value: NO_SURFACES }, vtWear: { value: NO_WEAR }, vtPhotoOn: { value: 0 } });

/** The layer of a surface, as a number in a shader. */
export const photoLayer = (name: PhotoSurface): string => NAMES.indexOf(name).toFixed(1);
/** How often a surface repeats in a metre, as a number in a shader. */
export const photoScale = (name: PhotoSurface): string => (1 / PHOTO_SURFACES[name]).toFixed(5);

/** `vtPhotoAt(layer, uv)`: brightness (1: the mean), slope along u and along v, tint (0.5: the mean). Put it after `#include <common>`. */
export const PHOTO_GLSL = /* glsl */ `
uniform sampler2DArray vtPhoto;
uniform float vtPhotoOn;
vec4 vtPhotoAt(float layer, vec2 uv) {
  if (vtPhotoOn < 0.5) return vec4(1.0, 0.0, 0.0, 0.5);
  vec4 t = texture(vtPhoto, vec3(uv, layer));
  return vec4(2.0 * t.r, 2.0 * t.gb - 1.0, t.a);
}`;

/** Puts the grey pictures beside each other in `from` (RGBA, `columns` × `rows` of `width` × `height` px) into the channels of one layer of `to`. */
export function gather(from: Uint8ClampedArray | Uint8Array, columns: number, rows: number, width: number, height: number, to: Uint8Array, layer: number): void {
  const start = layer * width * height * 4;
  for (let k = 0; k < columns * rows; k++) {
    const left = (k % columns) * width;
    const top = Math.floor(k / columns) * height;
    for (let y = 0; y < height; y++) {
      let read = ((top + y) * columns * width + left) * 4;
      let write = start + y * width * 4 + k;
      for (let x = 0; x < width; x++, read += 4, write += 4) to[write] = from[read]!;
    }
  }
}

/** The pixels of a picture file. */
async function pixels(url: string, width: number, height: number): Promise<Uint8ClampedArray> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const image = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  try {
    if (image.width !== width || image.height !== height) throw new Error(`${url}: ${image.width} × ${image.height} px, not ${width} × ${height}`);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    // (read once and never drawn: it need not go to the graphics card)
    const g = canvas.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(image, 0, 0);
    return g.getImageData(0, 0, width, height).data;
  } finally {
    image.close();
  }
}

export interface PhotoTextures {
  surfaces: DataArrayTexture;
  wear: DataArrayTexture;
}

async function load(folder: string, anisotropy: number): Promise<PhotoTextures> {
  const n = SURFACE_SIZE;
  const surfaces = new Uint8Array(n * n * 4 * NAMES.length);
  const wear = new Uint8Array(WEAR.width * WEAR.height * 4 * WEAR.panels).fill(255);
  await Promise.all([
    ...NAMES.map(async (name, i) => gather(await pixels(`${folder}${name}.jpg`, 2 * n, 2 * n), 2, 2, n, n, surfaces, i)),
    pixels(`${folder}road-wear.jpg`, 3 * WEAR.width, WEAR.panels * WEAR.height).then((all) => {
      const one = 3 * WEAR.width * WEAR.height * 4;
      for (let i = 0; i < WEAR.panels; i++) gather(all.subarray(i * one, (i + 1) * one), 3, 1, WEAR.width, WEAR.height, wear, i);
    }),
  ]);
  return { surfaces: layers(surfaces, n, n, NAMES.length, anisotropy), wear: layers(wear, WEAR.width, WEAR.height, WEAR.panels, anisotropy) };
}

let loading: Promise<PhotoTextures | undefined> | undefined;

/** The pictures, fetched at the first call; undefined when they cannot be had (a host without the files): the game then goes on without. */
export function photoTextures(folder = './textures/', anisotropy = 4): Promise<PhotoTextures | undefined> {
  return (loading ??= load(folder, anisotropy).catch((e: unknown) => {
    console.info(`no surfaces from photographs: ${e instanceof Error ? e.message : String(e)}`);
    return undefined;
  }));
}
