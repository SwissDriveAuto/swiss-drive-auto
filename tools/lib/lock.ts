/**
 * A lock between processes, as a file next to what it protects, and files written in one step. The lock is a file made
 * with "create only if it is not there", which also works on a network disk; `flock` does not everywhere.
 */
import { randomUUID } from 'node:crypto';
import { open, readFile, rename, rm, stat } from 'node:fs/promises';
import { hostname } from 'node:os';

export interface LockOptions {
  /** How long to wait for another process, ms (0: do not wait). */
  waitMs?: number;
  /** How often to look again, ms. */
  pollMs?: number;
}

interface Owner {
  pid: number;
  host: string;
  since: string;
  id: string;
}

const isCode = (err: unknown, code: string): boolean => (err as NodeJS.ErrnoException).code === code;

/** Makes the lock file; false when it is there already. */
async function create(file: string, owner: Owner): Promise<boolean> {
  let fh;
  try {
    fh = await open(file, 'wx');
  } catch (err) {
    if (isCode(err, 'EEXIST')) return false;
    throw err;
  }
  try {
    await fh.writeFile(`${JSON.stringify(owner)}\n`);
  } catch (err) {
    await rm(file, { force: true });
    throw err;
  } finally {
    await fh.close();
  }
  return true;
}

/** Who holds the lock; undefined: nobody now, or the file is not written yet or damaged. */
async function ownerOf(file: string): Promise<Owner | undefined> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as Owner;
  } catch {
    return undefined;
  }
}

/** Whether the process of the lock ended without removing it. Only this computer's processes can be looked up. */
function isDead(owner: Owner): boolean {
  if (owner.host !== hostname() || !Number.isInteger(owner.pid) || owner.pid <= 0) return false;
  try {
    process.kill(owner.pid, 0);
    return false;
  } catch (err) {
    return isCode(err, 'ESRCH');
  }
}

/** Removes the lock of a dead process. One process at a time, and it looks again: the lock may be another one's by now. */
async function removeStale(file: string, me: Owner): Promise<void> {
  const guard = `${file}.stale`;
  if (!(await create(guard, me))) return;
  try {
    const owner = await ownerOf(file);
    if (owner && isDead(owner)) await rm(file, { force: true });
  } finally {
    await rm(guard, { force: true });
  }
}

/**
 * Runs `fn` while no other process (or other caller here) holds the lock `file`. A lock left by a process of this
 * computer that has ended is taken over; for any other one the error says who holds it and what to do.
 */
export async function withLock<T>(file: string, what: string, fn: () => Promise<T>, { waitMs = 60_000, pollMs = 100 }: LockOptions = {}): Promise<T> {
  const me: Owner = { pid: process.pid, host: hostname(), since: new Date().toISOString(), id: randomUUID() };
  const end = performance.now() + waitMs;
  while (!(await create(file, me))) {
    const owner = await ownerOf(file);
    if (owner && isDead(owner)) {
      await removeStale(file, me);
      if (await create(file, me)) break;
    }
    if (performance.now() >= end) {
      const who = owner ? `process ${owner.pid} on ${owner.host} since ${owner.since}` : 'an unknown process';
      throw new Error(`${what} is in use by ${who}. Try again when it is done. If no such process runs any more, delete ${file} (and ${file}.stale, if it is there)`);
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  try {
    return await fn();
  } finally {
    // only our own: someone may have deleted it by hand and another process taken it
    if ((await ownerOf(file))?.id === me.id) await rm(file, { force: true });
  }
}

/**
 * Replaces a file in one step: written to a temporary file, synced, renamed. A crash leaves the old file or the new one.
 * A rename that reports a missing source counts as done when that temporary
 * file is gone and the file is there: an NFS client can retry a rename
 * the server already did and report ENOENT for it (seen on NFS 4.2), and
 * its cache may still show the old file for a moment, so the contents
 * are not compared. No other process uses this temporary name.
 */
export async function writeAtomic(file: string, text: string): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`;
  const fh = await open(tmp, 'w');
  try {
    await fh.writeFile(text);
    await fh.sync();
  } finally {
    await fh.close();
  }
  try {
    await rename(tmp, file);
  } catch (err) {
    if (!isCode(err, 'ENOENT')) throw err;
    // the client's attribute cache may still show the temporary file: look again for a while
    for (let i = 0; i < 10; i++) {
      const gone = await stat(tmp).then(() => false, () => true);
      const there = await stat(file).then((s) => s.isFile(), () => false);
      if (gone && there) return;
      await new Promise((r) => setTimeout(r, 300));
    }
    throw err;
  }
}
