/**
 * Vite plugin that serves the packages the viewer shows (dev server and
 * `vite preview`), read in place and never copied, so the built viewer in
 * `viewer/dist` contains neither:
 *
 * - a house package at `/house/`, from `HOUSE_DIR` (relative to the
 *   repository root or absolute). Without `HOUSE_DIR` it is the fictional
 *   sample house, unless a map is served. When the manifest lists no GLBs
 *   or one is missing, the package is built first with `npm run house -- build`.
 * - a map package at `/map/`, from `MAP_DIR`: a world package (built with
 *   `npm run map:world`).
 *   When `MAP_DIR` is a folder of map blocks (`data/ch`), the built blocks are
 *   served as one world (stitch.ts), in the frame of block `MAP_START`
 *   (default: the first).
 *
 * `/packages.json` says which of the two are served, the name of the file with the furniture (`interior`), and whether there
 * is a workshop for more objects (`WORKSHOP_URL`, workshop-server.ts). User-made data (races,
 * best times, ghosts) is read and written under `/api/user/` in the folder
 * `USER_DIR` (default `data/user`), see user-storage.ts; the vehicles in its
 * `vehicles/` are served at `/vehicles/` (vehicles-server.ts). The block picker's
 * API is under `/api/blocks/` (blocks-server.ts).
 */
import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import type { Connect, Plugin } from 'vite';
import { INTERIOR_FILES, type Manifest } from '../tools/house/types.ts';
import { blocksApi } from './blocks-server.ts';
import { isBlocksFolder, readBlocks, StitchedWorld } from './stitch.ts';
import { vehiclesMiddleware } from './vehicles-server.ts';
import { FileStore, userDir, userStorage } from './user-storage.ts';
import { webSource } from '../tools/workshop/source.ts';
import { workshopAddress, WorkshopServer } from './workshop-server.ts';

export const REPO_ROOT = path.resolve(import.meta.dirname, '..');
export const SAMPLE_HOUSE = path.join(REPO_ROOT, 'examples', 'sample-house');

/** The house folder chosen at start-up. */
export function houseDir(env: NodeJS.ProcessEnv = process.env): string {
  const dir = env.HOUSE_DIR?.trim();
  return dir ? path.resolve(REPO_ROOT, dir) : SAMPLE_HOUSE;
}

/** The map folder chosen at start-up, if any. */
export function mapDir(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const dir = env.MAP_DIR?.trim();
  return dir ? path.resolve(REPO_ROOT, dir) : undefined;
}

