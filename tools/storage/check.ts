/**
 * Live check of an S3-compatible bucket: the things the published-maps setup relies on.
 *   npm run storage:check          (reads S3_* from the environment or from .env)
 * Needs both key pairs (S3_* and S3_PUBLISH_*). Step 4's browser proof uses Playwright, which is not a dependency of
 * this repository: PW=<dir with node_modules/playwright> and CHROME=<chromium binary> (otherwise that step is "skipped").
 * Writes only under `check/<random>/`, and deletes those objects again when the bucket allows it. Sets the bucket's CORS
 * configuration only when it has none, so an existing configuration is never replaced.
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { AwsClient } from 'aws4fetch';
import { storeFromEnv, type S3Store } from './s3.ts';

if (existsSync('.env')) process.loadEnvFile('.env');
if (process.env.STORAGE === 'local') {
  console.error('storage:check is for S3 storage; unset STORAGE=local.');
  process.exit(2);
}

const missing = ['S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_PUBLISH_ACCESS_KEY_ID', 'S3_PUBLISH_SECRET_ACCESS_KEY'].filter((n) => !process.env[n]?.trim());
if (missing.length) {
  console.error(`Not set: ${missing.join(', ')}. Fill them in .env (see .env.example); nothing was checked.`);
  process.exit(2);
}

type Status = 'ok' | 'FAIL' | 'skipped' | 'info';
const rows: { step: string; status: Status; note: string; required: boolean }[] = [];
function report(step: string, status: Status, note = '', required = true): void {
  rows.push({ step, status, note, required });
  console.log(`${status.padEnd(7)} ${step}${note ? ` — ${note}` : ''}`);
}
async function run(step: string, required: boolean, fn: () => Promise<string | void>): Promise<void> {
  try {
    const note = await fn();
    report(step, 'ok', note || '', required);
  } catch (e) {
    report(step, 'FAIL', (e as Error).message.slice(0, 300), required);
  }
}
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const check = (cond: unknown, msg: string): void => {
  if (!cond) throw new Error(msg);
};
/** An authorization refusal; a 5xx, throttling or other client error proves nothing. `hidden` also accepts 404 (provider conceals the object). */
const refused = (status: number, hidden = false): boolean => status === 400 || status === 401 || status === 403 || (hidden && status === 404);

const region = process.env.S3_REGION ?? 'us-east-1';
const awsClient = (role: 'runtime' | 'publish'): AwsClient =>
  new AwsClient({
    accessKeyId: (role === 'publish' ? process.env.S3_PUBLISH_ACCESS_KEY_ID : process.env.S3_ACCESS_KEY_ID)!,
    secretAccessKey: (role === 'publish' ? process.env.S3_PUBLISH_SECRET_ACCESS_KEY : process.env.S3_SECRET_ACCESS_KEY)!,
    service: 's3',
    region,
  });
/** A presigned GET with any lifetime (the store itself only allows 60–3600 s). */
async function signGet(url: string, seconds: number): Promise<string> {
  const u = new URL(url);
  u.searchParams.set('X-Amz-Expires', String(seconds));
  return (await awsClient('runtime').sign(u.toString(), { method: 'GET', aws: { signQuery: true } })).url;
}

const pub = storeFromEnv(process.env, 'publish') as S3Store;
const run_ = storeFromEnv(process.env, 'runtime') as S3Store;
const prefix = `check/${randomBytes(6).toString('hex')}/`;
const jsonKey = `${prefix}probe.json`;
const glbKey = `${prefix}probe.glb`;
const jsonBody = new TextEncoder().encode('{"probe":true}');
const glbBody = new Uint8Array(randomBytes(64));
const ORIGINS = ['http://localhost:5173', 'https://localhost:5173'];
const host = (u: string): string => new URL(u).host;
console.log(`endpoint host ${host(process.env.S3_ENDPOINT!)} · region ${process.env.S3_REGION ?? '(default)'} · path style ${process.env.S3_FORCE_PATH_STYLE ?? 'true'} · test prefix ${prefix}\n`);

