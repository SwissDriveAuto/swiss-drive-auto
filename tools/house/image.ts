/**
 * Makes the images of furniture small: reads a JPEG or a PNG, reduces it, and writes a JPEG, or a PNG when parts of it
 * are see-through. Plain TypeScript on what the project has (jpeg-js, fflate), so the same image gives the same bytes on
 * every computer. Writing it anew also drops what a camera hides in a photo (place, time).
 */
import { zlibSync } from 'fflate';
import { crc32 } from 'node:zlib';
import jpeg from 'jpeg-js';
import { inflateAtMost } from '../lib/zip.ts';
import { imageHeader } from '../object/image-size.ts';

export const IMAGE_LIMITS = { bytes: 32 * 1024 * 1024, pixels: 40_000_000, side: 512 } as const;

export interface Pixels {
  width: number;
  height: number;
  /** Red, green, blue and alpha, a byte each. */
  data: Uint8Array;
}

export interface SmallImage {
  mimeType: 'image/jpeg' | 'image/png';
  data: Uint8Array;
  /** `mask`: every point is either there or not (leaves); `blend`: some are half see-through. */
  alpha?: 'mask' | 'blend';
}

/** Throws with a reason for a person when the image cannot be used. */
export function smallImage(bytes: Uint8Array, side: number = IMAGE_LIMITS.side): SmallImage {
  const head = imageHeader(bytes);
  if (!head || head.mimeType === 'image/webp') throw new Error('it is not a JPEG or a PNG');
  if (head.width * head.height > IMAGE_LIMITS.pixels) throw new Error(`it has ${head.width} x ${head.height} pixels, which is too large`);
  const image = reduce(head.mimeType === 'image/png' ? readPng(bytes) : jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: IMAGE_LIMITS.pixels / 1e6, maxMemoryUsageInMB: 1024 }), side);
  let clear = 0, half = 0;
  for (let i = 3; i < image.data.length; i += 4) {
    const a = image.data[i]!;
    if (a < 250) clear++;
    if (a > 40 && a < 215) half++;
  }
  if (!clear) return { mimeType: 'image/jpeg', data: new Uint8Array(jpeg.encode(image, 85).data) };
  return { mimeType: 'image/png', data: writePng(image), alpha: half > (image.width * image.height) / 10 ? 'blend' : 'mask' };
}

/** Each new pixel is the mean of those it covers; a see-through pixel gives little of its colour. */
export function reduce(image: Pixels, side: number): Pixels {
  const { width, height, data } = image;
  const scale = Math.min(1, side / Math.max(width, height));
  if (scale === 1) return image;
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * height) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * height) / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * width) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * width) / w));
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let i = (sy * width + x0) * 4, end = (sy * width + x1) * 4; i < end; i += 4) {
          const alpha = data[i + 3]!;
          r += data[i]! * alpha;
          g += data[i + 1]! * alpha;
          b += data[i + 2]! * alpha;
          a += alpha;
        }
      }
      out.set(a ? [r / a, g / a, b / a, a / ((y1 - y0) * (x1 - x0))].map(Math.round) : [0, 0, 0, 0], (y * w + x) * 4);
    }
  }
  return { width: w, height: h, data: out };
}

