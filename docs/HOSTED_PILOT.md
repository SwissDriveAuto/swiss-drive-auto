# Hosted racing pilot

**Proposal for review · 2026-12-15 · based on [spec v0.35](PROJECT_SPEC.md)**

The first playable test is two invited players opening the same town square on different computers. Each signs in by email, selects **Play Now** and drives while nearby tiles stream. One publishes a sprint and sends its link. The other finishes and both see the faster time. The next test adds a neighbouring block without downloading the original block again.

Keep local play, private houses and the JSON file server working as today. This proposal leaves the spec and [roadmap](ROADMAP.md) unchanged pending review. [Hosting notes](HOSTING.md) cover the existing setup and historical size measurements.

## Decisions to review

| Question | Proposed starting point | Consequence |
|---|---|---|
| How much map? | One complete 16 × 16 km grid block containing the town. Preview its coverage privately. Add the minimum adjacent blocks if a boundary cuts through the intended play area. | Fastest reuse of the block tools. A grid block can cover substantially more than a centred town square. Confirm the footprint before uploading. |
| Who gets in? | Owner, family and friends on a private deployment with invited email addresses. Registration on the first verified magic link. | No passwords or guest mode. Open registration waits for the public launch requirements in spec §§1–3 and P5. |
| What gets downloaded? | Play Now streams visible and nearby tiles. Download Map optionally saves a complete block for later. | Both reuse cached files. Internet remains necessary for uncached areas, sign-in, sharing and scores. |
| How do maps grow? | Publish blocks independently and stitch them in the browser (Option B). | Adding a neighbour requires a catalog update. Existing blocks stay unchanged. |
| How competitive? | Friends' time trials, separate car and bike boards, client-reported times labelled unverified. | No live multiplayer, prizes, shared ghosts or cheat-proof ranking in this release. |

## How Play Now works (Option B)

A 16 × 16 km block is a build and publishing unit. Its folder already contains individually downloadable files. Terrain ranges from a 16 km overview to 500 m detail tiles. Detailed buildings and roads use 1 km tiles. For example, the browser can fetch one `terrain/{level}/{x}_{y}.bin` and one `buildings/{x}_{y}.glb` directly from S3-compatible storage. No new grid, archive or geodata rebuild is needed for streaming.

1. Sign in, read the catalog and load the starter block's manifest and file index.
2. Fetch the overview and the files needed to render and drive safely at spawn. Start play as soon as those are ready. Leave distant detailed buildings and roads on storage.
3. As the player moves, select tiles by distance and screen size, prefetch ahead and reuse cached files. Near a boundary, fetch the neighbour's metadata and align its tiles in the current world frame.
4. **Download Map** fills in missing files for selected blocks using the same cache. **Manage Maps** shows coverage, saved bytes, updates and removal. Browser storage may be evicted.

This moves work currently done by the local server into the browser. The publisher keeps playable tile bytes unchanged. The browser must handle coordinate shifts and navigation merging before seamless travel works. Measure startup traffic and frame times before setting performance targets.

## Deployment

