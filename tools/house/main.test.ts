import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readGlbInfo, writeGlb } from './gltf.ts';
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

  it('leaves the openings empty when interior.glb has doors, unless the plan asks for both', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'vt-house-'));
    assert.equal(cli(['import-sh3d', fileURLToPath(SAMPLE_HOME_XML), '--out', dir, '--anchor', '2600000,1200000']).code, 0);
    writeFileSync(path.join(dir, 'interior.glb'), writeGlb([{ name: 'leaf', extras: { door: { center: [0, 0, 0], radius: 1, angle: 1 } } }]));
    const build = (fillOpenings?: boolean) => {
      const file = path.join(dir, 'plan.json');
      writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), fillOpenings }));
      const { code, out } = cli(['build', dir]);
      assert.equal(code, 0, out);
      const { json } = readGlbInfo(readFileSync(path.join(dir, 'build', 'floor_0.glb')));
      return { doors: json.nodes.filter((n) => /^(door|window)/.test(n.name ?? '')).length, out };
    };
    const byDefault = build();
    assert.equal(byDefault.doors, 0);
    assert.match(byDefault.out, /openings stay empty/);
    assert.ok(build(true).doors > 0);
    const off = build(false);
    assert.equal(off.doors, 0);
    assert.doesNotMatch(off.out, /stay empty/);
  });
});
