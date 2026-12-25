/**
 * The benchmark from the command line (viewer/README.md, "Measuring the frame rate"):
 *
 *   npm run benchmark -- run --map <dir> --user <dir> [options]   starts the game in a headless Chromium on the real
 *                                                                  graphics card, runs the benchmark, saves the report
 *   npm run benchmark -- report <file> [<second file>] [--public] [--json]
 *
 * `run` starts the viewer's dev server (or uses `--url`), opens the game, refuses a software renderer, waits for the
 * report and stops what it started. The report is saved by the game in the user folder (`benchmarks/`).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { request } from 'node:https';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { PARKED_CARS_CHOICES, QUALITIES } from '../../viewer/src/graphics.ts';
import { SETTINGS_KEY } from '../../viewer/src/storage-keys.ts';
import { checkBenchmark, compareText, publicReport, reportText, sweepRows, type BenchmarkReport, type PartReport } from '../../viewer/src/benchmark-report.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

const USAGE = `Usage:
  npm run benchmark -- run --map <dir> --user <dir> [options]
      Starts the game in a headless Chromium on this computer's graphics card, runs the benchmark
      (a flight, a town drive and a fast drive, each cold and warm) and saves the report in the user
      folder (benchmarks/). Prints the report without positions.
  npm run benchmark -- report <file> [<second file>] [--public] [--json]
      Prints a report as a table, or compares two (* marks a change larger than the noise).
      --public leaves out the positions; --json prints the report itself.

Options of run:
  --map <dir>        The map (MAP_DIR): a world package or a folder of map blocks.
  --start <block>    The block whose frame the world takes, in a folder of blocks (MAP_START).
  --user <dir>       The user folder (USER_DIR). Use a copy, never your own one.
  --sweep            The sweep instead: what each kind of object costs (antialiasing in a second start).
  --route <id>       An own route instead (recorded while playing, in the user folder's routes/).
  --seconds <n>      Seconds of each part (default 60, the sweep's steps 20): a quick check compares only with
                     runs of the same length.
  --at <E,N>         Start the game over this point (the route does not depend on it).
  --url <url>        Use a viewer server that already runs instead of starting one.
  --port <n>         Port of the server it starts (default 5190).
  --size <w>x<h>     Window size (default 1280x720).
  --quality <name>   Graphics quality: lowest, low, medium or high (default: the game's, high).
  --resolution <r>   Render resolution, 0.25 to 1 × the screen's (default 1).
  --parked-cars <n>  Parked cars: many, few or none (default: the game's, few). Reports of before 25 December 2026
                     were measured with many.
  --browser <path>   Chromium to use (default: BENCHMARK_BROWSER, else Playwright's newest in ~/.cache/ms-playwright).
  --angle <name>     ANGLE backend (default vulkan; gl-egl also uses the graphics card).
  --capped           Keep the frame rate limited to the screen (default: unlimited, so faster frames show).
  --allow-software   Run on a software renderer too (its numbers say nothing about the graphics card).
  --headed           Show the browser window.
  -h, --help         Show this help.`;

type Log = (...lines: string[]) => void;

/** The page's `window.vt` (main.ts), as far as this tool uses it; `globalThis` in the page. */
interface PageGame {
  vt?: { ready: Promise<void>; renderer: { getContext(): { getExtension(name: string): { UNMASKED_RENDERER_WEBGL: number } | null; getParameter(p: number): unknown; RENDERER: number } }; benchmark(o: unknown): Promise<BenchmarkReport> };
}

/** A Chromium of Playwright: the one its version expects, else the newest installed. */
export function findChromium(cache = process.env.PLAYWRIGHT_BROWSERS_PATH ?? path.join(os.homedir(), '.cache', 'ms-playwright')): string | undefined {
  const dirs = existsSync(cache) ? readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)) : [];
  dirs.sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const d of dirs)
    for (const sub of ['chrome-linux64', 'chrome-linux']) {
      const exe = path.join(cache, d, sub, 'chrome');
      if (existsSync(exe)) return exe;
    }
  return undefined;
}

