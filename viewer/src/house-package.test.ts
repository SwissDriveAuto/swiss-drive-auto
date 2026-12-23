import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { buildHouse } from '../../tools/house/build.ts';
import { writeGlb } from '../../tools/house/gltf.ts';
import { loadSampleManifest } from '../../tools/house/test-helpers.ts';
import { HOUSE_LIMITS, openHouse, type HouseSource } from './house-package.ts';
import { LoadError } from './load-failure.ts';
import { PublishedError } from './published-source.ts';
import { samplePlan } from './test-helpers.ts';

const SECRET = 'signature-of-the-link';
const bytesOf = (v: unknown) => new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v));
type Files = Map<string, Uint8Array>;

/** The fictional sample house as uploaded files, with checksums unless `edit` takes them out. */
function sample(edit: (m: Record<string, any>) => void = () => undefined, change: (files: Files) => void = () => undefined): Files {
  const built = buildHouse(samplePlan());
  const files: Files = new Map([['plan.json', bytesOf(samplePlan())], ['build/roof.glb', writeGlb([built.roof!])], ['interior.glb', writeGlb([built.levels[0]!.root])]]);
  for (const l of built.levels) files.set(`build/floor_${l.index}.glb`, writeGlb([l.root]));
  change(files);
  const manifest: Record<string, any> = { ...loadSampleManifest(), files: Object.fromEntries([...files].map(([k, b]) => [k, { size: b.byteLength, sha256: createHash('sha256').update(b).digest('hex') }])) };
  edit(manifest);
  files.set('manifest.json', bytesOf(manifest));
  return files;
}

/** Storage behind signed links: a link of an earlier `token` is refused. */
function storage(files: Files) {
  const s = { token: 1, signed: 1, requests: [] as string[], asked: [] as { key: string; sha256: string; size: number }[], renewed: 0 };
  const resolve: HouseSource['resolve'] = async (objects, _signal, opts) => {
    if (opts?.renew) {
      s.renewed++;
      s.signed = s.token;
    }
    s.asked.push(...objects);
    return new Map(objects.map((o) => [o.key, `https://store.test/${o.key}?t=${s.signed}&s=${SECRET}`]));
  };
  const fetchFile = (async (input: string) => {
    const url = new URL(input);
    s.requests.push(url.pathname.slice(1));
    if (url.searchParams.get('t') !== String(s.token)) return new Response(`expired ${input}`, { status: 403 });
    const b = files.get(url.pathname.slice(1));
    return b ? new Response(b.slice()) : new Response('no', { status: 404 });
  }) as unknown as typeof fetch;
  return { s, resolve, fetch: fetchFile };
}

const open = (files: Files, more: Partial<HouseSource> = {}, store = storage(files)) => openHouse({ resolve: store.resolve, interior: true, ...more }, { fetch: store.fetch, timeoutMs: 2000 });

/** The error of `work`: one that says what `message` says and holds no link. */
async function fails(work: Promise<unknown>, message: RegExp, reason?: string): Promise<void> {
  await assert.rejects(work, (err: unknown) => {
    assert.ok(err instanceof LoadError);
    assert.match(err.message, message);
    assert.ok(!`${err.message} ${err.stack} ${String(err.cause)}`.includes(SECRET), 'no signed link in the error');
    if (reason) assert.equal(err.failure.reason, reason);
    return true;
  });
}

test('a house loads through a function that gives the URL of each file', async () => {
  const files = sample();
  const store = storage(files);
  const house = await open(files, { manifestSha256: createHash('sha256').update(files.get('manifest.json')!).digest('hex') }, store);
  assert.equal(house.checked, true);
  assert.equal(house.plan.levels.length, 2);
  assert.deepEqual(house.files.floors.map((f) => f.url), ['build/floor_0.glb', 'build/floor_1.glb']);
  assert.ok((await house.loader.loadAsync('build/floor_0.glb')).scene.children.length);
  assert.ok(!store.s.requests.includes('interior.glb'), 'the furniture only when it is asked for');
  assert.ok((await house.loader.loadAsync('interior.glb')).scene.children.length);
  assert.equal(store.s.requests.length, 6, 'each file once');
  assert.equal(store.s.asked.find((a) => a.key === 'plan.json')!.size, files.get('plan.json')!.byteLength);
});

test('a package without checksums loads and says so', async () => {
  const house = await open(sample((m) => delete m.files));
  assert.equal(house.checked, false);
});

test('an expired link is renewed once, then refused', async () => {
  const files = sample();
  const store = storage(files);
  store.s.token = 2;
  await open(files, {}, store);
  assert.equal(store.s.renewed, 1);
  const refused = storage(files);
  await fails(open(files, { resolve: async (o) => new Map(o.map((x) => [x.key, `https://store.test/${x.key}?t=0&s=${SECRET}`])) }, refused), /^manifest\.json: HTTP 403/, 'refused');
});