// 1. Upload
await run('1 upload + head (publish key)', true, async () => {
  await pub.put(jsonKey, jsonBody, { contentType: 'application/json', cacheControl: 'private, max-age=31536000, immutable' });
  await pub.put(glbKey, glbBody, { contentType: 'model/gltf-binary' });
  const h = await pub.head(glbKey);
  check(h && h.size === glbBody.length, `head size ${h?.size}`);
  check(h?.contentType === 'model/gltf-binary', `head content type ${h?.contentType}`);
  const back = await pub.getBytes(glbKey);
  check(back && createHash('sha256').update(back).digest('hex') === createHash('sha256').update(glbBody).digest('hex'), 'getBytes differs');
  return `size ${h!.size}, type ${h!.contentType}`;
});

// 2. Presigned GET
let goodUrl = '';
await run('2a presigned GET (runtime key)', true, async () => {
  goodUrl = await run_.presignGet(glbKey, 300);
  const res = await fetch(goodUrl);
  check(res.status === 200, `status ${res.status}`);
  check(res.headers.get('content-type') === 'model/gltf-binary', `content type ${res.headers.get('content-type')}`);
  check(Buffer.compare(Buffer.from(await res.arrayBuffer()), Buffer.from(glbBody)) === 0, 'bytes differ');
});
await run('2b expired URL refused', true, async () => {
  const signed = await signGet(run_.objectUrl(glbKey), 1);
  check((await fetch(signed)).status === 200, 'a fresh 1 s URL was not accepted');
  await sleep(3000);
  const res = await fetch(signed);
  check(refused(res.status), `expired URL not refused (${res.status})`);
  return `refused with ${res.status}`;
});
await run('2c modified signature refused', true, async () => {
  const u = new URL(goodUrl);
  const sig = u.searchParams.get('X-Amz-Signature')!;
  u.searchParams.set('X-Amz-Signature', (sig[0] === '0' ? '1' : '0') + sig.slice(1));
  const res = await fetch(u);
  check(refused(res.status), `not refused (${res.status})`);
  return `refused with ${res.status}`;
});
await run('2d presign lifetimes accepted', false, async () => {
  const out: string[] = [];
  for (const secs of [3600, 86400, 604800]) out.push(`${secs}s→${(await fetch(await signGet(run_.objectUrl(jsonKey), secs))).status}`);
  return out.join(' ');
});

// 3. No public access
await run('3a unsigned GET refused', true, async () => {
  const res = await fetch(run_.objectUrl(jsonKey));
  check(refused(res.status, true), `unsigned GET answered ${res.status}`);
  return `refused with ${res.status}`;
});
await run('3b unsigned listing refused', true, async () => {
  const bucketUrl = new URL(pub.objectUrl('x')); // bucket root = the object URL without the key
  bucketUrl.pathname = bucketUrl.pathname.replace(/x$/, '');
  bucketUrl.search = 'list-type=2';
  const res = await fetch(bucketUrl);
  const text = await res.text();
  // a listing is refused when no 2xx answer lists keys; some gateways answer an anonymous bucket URL with another 4xx (OpenStack Swift: 412 "Bad URL")
  check((refused(res.status, true) || (res.status >= 400 && res.status < 500)) && !text.includes('<Key>'), `answered ${res.status}`);
  return `refused with ${res.status}${refused(res.status, true) ? '' : ` (${text.trim().slice(0, 40)})`}`;
});
const runtimeWriteKey = `${prefix}runtime-write.json`;
let runtimeWrote = false;
await run('3c runtime key cannot write', true, async () => {
  try {
    await run_.put(runtimeWriteKey, jsonBody, { contentType: 'application/json' });
  } catch (e) {
    const status = Number(/HTTP (\d+)/.exec((e as Error).message)?.[1]);
    check(status === 401 || status === 403, `write failed, but not as refused: ${(e as Error).message}`);
    return `refused with ${status}`;
  }
  runtimeWrote = true;
  throw new Error('the runtime key can write: give it a read-only policy');
});

