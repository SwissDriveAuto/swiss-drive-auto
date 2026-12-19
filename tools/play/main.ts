/**
 * Starts the game in one of the maps built on this computer:
 *
 *   npm run play                  the only map there is, else asks which one
 *   npm run play -- <name>        the map whose name has this in it
 *
 * The same as setting `MAP_DIR` and running `npm run viewer:dev`, without
 * having to know the folder or the shell's way to set a variable.
 */
import { spawn } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { isFormat } from '../lib/format-id.ts';
import { WORLD_FORMAT } from '../map/world/types.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

const USAGE = `Usage: npm run play -- [name] [options]

Starts the game in a map built on this computer and opens the browser. The name is the map's folder in
the data folder, or a part of it. Without a name: the only map, else a list to choose from.

Options:
  --at <E,N>         Start at this point instead of the map's middle.
  --list             Only show the maps.
  --lan              Let other devices in the network open the game (a headset); else only this computer.
  --no-open          Do not open the browser.
  --data-dir <path>  Data folder (default DATA_DIR, else ./data of the repository).
  -h, --help         Show this help.`;

export interface BuiltMap {
  name: string;
  dir: string;
}

/** The world packages in the data folder: `<data>/<name>` and `<data>/<name>/world`, by name. */
export async function builtMaps(dataDir: string): Promise<BuiltMap[]> {
  const out: BuiltMap[] = [];
  const names = (await readdir(dataDir, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => e.name);
  for (const name of names.sort())
    for (const dir of [path.join(dataDir, name), path.join(dataDir, name, 'world')]) {
      const text = await readFile(path.join(dir, 'manifest.json'), 'utf8').catch(() => undefined);
      if (text === undefined) continue;
      let format: unknown;
      try {
        format = (JSON.parse(text) as { format?: unknown }).format;
      } catch {
        continue; // half written: a build is running
      }
      if (isFormat(format, WORLD_FORMAT)) out.push({ name, dir });
    }
  return out;
}

/** The maps meant by a name: the one called so, else all with it in their name. */
export function matching(maps: readonly BuiltMap[], name: string): BuiltMap[] {
  const n = name.toLowerCase();
  const exact = maps.filter((m) => m.name.toLowerCase() === n);
  return exact.length ? exact : maps.filter((m) => m.name.toLowerCase().includes(n));
}

export interface PlayOptions {
  argv: string[];
  log?: (line: string) => void;
  /** Asks the player (undefined: nobody is there to answer). */
  ask?: ((question: string) => Promise<string>) | undefined;
  /** Runs the viewer's server with a map (replaceable in tests). */
  serve?: (mapDir: string, args: string[]) => Promise<number>;
}

export async function run(opts: PlayOptions): Promise<number> {
  const log = opts.log ?? console.log;
  const { values, positionals } = parseArgs({
    args: opts.argv,
    allowPositionals: true,
    options: { at: { type: 'string' }, list: { type: 'boolean' }, lan: { type: 'boolean' }, 'no-open': { type: 'boolean' }, 'data-dir': { type: 'string' }, help: { type: 'boolean', short: 'h' } },
  });
  if (values.help) {
    log(USAGE);
    return 0;
  }
  if (values.at !== undefined && !/^-?\d+(\.\d+)?(,-?\d+(\.\d+)?){1,3}$/.test(values.at)) throw new Error(`--at takes E,N in metres, not "${values.at}"`);
  const dataDir = path.resolve(values['data-dir'] ?? process.env.DATA_DIR ?? path.join(ROOT, 'data'));
  const maps = await builtMaps(dataDir);
  const list = (of: readonly BuiltMap[]): void => of.forEach((m, i) => log(`  ${i + 1}  ${m.name}`));
  if (!maps.length) {
    log(`No map in ${dataDir} yet. Build one with "npm run setup" (Switzerland) or "npm run osm:import" (anywhere else).`);
    return 1;
  }
  if (values.list) {
    list(maps);
    return 0;
  }
  let found = positionals[0] === undefined ? maps : matching(maps, positionals[0]);
  if (!found.length) {
    log(`No map is called "${positionals[0]}". There are:`);
    list(maps);
    return 1;
  }
  if (found.length > 1) {
    log('Which map?');
    list(found);
    const answer = (await opts.ask?.('Number or name: '))?.trim();
    if (!answer) return 1;
    const chosen = found[Number(answer) - 1];
    found = chosen ? [chosen] : matching(found, answer);
    if (found.length !== 1) {
      log(`"${answer}" is not one of them.`);
      return 1;
    }
  }
  const map = found[0]!;
  log(`Starting in ${map.name}. The browser may warn about the certificate: it is this computer's own. Ctrl+C stops the game.`);
  return (opts.serve ?? serve)(map.dir, [...(values.lan ? [] : ['--host', '127.0.0.1']), ...(values['no-open'] ? [] : ['--open', values.at ? `/?at=${values.at}` : '/'])]);
}

function serve(mapDir: string, args: string[]): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js'), '--config', path.join(ROOT, 'viewer', 'vite.config.ts'), ...args], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, MAP_DIR: mapDir } });
    child.on('error', reject);
    child.on('exit', (code) => resolve(code ?? 0));
  });
}

if (import.meta.main) {
  const terminal = process.stdin.isTTY ? createInterface({ input: process.stdin, output: process.stdout }) : undefined;
  run({ argv: process.argv.slice(2), ask: terminal && (async (q) => terminal.question(q).finally(() => terminal.close())) }).then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(`play: ${err instanceof Error ? err.message : String(err)}`);
      process.exit(2);
    },
  );
}
