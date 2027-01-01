# Swiss Drive Auto — instructions for coding agents

The project was called "Your Map, Your Rules" (ymyr) until December 2026. The package is still named `your-map-your-rules`.

These rules apply to any coding agent (and any human) working in this repository.

Also follow [`CONTRIBUTING.md`](CONTRIBUTING.md): the licences of contributions, what every contributor confirms, and the workflow. Where the two files differ, ask the owner.

## 1. Keep the repository generic: no personal information (hard rule)

This is an open-source project that anyone can clone to build their own house and map. Nothing that identifies a real person or a real private home may be committed.

Never commit:

- Names, e-mail addresses, phone numbers or postal addresses of the owner or any private person.
- Where the owner or any private person lives, as a fact about that person.
- Coordinates, EGID, parcel number or footprint of a specific private house.
- Floor plans, measurements, photos, Sweet Home 3D files, house packages or models of a real house.

This covers code, documentation, tests, fixtures, sample data, comments, file names, branch names and commit messages. The names of public datasets are fine. The one exception is a contributor's own commit author (see `CONTRIBUTING.md`): the identity they choose to publish, ideally with a no-reply e-mail address.

**Public places are welcome, with their exact name and coordinates: a church, a square, a street, a station, a lido, also in the town where a contributor lives.** This is for issues, code, documentation, tests and commit messages. Nobody has to say that they live there, and a coding agent never writes where a person lives.

How to work with personal data instead:

- Personal inputs live in `data/personal/`, which is git-ignored (as is all of `data/`). Read them in place; never copy them into a tracked path.
- Tools take the site (area of interest, house anchor, EGID) from `data/personal/site.json` or from command-line arguments. Never hard-code the site of a private house.
- Tests, examples and documentation use a fictional sample house, never the real one.
- Before every commit, read `git diff --cached` and check it for personal information.
- Send external services only what the task needs (a bounding box to download tiles is fine; a name or address is not).

If personal information is found in the history, stop and tell the owner; do not try to rewrite history unasked.

## 2. Repository layout

| Path | Tracked | Contents |
|---|---|---|
| `docs/` | yes | `VISION.md` (where the project is going), `manual-tests.md` (the tests that a person does by hand), `build-your-house.md` (the guide from a Sweet Home 3D file to walking through the house; its pictures are in `images/`), `house-schema.md`, `photos-for-the-map.md` (how to take photos that help), `make-an-object.md` (the standard for 3D objects made by others) with `make-a-vehicle.md` (what a car or a motorbike needs), `street-level-data.md` (what Swiss maps lack beside the streets, and what OpenStreetMap can add) and `cadastral-survey.md` (design: how the cadastral survey gets into the Swiss maps). Formats and tools are described in the README next to their code. |
| `tools/house/` | yes | House tools (`import-sh3d`, `validate`, `build`) and the house JSON Schemas. See `docs/house-schema.md`. |
| `tools/map/` | yes | Map build: world packages (terrain, aerial imagery, buildings, roads, map, addresses) for an area or a canton from the swisstopo data. See `tools/map/README.md`. |
| `tools/blocks/` | yes | Download data, build and publish map blocks. See `tools/blocks/README.md`. |
| `tools/survey/` | yes | Cadastral survey: downloads the canton files and cuts them into one file per block (commands of `tools/blocks/`). See `tools/blocks/README.md`. |
| `tools/osm-additions/` | yes | Crossings, street lamps, traffic lights, benches, fountains, bus stops, speed tables, sports pitches, running tracks, car parks, parks, playgrounds and airports of OpenStreetMap for the Swiss maps: matches them with the roads and cuts them into one file per block (`osm-cut` of `tools/blocks/`). See `tools/map/README.md`. |
| `tools/object/` | yes | The check of 3D objects that people make for the map, and a page that shows one (`check`, `show`); the scripts that make the vehicles (`vehicles/`) and the landmarks (`landmarks/`) of the game. See `docs/make-an-object.md`. |
| `tools/workshop/` | yes | Downloads the objects of a list file from a release of the workshop, checks them and keeps them in a folder. See `tools/workshop/README.md`. |
| `tools/setup/` | yes | Set up a fresh clone by downloading swisstopo data and building a world package for a canton or area. |
| `tools/play/` | yes | `npm run play`: starts the viewer in a map built on this computer, by its name. |
| `tools/textures/` | yes | Scripts that make the pictures of `viewer/public/textures/` (streets, walls, roofs and leaves close up, the sky) from free photographs. |
| `tools/benchmark/` | yes | `npm run benchmark`: runs the game's benchmark headless on the graphics card and prints or compares frame reports. See `viewer/README.md`, "Measuring the frame rate". |
| `tools/storage/` | yes | Object storage adapter (S3-compatible and local folder) and its live check. See `tools/storage/README.md`. |
| `viewer/` | yes | Web viewer (three.js, WebXR, Vite) for the house and map packages. See `viewer/README.md`. |
| `examples/sample-house/` | yes | Fictional sample house; the only house tests and docs may use. |
| `examples/objects/` | yes | Example of a 3D object that follows the standard. |
| `examples/custom-host/` | yes | A second app on the engine's public API (`viewer/ENGINE.md`); the template for other hosts. |
| `data/personal/` | no | The owner's private inputs: house files, measurements, photos, `site.json`. |
| `data/swisstopo/` | no | Downloaded swisstopo geodata. |
| `data/world/` | no | Built world package (large area, tiles loaded by distance). |
| `data/village/` | no | Older checkouts only: the single-square package of earlier versions, which is no longer read. Leave it (§4). |
| `.worktrees/` | no | Git worktrees for parallel work. |