const PNG_START = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Reads a PNG without interlacing. The size in its header is checked by the caller. */
export function readPng(bytes: Uint8Array): Pixels {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const damaged = (): never => {
    throw new Error('it is damaged');
  };
  if (bytes.byteLength < 33) damaged();
  const width = dv.getUint32(16), height = dv.getUint32(20);
  const depth = bytes[24]!, type = bytes[25]!;
  if (bytes[28]) throw new Error('it is an interlaced PNG; save it without interlacing');
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  if (!channels || ![1, 2, 4, 8, 16].includes(depth) || (depth < 8 && channels > 1) || (type === 3 && depth > 8)) return damaged();
  let palette: Uint8Array = new Uint8Array(), clear: Uint8Array = new Uint8Array();
  const packed: Uint8Array[] = [];
  for (let at = 8; at + 12 <= bytes.byteLength; ) {
    const length = dv.getUint32(at);
    const name = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    const body = bytes.subarray(at + 8, at + 8 + length);
    if (name === 'PLTE') palette = body;
    else if (name === 'tRNS') clear = body;
    else if (name === 'IDAT') packed.push(body);
    else if (name === 'IEND') break;
    at += 12 + length;
  }
  const row = Math.ceil((width * channels * depth) / 8);
  const raw = inflateAtMost(Buffer.concat(packed), (row + 1) * height, 'zlib');
  if (raw.byteLength !== (row + 1) * height) damaged();
  const step = Math.max(1, (channels * depth) >> 3);
  const lines = new Uint8Array(row * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (row + 1)]!;
    if (filter > 4) damaged();
    for (let x = 0, i = y * row; x < row; x++, i++) {
      const left = x >= step ? lines[i - step]! : 0;
      const up = y ? lines[i - row]! : 0;
      const corner = y && x >= step ? lines[i - row - step]! : 0;
      lines[i] = raw[y * (row + 1) + 1 + x]! + (filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left + up) >> 1 : filter === 4 ? paeth(left, up, corner) : 0);
    }
  }
  /** The value as the file has it (of 16 bits only the upper 8). */
  const sample = (y: number, n: number): number => {
    if (depth >= 8) return lines[y * row + (n * depth) / 8]!;
    return (lines[y * row + ((n * depth) >> 3)]! >> (8 - depth - ((n * depth) & 7))) & ((1 << depth) - 1);
  };
  /** The one colour that is see-through, in a picture without alpha. */
  const key = clear.length && (type === 0 || type === 2) ? Array.from({ length: channels }, (_, k) => (depth === 16 ? clear[k * 2]! : clear[k * 2 + 1]!)) : undefined;
  const data = new Uint8Array(width * height * 4);
  const full = depth < 8 ? 255 / ((1 << depth) - 1) : 1;
  for (let y = 0, o = 0; y < height; y++) {
    for (let x = 0; x < width; x++, o += 4) {
      const s = (k: number): number => sample(y, x * channels + k);
      if (type === 3) {
        const i = s(0);
        if (i * 3 + 2 >= palette.length) damaged();
        data[o] = palette[i * 3]!;
        data[o + 1] = palette[i * 3 + 1]!;
        data[o + 2] = palette[i * 3 + 2]!;
        data[o + 3] = clear[i] ?? 255;
        continue;
      }
      const grey = type === 0 || type === 4;
      for (let k = 0; k < 3; k++) data[o + k] = s(grey ? 0 : k) * full;
      data[o + 3] = type === 4 ? s(1) : type === 6 ? s(3) : key?.every((v, k) => v === s(k)) ? 0 : 255;
    }
  }
  return { width, height, data };
}

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Writes 8 bits of red, green, blue and alpha; each byte as the difference to the pixel on its left. */
export function writePng({ width, height, data }: Pixels): Uint8Array {
  const row = width * 4;
  const raw = new Uint8Array((row + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (row + 1)] = 1;
    for (let x = 0; x < row; x++) raw[y * (row + 1) + 1 + x] = data[y * row + x]! - (x >= 4 ? data[y * row + x - 4]! : 0);
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return new Uint8Array(Buffer.concat([Buffer.from(PNG_START), chunk('IHDR', head), chunk('IDAT', zlibSync(raw, { level: 9 })), chunk('IEND', new Uint8Array())]));
}

function chunk(name: string, body: Uint8Array): Buffer {
  const out = Buffer.alloc(body.byteLength + 12);
  out.writeUInt32BE(body.byteLength, 0);
  out.write(name, 4, 'latin1');
  out.set(body, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.byteLength)), 8 + body.byteLength);
  return out;
}
