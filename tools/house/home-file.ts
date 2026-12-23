/**
 * Opens a Sweet Home 3D file: a `.sh3d` (a zip with `Home.xml` and the models and images it names), or a bare
 * `Home.xml` with these files beside it. The file comes from a person, so its sizes and paths are not trusted.
 */
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { bytesText } from '../object/report.ts';
import { isSafePath } from '../object/unpack.ts';
import { TooLarge, ZipFile } from '../lib/zip.ts';

const MB = 1024 * 1024;
export const HOME_LIMITS = { file: 512 * MB, entries: 50_000, xml: 64 * MB, total: 1024 * MB } as const;

/** The files that a drawing brings with it. */
export interface HomeFiles {
  /** The bytes of a file by its path inside the drawing, undefined when it has none. Throws when it is larger than `max` or damaged. */
  read(name: string, max: number): Uint8Array | undefined;
}

export interface HomeFile extends HomeFiles {
  xml: string;
}

export function openHomeFile(file: string): HomeFile {
  const fail = (why: string): never => {
    throw new Error(`${file}: ${why}`);
  };
  const { size } = statSync(file);
  if (size > HOME_LIMITS.file) fail(`it has ${bytesText(size)}, more than ${bytesText(HOME_LIMITS.file)}`);
  const data = new Uint8Array(readFileSync(file));
  if (data[0] !== 0x50 || data[1] !== 0x4b) {
    if (size > HOME_LIMITS.xml) fail(`it has ${bytesText(size)}, more than ${bytesText(HOME_LIMITS.xml)}`);
    return { xml: new TextDecoder().decode(data), ...filesBeside(file) };
  }
  let zip: ZipFile;
  let xml: Uint8Array | undefined;
  try {
    zip = new ZipFile(data, { maxEntries: HOME_LIMITS.entries, maxTotal: HOME_LIMITS.total });
    xml = zip.read('Home.xml', HOME_LIMITS.xml);
  } catch (err) {
    return fail(err instanceof TooLarge ? 'its Home.xml is too large' : (err as Error).message);
  }
  if (!xml) return fail('no Home.xml inside (saved with Sweet Home 3D older than 5.3?)');
  return { xml: new TextDecoder().decode(xml), read: (name, max) => zip.read(name, max) };
}

/** The files in the folder of a bare `Home.xml`, never one outside it (also not through a link). */
function filesBeside(home: string): HomeFiles {
  const folder = realpathSync(path.dirname(path.resolve(home)));
  let left: number = HOME_LIMITS.total;
  return {
    read(name, max) {
      if (!isSafePath(name) || !existsSync(path.join(folder, name))) return undefined;
      const file = realpathSync(path.join(folder, name));
      if (!file.startsWith(folder + path.sep) || !statSync(file).isFile()) return undefined;
      const { size } = statSync(file);
      if (size > max || size > left) throw new TooLarge('it is too large');
      left -= size;
      return new Uint8Array(readFileSync(file));
    },
  };
}
