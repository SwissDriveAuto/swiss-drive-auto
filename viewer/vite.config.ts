import basicSsl from '@vitejs/plugin-basic-ssl';
import path from 'node:path';
import { defineConfig } from 'vite';
import { viewerPackages } from './package-server.ts';

// HTTPS on all interfaces: WebXR needs a secure context, and the headset loads the viewer over the LAN.
export default defineConfig({
  root: import.meta.dirname,
  base: './',
  plugins: [basicSsl({ name: 'your-map-your-rules-dev' }), viewerPackages()],
  server: { host: true, port: 5173 },
  preview: { host: true, port: 4173 },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 1000,
    // the world, and the block picker
    rollupOptions: { input: { main: path.join(import.meta.dirname, 'index.html'), blocks: path.join(import.meta.dirname, 'blocks.html') } },
  },
});
