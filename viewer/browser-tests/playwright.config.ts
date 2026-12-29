/** The browser tests: `npm run test:browser` (viewer/README.md, "Browser tests"). */
import { defineConfig } from '@playwright/test';
import path from 'node:path';
import { takeRun } from './one-run.ts';
import { SOFTWARE, TEST_DIR, WORKERS, workerPort } from './places.ts';

// before Playwright empties `test-results`
takeRun(path.join(import.meta.dirname, '.running'));

export default defineConfig({
  testDir: import.meta.dirname,
  testMatch: '*.spec.ts',
  // Vite does not watch a folder of this name: else the server of object-page.spec.ts, whose root is viewer/, handles each write of a trace
  outputDir: path.join(import.meta.dirname, 'test-results'),
  workers: WORKERS,
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  timeout: SOFTWARE ? 300_000 : 60_000,
  expect: { timeout: SOFTWARE ? 60_000 : 15_000 },
  reporter: [['list']],
  use: {
    viewport: { width: 1280, height: 720 },
    locale: 'en-GB',
    launchOptions: { args: SOFTWARE ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [...(process.platform === 'linux' ? ['--use-angle=vulkan'] : []), '--enable-gpu', '--ignore-gpu-blocklist'] },
    // long enough for a computer that does other heavy work too
    actionTimeout: SOFTWARE ? 60_000 : 30_000,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `node ${JSON.stringify(path.join(import.meta.dirname, 'serve.ts'))}`,
    url: `http://127.0.0.1:${workerPort(0)}/packages.json`,
    env: { BROWSER_TEST_DIR: TEST_DIR },
    timeout: 120_000,
    reuseExistingServer: false,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
  },
});
