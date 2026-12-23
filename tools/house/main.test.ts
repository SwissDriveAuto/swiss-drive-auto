import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { run } from './main.ts';
import { SAMPLE_HOME_XML } from './test-helpers.ts';

function cli(argv: string[]): { code: number; out: string } {
  const lines: string[] = [];
  const code = run({ argv, log: (l) => lines.push(l) });
  return { code, out: lines.join('\n') };
}

describe('house CLI', () => {
  it('runs import-sh3d → validate → build', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'vt-house-'));
    const xml = fileURLToPath(SAMPLE_HOME_XML);
    const imp = cli(['import-sh3d', xml, '--out', dir, '--anchor', '2600000,1200000']);
    assert.equal(imp.code, 0, imp.out);
    assert.match(imp.out, /Imported 2 level\(s\)/);

    const again = cli(['import-sh3d', xml, '--out', dir, '--anchor', '2600000,1200000']);
    assert.equal(again.code, 1);
    assert.match(again.out, /--force/);

    const val = cli(['validate', dir]);
    assert.equal(val.code, 0, val.out);

    const build = cli(['build', dir]);
    assert.equal(build.code, 0, build.out);
    assert.ok(existsSync(path.join(dir, 'build', 'floor_0.glb')));
    assert.ok(existsSync(path.join(dir, 'build', 'floor_1.glb')));
    assert.ok(existsSync(path.join(dir, 'build', 'roof.glb')));
    assert.deepEqual(readdirSync(path.join(dir, 'build')).length, 3);
    const manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    assert.deepEqual(
      manifest.floors.map((f: { glb: string }) => f.glb),
      ['build/floor_0.glb', 'build/floor_1.glb'],
    );
  });

  it('needs an anchor for import and reports unknown commands', () => {
    assert.equal(cli(['import-sh3d', 'x.xml', '--out', 'y']).code, 1);
    assert.equal(cli(['nope']).code, 1);
    assert.equal(cli(['--help']).code, 0);
  });
});
