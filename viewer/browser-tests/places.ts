/** Where the browser tests run: ports, workers and the temporary folder, the same in the runner, its workers and the server. */
import { existsSync, readdirSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { testFolder } from '../../tools/lib/test-folder.ts';

const env = process.env;
/** Draw in software: `BROWSER_TEST_GPU=0`, or a Linux computer without a graphics card. Slow, so the tests wait longer. */
export const SOFTWARE = env.BROWSER_TEST_GPU === '0' || (process.platform === 'linux' && !(existsSync('/dev/dri') && readdirSync('/dev/dri').some((f) => f.startsWith('renderD'))));
/** Tests at the same time: `BROWSER_TEST_WORKERS`, else half the processors, at most four. */
export const WORKERS = Number(env.BROWSER_TEST_WORKERS) || Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)));
/** A first port with `count` free ones from it, at random below the ports that the system hands out. */
export async function freePorts(count: number): Promise<number> {
  for (;;) {
    const first = 20_000 + Math.floor(Math.random() * 10_000);
    const servers: Server[] = [];
    try {
      for (let port = first; port < first + count; port++)
        servers.push(
          await new Promise<Server>((resolve, reject) => {
            const server = createServer().once('error', reject);
            server.listen(port, '127.0.0.1', () => resolve(server));
          }),
        );
      return first;
    } catch {
      // one of them is taken: try others
    } finally {
      for (const server of servers) server.close();
    }
  }
}

/** The first port (`BROWSER_TEST_PORT`, else free ones): the sample house; the workers' servers follow. Handed down in the environment. */
export const housePort = Number((env.BROWSER_TEST_PORT ||= String(await freePorts(WORKERS + 1))));
export const workerPort = (worker: number): number => housePort + 1 + worker;
/** Made by the first process that asks, which also removes it at its end; handed down in the environment. */
export const TEST_DIR = (env.BROWSER_TEST_DIR ??= testFolder('yourmap-browser-tests-'));
/** The user folder (races, results, players) of a worker's server. */
export const userFolder = (worker: number): string => path.join(TEST_DIR, `user-${worker}`);
