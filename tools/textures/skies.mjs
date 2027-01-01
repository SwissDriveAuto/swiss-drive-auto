/**
 * Makes viewer/public/textures/sky-<look>.jpg: the sky of a sunny day and of an evening, from panoramas of Poly Haven
 * (CC0; authors and links in CREDITS.md). Download the Radiance file (`.hdr`, 8k) of each to one folder first:
 *
 *   https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/8k/kloofendal_48d_partly_cloudy_puresky_8k.hdr
 *
 *   node tools/textures/skies.mjs <folder> [look …]
 *
 * The picture is a disc: the zenith in the middle, the horizon on its rim, the sun to the right (viewer/src/sky-photo.ts
 * turns it to where the sun of the game stands). It is finer towards the rim, where one looks while driving. It holds
 * display colours: exposed so that lit clouds are nearly white, with the film curve and the colours of the game.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import jpeg from 'jpeg-js';
import { SKY_RIM } from '../../viewer/src/sky-photo.ts';

/**
 * `exposure`: × the light of the panorama; `gain`: × its red, green and blue; `saturation`: 1 as it is, and `pale`: the
 * share of it that the brightest lights lose, as on film; `sun`: how high the sun of the game stands, degrees (the
 * picture is bent a little so that its own sun is there); `quality`: of the JPEG.
 */
export const SKIES = {
  day: { id: 'kloofendal_48d_partly_cloudy_puresky', exposure: 0.92, gain: [0.92, 1.05, 1.0], saturation: 0.9, pale: 0, sun: 48, quality: 84 },
  evening: { id: 'kloppenheim_06_puresky', exposure: 0.235, gain: [1.55, 0.96, 0.78], saturation: 1.35, pale: 0.55, sun: 17, quality: 84 },
};
const SIDE = 2048;

/** A Radiance picture as linear light: rows of RGB from the zenith down. */
export function readHdr(bytes) {
  let at = 0;
  const line = () => {
    const from = at;
    while (bytes[at] !== 10) at++;
    return bytes.toString('latin1', from, at++);
  };
  while (line() !== '');
  const [, h, w] = /^-Y (\d+) \+X (\d+)$/.exec(line()) ?? [];
  if (!w) throw new Error('not a Radiance picture from the top left');
  const [width, height] = [Number(w), Number(h)];
  const rgb = new Float32Array(width * height * 3);
  const row = new Uint8Array(width * 4);
  for (let y = 0; y < height; y++) {
    if (bytes[at] !== 2 || bytes[at + 1] !== 2 || (bytes[at + 2] << 8) + bytes[at + 3] !== width) throw new Error('not run-length encoded');
    at += 4;
    for (let c = 0; c < 4; c++)
      for (let x = 0; x < width; ) {
        const n = bytes[at++];
        if (n > 128) {
          row.fill(bytes[at++], c * width + x, c * width + x + n - 128);
          x += n - 128;
        } else {
          row.set(bytes.subarray(at, at + n), c * width + x);
          at += n;
          x += n;
        }
      }
    for (let x = 0; x < width; x++) {
      const e = row[3 * width + x];
      const f = e ? 2 ** (e - 136) : 0;
      for (let c = 0; c < 3; c++) rgb[(y * width + x) * 3 + c] = (row[c * width + x] + 0.5) * f;
    }
  }
  return { width, height, rgb };
}

/** The middle of the brightest light: how far around, and how high over the horizon, radians. */
export function sunOf({ width, height, rgb }) {
  let most = 0;
  for (let i = 0; i < rgb.length; i += 3) most = Math.max(most, rgb[i] + rgb[i + 1] + rgb[i + 2]);
  let [x, y, z] = [0, 0, 0];
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const o = (j * width + i) * 3;
      const light = rgb[o] + rgb[o + 1] + rgb[o + 2];
      if (light < 0.5 * most) continue;
      const [around, up] = [((i + 0.5) / width) * 2 * Math.PI, (0.5 - (j + 0.5) / height) * Math.PI];
      const by = light * Math.cos(up);
      x += by * Math.cos(up) * Math.cos(around);
      z += by * Math.cos(up) * Math.sin(around);
      y += by * Math.sin(up);
    }
  return { around: Math.atan2(z, x), up: Math.atan2(y, Math.hypot(x, z)), most };
}

