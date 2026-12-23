/** `npm run object -- show`: serves the page viewer/object.html with one object, for this computer only. */
import path from 'node:path';
import type { ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { MODEL_GLB, OBJECT_JSON } from './check.ts';
import { checkPath } from './files.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
/** Where the page finds the object. */
const BASE = '/object/';

/**
 * Gives the page `object/object.json` and `object/model.glb`. The object is read and checked again for each load of the
 * page, so a reload shows a change; with a problem the page gets the list of problems and not the model.
 */
export function objectFiles(target: string): Plugin {
  const answer = (res: ServerResponse, status: number, type: string, body: string | Uint8Array): void => {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(body);
  };
  return {
    name: 'object-files',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const file = req.url?.split('?')[0];
        if (file !== BASE + OBJECT_JSON && file !== BASE + MODEL_GLB) return next();
        checkPath(target)
          .then(({ files, problems }) => {
            if (!files) answer(res, 422, 'application/json', JSON.stringify(problems));
            else if (file.endsWith(OBJECT_JSON)) answer(res, 200, 'application/json', files.get(OBJECT_JSON)!);
            else answer(res, 200, 'model/gltf-binary', files.get(MODEL_GLB)!);
          })
          .catch((err: Error) => answer(res, 500, 'text/plain; charset=utf-8', err.message));
      });
    },
  };
}

/** Starts the server; it runs until the process ends, or until the function that it returns is called. */
export async function showObject(target: string, { port, open, log }: { port: number; open: boolean; log: (line: string) => void }): Promise<() => Promise<void>> {
  const { createServer } = await import('vite');
  const server = await createServer({
    configFile: false,
    root: path.join(ROOT, 'viewer'),
    logLevel: 'warn',
    // (a cache of its own: the game may be running from the same folder)
    cacheDir: path.join(ROOT, 'node_modules', '.vite-object'),
    plugins: [objectFiles(target)],
    server: { host: '127.0.0.1', port, strictPort: true, open: open ? '/object.html' : false },
  });
  await server.listen();
  log(`Open http://127.0.0.1:${port}/object.html (Ctrl+C stops it).`);
  return () => server.close();
}
