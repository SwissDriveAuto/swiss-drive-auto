# Hosted racing pilot

**Proposal for review · 2026-12-15 · based on [spec v0.35](PROJECT_SPEC.md)**

The first playable test is two invited players opening the same town square on different computers. Each signs in by email, downloads the map once and drives. One publishes a sprint and sends its link. The other finishes and both see the faster time. The next test adds a neighbouring block without downloading the original block again.

Keep local play, private houses and the JSON file server working as today. This proposal leaves the spec and [roadmap](ROADMAP.md) unchanged pending review. [Hosting notes](HOSTING.md) cover the existing setup and historical size measurements.

## Decisions to review

| Question | Proposed starting point | Consequence |
|---|---|---|
| How much map? | One complete 16 × 16 km grid block containing the town. Preview its coverage privately. Add the minimum adjacent blocks if a boundary cuts through the intended play area. | Fastest reuse of the block tools. A grid block can cover substantially more than a centred town square. Confirm the footprint before uploading. |
| Who gets in? | Owner, family and friends on a private deployment with invited email addresses. Registration on the first verified magic link. | No passwords or guest mode. Open registration waits for the public launch requirements in spec §§1–3 and P5. |
| What gets downloaded? | A versioned map installed in browser storage before driving, with game-style ground and default roof colours. | Longer first visit, predictable repeat play. Internet still required for sign-in, sharing and scores. No offline app promise. |
| How do maps grow? | Publish selected combinations, initially the starter and starter plus one neighbour. Share unchanged files between them. | Players choose an available expansion. Arbitrary combinations would need more work on stitching. |
| How competitive? | Friends' time trials, separate car and bike boards, client-reported times labelled unverified. | No live multiplayer, prizes, shared ghosts or cheat-proof ranking in this release. |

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

### 2. Produce a clean map with no imagery

- [ ] Use `tools/blocks/main.ts` locally. Read the centre from the ignored site file. Preview with `npm run blocks -- list --around site --radius 1`, then inspect the selected block and coverage. The radius selects whole intersecting blocks. Supply the reviewed IDs privately as `BLOCK_IDS`. Use fresh, unused directories for both sources and output so earlier aerial builds cannot carry over.

```sh
npm run blocks -- download --blocks "${BLOCK_IDS:?}" --data-dir "${FRESH_DATA:?}" --imagery none
npm run blocks -- download --blocks "$BLOCK_IDS" --data-dir "$FRESH_DATA" --imagery none --yes
npm run blocks -- build --blocks "$BLOCK_IDS" --data-dir "$FRESH_DATA" --map-dir "${FRESH_MAP:?}" --yes
```

