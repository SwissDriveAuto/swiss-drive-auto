/**
 * Vite plugin that serves one house package folder at `/house/` (dev server
 * and `vite preview`). The folder is read in place and never copied: the
 * built viewer in `viewer/dist` contains no house.
 *
 * The folder comes from `VT_HOUSE_DIR` (relative to the repository root or
 * absolute) and defaults to the fictional sample house. When the manifest
 * lists no GLBs or one is missing, the package is built first with
 * `npm run house -- build`.
 */
import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import type { Connect, Plugin } from 'vite';
import type { Manifest } from '../tools/house/types.ts';

export const REPO_ROOT = path.resolve(import.meta.dirname, '..');
export const SAMPLE_HOUSE = path.join(REPO_ROOT, 'examples', 'sample-house');

/** The house folder chosen at start-up. */
export function houseDir(env: NodeJS.ProcessEnv = process.env): string {
  const dir = env.VT_HOUSE_DIR?.trim();
  return dir ? path.resolve(REPO_ROOT, dir) : SAMPLE_HOUSE;
}

const TYPES: Record<string, string> = {
  '.json': 'application/json; charset=utf-8',
  '.glb': 'model/gltf-binary',
  '.ktx2': 'image/ktx2',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};
const IMAGE = new Set(['.ktx2', '.png', '.jpg', '.jpeg', '.webp']);

/**
 * Maps a request path below `/house/` to a file in `dir`, or undefined when it
 * is not one the viewer needs: only `.json` and `.glb` files, plus images
 * under `materials/`, so photos or source files kept next to the package are
 * never served.
 */
export function resolveHouseFile(dir: string, requestPath: string): string | undefined {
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
  if (IMAGE.has(ext) && parts[0] !== 'materials') return undefined;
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

function middleware(dir: string): Connect.NextHandleFunction {
  return (req, res, next) => {
    const url = req.url ?? '';
    if (!url.startsWith('/house/')) return next();
    const file = resolveHouseFile(dir, url.slice('/house/'.length));
    if (!file || !existsSync(file) || !statSync(file).isFile()) {
      res.statusCode = 404;
      res.end('not found');
      return;
    }
    serveFile(file, res);
  };
}

export function housePackage(dir = houseDir()): Plugin {
  return {
    name: 'village-twin-house-package',
    configureServer(server) {
      ensureBuilt(dir, (m) => server.config.logger.info(m));
      server.middlewares.use(middleware(dir));
      server.httpServer?.once('listening', () => {
        server.config.logger.info(`\n  House package: ${dir}\n  On the Quest, open the Network URL below (https, accept the certificate warning).\n`);
      });
    },
    configurePreviewServer(server) {
      ensureBuilt(dir, (m) => server.config.logger.info(m));
      server.middlewares.use(middleware(dir));
    },
  };
}