test('a missing, changed or too large file fails with its name', async () => {
  const missing = sample();
  missing.delete('build/roof.glb');
  await fails(open(missing), /^build\/roof\.glb: HTTP 404/, 'missing');

  const changed = sample();
  changed.get('build/floor_1.glb')![200]! ^= 1;
  await fails(open(changed), /^build\/floor_1\.glb: .*do not match their SHA-256/, 'broken');

  const short = sample();
  short.set('plan.json', short.get('plan.json')!.slice(0, -1));
  await fails(open(short), /^plan\.json: .*do not match/, 'broken');

  const long = sample();
  long.set('plan.json', bytesOf(`${JSON.stringify(samplePlan())}   `));
  await fails(open(long), /^plan\.json: larger than/, 'broken');

  await fails(open(sample((m) => (m.files['plan.json'].size = HOUSE_LIMITS.plan + 1))), /^plan\.json: larger than/);
  const big = sample((m) => delete m.files);
  big.set('plan.json', new Uint8Array(HOUSE_LIMITS.plan + 1));
  await fails(open(big), /^plan\.json: larger than/);

  await fails(open(sample((m) => delete m.files['build/roof.glb'])), /^build\/roof\.glb: not in the "files"/);
  await fails(open(sample(), { manifestSha256: '0'.repeat(64) }), /^manifest\.json: .*do not match/);
});

test('a file name that leaves the package is never asked for', async () => {
  for (const bad of ['../plan.json', '/plan.json', 'a/../../b.glb', `https://store.test/x.glb?s=${SECRET}`, '%2e%2e/x.glb', 'a\\..\\b.glb', 'x.glb?y', 'a//b.glb', './../x.glb', '', 7]) {
    const files = sample((m) => (m.floors[1].glb = bad));
    const store = storage(files);
    await fails(open(files, {}, store), /floors\[1\]\.glb is not a path inside/, 'broken');
    assert.deepEqual(store.s.requests, ['manifest.json']);
  }
  await fails(open(sample((m) => (m.plan = '../plan.json'))), /"plan" is not a path inside/);
  await fails(open(sample((m) => (m.roof.glb = '../roof.glb'))), /roof\.glb is not a path inside/);
});

test('a manifest or a plan the game cannot use fails before the start', async () => {
  await fails(open(sample((m) => delete m.anchor)), /"anchor"/);
  await fails(open(sample((m) => (m.schemaVersion = 2))), /schemaVersion 1/);
  await fails(open(sample((m) => (m.floors[0].level = 'none'))), /^plan\.json: not a plan/);
  const page = sample();
  page.set('manifest.json', bytesOf(`<Error>${SECRET}</Error>`));
  await fails(open(page), /^manifest\.json: not valid JSON/);
  const wide = samplePlan();
  wide.slabs[0]!.outline = [[0, 0], [1e9, 0], [1e9, 1e9]];
  await fails(open(sample(undefined, (f) => f.set('plan.json', bytesOf(wide)))), /^plan\.json: not a plan/);
});

/** A GLB of only this JSON. */
function glb(json: unknown): Uint8Array {
  let text = JSON.stringify(json);
  while (text.length % 4) text += ' ';
  const out = new Uint8Array(20 + text.length);
  const dv = new DataView(out.buffer);
  [0x46546c67, 2, out.length, text.length, 0x4e4f534a].forEach((v, i) => dv.setUint32(i * 4, v, true));
  out.set(bytesOf(text), 20);
  return out;
}

test('a model that names other files, asks for much memory or is no GLB is refused', async () => {
  const withFloor = (b: Uint8Array) => open(sample(undefined, (f) => f.set('build/floor_0.glb', b)));
  const asset = { version: '2.0' };
  await fails(withFloor(glb({ asset, buffers: [{ uri: `https://other.test/${SECRET}`, byteLength: 4 }] })), /^build\/floor_0\.glb: the model names files outside/);
  await fails(withFloor(glb({ asset, images: [{ uri: 'https://other.test/a.png' }] })), /names files outside/);
  await fails(withFloor(glb({ asset, accessors: [{ componentType: 5126, count: 1e9, type: 'VEC3' }] })), /more than the file does/);
  await fails(withFloor(bytesOf({ asset, images: [{ uri: 'https://other.test/a.png' }] })), /not a model/);
  const two = glb({ asset });
  const second = glb({ asset, images: [{ uri: 'x' }] }).slice(12);
  const joined = new Uint8Array(two.length + second.length);
  joined.set(two);
  joined.set(second, two.length);
  new DataView(joined.buffer).setUint32(8, joined.length, true);
  await fails(withFloor(joined), /not a model/);
});

test('errors of the host and of the browser lose their text, and silence ends', async () => {
  const files = sample();
  const text = `failed for https://store.test/?s=${SECRET}`;
  await fails(open(files, { resolve: async () => Promise.reject(new Error(text)) }), /^manifest\.json: no URL from the host/);
  await fails(open(files, { resolve: async () => Promise.reject(new PublishedError(text, { status: 403 })) }), /^manifest\.json: no URL from the host/, 'refused');
  await fails(open(files, { resolve: async () => new Map() }), /^manifest\.json: no URL/, 'missing');
  const offline = (async () => Promise.reject(new TypeError(text))) as unknown as typeof fetch;
  await fails(openHouse({ resolve: storage(files).resolve, interior: false }, { fetch: offline }), /^manifest\.json: no connection/, 'network');
  await fails(openHouse({ resolve: () => new Promise(() => undefined), interior: false }, { timeoutMs: 30 }), /^manifest\.json: no answer in time/, 'network');
});

test('the furniture of the drawing is used when nobody made an interior.glb', async () => {
  const rename = (files: Files) => {
    files.set('furniture.glb', files.get('interior.glb')!);
    files.delete('interior.glb');
  };
  assert.equal((await open(sample(undefined, rename))).interior, 'furniture.glb');
  assert.equal((await open(sample(undefined, (files) => void files.set('furniture.glb', files.get('interior.glb')!)))).interior, 'interior.glb');
  assert.equal((await open(sample((m) => delete m.files, rename))).interior, 'interior.glb', 'without a list of files the host has to name it');
});
