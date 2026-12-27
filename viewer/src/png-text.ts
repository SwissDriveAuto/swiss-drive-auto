/**
 * A text inside a PNG (an `iTXt` chunk, UTF-8, not compressed), written and read without a library. Pure: bytes in,
 * bytes out. The picture itself is not looked at and stays byte for byte the same.
 * Format: https://www.w3.org/TR/png-3/#11iTXt
 */

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** The signature and the first chunk (`IHDR`, always 13 bytes): a text goes right behind them, where every reader finds it first. */
const HEAD = SIGNATURE.length + 12 + 13;

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});

/** The CRC-32 of a PNG chunk (over its type and its data). */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

interface Chunk {
  type: string;
  /** Where the whole chunk begins and ends in the file. */
  from: number;
  to: number;
}

/** Not a PNG, or one that is cut off. */
export class PngError extends Error {}

/** The chunks up to `IEND`; throws when it is no PNG or ends before that. */
function chunksOf(png: Uint8Array): Chunk[] {
  if (!SIGNATURE.every((b, i) => png[i] === b)) throw new PngError('not a PNG');
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const out: Chunk[] = [];
  for (let from = SIGNATURE.length; from + 12 <= png.length; ) {
    const type = String.fromCharCode(...png.subarray(from + 4, from + 8));
    const to = from + 12 + view.getUint32(from);
    if (to > png.length) break;
    if (!out.length && (type !== 'IHDR' || to !== HEAD)) throw new PngError('not a PNG: it does not begin with its size');
    out.push({ type, from, to });
    if (type === 'IEND') return out;
    from = to;
  }
  throw new PngError('the PNG is cut off');
}

const dataOf = (png: Uint8Array, c: Chunk): Uint8Array => png.subarray(c.from + 8, c.to - 4);

/** Whether the chunk is an `iTXt` with this keyword (in Latin letters). */
function isText(png: Uint8Array, c: Chunk, keyword: string): boolean {
  if (c.type !== 'iTXt') return false;
  const data = dataOf(png, c);
  return data[keyword.length] === 0 && [...keyword].every((letter, i) => data[i] === letter.charCodeAt(0));
}

/** The PNG with `text` under `keyword` (1 to 79 plain Latin letters), in the place of one that it has. */
export function withPngText(png: Uint8Array, keyword: string, text: string): Uint8Array {
  const old = chunksOf(png).filter((c) => isText(png, c, keyword));
  // the keyword, then: end, not compressed (2 bytes), no language, no translated keyword
  const body = new TextEncoder().encode(`iTXt${keyword}\0\0\0\0\0${text}`);
  const out = new Uint8Array(png.length + body.length + 8 - old.reduce((sum, c) => sum + c.to - c.from, 0));
  const view = new DataView(out.buffer);
  out.set(png.subarray(0, HEAD));
  view.setUint32(HEAD, body.length - 4);
  out.set(body, HEAD + 4);
  view.setUint32(HEAD + 4 + body.length, crc32(body));
  let at = HEAD + 8 + body.length;
  let from = HEAD;
  for (const c of [...old, { from: png.length, to: png.length }]) {
    out.set(png.subarray(from, c.from), at);
    at += c.from - from;
    from = c.to;
  }
  return out;
}

/** The text under `keyword`; undefined when there is none. Throws a `PngError` when the file or the text is damaged, or longer than `limit` bytes. */
export function pngText(png: Uint8Array, keyword: string, limit: number): string | undefined {
  const c = chunksOf(png).find((chunk) => isText(png, chunk, keyword));
  if (!c) return undefined;
  const data = dataOf(png, c);
  if (data.length > limit) throw new PngError('the text is too long');
  if (crc32(png.subarray(c.from + 4, c.to - 4)) !== new DataView(png.buffer, png.byteOffset).getUint32(c.to - 4)) throw new PngError('the text is damaged');
  let at = keyword.length + 1;
  if (data[at] !== 0 || data[at + 1] !== 0) throw new PngError('the text is compressed');
  at += 2;
  // (the language and the translated keyword that another program may have added)
  for (let k = 0; k < 2; k++) {
    at = data.indexOf(0, at) + 1;
    if (!at) throw new PngError('the text is damaged');
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(at));
  } catch {
    throw new PngError('the text is not UTF-8');
  }
}