const curve = (x) => (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
const display = (x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);

/** The disc of a panorama, RGBA. */
export function discOf(sky, { exposure, gain, saturation, pale = 0, sun }, side = SIDE) {
  const { width, height, rgb } = sky;
  const from = sunOf(sky);
  const wanted = (sun * Math.PI) / 180;
  const data = Buffer.alloc(side * side * 4, 255);
  const light = (around, up, out) => {
    const x = ((around / (2 * Math.PI)) % 1) * width - 0.5 + 2 * width;
    const y = Math.max(0, Math.min(height - 1.001, (0.5 - up / Math.PI) * height - 0.5));
    const [ix, iy] = [Math.floor(x), Math.floor(y)];
    const [tx, ty] = [x - ix, y - iy];
    for (const [i, j, by] of [[ix, iy, (1 - tx) * (1 - ty)], [ix + 1, iy, tx * (1 - ty)], [ix, iy + 1, (1 - tx) * ty], [ix + 1, iy + 1, tx * ty]]) {
      const o = (j * width + (i % width)) * 3;
      // (the sun itself is far brighter than all: held back, or its pixels would be specks)
      for (let c = 0; c < 3; c++) out[c] += by * Math.min(rgb[o + c], 60);
    }
  };
  const SAMPLES = 3;
  for (let py = 0; py < side; py++)
    for (let px = 0; px < side; px++) {
      const sum = [0, 0, 0];
      for (let s = 0; s < SAMPLES * SAMPLES; s++) {
        const u = ((px + ((s % SAMPLES) + 0.5) / SAMPLES) / side) * 2 - 1;
        const v = ((py + (Math.floor(s / SAMPLES) + 0.5) / SAMPLES) / side) * 2 - 1;
        const r = Math.min(1, Math.hypot(u, v));
        const around = Math.atan2(v, u);
        let up = (Math.PI / 2) * (1 - r ** (1 / SKY_RIM));
        // bent up or down towards the sun, not at the horizon and not at the zenith
        const near = Math.max(0, Math.cos(around)) ** 2;
        const bend = up < wanted ? up / wanted : (Math.PI / 2 - up) / (Math.PI / 2 - wanted);
        up += (from.up - wanted) * near * bend;
        light(from.around + around, Math.max(0, up), sum);
      }
      const c = sum.map((v, i) => Math.max(0, (v / (SAMPLES * SAMPLES)) * exposure * gain[i]));
      const grey = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
      const o = (py * side + px) * 4;
      const bright = Math.min(1, Math.max(0, (grey - 0.35) / 1.4));
      const rich = saturation * (1 - pale * bright * bright * (3 - 2 * bright));
      for (let i = 0; i < 3; i++) data[o + i] = Math.round(255 * Math.min(1, display(Math.min(1, curve(Math.max(0, grey + (c[i] - grey) * rich))))));
    }
  return data;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [folder, ...looks] = process.argv.slice(2);
  if (!folder) throw new Error('usage: node tools/textures/skies.mjs <folder with the downloads> [look …]');
  const out = fileURLToPath(new URL('../../viewer/public/textures/', import.meta.url));
  mkdirSync(out, { recursive: true });
  for (const look of looks.length ? looks : Object.keys(SKIES)) {
    const sky = readHdr(readFileSync(join(folder, `${SKIES[look].id}_8k.hdr`)));
    const sun = sunOf(sky);
    console.log(`${look}: its sun stands ${((sun.up * 180) / Math.PI).toFixed(1)}° high`);
    const picture = jpeg.encode({ width: SIDE, height: SIDE, data: discOf(sky, SKIES[look]) }, SKIES[look].quality).data;
    writeFileSync(join(out, `sky-${look}.jpg`), picture);
    console.log(`  sky-${look}.jpg  ${SIDE} × ${SIDE} px, ${Math.round(picture.length / 1024)} kB`);
  }
}