## 3. Working rules

- Record decisions on the GitHub issue they belong to. When a change affects a format or a tool, update the README next to its code in the same change; for the engine API, `viewer/ENGINE.md` and `CHANGELOG.md`. When the direction of the project changes, update `docs/VISION.md`.
- Tools do the real work. House models are built and edited through the project's command-line tools and the documented house schema, not by hand-editing 3D files.
- Coordinates are LV95 (EPSG:2056) with LN02 heights, in metres. The world frame is described in `tools/map/README.md` ("Frame").
- Google Street View and Google Photorealistic 3D Tiles are not a data source: no download, no automatic measuring or tracing, no Google image or texture in the repository or in a map.
  - Exception, decided by the owner: the owner may share single screenshots, also from Street View, to show what a place looks like (what stands there, how a facade looks). Look at them, improve the map with our own models and textures, and do not raise the licence again. Keep the screenshots in a git-ignored folder under `data/`. For a special wall or surface, make a texture of the same type and colour (procedural, a recoloured open texture, or the owner's own photo). An object goes to OpenStreetMap only when the owner confirms from their own knowledge that it stands there today; place it from an allowed aerial image, and name the sources that were really used.

### 3D models and textures: reuse first

The owner wants to reuse what exists and to change it freely. Do not invent the wheel again, and do not raise licence doubts about the cases that this section allows.

- **Search first.** Before you design or generate a 3D model or texture (furniture, street furniture, vehicles, animals, plants, landmarks), look for a free one. Start with `docs/open-3d-models.md` when it exists, then [Poly Haven](https://polyhaven.com), [ambientCG](https://ambientcg.com) (textures), [Kenney](https://kenney.nl), [Poly Pizza](https://poly.pizza) and the [3D Model Repository](https://3dmr.eu) of OpenStreetMap (landmarks). Say what you found and suggest to reuse, to change or to build. Simple shapes (a post, a kerb) need no search.
- **Open licence: take it, change it, ship it.** This needs no question to the owner. You may cut, simplify, recolour, combine and rebuild the files into our own version.

| Licence of the model or texture | What to do |
|---|---|
| CC0, public domain | Use and change it freely |
| CC BY, MIT, BSD, Apache 2.0 | Use and change it freely, credit in `CREDITS.md`, keep the licence notice |
| CC BY-SA, Free Art License | Use and change it freely, credit in `CREDITS.md`. Our changed version keeps the same licence, so keep it as its own file and do not merge it with files under other licences |

- **Any other licence: take inspiration, build our own.** This covers non-commercial (NC), no-derivatives (ND), no licence at all, and commercial games. Look at the work, learn what makes it good, and make our own version of the same thing, as similar in idea and as good as you like. This also needs no question. Start from the real object, open data or an open model, not from the files of that work: a changed copy of its files keeps its licence, so do not commit one.
- **Or ask the author.** When such a work would save much time, offer to draft a request for permission or for an open licence. With a written yes, use it like an open one. Keep drafts in `data/plans/`.
- **Give the credit in [`CREDITS.md`](CREDITS.md).** Add each model, texture, sound or other file from others there in the same change: title, author, link, licence, files and changes. This is where we give every attribution that a licence asks for, so do not ask where it goes. MIT, BSD and Apache works also need their copyright and licence text in a file next to them. Read the licence on the page of the work itself: one site can hold several. When you remove a file, remove its line.
- **Make it fit the game:** real size in metres, few triangles, small textures, the look of the objects around it.

### Objects from the community: the workshop

- [sda-workshop](https://github.com/SwissDriveAuto/sda-workshop) is the place where people will share, review and improve 3D objects. It is in planning. The site, the objects of the community, their review and the prompts for chat AIs belong there.
- This repository keeps what every host needs: the object standard, the check that decides if a file is valid, and the engine option that shows extra objects. Change them here first, never as a copy in the workshop.
- Objects that ship with the engine itself stay here, with their credit in `CREDITS.md`.

### Photos by the person you work for

- When a place, a facade or a texture has no good open source, suggest that the person takes photos, where it is worth the walk. Give a short shot list: the place, what to take, from where and at which angle. The how-to is [`docs/photos-for-the-map.md`](docs/photos-for-the-map.md).
- Everyone has a phone or a camera. The first time that more would help, ask once if the person has a drone, a 360° camera or an action camera, and keep the answer in your own memory, never in the repository. Do not suggest a device that the person does not have.
- Photos stay in `data/personal/photos/` and are never committed (§1). A texture cut from the person's own photo of a public place may be, without metadata.

### Give back to OpenStreetMap

- We use OpenStreetMap data, so we give improvements back. When you find or add something real that OpenStreetMap lacks or has wrong (a bench, a speed table, a chicane, a missing crossing), tell the person you work for and offer to prepare the edit: the place, the tags and the source.
- Only what stands there today goes to OpenStreetMap, and only when a person knows it from the place or sees it in a source that OpenStreetMap allows. Never send invented objects, guesses of the build (for example guessed street lamps), temporary things, or anything from Google.
- A person checks each edit and uploads it with their own OpenStreetMap account. Never upload, and never create map notes, on your own: OpenStreetMap needs a discussion with its community before any [automated edit](https://wiki.openstreetmap.org/wiki/Automated_Edits_code_of_conduct) or [import](https://wiki.openstreetmap.org/wiki/Import/Guidelines).
- An edit shows its place and its author in public. Prepare none for the owner's home or its surroundings unless the owner asks for it, and keep the prepared files out of git (§1).

### Texts and languages

- The game speaks every language in `LOCALES` (`viewer/src/i18n.ts`). Never hard-code a player-visible text, in English or any other language: add a key to the English catalog (`viewer/src/i18n/en/<namespace>.ts`) and the translated key to **every** other language in the same change, using the terms of `viewer/src/i18n/GLOSSARY.md`. `catalogs.test.ts` fails when a language misses a key or a placeholder.
- Write whole sentences with placeholders and plural forms, never sentences glued from pieces. The rules are in `viewer/src/i18n/README.md`, which also says how to add a language.
- Console and log messages, developer errors, units, place names and data credits stay as they are.

### User interface

- Keep buttons to a minimum: no button for what a key, a click on the item itself or an existing button already does. When you fix or change a part of the UI, apply these rules to it.
- Every panel, dialog or box has a **title row**: its title on the left and, when it can be closed, a **×** on the right of the same line (the panel's top right), with a tooltip and `aria-label` saying what it closes (`titleRow` and `closeButton` in `viewer/src/ui-buttons.ts`). Never a "Close" or "Hide" text button, and no second × further down.
- **Actions** on an item (start, route, duplicate, edit, delete, …) are small **icon buttons** on the **right** of the item's row (`iconButton`, icons in `ICONS`), each with a tooltip and `aria-label` naming the action; a dangerous one (delete) asks once more in words. Text buttons stay for the few main commands of a panel.
- **Escape** closes the topmost open dialog or box first (an editor, a picked item's box), and only then what is under it (for example the map).
- Shortcuts named by a letter (Ctrl+Z, Ctrl+S) follow the letter of the player's keyboard layout (`shortcutLetter` in `viewer/src/race-editor.ts`; QWERTZ swaps Z and Y); game controls (WASD and the like) keep the key's position.

### Test in the viewer

- Test with the person's own saved races, but never on their files. The viewer saves races, drafts, best times, removals, road styles and placed objects in the user folder: the `USER_DIR` that the person normally uses, or `data/user` when they set none. A `data/` link in a worktree leads to the real one.
- Before you start the viewer for a test, or give someone a command to test with, copy the whole user folder to a new name, mark the time of the copy, and start the viewer on the copy and on another port:

  ```sh
  cp -aL <user folder> data/user-test-<task> && touch data/user-test-<task>/copied-at
  USER_DIR=data/user-test-<task> MAP_DIR=<map> npm run viewer:dev -- --port 5180
  ```

  `-L` copies the real files when the folder is, or contains, a link. Without a user folder there is nothing to copy; set `USER_DIR` anyway.
- Use a name that does not exist yet: earlier copies stay (§4). Check that the copy has as many races as the original.
- Settings are saved in the browser, for each address, not in the user folder. The other port keeps the test away from the person's own ones, but it also starts without them. Road styles are in the user folder (`roads/`). Styles that an earlier version kept in the browser are copied into the user folder only when the viewer runs at the address where they were made, so a test on another port does not show those that were not copied yet.
- Tell the person that what they save in the test stays in the copy until they ask to have it copied back.
- Before you clean up after the test, list the files that changed since the copy, on both sides: `find -L <folder> -type f -cnewer data/user-test-<task>/copied-at`, once for the copy and once for the original. When the copy has new or changed things (races, drafts, removals, road styles, placed objects, best times), list them by name and ask which ones to copy back to the original user folder, and whether the copy can go.
- Copy back only what the person chose. Some files hold many things: all removed trees are in `removals/trees.json`, all road styles of the Swiss maps in `roads/lv95.json`, all placed objects in `objects/lv95.json`, and all players' times for a race are in one file in `results/`. When the person chose only some of them, or the original changed too, add the chosen entries to the original file instead of replacing it. When both sides changed the same thing, ask which one to keep. Delete the copy only after a yes (§4).

### Manual tests

- [`docs/manual-tests.md`](docs/manual-tests.md) has all tests that need a person. When a change is something a person must see, hear, feel or judge, add a test there or change one in the same change, and name the numbers of the tests to do in the pull request and in your final report. When it changes nothing for a person, say "no manual test".
- Write there only what a script cannot test. Follow the rules at the end of the guide: numbers never change, at most three short steps, no place names, no results.

### Other hosts

- Other apps, including hosted clients, depend on this engine and its tools. Put shared fixes and features in the engine so every host benefits. Expose host choices through public options or hooks (`viewer/ENGINE.md`). Keep private client names and client-specific logic out of this repository.
- Check compatibility when changing package exports, engine behaviour or published map formats. For engine API changes, update `viewer/ENGINE.md` and follow the versioning rules in `CHANGELOG.md`. Include migration steps for breaking changes.

### Plan work as GitHub issues

- Work is planned on GitHub: the [project board](https://github.com/orgs/SwissDriveAuto/projects/1), the [milestones](https://github.com/SwissDriveAuto/swiss-drive-auto/milestones), and epics as parent issues with tasks as sub-issues (see `CONTRIBUTING.md`).
- Start from the plan. When someone asks what they can work on, what is planned, or how to help, list the open milestones and the tasks that are not blocked (the board view "Ready to start", or `gh issue list`) and suggest those first. Say which milestone each task belongs to.
- Before you propose or start a feature or fix, search the open and closed issues for it (`gh issue list --search "<words>" --state all`). If an issue exists, work from it, or suggest a comment on it; do not draft a duplicate. Tell the person when the feature is already built.
- Before you start a new feature or a larger fix, make sure a task issue exists for it. If none exists, write one first, using the task template (`.github/ISSUE_TEMPLATE/task.md`): Simplified Technical English, with Today, Steps, Done when, Needs, the suggested model, effort, Codex review and token estimate, and Agent notes for the agent that picks it up.
- A coding agent drafts the issue and asks the owner (or the person it works for) before it posts anything to GitHub. The same applies when someone asks to note ideas or plan work for later: suggest issues, and post them only after a yes.
- Issues are public: the rules of §1 apply to them too.
- When you start a task (for example when asked to "implement #42"), first assign it to the person you work for and set its Status on the board to "In progress" (`gh issue edit <n> --add-assignee @me`, `gh project item-edit`). If you have no write access to the repository or the board, write a comment on the issue instead: say that you are working on it, so nobody starts it twice. Never start a task that is already in progress or assigned to someone else; ask first.
- One task per pull request; see `CONTRIBUTING.md` for how to split a large task. The pull request says `Closes #<n>`.

## 4. Never delete data

Everything under `data/` is the owner's private input or a long download. It is not in git, so nothing can restore it.

- Never delete, move, rename or overwrite anything under `data/` (including `data/personal/`, `data/swisstopo/` and built packages), or the folders these links point to, unless the owner asks for it in that conversation.
- This includes the `data/` links themselves in any checkout or worktree. Leave them in place when you finish; `data/` is git-ignored.
- Write new output next to the old one (a new folder or file name) and let the owner decide when the old one goes. Tools may add files to `data/swisstopo/` and replace a built package only through their own documented commands.
- Be careful with `rm -r` near a link: a trailing slash follows the link and deletes the real contents.

## 5. Commits

- Use Conventional Commits with an all-lowercase subject: `type(scope): short subject`. Types: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`. The scope is optional (`house`, `map`, `viewer`, `tools`).
- For a non-trivial commit, add a blank line and a body. Use a `-` bullet list when there are several points.
- If a coding agent wrote the change, end the message with that agent's `Co-Authored-By:` line.
- Commit often and keep each commit to one topic. Stage only the files you changed. Never push unless the owner asks.
- **While you build or fix, run only the tests that matter:** the unit tests of the files that you change (`node --test <file>`), and for the viewer the browser tests of the feature and of what it can affect (`npm run test:browser -- <name>.spec.ts`).
- **When it is ready to merge, once:** `npm run check`, and for a change of the viewer or of the map package format `npm run test:browser:changed` (the areas that the branch touches, and a small core; `viewer/README.md`, "Only the tests of a change"). The pull request says which areas ran.
- **After a failed run, repeat only the failed tests.** After a fix, test only what changed since the last tested commit (`npm run test:browser:changed -- --base <commit>`), not the whole branch again.
- **Never run all tests twice for the same commit.** All browser tests (`npm run test:browser`) run only before a large release and once a day on `main` when it changed; a failure of the daily run is fixed before new work is merged. When the script chooses all tests for a shared file, or you think that all are needed, first say why and how many minutes it takes.
- A **small release** needs only `npm run check`, the core and the tests of the touched areas before it goes online; all browser tests run afterwards. What is small and what never is: `CONTRIBUTING.md`, "Small and large releases".
- Merge a pull request with a merge commit (`gh pr merge <n> --merge`), never with squash or rebase, so the commits of the branch stay in the history. Merge a local branch into `main` the same way (`git merge --no-ff`). After a merge on GitHub, `git pull` the merge commit before you add commits to `main`.
- Do not use `git stash`, `reset`, `checkout --`, `restore` or `clean` while another agent may be working in the same checkout. Parallel work goes in a git worktree.
- A change that completes a task closes its issue (`Closes #<n>` in the pull request).

Example:

```text
feat(viewer): gamepad support for driving

- analogue throttle and steering through the browser gamepad api
- pad layout shown in the on-screen help
```
