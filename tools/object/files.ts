/** Reads an object from this computer: a folder or a zip. */
import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { checkFiles, checkZip, PACKAGE_LIMITS, type ObjectReport } from './check.ts';
import { bytesText } from './report.ts';

const tooLarge = (what: string): Error => new Error(`${what}: larger than ${bytesText(PACKAGE_LIMITS.bytes)} or more than ${PACKAGE_LIMITS.files} files. Name the folder of one object.`);

/** The files under a folder, not more than an object may have. A link is refused: it could lead anywhere. */
async function readFolder(dir: string): Promise<Map<string, Uint8Array>> {
  const files = new Map<string, Uint8Array>();
  let total = 0;
  const read = async (sub: string): Promise<void> => {
    for (const entry of (await readdir(path.join(dir, sub), { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const name = sub ? `${sub}/${entry.name}` : entry.name;
      if (entry.isDirectory()) await read(name);
      else if (!entry.isFile()) throw new Error(`${name} is a link or something else that is not a file: put the file itself into the folder`);
      else {
        total += (await lstat(path.join(dir, name))).size;
        if (total > PACKAGE_LIMITS.bytes || files.size >= PACKAGE_LIMITS.files) throw tooLarge(dir);
        files.set(name, await readFile(path.join(dir, name)));
      }
    }
  };
  await read('');
  return files;
}

/** Checks the object in a folder or a zip. Throws when there is nothing to check. */
export async function checkPath(target: string): Promise<ObjectReport> {
  const found = await lstat(target).catch(() => undefined);
  if (found?.isDirectory()) return checkFiles(await readFolder(target), path.basename(path.resolve(target)));
  if (!found?.isFile()) throw new Error(`${target}: no such folder or zip`);
  if (!/\.zip$/i.test(target)) throw new Error(`${target}: name the folder of the object, or its zip`);
  if (found.size > PACKAGE_LIMITS.bytes) throw tooLarge(target);
  return checkZip(await readFile(target));
}