/** Whether a GPU name is a software renderer. */
export const isSoftware = (gpu: string): boolean => /swiftshader|llvmpipe|softpipe|software/i.test(gpu);

/** A folder's real path (links followed) where it exists, else its absolute path. */
const realDir = (dir: string): string => {
  const abs = path.resolve(dir);
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
};

/** Whether `dir` is the person's own user folder: `data/user` of this checkout (through its links) or `USER_DIR`. */
export function isOwnUserDir(dir: string, env: NodeJS.ProcessEnv = process.env, root = ROOT): boolean {
  const own = [path.join(root, 'data', 'user'), ...(env.USER_DIR?.trim() ? [path.resolve(root, env.USER_DIR.trim())] : [])].map(realDir);
  return own.includes(realDir(dir));
}

/** Resolves when nothing listens on the port (on 127.0.0.1); rejects when something does. */
function assertPortFree(port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', (err: NodeJS.ErrnoException) => reject(new Error(err.code === 'EADDRINUSE' ? `port ${port} is in use: give another --port, or --url of that server` : err.message)));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve()));
  });
}

function readReport(file: string): BenchmarkReport {
  return checkBenchmark(JSON.parse(readFileSync(file, 'utf8')));
}

/** Waits until the server answers (any status), at most `ms`. */
async function waitForServer(url: string, ms: number, server?: ChildProcess): Promise<void> {
  const until = Date.now() + ms;
  for (;;) {
    if (server && server.exitCode !== null) throw new Error(`the viewer server ended (code ${server.exitCode})`);
    const ok = await new Promise<boolean>((resolve) => {
      const req = request(new URL('packages.json', url), { rejectUnauthorized: false, timeout: 3000 }, (res) => {
        res.resume();
        resolve(true);
      });
      req.on('error', () => resolve(false));
      req.on('timeout', () => req.destroy());
      req.end();
    });
    if (ok) return;
    if (Date.now() > until) throw new Error(`the viewer server at ${url} did not answer within ${ms / 1000} s`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

/** PUTs a document to the viewer server's user storage (from Node: no Origin, so the server takes it); resolves with the HTTP status, 0 when unreachable. */
function putJson(url: URL, doc: unknown): Promise<number> {
  const body = JSON.stringify(doc);
  return new Promise((resolve) => {
    const req = request(url, { method: 'PUT', rejectUnauthorized: false, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, (res) => {
      res.resume();
      resolve(res.statusCode ?? 0);
    });
    req.on('error', () => resolve(0));
    req.end(body);
  });
}

/** The sweep's antialiasing: the baselines of a start without it, as one step of the sweep. */
export function withAntialias(report: BenchmarkReport, without: BenchmarkReport): BenchmarkReport {
  const base = without.parts.filter((p) => p.name === 'sweep' && !p.off);
  if (!base.length) return report;
  const avg = (f: (p: PartReport) => number | undefined) => {
    const v = base.map(f).filter((x): x is number => x !== undefined);
    return v.length === base.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 100) / 100 : undefined;
  };
  const first = base[0]!;
  const gpuMs = avg((p) => p.frames.gpuMs);
  const part: PartReport = { ...first, off: 'antialias', frames: { ...first.frames, avgFrameMs: avg((p) => p.frames.avgFrameMs)!, jsMs: avg((p) => p.frames.jsMs)!, ...(gpuMs !== undefined ? { gpuMs } : {}) } };
  const parts = [...report.parts, part];
  return { ...report, parts, sweep: sweepRows(parts) };
}

async function runBenchmark(values: Record<string, string | boolean | undefined>, log: Log): Promise<number> {
  const str = (k: string) => (typeof values[k] === 'string' ? (values[k] as string) : undefined);
  const map = str('map');
  const user = str('user');
  if (!str('url') && (!map || !user)) throw new Error('run needs --map and --user (or --url of a server that runs)');
  if (user && isOwnUserDir(user)) throw new Error('--user is your own user folder: copy it first (AGENTS.md, "Test in the viewer")');
  const seconds = str('seconds') === undefined ? {} : { seconds: Number(str('seconds')) };
  if (seconds.seconds !== undefined && !(seconds.seconds >= 1)) throw new Error('--seconds takes a number of seconds, at least 1');
  const [width, height] = (str('size') ?? '1280x720').split('x').map(Number) as [number, number];
  if (!(width > 0 && height > 0)) throw new Error('--size takes <width>x<height>');
  const quality = str('quality');
  if (quality !== undefined && !(QUALITIES as readonly string[]).includes(quality)) throw new Error(`--quality takes ${QUALITIES.join(', ')}`);
  const resolution = str('resolution') === undefined ? undefined : Number(str('resolution'));
  if (resolution !== undefined && !(resolution >= 0.25 && resolution <= 1)) throw new Error('--resolution takes a number from 0.25 to 1');
  const parked = str('parked-cars');
  const parkedCars = parked === undefined ? undefined : (PARKED_CARS_CHOICES as readonly string[]).indexOf(parked);
  if (parkedCars === -1) throw new Error(`--parked-cars takes ${PARKED_CARS_CHOICES.join(', ')}`);
  const angle = str('angle') ?? 'vulkan';
  const capped = !!values.capped;
  const headed = !!values.headed;
  const exe = str('browser') ?? process.env.BENCHMARK_BROWSER ?? findChromium();
  if (!exe || !existsSync(exe)) throw new Error('no Chromium found: install one with "npx playwright install chromium" or give --browser');

  let server: ChildProcess | undefined;
  const serverLog: string[] = [];
  let url = str('url');
  const { chromium } = await import('@playwright/test');
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  const stop = () => server?.exitCode === null && server.kill('SIGTERM');
  // Ctrl+C, a kill or a closed terminal: stop the server it started (Playwright closes the browser)
  for (const [signal, code] of [['SIGINT', 130], ['SIGTERM', 143], ['SIGHUP', 129]] as const)
    process.once(signal, () => {
      stop();
      process.exit(code);
    });
  try {
    if (!url) {
      const port = Number(str('port') ?? 5190);
      url = `https://127.0.0.1:${port}/`;
      // a server that runs there already would answer instead of this one, with its own map and user folder
      await assertPortFree(port);
      log(`starting the viewer on port ${port} with the map ${map}`);
      server = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), '--config', path.join(ROOT, 'viewer', 'vite.config.ts'), '--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
        cwd: ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, MAP_DIR: path.resolve(map!), USER_DIR: path.resolve(user!), ...(str('start') ? { MAP_START: str('start') } : {}) },
      });
      for (const s of [server.stdout!, server.stderr!]) s.on('data', (d: Buffer) => serverLog.push(d.toString()));
      await waitForServer(url, 120_000, server);
    }
    browser = await chromium.launch({
      executablePath: exe,
      headless: !headed,
      args: [...(headed ? [] : ['--headless=new']), `--use-angle=${angle}`, ...(angle === 'vulkan' ? ['--enable-features=Vulkan'] : []), '--ignore-gpu-blocklist', '--enable-gpu', ...(capped ? [] : ['--disable-gpu-vsync', '--disable-frame-rate-limit'])],
    });
    const extra = { runner: 'tools/benchmark', headless: !headed, angle, frameRate: capped ? 'limited to the screen' : 'unlimited' };
    const kind = values.sweep ? 'sweep' : str('route') ? 'route' : 'run';
    /** Opens the game with `query` and runs `opts` in it; resolves with the report. */
    const play = async (query: string, opts: Record<string, unknown>): Promise<BenchmarkReport> => {
      const context = await browser!.newContext({ ignoreHTTPSErrors: true, viewport: { width, height } });
      // they have no URL option: saved settings in the fresh browser profile
      const options = { ...(resolution === undefined ? {} : { resolution }), ...(parkedCars === undefined ? {} : { parkedCars }) };
      if (Object.keys(options).length) await context.addInitScript(([key, value]) => localStorage.setItem(key, value), [SETTINGS_KEY, JSON.stringify({ version: 1, options })] as const);
      const page = await context.newPage();
      page.on('pageerror', (err) => log(`[page error] ${err.message}`));
      page.on('console', (m) => {
        if (m.type() === 'error' || /\[viewer\] benchmark/.test(m.text())) log(`[page] ${m.text()}`);
      });
      const at = str('at');
      await page.goto(new URL(`?${[query, quality ? `quality=${quality}` : '', at ? `at=${at}` : ''].filter(Boolean).join('&')}`, url).href);
      await page.waitForFunction(() => !!(globalThis as PageGame).vt?.ready, undefined, { timeout: 180_000 });
      await page.evaluate(() => (globalThis as PageGame).vt!.ready);
      const gpu = await page.evaluate(() => {
        const gl = (globalThis as PageGame).vt!.renderer.getContext();
        const info = gl.getExtension('WEBGL_debug_renderer_info');
        return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
      });
      log(`graphics: ${gpu}`);
      if (isSoftware(gpu) && !values['allow-software']) throw new Error(`the browser renders in software (${gpu}): the numbers would be wrong. Try --angle gl-egl, or --allow-software`);
      log(`running the ${String(opts.kind)}${opts.save === false ? ' baselines' : ''}…`);
      const report = await page.evaluate((o) => (globalThis as PageGame).vt!.benchmark(o), opts);
      await context.close();
      return report;
    };
    let report = await play('', { kind, ...seconds, ...(str('route') ? { route: str('route') } : {}), extra });
    if (kind === 'sweep') {
      // antialiasing is chosen when the game starts: the baselines once more in a start without it
      const without = await play('antialias=0', { kind: 'sweep', items: [], save: false, ...seconds, extra });
      report = withAntialias(report, without);
      const status = await putJson(new URL(`api/user/benchmarks/${report.id}`, url), report);
      if (status !== 200) log(`the sweep's antialiasing could not be added to the saved report (HTTP ${status})`);
    }
    log('', ...reportText(publicReport(report)));
    // the folder as given: an absolute path would show the user name
    log('', `saved: ${user ? path.join(user, 'benchmarks', `${report.id}.json`) : `benchmarks/${report.id}.json in the server's user folder`}`);
    return 0;
  } catch (err) {
    if (serverLog.length) log('viewer server output:', ...serverLog.join('').split('\n').slice(-30));
    throw err;
  } finally {
    await browser?.close().catch(() => undefined);
    stop();
  }
}

