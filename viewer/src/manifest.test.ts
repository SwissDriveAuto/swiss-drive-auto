import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadSampleManifest } from '../../tools/house/test-helpers.ts';
import { checkPlan, packageFiles, packageUrl } from './manifest.ts';
import { samplePlan } from './test-helpers.ts';

describe('manifest', () => {
  it('lists the plan, floors and roof of the sample house', () => {
    const files = packageFiles(loadSampleManifest(), '/house');
    assert.equal(files.plan, '/house/plan.json');
    assert.deepEqual(files.floors, [
      { level: 'L0', name: 'Ground floor', url: '/house/build/floor_0.glb' },
      { level: 'L1', name: 'Upper floor', url: '/house/build/floor_1.glb' },
    ]);
    assert.equal(files.roof, '/house/build/roof.glb');
  });

  it('works without a roof', () => {
    const m = { ...loadSampleManifest(), roof: null };
    assert.equal(packageFiles(m, '/house/').roof, undefined);
  });

  it('asks for a build when floors are empty', () => {
    assert.throws(() => packageFiles({ ...loadSampleManifest(), floors: [] }, '/house/'), /build the package first/);
  });

  it('rejects other schema versions and paths outside the package', () => {
    assert.throws(() => packageFiles({ ...loadSampleManifest(), schemaVersion: 2 }, '/house/'), /schemaVersion/);
    for (const bad of ['../secret.glb', '/etc/passwd', 'https://example.com/x.glb', 'build/../../x.glb']) {
      assert.throws(() => packageUrl('/house/', bad), /inside the package/, bad);
    }
    assert.equal(packageUrl('/house/', './build/floor_0.glb'), '/house/build/floor_0.glb');
  });

  it('checks the plan lightly', () => {
    assert.equal(checkPlan(samplePlan()).levels.length, 2);
    assert.throws(() => checkPlan({ levels: [] }), /walls/);
  });
});
