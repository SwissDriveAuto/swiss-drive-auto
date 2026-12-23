/**
 * The server of the browser tests, started by playwright.config.ts: makes the map (make-map.ts), builds the viewer and
 * serves it as `npm run viewer:preview` does, without https: one server for each worker, each with its own empty user
 * folder, and one without a map, which shows the sample house. All of it lives in the temporary folder `TEST_DIR`,
 * never in `data/`, and goes away at the end.
 */
import { rmSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { build, preview } from 'vite';
import { SAMPLE_HOUSE, viewerPackages } from '../package-server.ts';
import { makeMap } from './make-map.ts';
import { housePort, TEST_DIR, userFolder, WORKERS, workerPort } from './places.ts';

const root = path.resolve(import.meta.dirname, '..');
const outDir = path.join(TEST_DIR, 'dist');
const map = path.join(TEST_DIR, 'map');
// the block picker's folder (package-server.ts, `dataFolder`): never the real one
process.env.DATA_DIR = path.join(TEST_DIR, 'data');

// (vite ends the process on a signal)
process.on('exit', () => rmSync(TEST_DIR, { recursive: true, force: true }));

const serve = (port: number, dirs: Parameters<typeof viewerPackages>[0]) =>
  preview({ configFile: false, root, logLevel: 'warn', plugins: [viewerPackages(dirs)], build: { outDir }, preview: { host: '127.0.0.1', port, strictPort: true } });

await mkdir(process.env.DATA_DIR, { recursive: true });
await Promise.all([
  makeMap(map),
  build({ configFile: path.join(root, 'vite.config.ts'), logLevel: 'error', build: { outDir, emptyOutDir: true, chunkSizeWarningLimit: 10_000 } }),
]);
await serve(housePort, { house: SAMPLE_HOUSE, user: path.join(TEST_DIR, 'user-house') });
// the first worker's port answers last: the tests wait for it
for (let i = WORKERS - 1; i >= 0; i--) await serve(workerPort(i), { map, user: userFolder(i) });
