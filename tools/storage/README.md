# Object storage (`tools/storage`)

One small interface for the bytes of published maps, with two implementations. The publisher and the streaming server use it; so can a self-hoster.

| File | What |
|---|---|
| `types.ts` | `ObjectReader` (`presignGet`), `ObjectWriter` (`head`, `put`, `getBytes`), `ObjectUploads` (`presignPut`), `checkKey`, `contentTypeFor`, `checkExpires` |
| `s3.ts` | `createS3Store(cfg)` for any S3-compatible endpoint (AWS Signature V4 through `aws4fetch`, no AWS SDK); `storeFromEnv(env, 'runtime' \| 'publish')` |
| `local.ts` | `createLocalStore({ dir, secret, urlPrefix })`: files in a folder, atomic writes, HMAC-signed URLs, content type and `Cache-Control` kept in `<dir>/.meta/`; `serveLocalObject(req, store)` verifies and serves them, `receiveLocalObject(req, store)` takes the file of an upload address |
| `check.ts` | `npm run storage:check`: live check of a real bucket |
| `index.ts` | Package export `./tools/storage` (Node only): everything above but the live check, for hosts that sign or serve objects |

## Keys and files

- Keys are ASCII `[a-z0-9._/-]`, at most 512 characters, no `.` or `..` segment, no `//`, no leading or trailing `/`. Every method checks the key first. Keys need no extension (content-addressed `files/<aa>/<sha256>`).
- `put` stores the caller's content type and `Cache-Control` with the object (in S3 as object metadata, locally in `<dir>/.meta/`). `contentTypeFor(path)` gives the type of a published file type (`.json`, `.glb`, `.bin`, `.v8`, `.jpg`, `.png`, `.webp`) and throws on anything else, so the publisher must know every type it uploads. Without a stored `Cache-Control` the local server sends `private, no-cache`.
- Published `files/` objects are immutable: upload them with `immutableCacheControl(isPrivate)`.
- Single `PUT`s only (files are small); no multipart upload.

## Uploads by somebody else

`presignPut(key, { size, sha256, contentType }, expiresSeconds)` gives an address for one file at one key, and the headers to send with it. A browser sends the file there with `PUT`, so it does not go through the server.

- The size, the type and the SHA-256 are signed. A storage checks the size with the signature, and the hash only when it knows the header `x-amz-checksum-sha256`; others ignore it. **Do not rely on either:** ask `head` for the size, read with `getBytes(key, size)`, which stops at this length, and compare the hash.
- The address works until it expires, also a second time. Use a random key for each upload, and copy what you checked to another key.
- The key pair that signs needs the right to write. Use one that can only write where uploads wait.
- The bucket's CORS rules must allow `PUT` and the two headers from the address of the page.

## Two key pairs

`S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY` is the **runtime** pair: it only needs to read, and it is the only pair a deployed server holds. `S3_PUBLISH_*` is the **publisher** pair with write access and never leaves the operator's machine. See `.env.example` for all variables. `STORAGE=local` (with `LOCAL_STORAGE_DIR`) uses a folder instead of a bucket. Without `LOCAL_STORAGE_SECRET` the signing secret is random per process (signed URLs stop working on restart); set one when self-hosting.

## Live check

`npm run storage:check` needs both key pairs in `.env`. It writes under `check/<random>/` only, and checks: upload and `head`; a presigned GET (right bytes and content type, an expired URL and a modified signature refused); no public access (unsigned GET and listing refused, the runtime key cannot write); CORS for `http(s)://localhost:5173`, set with `PutBucketCors` only when the bucket has no CORS configuration yet (an existing one is never replaced) and proven by a `fetch` in a real browser (Playwright: `PW=<dir with node_modules/playwright> CHROME=<chromium binary>`); and a range request (optional). Only an authorization refusal (400, 401, 403; 404 for unsigned reads) counts as refused: a server error is a failure. It exits non-zero when a required check fails.

Seen on an OpenStack Swift gateway with the S3 API (2026-12): the signing region is `us-east-1` whatever the cloud's own region is called (another name is refused as `AuthorizationHeaderMalformed`); `PutBucketCors` answers 501, and CORS is set as container metadata instead (`openstack container set --property Access-Control-Allow-Origin="<origin> <origin>" --property Access-Control-Expose-Headers="ETag Content-Length" --property Access-Control-Max-Age=3600 <bucket>`), which the S3 gateway then honours (4b and 4c pass); an anonymous bucket listing is answered `412 Bad URL` (refused); and EC2 credentials carry the user's full project rights, so the runtime key can write (3c fails; two pairs still let each be revoked alone).
