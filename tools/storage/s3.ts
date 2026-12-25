/** S3-compatible object storage (AWS Signature V4 through aws4fetch; no AWS SDK). */
import { randomBytes } from 'node:crypto';
import { AwsClient } from 'aws4fetch';
import { createLocalStore } from './local.ts';
import { checkExpires, checkKey, checkUpload, tooLong, type ObjectStore, type ObjectUploads } from './types.ts';

export interface S3Config {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** `<endpoint>/<bucket>/<key>` when true, `<bucket>.<host>/<key>` otherwise. */
  forcePathStyle: boolean;
}

export interface S3Store extends ObjectStore, ObjectUploads {
  /** Signed request to the bucket itself (`?query`), for the live check; returns the raw response. */
  bucketRequest(method: string, query: string, init?: { body?: string; headers?: Record<string, string> }): Promise<Response>;
  objectUrl(key: string): string;
}

export function createS3Store(cfg: S3Config): S3Store {
  const client = new AwsClient({ accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey, service: 's3', region: cfg.region });
  const endpoint = new URL(cfg.endpoint);
  const base = (): URL => {
    const u = new URL(endpoint);
    u.search = '';
    if (cfg.forcePathStyle) u.pathname = `${endpoint.pathname.replace(/\/+$/, '')}/${cfg.bucket}`;
    else u.hostname = `${cfg.bucket}.${endpoint.hostname}`;
    return u;
  };
  const objectUrl = (key: string): string => {
    const u = base();
    u.pathname = `${u.pathname.replace(/\/+$/, '')}/${checkKey(key)}`;
    return u.toString();
  };
  /** An error that never contains a signed URL or a secret: method, key and a short excerpt of the answer. */
  const fail = async (what: string, key: string, res: Response): Promise<Error> => {
    const text = (await res.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200);
    return new Error(`${what} ${key}: HTTP ${res.status} ${text}`);
  };

  return {
    objectUrl,
    async presignGet(key, expiresSeconds) {
      const url = new URL(objectUrl(key));
      url.searchParams.set('X-Amz-Expires', String(checkExpires(expiresSeconds)));
      const signed = await client.sign(url.toString(), { method: 'GET', aws: { signQuery: true } });
      return signed.url;
    },
    async presignPut(key, file, expiresSeconds) {
      const { size, sha256, contentType } = checkUpload(file);
      const url = new URL(objectUrl(key));
      url.searchParams.set('X-Amz-Expires', String(checkExpires(expiresSeconds)));
      const headers = { 'Content-Type': contentType, 'x-amz-checksum-sha256': Buffer.from(sha256, 'hex').toString('base64') };
      // allHeaders: the size and the type are signed too
      const signed = await client.sign(url.toString(), { method: 'PUT', headers: { ...headers, 'Content-Length': String(size) }, aws: { signQuery: true, allHeaders: true } });
      return { url: signed.url, headers };
    },
    async head(key) {
      const res = await client.fetch(objectUrl(key), { method: 'HEAD' });
      if (res.status === 404) return undefined;
      if (!res.ok) throw await fail('HEAD', key, res);
      const etag = res.headers.get('etag') ?? undefined;
      const contentType = res.headers.get('content-type') ?? undefined;
      return { size: Number(res.headers.get('content-length') ?? 0), ...(etag ? { etag } : {}), ...(contentType ? { contentType } : {}) };
    },
    async put(key, body, opts) {
      const headers: Record<string, string> = { 'Content-Type': opts.contentType };
      if (opts.cacheControl) headers['Cache-Control'] = opts.cacheControl;
      const res = await client.fetch(objectUrl(key), { method: 'PUT', headers, body: body as Uint8Array<ArrayBuffer> });
      if (!res.ok) throw await fail('PUT', key, res);
    },
    async getBytes(key, maxBytes) {
      const res = await client.fetch(objectUrl(key), { method: 'GET' });
      if (res.status === 404) return undefined;
      if (!res.ok) throw await fail('GET', key, res);
      if (maxBytes === undefined || !res.body) return new Uint8Array(await res.arrayBuffer());
      const parts: Uint8Array[] = [];
      let length = 0;
      // leaving the loop with an error also ends the download
      for await (const part of res.body) {
        length += part.length;
        if (length > maxBytes) throw tooLong(key, maxBytes);
        parts.push(part);
      }
      return new Uint8Array(Buffer.concat(parts));
    },
    bucketRequest(method, query, init = {}) {
      const u = base();
      u.search = query;
      return client.fetch(u.toString(), { method, ...(init.headers ? { headers: init.headers } : {}), ...(init.body !== undefined ? { body: init.body } : {}) });
    },
  };
}

/** Without LOCAL_STORAGE_SECRET: a random secret for this process, so signed local URLs stop working on restart (never a known default). */
const processSecret = randomBytes(32).toString('hex');

/** The store chosen by the environment. `runtime` is read-only in practice (its key should only allow GET); `publish` writes. */
export function storeFromEnv(env: NodeJS.ProcessEnv, role: 'runtime' | 'publish'): ObjectStore & ObjectUploads {
  if (env.STORAGE === 'local') {
    const dir = env.LOCAL_STORAGE_DIR?.trim();
    if (!dir) throw new Error('STORAGE=local needs LOCAL_STORAGE_DIR');
    return createLocalStore({ dir, secret: env.LOCAL_STORAGE_SECRET?.trim() || processSecret, urlPrefix: env.LOCAL_STORAGE_URL_PREFIX?.trim() || '/objects/' });
  }
  const pick = (name: string): string => {
    const v = env[name]?.trim();
    if (!v) throw new Error(`${name} is not set`);
    return v;
  };
  const [idName, secretName] = role === 'publish' ? ['S3_PUBLISH_ACCESS_KEY_ID', 'S3_PUBLISH_SECRET_ACCESS_KEY'] : ['S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'];
  return createS3Store({
    endpoint: pick('S3_ENDPOINT'),
    region: env.S3_REGION?.trim() || 'us-east-1',
    bucket: pick('S3_BUCKET'),
    accessKeyId: pick(idName),
    secretAccessKey: pick(secretName),
    forcePathStyle: (env.S3_FORCE_PATH_STYLE ?? 'true').trim() !== 'false',
  });
}