- [ ] Add a regression test in `tools/blocks/` for zero imagery inputs, including roof fallback. Verify no SWISSIMAGE fetch, colour sampling, image layer, aerial file or imagery URL. Disable the hosted imagery switch and ignore saved imagery preferences. Keep terrain, game ground, buildings, roads, tunnels and navigation. Omit the address layer for the pilot and check map labels and teleport fallback.
- [ ] Use a neutral road spawn. Exclude site metadata, paths, house anchors, private models, personal edits, raw downloads and build caches. Inspect generated metadata as well as filenames. Keep all real artifacts and coverage reports outside tracked paths.
- [ ] Inventory source datasets, check their individual redistribution conditions and include required credits in the download and viewer. [swisstopo's terms](https://www.swisstopo.admin.ch/en/terms-of-use-free-geodata-and-geoservices) require attribution and list exceptions. Resolve any unclear source before release.

**Pass when** a clean build drives correctly in local preview with game ground only. Record bytes, file count and build time privately. Use those measurements to decide whether a full install is practical on the target devices.

### 3. Export a static playable release

- [ ] Add a local publisher under `tools/blocks/` with separate plan, export and upload operations. Require explicit block IDs and a fixed start block. Fail on missing, skipped or incompatible blocks. Reuse `StitchedWorld` in `viewer/stitch.ts` and the response logic in `viewer/package-server.ts`. Enumerate allowed logical files from the manifest and tile indexes, resolve each via `route` and `read`, and export the transformed bytes. Preserve sparse tiles. Never recursively upload a directory.
- [ ] Generate a versioned index containing release ID, format, fixed LV95 origin, bounds, block revisions, credits, world manifest, file paths, MIME types, sizes and SHA-256 hashes. Group files by block into deterministic bounded packs (start at 16 MiB, split only between files). Store offsets and lengths. Put merged graph, places and release-specific metadata in separate packs. Avoid timestamps in pack content. Address packs by hash and hash the index itself.
- [ ] Upload missing objects only. Verify stored sizes and checksums, then register the index hash, size, pack membership and release status in Neon in one transaction. Activate only complete releases. Keep previous versions for rollback. No object writes from player endpoints.

**Pass when** a synthetic export matches local server responses for terrain, roads, meshes, tunnels and map data. Reject traversal, symlinks escaping the build, unexpected files and broken references. Interrupted uploads leave the prior release active.

### 4. Register players and authorize downloads

- [ ] Add migrations for auth tables, invitations and profiles keyed by auth user ID. Generate a pseudonymous display handle. Keep email out of game responses. Configure a verified sender, stable HTTPS origin, secure session cookies and exact trusted origins. Keep database URLs, auth secret, mail key and storage credentials server-side. Document variable names in a blank example file.
- [ ] Mount Better Auth under `/api/auth/*`. Enforce invitations server-side at link request and account creation, including direct plugin calls. Recheck active membership on every protected request. Use a generic email response, shared rate limits by email and IP, hashed single-use tokens with a short expiry and same-origin return paths. Preserve a pending race link. Handle expired links, resend, logout and revocation. Redact tokens, email and signed URLs from logs.
- [ ] Implement `GET /api/maps` for the active catalog, sizes and index hashes. Implement `POST /api/maps/:release/downloads` for bounded batches of index or pack IDs. Check membership in the requested release before signing. Never accept arbitrary keys. Return private, non-cacheable responses. Restrict bucket CORS to approved origins and required methods. Disable listing and public reads.

**Pass when** an invited player registers once and signs back in, a stranger cannot register, a replayed link fails and a revoked session cannot request fresh URLs. Test callbacks with the actual mail provider on staging.

### 5. Install and play the starter map

- [ ] Show total and missing bytes, free space estimate and a Download button. Check storage quota, request persistence where supported, and limit concurrent transfers. Verify index hash and each pack before caching under stable hash keys. Refresh expired URLs, resume at pack boundaries and allow cancellation. Never store signed URLs as cache keys.
- [ ] Commit the active installation pointer only after verification. On startup check for eviction and offer repair. Keep the last playable release on failure. Support removing an installation and freeing only unreferenced browser packs. Explain shared-device retention and offer to clear downloads at logout.
- [ ] Provide a hosted `TileSource` in `viewer/src/world-package.ts` reading indexed slices with cancellation and bounded memory. Pass the installed manifest to `checkWorld`. Audit all direct fetches including `main.ts`, `map-tiles.ts`, navigation and HUD loaders. Inject the same file reader everywhere. Keep `PackageSource` locally. Disable hosted race and removal controls until their APIs exist.

**First playable milestone** — sign in, install, drive, fly, search and reload with no map re-download. Test quota exhaustion, corrupt bytes, interrupted transfer and eviction. Measure cold and repeat startup on a real browser. If full install is too costly, use the same index to fetch spawn packs first and cache others on demand.

### 6. Publish and share races

- [ ] Keep `HttpUserStore` for local use. In `main.ts` and `races.ts`, separate private editing, shared discovery and score submission. Reuse `race-model.ts` and `user-store.ts` validators. Disable hosted global removals and unsupported edits. Never publish drafts, ghosts or local user folders automatically.
- [ ] Create `drafts(owner_id, slug, doc, version)` unique per owner and slug, `races(id, owner_id, visibility)` and immutable `race_versions(id, race_id, revision, release_id, doc, published_at)` unique per race and revision. Use server-issued IDs, foreign keys and server timestamps. Enforce optimistic draft updates and owner-only edits. Validate body size, schema, playable gates, laps, ramps, bounds and package stamp against the selected release.
- [ ] Add private draft CRUD under `/api/drafts`, explicit `POST /api/races`, owner revision publishing, unpublish, paginated `GET /api/races?release=…` and `GET /api/race-versions/:id`. List published races to members. Add Copy link using `/?race=<version-id>`. Escape user text. Resolve the link after login, prompt for the matching map and jump to the existing start panel. Show a clear message for unavailable versions.

**Pass when** two players can use the same draft slug independently. A second player can open and race a shared version but cannot read its draft, edit it or publish as its creator. Edits create new versions without changing historical times.

### 7. Record finishes and show standings

- [ ] Add `attempts(id, user_id, race_version_id, vehicle, rules_version, started_at, expires_at, finished_at, elapsed_ms, splits_ms)`. Index by board keys, player and time. Issue one attempt on a normal start via `POST /api/attempts`. Pin vehicle, release via race version, and physics rules. Disable score submission for designer tests, teleports and modified physics. Allow practice if the service is down.
- [ ] On finish, submit integer milliseconds and splits to `POST /api/attempts/:id/finish`. Convert once from the race clock. Verify ownership, expiry, positive bounded duration, expected ordered gate and lap splits, final split and plausible server elapsed time. Consume atomically. A repeated identical request returns the original result, conflicting repeats fail. Rate-limit starts and finishes. These checks cannot prove a valid drive.
- [ ] For `GET /api/race-versions/:id/leaderboard?vehicle=…`, filter by rules version and valid finishes, take each player's minimum, rank equal times equally and use a stable secondary order. Show top entries, personal best and own rank with handles only. Provide an operator action to invalidate abusive results and hide races. Derive records from accepted attempts.

**Pilot complete when** two accounts finish the same race, a slower retry preserves the best, ties display correctly and concurrent retries count once. Test separate vehicles, new revisions, forged ownership, invalid splits and stale attempts.

### 8. Expand the map

- [ ] Publish a second release with the same start block and one adjacent block. Keep block-local packs stable. Regenerate the stitched manifest, graph and places. Compare hashes and explain any changed original packs. Show the expansion footprint and incremental bytes in a hosted picker, separate from the local build controls.
- [ ] Install only missing packs and switch releases on reload. Keep the original selectable. Pin races to their exact release for now. Offer switching back from a race link. Later allow reviewed republishing on a larger map with a fresh board.
- [ ] Test crossing in both directions, routing and searching across the seam, tunnel and collision alignment, unchanged start coordinates, cancellation and rollback. Confirm from network traces that unchanged packs transferred zero bytes. Before offering arbitrary subsets, move the stitching transforms and index merge into a browser worker or design another measured solution.

## Before inviting players

- [ ] Test a clean deployment with isolated staging data. Document migrations, publishing, invitation and revocation commands, backup restore, release rollback and app rollback. Keep schema changes backward compatible through rollback.
- [ ] Agree on retention and account deletion, explain who sees races and handles, and give players a way to report a race or request removal. Avoid recording movement traces. Check access controls on every API and deployment alias. Keep public launch blocked until the spec's privacy and legal gates are met.
- [ ] Estimate monthly download volume from measured starter bytes × fresh installs plus expansion bytes × upgrades and retries. Check current storage, requests, egress, functions, database and email costs. Set alerts and a switch to pause new downloads. Track aggregate errors and download sizes without player locations.
