# The engine API

The game is an engine plus a small app that starts it. The local app (`src/main.ts`) is one such app; [`examples/custom-host/`](../examples/custom-host/) is a second one, and the template for your own: a hosted version, a kiosk, a page with your own sign-in or leaderboard. A host never copies or patches engine files: what it needs is an option, a plugin, a slot or an event here, and when something is missing, it is added to the engine first.

## Using it

The engine is TypeScript source, built by the host's bundler (Vite). Add this repository as a dependency (a git submodule, a workspace or a `file:` dependency) and import the public entry and the stylesheets:

```ts
import { startGame, PackageSource, HttpUserStore, type GamePlugin, type GameHandle } from 'your-map-your-rules/engine';
import 'your-map-your-rules/engine/style.css';
import 'your-map-your-rules/engine/map.css';

const handle = await startGame({
  container: document.getElementById('game')!,
  source: new PackageSource('./map/'),
  userStore: new HttpUserStore('/api/user/'),
  settingsStorage: localStorage,
  plugins: [myPlugin],
});
await handle.ready;
```

A server that stores user data for players (races, drafts, results, ghosts) imports the formats from `your-map-your-rules/user-data` (`src/user-data.ts`: `COLLECTIONS`, `validateDoc`, `checkRace`, `checkResult`, `playerResults`, `checkPlayers`, `playable`, `isSlug`, `runGates`, `RACE_RULES_VERSION`, `RACE_LIMITS`, `isVehicleKind`, `LIMITS`, …): the same validators the game uses, without browser code. The validators keep fields that a format does not have, for a document of a newer game; a server for strangers removes them with `knownFields(collection, checked)`, which also writes the dates again as ISO texts and cuts overlong texts in the map stamp. `HttpUserStore` reads an error's message from `{ error: "text" }` (the local server) or `{ error: { code, message } }`.

A host that keeps the player's settings itself (for example on a server, for each account) imports their format from `your-map-your-rules/settings` (`src/settings-data.ts`: `fromStored`, `toStored`, `DEFAULT_OPTIONS`, `SETTINGS_VERSION`; no browser code). `fromStored(raw)` reads anything and never throws: what the game cannot read stays at its default and is listed in `warnings`. `toStored(settings)` gives the differences from the defaults, the form that the game saves under its key in `settingsStorage`. A plugin puts settings into the game with `ctx.settings.apply`, also before the world loads (in a `beforeStart` screen, after the sign-in).

Only what `src/engine.ts`, `src/user-data.ts`, `src/settings-data.ts` and `src/credits-entry.ts` export is the API; other modules may change at any time. The page also needs:

- the engine's sounds at `./sounds/` relative to the page (`viewer/public/sounds/`, for Vite as the `publicDir`: see the example's `vite.config.ts`); without them the game is silent;
- the surfaces of streets, lawns, walls and roofs close up, the leaves of the trees, and the photographed sky, at `./textures/` relative to the page (`viewer/public/textures/`); without them the game keeps the simpler patterns, trees and clouds made in code;
- the parked aircraft of the airports at `./models/aircraft.glb` relative to the page (`viewer/public/models/`), when a map has some; without the file the stands are empty;
- one game per page: the engine's markup uses fixed ids, and its HUD is fixed to the window.

## Options

`startGame(options: GameOptions): Promise<GameHandle>`.

