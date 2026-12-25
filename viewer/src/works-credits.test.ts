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
      if (c.kind !== 'software') for (const f of c.files) assert.ok(existsSync(new URL(f, root)), `${c.title}: ${f} is not there`);
    }
  });

  it('has a credit for every sound, model and texture file', () => {
    assert.ok(assets.length > 0);
    for (const f of assets) assert.ok(credited(f), `no row in CREDITS.md for ${f}`);
  });

  it('names the landmark of each row as the list of the map does, for the teleport to it', () => {
    const listed = (JSON.parse(read('viewer/public/models/landmarks/index.json')) as { id: string }[]).map((l) => l.id);
    const named = credits.filter((c) => c.kind === 'landmark').map((c) => c.object);
    assert.ok(named.length > 0);
    for (const id of named) assert.ok(id && listed.includes(id), `${id} is not in the list`);
    assert.ok(credits.every((c) => c.kind === 'landmark' || !c.object));
  });

  it('has a credit for every sound pack', () => {
    const packs = JSON.parse(read('viewer/public/sounds/packs.json')) as { name: string; loops: { file: string }[] }[];
    for (const p of packs) for (const l of p.loops) assert.ok(credited(`viewer/public/sounds/${l.file}`), `no row in CREDITS.md for the pack "${p.name}" (${l.file})`);
  });

  it('has a credit for every library that the game loads', () => {
    const seen = new Set<string>();
    const packages = new Set<string>();
    const visit = (url: URL): void => {
      if (seen.has(url.href)) return;
      seen.add(url.href);
      for (const m of readFileSync(url, 'utf8').matchAll(/(?:^(?:import|export) (?!type )[^;]*? from |import\()'([^'?]+\.ts|[^.'][^']*)'/gm)) {
        if (m[1]!.startsWith('.')) visit(new URL(m[1]!, url));
        else if (!m[1]!.startsWith('node:')) packages.add(m[1]!.split('/')[0]!);
      }
    };
    visit(new URL('./main.ts', import.meta.url));
    const software = credits.filter((c) => c.kind === 'software').flatMap((c) => c.files);
    assert.deepEqual([...packages].sort(), [...software].sort());
  });

  it('lets plain node import the engine, as the tests of a host do', async () => {
    assert.equal(typeof (await import('./engine.ts')).worksCredits, 'function');
  });

  it('keeps only links, names and changes of a row', () => {
    const rows = parseCredits('## Sounds\n\n| Title | Author | Files | Licence | Changes |\n|---|---|---|---|---|\n| [A](https://example.org/a)<br>Shapes: C | [B](https://example.org/b) | `x/`, `y.wav` | CC0 | |\n\n## Map data\n\n| a |\n|---|\n| b |\n');
    assert.deepEqual(rows, [{ title: 'A', note: 'Shapes: C', author: 'B', licence: 'CC0', kind: 'sound', files: ['x/', 'y.wav'], url: 'https://example.org/a' }]);
  });
});