/** What to serve: the map if given; the house if given, else the sample house only when there is no map. */
export function servedDirs(env: NodeJS.ProcessEnv = process.env): { house?: string; map?: string } {
  const map = mapDir(env);
  const house = env.HOUSE_DIR?.trim() || !map ? houseDir(env) : undefined;
  return { ...(house ? { house } : {}), ...(map ? { map } : {}) };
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
export function resolveMapFile(dir: string, requestPath: string): string | undefined {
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

/**
 * Serves the built blocks in `dir` as one world package at `prefix`. The
 * stitch is made again on every request for the manifest, so a block built
 * while the server runs appears after a reload.
 */
export function stitchedMiddleware(prefix: string, dir: string, start: string | undefined, log: (m: string) => void): Connect.NextHandleFunction {
  let world: StitchedWorld | undefined;
  const restitch = () => {
    world = new StitchedWorld(readBlocks(dir), start);
    if (world.skipped.length) log(`blocks left out (another grid or format): ${world.skipped.join(', ')}`);
    return world;
  };
  return (req, res, next) => {
    const url = req.url ?? '';
    if (!url.startsWith(prefix)) return next();
    let rel: string;
    try {
      rel = decodeURIComponent(url.slice(prefix.length).split('?')[0]!);
    } catch {
      rel = '';
    }
    const notFound = () => {
      res.statusCode = 404;
      res.end('not found');
    };
    if (rel.split('/').some((p) => p === '..' || p.startsWith('.'))) return notFound();
    try {
      const w = rel === 'manifest.json' || !world ? restitch() : world;
      const body = rel === 'manifest.json' ? Buffer.from(JSON.stringify(w.manifest)) : (() => {
        const route = w.route(rel);
        return route && w.read(route);
      })();
      if (!body) return notFound();
      res.statusCode = 200;
      res.setHeader('Content-Type', TYPES[path.extname(rel).toLowerCase()] ?? 'application/octet-stream');
      res.setHeader('Content-Length', String(body.byteLength));
      res.setHeader('Cache-Control', 'no-store');
      res.end(body);
    } catch (err) {
      log(`stitch: ${rel}: ${err instanceof Error ? err.message : String(err)}`);
      res.statusCode = 500;
      res.end('stitch failed');
    }
  };
}

/** The server of the workshop objects; undefined without an address or a user folder. */
function openWorkshop({ user, workshop }: Served, log: (m: string) => void): WorkshopServer | undefined {
  if (!user || !workshop) return undefined;
  try {
    const landmarks = JSON.parse(readFileSync(path.join(import.meta.dirname, 'public', 'models', 'landmarks', 'index.json'), 'utf8')) as { id: string }[];
    return new WorkshopServer({ userDir: user, source: webSource(workshop), landmarks: new Set(landmarks.map((l) => l.id)), log });
  } catch (err) {
    log(`no workshop objects, WORKSHOP_URL cannot be used: ${err instanceof Error ? err.message : String(err)}`);
    return undefined;
  }
}

/** What the server serves: folders, and the address of the workshop. */
interface Served {
  house?: string;
  map?: string;
  user?: string;
  workshop?: string;
}

/** Returns what to do when the server closes. */
function install(dirs: Served, use: (h: Connect.NextHandleFunction) => void, log: (m: string) => void): () => void {
  if (dirs.house) ensureBuilt(dirs.house, log);
  const blocks = !!dirs.map && isBlocksFolder(dirs.map);
  if (dirs.map && !blocks && !existsSync(path.join(dirs.map, 'manifest.json'))) throw new Error(`no manifest.json and no built blocks in map folder ${dirs.map}; run npm run map:world or npm run blocks -- build`);
  const workshop = openWorkshop(dirs, log);
  // which packages there are, so the page asks only for those
  use((req, res, next) => {
    if ((req.url ?? '').split('?')[0] !== '/packages.json') return next();
    res.setHeader('Content-Type', TYPES['.json']!);
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify({ house: !!dirs.house, map: !!dirs.map, interior: INTERIOR_FILES.find((f) => dirs.house && existsSync(path.join(dirs.house, f))) ?? false, workshop: !!workshop }));
  });
  use(middleware('/house/', dirs.house, resolveHouseFile));
  if (blocks) {
    const start = process.env.MAP_START?.trim() || undefined;
    log(`map blocks in ${dirs.map}: ${readBlocks(dirs.map!).map((b) => b.id).join(', ')}${start ? `, starting in ${start}` : ''}`);
    use(stitchedMiddleware('/map/', dirs.map!, start, log));
  } else use(middleware('/map/', dirs.map, resolveMapFile));
  if (dirs.user) {
    use(userStorage(new FileStore(dirs.user)));
    use(vehiclesMiddleware(dirs.user));
  }
  if (workshop) use(workshop.middleware);
  // the block picker (blocks.html): downloads, builds and the saved selection
  const dataDir = dataFolder();
  use(blocksApi({ dataDir, mapDir: path.join(dataDir, 'ch'), repo: REPO_ROOT }));
  return () => workshop?.stop();
}

/** The data folder: DATA_DIR (relative to the repository root or absolute), else data/ in the repository. */
export function dataFolder(env: NodeJS.ProcessEnv = process.env): string {
  const dir = env.DATA_DIR?.trim();
  return dir ? path.resolve(REPO_ROOT, dir) : path.join(REPO_ROOT, 'data');
}

export function viewerPackages(dirs: Served = { ...servedDirs(), user: userDir(REPO_ROOT), workshop: workshopAddress(REPO_ROOT) }): Plugin {
  return {
    name: 'your-map-your-rules-packages',
    configureServer(server) {
      const log = (m: string) => server.config.logger.info(m);
      server.httpServer?.once('close', install(dirs, (h) => server.middlewares.use(h), log));
      server.httpServer?.once('listening', () => {
        const lines = [dirs.map ? `Map package: ${dirs.map}` : '', dirs.house ? `House package: ${dirs.house}` : '', dirs.user ? `User data (races): ${dirs.user}` : ''].filter(Boolean);
        log(`\n  ${lines.join('\n  ')}\n  On the Quest, open the Network URL below (https, accept the certificate warning).\n`);
      });
    },
    configurePreviewServer(server) {
      server.httpServer.once('close', install(dirs, (h) => server.middlewares.use(h), (m) => server.config.logger.info(m)));
    },
  };
}