- **Vercel** serves the existing Vite build and same-origin Node functions under `/api`. Use repository root, `npm ci`, `npm run viewer:build`, output `viewer/dist`. Keep the local Vite middleware out of production. Serve only small requests through functions, respecting [function limits](https://vercel.com/docs/functions/limitations).
- **Neon Postgres** holds accounts, sessions, invitations, map release metadata, drafts, published races and times. Use [pooled connections](https://neon.com/docs/connect/connection-pooling) at runtime, a direct connection for migrations and a separate database or branch for previews. Use versioned SQL migrations with the Better Auth schema generated for the pinned dependency version.
- **Better Auth** with its [magic link plugin](https://www.better-auth.com/docs/plugins/magic-link) and a transactional email provider such as Resend fits the existing TypeScript app. Configure only this sign-in method. No frontend framework migration needed.
- **Private S3 bucket** holds immutable outputs built on the operator's machine. The API authorizes short-lived [presigned GETs](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html). Browser downloads go directly to storage. Other S3-compatible stores can use the same adapter after signing and CORS tests. Give the runtime read-only access and keep upload credentials on the publisher.
- **Browser** keeps map bytes in Cache Storage and installation indexes in IndexedDB. Settings remain local. A downloaded map can be copied by its recipient. Revoking access prevents future requests and cannot recall copies.

## Implementation order

Each numbered task is a suggested pull request. Work in sequence. Use synthetic fixtures, run `npm run check` for each change and `npm run viewer:build` for viewer changes. Include new server code and tests in the root TypeScript and test commands. Update roadmap checkboxes only when their actual scope passes.

### 1. Record approval and establish the hosted entry point

- [ ] After review, update the spec version and status, document the approved private deployment boundary and add separate pilot milestones to the roadmap. Reconcile the local-only assumptions in HOSTING.md.
- [ ] Add an explicit hosted build mode to `viewer/vite.config.ts` and a hosted bootstrap before `viewer/src/main.ts` starts the game. Default to local for existing commands. Exclude the local block management page from hosted output. Never expose the local build, package, house or generic user-file APIs.
- [ ] Add Vercel configuration and a minimal health endpoint. Keep `data/`, linked folders, secrets, local builds and private files out of deployment inputs. Inspect the built output and function bundles. Protect preview and pilot deployments, including aliases. Verify invited users can return through deployment protection from email. If protection requires a second login, resolve that before inviting players. Keep tests private until then.

**Pass when** the hosted shell shows a sign-in screen with zero package probes, local preview still loads a fictional fixture, and an unauthenticated request cannot retrieve game data.

### 2. Validate existing blocks or build without imagery

- [ ] Prefer existing compatible blocks. Check actual cell coverage, format, provenance and the exclusions below. If a block passes, skip the build commands. Use the following fallback for missing or unsuitable blocks.

- [ ] Use `tools/blocks/main.ts` locally. Read the centre from the ignored site file. Preview with `npm run blocks -- list --around site --radius 1`, then inspect the selected block and coverage. The radius selects whole intersecting blocks. Supply the reviewed IDs privately as `BLOCK_IDS`. Use fresh, unused directories for both sources and output so earlier aerial builds cannot carry over.

```sh
npm run blocks -- download --blocks "${BLOCK_IDS:?}" --data-dir "${FRESH_DATA:?}" --imagery none
npm run blocks -- download --blocks "$BLOCK_IDS" --data-dir "$FRESH_DATA" --imagery none --yes
npm run blocks -- build --blocks "$BLOCK_IDS" --data-dir "$FRESH_DATA" --map-dir "${FRESH_MAP:?}" --yes
```

- [ ] Add a regression test in `tools/blocks/` for zero imagery inputs, including roof fallback. Verify no SWISSIMAGE fetch, colour sampling, image layer, aerial file or imagery URL. Disable the hosted imagery switch and ignore saved imagery preferences. Keep terrain, game ground, buildings, roads, tunnels and navigation. Omit the address layer for the pilot and check map labels and teleport fallback.
- [ ] Use a neutral road spawn. Exclude site metadata, paths, house anchors, private models, personal edits, raw downloads and build caches. Inspect generated metadata as well as filenames. Keep all real artifacts and coverage reports outside tracked paths.
- [ ] Inventory source datasets, check their individual redistribution conditions and include required credits in the download and viewer. [swisstopo's terms](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices) require attribution and list exceptions. Resolve any unclear source before release.

**Pass when** the selected block drives correctly in local preview with game ground only. Record bytes, file count and optional build time privately.

### 3. Publish individual block revisions

- [ ] Add a local publisher under `tools/blocks/` with a dry run and explicit upload. Select block IDs explicitly. Enumerate allowed files from each manifest and tile indexes. Preserve sparse coverage, omit excluded layers and sanitize the published manifest. Reject traversal, escaping symlinks and broken references. Never recursively upload a directory.
- [ ] Give each block an immutable revision and index of relative paths, MIME types, sizes and SHA-256 hashes. Include grid, LV95 origin, coverage, format and credits. Upload each playable file as a separate object under a versioned prefix. Skip verified existing objects. Leave coordinates in the block's own frame.
- [ ] Verify uploads before atomically activating the revision in Neon's catalog. Keep earlier revisions for races and rollback. A release ID identifies a fixed start block and a list of block revisions for a race or saved selection. Store references only. Never precompute all combinations or upload a merged world.

**Pass when** the published synthetic tiles match the source bytes, an interrupted upload leaves the previous catalog active and publishing a neighbour writes no files for the original block.

### 4. Register players and authorize downloads

- [ ] Add migrations for auth tables, invitations and profiles keyed by auth user ID. Generate a pseudonymous display handle. Keep email out of game responses. Configure a verified sender, stable HTTPS origin, secure session cookies and exact trusted origins. Keep database URLs, auth secret, mail key and storage credentials server-side. Document variable names in a blank example file.
- [ ] Mount Better Auth under `/api/auth/*`. Enforce invitations server-side at link request and account creation, including direct plugin calls. Recheck active membership on every protected request. Use a generic email response, shared rate limits by email and IP, hashed single-use tokens with a short expiry and same-origin return paths. Preserve a pending race link. Handle expired links, resend, logout and revocation. Redact tokens, email and signed URLs from logs.
- [ ] Implement `GET /api/maps` for the active catalog, sizes and index hashes. Implement `POST /api/maps/:block/:revision/downloads` for bounded batches of manifest, index or tile IDs. Check access and file membership in the requested block revision before signing. Never accept arbitrary keys. Return private, non-cacheable responses. Restrict bucket CORS to approved origins and required methods. Disable listing and public reads.

**Pass when** an invited player registers once and signs back in, a stranger cannot register, a replayed link fails and a revoked session cannot request fresh URLs. Test callbacks with the actual mail provider on staging.

### 5. Stream the starter block and support optional downloads

- [ ] Implement a hosted `TileSource` in `viewer/src/world-package.ts`. Feed the manifest to `checkWorld` and reuse `WorldStreamer` and `tiles.ts` for selection. Route direct fetches in `main.ts`, `map-tiles.ts`, navigation and HUD loaders through the same reader. Keep local `PackageSource`. Disable hosted race and removal controls until their APIs exist.
- [ ] Verify the index against the catalog hash. Look up raw files by content hash before requesting signed URLs. Batch cache misses, verify bytes, deduplicate pending reads and renew expired URLs. Never cache by signed URL. Bound concurrency and memory, cancel stale requests and prioritise visible terrain and road collisions over background downloads. Pause safely with retry if essential geometry is missing.
- [ ] For Download Map, show remaining bytes and quota, request persistence where supported and support pause and resume per file. Mark a revision complete only after verification. Detect eviction and repair gaps. Keep the prior revision usable during updates. Remove only unreferenced browser files and offer to clear saved maps at logout.

**First playable milestone** — on a cold cache, drive before the whole block transfers. Verify in browser network traces that distant detail stays unfetched, moving requests new tiles and revisiting cached areas transfers no duplicate tile bytes. Measure startup bytes, request count and time to drive. Test interrupted downloads, corrupt files, quota exhaustion, eviction and a complete block with tile requests disabled.

### 6. Publish and share races

- [ ] Keep `HttpUserStore` for local use. In `main.ts` and `races.ts`, separate private editing, shared discovery and score submission. Reuse `race-model.ts` and `user-store.ts` validators. Disable hosted global removals and unsupported edits. Never publish drafts, ghosts or local user folders automatically.
- [ ] Create `drafts(owner_id, slug, doc, version)` unique per owner and slug, `races(id, owner_id, visibility)` and immutable `race_versions(id, race_id, revision, release_id, doc, published_at)` unique per race and revision. Use server-issued IDs, foreign keys and server timestamps. Enforce optimistic draft updates and owner-only edits. Validate body size, schema, playable gates, laps, ramps, bounds and package stamp against the selected release.
- [ ] Add private draft CRUD under `/api/drafts`, explicit `POST /api/races`, owner revision publishing, unpublish, paginated `GET /api/races?release=…` and `GET /api/race-versions/:id`. List published races to members. Add Copy link using `/?race=<version-id>`. Escape user text. Resolve the link after login, prompt for the matching map and jump to the existing start panel. Show a clear message for unavailable versions.

- [ ] Before a timed start, preload the course corridor and required collision tiles for the pinned revisions. Include a margin for detours. Show progress and retry before starting the clock.

**Pass when** two players can use the same draft slug independently. A second player can open and race a shared version but cannot read its draft, edit it or publish as its creator. Edits create new versions without changing historical times.

### 7. Record finishes and show standings

- [ ] Add `attempts(id, user_id, race_version_id, vehicle, rules_version, started_at, expires_at, finished_at, elapsed_ms, splits_ms)`. Index by board keys, player and time. Issue one attempt on a normal start via `POST /api/attempts`. Pin vehicle, release via race version, and physics rules. Disable score submission for designer tests, teleports and modified physics. Allow practice if the service is down.
- [ ] On finish, submit integer milliseconds and splits to `POST /api/attempts/:id/finish`. Convert once from the race clock. Verify ownership, expiry, positive bounded duration, expected ordered gate and lap splits, final split and plausible server elapsed time. Consume atomically. A repeated identical request returns the original result, conflicting repeats fail. Rate-limit starts and finishes. These checks cannot prove a valid drive.
- [ ] For `GET /api/race-versions/:id/leaderboard?vehicle=…`, filter by rules version and valid finishes, take each player's minimum, rank equal times equally and use a stable secondary order. Show top entries, personal best and own rank with handles only. Provide an operator action to invalidate abusive results and hide races. Derive records from accepted attempts.

**Pilot complete when** two accounts finish the same race, a slower retry preserves the best, ties display correctly and concurrent retries count once. Test separate vehicles, new revisions, forged ownership, invalid splits and stale attempts.

### 8. Stitch neighbouring blocks in the browser

- [ ] Split `viewer/stitch.ts` into shared grid, routing and transform logic plus a Node filesystem adapter for `viewer/package-server.ts`. Replace Node-specific paths and buffers in shared code with logical file IDs and typed arrays. Use an asynchronous browser adapter and a Web Worker for expensive transforms and merges.
- [ ] Keep the start block's origin fixed. Reuse the existing placement rules for terrain and ground. Shift building and road meshes, road lines, map tiles and tunnels into that frame on demand. Merge graph nodes and place indexes for loaded blocks. Keep raw cached tiles independent of the origin. Key any transformed copies by revision and frame.
- [ ] Discover neighbours from catalog coverage and prefetch before reaching an edge. Add compatible blocks to the active world without reloading or resetting the player. Offer explicit selection in Manage Maps. Handle missing cells, incompatible grids and unavailable neighbours with a visible boundary. Pin the required revisions for a race even if newer blocks are available.
- [ ] Compare a synthetic two-block browser world against local server output. Test both crossing directions, negative grid offsets, routes, search, tunnel seams and collisions. Check frame times and memory during transitions.

**Pass when** an independently published neighbour becomes driveable in the same session. Network traces show no repeat downloads of unchanged cached tiles and no full neighbour download on crossing.

## Before inviting players

- [ ] Test a clean deployment with isolated staging data. Document migrations, publishing, invitation and revocation commands, backup restore, release rollback and app rollback. Keep schema changes backward compatible through rollback.
- [ ] Agree on retention and account deletion, explain who sees races and handles, and give players a way to report a race or request removal. Avoid recording movement traces. Check access controls on every API and deployment alias. Keep public launch blocked until the spec's privacy and legal gates are met.
- [ ] Estimate monthly download volume from measured streaming bytes per session, optional downloads, updates and retries. Check current storage, requests, egress, functions, database and email costs. Set alerts and a switch to pause new downloads. Track aggregate errors and download sizes without player locations.
