import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { houseDir, resolveHouseFile, SAMPLE_HOUSE } from './house-server.ts';

describe('house server', () => {
  const dir = SAMPLE_HOUSE;

  it('defaults to the sample house and resolves VT_HOUSE_DIR', () => {
    assert.equal(houseDir({}), dir);
    assert.equal(houseDir({ VT_HOUSE_DIR: '/tmp/x' }), '/tmp/x');
    assert.ok(houseDir({ VT_HOUSE_DIR: 'data/personal/house' }).endsWith(path.join('data', 'personal', 'house')));
  });

  it('serves package files', () => {
    assert.equal(resolveHouseFile(dir, 'manifest.json'), path.join(dir, 'manifest.json'));
    assert.equal(resolveHouseFile(dir, 'build/floor_0.glb?t=1'), path.join(dir, 'build', 'floor_0.glb'));
    assert.equal(resolveHouseFile(dir, 'materials/oak.jpg'), path.join(dir, 'materials', 'oak.jpg'));
  });

  it('refuses traversal, hidden files, other types and images outside materials/', () => {
    for (const bad of ['../package.json', 'build/../../x.json', '%2e%2e/x.json', '.git/config.json', 'sweet-home/Home.xml', 'photo.jpg', 'x.sh3d', '', 'a//b.json', '%E0%A4%A.json']) {
      assert.equal(resolveHouseFile(dir, bad), undefined, bad);
    }
  });
});
