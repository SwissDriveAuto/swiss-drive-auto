/** Temporary folders for tests: removed when the test file ends, also when a test failed. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const made: string[] = [];

/** A new empty folder in the system's temporary folder, its name starting with `prefix`. */
export function testFolder(prefix: string): string {
  if (!made.length) {
    process.on('exit', () => {
      for (const dir of made) rmSync(dir, { recursive: true, force: true });
    });
  }
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}