export async function run(argv: string[], log: Log = (...lines: string[]) => lines.forEach((l) => console.log(l))): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      map: { type: 'string' },
      start: { type: 'string' },
      user: { type: 'string' },
      sweep: { type: 'boolean' },
      route: { type: 'string' },
      at: { type: 'string' },
      seconds: { type: 'string' },
      url: { type: 'string' },
      port: { type: 'string' },
      size: { type: 'string' },
      quality: { type: 'string' },
      resolution: { type: 'string' },
      'parked-cars': { type: 'string' },
      browser: { type: 'string' },
      angle: { type: 'string' },
      capped: { type: 'boolean' },
      'allow-software': { type: 'boolean' },
      headed: { type: 'boolean' },
      public: { type: 'boolean' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const [command, ...files] = positionals;
  if (values.help || !command) {
    log(USAGE);
    return command || values.help ? 0 : 1;
  }
  if (command === 'run') return runBenchmark(values, log);
  if (command !== 'report') throw new Error(`unknown command "${command}" (run or report)`);
  if (files.length < 1 || files.length > 2) throw new Error('report takes one file, or two to compare');
  const reports = files.map((f) => readReport(f)).map((r) => (values.public ? publicReport(r) : r));
  if (values.json) log(JSON.stringify(reports.length === 1 ? reports[0] : reports, null, 1));
  else log(...(reports.length === 1 ? reportText(reports[0]!, !values.public) : compareText(reports[0]!, reports[1]!)));
  return 0;
}

if (import.meta.main) {
  run(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(`benchmark: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(2);
    },
  );
}
