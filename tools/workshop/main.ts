#!/usr/bin/env node
/** workshop — downloads objects of the workshop into a folder. See README.md. */
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { bytesText, cleanText } from '../object/report.ts';
import { WorkshopError } from './errors.ts';
import { readObjects, removeObjects, type Note, type WorkshopObjects } from './folder.ts';
import { ALL, LIST_LIMITS, parseList, type Choice } from './list.ts';
import { webSource } from './source.ts';
import { updateObjects } from './update.ts';

const USAGE = `Usage: npm run workshop -- <command> <folder>

Commands:
  update <folder> [--list <file>] [--from <address>] [--release <id>]
      Downloads what is new or changed, checks it, and removes what is gone. Ctrl+C stops it;
      the next update goes on from there.
      --list <file>     Only the objects of this list file. Without it: all objects.
      --from <address>  Where the releases are. Default: WORKSHOP_URL (environment or .env).
      --release <id>    This release instead of the newest: its id, or the first 8 signs of it.

  show <folder>         The objects that are there. Needs no connection.
  credits <folder>      Their credits, as text.
  remove <folder>       Removes the objects. Files that are not from the workshop stay.

  -h, --help            Show this help.`;

/** A long list of notes says no more than a short one. */
const MAX_NOTES = 50;

const noteLine = ({ id, kept, text }: Note): string => `note  ${id ? `${id}: ` : ''}${cleanText(text)}${kept ? ' (the version from before stays)' : ''}`;
function lines({ release, objects, notes }: WorkshopObjects): string[] {
  return [
    `Release ${release}`,
    ...objects.map(({ object, model }) => `  ${object.id}: ${cleanText(object.name)}, ${cleanText(object.author)}, ${object.licence}, ${bytesText(model.size)}`),
    ...notes.slice(0, MAX_NOTES).map(noteLine),
    ...(notes.length > MAX_NOTES ? [`and ${notes.length - MAX_NOTES} more note(s)`] : []),
    `${objects.length} object(s)`,
  ];
}

async function choiceOf(list: string | undefined): Promise<Choice> {
  if (list === undefined) return ALL;
  if ((await stat(list)).size > LIST_LIMITS.bytes) throw new WorkshopError('list', 'the list file is not valid: it is larger than 1 MB');
  return parseList(await readFile(list));
}

/** Runs the command line; returns the exit code. */
export async function run(argv: string[], log: (line: string) => void = console.log, env: NodeJS.ProcessEnv = process.env, signal?: AbortSignal): Promise<number> {
  try {
    const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { list: { type: 'string' }, from: { type: 'string' }, release: { type: 'string' }, help: { type: 'boolean', short: 'h' } } });
    const [command, folder, ...more] = positionals;
    if (values.help || !command) {
      log(USAGE);
      return values.help ? 0 : 1;
    }
    if (!['update', 'show', 'credits', 'remove'].includes(command)) throw new Error(`unknown command "${command}" (see --help)`);
    if (!folder || more.length) throw new Error(`${command} needs one folder`);
    if (command === 'remove') {
      await removeObjects(folder);
      log('The objects of the workshop are removed.');
      return 0;
    }
    if (command === 'update') {
      const address = values.from ?? env.WORKSHOP_URL?.trim();
      if (!address) throw new WorkshopError('address', 'no address: set WORKSHOP_URL, or use --from <address>');
      let files = 0;
      const { changes, downloaded, ...now } = await updateObjects({
        dir: folder,
        source: webSource(address),
        choice: await choiceOf(values.list),
        release: values.release,
        signal,
        onProgress: (p) => {
          if (p.files === files) return;
          files = p.files;
          log(`${p.files} of ${p.allFiles} files, ${bytesText(p.bytes)} of ${bytesText(p.allBytes)}`);
        },
      });
      for (const line of lines(now)) log(line);
      log(`${changes.new.length} new, ${changes.changed.length} changed, ${changes.removed.length} removed. Downloaded: ${downloaded.files} file(s), ${bytesText(downloaded.bytes)}.`);
      return 0;
    }
    const found = await readObjects(folder);
    if (!found) throw new Error('no objects were downloaded into this folder yet');
    if (command === 'credits') log(found.credits);
    else for (const line of lines(found)) log(line);
    return 0;
  } catch (err) {
    log(`Error: ${(err as Error).message}`);
    return 1;
  }
}

if (import.meta.main) {
  if (existsSync('.env')) process.loadEnvFile('.env');
  const stop = new AbortController();
  process.once('SIGINT', () => stop.abort());
  process.exitCode = await run(process.argv.slice(2), console.log, process.env, stop.signal);
}
