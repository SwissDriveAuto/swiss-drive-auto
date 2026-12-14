import basicSsl from '@vitejs/plugin-basic-ssl';
import { defineConfig } from 'vite';
import { viewerPackages } from './package-server.ts';

// HTTPS on all interfaces: WebXR needs a secure context, and the headset loads the viewer over the LAN.
export default defineConfig({
  root: import.meta.dirname,
  base: './',
  plugins: [basicSsl({ name: 'your-map-your-rules-dev' }), viewerPackages()],
  server: { host: true, port: 5173 },
  preview: { host: true, port: 4173 },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022', chunkSizeWarningLimit: 1000 },
});
