/** The files a world package names in its manifest: plain relative paths to files inside the package folder. */
import { realpath, stat } from 'node:fs/promises';
import path from 'node:path';

const SAFE_PATH = /^[A-Za-z0-9_-][A-Za-z0-9_.-]*(\/[A-Za-z0-9_-][A-Za-z0-9_.-]*)*$/;

/** Refuses a package path that could leave the block folder or is not a plain relative path. */
function checkPackagePath(p: string): string {
  if (!SAFE_PATH.test(p) || p.split('/').some((s) => s === '.' || s === '..')) throw new Error(`refused path ${JSON.stringify(p)}: not a plain path inside the block`);
  return p;
}

/** The real path of file `p` of the package in `dir`; throws when it is missing, no file, or a link that leads outside. */
export async function packageFile(dir: string, p: string): Promise<string> {
  const root = await realpath(dir);
  const real = await realpath(path.join(root, ...checkPackagePath(p).split('/'))).catch(() => undefined);
  if (!real) throw new Error(`${p} is referenced by the manifest but missing`);
  if (!real.startsWith(root + path.sep)) throw new Error(`${p} leads outside the block folder`);
  if (!(await stat(real)).isFile()) throw new Error(`${p} is not a file`);
  return real;
}