// 4. CORS
const corsXml = `<CORSConfiguration><CORSRule>${ORIGINS.map((o) => `<AllowedOrigin>${o}</AllowedOrigin>`).join('')}<AllowedMethod>GET</AllowedMethod><AllowedMethod>HEAD</AllowedMethod><AllowedHeader>*</AllowedHeader><ExposeHeader>ETag</ExposeHeader><ExposeHeader>Content-Length</ExposeHeader><MaxAgeSeconds>3600</MaxAgeSeconds></CORSRule></CORSConfiguration>`;
let corsApi = false;
await run('4a PutBucketCors (S3 API)', false, async () => {
  const existing = await pub.bucketRequest('GET', 'cors=');
  const existingText = await existing.text();
  if (existing.ok && existingText.includes('<CORSRule>')) {
    corsApi = true;
    return 'the bucket already has a CORS configuration: kept, not replaced (4b/4c show whether it allows the viewer origin)';
  }
  const res = await pub.bucketRequest('PUT', 'cors=', { body: corsXml, headers: { 'Content-Type': 'application/xml', 'Content-MD5': createHash('md5').update(corsXml).digest('base64') } });
  const text = (await res.text()).replace(/\s+/g, ' ').slice(0, 200);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${text} — try the Swift container metadata route (X-Container-Meta-Access-Control-Allow-Origin) and ask the owner for OpenStack credentials`);
  corsApi = true;
  const got = await pub.bucketRequest('GET', 'cors=');
  return `accepted; read back ${got.status}`;
});
await run('4b CORS preflight hint (curl-style, Origin header)', false, async () => {
  const url = await run_.presignGet(jsonKey, 300);
  const res = await fetch(url, { headers: { Origin: ORIGINS[0]! } });
  const allow = res.headers.get('access-control-allow-origin');
  check(allow === ORIGINS[0] || allow === '*', `access-control-allow-origin: ${allow}`);
  return `allow-origin ${allow}`;
});
await run('4c CORS in a real browser', true, async () => {
  if (!process.env.PW || !process.env.CHROME) {
    throw new Error('set PW=<dir with node_modules/playwright> and CHROME=<chromium binary> for the browser proof');
  }
  const { chromium } = createRequire(`${process.env.PW}/`)('playwright');
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME });
  try {
    const page = await browser.newPage();
    // Serve the page at the allowed origin without binding the port (the owner's dev server may use it).
    await page.route(`${ORIGINS[0]}/**`, (r: { fulfill(o: object): Promise<void> }) => r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>cors</title>' }));
    await page.goto(`${ORIGINS[0]}/`);
    const url = await run_.presignGet(glbKey, 300);
    const out = await page.evaluate(async (u: string) => {
      try {
        const r = await fetch(u);
        const b = new Uint8Array(await r.arrayBuffer());
        const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map((x) => x.toString(16).padStart(2, '0')).join('');
        return { ok: r.ok, status: r.status, len: b.length, sha, type: r.headers.get('content-type'), etag: r.headers.get('etag') };
      } catch (e) {
        return { error: String(e) };
      }
    }, url);
    check(!('error' in out), `browser fetch blocked: ${(out as { error: string }).error}`);
    check((out as { status: number }).status === 200 && (out as { len: number }).len === glbBody.length, `got ${JSON.stringify(out)}`);
    check((out as { sha: string }).sha === createHash('sha256').update(glbBody).digest('hex'), 'browser got different bytes');
    // Range (step 5), same page.
    const range = await page.evaluate(async (u: string) => {
      try {
        const r = await fetch(u, { headers: { Range: 'bytes=0-15' } });
        return { status: r.status, len: (await r.arrayBuffer()).byteLength };
      } catch (e) {
        return { error: String(e) };
      }
    }, url);
    report('5 range request in the browser', 'error' in range || range.status !== 206 ? 'FAIL' : 'ok', JSON.stringify(range), false);
    return `bytes ${(out as { len: number }).len}, type ${(out as { type: string }).type}, etag ${(out as { etag: string | null }).etag ? 'visible' : 'not exposed'}${corsApi ? '' : ' (CORS was not set through the S3 API)'}`;
  } finally {
    await browser.close();
  }
});

// Clean up our own test objects, when DELETE is supported.
await run('cleanup (DELETE own test objects)', false, async () => {
  const gone: string[] = [];
  for (const k of [jsonKey, glbKey, ...(runtimeWrote ? [runtimeWriteKey] : [])]) {
    const res = await awsClient('publish').fetch(pub.objectUrl(k), { method: 'DELETE' });
    if (!res.ok) throw new Error(`DELETE answered ${res.status}; objects under ${prefix} remain`);
    gone.push(k);
  }
  return `${gone.length} objects deleted`;
});

const failed = rows.filter((r) => r.required && r.status !== 'ok' && r.status !== 'info');
console.log(`\n${failed.length ? `${failed.length} required check(s) failed: ${failed.map((r) => r.step).join(', ')}` : 'all required checks passed'}`);
process.exit(failed.length ? 1 : 0);
