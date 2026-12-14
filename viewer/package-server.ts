/**
 * Vite plugin that serves the packages the viewer shows (dev server and
 * `vite preview`), read in place and never copied, so the built viewer in
 * `viewer/dist` contains neither:
 *
 * - a house package at `/house/`, from `HOUSE_DIR` (relative to the
 *   repository root or absolute). Without `HOUSE_DIR` it is the fictional
 *   sample house, unless a map is served. When the manifest lists no GLBs
 *   or one is missing, the package is built first with `npm run house -- build`.
 * - a map package at `/village/`, from `MAP_DIR`: a world package (built with
 *   `npm run world:build`) or a village package (`npm run village:build`). The
 *   URL path keeps its old name; the viewer tells the two apart by the format.
 *
 * `/packages.json` says which of the two are served. User-made data (races,
 * best times, ghosts) is read and written under `/api/user/` in the folder
 * `USER_DIR` (default `data/user`), see user-storage.ts. The block picker's
 * API is under `/api/blocks/` (blocks-server.ts).
 */
import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import type { Connect, Plugin } from 'vite';
import type { Manifest } from '../tools/house/types.ts';
import { blocksApi } from './blocks-server.ts';
import { FileStore, userDir, userStorage } from './user-storage.ts';

export const REPO_ROOT = path.resolve(import.meta.dirname, '..');
export const SAMPLE_HOUSE = path.join(REPO_ROOT, 'examples', 'sample-house');

/** The house folder chosen at start-up. */
export function houseDir(env: NodeJS.ProcessEnv = process.env): string {
  const dir = env.HOUSE_DIR?.trim();
  return dir ? path.resolve(REPO_ROOT, dir) : SAMPLE_HOUSE;
}

/** The village folder chosen at start-up, if any. */
export function villageDir(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const dir = env.MAP_DIR?.trim();
  return dir ? path.resolve(REPO_ROOT, dir) : undefined;
}

/** What to serve: the village if given; the house if given, else the sample house only when there is no village. */
export function servedDirs(env: NodeJS.ProcessEnv = process.env): { house?: string; village?: string } {
  const village = villageDir(env);
  const house = env.HOUSE_DIR?.trim() || !village ? houseDir(env) : undefined;
  return { ...(house ? { house } : {}), ...(village ? { village } : {}) };
}

const TYPES: Record<string, string> = {
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.ktx2': 'image/ktx2',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.bin': 'application/octet-stream',
};
const IMAGE = new Set(['.ktx2', '.png', '.jpg', '.jpeg', '.webp']);
/** Binary data files: only the land cover and the terrain of a world package (`ground/`, `terrain/`). */
const DATA = new Set(['.bin']);

/**
 * Maps a request path below `/house/` to a file in `dir`, or undefined when it
 * is not one the viewer needs: only `.json` and `.glb` files, plus images
 * under `materials/`, so photos or source files kept next to the package are
 * never served.
 */
export function resolveHouseFile(dir: string, requestPath: string): string | undefined {
  return resolvePackageFile(dir, requestPath, (parts) => parts[0] === 'materials');
}

/**
 * Like resolveHouseFile for the map package: `.json` and `.glb` files, and
 * of a world package the land cover and the terrain heights (`.bin` files
 * under `ground/` and `terrain/`) and the imagery (images under `imagery/`).
 */
export function resolveVillageFile(dir: string, requestPath: string): string | undefined {
  return resolvePackageFile(dir, requestPath, (parts) => parts[0] === 'imagery', (parts) => parts[0] === 'ground' || parts[0] === 'terrain');
}

function resolvePackageFile(dir: string, requestPath: string, imagesAllowed: (parts: string[]) => boolean, dataAllowed: (parts: string[]) => boolean = () => false): string | undefined {
  let rel: string;
  try {
    rel = decodeURIComponent(requestPath.split('?')[0]!);
  } catch {
    return undefined;
  }
  rel = rel.replace(/^\/+/, '');
  const parts = rel.split('/');
  if (rel === '' || parts.some((p) => p === '..' || p === '' || p.startsWith('.')) || rel.includes('\\') || rel.includes('\0')) return undefined;
  const ext = path.extname(rel).toLowerCase();
  if (!(ext in TYPES)) return undefined;
  if (IMAGE.has(ext) && !imagesAllowed(parts)) return undefined;
  if (DATA.has(ext) && !dataAllowed(parts)) return undefined;
  const file = path.resolve(dir, rel);
  if (!file.startsWith(path.resolve(dir) + path.sep)) return undefined;
  return file;
}

