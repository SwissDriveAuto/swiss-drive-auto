# Contributing

Thank you for helping. Please read `AGENTS.md` first: it holds the rules for people and coding agents alike, above all that **no personal information is ever committed**.

## Licences of your contribution

- **Code and documentation** you contribute are released under the [MIT licence](LICENSE).
- **Map data** you contribute (improvements to buildings, roads, places, addresses beyond the swisstopo base) is released under the ODbL, with its contents under the DbCL, as described in [LICENSE-DATA.md](LICENSE-DATA.md).
- **Models, textures and sounds from others** keep their own open licence. Which ones fit is in `AGENTS.md` ("3D models and textures: reuse first"). Add each one to [CREDITS.md](CREDITS.md).

## What you confirm

By contributing, you confirm that:

- the work is your own, or comes from a source whose licence allows this use (for example swisstopo open data with the credit, or OpenStreetMap data under its ODbL with the credit);
- you did not use Google Street View, Google Photorealistic 3D Tiles or any other source whose terms forbid it;
- the contribution contains no data about a private house or person: no floor plans, measurements, photos, names, addresses or coordinates of a private home;
- you have the right to license it as stated above.

## Your name in commits

Each commit carries the name and e-mail of your git configuration as its author. That is your own public contributor identity, which you choose; it is the one exception to the "no names or e-mail addresses" rule in `AGENTS.md`, and it covers only you, never anyone else. To keep your private address out of the history, set the name you want to be known by and your GitHub no-reply address (`git config user.email <id>+<user>@users.noreply.github.com`, shown in your GitHub e-mail settings) before you commit.

No `Signed-off-by` line is needed.

## Improve the map

You can improve the map directly inside the viewer using its built-in tools and designers:

