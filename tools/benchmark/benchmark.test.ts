import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { FrameRecorder, sweepRows, type BenchmarkReport, type SweepItem } from '../../viewer/src/benchmark-report.ts';
import { isOwnUserDir, isSoftware, run, withAntialias } from './main.ts';

/** A sweep report with baselines of `base` ms and the steps given (fictional numbers). */
function sweep(base: number, steps: [SweepItem, number][] = []): BenchmarkReport {
  const r = new FrameRecorder(() => undefined);
  for (const [off, ms] of [[undefined, base], ...steps, [undefined, base]] as [SweepItem | undefined, number][]) {
    r.begin('sweep', { ...(off ? { off } : {}), path: { length: 300, start: [10, 20], end: [30, 40] } });
    for (let i = 0; i < 300; i++) r.frame({ frameMs: ms, jsMs: 1, calls: 10, triangles: 1000, mode: 'drive', x: i, y: 0, z: 0, waiting: false });
    r.end();
  }
  const header = { gpu: 'Test GPU', software: false, gpuTimer: false, browser: 'test', window: { width: 800, height: 600 }, pixelRatio: 1, devicePixelRatio: 1, quality: 'high', settings: {}, map: { revision: '00000000', blocks: 1, data: '' }, game: '0.0.0' };
  return { format: 'yourmap-benchmark', version: 1, id: 'sweep-20260101-000000', created: '2026-01-01T00:00:00.000Z', kind: 'sweep', header, parts: r.parts, sweep: sweepRows(r.parts), rows: r.rows };
}

describe('benchmark tool', () => {
  it('adds the antialiasing from a start without it', () => {
    const r = withAntialias(sweep(20, [['trees', 15]]), sweep(17));
    assert.equal(r.sweep!.find((s) => s.item === 'antialias')!.costMs, 3);
    assert.equal(r.sweep!.find((s) => s.item === 'trees')!.costMs, 5);
  });

  it('prints a report, a public one and a comparison', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'benchmark-'));
    const a = path.join(dir, 'a.json');
    const b = path.join(dir, 'b.json');
    writeFileSync(a, JSON.stringify(sweep(20, [['trees', 15]])));
    writeFileSync(b, JSON.stringify(sweep(25, [['trees', 15]])));
    const lines: string[] = [];
    const log = (...l: string[]) => void lines.push(...l);
    await run(['report', a], log);
    assert.ok(lines.some((l) => /^trees\s+15\.00\s+5\.00/.test(l)), lines.join('\n'));
    assert.ok(lines.some((l) => l.includes('10,20')));
    lines.length = 0;
    await run(['report', a, '--public', '--json'], log);
    assert.doesNotMatch(lines.join(''), /"x"|"start"/);
    lines.length = 0;
    await run(['report', a, b], log);
    assert.ok(lines.some((l) => /^sweep\s.*\*$/.test(l)), lines.join('\n'));
  });

  it('knows the own user folder, also through a link and USER_DIR', () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'benchmark-root-'));
    mkdirSync(path.join(root, 'data', 'user'), { recursive: true });
    mkdirSync(path.join(root, 'data', 'mine'));
    mkdirSync(path.join(root, 'copy'));
    symlinkSync(path.join(root, 'data', 'user'), path.join(root, 'link'));
    assert.ok(isOwnUserDir(path.join(root, 'link'), {}, root));
    assert.ok(isOwnUserDir(path.join(root, 'data', 'user'), {}, root));
    assert.ok(!isOwnUserDir(path.join(root, 'copy'), {}, root));
    assert.ok(isOwnUserDir(path.join(root, 'data', 'mine'), { USER_DIR: 'data/mine' }, root));
  });

  it('refuses a number of parked cars that it does not know', async () => {
    await assert.rejects(run(['run', '--url', 'https://127.0.0.1:1/', '--parked-cars', 'some'], () => {}), /--parked-cars takes many, few, none/);
  });

  it('knows a software renderer', () => {
    assert.ok(isSoftware('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)'));
    assert.ok(!isSoftware('ANGLE (AMD, Vulkan 1.3.0 (AMD Radeon Graphics (RADV RENOIR)), radv)'));
  });
});
