import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { houseDir, resolveHouseFile, resolveVillageFile, SAMPLE_HOUSE, servedDirs } from './package-server.ts';

describe('package server', () => {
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

  it('serves the sample house only when no village is given', () => {
    assert.deepEqual(servedDirs({}), { house: dir });
    const v = servedDirs({ VT_VILLAGE_DIR: '/tmp/village' });
    assert.deepEqual(v, { village: '/tmp/village' });
    assert.deepEqual(servedDirs({ VT_VILLAGE_DIR: '/tmp/village', VT_HOUSE_DIR: '/tmp/house' }), { house: '/tmp/house', village: '/tmp/village' });
  });

  it('serves only json and glb files of the village', () => {
    const v = '/tmp/village';
    assert.equal(resolveVillageFile(v, 'manifest.json'), path.join(v, 'manifest.json'));
    assert.equal(resolveVillageFile(v, 'terrain/0_0.glb'), path.join(v, 'terrain', '0_0.glb'));
    assert.equal(resolveVillageFile(v, 'ground/5/1_2.bin'), path.join(v, 'ground', '5', '1_2.bin'));
    assert.equal(resolveVillageFile(v, 'terrain/5/1_2.bin'), path.join(v, 'terrain', '5', '1_2.bin'));
    assert.equal(resolveVillageFile(v, 'imagery/high/5/1_2.jpg'), path.join(v, 'imagery', 'high', '5', '1_2.jpg'));
    for (const bad of ['../x.json', 'materials/a.jpg', 'terrain/0_0.jpg', 'x.tif', 'x.bin', '.cache/fill.bin']) assert.equal(resolveVillageFile(v, bad), undefined, bad);
  });
});
