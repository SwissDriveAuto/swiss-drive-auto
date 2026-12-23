/**
 * Unpacks the zip of an object. The file comes from a stranger: what it says about its sizes is not trusted, the real
 * bytes are counted while they come out, and it stops at the limit. Browser-safe.
 */
import { Unzip, UnzipInflate, unzipSync } from 'fflate';
import type { Findings } from './report.ts';
import { bytesText } from './report.ts';
import { PACKAGE_LIMITS } from './standard.ts';

/** Pushed at once: a slice can become about a thousand times larger. */
const SLICE = 8 * 1024;

/** A path that stays in the folder and means the same on every computer. */
export const isSafePath = (p: string): boolean =>
  p.length > 0 && p.length <= PACKAGE_LIMITS.path && !/[\\:*?"<>|\p{Cc}\p{Cf}]/u.test(p) && p.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && !/[. ]$/.test(part));

/** What an operating system adds by itself. */
export const isSystemFile = (p: string): boolean => p.startsWith('__MACOSX/') || /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(p);

class Stop extends Error {}

/** The files by their path; undefined when the zip was refused (`out` says why). */
export function unpackZip(zip: Uint8Array, out: Findings): Map<string, Uint8Array> | undefined {
  const refuse = (rule: 'zip' | 'zip-size' | 'path', problem: string, fix: string): never => {
    out.problem(rule, 'zip', problem, fix);
    throw new Stop();
  };
  const tooLarge = (what: string): never => refuse('zip-size', `${what}, more than ${bytesText(PACKAGE_LIMITS.bytes)}`, 'Leave large files out of source/. The game needs only object.json and model.glb.');
  const parts = new Map<string, Uint8Array[]>();
  const done = new Set<string>();
  let total = 0;
  try {
    if (zip.byteLength > PACKAGE_LIMITS.bytes) tooLarge(`the zip has ${bytesText(zip.byteLength)}`);
    // the list at the end of the zip; nothing is unpacked here
    const listed = new Map<string, number>();
    unzipSync(zip, {
      filter: ({ name, originalSize }) => {
        if (listed.has(name)) refuse('path', `"${name}" is in it twice`, 'Pack the folder again.');
        if (!isSafePath(name.replace(/\/$/, ''))) refuse('path', `the path "${name}" can leave the folder, or is not allowed on every computer`, 'Pack the folder of the object itself, with simple file names.');
        listed.set(name, originalSize);
        if (listed.size > PACKAGE_LIMITS.files) refuse('zip-size', `more than ${PACKAGE_LIMITS.files} files`, 'Leave out what the object does not need.');
        total += originalSize;
        if (total > PACKAGE_LIMITS.bytes) tooLarge('unpacked it is too large');
        return false;
      },
    });
    total = 0;
    const stream = new Unzip((file) => {
      const { name } = file;
      if (!listed.has(name) || parts.has(name)) refuse('zip', `"${name}" is not in the zip's own list, or twice in the zip`, 'Pack the folder again.');
      const chunks: Uint8Array[] = [];
      parts.set(name, chunks);
      file.ondata = (err, data, final) => {
        if (err) throw err;
        total += data.byteLength;
        if (total > PACKAGE_LIMITS.bytes) tooLarge('unpacked it is too large');
        chunks.push(data);
        if (final) done.add(name);
      };
      file.start();
    });
    stream.register(UnzipInflate);
    for (let at = 0; at < zip.byteLength; at += SLICE) stream.push(zip.subarray(at, at + SLICE), at + SLICE >= zip.byteLength);
    const files = new Map<string, Uint8Array>();
    for (const [name, size] of listed) {
      const chunks = parts.get(name);
      const length = chunks?.reduce((sum, c) => sum + c.byteLength, 0);
      if (!done.has(name) || length !== size) refuse('zip', `"${name}" is damaged, or its size is not what the zip says`, 'Pack the folder again.');
      if (name.endsWith('/')) continue;
      const bytes = new Uint8Array(size);
      let at = 0;
      for (const c of chunks!) {
        bytes.set(c, at);
        at += c.byteLength;
      }
      files.set(name, bytes);
    }
    return files;
  } catch (err) {
    if (!(err instanceof Stop)) out.problem('zip', 'zip', 'this is not a zip file that can be read', 'Pack the folder as a normal zip, without a password.');
    return undefined;
  }
}
