/**
 * The object storage interface of the map publisher and the streaming
 * server. Two implementations: S3-compatible storage (s3.ts) and a folder
 * on disk (local.ts). See README.md.
 */

/** Runtime side: read-only. */
export interface ObjectReader {
  /** A URL the browser can GET for `expiresSeconds` (60–3600). */
  presignGet(key: string, expiresSeconds: number): Promise<string>;
}

/** Publisher side: never deployed to a public host. */
export interface ObjectWriter {
  head(key: string): Promise<{ size: number; etag?: string; contentType?: string } | undefined>;
  put(key: string, body: Uint8Array, opts: { contentType: string; cacheControl?: string }): Promise<void>;
  /** For verification after an upload. With `maxBytes` a longer object is an error, and reading stops there: for files of strangers. */
  getBytes(key: string, maxBytes?: number): Promise<Uint8Array | undefined>;
}

/** The one file that a signed upload address takes. */
export interface UploadFile {
  /** Exact size in bytes. */
  size: number;
  /** SHA-256 of the bytes, hex in small letters. */
  sha256: string;
  contentType: string;
}

/** A `PUT` to `url` with these headers and the bytes; `Content-Length` is set by whoever sends it. */
export interface UploadRequest {
  url: string;
  headers: Record<string, string>;
}

/** For an upload by somebody else, for example from a browser: the bytes do not go through the server. */
export interface ObjectUploads {
  /**
   * A signed address for one file at one key, for `expiresSeconds` (60–3600). Until then the file can be sent again.
   * Size and hash are signed, but not every storage checks them: read the object with `head` and `getBytes(key, size)`
   * and compare the hash before you use it.
   */
  presignPut(key: string, file: UploadFile, expiresSeconds: number): Promise<UploadRequest>;
}

export type ObjectStore = ObjectReader & ObjectWriter;

/** Cache-Control for immutable `files/` objects: `public` for public buckets, `private` for private ones. */
export function immutableCacheControl(isPrivate: boolean): string {
  return `${isPrivate ? 'private' : 'public'}, max-age=31536000, immutable`;
}

export const MIN_EXPIRES_SECONDS = 60;
export const MAX_EXPIRES_SECONDS = 3600;

const KEY_RE = /^[a-z0-9][a-z0-9._/-]*$/;

/** Returns the key when it is valid, throws otherwise. Every store method calls it first. */
export function checkKey(key: string): string {
  if (typeof key !== 'string' || key.length === 0 || key.length > 512) throw new Error('invalid storage key: length');
  if (!KEY_RE.test(key)) throw new Error('invalid storage key: characters');
  if (key.includes('//') || key.endsWith('/')) throw new Error('invalid storage key: empty segment');
  if (key.split('/').some((s) => s === '..' || s === '.')) throw new Error('invalid storage key: . or .. segment');
  return key;
}

/** Checks what an upload address is signed for. */
export function checkUpload(file: UploadFile): UploadFile {
  if (!Number.isSafeInteger(file.size) || file.size < 1) throw new Error('invalid upload: size');
  if (!/^[0-9a-f]{64}$/.test(file.sha256)) throw new Error('invalid upload: sha256');
  if (!/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(file.contentType)) throw new Error('invalid upload: content type');
  return file;
}

/** The error of `getBytes` for an object that is longer than allowed. */
export const tooLong = (key: string, maxBytes: number): Error => new Error(`GET ${key}: longer than ${maxBytes} bytes`);

/** Checks a presign lifetime. */
export function checkExpires(seconds: number): number {
  if (!Number.isInteger(seconds) || seconds < MIN_EXPIRES_SECONDS || seconds > MAX_EXPIRES_SECONDS) {
    throw new Error(`invalid expiry: ${MIN_EXPIRES_SECONDS}–${MAX_EXPIRES_SECONDS} seconds`);
  }
  return seconds;
}

const CONTENT_TYPES: Record<string, string> = {
  json: 'application/json',
  glb: 'model/gltf-binary',
  bin: 'application/octet-stream',
  v8: 'application/octet-stream',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  // the source files behind layers with OpenStreetMap data
  gpkg: 'application/geopackage+sqlite3',
  zip: 'application/zip',
};

/** The content type of a published file type; throws on an unknown one (the publisher must know every type it uploads). */
export function contentTypeFor(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  const ext = dot < 0 ? '' : name.slice(dot + 1);
  const type = Object.hasOwn(CONTENT_TYPES, ext) ? CONTENT_TYPES[ext] : undefined;
  if (!type) throw new Error(`no content type known for ${JSON.stringify(path)}`);
  return type;
}
