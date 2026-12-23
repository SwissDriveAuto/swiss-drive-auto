/**
 * The single-file zip archives swisstopo publishes (CityGML sheets, the
 * swissTLM3D GeoPackage): the first entry is read as a stream straight from
 * its local header, so archives of several GB (zip64) need no zip library.
 */
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { threadId } from 'node:worker_threads';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createInflateRaw } from 'node:zlib';
import { centralDirectory } from '../swisstopo-download/zip-check.ts';

export interface ZipEntry {
  /** File name of the first entry. */
  name: string;
  /** Where its deflate stream starts. */
  dataOffset: number;
}

/** Name and data offset of the first file in a zip archive. */
export async function firstZipEntry(file: string): Promise<ZipEntry> {
  const fh = await open(file, 'r');
  try {
    const head = Buffer.alloc(30);
    await fh.read(head, 0, 30, 0);
    if (head.readUInt32LE(0) !== 0x04034b50) throw new Error(`${file}: not a zip file`);
    const method = head.readUInt16LE(8);
    if (method !== 8) throw new Error(`${file}: unsupported zip compression method ${method}`);
    const nameLength = head.readUInt16LE(26);
    const name = Buffer.alloc(nameLength);
    await fh.read(name, 0, nameLength, 30);
    return { name: name.toString('utf8'), dataOffset: 30 + nameLength + head.readUInt16LE(28) };
  } finally {
    await fh.close();
  }
}

/** The uncompressed bytes of the first file in a zip archive, as a stream. */
export async function firstZipEntryStream(file: string): Promise<Readable> {
  const { dataOffset } = await firstZipEntry(file);
  return createReadStream(file, { start: dataOffset }).pipe(createInflateRaw());
}

/**
 * Extracts the first file of `zipFile` next to it (or into `dir`), once:
 * returns its path, extracting only when it is not there yet (through a
 * `.part` file, so an interrupted extraction is never taken for a complete one).
 * Workers may extract the same archive at once: each has its own `.part` file
 * and the first one to finish wins.
 */
export async function extractFirstEntry(zipFile: string, log: (line: string) => void = () => {}, dir = path.dirname(zipFile)): Promise<string> {
  const { name } = await firstZipEntry(zipFile);
  await mkdir(dir, { recursive: true });
  const target = path.join(dir, path.basename(name));
  if (existsSync(target)) return target;
  log(`extracting ${path.basename(name)} from ${path.basename(zipFile)} (once)…`);
  await writeOnce(await firstZipEntryStream(zipFile), target);
  return target;
}

/** Writes a stream to `target` through a `.part` file of this thread; the first of several writers wins. */
async function writeOnce(from: Readable, target: string): Promise<void> {
  const part = `${target}.${process.pid}-${threadId}.part`;
  try {
    await pipeline(from, createWriteStream(part));
    await rename(part, target);
  } catch (err) {
    await rm(part, { force: true });
    // Windows refuses to replace a file another worker has open already
    if (!existsSync(target)) throw err;
  }
}

/**
 * Extracts the one file of `zipFile` whose name ends with `suffix` to
 * `target`, once, as `extractFirstEntry` does: for archives that hold more
 * than one file. Not for zip64.
 */
export async function extractEntry(zipFile: string, suffix: string, target: string, log: (line: string) => void = () => {}): Promise<void> {
  if (existsSync(target)) return;
  const found = (await centralDirectory(zipFile)).filter((e) => e.name.endsWith(suffix));
  const e = found[0];
  if (!e || found.length > 1) throw new Error(`${path.basename(zipFile)}: ${found.length} files end with ${suffix}, expected one`);
  if (e.method !== 8) throw new Error(`${path.basename(zipFile)}: unsupported zip compression method ${e.method}`);
  if (e.compressed === 0xffffffff || e.size === 0xffffffff) throw new Error(`${path.basename(zipFile)}: zip64 archives are not supported here`);
  log(`extracting ${path.basename(e.name)} from ${path.basename(zipFile)} (once)…`);
  await writeOnce(createReadStream(zipFile, { start: e.localOffset, end: e.localOffset + e.compressed - 1 }).pipe(createInflateRaw()), target);
}
