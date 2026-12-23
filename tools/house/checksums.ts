/**
 * The size and SHA-256 of the files of a house package (`files` in manifest.json), so a viewer that loads the package
 * from somewhere else can check each file it gets. See docs/house-schema.md, "Checksums".
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { INTERIOR_FILES, type Manifest } from './types.ts';

/** The furnishings that a viewer shows. */
const furnishings = (dir: string): string[] => INTERIOR_FILES.filter((f) => existsSync(path.join(dir, f))).slice(0, 1);

/** The files a viewer reads: the plan, the floors, the roof, and the furnishings when there are any. */
export function packageChecksums(dir: string, manifest: Manifest): NonNullable<Manifest['files']> {
  const names = [manifest.plan, ...manifest.floors.map((f) => f.glb), ...(manifest.roof ? [manifest.roof.glb] : []), ...furnishings(dir)];
  const files: NonNullable<Manifest['files']> = {};
  for (const name of names) {
    const rel = path.posix.normalize(name);
    if (path.posix.isAbsolute(rel) || rel.split('/').includes('..')) throw new Error(`"${name}" is outside the package folder: a package with checksums keeps its files inside`);
    const file = path.join(dir, rel);
    if (!existsSync(file)) throw new Error(`${rel} is missing; build the package first: npm run house -- build <dir>`);
    const bytes = readFileSync(file);
    files[rel] = { size: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
  return files;
}
