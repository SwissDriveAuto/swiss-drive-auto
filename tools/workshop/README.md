# Workshop objects (`tools/workshop`)

Downloads 3D objects of the [workshop](https://github.com/SwissDriveAuto/sda-workshop) into a folder, checks them, and reads them there without a connection. It is a library for the game's server and for other hosts, with a small command for the terminal. The local app shows them in the game: page "Workshop objects" of the settings ([viewer/README.md](../../viewer/README.md#workshop-objects)).

```sh
export WORKSHOP_URL=https://…                                     # or in .env; there is no default
npm run workshop -- update <folder>                               # all objects of the newest release; again: only what changed
npm run workshop -- update <folder> --list my-list.json           # only the objects of a list file
npm run workshop -- update <folder> --release <id>                # stay on a release, or go back to it
npm run workshop -- show <folder>                                 # what is there; needs no connection
npm run workshop -- credits <folder>                              # their credits, as text
npm run workshop -- remove <folder>                               # remove them again
```

`WORKSHOP_URL` (or `--from <address>`) is the address where `releases.json` is. It must start with `https://`; `http://` is allowed only for this computer. Nothing else decides where a file comes from: no list and no release can name an address, and redirects are not followed. No key, no cookie and nothing about the player is sent.

## The list file

```json
{ "format": "ymyr-object-list", "version": 1, "objects": ["park-bench"], "countries": ["ch"], "kinds": ["fountain"] }
```

- An object is taken when one of the three names it. Leave out what you do not need. `"objects": "all"` takes everything and stands alone.
- `countries` has two small letters each. Only a real object with a place has a country.
- At most 1 MB, and 10,000 entries for each field. Any other field, and any address, is an error.
- An id that the release does not have is only a note.

## The release

The workshop describes the format in its README ("Object releases"). The readers here are strict: `releases.json` names the releases, `releases/<id>.json` is the index of one (its id is the SHA-256 of the index), and every other file is `files/<aa>/<sha256>.<ext>`.

## What an update does

1. It reads `withdrawn.json`, the list of the models that the workshop has withdrawn, also when a release is named by its whole id. It deletes the own copies of these models at once (see [Withdrawn objects](#withdrawn-objects)).
2. It reads the list of the releases, the index and the places, and compares them with the folder. When a release is named by its whole id, it does not need the list of the releases.
3. It checks the fields of each object, and the size that the index gives. A bad object is not downloaded.
4. It downloads the files that are missing, four at a time, and compares the size (while it reads) and the SHA-256. A file gets its name only when it is complete and right.
5. It checks every object with the [object standard](../../docs/make-an-object.md) (`tools/object`), also those that were there before.
6. It replaces `objects.json` in one step. Only then it deletes the files that no object needs any more.

| What goes wrong | What happens |
|---|---|
| A file of an object is missing, too large or has another hash; an object does not pass the standard | A note. The object is left out and the others go on. When an earlier version of it is there, that one stays (`kept`) |
| The list of the withdrawn models cannot be read or is not valid | An error. Nothing changes and nothing is downloaded |
| The index, the places or the list of the releases is wrong; no answer from the server (after three tries); the choice is over the limits; the caller stops it | An error. The objects from before stay as they are, without the withdrawn ones. Files that came completely are not downloaded again |
| Another update of the same folder runs | An error (`busy`), at once |

The limits of a choice are 10,000 objects and 1 GB; a caller can set others.

### Withdrawn objects

The workshop can withdraw a model from all releases. A release never changes, so its index still names the model. The list `withdrawn.json` next to `releases.json` says which models are withdrawn, by their SHA-256.

- "Not found" (404 or 410) means that nothing is withdrawn. Any other error never counts as "nothing is withdrawn".
- An object with a withdrawn model is left out, with a note (`withdrawn`). It is not downloaded, does not count for the limits, and never stays as the version from before. A new version of the object has another hash and is taken as usual.
- Own copies are deleted before the release is opened. So they are gone also when the rest of the update fails.
- `objects.json` keeps the hashes, and an update only adds to them. So a withdrawn object stays away without a connection, and also when the list gets shorter later. `remove` forgets the hashes; the next update reads the list first.
- A reason that this version does not know is no error. The reasons are never shown.

## The folder

| File | Contents |
|---|---|
| `objects.json` | The release, the objects with their fields, the notes, the record of the files that this code wrote, and the hashes of the withdrawn models (`withdrawn`, only when there is one) |
| `<sha256>.glb`, `<sha256>.txt` | Models and licence texts |
| `update.lock` | While an update runs |

Use a folder of its own. The code replaces and deletes only the files in its record: other files stay, also when they have such a name, and links are not followed. An `objects.json` that is not from this code is refused.

## For hosts

Package export `./tools/workshop` (Node only):

```ts
import { parseList, readObjects, removeObjects, updateObjects, webSource, WorkshopError } from 'your-map-your-rules/tools/workshop';

const there = await readObjects(dir); // undefined: nothing was downloaded yet
const now = await updateObjects({
  dir,
  source: webSource(address),
  choice: parseList(bytesOfTheListFile), // default: everything
  signal, // stops it
  onProgress: ({ files, allFiles, bytes, allBytes }) => {},
});
```

- Both give `release`, `objects`, `notes` and `credits`; an update also gives `changes` and `downloaded`. An object has its fields (`object`, as in its `object.json`, with `place` when it stands somewhere), `country`, and the path, SHA-256 and size of `model` and `licenceText`.
- `readObjects` looks at the size of each file, not at its hash. Compare the SHA-256 when you load a model.
- After an update, files of objects that are gone are deleted: give the new objects to whoever shows them.
- A host that reads releases itself (`openRelease`, `verified`) must call `listWithdrawn(source)` first, before every release. When it throws, take nothing new. Leave out each object whose `files['model.glb'].sha256` is on the list, delete your copy, and remember the hashes: only add to them.
- Errors are a `WorkshopError` with a `code`, and notes have a `kind`. Both stay the same, so translate by them; the texts are English. Errors of the disk come as they are.
- `object.reality` marks a [made-up or a former building](../../docs/make-an-object.md#a-made-up-or-a-former-building). Show it: `realityToShow(object)` of `./tools/object-check` gives the words. The credits name it. A version of this code from before the field leaves out what is made up or gone outside, with a note (`standard`), and refuses a folder that has such an object (`folder`: its `objects.json` then has version 2).
- Names, authors, titles and the note in `reality` are words of strangers. Show them, the notes and the credits as text, never as HTML.
- The credits name the file with the text of a licence. Show that text too where the licence asks for it.

`./tools/workshop-format` has the list file, the formats of a release, their readers and the credits text without Node imports, so also for a page.
