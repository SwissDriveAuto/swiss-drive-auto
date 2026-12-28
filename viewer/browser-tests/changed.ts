/**
 * `npm run test:browser:changed`: the browser tests of the areas that this branch touches, and the core (areas.ts).
 *
 *   npm run test:browser:changed                    compares with origin/main (or main), what is not committed included
 *   npm run test:browser:changed -- --list          says what would run, and why
 *   npm run test:browser:changed -- --base <ref>    compares with another branch or commit
 *   npm run test:browser:changed -- --areas a,b     these areas and the core, whatever changed (for a small release)
 */
import { execFileSync, spawnSync } from 'node:child_process';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { AREAS, grepOf, planOf, readImporters, testsOf, type Area, type Plan } from './areas.ts';

const root = path.resolve(import.meta.dirname, '../..');
const git = (...args: string[]): string => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const lines = (text: string): string[] => text.split('\0').filter(Boolean);

const { values } = parseArgs({ options: { list: { type: 'boolean' }, base: { type: 'string' }, areas: { type: 'string' } } });

function defaultBase(): string {
  for (const ref of ['origin/main', 'main'])
    try {
      return git('rev-parse', '--verify', '--quiet', ref) && ref;
    } catch {
      // the next one
    }
  throw new Error('there is no branch main to compare with: give one with --base <ref>');
}

function planOfBranch(): Plan {
  const base = values.base ?? defaultBase();
  const from = git('merge-base', base, 'HEAD').trim();
  // (a file that moved counts with its old and its new name)
  const changed = [...new Set([...lines(git('diff', '--name-only', '--no-renames', '-z', from)), ...lines(git('ls-files', '--others', '--exclude-standard', '-z'))])].sort();
  const plan = planOf(changed, readImporters(root));
  console.log([`Changed since ${base} (${from.slice(0, 8)}):`, ...(changed.length ? plan.why : ['nothing'])].join('\n  '));
  return plan;
}

function planOfAreas(names: string): Plan {
  const areas = names.split(',').map((a) => a.trim());
  const unknown = areas.filter((a) => !AREAS.has(a));
  if (unknown.length) throw new Error(`no such area: ${unknown.join(', ')}. The areas are ${[...AREAS].sort().join(', ')}`);
  return { run: testsOf(areas as Area[]).sort(), why: [], missing: [] };
}

const plan = values.areas === undefined ? planOfBranch() : planOfAreas(values.areas);
console.log(plan.run === 'all' ? 'All browser tests.' : plan.run === 'none' ? 'No browser test is needed.' : `The core and ${plan.run.length} test files: ${plan.run.join(' ')}`);
if (plan.missing.length) console.log(`These files are not in the table (viewer/browser-tests/areas.ts), so all tests run for them. Add a row when you know which tests see the file:\n  ${plan.missing.join('\n  ')}`);

if (!values.list && plan.run !== 'none') {
  const cli = path.join(root, 'node_modules/@playwright/test/cli.js');
  const { status } = spawnSync(process.execPath, [cli, 'test', '--config', path.join(import.meta.dirname, 'playwright.config.ts'), ...(plan.run === 'all' ? [] : ['--grep', grepOf(plan.run)])], { cwd: root, stdio: 'inherit' });
  process.exitCode = status ?? 1;
}
