#!/usr/bin/env node
/** object — checks and shows a 3D object made for the map. See docs/make-an-object.md. */
import { parseArgs } from 'node:util';
import { LOOK_YOURSELF, realityToShow, type ObjectReport } from './check.ts';
import { checkPath } from './files.ts';
import { bytesText, type Finding } from './report.ts';
import { showObject } from './show.ts';

const USAGE = `Usage: npm run object -- <command> <folder or zip>

Commands:
  check <folder or zip>
      Tests the object against the standard (docs/make-an-object.md) and says how to correct
      each problem. Exit code 1 when there is one.

  show <folder or zip> [--port <n>] [--no-open]
      Checks the object, then shows it in the browser on a flat ground, beside a car and a
      person. Reload the page after a change. Only this computer can open it.
      --port <n>    Default 5280.
      --no-open     Do not open the browser.

  -h, --help        Show this help.`;

export interface RunOptions {
  argv: string[];
  log?: (line: string) => void;
  /** Serves the page (replaceable in tests). */
  show?: (...args: Parameters<typeof showObject>) => Promise<unknown>;
}

/** The report as lines of text. */
export function formatReport({ problems, notes, object, model }: ObjectReport): string[] {
  const lines = (kind: string, list: readonly Finding[]): string[] => list.flatMap((f) => [`${kind}  ${f.where}: ${f.problem}`, `         ${f.fix}`]);
  const facts = model && `${model.triangles} triangles, ${model.materials} material(s), ${model.images.length ? model.images.map((i) => `image ${i.width} × ${i.height}`).join(', ') : 'no image'}, ${bytesText(model.bytes)}`;
  const shown = object && realityToShow(object);
  return [
    ...lines('problem', problems),
    ...lines('note   ', notes),
    ...(facts ? [`model.glb: ${facts}`] : []),
    ...(shown ? [`Shown as: outside ${shown.outside}${shown.inside ? `, inside ${shown.inside}` : ''}. Look yourself if that is true: the check cannot see it.`] : []),
    object ? `OK: "${object.name}" (${object.id}) fits the standard. ${LOOK_YOURSELF}` : `Not yet: ${problems.length} problem(s) to correct.`,
  ];
}

/** Runs the command line; returns the exit code. */
export async function run(opts: RunOptions): Promise<number> {
  const log = opts.log ?? ((l: string) => console.log(l));
  try {
    const { values, positionals } = parseArgs({ args: opts.argv, allowPositionals: true, options: { port: { type: 'string' }, 'no-open': { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } });
    const [command, target, ...more] = positionals;
    if (values.help || !command) {
      log(USAGE);
      return values.help ? 0 : 1;
    }
    if (!['check', 'show'].includes(command)) throw new Error(`unknown command "${command}" (see --help)`);
    if (!target || more.length) throw new Error(`${command} needs one folder or zip`);
    const port = Number(values.port ?? 5280);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('--port needs a number from 1 to 65535');
    const report = await checkPath(target);
    for (const line of formatReport(report)) log(line);
    if (!report.object) return 1;
    if (command === 'show') await (opts.show ?? showObject)(target, { port, open: !values['no-open'], log });
    return 0;
  } catch (err) {
    log(`Error: ${(err as Error).message}`);
    return 1;
  }
}

if (import.meta.main) process.exitCode = await run({ argv: process.argv.slice(2) });
