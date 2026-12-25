import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { createS3Store, storeFromEnv } from './s3.ts';

const cfg = { endpoint: 'https://s3.example.test', region: 'eu-test-1', bucket: 'my-bucket', accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'super-secret-value', forcePathStyle: true };

test('presignGet: path style, SigV4 query, no secret', async () => {
  const url = new URL(await createS3Store(cfg).presignGet('files/ab/cdef', 300));
  assert.equal(url.origin, 'https://s3.example.test');
  assert.equal(url.pathname, '/my-bucket/files/ab/cdef');
  assert.equal(url.searchParams.get('X-Amz-Algorithm'), 'AWS4-HMAC-SHA256');
  assert.equal(url.searchParams.get('X-Amz-Expires'), '300');
  assert.match(url.searchParams.get('X-Amz-Signature') ?? '', /^[0-9a-f]{64}$/);
  assert.match(url.searchParams.get('X-Amz-Credential') ?? '', /^AKIDEXAMPLE\/\d{8}\/eu-test-1\/s3\/aws4_request$/);
  assert.ok(!url.toString().includes('super-secret-value'));
});

test('presignGet: virtual-host style', async () => {
  const url = new URL(await createS3Store({ ...cfg, forcePathStyle: false }).presignGet('a.json', 60));
  assert.equal(url.hostname, 'my-bucket.s3.example.test');
  assert.equal(url.pathname, '/a.json');
});

test('presignGet: bad key or expiry throws', async () => {
  const s = createS3Store(cfg);
  await assert.rejects(s.presignGet('../x', 300));
  await assert.rejects(s.presignGet('a', 10));
  await assert.rejects(s.presignGet('a', 99999));
});

const upload = { size: 1234, sha256: 'ab'.repeat(32), contentType: 'application/zip' };

test('presignPut: size, type and hash are signed, and the page gets the headers to send', async () => {
  const { url, headers } = await createS3Store(cfg).presignPut('waiting/a.zip', upload, 600);
  const u = new URL(url);
  assert.equal(u.pathname, '/my-bucket/waiting/a.zip');
  assert.equal(u.searchParams.get('X-Amz-Expires'), '600');
  assert.equal(u.searchParams.get('X-Amz-SignedHeaders'), 'host;content-length;content-type;x-amz-checksum-sha256'.split(';').sort().join(';'));
  assert.deepEqual(headers, { 'Content-Type': 'application/zip', 'x-amz-checksum-sha256': Buffer.from(upload.sha256, 'hex').toString('base64') });
  assert.ok(!url.includes('super-secret-value'));
});

test('presignPut: another size, hash, type or key has another signature', async () => {
  const s = createS3Store(cfg);
  // the same second for all: what differs is only the file
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 17) });
  try {
    const sig = async (key: string, change = {}) => new URL((await s.presignPut(key, { ...upload, ...change }, 600)).url).searchParams.get('X-Amz-Signature');
    const all = [await sig('a.zip'), await sig('b.zip'), await sig('a.zip', { size: 1235 }), await sig('a.zip', { sha256: 'cd'.repeat(32) }), await sig('a.zip', { contentType: 'text/html' })];
    assert.equal(new Set(all).size, all.length);
    assert.equal(await sig('a.zip'), all[0]);
  } finally {
    mock.timers.reset();
  }
});

test('getBytes with a limit stops reading there', async () => {
  let sent = 0;
  mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({ pull: (c) => void (sent++, c.enqueue(new Uint8Array(1000))) })));
  try {
    await assert.rejects(createS3Store(cfg).getBytes('a.zip', 5000), /longer than 5000 bytes/);
    assert.ok(sent < 10, `${sent} parts of an endless answer`);
  } finally {
    mock.restoreAll();
  }
});

test('presignGet is stable for a fixed date', async () => {
  const real = Date;
  const fixed = real.UTC(2026, 11, 17, 12, 0, 0);
  globalThis.Date = class extends real { constructor(...a: unknown[]) { super(...((a.length ? a : [fixed]) as [number])); } static override now() { return fixed; } } as DateConstructor;
  try {
    const s = createS3Store(cfg);
    const a = await s.presignGet('a.json', 300);
    const b = await s.presignGet('a.json', 300);
    assert.equal(a, b);
    assert.match(a, /X-Amz-Date=20261217T120000Z/);
  } finally {
    globalThis.Date = real;
  }
});

test('head/put/getBytes: 404 is undefined, errors carry no signed URL', async () => {
  const real = globalThis.fetch;
  let last: Request | undefined;
  globalThis.fetch = (async (input: Request | string | URL, init?: RequestInit) => {
    last = new Request(input, init);
    const m = last.method;
    if (m === 'HEAD') return new Response(null, { status: 404 });
    if (m === 'GET') return new Response(null, { status: 404 });
    return new Response('<Error>AccessDenied</Error>', { status: 403 });
  }) as typeof fetch;
  try {
    const s = createS3Store(cfg);
    assert.equal(await s.head('a.json'), undefined);
    assert.equal(await s.getBytes('a.json'), undefined);
    await assert.rejects(s.put('a.json', new Uint8Array([1]), { contentType: 'application/json', cacheControl: 'x' }), (e: Error) => {
      assert.match(e.message, /HTTP 403/);
      assert.ok(!/X-Amz|super-secret|Signature/.test(e.message));
      return true;
    });
    assert.equal(last?.headers.get('content-type'), 'application/json');
    assert.equal(last?.headers.get('cache-control'), 'x');
    assert.match(last?.headers.get('authorization') ?? '', /^AWS4-HMAC-SHA256 /);
  } finally {
    globalThis.fetch = real;
  }
});

test('storeFromEnv picks the key pair by role and supports local', async () => {
  const env = { S3_ENDPOINT: 'https://s3.example.test', S3_BUCKET: 'b', S3_ACCESS_KEY_ID: 'RUN', S3_SECRET_ACCESS_KEY: 's1', S3_PUBLISH_ACCESS_KEY_ID: 'PUB', S3_PUBLISH_SECRET_ACCESS_KEY: 's2' };
  assert.match(await storeFromEnv(env, 'runtime').presignGet('a', 60), /X-Amz-Credential=RUN%2F/);
  assert.match(await storeFromEnv(env, 'publish').presignGet('a', 60), /X-Amz-Credential=PUB%2F/);
  assert.throws(() => storeFromEnv({ ...env, S3_BUCKET: '' }, 'runtime'), /S3_BUCKET/);
  assert.throws(() => storeFromEnv({ STORAGE: 'local' }, 'runtime'), /LOCAL_STORAGE_DIR/);
  assert.match(await storeFromEnv({ STORAGE: 'local', LOCAL_STORAGE_DIR: '/nonexistent-dir-x' }, 'runtime').presignGet('a.json', 60), /^\/objects\/a\.json\?exp=\d+&sig=[0-9a-f]{64}$/);
});
