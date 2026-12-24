/**
 * A lock between processes, as a file next to what it protects, and files written in one step. The lock appears with
 * `link`, complete and only if none is there, which also works on a network disk; `flock` does not everywhere.
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readlinkSync } from 'node:fs';
import { link, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';
import path from 'node:path';

export interface LockOptions {
  /** How long to wait for another process, ms (0: do not wait). */
  waitMs?: number;
  /** How often to look again, ms. */
  pollMs?: number;
}

interface Owner {
  pid: number;
  host: string;
  /** Where the process id counts (`PLACE`); absent: not known. */
  place?: string;
  /** When the process started, as the system counts it: another process can have the same id later. */
  start?: string;
  since: string;
  id: string;
}

const isCode = (err: unknown, ...codes: string[]): boolean => codes.includes((err as NodeJS.ErrnoException).code ?? '');

function attempt<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

/** Linux: this boot and this space of process ids (containers have their own, also with the same host name). Elsewhere the host name must do. */
const PLACE = process.platform === 'linux' ? attempt(() => `${readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim()} ${readlinkSync('/proc/self/ns/pid')}`) : process.platform;

/** The start time of a process: field 22 of its `stat`, counted after the name, which may hold spaces. */
const startOf = (pid: number): string | undefined => attempt(() => readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /s, '').split(' ')[19]);

/** Makes the lock file, complete at once; false when it is there already. */
async function create(file: string, owner: Owner): Promise<boolean> {
  const text = `${JSON.stringify(owner)}\n`;
  const tmp = `${file}.${owner.id}.tmp`;
  try {
    await writeFile(tmp, text, { flag: 'wx' });
    try {
      await link(tmp, file);
      return true;
    } catch (err) {
      // (an NFS client can send the link twice and report the second answer: then the file has two names)
      if (isCode(err, 'EEXIST')) return (await stat(tmp)).nlink === 2;
      // a disk without hard links
      if (!isCode(err, 'EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS')) throw err;
    }
    return await writeFile(file, text, { flag: 'wx' }).then(
      () => true,
      (err: unknown) => (isCode(err, 'EEXIST') ? false : Promise.reject(err)),
    );
  } finally {
    await rm(tmp, { force: true });
  }
}

/** Who holds the lock; undefined: there is none. A lock that cannot be read is an error. */
async function ownerOf(file: string): Promise<Owner | undefined> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as Owner;
  } catch (err) {
    if (isCode(err, 'ENOENT')) return undefined;
    throw err;
  }
}

/** Whether the process of the lock ended without removing it: only when its id can be looked up here. */
function isDead(owner: Owner): boolean {
  if (!PLACE || owner.place !== PLACE || owner.host !== hostname() || !Number.isInteger(owner.pid) || owner.pid <= 0) return false;
  try {
    process.kill(owner.pid, 0);
  } catch (err) {
    if (isCode(err, 'ESRCH')) return true;
  }
  const start = startOf(owner.pid);
  return !!start && !!owner.start && start !== owner.start;
}

/** Removes the lock of a dead process. One process at a time, and it looks again: the lock may be another one's by now. */
async function removeStale(file: string, me: Owner): Promise<void> {
  const guard = `${file}.stale`;
  if (!(await create(guard, me))) return;
  try {
    const owner = await ownerOf(file).catch(() => undefined);
    if (owner && isDead(owner)) await rm(file, { force: true });
  } finally {
    await rm(guard, { force: true });
  }
}

/** Removes our own lock only: someone may have deleted it by hand and another process taken it. */
async function release(file: string, me: Owner): Promise<void> {
  if ((await ownerOf(file))?.id === me.id) await rm(file, { force: true });
}

/**
 * Runs `fn` while no other process (or other caller here) holds the lock `file`. A lock left by a process of this
 * computer that has ended is taken over; for any other one the error says who holds it and what to do.
 */
export async function withLock<T>(file: string, what: string, fn: () => Promise<T>, { waitMs = 60_000, pollMs = 100 }: LockOptions = {}): Promise<T> {
  const me: Owner = { pid: process.pid, host: hostname(), ...(PLACE ? { place: PLACE } : {}), start: startOf(process.pid), since: new Date().toISOString(), id: randomUUID() };
  const end = performance.now() + waitMs;
  while (!(await create(file, me))) {
    const owner = await ownerOf(file).catch(() => undefined);
    if (owner && isDead(owner)) {
      await removeStale(file, me);
      if (await create(file, me)) break;
    }
    if (performance.now() >= end) {
      const who = owner ? `process ${owner.pid} on ${owner.host} since ${owner.since}` : 'an unknown process';
      throw new Error(`${what} is in use by ${who}. Try again when it is done. If no such process runs any more, delete ${[file, `${file}.stale`].filter((f) => existsSync(f)).join(' and ') || file}`);
    }
    await new Promise((r) => setTimeout(r, pollMs));
  }
  try {
    return await fn();
  } finally {
    await release(file, me).catch(async () => {
      await new Promise((r) => setTimeout(r, pollMs));
      // the work is done, so this is no error of it
      await release(file, me).catch((err: unknown) => console.warn(`${what}: its lock could not be removed (${err instanceof Error ? err.message : String(err)}). Delete ${file}, or the next run waits for it`));
    });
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
export async function writeAtomic(file: string, contents: string | Uint8Array): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`;
  const fh = await open(tmp, 'w');
  try {
    await fh.writeFile(contents);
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
      if (gone && there) return syncFolder(file);
      await new Promise((r) => setTimeout(r, 300));
    }
    throw err;
  }
  await syncFolder(file);
}

/** Makes the new name of a file last through a power cut, where the system can sync a folder. */
async function syncFolder(file: string): Promise<void> {
  const fh = await open(path.dirname(file), 'r').catch(() => undefined);
  await fh?.sync().catch(() => {});
  await fh?.close().catch(() => {});
}
