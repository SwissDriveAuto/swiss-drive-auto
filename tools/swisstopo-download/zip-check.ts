/**
 * Integrity check of a downloaded zip archive whose publisher gives no
 * checksum (the DHM25 files on cms.geo.admin.ch): every entry is inflated and
 * its CRC-32 and size compared with the archive's central directory, so a
 * truncated or corrupted transfer is caught. Plain zip only (no zip64).
 */
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { pipeline, type Readable } from 'node:stream';
import { createInflateRaw, crc32 } from 'node:zlib';

export interface CentralEntry {
  name: string;
  method: number;
  crc: number;
  compressed: number;
  size: number;
  localOffset: number;
}

/** The entries of the central directory (the end record is searched in the last 64 kB). */
export async function centralDirectory(file: string): Promise<CentralEntry[]> {
  const fh = await open(file, 'r');
  try {
    const { size } = await fh.stat();
    const tailSize = Math.min(size, 65557);
    const tail = Buffer.alloc(tailSize);
    await fh.read(tail, 0, tailSize, size - tailSize);
    const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (eocd < 0) throw new Error('no end of central directory record');
    const count = tail.readUInt16LE(eocd + 10);
    const dirSize = tail.readUInt32LE(eocd + 12);
    const dirOffset = tail.readUInt32LE(eocd + 16);
    if (dirOffset === 0xffffffff || count === 0xffff) throw new Error('zip64 archives are not supported by this check');
    const dir = Buffer.alloc(dirSize);
    await fh.read(dir, 0, dirSize, dirOffset);
    const out: CentralEntry[] = [];
    let o = 0;
    for (let i = 0; i < count; i++) {
      if (dir.readUInt32LE(o) !== 0x02014b50) throw new Error('bad central directory entry');
      const nameLength = dir.readUInt16LE(o + 28);
      out.push({
        name: dir.toString('utf8', o + 46, o + 46 + nameLength),
        method: dir.readUInt16LE(o + 10),
        crc: dir.readUInt32LE(o + 16),
        compressed: dir.readUInt32LE(o + 20),
        size: dir.readUInt32LE(o + 24),
        localOffset: dir.readUInt32LE(o + 42),
      });
      o += 46 + nameLength + dir.readUInt16LE(o + 30) + dir.readUInt16LE(o + 32);
    }
    // the data offset of each entry from its local header
    for (const e of out) {
      const head = Buffer.alloc(30);
      await fh.read(head, 0, 30, e.localOffset);
      if (head.readUInt32LE(0) !== 0x04034b50) throw new Error(`bad local header of ${e.name}`);
      e.localOffset += 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
    }
    return out;
  } finally {
    await fh.close();
  }
}

/** The inflated bytes of a part of a file. An error of the file ends this stream too, where a plain `pipe` would end the process. */
export function inflateRange(file: string, start: number, end?: number): Readable {
  const inflate = createInflateRaw();
  pipeline(createReadStream(file, { start, ...(end === undefined ? {} : { end }) }), inflate, () => {});
  return inflate;
}

/** Throws unless every entry of the zip archive inflates to its recorded size and CRC-32; returns the entry names. */
export async function verifyZip(file: string): Promise<string[]> {
  const entries = await centralDirectory(file);
  for (const e of entries) {
    if (e.method !== 0 && e.method !== 8) throw new Error(`${e.name}: unsupported compression method ${e.method}`);
    if (e.compressed === 0) {
      if (e.size !== 0) throw new Error(`${e.name}: empty data`);
      continue;
    }
    const range = [e.localOffset, e.localOffset + e.compressed - 1] as const;
    const stream = e.method === 8 ? inflateRange(file, ...range) : createReadStream(file, { start: range[0], end: range[1] });
    let crc = 0;
    let size = 0;
    for await (const chunk of stream) {
      crc = crc32(chunk as Buffer, crc);
      size += (chunk as Buffer).length;
    }
    if (size !== e.size || crc >>> 0 !== e.crc >>> 0) throw new Error(`${e.name}: CRC-32 or size mismatch`);
  }
  return entries.map((e) => e.name);
}
