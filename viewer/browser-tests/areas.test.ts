import assert from 'node:assert/strict';
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { messages } from '../src/i18n/en/index.ts';
import { CORE, grepOf, HELPERS, JOINING, isTestFile, neededBy, patternsOf, planOf, readImporters, SOURCES, TESTS, testsOf, type Needed } from './areas.ts';

const root = path.resolve(import.meta.dirname, '../..');
const importers = readImporters(root);
const need = (file: string): Needed => neededBy(file, importers);
const testsFor = (file: string): string[] => [...new Set([...testsOf(need(file).areas), ...need(file).tests])];
const specs = globSync('*.spec.ts', { cwd: import.meta.dirname }).sort();
const read = (spec: string): string => readFileSync(path.join(import.meta.dirname, spec), 'utf8');

describe('the table of the browser tests', () => {
  it('has areas for each test file, and no test file that is gone', () => {
    assert.deepEqual(Object.keys(TESTS).sort(), specs);
    for (const [test, areas] of Object.entries(TESTS)) assert.ok(areas.length, test);
  });

  it('names only source files and test files that exist, and only areas that have a test', () => {
    for (const [files, ...needs] of SOURCES) {
      assert.ok(needs.length, files);
      for (const p of patternsOf(files)) assert.ok(globSync(p, { cwd: root }).length, `no file is like ${p}`);
      for (const n of needs) assert.ok(isTestFile(n) ? specs.includes(n) : testsOf([n]).length, n);
      const twice = needs.filter((n) => isTestFile(n) && testsOf(needs.filter((a) => !isTestFile(a))).includes(n));
      assert.deepEqual(twice, [], `${files}: an area of the row has these already`);
    }
    for (const [by, from, names] of HELPERS) {
      const taken = [...readFileSync(path.join(root, by), 'utf8').matchAll(new RegExp(`import (?!type)\\{([^}]*)\\} from '\\./${path.basename(from)}'`, 'g'))].map((m) => m[1]!.trim());
      assert.deepEqual(taken, [names], `${by} takes other things of ${from} now: look at its line in HELPERS`);
    }
    for (const f of JOINING) assert.ok(globSync(f, { cwd: root }).length, f);
  });

  // (a test that asks for a text by its key does not mind a new wording)
  it('runs a test file when a text of the game changes that it has word for word', () => {
    const missing: string[] = [];
    for (const file of globSync('viewer/src/i18n/en/*.ts', { cwd: root }).filter((f) => !f.endsWith('index.ts'))) {
      const source = readFileSync(path.join(root, file), 'utf8');
      const keys = Object.entries(messages).filter(([key]) => source.includes(`'${key}'`));
      assert.ok(keys.length, file);
      const run = need(file).all ? specs : testsFor(file);
      for (const spec of specs.filter((s) => !run.includes(s))) {
        const test = read(spec).replace(/\btest(\.describe)?\((['`]).*?\2, /g, '').replace(/\/\/.*|\/\*[^]*?\*\//g, '');
        const used = keys.find(([, value]) => typeof value === 'string' && value.includes(' ') && !value.includes('{') && test.includes(value));
        if (used) missing.push(`${file} must run ${spec} (${used[0]})`);
      }
    }
    assert.deepEqual(missing, []);
  });

  it('has a small core: about ten tests', () => {
    const tagged = specs.reduce((n, spec) => n + read(spec).split(`'${CORE}'`).length - 1, 0);
    assert.ok(tagged >= 8 && tagged <= 12, `${tagged}`);
  });
});

describe('the tests of a change', () => {
  it('are all tests for a file that nobody put in the table, one that joins everything, the map format and a dependency', () => {
    for (const file of ['viewer/src/something-new.ts', 'viewer/src/game.ts', 'viewer/src/style.css', 'viewer/src/settings.ts', 'viewer/browser-tests/game.ts', 'viewer/browser-tests/make-map.ts', 'tools/map/world/build.ts', 'tools/map/world/objects-format.ts', 'package-lock.json', 'package.json', 'somewhere/else.py'])
      assert.ok(need(file).all, file);
    assert.equal(planOf(['viewer/src/vines.ts', 'viewer/src/something-new.ts'], importers).run, 'all');
    // (only a file without a row needs one)
    assert.deepEqual(planOf(['viewer/src/vines.ts', 'viewer/src/something-new.ts', 'viewer/src/game.ts'], importers).missing, ['viewer/src/something-new.ts']);
    // (each of them, also those that import the file)
    const via = planOf(['viewer/src/ui-buttons.ts'], importers).missing;
    for (const f of ['viewer/src/half-map.ts', 'viewer/src/map-drawing.ts']) assert.ok(via.includes(f), f);
    // (a row does not help a file of the tools)
    assert.deepEqual(planOf(['tools/object/landmarks/shapes/castelgrande.json'], importers).missing, []);
  });

  it('are those of its areas, and of the areas of what imports it', () => {
    assert.deepEqual([...need('viewer/src/settings-page.ts').areas], ['settings', 'panels']);
    const parts = testsFor('viewer/src/object-shapes.ts');
    for (const test of ['objects.spec.ts', 'pitches.spec.ts', 'parks.spec.ts']) assert.ok(parts.includes(test), test);
    assert.ok(testsFor('viewer/src/trees.ts').includes('objects.spec.ts'), 'object-scene.ts imports it');
    // (the button at a landmark on the page "Credits" is tested with the landmarks)
    for (const file of ['viewer/src/teleport.ts', 'viewer/src/credits-page.ts']) assert.ok(testsFor(file).includes('landmarks.spec.ts'), file);
    assert.ok(need('viewer/src/race-model.ts').all, 'the helpers of all tests import it');
  });

  it('are none for documents, unit tests and tools that the game does not use, but not for a document that the game shows', () => {
    for (const file of ['README.md', 'docs/manual-tests.md', 'viewer/src/vines.test.ts', 'tools/storage/s3.ts', 'tools/benchmark/main.ts']) assert.ok(need(file).none, file);
    assert.equal(planOf(['README.md', 'docs/VISION.md'], importers).run, 'none');
    assert.equal(planOf([], importers).run, 'none');
    assert.ok(testsFor('CREDITS.md').includes('credits.spec.ts'));
  });

  it('are the file itself for a test that changed', () => {
    assert.deepEqual(planOf(['viewer/browser-tests/vines.spec.ts'], importers).run, ['vines.spec.ts']);
  });

  it('are chosen by the name of the file or the tag', () => {
    const grep = new RegExp(grepOf(['race-3d.spec.ts', 'map.spec.ts']));
    assert.ok(grep.test('race-3d.spec.ts 3D editor: each key'));
    assert.ok(grep.test(' map.spec.ts map the search'));
    assert.ok(!grep.test('road-map.spec.ts a title'));
    assert.ok(grep.test(`start.spec.ts start a title ${CORE}`));
  });
});