- **Road styles** (see [Road styles](viewer/README.md#road-styles)): change the surface and the markings of a stretch of road, from the map.
- **Place objects** (see [Objects](viewer/README.md#objects)): place a football pitch on the map, from the map.
- **Removals** (see "Removing buildings and trees" in [Races](viewer/README.md#races)): while you edit a race, take out a building or a tree that is not there in reality. [Settings](viewer/README.md#settings) → Removed objects lists them and restores them.
- **Races** (see [Races](viewer/README.md#races)): create, edit, and save sprint or circuit courses, checkpoints, and ramps.

3D objects (a fountain, a bench, a landmark) get their own place: the [workshop](https://github.com/SwissDriveAuto/sda-workshop), where people will share and review them. It is in planning; its tasks are open for everybody. How an object must be made, and how to check it: [Make a 3D object for the map](docs/make-an-object.md).

You can also help with photos of real places: see [Photos for the map](docs/photos-for-the-map.md).

### Where edits are saved

- Races, removals and placed objects are JSON files in the user folder, `USER_DIR` (default `data/user`, git-ignored): `races/<id>.json`, `removals/buildings.json`, `removals/trees.json` and `objects/lv95.json` (see "Storage" in [Races](viewer/README.md#races)).
- Road styles are a JSON file there too: `roads/lv95.json` for all Swiss maps, `roads/local-….json` for a map of another country (see [Road styles](viewer/README.md#road-styles)). Styles that an earlier version saved in your browser are copied into the file when you start the viewer; they stay in the browser too.

### Exporting and sending your edits

To send races, removals, road styles or placed objects, attach the JSON files to an issue. Export and import of contributions, which will replace these steps, is planned in [#29](https://github.com/SwissDriveAuto/swiss-drive-auto/issues/29).

All map-data improvements you contribute are licensed under the **ODbL** (with contents under the DbCL), as described in [LICENSE-DATA.md](LICENSE-DATA.md).

### What not to add

- No private houses or personal data: no floor plans, measurements, photos, names, addresses, or coordinates of a private home.
- No identifiable people or private property details.
- Nothing derived from Google Street View, Google Photorealistic 3D Tiles, or any other source whose terms forbid ODbL / open reuse.

## Find a task

- The work is planned on the [project board](https://github.com/orgs/SwissDriveAuto/projects/1) and in the [milestones](https://github.com/SwissDriveAuto/swiss-drive-auto/milestones). A milestone is an outcome you can try. An epic is a parent issue; its sub-issues are the tasks.
- Pick a task that is not blocked: GitHub shows "Blocked by" on an issue until the issues it needs are closed. The board view "Ready to start" lists the free ones.
- Assign the task to yourself when you start, not before, and set its Status on the board to "In progress". An assigned task means "someone is working on it". If GitHub does not let you assign it (no write access), write a comment on the issue that you are working on it; a maintainer then assigns it to you. If you stop, unassign yourself (or say so in a comment) and leave a short note on what is done.
- Each task ends with a suggested model, effort and token estimate for a coding agent, and with "Agent notes". These are hints, not rules.
- Token estimates count **new tokens**: what the agent reads for the first time, plus what it writes. A tool such as [ccusage](https://github.com/ccusage/ccusage) shows a much higher total, because it also counts the conversation that the agent reads again at each step (cache reads). These tokens are cheap. In sessions measured in December 2026 with Claude Opus 5.6, the total was about 13 to 31 times the new tokens, and 100k new tokens cost about $1.20 to $1.70. A Codex review is not included. Older issues say only "tokens"; they mean new tokens.
- Have an idea that is not planned yet? Start a thread in [Discussions](https://github.com/SwissDriveAuto/swiss-drive-auto/discussions) (category Ideas). Found a bug, or want to do a feature? Open an issue first, so it can be planned before you write code. For planned work, use the "Task" template: Simplified Technical English (short sentences, one instruction each), with Today, Steps, Done when, Needs, the suggested model, effort and token estimate, and Agent notes.

## Pull requests

- **One task per pull request.** A pull request contains one feature or one fix, never two tasks. A large task may take several pull requests.
- **Every merged pull request leaves `main` complete and working.** Split a task only where each part stands on its own.
  - Fine: a shared library with its tests, not used yet. Nothing changes for the player, and the next pull request uses it.
  - Fine: a new map layer written by the build tools first, then drawn by the viewer in a second pull request.
  - Fine: a feature behind a setting that is off by default, when the setting and its texts are complete.
  - Not fine: a button or a setting that does nothing yet, a panel with unwired controls, a menu entry that leads nowhere.
  - Not fine: a half-done change that breaks a test, a build, an existing map package or a saved race.
- Link the task in the description: `Closes #12` for the pull request that finishes the task, `Part of #12` for an earlier part.
- Say in the description what changed, how you tested it (commands, and for visible changes a screenshot or a short clip) and what is left for a later pull request.
- A change that a person must see, hear or judge adds a test to the [guide for manual tests](docs/manual-tests.md), or changes one. The description names the numbers of the tests to do, for example "Manual tests: D3, N8", or says "no manual test". Test results go into the issue or the pull request, not into the guide.
- Only the owner merges into `main`. Pull requests are merged with a merge commit, so your commits stay in the history.

## Workflow

- Conventional Commits with an all-lowercase subject: `type(scope): short subject`.
- `npm run check` must pass.
- `npm run test:browser:changed` must pass when you change the viewer (`viewer/`) or the format of a map package. It runs the browser tests of the areas that your branch touches, and a small core; when it is not sure, it runs all of them ([Only the tests of a change](viewer/README.md#only-the-tests-of-a-change)). Say in the pull request which areas ran. It plays the game in a browser, which you install once with `npx playwright install --only-shell chromium` (see [Browser tests](viewer/README.md#browser-tests)). `npm run check` does not start a browser. When a script can test what you add, add a test there.
- One topic per commit; do not push to `main` directly (GitHub refuses it).

## Small and large releases

A **small release** needs only `npm run check`, the core and the tests of the touched areas (`npm run test:browser:changed`) before it goes online. All browser tests run afterwards, also when it is online already.

- **Small:** texts, translations, colours, pictures, links, the order or look of a panel, a default setting, a small fix in one area.
- **Never small:** sign-in and accounts, the database, saving and loading, race times and leaderboards, physics and collisions, the map format, a new version of a dependency.
- The pull request says "small release" and why. When it is not clear, it is a large one, and all browser tests run before it.
- When a small change is in a file that runs all tests (a colour in a style sheet, a default setting), name the areas yourself with `--areas` and say so in the pull request.
- The version before stays ready. When the later run finds a real fault, go back to that version or fix it at once, and tell the owner.