| Option | Meaning |
|---|---|
| `container` | The element the game builds its screen in (it gets the class `yourmap-game` and the state classes `driving`, `gamepad`, `settings-open`, `cursor-idle`, `game-paused`, `split-screen`). |
| `gameName` | The game's name at the top of the help panel (H), shown as text, never as HTML. Default: "Swiss Drive Auto". It is also the start of the file names of saved pictures. The page's title and loading screen are the host's own. |
| `pictureLogo` | The address of your logo for the pictures that players save in the pause (below, "Pictures of the pause"). Undefined: no logo. |
| `versionText` | A short text for the host's version, for example a commit hash, so that a video or a report of a mistake says what ran. It stands quietly in the title row of the frame-rate box (in VR it is the last line of the panel, when its seven lines have room), shown as text, never as HTML, on one line and cut when it is longer than 32 characters. Undefined or empty: nothing. |
| `credits` | `WorkCredit[]` (`{ title, author, licence, url?, licenceUrl?, note?, changes?, kind?, object? }`): the host's own works by others, listed after the engine's on the page "Credits" (see "The credits" below). Texts are shown as text, never as HTML; only an http(s) address becomes a link, which opens in a new tab. `note` is a line under the title. `kind` (`landmark`, `model`, `sound`, `object` or `software`) chooses the group; without it the work stands under "More works". `object` is the id of the landmark or the extra object that the work is in the map: while the game's list of landmarks has it, the row gets a button that closes the page and takes the player above it; it is grey when its area is not in the map. `await worksCredits()` gives the engine's list, without the host's. It needs Vite (or a bundler that knows `?raw` imports), which reads CREDITS.md at build time. A licence such as CC BY asks for the credit where the work is used: keep the list reachable for your players. |
| `creditsSections` | `CreditsSection[]` (`{ title, content }`, `content` an element): the host's own sections on the page "Credits", after the sources of the map, for example where players can get the map data under the ODbL. In the player's language, like every content of the host. |
| `outline` | The URL of an overview map file (`yourmap-overview`, e.g. the package export `your-map-your-rules/engine/ch-overview.json`): the full-screen map shows its canton outlines, lakes, motorways and main roads outside the loaded area (the source's `loadedAreas()`, else the world's extent) and may be panned over all of it. Undefined: the map shows the loaded area only. |
| `countryPlaces` | The URL of a places file with an LV95 `origin` (e.g. the package export `your-map-your-rules/engine/ch-places.json`, Switzerland's towns, localities, stations, piers and cable cars): the map's search and labels cover the whole country. A place the world can reach (the source's `reaches`, or inside its extent) teleports there when chosen; elsewhere it is shown on the map's outline as "no map yet". Undefined: the search covers what the world has. |
| `creditsTop` | `Element`: something of your own at the top of the page "Credits", above the introduction, for example your logo (an `<img>` with an `alt`, or an `<svg>` with a `viewBox`). A square picture fits as well as a wide, low one: it is at most 120 px high, 80 px on a screen up to 600 px wide, and never wider than the text; a smaller height is yours to set. It stands in the middle, or at the left edge of the text when your element has `margin: 0`. Without it the page starts with the introduction. |
| `source` | A `TileSource`: where the world package's files come from (its `manifest.json` is read through it). `PackageSource(baseUrl)` reads a package folder over HTTP; `PublishedSource` streams a published block (below). A source with `credits` (`{ attribution, terms? }`) has them shown with those of the package: the short line on screen and the page "Credits" (see "The credits" below). They are read again each time the world grows (`watch`), so a source whose world grows returns the credits of everything loaded now. With a map the line is on the map screen (M), at its bottom right; without one it stays over the 3D view. Undefined: no map. |
| `house` | `{ url, interior }`: a house package's base URL (ending in `/`) and whether to load its furniture: `true` for `interior.glb`, or the name of the file, for example `'furniture.glb'` (the furniture of the drawing, [docs/house-schema.md](../docs/house-schema.md#furniture)). Or `{ resolve, interior, manifestSha256? }`: a function of yours gives the URL of each file, for example a signed one ([below](#a-house-from-your-own-storage)). Undefined: no house. With a map and a `userStore` the player can place it by hand ("Edit map", "Your house"); the place is saved in the store's collection `houses` (read only when `list('houses')` names it) and wins over the package's manifest at the next start. |
| `roadStyles` | The player's road styles (surfaces and markings), optional: `{ store, copyFrom? }` saves them in a `UserStore` (collection `roads`; read only when `list('roads')` names the map's document), `{ mapId, storage }` as a text in a storage with synchronous `getItem(key)` returning a string or null; supply `setItem(key, text)` to enable editing, with only a getter the saved styles are shown read-only. Omit the option to disable the layer. Independent of `userStore` and settings. See "Road styles" below. |
| `placedObjects` | Optional `{ store }`: where the objects are kept that the player places on the map (see [Placed objects](#placed-objects)). Omit it for none. |
| `vehicles` | Optional list of `VehicleSource`: where the cars and motorbikes from model files come from (see [Vehicles from files](#vehicles-from-files)). Omit it for the built-in ones only. |
| `landmarks` | Optional list of `LandmarkSource`: where the models come from that take the place of plain buildings on a Swiss map (see [Landmarks](#landmarks)). Omit it and every building is plain. |
| `garages` | Optional list of `Garage`: garages under the ground that one can drive and walk into, only on a map in Swiss coordinates (see [Underground garages](#underground-garages)). An experiment: omit it and nothing changes. |
| `extraObjects` | Optional: 3D objects of the host that are not in the map, for example from a release of the workshop: a list, or a function that gives those in an area (see [Extra objects](#extra-objects)). Omit it for none. |
| `userStore` | A `UserStore` for races, results, ghosts, drafts, removals and the place of the house: `HttpUserStore(base)` (the local server's API shape), `MemoryUserStore` (for the visit only), or your own. A store can also give summaries of the races, so that the game does not read them all ([below](#summaries-of-races)). One without a trash sets `deletesForGood: true`: the list of races then says that a deleted race is gone, instead of promising a trash folder. Undefined: no races and no removals. |
| `settingsStorage` | A `Storage` for the settings and the best times (`localStorage`). Undefined: for the visit only. While it has no graphics quality and `visit` names none, a phone (coarse primary pointer, shorter side of the screen under 600 CSS px) starts on `lowest`, other devices on `high`; a device whose primary pointer is a finger starts without the key help and the frame-rate box. |
| `defaults` | Your own defaults of the player's options (`Partial<Options>`), over those of the engine and of the device, for example `{ carModel: 'ghepardo' }` for a car from your `vehicles`. What the player saved and what `visit` sets win. Only differences from the defaults are saved, so a server that reads the settings gives the same ones to `fromStored` and `toStored` (`{ ...DEFAULT_OPTIONS, ...yours }`). |
| `features` | `{ imagery, removals, xr, addresses, localPlayers, settingsFile, helpNote }`, all on by default except `localPlayers` (`DEFAULT_FEATURES`): the aerial imagery ground looks, removing trees for good, WebXR, the package's address layer (location line, building addresses as map destinations), several players on one computer (the driver in the race start panel, the "Players" dialog, results per player; the names are kept in the user store's `players` collection, so turn it on only for a store that stays on the player's computer), saving the settings to a file and loading them ("Export settings" and "Import settings" on the settings page), and the short note at the first start that says which key shows all keys (`helpNote`: off when the host says it itself). A package without the imagery or the address layer plays either way (a published map usually has neither); switching a feature off ignores the layer and hides its UI even when the package has it. |
| `start` | `{ e, n, height, heading }`: start over this LV95 point instead of over the house or the site centre. A function returning the point (or undefined) is called once, after the world's manifest has been read: a source that opens on its first read, behind a sign-in, has opened by then, so the host can decide from what it learned. Also a last place from `readLastPlace` ([below](#the-last-place)). |
| `lastPlace` | `{ storage, key }`: where the game saves the player's place while they play, so that the next visit can start there ([below](#the-last-place)). Undefined: nowhere. |
| `visit` | Choices for one visit that are not stored: settings overrides (`urlOptions(params)` reads the local app's), quality, depth buffer, XR buffer scale and foveation, house colours, roads, building and ground look. |
| `loading` | A `LoadingScreen` (`step`, `done`, `fail`) the engine reports its progress to; with the optional `jump` it also covers the wait after a jump ("Jumps" below). |
| `plugins` | `GamePlugin[]`, set up in this order before the world loads. |
| `locale` | The language of the game's texts, one of `LOCALES` (below). Given, the host fixes it and the settings page shows no language picker. Undefined: the player's choice on the settings page, else the browser's first supported language, else English (`gameLocale(settingsStorage)`). |
| `dataMessage` | `(message: DataMessage) => string \| undefined`: your own text for a message about map data on its way (below, "Messages while the map loads"). `''` shows nothing, undefined the engine's text. |

The `GameHandle` has `ready` (resolves when the world is loaded and the first view is ready; rejects when the load failed), `dispose()` (stops the game, frees the GPU, empties the container; `startGame` may run again), `holdInput()` (below, "A screen of your own over the game"), `shownExtraObjects()` ([Extra objects](#extra-objects)), `openGarages()` ([Garages of objects](#garages-of-objects)) and `debug` (the console and test object; not part of the API).

## Summaries of races

With many races it is slow to read every one at the start. A `UserStore` can have the optional method `raceSummaries(query?)`: the game then gets a short summary of each race (`RaceDigest`) for the races list and the start flags, and reads a whole race with its results only when it is on the list's page, picked, started, edited, copied or renamed, when the player is at its start, or when its ramps always show. Without the method, when it gives `undefined` or when it fails, the game reads every race, as before.

- `raceSummaries()` gives all races. `raceSummaries({ box: { minE, minN, maxE, maxN } })` gives the races that start inside the box (LV95, m, the edges included). A race without a start, or whose `package` has no `origin`, is in no box. The game asks without a box today.
- `your-map-your-rules/user-data` has what a server needs: `raceDigest(race)` makes the summary of a race that `checkRace` accepted, `digestLv95(digest)` gives its start as `{ e, n }` (`e = origin.e0 + x`, `n = origin.n0 − z`), `inQuery(digest, query)` filters in memory, `checkDigest` checks a stored one, `parseBox` reads the `box` of the request below.
- In an SQL store, save the summary as JSON beside the race, with `e` and `n` in columns of their own and an index on the owner and these columns. Write them in the same transaction as the race. Then one query answers: `where owner = … and e between minE and maxE and n between minN and maxN`. Fill the columns of the races that are there already before you add the method: a race without a summary does not show.
- `HttpUserStore` asks `GET <base>races?summaries=1`, with `&box=minE,minN,maxE,maxN` for a box. The answer is `{ entries, summaries }`: the same `entries` as without the question, and the summaries. A server that does not know the question ignores it and answers `{ entries }`: the game then reads every race.
- A summary's `way` has the places of the checkpoints and of the finish to the metre, for the towns and the canton of the race in "My races". `raceDigest` makes it. A summary from before this field still works: its race has no town and no canton in the list until it is read. Make stored summaries again to have them at once. It says exactly where the race goes, so give the summaries of a player's races only to that player.
- A summary's `length` (m) and `seconds` are estimated along straight lines from gate to gate. The list shows them until the race is read, then those along the roads.

## A screen of your own over the game

While your screen is open (a "How to play" card, a sign-in, a dialog), hold the game's input, or the player moves behind it:

```ts
const release = handle.holdInput(); // in a plugin: ctx.holdInput?.()
dialog.addEventListener('close', release, { once: true });
dialog.showModal();
```

- While held, the keyboard, the mouse on the 3D view, the gamepad, the touch controls (they are hidden) and the VR controllers do nothing: no driving, walking or flying, no race start, no shortcut; the engine's own panels and dialogs ignore keys and the gamepad too. The picture goes on: a moving car rolls on, a race's clock runs, the head of a VR player still moves the view.
- Several holds work at once: the input is back after the last release. Calling one release again does nothing. A plugin's holds are also released when the game is disposed.
- After the last release, a key or button that is still down (also a trigger or a stick pushed past half way) acts only once it is pressed again.
- It works at any time, also before `handle.ready`, for example from a `LoadingScreen` of your own whose `done()` keeps a card open: the plugin context has it from `setup` on.
- The mouse on your screen is yours: the engine releases the pointer lock and takes the focus from its own controls, but its buttons stay clickable where your screen does not cover them. A modal `<dialog>` (`showModal()`) covers everything and keeps Tab inside it. Call `holdInput` before you focus something of your own inside the game's container.

The engine listens to the `paste` event of the document while the player plays (Ctrl+V teleports to copied coordinates or to a place, [README.md](README.md#map-and-routes)). It leaves alone a paste into a field of your page or while an element outside the game's container has the focus, one while you hold the input, and one whose `preventDefault()` was called before it reaches the document. A plugin can take a pasted text first, for links of your own: the slot [`paste`](#slots).

[`examples/custom-host/main.ts`](../examples/custom-host/main.ts) shows a card like this.

### Phones and tablets

The touch controls ([README.md](README.md#touch)) come with the engine and its stylesheet; there is no option to set.

- The page needs `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`. With `viewport-fit=cover` the picture goes to the edges of the screen and the engine keeps its boxes out of the notch and the home bar; without it the browser leaves bars there, and all works too.
- With a coarse primary pointer the lower corners belong to the thumbs (upright about 220 px high over the whole width, sideways about 160 px), the minimap and the dashboard are at the top left and the menu button at the top right. Put nothing of your own there while the player plays; for a dialog over the game call `holdInput`, which hides the controls.

## Messages while the map loads

A vehicle holds still while the terrain or the roads under it are not loaded. After 0.4 s a message says why; it stays for at least 1.5 s, so it does not flicker.

| What happens | `kind` | The player reads |
|---|---|---|
| The data is on its way, also after a refusal (401, 403, 410), a busy server (429, 503) or another failure that is tried again | `loading` | "Loading the map ahead… The vehicle waits." |
| The same, for more than 15 s | `slow` | "This takes longer than usual. …", with Retry when a file failed |
| The browser is offline (`navigator.onLine`), or a file the vehicle waits for had 3 network errors in a row | `offline` | "Connection lost? …", with Retry when a file failed; the files are asked for again at once when the browser is back online |
| A terrain or road file (in a realistic race also a land cover file; such a run does not count as one on the map's build) is missing or broken for good | `missing` | "A part of the map is missing here. You can drive on.": for 6 s, once per file. The vehicle goes on, over coarser terrain or without that road |
| A driver is within 1 km of a block that is being opened (the source's `joining`) | `loading` with `block` | "Loading the map ahead: block 2608-1200…" (the vehicle does not wait) |

"For good" is: a source without the file (`fetch` gives undefined, a 404 of `PackageSource`), bytes that cannot be read, or 3 failures in a row that say `missing` or `broken` (a 404 or a wrong hash of a published file; about 6 s). Such a file is still asked for every 5 minutes.

- **Your own text.** `dataMessage(message)` gets `{ kind, waiting, block?, reason? }` each time the message changes and returns the text: for example the name of the block's region instead of its id, or "Your session has ended, sign in again" for the `reason` `refused`. `reason` says why the last try of a file the vehicle waits for failed: `network`, `refused`, `busy`, `missing`, `broken`, `server` or `other`.
- **Errors of your own source or resolver.** Throw a `LoadError(message, { status })` or `{ reason, retryAfterMs? }`, so the engine knows the reason; a `fetch` that rejects (a `TypeError`) counts as `network`, any other error as `other`. A file is asked for again after 2 s, doubling to 30 s, and not before `retryAfterMs` (at most 60 s). A resolver whose signing API answers 429 throws `new LoadError('…', { status: 429, retryAfterMs })`: that pauses the downloads as an answer of the storage does.
- **Busy servers.** After a 429 or 503, `PublishedSource`, `PublishedWorld` and `PackageSource` send nothing for the time in `Retry-After` (seconds or a date, at most 60 s; without it 1 s, doubling to 30 s), then one request, and the others once the server has answered that one; when it has no answer after 10 s, another one goes. A file is tried 4 times. Reads of the game fail at once when the pause is longer than 5 s, and preloads and saved maps too after 5 busy answers in a row; the engine asks again after the pause. Retry and the browser's `online` event let one request through at once (`TileSource.retry`, optional for a source of your own that keeps such a pause).
- **CORS.** On another origin, error answers need `Access-Control-Allow-Origin` too: without it the browser reports a 429 or 403 as a network error, and the player reads "Connection lost?". For `Retry-After` to be read, the storage sends `Access-Control-Expose-Headers: Retry-After`.

## Jumps

After a jump to a place that is not loaded yet (a teleport, the start of a race far away) the player waits until the world is there. With the optional method `jump(label)` of your `LoadingScreen`, your own screen covers the game meanwhile:

```ts
jump(label) {
  // `label` names the place, '' when it has no name
  const screen = showMyScreen(label);
  return {
    progress: (share) => screen.setBar(share), // 0…1, never goes back
    done: () => screen.fadeOut(), // may return a promise: the screen is gone
  };
}
```

- The engine decides when (`JUMP_WAIT` in `src/jump-wait.ts`). The last picture stays for 0.3 s, after a jump of up to 300 m for 1 s. When the place is ready by then, `jump` is not called. Otherwise the screen stays for at least 0.8 s and at most 15 s after the jump. Into a block of a published map that must be opened first it stays for up to 60 s (`TELEPORT.farHoldMs`); when the block cannot be opened, the player is back where they were at once. The world is drawn under the screen.
- The screen goes when the player is placed and the picture near them is finished (`src/finished-view.ts`): the finest ground with its land cover, the roads drawn on it, walls, buildings, trees, grass and street objects within 250 m, and in view also farther (roads 800 m, buildings and trees 600 m, the ground as far as it would look coarse). High above the ground small things are not waited for. The neighbouring blocks of a published map within 5 km are open too. The far world may come later. A file that is missing or fails holds nothing up.
- While the screen is there, these files are loaded first and nothing else beside them.
- `progress` counts these files. Into a block that must be opened first, the opening is the first quarter (the source's `openShare`; a source without it starts at that quarter).
- While the player waits, the engine holds the input (as `holdInput`) and releases it when it calls `done`. `done` is called once for each `jump`. A second jump ends the first screen, then asks for a new one: both may be the same element.
- A race starts when the promise of `done` has ended, or after 1 s.
- **Flying** is different with a screen: the player waits until the picture is finished, and their altitude over the roofs and trees there is final. Without one they fly on at once.
- The first loading screen of the game (`done` of the `LoadingScreen`) follows the same rule, also at the last place, for up to 30 s.
- **With a second argument it is no jump:** `jump(label, text)`. The game then prepares something else, now the start of the split screen; `label` is '' and `text` is the whole sentence to show, in the player's language. The screen is asked for at once, without the 0.3 s, and stays until both pictures are finished. A `LoadingScreen` without `jump`, and a host without one, get a plain screen of the engine's own for this.
- In VR there is no screen. When the files do not come (no connection), the screen goes, and the messages above appear.

## A house from your own storage

`house: { resolve, interior }` (type `HouseSource`) loads a house package ([docs/house-schema.md](../docs/house-schema.md)) from URLs that your function gives, one for each file, for example signed ones behind a private link:

```ts
await startGame({
  container,
  source,
  house: {
    interior: false,
    resolve: async (files, signal, opts) => {
      const res = await fetch('/api/house-links', { method: 'POST', body: JSON.stringify({ keys: files.map((f) => f.key), renew: opts?.renew }), signal });
      if (!res.ok) throw new LoadError('no links', { status: res.status });
      return new Map(Object.entries(await res.json()));
    },
  },
});
```

- **Resolver.** The same type as for a published map (`Resolver`, below), and `baseUrlResolver(base)` works too. `key` is the path of the file in the package: `manifest.json` first, then `plan.json`, `build/floor_0.glb`, …, and the furniture with `interior: true`: `interior.glb`, or `furniture.glb` when the manifest lists only that one in its checksums. In a package without checksums, name the file: `interior: 'furniture.glb'`. `sha256` and `size` are those of the manifest (empty and 0 for `manifest.json` and in a package without checksums). When a URL is refused (401, 403, 410) or gives other bytes than listed, the function is asked once more with `renew: true`. Give links only for keys that belong to the package: the manifest names them, and you may not have written it.
- **Checks.** Run `npm run house -- checksums <dir>` before you upload the package: then the size and the SHA-256 of every file are checked against the manifest. In a package without them (an older one) the content is not checked, and the console says so. The manifest itself is checked when you give its hash as `manifestSha256`. In both cases the game refuses file names that leave the package, a manifest over 1 MB, a plan over 4 MB, a model over 64 MB, more than 256 MB or 32 floors in all, a plan over 200 m wide, and models that refer to files outside themselves.
- **Failures.** The house is read and checked before the map changes for it. When that fails, or takes over 2 minutes, the game starts without the house: a message tells the player, `worldReady` has `house: false`, and the console names the file and the reason (`build/roof.glb: HTTP 404`). Without a map there is nothing to play, and `ready` rejects with that reason. The engine never writes a URL into an error, a log or the storage, and leaves out the text of errors your function throws, so log those yourself. The browser's own network log does show addresses. Furniture that fails is left out.
- **No copy.** The files are not kept in the browser: each visit downloads them again.
- **CSP and CORS.** The page's content security policy must allow the origin of the URLs in `connect-src` (and `blob:` in `img-src` and `connect-src` for models with textures). The storage must allow `GET` from the page's origin by CORS, also on error answers.

`house: { url }` works as before, without these checks: use it for files of your own server.

## The last place

A reload can bring the player back to where they were. The option `lastPlace` saves the place, and `readLastPlace` reads it for the `start` of the next visit. The host decides if the place counts:

```ts
import { readLastPlace, startGame } from 'your-map-your-rules/engine';

const lastPlace = { storage: localStorage, key: 'my-game.last-place' };
const asked = pointFromTheAddress(); // the host's own links win
await startGame({ container, source, lastPlace, start: asked ?? readLastPlace(lastPlace) });
```

- **What is saved:** position and height, direction, and how the player moved (`mode`: `car`, `bike`, `kart`, `walk` or `fly`), as a short JSON text with a version number. On foot and flying also the view up or down. Not: the speed, the camera of the vehicle, and a vehicle that was left standing. On the split screen it is the place of the first person, with the vehicle that the settings have for one player, not the one chosen for the split screen.
- **When:** about every two seconds when something changed, and when the page is hidden, closed or loaded again. Not in a race, on a train, in an editor, during a benchmark, in VR, in the air with a vehicle, in a fall or a crash, or while the map there loads: the last good place stays. The place where a visit begins is not written, so a visit without a move changes nothing.
- **Coming back:** the map around the place loads first. The vehicle stands there at rest, also beside a road, on a bridge or in a tunnel. The ground is the one of the map now: when a new map has it at another height, the player stands on the new one. A vehicle inside a building goes to the nearest road. A place outside the map is the default start.
- **`key`** can be a function, which is asked each time: for a host that knows only after the sign-in who plays. It returns undefined while nothing shall be saved. Give each player of a shared browser a key, and delete the text at the sign-out, after the function has begun to return undefined.
- **A published map:** read the place before you open the world, and open it on the block that holds the place (`PublishedWorld.open({ start })`). When that fails, because the block is not published any more, open it as usual and give no last place.
- **No errors:** a damaged text, another version and a storage that throws count as no place.

## Published maps

`PublishedSource` plays a block published by `npm run blocks -- publish` (formats in [tools/blocks/README.md](../tools/blocks/README.md), "Publishing") from any storage:

```ts
import { startGame, PublishedSource, baseUrlResolver } from 'your-map-your-rules/engine';

const source = await PublishedSource.open({
  catalog: 'https://maps.example.org/catalog.json', // or a Catalog object your service gives
  block: '2592-1200',
  resolve: baseUrlResolver('https://maps.example.org/'), // or your signing API
});
const handle = await startGame({ container, source, features: { imagery: false, addresses: false } });
```

- **Resolver.** `resolve(objects, signal, { renew })` turns object keys (`files/<aa>/<sha256>.<ext>`, `indexes/<block>/<revision>.json`; each with its `sha256`, `size` and the `block` and `revision` whose index lists it) into URLs and returns them as a `Map` by key. It is called with batches of up to `batchSize` (default 64) objects gathered for `batchWindowMs` (default 8 ms). `renew: true` means URLs given before were refused (401, 403, 410: expired or a wrong signature): give new ones. A key missing from the map fails its read. A batch can hold objects of several blocks (a `PublishedWorld` shares one resolver), so a resolver that authorizes per revision groups them by `block` and `revision`. `baseUrlResolver(base)` is `base + key`, for a static web server or a public bucket. URLs on another origin than the page need that origin in the page's CSP `connect-src` and CORS on the storage allowing `GET` from the page's origin.
- **Index and revision.** `open` reads the catalog, takes the block's active revision (or `revision`), reads its index and checks it against the catalog's `indexSha256` (a pinned revision: against `indexSha256` if you give it, else by its block and revision). Paths the index does not list read as missing (like a 404).
- **Checks and retries.** Every file is checked against its SHA-256 before it is used or cached. A refused URL or a file that does not match its hash is fetched once more with a renewed URL; then the read fails (the engine tries the tile again later). A busy server (429, 503) pauses all downloads (above, "Busy servers"). A failure is a `PublishedError`, a `LoadError` whose `failure` has the reason. Reads of one file share one download; a read stops when all its readers' signals are aborted. At most `concurrency` (default 6) downloads run at once, in the order they were asked for: the engine asks for the most urgent tiles first (coarse before fine, near before far, in view before out of view, the roads around the vehicle early), so that order is the priority.
- **Cache.** Files are kept in Cache Storage (`CONTENT_CACHE_NAME`) under a key made of their hash, never their URL: signed URLs that change or expire do not matter, a revisit downloads nothing, and a new revision downloads only the files that changed. The index opened is recorded in IndexedDB, so the block plays from the cache when the catalog cannot be reached (no connection, a server error); a refused (401, 403) or missing (404) catalog is an error, not a reason to play the cache. Cached copies are checked against their hash like downloads. Cache Storage needs a secure context (https or localhost); without it (`cache: null`) every visit downloads again, and the hashes are computed without Web Crypto. Options `cache` and `records` take your own (`memoryContentCache()`, `memoryRecords()`). Nothing streamed is evicted by the engine; saved maps (below, "Saved maps") are tracked, updated and removed.
- **Preload.** `preload(areas, onProgress?, { signal?, kinds? })` loads the files covering LV95 circles `{ e, n, radius }` into the cache (default kinds: terrain of every level, its land cover, buildings, road meshes and centrelines; `DEFAULT_PRELOAD_KINDS`), for example a race course's corridor before a timed run. It runs in a background lane that leaves two download slots to the game (a game read of a file it is waiting for moves that download to the front), asks for the URLs of a few files at a time (signed URLs do not wait long in a queue), and resolves with `{ files, cached, downloaded, bytes, failed }` once the files are kept in the cache: a file that could not be kept is listed as failed.
- **Counters.** `stats` (cache hits, downloads, bytes, requests, resolver calls, renewals, hash failures, busy answers, failures, shared reads), and `credits` from the index (shown by the engine). `PublishedWorld.credits` are those of every open block: each credit, dataset, terms page and licence once. A licence's `data` lists the source files behind its layers (of all open blocks); the engine does not link them. A host offers them for download: `fileKey(sha256, name)` of `./tools/publish-format` is the key in the store.

### Several blocks: `PublishedWorld`

`PublishedWorld` plays the blocks of a published map as one world, as the local server does for a folder of built blocks: the player drives from block to block without a reload, and routes and search cover every block that has joined.

```ts
import { startGame, PublishedWorld, baseUrlResolver } from 'your-map-your-rules/engine';

const world = await PublishedWorld.open({
  catalog: 'https://maps.example.org/catalog.json',
  resolve: baseUrlResolver('https://maps.example.org/'),
  start: '2592-1200', // default: the first active block (or the release's first)
});
const handle = await startGame({ container, source: world, features: { imagery: false, addresses: false } });
// later: await handle.dispose(); world.dispose();
```

- **Frame.** The start block's frame is the world's and never moves. Every other block is placed by the 16 km grid (negative columns and rows west and north of the start block). Terrain, land cover and imagery are read as they are; building and road meshes, road lines, street objects, map and address tiles, tunnel and rail files are shifted into the start frame, and the road graph and place index of all joined blocks are merged. The bytes are the same as the local server's for the same blocks (both use `viewer/src/block-stitch.ts`).
- **Neighbours.** The engine calls `near(e, n)` (LV95) about every half second; while a loading screen covers a jump, with a third argument `within`: only the blocks this near, m, for now. A catalog block with an active revision whose square is within `reach` (default 10 000 m: from about the middle of a block, its eight neighbours) is opened: its index and manifest are read in the background lane, two blocks at a time, nearest first. When it fits the start block's grid it joins and the engine hears the grown manifest through `watch` (a listener added after blocks joined, while the game was loading, hears the grown manifest at once): it adds the tiles, and the map, routes and the address lookup cover the larger area. Nothing loaded is dropped and the player is not moved. `neighbours: false` plays the start block only.
- **The edge.** A block that is not published, cannot be opened (tried again after 30 s, doubling up to 5 min) or does not fit the grid (`left out`) does not join; the engine draws a translucent curtain on each side of a block with no block next to it (it shows from 1 km on, fully from 300 m) and keeps an invisible floor beyond it. `joining(e, n, within)` names the nearest block being opened within `within` m (`TileSource.joining`, optional for any source: the engine tells a driver who comes near it). `blocks` lists every block tried with its state (`open`, `opening`, `unavailable`, `left out`) and why.
- **Worker.** Shifts and merges run in a Web Worker (`defaultRunner()`; the page's CSP needs `worker-src 'self'`, which the engine's bundle uses). `runner: inlineRunner()` runs them on the calling thread; `workerRunner(make)` takes a worker you create. Raw files are cached by their hash as with one block; shifted files and merged graphs are not stored (a shift takes a few milliseconds; the merged graph is kept in memory until the next block joins).
- **Pinned release.** `release: { '<block>': { revision, indexSha256? }, … }` plays those revisions instead of the catalog's active ones, and only those blocks join: what a shared race was made on. `revisions` gives the revisions played now (save it with a race). A game plays one release: to play a race made on another, dispose the game and the world, and start again with a world opened on the race's release (tell the player why the map reloads).
- **Offline.** When the catalog cannot be reached, the start block and its neighbours open from the record of the last visit (`records`), if their files are still in the cache.
- **Place overview and far teleports.** When the catalog names a place overview (`places`, written by the publisher: the settlements, localities, stations, piers and cable cars of every active block), `open` starts reading it at once in the background lane (checked by its hash and cached like a block's files; the resolver gets it without `block` and `revision`, never in a call with a block's objects), `overviewPlaces()` gives it in the world's frame, keeping only places in blocks the world can open. `reaches(e, n)` says whether the world has or can open a block at that point. The engine uses both through the tile source (`TileSource.overviewPlaces`, `TileSource.reaches`, optional for any source): the map's search lists the overview's places that no joined block lists, as "not loaded yet", and choosing one teleports there; a teleport to such a point is held there (up to 60 s) while the block opens through `near` and its tiles load, and puts the player back if it never loads. Offline, or without the overview, the search covers the joined blocks only. `loadedAreas()` gives the open blocks' rectangles, so a map with the `outline` option draws the country outline around them.
- **Preload.** `preload(areas, …)` as for one block, over every block the areas reach into (opened first; with `neighbours: false` the start block only). A block the areas reach that could not be opened is listed in `failed` as `blocks/<id>/ (<state>: <why>)`. `stats` counts the reads of all blocks; `first` is the start block's `PublishedSource`.

### Saved maps: `SavedMaps`

A player can save whole blocks of a published world in the browser (Download Map) and see and manage what is saved (Manage Maps). The local app adds the page to the settings with `?published=`; a host does the same:

```ts
import { startGame, PublishedWorld, SavedMaps, savedMapsPlugin } from 'your-map-your-rules/engine';

const world = await PublishedWorld.open({ catalog, resolve });
const saved = new SavedMaps(world); // records in IndexedDB, files in the world's cache
const handle = await startGame({ container, source: world, plugins: [savedMapsPlugin(saved)] });
// at sign-out on a shared device, offer: await saved.clear();
```

- **Storage.** A saved file is the cache entry streaming uses (Cache Storage, by SHA-256), so what was played is mostly saved already and an update downloads only the files that changed. Each saved block revision is an IndexedDB record (`yourmap-saved`, store `revisions`, key `<store>/<block>/<revision>`, where the store is the world's `storeId`) holding its whole index, so what it references is known even when files were dropped. Saved maps use the world's cache, which must be able to delete files (`ContentCache.delete`; the engine's caches can). Pass `records` or `storage` (a `navigator.storage` look-alike, `null` for none) to use your own. Record changes and removals run one at a time, across the site's tabs where the browser has Web Locks.
- **Download.** `download(block, revision?)` saves the block's active revision (offline: repairs the newest saved one from what is cached). It first counts the bytes the cache does not have and refuses with a `SavedMapsError` (`reason: 'quota'`) when they do not fit what `navigator.storage.estimate()` allows, then asks for persistent storage (`navigator.storage.persist()`), writes the record (partial), and reads every file through the world's download queue in the background lane: at most the queue's concurrency minus two downloads at once, after the game's own reads, so the visible tiles never wait for it. Every file, cached or downloaded, is read back and checked against its SHA-256 (a damaged copy is downloaded again), and the index file is kept too; only then is the revision recorded complete and made the one that plays when the catalog cannot be read (offline, a block opens its saved complete revision before the one opened last). `pause(block)` stops a download (the promise rejects with an `AbortError`); downloading again resumes it, downloading only what is not kept yet.
- **Updates.** When the catalog's active revision is newer than the saved one (`updateAvailable`), downloading saves it next to the old one, which stays complete and usable until the new one is; then the old record goes, and with it the files no remaining saved revision references.
- **Status and eviction.** `blocks({ check })` lists the published blocks (offline: the saved ones) with their area (`cells`, 1 km each), size, saved revisions (state, files and bytes, and with `check` the files and bytes in the cache now) and the progress of a download (`remaining` bytes). With `check`, a complete revision whose files the browser dropped becomes partial (`evicted`); downloading it again repairs the gaps. `estimate()` gives the site's usage, quota and whether storage is persistent. `onChange(fn)` hears progress (at most every 200 ms) and every change.
- **Removal.** `remove(block, revision?)` and `clear()` delete the records and the files no other saved revision (of any store on the site) references. Files only streamed are not tracked: a removal also deletes the ones it shares with them, and the game downloads them again when it needs them.
- **The page.** `savedMapsPlugin(saved, { title? })` adds a settings page with the browser's storage, a row per block (its name, its number, area, size, status, and Save, Pause, Resume, Update, Repair, Remove, which asks again), Remove all, and the notes players should read (`savedMapsNotes()`, in the game's language): saved maps can still be removed by the browser, internet is still needed to sign in, share races, record times and for areas not saved, and revoking access stops new downloads but cannot take back saved copies. The block with the player is the first, then the nearest ones; from eleven blocks on there is a search, and a click on a name shows the block on the map.
- **Names of blocks.** Show players a name, not the id: `blockName('2720-1072')` is "Como, Mendrisio, Chiasso · TI, Italy" (the letters of the canton are the same everywhere, the country is in the game's language, so call it when you show it). `blockFullName` has the canton as a word too ("Ticino"), for a tooltip or a search, and `blockPlaces` is only the places, for a sentence. A block without a name gives its id. The names are for the Swiss grid and come with the engine ([how they are made](../tools/blocks/README.md#names-of-the-blocks)).

When map data is slow or lost: the engine tries a tile that failed before its bytes arrived again after 2 s, doubling up to 30 s. A vehicle whose terrain (at the level the roads are fitted to) or road centrelines are not loaded stands still where it is; after 0.4 s a note says why, with a Retry button once a file failed. It drives on when the data is there.

**Measuring.** The engine sets the performance marks `yourmap:first-frame` (the first frame after the loading screen) and `yourmap:drivable` (the terrain and roads under the player are loaded well enough to drive there): `performance.getEntriesByName('yourmap:drivable')`.

## Plugins

```ts
const plugin: GamePlugin<GameHandle> = {
  name: 'my-plugin',
  setup(ctx) {
    const off = ctx.on('raceFinished', (e) => console.log(e.race.name, e.time));
    ctx.slot('hud.corner', { element: myStatusLine });
    return () => { /* the game is being disposed */ };
  },
};
```

`setup(ctx)` runs once, after the game's screen is built and before the world loads; plugins are set up one after the other, and an async `setup` is awaited. It may return a dispose function. The context:

| Member | |
|---|---|
| `game` | The `GameHandle`. |
| `container` | The game's container. |
| `on(event, fn)` | Subscribes to an event; returns the unsubscribe. |
| `slot(name, spec)` | Mounts content into a slot; returns its removal. |
| `userStore` | The user store the game runs with (undefined: none). |
| `races` | Shared races and going to a start, see "Shared races" below. |
| `beforeRun(hook)` | Registers a hook asked before every counted run is put on the line; returns its removal. See "Shared races". |
| `settings` | `get()` a copy of the stored settings, `options()` the options in effect (the player's and those of this visit, never those of an opened picture), `apply(settings)` applies and saves them (as the settings page does). Changing a copy changes nothing until it is applied. The options `carModel` and `bikeModel` are the looks of the car and the motorbike: the id of a built-in look (`coupe`; `motocross`, or `naked`, a red bike) or of a [vehicle from a file](#vehicles-from-files). They are only looks: the vehicle stays `car` or `bike` in races, ghosts and events. `carPaint` and `bikePaint` are the paint of the player's car and motorbike: a number 0xRRGGBB, or -1 (the default) for the colour of the model; the picture only, and the ghost keeps the colour of the model. `xmasEdition` lays snow on the land, the roofs, the trees and the objects beside the street in the game look (off by default, the picture only). `treeSeason` chooses the leaves of the broadleaf trees (0 automatic: winter with `xmasEdition`, else summer; 1 summer; 2 winter without leaves; the picture only). `snowing` shows a grey sky and falling snow instead of the sunny day (off by default, the picture only). `night` shows a night with a moon, stars, headlights, lit windows and street lamps in any weather (off by default, the picture only). `treeDetail` and `grassDetail` are detail levels (0 as the graphics quality, the default, then 1 lowest, 2 low, 3 medium, 4 high, and 5 off for the grass); `sky` false clears the clouds and the haze of medium and high; all three change the picture only. |
| `note(text)` | Shows a note at the top of the screen, and for a few seconds on the large map while it is open. |
| `objects?` | 3D objects of the plugin's own, shown as previews, see "Objects of a plugin" below. Always set by the engine; optional in the type like `openMenuPage`. |
| `openMenuPage?(id)` | Opens the `menu.pages` entry with this `id`, for a link in a hint; false when there is no such page. See "The menu" below. Always set by the engine; optional in the type, so that a host's own test doubles of the context stay valid. |
| `position?()` | Where the player is, LV95 metres `{ e, n }`; undefined while there is no map. Always set by the engine; optional in the type like `openMenuPage`. |
| `playing?()` | What the player does now: `race` (from the start line to the finish or the giving up, also a test drive and a race for two), `design` (a race is edited, in 3D or on the open map), `place` (objects are placed, there too), `drive`, `train`, `fly` or `walk`; undefined before `worldReady`. Else the map, the menu and the pause change nothing of it. Always set by the engine; optional in the type like `openMenuPage`. |
| `showOnMap?(area)` | Opens the map on an area (LV95 metres, `{ minE, minN, maxE, maxN }`) and closes the settings or a menu page first; false without a map. Always set by the engine; optional in the type like `openMenuPage`. |
| `openPicture?(picture)` | Opens a saved picture again: its PNG or its `PictureRecipe` (below, "Opening a picture"). Always set by the engine; optional in the type like `openMenuPage`. |
| `teleport?(to)` | Takes the player to `{ e, n, heading?, label?, object? }` (LV95 metres; degrees clockwise from north), see "Teleport" below. Always set by the engine; optional in the type like `openMenuPage`. |
| `locale` | The language the game runs in (fixed for the game's life). A plugin shows its own texts in it. |
| `signal` | An `AbortSignal` aborted when the game is disposed. |

When the game is disposed, the plugins' dispose functions run in reverse setup order, then every subscription and slot entry they made is removed. A plugin whose `setup` is still running when the game is disposed is undone as soon as its `setup` ends; a game disposed during a `beforeStart` stops waiting for it (`ready` then resolves without loading).

**Errors:** a plugin never breaks the game. A `setup` that throws or rejects is logged and the plugin is left out (what it registered before the error is removed). A listener, a slot callback, a button's `onClick`, a `beforeStart` or a dispose that throws is logged and the game goes on; a failed `beforeStart` counts as done. A `setup` or `beforeStart` that never resolves holds the game at its start: that is the point of `beforeStart`, and a plugin's own responsibility elsewhere.

**Text:** the engine sets plugin strings (titles, labels) as text, never as HTML. Content a plugin mounts as elements is the plugin's own, including what it puts in them.

### Objects of a plugin

`ctx.objects` shows objects that only this player sees, for example one that somebody wants to try before it is shared:

| Member | |
|---|---|
| `available` | Whether this map can show them: a map in Swiss coordinates. Known from `worldReady` on. |
| `show(list)` | Shows these [`ExtraObject`](#extra-objects)s in place of those that this plugin showed before. Works from `setup` on. With `insteadOf` one of them stands for an extra object of yours, with `hidesBuildings` it hides the plain buildings under it, see below. |
| `ground(at?, reach?)` | A `place` on the ground under a point of the window (`clientX`, `clientY`), else in front of the player. With `reach` (m around the middle of the object) it is never so near that the player would stand in it. Undefined while there is no ground. |
| `heightAt?(at)` | The height of the ground of the map at `[east, north]`, in metres (LN02): for `place.height` of an object with a garage. Undefined where no ground is loaded. Always set by the engine; optional in the type. |
| `move(id, save)` | Lets the player move and turn a shown object with the mouse, the keys or the gamepad. The map and the settings close, and the player goes there when it is far away. `save(place)` is called when the player saves; when it rejects, the tool stays open and says so. Resolves with `true` when the tool was closed and with `false` when it did not open, for example during a race. |
| `buildingsUnder?(id)` | The plain buildings that a shown object stands on, see below. Always set by the engine; optional in the type like `openMenuPage`. |

They are always previews, whatever `state` says: they stop nobody, the screen says "Preview", and they are gone during a race. They are checked like the objects of a host and share the same limits for what is drawn. They are not in `shownExtraObjects()` and not in the credits. They go when the plugin goes.

**A new version in the place of the old one.** An object in the list can name the `id` of one of your [extra objects](#extra-objects) that it stands for (type `PluginObject`):

```ts
ctx.objects.show([{ ...newVersion, id: 'fountain-new', insteadOf: 'fountain' }]);
```

- While the new one is drawn, the old one is neither drawn nor solid, and it is not in `shownExtraObjects()` nor in the credits. The new one can stand somewhere else and have another size.
- The old one stays until the model of the new one is there, and also when that model cannot be shown.
- Plain buildings that the old one `replaces` do not come back into the picture. They stay solid, as under every preview.
- During a race the new one is gone and the old one is there, drawn and solid from before the vehicle is put on the line. So the race is the same for everybody.
- The old one comes back when the list no longer names it and when the plugin goes. It can also come later than the new one, with its area.
- An id that no extra object has changes nothing. A [landmark](#landmarks) cannot be named.

**On a building of the map.** An object on free ground is drawn together with the plain building that the map has there, and a smaller one is hidden inside it. With `hidesBuildings: true` these buildings are not drawn while the object is. You do not need their numbers:

```ts
ctx.objects.show([{ ...myHouse, hidesBuildings: true }]);

const under = ctx.objects.buildingsUnder?.(myHouse.id);
// [{ id: '…', at: [2600010.5, 1200020], size: [40, 50], height: 20, share: 0.3 }], or undefined: not known now
```

- **Which buildings.** Those that share at least a quarter of the smaller of the two, the building or the object, with it. The object counts as the turned rectangle of its `size` around `place.at`, the building as what its walls and roofs cover from above: a yard is not covered. So a small model in a large building hides it, and a neighbour that only touches the object, or that it reaches into a little, stays.
- They stay solid, as under every preview. They are back during a race, and when the object goes, moves away (also while the player moves it with `move`) or its model cannot be shown.
- Beyond the detailed buildings the simple boxes are drawn, as for a [landmark](#landmarks).
- **An extra object that is a building.** One of your [extra objects](#extra-objects) of the kind `landmark` or `structure` that lies with more than half of its plan under the object is gone as with `insteadOf`: neither drawn nor solid while the object is drawn, and back during a race, when the object goes or moves away, or when its model cannot be shown. You do not need its `id`. Both count as the turned rectangle of their `size`. Its garage goes only while the garage of the object can be open in its place: not while the object is moved, and not when [`openGarages`](#garages-of-objects) leaves that one out. Other kinds stay (a bench, a fountain, a garden), and so does a building beside it that only touches it. `buildingsUnder` does not name it.
- It changes nothing for an object with `place.replaces`, which names its buildings, and takes no plain building from a landmark or from another object that is drawn. A building that is removed stays removed.
- **`buildingsUnder(id)`** gives these buildings with or without the option, for where the object stands now: `id`, `at` and `size` as in `place.replaces`, `height` in metres from the lowest to the highest point (which can include a little under the ground), and `share`, how much of the building is under the object (0 to 1). An empty list means that it stands on none. `undefined` means that it is not known now: the object is not drawn (its model loads or cannot be shown, or a race runs), or the buildings around it are not loaded or cannot be read. Ask again later. A building that a landmark or an extra object already stands for is in the list, too.

### Teleport

```ts
const there = await ctx.teleport?.({ e: 2600000, n: 1200000, heading: 90, label: 'The fountain' });
```

It is the teleport of the map: the player keeps walking, driving or flying, a vehicle goes onto a road near the place, and nobody ends inside a building. On a building the player arrives in the air above it. With a vehicle, on a bridge over the building, the player arrives on the bridge. What covers the view closes first: the map, the menu, the settings and the lists of times. The [screen for jumps](#jumps) shows while the place loads, also when its block is not open yet, and `teleported` follows. It resolves with `true` when the player is there and the screen is gone.

- **To one object:** give `object: { size, height? }`, and `e`, `n` and `heading` of its `place` (not a point in front of it); `height` is that of its `place`, if it has one. Who walks or flies then arrives on the ground beside the object, looking at it, with all of it in view: near its front, or where there is room and nothing hides it. Who flew walks now. For an object on a roof, or without a free place around it, the player arrives in the air and looks down at it. With a vehicle `object` changes nothing. Without `object`, who flies stays high in the air.
- **A race** ends, as with the map (`raceAborted` with the reason `teleport`). It does not ask the player: do that first when you want it.
- **No map there:** resolves with `false`, and a note says so. The player stays, and a race goes on. The map's own teleport goes to the edge when the place is a little outside; this one never does. When a block that should be there cannot be loaded, the player comes back to where they were, but the race has ended.
- **While the game loads** (before `worldReady`) it does nothing and resolves with `false`. For the first place use the option `start`.
- **In VR** it works the same, but without the screen: the player sees the place load.
- Also `false`, and nothing happens: during a benchmark, and while the player places the house or an object. When another teleport starts before this one has arrived, this one resolves with `false`.

### Try an object

```ts
import { startGame, tryObjectPlugin } from 'your-map-your-rules/engine';

await startGame({ plugins: [tryObjectPlugin()], /* … */ });
```

With this plugin players see an object of their own in the map: they drop a file on the game, or choose it on the settings page "Try an object". The file is a GLB alone or the zip of an object ([the standard](../docs/make-an-object.md)). The game checks it with the same check as `npm run object -- check` and says in the player's language what is wrong. Then the player moves and turns it, and can remove it on the settings page.

- **Nothing is sent.** The files stay in the IndexedDB of the browser (`yourmap-own-objects`), for the address of the page, at most 20 objects. A host that wants to keep them elsewhere passes an `OwnObjectStore` (`all`, `put`, `remove`).
- **A GLB alone** gets the name of its file and the size of its model. It may have as much detail as a landmark; the page says when it is more than a normal object may have.
- **Of a zip** the place is not used: the object stands where it is dropped. It is not solid. A vehicle is refused.
- **A building** (the kinds `landmark` and `structure`, also a GLB alone with the detail of a landmark) is drawn in the place of the buildings that it stands on, as with `hidesBuildings`: the plain ones of the map stay solid, a building object of the host does not. Anything else can stand on a roof, and hides nothing.
- **Your page must let the game have the drop:** the plugin listens on the game's container, and leaves a drop alone that a listener of yours has already taken (`preventDefault`). A Content Security Policy needs `blob:` in `connect-src` and `img-src`.

## Languages

The game's texts come in every language of `LOCALES`: English (`en`, the default and the fallback), Italian, French, German, Spanish, European Portuguese, Romanian, Romansh, Russian, Albanian, Serbian in Latin script (`sr-Latn`), Lithuanian and Turkish. One language per page: `startGame` sets it before it builds the screen; the language picker on the settings page (shown when there is a `settingsStorage` and no `locale` option) first writes an edited race's pending draft, then stores the choice under `LANGUAGE_KEY` and reloads the page; when either cannot be saved, nothing changes and the page says why. English is bundled; another language's texts load as one chunk when chosen.

From `./engine`:

| Export | |
|---|---|
| `LOCALES`, `LOCALE_NAMES`, `DEFAULT_LOCALE`, `isLocale` | The languages, their names in themselves, English, a check. |
| `gameLocale(storage?, languages?)` | The language a game starts in: the stored choice, else the first supported browser language, else English. A host calls it for its own screens before the game starts (a sign-in), so both speak the same language. |
| `storedLanguage(storage)`, `saveLanguage(storage, locale)`, `LANGUAGE_KEY` | The player's stored choice (undefined: the browser's). |
| `activeLocale()` | The language the running game uses. |
| `raceNameProblem(race)`, `tidyRaceName(name)` (also in `./user-data`), `raceNameProblemText(problem)`; type `NameProblem` | Whether other players may see the name of a race: see [Names of public races](#names-of-public-races). |
| `raceProblemText(race)` | Why a race cannot be driven, in the game's language ('' when it can): for a host's own screens (the English `playable(race)` of `./user-data` is for servers and logs). |
| `classMarker({ vehicle, trees, realistic? })`, `RACE_CLASSES` | A race class's category marker: `{ text, label }`, the vehicle's emoji with a tree when the trees stand (🚗🌲 car with trees, 🚗 car without, 🏍️🌲 / 🏍️ the motorbike, 🏎️🌲 / 🏎️ the go-kart) and 🚧 for a realistic race (🚗🌲🚧), and its words in the game's language ("Car · with trees", "Car · with trees · realistic") for the tooltip and `aria-label`. The twelve classes in the order lists show them, the arcade ones first. The same marker on every screen; a later version may draw icons instead of emoji. |
| `raceTable(items, options?)`; types `RaceTableItem`, `RaceTableOptions`, `RaceStats`, `RaceStatsLoader`; `memoryLeaderboard`, `rankBoard`, `openingClass`, `BOARD_PAGE_SIZE`, `BOARD_MANY_PLAYS`; types `LeaderboardSource`, `BoardCategory`, `BoardEntry`, `BoardQuery`, `BoardPage` | The races table for a host's tab, and the leaderboards of the "All times" dialog: see the slots `races.stats` and `races.leaderboard` below. |
| `raceRow({ race, results?, estimate?, build? })` (`results`: one player's, `playerResults(doc, player)`; `build`: the map's now, `mapBuild(manifest.raceBuild)`, which sets `otherBuild` and `buildBest` of a class whose best time is of another build), `boardRow(input, board)`, `boardBests(board)`, `TYPICAL_RUNS`, `inTimeBand`, `inLapBand`, `TIME_BANDS`, `LAP_BANDS`, `playerResults`, `FIRST_PLAYER`; types `RaceRow`, `RaceRowInput`, `ClassTimes`, `TimeCell`, `TimeBand`, `LapBand`, `RaceClass`, `ResultDoc`, `PlayerResults` | A race's row of the races list as data (no DOM): kind, laps, gates, ramps, the length, the player's times per class with runs (`classes`: best, typical = median of the last runs kept, at most `TYPICAL_RUNS`, their count and marker) and the time column (`time`: the typical time of the class played most, or the estimate `{ seconds, length }` before the first run). `boardRow` is the row of a race on a leaderboard: the time column is all players' median (`{ kind: 'median', seconds, players, marker }`) and the player's bests come from the board. `inTimeBand` and `inLapBand` are the list's filters (minutes of the time column: under 2, 2–4, …, 10 or more; a sprint or one lap, 2, 3, more than 3 laps). For a host's own lists so they show the same columns. |
| `compareBuilds(run, now, class)`, `mapBuild(raceBuilds)`, `RACE_GROUPS`; types `RunBuild`, `RaceBuild`, `RaceGroup` (also in `./user-data`, with `isRunBuild(value)` for a server) | Which build of the map a run was driven on: see "The build of a run" below. |
| `translator(locale, messages, english)`, `format`, `formatList`, `matchLocale`, `acceptLanguages`; types `Locale`, `Messages`, `Plural`, `Catalog`, `Params`, `Translate` | For a host's own catalogs, built the engine's way: `{name}` placeholders, plural forms chosen by `count` with each language's rules, English behind every language. |

The same pure functions (no DOM) are the package export `./i18n`, for a server: e.g. mails in the language of a request (`acceptLanguages(header)` and `matchLocale`). How the engine's catalogs are organised and how a language is added: `viewer/src/i18n/README.md`.

## The player's keys as text

For a host's own hints ("M opens the map"), so that they stay right after the player changed a key:

```ts
import { controlText, readKeyboardLayout } from 'your-map-your-rules/engine';

const layout = await readKeyboardLayout();
const key = controlText('map', { storage: localStorage, layout }); // "M"
const button = controlText('map', { storage: localStorage, gamepad: true }); // "View"
if (key) hint.textContent = `${key} opens the map`;
```

- `controlText(action, { storage?, gamepad?, layout? })` gives the keys ("M", "W S / ↑ ↓" for an axis) or with `gamepad` the buttons ("RT − LT", "Menu (hold)" for one that is held). It gives `''` when the action has none, and for a name that is no action: leave the hint out.
- It needs no running game, so a loading screen can call it before `startGame`. It reads the settings at each call from `storage`: give it what `startGame` gets as `settingsStorage`. Without it, or when the storage throws or holds something unreadable, it gives the default bindings. It does not know which `features` the game runs with.
- `CONTROL_ACTIONS` lists the names (type `ControlAction`): for example `map`, `help`, `settings`, `drive` (get in and out), `fly`, `jump`, `forward`, `throttle`, `steer`, `handbrake`. A removed or renamed one is a breaking change.
- **Keyboard layout.** The browser tells the layout's key names only asynchronously, and not every browser does (Chromium does). `readKeyboardLayout()` resolves with them, or undefined. Before it has resolved, or without `layout`, keys have their names on a US layout: a key that types Z on a Swiss or German keyboard is named "Y". Show the text first and write it again when the layout is there, as the example host does.
- **Language.** The words ("Space", "Cross") are in the active language, which is English until `startGame` has loaded another one (the `loading` screen's calls come after that). For the player's language before `startGame`, `await useLocale(gameLocale(settingsStorage))` first, or `useLocale` of the `locale` you give to `startGame`.

## Slots

| Slot | Spec | Where |
|---|---|---|
| `beforeStart` | `{ run(element): Promise<void> }` | Before the world loads: `element` is empty, full screen above the loading screen (class `yourmap-before-start`); the load waits until every `run` has resolved, and the element is removed then. For a sign-in screen. |
| `settings.sections` | `PluginPage` | An extra page (tab) of the settings page, after the engine's own; the page title is shown above `content`. |
| `menu.pages` | `PluginPage` | A page of the host's own (a profile, a list of players) in the menu at the top right, see "The menu" below. |
| `menu.actions` | `PluginAction` `{ id, title, run() }` | An entry of the same menu that runs something of the host's instead of opening a page, below "Settings" and "Credits". For an action such as "Leave the game". |
| `races.tabs` | `PluginPage` | An extra tab of the races list on the map, after "My races" and its New button (before them with `first`; without an entry "My races" is the only tab). With `races()` the tab's races are shown in the same table as "My races" (below). For races other players published. |
| `races.raceActions` | `{ buttons(race: RaceRef): PluginButton[], isPublic?(race: RaceRef): boolean \| undefined }` | Extra buttons of the player's own races, in the race's box (the box a click on its name or start flag opens). For "Publish", "Copy link" or "Unpublish". A row of the races list has only start, teleport and route, and a button with `place: 'first'` before them, with its `icon` and `label`; the same button stands at the right of the race's name in the race editor while the race is saved as it is (a long name is cut, the button keeps its size). Take it for the one action that a player should not miss, and leave it out when there is nothing to do. `emphasis: true` gives it there a yellow border that glows softly (none while `disabled`; without movement for players who want less motion). `buttons` runs for each row each time the list is drawn, so it must be quick; a row gets its button once the race is read whole. `isPublic` (optional) says whether everybody has a copy of this race that stays when the player deletes their own: with true "Delete" says so in "My races", as it always does on an entry with `ownRace`; with undefined (not known, for example because a list could not be read) it says what holds if the race is public; with false nothing. `race.race` can be undefined there; call `ctx.races.refreshList()` when the answer changes. |
| `races.board` | `{ board(race: RaceRef): BoardClass[] \| undefined }` | The leaderboard of one of the player's own races (one the host published), per class: the races list then has a Best column (the board's best per class) beside "My best". Without an entry the column is not shown. |
| `races.stats` | `{ load(ids: string[]): Promise<Record<string, RaceStats>> }` | Stats of the races in the races list (any tab), from the host: `load` gets the race ids of one drawn page and is called once per page (again when the page, search, filter or tab changes, or the list is opened again), never once per row. `RaceStats` is `{ plays, typical?: { time, class }, last? }` (time in seconds, `last` an ISO time). The list then has a Plays column (the plays and the last play in its tooltip; on a phone "12 plays" on the first line with the name and the time) and the time's tooltip a line with the host's typical time; the time column keeps the player's own typical time (or the estimate). A race left out of the answer, or a load that fails, shows the player's own numbers. The first entry is used. |
| `races.leaderboard` | `{ source?(race: RaceRef): LeaderboardSource \| undefined; tabs?(race: RaceRef): PluginPage[] }` | The race's "All times" dialog (below). `source` gives its leaderboard (the first entry that returns one; without any, the times of this computer, one row per player, also those of the [split screen](README.md#races-for-two)); `tabs` add tabs to the dialog after the engine's "Best times" (recent plays, the boards of earlier versions of a course, …). |
| `race.startPanel` | `{ render(race: RaceRef): Node \| undefined }` | Extra content at the bottom of the start panel near a race start, rendered when the panel is drawn for a race; the plugin updates its node itself (for example when a leaderboard arrives). |
| `race.finished` | `{ render(result: RaceFinishedEvent): Node \| undefined }` | A box in the lower middle after a finish, until the next run starts or the run ends (aborted, out of the vehicle). Return undefined for nothing; an element removed later (nothing to say after all) leaves no empty box. |
| `pause.picture` | `{ render(picture: PausePictureTools): Node \| undefined }` | Beside "Save" in the box for pictures of the pause, for example a button that shares the picture (below, "Pictures of the pause"). `render` is called each time the box opens. Return undefined for nothing. |
| `paste` | `{ take({ text, current }): boolean }` | A text that the player pasted, while they play or into the search of the map, before the engine reads it as coordinates or a place. For a link of your own. See "A pasted text" below. |
| `hud.corner` | `{ element: HTMLElement }` | A line in the top-left corner under the location box (each in a `panel small` box). For "Signed in as …". |

`PluginPage` is `{ id, title, content: HTMLElement, onShow?() }`: the engine moves `content` in while the page is open and never clears it; `onShow` is called each time it comes into view (its tab chosen, or the list opened again on it). A races tab may have any `id`, even one of the engine's own tabs. A races tab with `races()` (`TabRace[]`, read each time the list is drawn; call `ctx.races.refreshList()` when they change) gets the table of "My races": the search, the box "This area" (off until the player ticks it, remembered for each tab while the game is open; with it on the list has only the races that start on the part of the map on screen, so always return all races), the time and kind filters, pages, the start flags of the page on the map and a box on a click on a race's name, with `content` under the table (for a status line). A `TabRace` is `{ doc, owner?, places?, board?, start(), goToStart(), buttons? }`: kind, laps, gates, ramps, the start, the route to it and the estimate come from `doc`; Start calls `start()`, the teleport icon `goToStart()`; `buttons` show in the race's box; `owner` is named in the box. A tab race whose `doc` has no start has no Start: what its disabled buttons say (`title`, else `label`) then shows under its name and in the box, so give a button there only as disabled when it says why. This is so only for a tab's `buttons`: a disabled button of `races.raceActions` on the player's own race says why its own action is off and shows nowhere else. `board` (`BoardClass[]`: `{ class, players, best?, holder?, median?, mine? }`, times in seconds) fills Best (the best per class, `holder` in the tooltip) and My best (`mine`), and the time column shows the median of the class most players drove, or the estimate while nobody has. When the list opens it shows "My races" while the player has races of their own, else the first tab of the bar. `PluginButton` is `{ label, title?, icon?, disabled?, place?, onClick() }`, drawn with the engine's button style; with `icon` (a name of the engine's icons: `link`, `publish`, `unpublish`, `start`, `route`, `teleport`, `edit`, `duplicate`, `delete`, `clear`, `board`, `centre`, `history`; or an `<svg>` string of the plugin's own, scripts and event attributes removed) it is a small icon button among the actions, with `title` (else `label`) as its tooltip and accessible name. `place` (`both` or `box`) is still accepted and has no effect: both values show the button in the race's box only (on an earlier version `both`, the default, also put it in the row). `RaceRef` is `{ id, name, race }` (`race`: a copy of the saved `RaceDoc`, undefined while only a draft exists).

`ownRace` (optional): the id of the player's own race in their store, when the tab's race is a published copy of it. While the player has that race, the box has the same buttons as in "My races", wherever it was opened: duplicate, edit, delete, and those of `races.raceActions`, which take the place of `buttons` (so a link can stand in both), also of the first one in the row and also when `buttons(race)` answers none; only while the saved race is still being read, or when no plugin has the slot `races.raceActions`, the entry keeps its own `buttons`. They all act on the saved race; the row, the course on the map, Start, teleport and route stay those of `doc`, also when the two courses differ. After a delete, and for an id that the player does not have, the race is like every other one of the tab. When the copy gets another id with an update, an open box stays on it.

`places` (`RacePlaces`: `{ start, finish?, farthest?, gates }`, each place `{ town?, canton?, country? }`, the start and the finish also with `village?`) says where a race is. A host computes them with `racePlaces` ([The places of a race](#the-places-of-a-race)) and leaves out what it does not know. The places of the player's own races in "My races" are computed by the engine; a host has to do nothing for them. When a race of the tab has them, the search also finds races by town (without accents; several words find the races that match all of them), and the list gets the filter "Canton" with the cantons and countries of its races. When the search is a town, the races that start there come first, then those that end there and those that pass through; a line under the search chooses one of these, and each row says which it is. A town in the search switches "This area" off until the search ends; a chosen canton switches it off, too. A chosen canton stays while `races()` is empty, for example during a reload. Without `places` nothing changes.

**The menu.** The button at the top right (three lines) opens a menu: the pages of `menu.pages` in the order they were added, then "Settings", "Credits", "Split screen" (on a map with roads, not with a finger only) and "Pause" (not on the map), then the actions of `menu.actions` in the order they were added. Each entry has an icon before its text: give yours one with `icon` (a name of the engine's icons, such as `person`, `shield`, `picture`, `building` or `exit`, or an `<svg>` string); without one the place stays empty. An action with `last: true` stays at the end, whatever is added later, and has a border and another background: for leaving. The map (M) covers this button and has one of its own with the same menu in its top line, before "Races": pages open over the map, and the map stays as it was, also while the player edits a race. An action that is chosen there runs with the map still open; `holdInput` keeps the keys from the map too:

```ts
const remove = ctx.slot('menu.pages', { id: 'profile', title: 'Profile', icon: 'person', content: profileElement, onShow: refreshProfile });
ctx.slot('menu.actions', { id: 'leave', title: 'Leave the game', icon: 'exit', last: true, run: askToLeave });
link.addEventListener('click', () => ctx.openMenuPage?.('profile'));
```

- A page opens in the settings page's panel: `title` and a × in the title row (its tooltip and accessible name say "Close {title}"), `content` below. Escape, the × or a click beside the panel closes it. The host brings `content` in the player's language (`ctx.locale`); buttons, selects and links in it look like those of the settings.
- The panel has the focus when a page opens. A page that wants it in a field sets it in `onShow`, which runs after that.
- The vehicle and the walker get no input while the menu or a page is open; the game itself goes on.
- Keyboard: Enter, Space or the down arrow on the button opens the menu; the arrows, Home and End move, Enter chooses, Escape closes, and the focus goes back to the button. After a click or on the gamepad nothing keeps the focus, so that Space stays the handbrake. The comma key still opens the settings directly, also from the menu and from a page (in a text field it types a comma).
- Up and down move the focus from buttons, links and checkboxes, and scroll the page where the next control is out of view or there is none. Every other field or widget keeps the arrows. Tab stays in the page. Give controls no positive `tabindex`: Tab can skip them. Key presses go to the page's own handlers first, then to the panel, never on to the game or to a listener on `document`; put listeners on `content`.
- Escape closes the page only when nobody else took it. A `<dialog>` opened with `showModal()` and a popover close first, on their own. For an overlay of your own, call `preventDefault()` in its `keydown` handler. The same keeps the arrows and the comma from the panel.
- Gamepad: holding Menu still opens the settings directly. There, or on a page, Menu goes to the menu instead of closing; the d-pad or the left stick moves, A chooses, B closes.
- An action runs after the menu closed, and the engine opens nothing for it: the game takes the player's input again. When `run` shows a question or another screen of yours, call `holdInput` ("A screen of your own over the game"). The focus is on the menu button when the keyboard opened the menu, else nowhere; `holdInput` takes it away, so note `document.activeElement` before when you want to give it back.
- `openMenuPage(id)` closes the map and an open "All times" or "Players" dialog first, and takes the place of the settings or of another page. The page opens behind a `beforeStart` screen and the loading screen, so call it once the game shows, for example on `worldReady`.
- Removing an entry (the function `slot` returned) takes it out of the open menu, and closes its page when it is open.

**The credits.** The engine shows one short line, "© swisstopo · © OpenStreetMap contributors · Credits", with only the sources that the map has: at the bottom right of the map, or over the 3D view of a world without a map. "swisstopo" links to its terms and "OpenStreetMap" to its copyright page. "Credits" opens the page "Credits", which is also in the menu. The page has a section for each source of all open blocks, with its notice word for word (never translated), its terms and the dates of the data; the cantons whose survey is in the map; your `creditsSections`; and the works by others. A source that the engine does not know is still there, with its whole notice. The datasets leave out the aerial images and the building addresses when the map does not have them or `features` switches them off; no notice of `attribution` is ever left out.

For your own screens (a loading screen, a sign-in) and for a static page both parts are in `your-map-your-rules/credits`. This entry works without a started game: it loads no three.js and no package, its style sheet has only rules for classes that start with `credit`, so nothing else of the page changes, and you choose the language. It makes elements in the browser, and it needs a bundler such as Vite. An example of a page `/credits` on a site of its own:

```html
<main style="max-width: 760px; margin: auto; background: #131820; color: #f3f3f3; font-family: system-ui">
  <h2>Credits</h2>
  <div id="credits"></div>
</main>
<script type="module" src="./credits.ts"></script>
```

```ts
// credits.ts
import { creditsPage, useLocale, worksCredits } from 'your-map-your-rules/credits';
import 'your-map-your-rules/credits/style.css'; // not needed on a page that has the engine's own style sheet

await useLocale('de'); // the language of your page; without it English
// the blocks that your game offers: their indexes have the sources, notices and terms
const indexes = await Promise.all(blockIndexUrls.map(async (url) => (await fetch(url)).json()));
document.getElementById('credits')!.append(creditsPage({ sources: indexes.map((i) => i.credits), works: await worksCredits(), sections: [{ title: 'Get the map data', content: element }] }));
```

The short line for such a page, for example in its footer: `footer.append(creditLine({ credits: '/credits' }))`. `credits` is an address, or a function that opens your page.

- `useLocale(locale)` loads the texts of one of the engine's languages (`gameLocale` finds the player's) and sets `lang` of the page's `<html>`. Call it before the other two.
- `creditLine({ sources?, credits? })`: without `sources` (no map is open yet) it names both. Without `credits` there is no "Credits" at the end: put a link to the page near it.
- `creditsPage({ sources?, works?, goTo?, sections?, top? })`: `goTo` is for the game, which passes it by itself (the buttons that take the player to a landmark); a page without a game leaves it out. `top` is an element of your own above the introduction (as `creditsTop` in the game), `sources` is one `MapCredits` (`{ attribution?, datasets?, terms? }`, as in a block's index or `TileSource.credits`) or a list of them, which become one. It returns the content without a title: its headings start at `h3`.
- Both return an element in the language of the call. They take the font and the colours of the page around them. For a light page set `--credits-accent`, `--credits-quiet`, `--credits-line` and `--credits-link`.

**"All times".** Each race's leaderboard opens in a dialog from its icon (`board`) in the races list's rows, in the start panel and in the box after a counted finish. A filter picks "All categories" or one of the categories of its source (each with its marker, plays and last play); the table has one row per player and category: the rank within the category, the name (set as text), the category (in "All categories", which is sorted by time), the best time and the runs. The player's own row is highlighted, and "Jump to me" shows its page. It opens on "All categories" while the race has fewer than `BOARD_MANY_PLAYS` (10) plays, else on the category played most. Escape or the × closes it; it takes the key presses while it is open. A `LeaderboardSource` is `{ categories(signal): Promise<BoardCategory[]>; page({ class?, page, size, signal }): Promise<BoardPage> }`: `BoardCategory` is `{ class, plays, last? }`, `BoardPage` `{ entries: BoardEntry[], total, mine? }` (`mine`: where the player's own first row is in the whole list, from 0), `BoardEntry` `{ player, class, time, runs, rank, me?, build?, splitScreen? }` (`build`: what `raceFinished` gave with that time; the dialog marks a time of another build than the map's now, and the rank stays; `splitScreen` marks a time of the split screen, which only the engine's own leaderboard has); `class` undefined asks for all categories. The `signal` is aborted when the dialog asks for another page or closes; a source that rejects shows "The times could not be loaded." `memoryLeaderboard(rows, categories)` makes a source of rows at hand, ranked by `rankBoard(rows, only?)` (ranks within the category, ties share one, sorted by time); `openingClass(categories)` is the category the dialog opens on.

**A host's own table.** `raceTable(items, { time?, plays?, board? })` builds the races list's table (the same columns, icons and phone layout; inside the races panel, for a `races.tabs` page) from `RaceTableItem`s `{ row, stats?, board?, open?(), buttons? }` (`row` from `raceRow` or `boardRow`). With `time: 'host'` the time column shows the host's typical time (`stats.typical`) and its tooltip the player's own typical time when the player drove the race; the default `own` is the engine list's. `plays` adds the Plays column, `board` the Best column.

Slots draw again when entries are added or removed. Content takes the engine's CSS where it sits (buttons inside the settings and map panels look like theirs); a plugin brings its own CSS for anything else.

### A pasted text

```ts
ctx.slot('paste', {
  take({ text, current }) {
    const id = idOfMyLink(text);
    if (!id) return false; // not ours: coordinates, a place or nothing, as without the plugin
    void readRace(id).then(async (race) => {
      if (!current()) return; // the player did something else meanwhile
      if (!(await ctx.races.addShared(race)) && current()) await ctx.races.start(race.id);
    });
    return true;
  },
});
```

- `take` answers at once. With `true` the engine does nothing with the text, and it does not land in the search field. The plugin says itself what it cannot do (`ctx.note`). The entries are asked in the order they were added, until one takes the text; one that throws takes none, and the console names the failure without the error, which can hold the text.
- `current()` says whether the paste still counts. Ask it after every wait, before you move the player. It is false once they pasted again, were teleported, opened something (or closed the map into which they pasted), wrote in the search or chose a point on the map, got on or off a train, or are in another attempt of a race. On the split screen, where a race or a teleport of yours can move both, it is also false while the other one has their map, a question or the box of their vehicle open, or is on the way of a teleport, and stays false afterwards. This ends harmless pastes too.
- It is asked only when the engine would read the text itself: not for a text of more than 1000 characters, nor for a paste into a field of your page, under a dialog or in an editor in the 3D view. During a race it is asked, on the split screen too, where the engine's own paste does nothing then: `ctx.playing()` and the event `splitScreenChanged` tell.
- The clipboard may hold something private: do not store, log or show the text, and send only what you need of it. Check where a link leads before you use it.

## Shared races and the course corridor

A host that lets players share races (the engine has no server for that) adds the other players' races with `ctx.races`:

- `addShared(race)` makes a `RaceDoc` playable read-only: a start flag in the world, the start panel, Start, like the player's own races, but it is never written to the store, edited, renamed or deleted, and it stays out of the "My races" list and off the map's flags (`Races.list()` marks it `shared`). The player's best times and ghosts for it are saved in the user store like any race's, under `race.id`, so the plugin gives the document an id that is a valid slug and cannot be one of the player's own (for example `s-<version>`). It resolves with why the race could not be added, or `''`.
- `removeShared(id)`, `goToStart(id)` (teleports to the start and the start panel shows; a race being driven ends without a time; resolves false when it did not arrive) and `start(id)` (what the Start button of the races list does).
- `refreshList()` draws the races list again (a tab's races or a board changed).
- `ctx.beforeRun(hook)`: before a counted run (the start panel's action, Start, a flag; not a test drive, not a restart) is put on the start line, the engine asks every hook, one after the other, with `{ raceId, race, vehicle, start }` and waits (`vehicle`: `car`, `bike` or `kart`, what the player has now). A hook that resolves `false` cancels the run (it tells the player why with `ctx.note`); one that throws is logged and the run goes on. A second start while a hook is waiting is ignored. Before a race for two on the split screen the hooks are asked once for both, with `together: true` and the vehicle of the first person; a `false` cancels it for both.
- `raceCorridor(race, margin = CORRIDOR_MARGIN)` gives LV95 circles covering the course widened by the margin (150 m by default), for `PublishedWorld.preload`: a host loads the course before the clock can start so that no collision tile is missing on the way.

## Names of public races

A race that only its player sees may have any name of 1 to 80 characters. For a race that others see, the engine has one rule, which a host's server applies when a race is published or renamed (`./user-data`, no browser code):

- `tidyRaceName(name)` puts accents into one character (Unicode NFC) and makes spaces, dashes and the apostrophe normal. Store and show the public name like this.
- `raceNameProblem(race)` is undefined when the name can be public, else `{ code }`: `sign` (with `sign`, the first one that is not allowed), `empty` (no letter and no digit), `signs` (more than three in a row), `address` (a web address) or `mixed` (two alphabets in one word).
- `raceNameProblemText(problem)` (`./engine`) is the sentence for the player in the game's language. The name field of the race editor shows it as a hint and keeps every name.

Allowed are A–Z, digits, spaces, the signs `- _ – ( ) ' ’ . , & + / : ! ? # ° %`, and the letters of each country where the start, a checkpoint or the finish stands (`COUNTRY_LETTERS`, `raceCountries(race)`). The coordinates alone decide the country: exactly for Switzerland and Liechtenstein, elsewhere to a few km, so near another border the letters of both sides are allowed. Without a country of the table, or on a map with its own frame (not LV95), only A–Z. A new country is one line in `COUNTRY_LETTERS` and a run of `npm run blocks -- countries`.

## The municipality of a place

`municipalityAt({ e, n })` of the entry `./municipalities` says in which municipality a place (LV95, m) lies: `{ name, canton?, country }`, for example for a filter by town or canton. It needs no browser and is synchronous. The first call reads the borders (about 0.1 s), each next one takes well under 1 ms.

- `name` is the official name, also with the canton in brackets where two have the same. `canton` has two letters and is missing outside Switzerland; `country` is `CH`, `LI`, or `DE` and `IT` for the two enclaves.
- **Undefined** where there is no municipality, never the nearest one: abroad, on the parts of the large lakes that belong to none, and on the few pieces of land that two municipalities share.
- `countryAt({ e, n })` of the same entry gives the country alone, abroad too: exact for Switzerland, with its lakes, and Liechtenstein; to about 2 km for Italy, France, Germany, Austria, Poland and Lithuania. Undefined where two of these are too near to tell.
- The borders are those of swissBOUNDARIES3D, simplified to 20 m: a place nearer to a border than that can be on its other side. Show "© swisstopo" where you show the names.
- The module has 0.4 MB (0.3 MB compressed). The engine loads it only when "My races" shows a race, on a map in LV95. A page should load it only when it needs it (`await import(…)`). `readBorders(rest)` reads the borders in short steps and awaits `rest()` between them, for a page that must not stop; it ends without them when `rest()` answers false.

## The places of a race

`racePlaces(race, settlements)` of the entry `./race-places` gives the `RacePlaces` of a race ([`places` of a `TabRace`](#plugins)), in the page and on a server: the municipality and the canton of the start, the finish and every checkpoint, and of a circuit the town of the gate farthest from the start. Undefined without a start, or when the race's `package` has no `origin`. The engine uses the same function for the player's own races.

- `settlements` (`{ name, e, n, rank }`, LV95) are for the villages at both ends, and for towns abroad: the nearest one with at least 1000 inhabitants within 3 km. `settlementsOf(file)` takes them from a places file with an `origin`, such as the place overview of a published map. With `[]` there are only municipalities, cantons and countries.
- Only places with a gate, none between two gates. On a lake there is the country and no town.
- `PLACES_VERSION` is raised when the same race gets other places: a host that stores them saves it beside them and computes older ones again.
- The entry brings the borders of `./municipalities`: load it only when you need it.

## Course, presentation and layouts

A host that keeps leaderboards for races players can change needs to tell a rename from a new course. The functions are pure and exported by both `./engine` and `./user-data` (a server can run them):

- **Course** is what changes a time: the kind, the laps, the start (a circuit's also with its lap line's width, the race's default), the finish, the checkpoints in order with their widths, the ramps with their geometry and boost. **Presentation** is the name, the checkpoints' and the finish's tones (colours) and `showRamps`. `courseOf(race)` gives the course in a canonical form (positions in LV95, so a race moved into another frame keeps its course; rounded to 1 cm; widths resolved; ramps in a fixed order), `courseKey(race)` the same as a stable string: two races with the same key race the same.
- `withPresentation(published, saved)`: `published` with the name, tones and `showRamps` of `saved`, or undefined when their courses differ.
- `courseLength(race, leg)`: the road length of the course (start, every gate, all laps) from a leg-length function; `ctx.races.courseLength(race)` measures it on the loaded map once its road graph is there, each leg as the designer draws it (`drawnLength`: from the gate along the road route to the next gate, so never shorter than the straight line), undefined when a leg has no road route; it rejects when the road graph could not be loaded. Detours count at their full length. Lengths depend on the road graph of the area loaded: measure the two courses `sameLayout` compares in one go, never against a length stored earlier.
- `sameLayout(before, after, { before, after })` with the two courses' lengths, measured on the same map: `{ same: true }` when the changed course still races like the old one, so their times can share a leaderboard, else `{ same: false, reason }` (`kind`, `laps`, `ramps`, `start`, `finish`, `length`, `no-length`). Equal courses are always the same layout. Otherwise the kind, laps and ramps must be equal, the start may move at most `LAYOUT_MOVE_TOLERANCE` (10 m) and turn at most `LAYOUT_TURN_TOLERANCE` (45°), a sprint's end (its finish, else its last checkpoint) may move at most 10 m, and the lengths must be known and within `LAYOUT_LENGTH_TOLERANCE` (10 m). Checkpoints may be moved, inserted, removed and widened: the length decides (a checkpoint moved onto another road changes it). Whether a new map release starts a new board is the host's choice.

## Events

Each listener (and each `race.finished` entry) gets its own copy of the payload: what one changes, the others and the engine never see.

| Event | Payload |
|---|---|
| `worldReady` | `{ world, house, origin?, stamp? }`: the world package (and house) loaded and the first view ready; `stamp` is the package's `PackageStamp`. |
| `raceReady` | `{ raceId, race, vehicle, trees, realistic, start, fromGate?, counts, stamp, physics }`: the vehicle is placed on the start line (or before the gate of a test drive), waiting; a run aborted now has no `raceStarted` and no finish, but `raceAborted`. |
| `raceStarted` | The same fields: the vehicle drove off and the race clock started (`physics` as they are now). |
| `raceGatePassed` | The fields of `raceReady`, as they are now, and `gate`, `gates`, `time`: the vehicle passed the gate that was next. `gate` counts from 0 in the order of `splits` of `raceFinished`, `gates` is how many there are in all laps with the finish, `time` is s from the start. The last gate sends `raceFinished` instead. So a host knows how far a run came that ended without a finish. |
| `raceFinished` | `{ raceId, race, vehicle, trees, realistic, start, counts, time, splits, record, paused?, stamp, build?, physics, physicsModified }` |
| `raceAborted` | The fields of `raceReady`, as they are now, and `reason`: the run ended without a finish. See "The end of a run" below. |
| `teleported` | `{ x, z, e, n, label, mode }`: arrived after a teleport (map, race start, a removed object); scene and LV95 coordinates, `mode` walk, drive or fly. |
| `benchmarkFinished` | `{ report }`: a benchmark run, a sweep, a route or a recording while playing ended and its report (`BenchmarkReport`) was saved in the user store's `benchmarks` or downloaded. |
| `settingsChanged` | `{ settings, options }`: settings were applied (the settings page, a key that changes a setting such as the vehicle, tree collisions or the looks, or a plugin); `options` are the ones in effect, as `ctx.settings.options()` gives them. |
| `splitScreenChanged` | `{ on, racing }`: two people play on the [split screen](README.md#split-screen) now, or no more; `racing`: they drive a race together. It comes when one of the two changes, whatever the reason, also when the race ends without a finish. Before the first one, one person plays. "Again" after the result is a new race. |

For races: `race` is a copy of the `RaceDoc` as driven; `vehicle` is `car`, `bike` or `kart` (see [The go-kart in races](#the-go-kart-in-races)); `trees` says whether the trees stand (drawn, so their trunks stop the vehicle); `realistic` says whether it is a realistic race (the player's setting "Realistic races" when the vehicle was put on the line: parked cars, street lamps, the trees and mounds of roundabouts and the like stand and stop the vehicle), else an arcade one (the default: they are not there; by night the street lamps are drawn and lit, but do not stop the vehicle): `vehicle`, `trees` and `realistic` are the run's class, and best times and ghosts are kept per class (in `raceFinished`, `trees` is true only when they stood from the moment the clock started to the finish, and `realistic` only when the obstacles did; a realistic run whose ground changes to the aerial imagery goes on as an arcade run); `start` is `normal` (start panel, races list, flag), `teleport` (the same, after a teleport to a far start), `restart` (back to the start line during a run) or `test` (a test drive from the designer, `fromGate` set when it starts before a gate, or to the number of run gates when it starts behind a ramp after the finish); `counts` is false for a test drive; `time` and `splits` are seconds from the moment the vehicle moved off the line; `record` is a new personal best in this class; `physics` is `{ carTopSpeed, bikeTopSpeed, kartTopSpeed, treeCollisions }` as raced: races ignore the top speed and tree collision settings, so the top speeds are always those of `RACE_LIMITS` (300 km/h, the go-kart 130 km/h) and `treeCollisions` is `trees`; `physicsModified` is `realistic || !trees` (not the default class). The guardrails of bridges, and the walls, guardrails and other barriers beside the roads stop the vehicle in every race, whatever the free drive setting says (a wall on a traffic island or in a roundabout only in a realistic one). A leaderboard can count only runs with `counts` and `start !== 'test'`, ranked per class (`vehicle`, `trees`, `realistic`), on the `stamp` it expects; it must also compare the race itself (`race` is a copy as driven, and a race may be edited under the same id) and take into account removed trees (they change what a vehicle hits: run without `features.removals`, or check the user's removals). In races every building stands, removed or not. The events come from the player's browser: they say what happened, they are not proof of it. `RACE_RULES_VERSION` (exported by `./engine` and `./user-data`) is raised when the race rules change in a way that alters times (physics, top speed, tree collision, gate crossing, the clock); rank only times made under the same version. `runGates(race)` lists the gates a run crosses in order (checkpoints of every lap, then the line or the finish), so its length is the number of splits a finished run has.

**The end of a run.** After each `raceReady` comes either `raceFinished` or `raceAborted`, once and never both; only the end of the game itself (`dispose`, a closed page) sends none. A test drive has them too (`counts: false`). `reason` says why:

| `reason` | |
|---|---|
| `given-up` | The player ended the race or the test drive, also by closing the editor of the test drive. |
| `left-vehicle` | The player got out. |
| `teleport` | A teleport: of the map, of a plugin, to a start (`goToStart`). |
| `restart` | Back to the start line, also after a change of the vehicle. A new `raceReady` follows. |
| `other-run` | Another run was started, of the same race or of another one. Its `raceReady` follows, unless a `beforeRun` holds it back. |
| `race-changed` | The race was deleted, taken away (`removeShared`), replaced (`addShared` with the same id) or saved with another course. |

More reasons can come later: treat one that you do not know as `given-up`. `raceFinished` can come a moment after the finish, when the times are saved; when the player leaves meanwhile, it still comes and there is no `raceAborted`.

**A race for two on the split screen** ([viewer/README.md](README.md#races-for-two)) has no race events for now: `beforeRun` is asked as for one player, with `together: true`, but none of the four race events comes, and the slots `race.startPanel` and `race.finished` stay empty. `splitScreenChanged` says that they race, for what must wait until the race is over (a sign-in over the game, a slow request), and says nothing of the race itself. So a host's leaderboard never gets such a run; only the engine's own "All times", without a `source` of a host, also shows the best times of the split screen. Nothing of it goes into the user store either: the names, vehicles and best times of the split screen are only in the `settingsStorage` (`yourmap.split-people.v1` and `yourmap.split-times.v1`), and no ghost is saved. The race of one player before or after it is told as always.

**The pause.** The player can pause the game at any moment, also in a race, and look around with a free camera (key J, "Pause" in the menu; [viewer/README.md](README.md#pause)). The vehicle, the race clock and the ghost stand still, and the run goes on from exactly the same state. `raceFinished` has `paused: true` when the player did this while the clock was running, else `false`. The engine counts and saves the run as usual; a host that wants runs in one go for its leaderboard leaves those with `paused` out. The mark is not in the saved results. The full-screen map stops the clock too, as before, and sets no mark. During the pause the container has the class `game-paused`, and all that the engine and the plugins show in it is hidden, the map credits included; boxes of your own outside the container can hide with the same class.

**Pictures of the pause.** In the pause the player saves a picture as PNG on the own device: the whole screen, 1.91:1, 1:1 or 9:16 ([viewer/README.md](README.md#pause) has the sizes). It is the scene alone, without any box, with your logo when you give one. The terms of the map data ask for the sources where a picture is published, and the picture itself does not have them: put `credits` (below) beside it. Without a host there is only saving.

- **Your logo:** `pictureLogo` is the address of an image, drawn at the bottom left with a soft shadow, at most 28 % of the width and 15 % of the shorter side. Take a PNG or an SVG with a clear ground that can be read on light and on dark land, at least 300 pixels high; an SVG needs `width` and `height`. From another server it needs CORS (`Access-Control-Allow-Origin`). When it cannot be read, the console says so and the pictures have no logo. The engine reads it when the box opens for the first time. A picture waits for it at most three seconds and is then made without it.
- **Your own button:** the slot `pause.picture` stands beside "Save". `picture.take()` makes the picture that the frame shows and gives a `PausePicture`: `blob` (the PNG, with your logo), `format` (`screen`, `1.91:1`, `1:1`, `9:16`), `width`, `height`, `fileName`, `credits` and `recipe` (below). `credits` is a text: the notices of the sources of the open map, word for word as on the page "Credits", one on each line. `picture.format` is the format chosen now.

```ts
ctx.slot('pause.picture', {
  render(picture) {
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: myText('share') });
    button.addEventListener('click', async () => {
      try {
        const { blob, fileName, credits, recipe } = await picture.take();
        await myServer.upload(blob, fileName, credits, recipe);
      } catch { /* the player went on or closed the box, or the device could not make it */ }
    });
    return button;
  },
});
```

- `take()` takes up to about four seconds: it waits for finer terrain and for your logo first. The camera stands meanwhile. It rejects when the player closes the box or goes on, and when the device cannot make the picture. A browser opens its share dialog (`navigator.share`) only shortly after a click: when that fails, show a second button for the picture that is ready.
- The frame loop goes on in the pause. For a dialog of your own put it outside the container (all else in it is hidden) and call `holdInput`.
- **The recipe:** `recipe` is a `PictureRecipe`, plain JSON with a `version` (now 1): all that changes what one sees, so that the same picture can be made again. The same recipe is inside the PNG, so the file alone is enough. It is undefined in the rare case that it could not be written (the console says why); the picture is there all the same. It says where the player was, and the box tells the player so: ask before you publish the place.

**The recipe of a picture.** These functions are in `./engine` and, for a server, in `./user-data`. They need no page.

| Function | What it does |
|---|---|
| `readRecipe(file: Blob): Promise<PictureRecipe>` | The recipe inside a PNG, which can come from anybody. It reads files up to 64 MB with a recipe up to 512 kB, checks every value against its type and range, and leaves out what it does not know. |
| `writeRecipe(png: Blob, recipe): Promise<Blob>` | The same picture with the recipe inside, in the place of one that it has. Use it when your server made the file smaller or changed it: most tools for images remove the text. |
| `checkRecipe(json: unknown): PictureRecipe` | The same check for JSON, for example from your database. |
| `RecipeError` | What all three throw. `problem` is `not-png` (no PNG, or cut off), `too-large`, `no-recipe` (a picture without one: social networks and most messengers remove it), `newer` (made with a later version of the game) or `broken` (a wrong value; `message` names it, for the console). |

- **Places** (`e`, `n`) are in the coordinates of the map that `coordinates` names (`EPSG:2056`, which is LV95, for Swiss maps; else the map's own projection), and `height` is above the sea (`LN02` for Swiss maps), never above the ground. Nothing depends on the block where the game started or on the version of the map, so a recipe fits every version of the map, newer or older, with the same framing. Angles are in degrees, `heading` clockwise from north.
- **What is in it:** `picture` (format and size), `camera`, `player` (how and where), `vehicles` (one for each person at the screen: kind, model, paint, place, angles, wheels, speed), `options` (each setting that one sees, as it was in effect), `moment` (the clocks that move the traffic lights, trees, water and clouds), `world` (trees and buildings that the player removed, placed objects, changed roads, trains, and the gates, ramps, starts and ghost of a race), and `versions` (`engine`, `game` = `gameName`, `host` = your `versionText`, and `map`: its data and the published revision of each block in the view).
- **What is not in it:** no name of a player, no account, no web address and no file path; no names, ids or addresses of placed or removed things. The one text by a player is the name of a race, when it can be read over its start in the picture. Of the player's changes it has those within 5 km of the camera, the nearest first up to a limit. `leftOut` counts what was over the limit and says when a house of the player's own (`house`) or models of plugins (`models`) were near: these are never in a file.
- **Sources of your own:** a `TileSource` can give `revisions` (`{ '<block>': { revision } }`) to have them in the recipe. `PublishedSource` and `PublishedWorld` do.
- **Opening one** in the game: `openPicture`, below.

**Opening a picture.** `handle.openPicture(picture)`, also `ctx.openPicture` for a plugin (always set by the engine; optional in the type), shows the view of a saved picture again: `picture` is the PNG (a `Blob` or `File`) or a `PictureRecipe` that you have already, for example from your own list. The player can do the same without a host: drop the file on the game, or press the button for it in the box for pictures of the pause.

```ts
const result = await ctx.openPicture?.(recipe);
if (result && !result.opened) ctx.note(result.text);
else for (const { what, text } of result?.differences ?? []) console.info(what, text);
```

- **What the player gets:** the pause with the camera exactly where it stood, the vehicles in their pose, the world with the changes of the picture, and the clocks as they were. The box "Opened picture" has a switch for the graphics ("As in the picture", "My settings", "Best quality"), the parts of the view that can be changed (night, snow, trees, seasons, …), and the list of what is different. None of this moves the camera; the player can move it as in every pause. In a window of another shape the frame of the picture is shown.
- **It lies over the game.** The player, the vehicle and a race stand still under it and are where they were after "Close" or "Continue", so a run is not lost and no question is needed. Nothing is saved: not the settings, the player's own removals, placed objects or roads. After a reload or a crash the game starts as if no picture had been opened. Settings that the player changes meanwhile on the settings page are saved as always and show after closing.
- **The result** is `{ opened: true, differences }` when the place is loaded, at the latest after about 15 seconds. Each difference has `what` and `text`, a sentence in the language of the game, plain text; the box shows the same sentences.

| `what` | Meaning |
|---|---|
| `map` | A block in the view is another version than in the picture. Blocks that are not open yet when the picture shows are not compared. |
| `place` | A part of the view is not on this map. |
| `vehicle-model` | The model of a vehicle is not there. The built-in one stands in its place. |
| `vehicle-moved` | The ground has changed: the vehicle was in it, or in the air although it stood on the ground. It was put on the ground at the same place. A vehicle in a jump stays in the air. |
| `camera-below-ground`, `camera-in-building` | The camera is in something now. It is not moved. |
| `objects`, `roads`, `trains`, `ground-look` | Placed objects, changed roads, trains or the look of the ground that this game or this map cannot show. |
| `smooth-edges` | The setting for smooth edges was another one; it counts from the next start of the game on. |
| `left-out`, `house`, `models` | What the file never had (`leftOut` above). |

- **Not opened:** `{ opened: false, problem, text }`, and nothing has changed. `problem` is one of `RecipeError`, or `other-map` (its places are not in the coordinates of this map), `outside` (this map does not have the place), `busy` (the game cannot pause now: a jump, a benchmark, a headset, something that is being placed) or `closed` (the player went on, or opened another picture, before it was there).
- **Saved again,** the picture gets a new recipe: the same view with the changes of the player, and the version of the map as it is now. What this game cannot show stays in it.
- **Not the same as in the picture:** the snowflakes (their places are new each time), the head and body of a rider while they still move into a pose, a house of the player's own and models of plugins (they are not in the recipe; those of the player who opens the picture stay where they are), and everything that a newer engine or map draws in another way. Older versions of the map are not loaded: the picture shows on the map that is open.
- A recipe is data only: nothing in it runs as code or HTML, and no address is loaded from it.

**The build of a run.** `raceFinished` gives `build` when the map has race builds (the manifest's `raceBuild`, `tools/map/README.md`): `{ "<block>": { roads, tunnels, terrain, buildings, ground, walls, objects, rails } }`, short ids of the layers that can change a race, for each block the vehicle was in during the run, and `"?": {}` when it was also where the map has no ids. Store it with the time as it is, also the groups you do not know. `compareBuilds(build, now, class)` says `same`, `other` or `unknown` for two runs, or for a run and the map (`mapBuild(manifest.raceBuild)` of the blocks' published manifests); `RACE_GROUPS` says which groups count in a class. The `rails` group counts in realistic races because ballast keeps parked cars and lamps away. A run that drove before nearby rail files were applied omits their id. The next build of a map writes the id by itself; until then neither the map nor its runs have it, and no time is marked for that (`npm run blocks -- race-build --yes` can write it earlier, which is optional). `unknown` (a run or a map without ids, a block that is missing in `now`, a run with `"?"` whose known blocks are the same) is no reason for a mark. The engine ranks by time alone and marks times of another build; a host can rank per build instead. The engine gives no mark in the Best column that `races.board` fills.

### The go-kart in races

The go-kart (`vehicle: 'kart'`) drives every race, in classes of its own. `VehicleKind` is `'car' | 'bike' | 'kart'`, and `RACE_CLASSES` has twelve classes. The rules, the car and the motorbike are as before, so `RACE_RULES_VERSION` stays the same. For a host that keeps times:

- **Tell all three apart.** Never write `vehicle === 'bike' ? … : …`: a time of the go-kart would become a time of the car. A server checks the value with `isVehicleKind`, or accepts its own list and refuses the rest.
- **Without the go-kart:** a host that does not want it yet returns `false` from `beforeRun` when `vehicle` is `kart`, with a note for the player. The player can also change the vehicle on the line or during a run, which starts the run again without asking `beforeRun`: ignore `raceReady`, `raceStarted` and `raceFinished` with `vehicle: 'kart'` too.
- **Times that nobody can drive:** `RACE_LIMITS[vehicle]` has the top speed (`topSpeed`, km/h) and the acceleration from a standstill (`acceleration`, m/s²) of each vehicle on a flat paved road. These are not hard limits: the car reaches 308 km/h on the flat, and 10 m of slope on 100 m add 6 % to the speed of the go-kart, 20 m add 10 %. The boost of a ramp adds more. Leave room for that.
- **Saved files:** a result file keeps the go-kart under `classes` with the keys `kart`, `kart-notrees`, `kart-obs` and `kart-notrees-obs`; its ghosts have `vehicle: 'kart'` and the id `<race id>-kart` with the same endings. `checkResult` of an older engine accepts and keeps these results and shows none of them. `checkGhost` of an older engine refuses the ghost: update the server before the page, or at the same time.
- **Leaderboards:** answer `categories` and `page` for the new classes. Do not send rows of the go-kart to a page with an older engine: it would show them as the car's.

## Benchmark

`handle.benchmark(options?)` runs the benchmark once the game is ready and resolves with its report (`BenchmarkReport`); it rejects when one already runs, during a race, or when the map has no part to run. `options`: `kind` `run` (default: a flight, a town drive and a fast drive found in the map data, each 60 s, cold and warm), `sweep` (the cost of each kind of object, `SWEEP_ITEMS`) or `route` with `route`, the id of a route in the user store's `routes`; `seconds` per part; `save: false` keeps it out of the store; `extra` (strings, numbers, booleans) goes into the report's header. The player starts the same from the settings page, the URL (`?benchmark=run|sweep|route:<id>`) and the action "Record while playing" (`record`, no default key). The report is saved in the user store's new collection `benchmarks`, a recorded route in `routes` (ghost format); without a store that keeps files (`MemoryUserStore`) the report is downloaded. `benchmarkFinished` follows. Rows and routes hold positions: `publicBenchmark(report)` leaves them out, for a report that leaves the player's computer. The format and the tools are in [README.md](README.md), "Measuring the frame rate".

## Versions and stability

The API has the version in `package.json` (`ENGINE_API_VERSION` in code). Breaking changes bump it and are listed in [CHANGELOG.md](../CHANGELOG.md) with what a host has to change. While it is 0.x, a minor version (0.1 → 0.2) may break hosts and a patch version does not; additions (a new slot, event, option or payload field) are not breaking.

## The example host

[`examples/custom-host/`](../examples/custom-host/) loads the house of its dev server (the sample house without `MAP_DIR`, or the one of `HOUSE_DIR`) through a `resolve` function, starts the game with a `MemoryUserStore` (races last for the visit), no imagery, no removals and no XR, and one plugin that adds a menu page (a profile, which its corner line also opens), a settings page listing the finishes, a "Hello" button per race, a line in each start panel, a box after a finish, a corner line, a card over the loaded game that holds its input (a modal `<dialog>`), and logs every `raceFinished` and `raceAborted` to the console; buttons on its settings page open the shared pictures again (`openPicture`), show a new version of a fountain in the place of the old one (`insteadOf`) and take the player there (`teleport`); it has a loading screen of its own (`loading`) that names the player's help key with `controlText`. It also has the plugin [`tryObjectPlugin`](#try-an-object). Run it with `MAP_DIR=<world package or blocks folder> npm run example:dev` (port 5190; the world is served at `./map/` by the same middleware as the local app); `npm run example:build` builds it, and `npm run check` type-checks and builds it.

## Road styles

In a user store: `roadStyles: { store }`, for example the store you pass as `userStore`. The document is `roads/lv95` for every Swiss map and `roads/local-<latitude>-<longitude>` for a map with a projection of its own. In a storage of the page: `roadStyles: { mapId: 'sample', storage: localStorage }`, or read-only `storage: { getItem: key => localStorage.getItem(key) }`. The key is `yourmap.roads.["<mapId>","<document id>"]`, for example `yourmap.roads.["sample","lv95"]`; use a stable map id, and separate ids for different maps in one projection. The local app saves in its user folder. A published map requires an opting-in host.

Both hold the same JSON document, version 2 (`RoadsDoc`, `checkRoads` in the package's `./user-data`; the format is described in [README.md](README.md#road-styles)). Treat it as private map data. Its stretches of roads are lines in the map's coordinates, so styles show from every start block and after a rebuild that kept the road; those whose road is gone are skipped and counted. The document also holds the player's zebra crossings (changes of the kinds `crossing` and `no-crossing`, a hidden one): the road tool of the map makes them wherever styles can be edited, and a host has nothing to do for them. An engine from before keeps them and does not draw them. A map with changes loads the navigation graph at startup. A document that cannot be read disables editing and is not overwritten, and a failed write leaves the saved state and history intact.

The road tool reads the road line tiles of a clicked place through the host's `TileSource`, also far from the player (at most a few files for each click, the last ones are kept).

**Two tabs or devices.** Each save has a new `revision` and names the one it was made from in `replaces`. The engine reads the document again before each save and does not overwrite another revision. A server that wants to be safe between that read and the write calls `assertReplaces(stored, next)` (`./user-data`) in the same transaction as its write, and answers with an error when it throws; the player is then asked to reload.

**Styles of version 1** (key `yourmap.roads.["<mapId>",<origin east>,<origin north>]`, edge numbers) are read and copied into the document once: from the same storage, or from `copyFrom: { mapId, storage }` when you move to a store; that also brings the version 2 document of the storage. The layers of other start blocks come along when the storage can list its keys (`length` and `key(i)`, as `localStorage`), else each when the game starts in its block. The old entries are never changed or deleted, so an earlier engine still finds its own. A read-only host shows them without copying. A player who goes back to an earlier engine and edits there gets that whole layer copied again under the new styles, with the styles that were reset since.

## Vehicles from files

Players can choose a car or a motorbike from a model file in the settings ([how to make one](../docs/make-a-vehicle.md)). Pass the places that they come from:

```ts
import { startGame, vehicleFolder } from 'your-map-your-rules/engine';

await startGame({
  // the vehicles of the engine, and those of the host
  vehicles: [vehicleFolder('./models/vehicles/'), vehicleFolder('https://example.org/vehicles/')],
  // …
});
```

- `vehicleFolder(url)` reads a folder of any web server: `index.json`, a list of `{ "id", "kind": "car" | "bike", "name" }`, and `<id>/object.json` and `<id>/model.glb` for each. The engine's own vehicles are in `viewer/public/models/vehicles/`: copy the folder to your page, as the sounds.
- A host with another store gives its own `VehicleSource`: `list(signal)` answers the entries, `fetch(id, file, signal)` a `Response` with one of the two files. The first source that has an `id` wins; the ids of the built-in looks are taken.
- **The files are not trusted.** The list may name at most 500 vehicles. A file is read when the player chooses its vehicle, up to the limits of the standard (64 kB and 2 MB), and must pass the check of the object kit (package export `./tools/object-check`) before it is loaded. Check uploads on your server with the same function. No path or URL from a file is used.
- **It is a look only.** Race classes, results and leaderboards know only `car`, `bike` and `kart`. The ghost is always a built-in vehicle.
- What cannot be shown leaves the built-in vehicle in its place, with one note to the player and the reason in the console. The choice stays in the settings, so the vehicle is back when its source has it again.

## Landmarks

A landmark is a model that takes the place of one or more plain buildings of a map in Swiss coordinates ([how to make one](../docs/make-an-object.md#a-landmark-in-the-place-of-plain-buildings)), or stands [on free ground](../docs/make-an-object.md#a-landmark-on-free-ground). Pass the places that they come from:

```ts
import { landmarkFolder, startGame } from 'your-map-your-rules/engine';

await startGame({
  landmarks: [landmarkFolder('./models/landmarks/')],
  // …
});
```

- `landmarkFolder(url)` reads a folder of any web server: `index.json`, a list of `{ "id", "at": [east, north] }` (with `heading`, `height` and `collision` for a solid one on free ground, and `clears` for one that has it), and `<id>/object.json` and `<id>/model.glb` for each. The engine's own landmarks are in `viewer/public/models/landmarks/`: copy the folder to your page, and show their credits (settings, "Credits"). For a choice of your own, serve a folder with a shorter `index.json`, or give your own `LandmarkSource` (`list(signal)` and `fetch(id, file, signal)`, as for vehicles). The first source that has an `id` wins.
- **Loading.** The list is read once at the start. The two files of a landmark are read when the player is less than 600 m farther away than the detailed buildings are shown (that is 1.3 km at the lowest quality and 3.1 km at the highest), and let go 1.5 km farther out.
- **The swap.** The plain buildings are drawn until the model is there and all of them are found and drawn; from the next frame on the model is drawn instead. Never both, never none. Far away, where every building is a simple box, the landmark is one too.
- **On free ground.** A landmark without `replaces` stands on the ground, or at its `height`. It is solid by the shapes in the list, never by its model: `collision`, `heading` and `height` of `index.json` must be those of `object.json`, else the model is not shown. A vehicle waits for the list as it does for the roads, so no race starts before everybody has the same obstacles. A list that does not come is tried three times (5 s each); then the game goes on without these landmarks. While a model loads, and when it cannot be loaded, the shapes are drawn in grey; those of a large one also from farther away (40 times its reach), where the model is not loaded. The race build does not know them: players of one race need the same list, so **a host that leaves these landmarks out, or has another list, has other obstacles at these places.**
- **What is gone.** The buildings that a landmark `clears` are neither drawn nor solid from the moment that the list is there, and the pitches that it names are not drawn, whether its model is there or not ([what is gone](../docs/make-an-object.md#what-is-gone)). The race build still knows these buildings. For races the same holds as for the shapes: everybody needs the same list.
- **Only real buildings.** A landmark that is [made up or gone](../docs/make-an-object.md#a-made-up-or-a-former-building) outside is refused, with a note in the console: nothing would say that it is not real. Give it as an [extra object](#extra-objects).
- **By night** the materials of a landmark with an emissive colour shine.
- **What stays** for a landmark that replaces buildings. Collisions, the map, routes, addresses and the race build are those of the plain buildings, so a race is the same for everybody, with and without landmarks. When the player removed one of the buildings, or the player's house stands in its place, the landmark is not shown; it comes back when the building does.
- **The files are not trusted**, as those of the vehicles: at most 500 landmarks in a list, the limits of the standard (64 kB and 5 MB), and the check of the object kit before a model is loaded. A landmark whose files are missing or not good is named once in the console and not asked for again; the plain buildings, or the simple shapes, stay.
- On a map with a projection of its own (outside Switzerland) nothing is loaded.

## Underground garages

An experiment. `garages` is a list of `Garage` (`viewer/src/garage.ts`): numbers in metres, from which the engine builds the floors, the ramps and the stairs when somebody comes near. The map stays as it is. Its ground is not drawn where a ramp or a stair begins, and it does not carry anybody there.

- **What there is:** floors with places, pillars and lamps, straight ramps, one kind of round ramp with two lanes, and stairs with one flight for each floor. A garage has at most 96 edges in all its openings.
- **Its frame:** `at` is a point in Swiss coordinates (LV95), `heading` the direction of the x axis in degrees from east to north, and `height` the ground there in metres above the sea. Depths go down from `height`. The top of a ramp or a stair meets the real ground of the map.
- **Examples:** `viewer/public/models/garages/`. `lugano-piazza-castello.json` is at a real place. Its outline, the middle and the direction of its ramp, its two floors, the places of its stairs and the order of its parking places and pillars are real, but measured roughly, and it has about 40 parking places less than the real one. The way from the ramp to the second floor, the depth of the floors, the lamps, the inside of the stairs and which way they go are invented. `straight.json` is invented.
- **What it does not do yet:** the traffic, the parked cars and the ghosts do not know garages, and the small map shows the streets above. Keep garages at least 1 km from each other: a camera opens the ground only for the nearest one. The ground over a hall must be higher than its ceiling, else it is not drawn. This list of the engine can still change in every version. What people write is the field `garage` of the object standard ([Make a 3D object](../docs/make-an-object.md#an-underground-garage)), and that format stays: the engine makes a `Garage` from it (`viewer/src/object-garage.ts`), but does not load the garages of objects yet.
- **Walls of the map:** those that stand in an opening are gone, for the eye and as obstacles. `noWalls` is a list of areas (rings of corners in the garage's frame) where they are gone, too: a survey can have the wall of the garage itself, deep in the ground, and the map then shows it on the street.
- **Races:** a garage and its `noWalls` are there during a race, too, and can open a shorter way. The build of the map that a time is kept with does not name them, so leave `garages` out where times are compared, or close them for the race (`openGarages`).
- **A model over a garage:** solid parts of an object, the buildings and the walls of the map stop nobody who is in a hall below them. On a ramp, near the street, they still stop the car. Leave the lanes free up to 2.3 m. A model may bring its own low walls around the ramp: they should be at most as high as `parapet`, else they hide the car from the camera.

### Garages of objects

An [extra object](#extra-objects) and an object of a plugin can bring a garage (`garage` of its `object.json`). It needs no option of its own.

- **When it is there:** that of an extra object from the moment that its area is known, that of a plugin's object (always a preview) while its model is drawn: not in a race, and not while the player moves it.
- **Nothing opens or closes around somebody.** It waits while a player or their vehicle is in the garage, or within about 3 m of the place where the ground opens. A parked empty vehicle does not count.
- **A new version** with the same model and another garage shows at once. Two garages in the same place are never open together: the second one waits until the first has gone.
- **Walls of the map** over the openings and in `noWalls` go, also in tiles that are loaded already, and come back when the garage goes.
- **Which are open:** `handle.openGarages()` gives them as `{ id, key? }`. `handle.openGarages(['town-hall'])` lets only these be open from now on, by the id of the object or by its key (`garageKey` in `./tools/object-check`), `[]` none, and `'all'` all again. Use it to have the same garages open for everybody in a race.

## Extra objects

Objects that people made ([the standard](../docs/make-an-object.md): a fountain, a bench, a church) and that the host wants in its game, without a commit to this repository. The host decides which: the game shows what `extraObjects` gives. They are drawn as the landmarks are, by the same code.

```ts
import { startGame, type ExtraObject } from 'your-map-your-rules/engine';

await startGame({
  // a list (all of them at once) …
  extraObjects: myList,
  // … or a function that is asked for the areas around the player
  extraObjects: async ({ minE, minN }, signal) => {
    const res = await fetch(`/objects/${minE}-${minN}.json`, { signal });
    if (res.status === 404) return []; // no file: nothing stands there
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as ExtraObject[];
  },
  // …
});
```

An `ExtraObject` has fields of [`object.json`](../docs/make-an-object.md#objectjson) with the same names and rules, and four more:

| Field | Meaning |
|---|---|
| `kind`, `name`, `size`, `author`, `licence`, `sources`, `collision` | As in `object.json`. Every kind but `vehicle`. Other fields of the file may be there too and are ignored. |
| `place` | `{ map: 'lv95', at, heading, height?, replaces? }`, as in `object.json`, without `clears`. An object with another `map` (`wgs84`) is left out without a note. One with `replaces` and without `height` stands on the finest ground of the map at its middle; until that is loaded, the plain buildings stay. When the server refuses a file of that ground three times (for example 403 or 500), the next coarser ground counts, or without any the plain buildings stay; the file is asked for again after 5 minutes, and at once with Retry. Here an invented object (`real: false`) has one too: the host says where it stands. |
| `reality` | As in `object.json`, for a [made-up or a former building](../docs/make-an-object.md#a-made-up-or-a-former-building). Pass it on: the engine does not look at `real` here, so without `reality` it takes such a building for a real one. Leave the field out when there is none: `null` is refused, as a mistake. A made-up building of your own may also stand on free ground here (without `replaces`); an object for the workshop may not. |
| `garage` | As in `object.json`, for an [underground garage](../docs/make-an-object.md#an-underground-garage). It is checked, and a mistake leaves the object out. It opens and closes with the object, see [Garages of objects](#garages-of-objects). |
| `id` | Of this object at this place. The same model at two places is two entries with two ids. |
| `model` | The address of `model.glb`, relative to the page: http, https or blob, on another origin with CORS. |
| `sha256` | Of `model.glb`, in lowercase hex. |
| `state` | `'normal'` (default) or `'preview'`. |

- **Areas.** The function gets a square of 4 × 4 km on the grid of LV95 (`minE`, `minN`, `maxE`, `maxN`, m; `minE` and `minN` are multiples of 4000), so a host can keep one static file for each. The game asks for a square before the player is near it, and forgets it when the player is far away. What an answer has outside the square is ignored: a host with larger files may answer with a whole one. At most 500 objects in a square count. A square that does not come is tried three times (5 s each); then the game goes on without its objects, until the player comes back.
- **Loading.** The models of the nearest objects are read, as far as the detailed buildings are shown and 600 m more. Together they stay within 100 objects, 600,000 triangles, 300 materials and 40 million pixels of images; what is farther waits. A model has the limits of its kind.
- **The hash.** A model with another SHA-256 is refused. The model of a normal object is kept in the browser under its hash (as the files of a published map) and never asked for again, whatever its address: a changed model needs a new hash. To take an object out, take its entry out of your list: a model that no entry names is not read from there. A preview is not kept.
- **What is solid** is in the list, never in the model, as for the [landmarks](#landmarks): `collision` for an object on free ground (`box` is a box of its `size`), the plain buildings for one that `replaces` them. All shapes of the standard count, also a `ramp`, on which people walk up and which stops vehicles. Vehicles wait for the lists around them, so an object is solid before one can reach it. Up to 400 m away the shapes are drawn in grey while a model is not there. **The race build does not know these objects.** Give the same list to all players of a race, and look at the races near a solid object when you add, move or remove it: old times were driven without it. An object with `collision: 'none'` changes no race.
- **Previews** are for objects that nobody has reviewed. They stop nobody (a building that one replaces stays solid), the screen says "Preview" with the name of the nearest one while one is drawn, and from the start line to the finish of a run they are gone and the plain buildings are back. So a time and a ghost are the same with and without them. The mark is not drawn in a VR headset.
- **Two for one building:** a preview is drawn before a landmark, a landmark before a normal extra object, and that before one whose outside is made up or gone (`reality`). This counts among the models that are loaded: until the real one is there, or when it cannot be loaded, the made-up one can be seen, always with its mark in `realityToShow`. At the same distance the one that comes first here is loaded first. On free ground both are drawn. An id that is taken, also by a landmark, is left out: give a preview of a new version an id of its own. An object that a plugin shows can take the place of one ([`insteadOf`](#objects-of-a-plugin)), and with `hidesBuildings` it takes the place of the buildings among them that are [mostly under it](#objects-of-a-plugin).
- **Credits.** The page "Credits" of the menu names the objects that are drawn now with author and licence, and the works in `sources`. A made-up or a former building is named so there, with its note. To say it near the building too, use `realityToShow(entry)` (below). For a list of your own, `handle.shownExtraObjects()` gives the entries that are drawn now, the nearest first. Show the names as text, never as HTML.
- **Nothing is trusted.** Each entry and each model is checked by the rules of the standard before it is used; a model with a link to another file is refused. What is not good is left out with one note in the console and not asked for again. No failure stops the game.
- They do not clear their place: trees, parked cars and roads of the map stay, and routes do not go around them. An object with [`place.clears`](../docs/make-an-object.md#what-is-gone) is left out: it would take buildings away for good, also from under a race. That is for the [landmarks](#landmarks) that come with the game or that you serve yourself. On a map with a projection of its own nothing is asked for.

`examples/custom-host` shows a normal object and a preview from a list. For objects of the player's own see [Try an object](#try-an-object).

## Placed objects

Pass `placedObjects: { store }` to `startGame` to show the objects that the player placed (collection `objects`, [format](README.md#place-objects)). `store` is a `UserStore`, usually the same one as `userStore`; its `get` and `put` are used, and `list` when it has one (then the document is read only when `list('objects')` names it). With `put` the map's "Edit map" menu has the entry "Place objects". With only a `get` the objects are shown and cannot be changed: there is no entry then.

- One document holds all objects of a player: `lv95` for the Swiss maps, one more for each map with a projection of its own.
- Your backend checks a document with `validateDoc('objects', id, doc)` and then compares it with the stored one: `assertReplaces(stored, doc)` throws when it was made from another revision (both from `./user-data`). Do this in the same transaction as the write and answer 409. Without it two tabs that save at the same moment can overwrite each other; the engine itself only looks right before it saves.
- A save that fails is tried again (after 5 s, 15 s, then every minute, and on the browser's `online` event), so a `put` may come again with a new `revision` and the same `replaces`. The engine tells the player in a small message over the game (class `save-problem`) until it is saved.
- Keep what the check lets through, also kinds and types you do not know.
- **Without saving:** a host that keeps nothing passes `placedObjects: { store: new MemoryUserStore() }`. The tool works in full, and everything is gone with the page. `examples/custom-host` does so.
- Since lines were added, an item can also have the kind `line` (type `PlacedLine`): a fence, or a row of benches. The version is still 1: a server and an engine from before take such a document, keep the lines and do not draw them.
- Placed objects are never obstacles, and races hide them.

## Objects made by others

A host that takes 3D objects from people (an upload, a page that tests a zip) uses the project's own check: `import { checkZip } from 'your-map-your-rules/tools/object-check'`. It has no Node imports and no three.js, so it runs in a page, in a worker and on a server. The standard is [docs/make-an-object.md](../docs/make-an-object.md).

- `checkZip(bytes)` and `checkFiles(files, folder?)` return `{ problems, notes, object?, model?, files? }`. An object is good only when `problems` is empty; `object` (its `object.json`) and `files` are there only then. Use those `files`, never your own unpacking of the zip: another program may read a manipulated zip in another way.
- On a server or in a build, `checkPath(path)` of `your-map-your-rules/tools/object-check-folder` checks a folder or a zip on the disk and resolves with the same report. It refuses links and looks at the number and size of the files before it reads them, and throws when there is nothing that it can check. It uses `node:fs`: never import it in a page.
- Each problem has a `rule` (an id that stays), `where`, `problem` and `fix`. The texts are English; translate by `rule`.
- Everything in it is a stranger's: show names as text, never as HTML. Never run or show what is in `source/`.
- The check reads bytes, sizes and counts. It does not decode images, and it cannot see brands, faces or private homes (`LOOK_YOURSELF`): a person looks at each object.
- `KINDS`, `LICENCES` and `PACKAGE_LIMITS` are the values of the standard, for your own texts.
- **Places.** `placeAt(latitude, longitude)` gives `{ map, at }` as the standard writes it: `lv95` inside the rectangle `LV95`, else `wgs84` with `[longitude, latitude]`. `mapFor(latitude, longitude)` gives only the system. Both give `undefined` for numbers that are no degrees (`WGS84`). `metresBetween(map, a, b)` is the distance of two places near each other.
- **Made up or gone.** `realityToShow(object)` says what to show next to the name of a building: `{ outside, inside?, note? }` with the words `real`, `made-up` and `former`, or `undefined` when there is nothing to say. It takes an `ObjectFile`, an `ExtraObject` and what `updateObjects` gives (`object`). Translate the words; the note is a stranger's text in one language, so show it as text. A `WorkCredit` of your own can have `reality` too. The problems of the field have the rule `reality`.
- **OpenStreetMap.** A source with `"use": "measure"` can have the licence `ODbL-1.0`; it is for no part of a model. The credits then name it (`isNamedMeasure(source)`). All objects that were measured with it: `objects.filter(({ sources }) => sources.some(({ licence }) => licence === 'ODbL-1.0'))`.
- **Non-commercial models.** The check also accepts models that may not earn money (CC BY-NC, CC BY-NC-SA). `LICENCES[object.licence].nonCommercial` marks them, and a model from such a source always has such a licence. A host that earns money leaves them out with one line. For extra objects: `objects.filter(({ licence }) => !LICENCES[licence]?.nonCommercial)`. For what `updateObjects` gives, the licence is in the object: `objects.filter(({ object }) => !LICENCES[object.licence]?.nonCommercial)`.
- **Garages.** An object can have an underground garage (`object.garage`, limits in `GARAGE_LIMITS`). `garageKey(object)` gives its key, a SHA-256 of its numbers with the place and the height of the object, the same in a page and on a server. The name, the model, the colours and `collision` do not change it, so it says whether another version of the object has the same garage. The check refuses solid parts of the object in the garage. The game does not show these garages yet, and an engine from before leaves the field out: its check only notes it, and `updateObjects` does not store it. After an update of the engine, the next `updateObjects` brings it.
- To show such objects in the map: [Extra objects](#extra-objects).
- To get objects that people made and the workshop approved, `your-map-your-rules/tools/workshop` downloads them into a folder on your server ([tools/workshop/README.md](../tools/workshop/README.md)). `updateObjects` also takes out what the workshop has withdrawn. A host that reads releases with `openRelease` and `verified` itself must call `listWithdrawn` before every release, and leave out each object whose model is on that list ([Withdrawn objects](../tools/workshop/README.md#withdrawn-objects)).
