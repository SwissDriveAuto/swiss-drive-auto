import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { parseCredits } from './works-credits.ts';

const root = new URL('../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');
const credits = parseCredits(read('CREDITS.md'));
const credited = (path: string) => credits.some((c) => c.files.some((f) => path === f || (f.endsWith('/') && path.startsWith(f))));
/** Files that are a sound, a model or a texture, wherever the game could take them from. */
const ASSET = /\.(wav|ogg|mp3|flac|m4a|glb|gltf|obj|fbx|stl|png|jpe?g|webp|ktx2|hdr|exr)$/i;
const assets = ['viewer/public', 'viewer/src'].flatMap((dir) =>
  readdirSync(new URL(`${dir}/`, root), { recursive: true, encoding: 'utf8' })
    .map((f) => `${dir}/${f}`)
    .filter((f) => ASSET.test(f) && !f.includes('/testdata/')),
);

describe('credits of works by others', () => {
  it('reads the works tables of CREDITS.md', () => {
    assert.ok(credits.length > 0);
    for (const c of credits) {
      assert.ok(c.title && c.author && c.licence, `incomplete row: ${c.title}`);
      assert.match(c.url ?? '', /^https:\/\//, c.title);
      assert.ok(c.files.length, `no files: ${c.title}`);
      for (const f of c.files) assert.ok(existsSync(new URL(f, root)), `${c.title}: ${f} is not there`);
    }
  });

  it('has a credit for every sound, model and texture file', () => {
    assert.ok(assets.length > 0);
    for (const f of assets) assert.ok(credited(f), `no row in CREDITS.md for ${f}`);
  });

  it('has a credit for every sound pack', () => {
    const packs = JSON.parse(read('viewer/public/sounds/packs.json')) as { name: string; loops: { file: string }[] }[];
    for (const p of packs) for (const l of p.loops) assert.ok(credited(`viewer/public/sounds/${l.file}`), `no row in CREDITS.md for the pack "${p.name}" (${l.file})`);
  });

  it('lets plain node import the engine, as the tests of a host do', async () => {
    assert.equal(typeof (await import('./engine.ts')).worksCredits, 'function');
  });

  it('keeps only links, names and changes of a row', () => {
    const rows = parseCredits('## Sounds\n\n| Title | Author | Files | Licence | Changes |\n|---|---|---|---|---|\n| [A](https://example.org/a) | [B](https://example.org/b) | `x/`, `y.wav` | CC0 | |\n\n## Software\n\n| a |\n|---|\n| b |\n');
    assert.deepEqual(rows, [{ title: 'A', author: 'B', licence: 'CC0', files: ['x/', 'y.wav'], url: 'https://example.org/a' }]);
  });
});
