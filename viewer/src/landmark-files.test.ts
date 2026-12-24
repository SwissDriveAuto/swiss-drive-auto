/** The landmarks that come with the game: each passes the check, stands in the list, is made by its script and has its credit. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { testFolder } from '../../tools/lib/test-folder.ts';
import { checkPath } from '../../tools/object/files.ts';
import type { ObjectFile } from '../../tools/object/standard.ts';
import { agrees, type LandmarkEntry } from './landmark-layer.ts';
import { parseCredits } from './works-credits.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const FOLDER = 'viewer/public/models/landmarks';
const IDS = readdirSync(path.join(ROOT, FOLDER), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const read = (file: string): Buffer => readFileSync(path.join(ROOT, FOLDER, file));
const objects = IDS.map((id) => JSON.parse(read(`${id}/object.json`).toString()) as ObjectFile);

test('every landmark passes the check', async () => {
  assert.ok(IDS.length);
  for (const id of IDS) {
    const { problems, object } = await checkPath(path.join(ROOT, FOLDER, id));
    assert.deepEqual(problems, [], id);
    assert.equal(object?.kind, 'landmark');
    assert.equal(object?.place?.map, 'lv95');
  }
});

test('the list has every landmark, where it stands, and what is solid of one that replaces nothing', () => {
  const list = JSON.parse(read('index.json').toString()) as LandmarkEntry[];
  assert.deepEqual(list.map((e) => e.id).sort(), [...IDS].sort());
  for (const e of list) {
    const o = objects.find((x) => x.id === e.id)!;
    assert.ok(agrees(e, o), `${e.id}: write heading, height and collision of object.json in index.json`);
    assert.deepEqual(e.at, o.place!.at);
  }
});

test('no building belongs to two landmarks', () => {
  const ids = objects.flatMap((o) => (o.place!.replaces ?? []).map((r) => r.id));
  assert.equal(new Set(ids).size, ids.length);
});

test('the scripts make the files', () => {
  for (const id of IDS) {
    const out = testFolder('landmark-');
    execFileSync(process.execPath, [path.join(ROOT, 'tools/object/landmarks', `${id}.mjs`), out]);
    assert.ok(readFileSync(path.join(out, 'model.glb')).equals(read(`${id}/model.glb`)), id);
    assert.equal(readFileSync(path.join(out, 'object.json'), 'utf8'), read(`${id}/object.json`).toString(), id);
  }
});

test('every landmark has its credit: its folder, its sources with their year, its licence', () => {
  const rows = parseCredits(readFileSync(path.join(ROOT, 'CREDITS.md'), 'utf8'));
  for (const o of objects) {
    const row = rows.find((r) => r.files.includes(`${FOLDER}/${o.id}/`));
    assert.ok(row, `${o.id} is missing in CREDITS.md`);
    for (const s of o.sources.filter((s) => s.use !== 'measure')) {
      const [dataset] = /^[^,]+/.exec(s.title)!;
      const [year] = /\b20\d\d\b/.exec(s.title) ?? [''];
      assert.ok(year && row.title.includes(dataset) && row.title.includes(year), `${o.id}: "${row.title}" does not name ${dataset} and its year`);
      assert.ok(s.author && row.author.includes(s.author), `${o.id}: ${s.author}`);
    }
  }
});