/** Builds the package when its manifest lists no GLBs or a listed GLB is missing. */
export function ensureBuilt(dir: string, log: (msg: string) => void): void {
  const manifestFile = path.join(dir, 'manifest.json');
  if (!existsSync(manifestFile)) throw new Error(`no manifest.json in house folder ${dir}`);
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8')) as Manifest;
  const glbs = [...(manifest.floors ?? []).map((f) => f.glb), ...(manifest.roof ? [manifest.roof.glb] : [])];
  if (glbs.length > 0 && glbs.every((g) => existsSync(path.join(dir, g)))) return;
  log(`house package not built yet, running: npm run house -- build ${path.relative(REPO_ROOT, dir) || '.'}`);
  const r = spawnSync(process.execPath, [path.join(REPO_ROOT, 'tools', 'house', 'main.ts'), 'build', dir], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`house build failed for ${dir}`);
}

function serveFile(file: string, res: ServerResponse): void {
  res.statusCode = 200;
  res.setHeader('Content-Type', TYPES[path.extname(file).toLowerCase()]!);
  res.setHeader('Content-Length', String(statSync(file).size));
  res.setHeader('Cache-Control', 'no-store');
  createReadStream(file).pipe(res);
}

/** Serves `prefix` from `dir`; without a folder every request below `prefix` is a 404 (not Vite's index.html fallback). */
function middleware(prefix: string, dir: string | undefined, resolve: (dir: string, rel: string) => string | undefined): Connect.NextHandleFunction {
  return (req, res, next) => {
    const url = req.url ?? '';
    if (!url.startsWith(prefix)) return next();
    const file = dir ? resolve(dir, url.slice(prefix.length)) : undefined;
    if (!file || !existsSync(file) || !statSync(file).isFile()) {
      res.statusCode = 404;
      res.end('not found');
      return;
    }
    serveFile(file, res);
  };
}

function install(dirs: { house?: string; village?: string; user?: string }, use: (h: Connect.NextHandleFunction) => void, log: (m: string) => void): void {
  if (dirs.house) ensureBuilt(dirs.house, log);
  if (dirs.village && !existsSync(path.join(dirs.village, 'manifest.json'))) throw new Error(`no manifest.json in village folder ${dirs.village}; run npm run village:build`);
  // which packages there are, so the page asks only for those
  use((req, res, next) => {
    if ((req.url ?? '').split('?')[0] !== '/packages.json') return next();
    res.setHeader('Content-Type', TYPES['.json']!);
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ house: !!dirs.house, village: !!dirs.village, interior: !!dirs.house && existsSync(path.join(dirs.house, 'interior.glb')) }));
  });
  use(middleware('/house/', dirs.house, resolveHouseFile));
  use(middleware('/village/', dirs.village, resolveVillageFile));
  if (dirs.user) use(userStorage(new FileStore(dirs.user)));
  // the block picker (blocks.html): downloads, builds and the saved selection
  const dataDir = dataFolder();
  use(blocksApi({ dataDir, mapDir: path.join(dataDir, 'ch'), repo: REPO_ROOT }));
}

/** The data folder: DATA_DIR (relative to the repository root or absolute), else data/ in the repository. */
export function dataFolder(env: NodeJS.ProcessEnv = process.env): string {
  const dir = env.DATA_DIR?.trim();
  return dir ? path.resolve(REPO_ROOT, dir) : path.join(REPO_ROOT, 'data');
}

export function viewerPackages(dirs: { house?: string; village?: string; user?: string } = { ...servedDirs(), user: userDir(REPO_ROOT) }): Plugin {
  return {
    name: 'your-map-your-rules-packages',
    configureServer(server) {
      const log = (m: string) => server.config.logger.info(m);
      install(dirs, (h) => server.middlewares.use(h), log);
      server.httpServer?.once('listening', () => {
        const lines = [dirs.village ? `Map package: ${dirs.village}` : '', dirs.house ? `House package: ${dirs.house}` : '', dirs.user ? `User data (races): ${dirs.user}` : ''].filter(Boolean);
        log(`\n  ${lines.join('\n  ')}\n  On the Quest, open the Network URL below (https, accept the certificate warning).\n`);
      });
    },
    configurePreviewServer(server) {
      install(dirs, (h) => server.middlewares.use(h), (m) => server.config.logger.info(m));
    },
  };
}
