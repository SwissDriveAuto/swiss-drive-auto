# Object storage (`tools/storage`)

One small interface for the bytes of published maps, with two implementations. The publisher and the streaming server use it; so can a self-hoster.

| File | What |
|---|---|
| `types.ts` | `ObjectReader` (`presignGet`), `ObjectWriter` (`head`, `put`, `getBytes`), `checkKey`, `contentTypeFor`, `checkExpires` |
| `s3.ts` | `createS3Store(cfg)` for any S3-compatible endpoint (AWS Signature V4 through `aws4fetch`, no AWS SDK); `storeFromEnv(env, 'runtime' \| 'publish')` |
| `local.ts` | `createLocalStore({ dir, secret, urlPrefix })`: files in a folder, atomic writes, HMAC-signed URLs; `serveLocalObject(req, store)` verifies and serves them |
| `check.ts` | `npm run storage:check`: live check of a real bucket |

## Keys and files

- Keys are ASCII `[a-z0-9._/-]`, at most 512 characters, no `..` segment, no `//`, no leading or trailing `/`. Every method checks the key first.
- Content types come from the extension and only for the published file types (`.json`, `.glb`, `.bin`, `.v8`, `.jpg`, `.png`, `.webp`); anything else is an error, so the publisher must know every type it uploads.
- Published `files/` objects are immutable: upload them with `immutableCacheControl(isPrivate)`.
- Single `PUT`s only (files are small); no multipart upload.

## Two key pairs

`S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY` is the **runtime** pair: it only needs to read, and it is the only pair a deployed server holds. `S3_PUBLISH_*` is the **publisher** pair with write access and never leaves the operator's machine. See `.env.example` for all variables. `STORAGE=local` (with `LOCAL_STORAGE_DIR`) uses a folder instead of a bucket.

## Live check

`npm run storage:check` needs both key pairs in `.env`. It writes under `check/<random>/` only, and checks: upload and `head`; a presigned GET (right bytes and content type, an expired URL and a modified signature refused); no public access (unsigned GET and listing refused); CORS for `http(s)://localhost:5173`, set with `PutBucketCors` and proven by a `fetch` in a real browser (Playwright: `PW=<dir with node_modules/playwright> CHROME=<chromium binary>`); and a range request. It exits non-zero when a required check fails.
