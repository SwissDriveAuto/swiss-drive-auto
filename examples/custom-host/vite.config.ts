import path from 'node:path';
import { defineConfig } from 'vite';
import { viewerPackages, servedDirs } from '../../viewer/package-server.ts';

// The example host: its own page and entry; the world package is served at ./map/ by the viewer's dev server middleware
// (MAP_DIR, as for the local app), the sounds from the viewer's public folder.
export default defineConfig({
  root: import.meta.dirname,
  base: './',
  publicDir: path.join(import.meta.dirname, '../../viewer/public'),
  plugins: [viewerPackages({ ...servedDirs() })],
  server: { port: 5190, strictPort: true },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 2000 },
});
