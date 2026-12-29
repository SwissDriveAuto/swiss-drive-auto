/** One run of the browser tests at a time in a checkout: a second one would empty the `test-results` folder of the first. */
import { readFileSync, rmSync, writeFileSync } from 'node:fs';

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Takes `lock` for this process until it ends, or throws when another run holds it. A lock of a run that is gone does not count. */
export function takeRun(lock: string): void {
  // the workers and the server of a run load the config too: they have this from the runner
  if (process.env.BROWSER_TEST_RUN) return;
  const write = () => writeFileSync(lock, String(process.pid), { flag: 'wx' });
  try {
    write();
  } catch {
    const pid = Number(readFileSync(lock, 'utf8'));
    if (pid && alive(pid)) throw new Error(`The browser tests already run in this checkout (process ${pid}). Wait for them to end, or run in another checkout (git worktree).`);
    rmSync(lock, { force: true });
    write();
  }
  process.env.BROWSER_TEST_RUN = String(process.pid);
  process.once('exit', () => rmSync(lock, { force: true }));
}
