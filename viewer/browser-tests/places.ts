/** Where the browser tests run: ports, workers and the temporary folder, the same in the runner, its workers and the server. */
import { existsSync, readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { testFolder } from '../../tools/lib/test-folder.ts';

const env = process.env;
/** Draw in software: `BROWSER_TEST_GPU=0`, or a Linux computer without a graphics card. Slow, so the tests wait longer. */
export const SOFTWARE = env.BROWSER_TEST_GPU === '0' || (process.platform === 'linux' && !(existsSync('/dev/dri') && readdirSync('/dev/dri').some((f) => f.startsWith('renderD'))));
/** Tests at the same time: `BROWSER_TEST_WORKERS`, else half the processors, at most four. */
export const WORKERS = Number(env.BROWSER_TEST_WORKERS) || Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)));
/** The first port (`BROWSER_TEST_PORT`): the sample house; the workers' servers follow. */
export const housePort = Number(env.BROWSER_TEST_PORT) || 5400;
export const workerPort = (worker: number): number => housePort + 1 + worker;
/** Made by the first process that asks, which also removes it at its end; handed down in the environment. */
export const TEST_DIR = (env.BROWSER_TEST_DIR ??= testFolder('yourmap-browser-tests-'));
/** The user folder (races, results, players) of a worker's server. */
export const userFolder = (worker: number): string => path.join(TEST_DIR, `user-${worker}`);
