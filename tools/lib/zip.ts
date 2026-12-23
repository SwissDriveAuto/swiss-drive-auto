/**
 * Reads single files out of a zip that comes from a stranger. Nothing that the zip says about its sizes is trusted: the
 * bytes are counted while they come out, and reading stops at the limit. It goes by the list at the end of the zip, not
 * from entry to entry as tools/object/unpack.ts does: Java, and so Sweet Home 3D, writes the sizes behind the data.
 */
import { Inflate, Unzlib } from 'fflate';

const END = 0x06054b50;
const LISTED = 0x02014b50;
const LOCAL = 0x04034b50;
/** Pushed at once: a slice can become about a thousand times larger. */
const SLICE = 8 * 1024;

export class TooLarge extends Error {}

/** Unpacks raw deflate or zlib data, at most `max` bytes. */
export function inflateAtMost(data: Uint8Array, max: number, form: 'raw' | 'zlib' = 'raw'): Uint8Array {
  const parts: Uint8Array[] = [];
  let total = 0;
  const stream = new (form === 'raw' ? Inflate : Unzlib)((part) => {
    total += part.byteLength;
    if (total > max) throw new TooLarge('unpacked it is too large');
    parts.push(part);
  });
  for (let at = 0; at < data.byteLength; at += SLICE) stream.push(data.subarray(at, at + SLICE), at + SLICE >= data.byteLength);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}

interface Entry {
  method: number;
  packed: number;
  size: number;
  /** Where its own header starts. */
  at: number;
}

export class ZipFile {
  private readonly bytes: Uint8Array;
  private readonly view: DataView;
  private readonly entries = new Map<string, Entry>();
  /** Bytes that may still be unpacked. */
  private left: number;

  /** Throws when this is no zip, or one with more than `maxEntries` files. `maxTotal`: bytes that all `read` together may unpack. */
  constructor(bytes: Uint8Array, { maxEntries, maxTotal }: { maxEntries: number; maxTotal: number }) {
    this.bytes = bytes;
    const v = (this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    this.left = maxTotal;
    let end = bytes.byteLength - 22;
    // (a comment of at most 64 kB may follow)
    for (const stop = Math.max(0, end - 0xffff); end >= stop && v.getUint32(end, true) !== END; ) end--;
    if (end < 0 || v.getUint32(end, true) !== END) throw new Error('it is not a zip file that can be read');
    const count = v.getUint16(end + 10, true);
    let at = v.getUint32(end + 16, true);
    if (count === 0xffff || at === 0xffffffff) throw new Error('it is a zip file of a form that this tool cannot read (zip64)');
    if (count > maxEntries) throw new Error(`it holds more than ${maxEntries} files`);
    for (let i = 0; i < count; i++) {
      if (at + 46 > end || v.getUint32(at, true) !== LISTED) throw new Error('its list of files is damaged');
      const [nameLength, extra, comment] = [28, 30, 32].map((o) => v.getUint16(at + o, true)) as [number, number, number];
      const name = Buffer.from(bytes.subarray(at + 46, at + 46 + nameLength)).toString(v.getUint16(at + 8, true) & 0x800 ? 'utf8' : 'latin1');
      const encrypted = v.getUint16(at + 8, true) & 1;
      if (!this.entries.has(name)) this.entries.set(name, { method: encrypted ? -1 : v.getUint16(at + 10, true), packed: v.getUint32(at + 20, true), size: v.getUint32(at + 24, true), at: v.getUint32(at + 42, true) });
      at += 46 + nameLength + extra + comment;
    }
  }

  /** The bytes of a file, undefined when the zip has none of this name. Throws `TooLarge`, or another error when it is damaged. */
  read(name: string, max: number): Uint8Array | undefined {
    const e = this.entries.get(name);
    if (!e) return undefined;
    if (e.size > max || e.size > this.left) throw new TooLarge('it is too large');
    if (e.at + 30 > this.bytes.byteLength || this.view.getUint32(e.at, true) !== LOCAL || (e.method !== 0 && e.method !== 8)) throw new Error('it cannot be unpacked');
    const from = e.at + 30 + this.view.getUint16(e.at + 26, true) + this.view.getUint16(e.at + 28, true);
    const packed = this.bytes.subarray(from, from + e.packed);
    const out = e.method === 0 ? packed : inflateAtMost(packed, e.size);
    this.left -= out.byteLength;
    if (out.byteLength !== e.size) throw new Error('it is damaged');
    return out;
  }
}
