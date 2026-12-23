/** The size of an image from its header, without decoding it: an image that unpacks to gigabytes never gets that far. Browser-safe. */

export interface ImageHeader {
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  width: number;
  height: number;
}

/** Undefined: not a PNG, JPEG or WebP, or its header is broken. */
export function imageHeader(b: Uint8Array): ImageHeader | undefined {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const ascii = (at: number, n: number): string => String.fromCharCode(...b.subarray(at, at + n));
  try {
    if (dv.getUint32(0) === 0x89504e47 && dv.getUint32(4) === 0x0d0a1a0a) {
      return ascii(12, 4) === 'IHDR' ? sized('image/png', dv.getUint32(16), dv.getUint32(20)) : undefined;
    }
    if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') {
      const chunk = ascii(12, 4);
      const u24 = (at: number): number => dv.getUint16(at, true) | (dv.getUint8(at + 2) << 16);
      if (chunk === 'VP8X') return sized('image/webp', u24(24) + 1, u24(27) + 1);
      if (chunk === 'VP8L') {
        const v = dv.getUint32(21, true);
        return sized('image/webp', (v & 0x3fff) + 1, ((v >>> 14) & 0x3fff) + 1);
      }
      return chunk === 'VP8 ' ? sized('image/webp', dv.getUint16(26, true) & 0x3fff, dv.getUint16(28, true) & 0x3fff) : undefined;
    }
    if (dv.getUint16(0) !== 0xffd8) return undefined;
    // JPEG: from one segment to the next, to the frame header
    for (let at = 2; ; ) {
      if (dv.getUint8(at) !== 0xff) return undefined;
      const marker = dv.getUint8(at + 1);
      if (marker === 0xff) at++;
      else if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return sized('image/jpeg', dv.getUint16(at + 7), dv.getUint16(at + 5));
      else if (marker === 0xda || marker === 0xd9) return undefined;
      else at += 2 + dv.getUint16(at + 2);
    }
  } catch {
    return undefined; // the file ends inside its header
  }
}

const sized = (mimeType: ImageHeader['mimeType'], width: number, height: number): ImageHeader | undefined => (width && height ? { mimeType, width, height } : undefined);
