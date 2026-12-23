# Build your own house, step by step

This guide starts with a drawing of a house in [Sweet Home 3D](https://www.sweethome3d.com/) and ends with you walking through it in the game. You do not need to know how to program. You type a few commands and copy them from this page.

First you practise with the fictional sample house of the project. Then you do the same with your own house.

## Your files stay private

Your drawing, your house and its place say where you live and what your home looks like. So they stay on your computer.

- Put your own files in the folder `data/personal/` of the project. Git ignores all of `data/`, so these files are never part of a commit or of a pull request.
- The place that you give your house in the game is saved in `data/user/`. It is private in the same way.
- Do not send these files, or pictures that show your house or your street, to an issue or a discussion.
- The commands below end with `-- --host 127.0.0.1`. With it, only your own computer can open the game. Without it, other devices in your network can open it too.

## Before you start

1. Install Node.js and git, and get the project: do steps 1 and 2 of [Run it locally](../README.md#run-it-locally).
2. Open a terminal in the folder of the project. Type all commands of this guide there.

The commands are for Linux and macOS. On Windows, use WSL. In PowerShell, set each variable on its own line first, for example `$env:HOUSE_DIR="data/practice-house"`, and then type the rest of the command.

## Part 1: practise with the sample house

The sample house has two floors, a staircase and a roof. Its drawing is the file `examples/sample-house/sweet-home/Home.xml`. This is the part of a Sweet Home 3D file that the tools read, so it works like your `.sh3d` file.

### 1. Import the drawing

```sh
npm run house -- import-sh3d examples/sample-house/sweet-home/Home.xml --out data/practice-house --anchor 2600000,1200000
```

This makes the folder `data/practice-house`. It is called a house package. `--anchor` is the place of the house in Swiss coordinates. The numbers here are a made-up place for practice.

You see two warnings and then these lines:

```text
Imported 2 level(s), 11 walls, 11 openings, 5 rooms -> data/practice-house
Furniture: 15 piece(s) of 9 model(s), 1152 triangles, 60 kB -> furniture.glb
```

A warning tells you what the import left out or had to guess. Here it skipped a wall with no length, and it guessed the heights of the roof. If a piece of furniture cannot be used, a line `Left out …` names it and says why.

### 2. Check the house

```sh
npm run house -- validate data/practice-house
```

You want to see `0 error(s), 0 warning(s)`.

### 3. Build the 3D model

```sh
npm run house -- build data/practice-house
```

This makes one 3D file for each floor and one for the roof. The last line is `Updated manifest.json`.

### 4. Walk through the house

1. Start the game:

   ```sh
   HOUSE_DIR=data/practice-house npm run viewer:dev -- --host 127.0.0.1
   ```

2. Open `https://localhost:5173/` in your browser.
3. The browser says that the connection is not private. This is normal for a page from your own computer. Choose **Advanced**, then **Proceed to localhost** (Chromium), or **Accept the risk and continue** (Firefox).
4. You stand in the living room. The box on the left shows the keys. Press H to hide it or to show it.
5. Walk with W, A, S and D, or with the arrow keys. To look around, hold a mouse button and drag.
6. Press 2 to go to the upper floor. Press 1 to come back.
7. Press G on a floor with a staircase. The game walks the stairs for you.
8. Walk around the furniture. Tables and beds stop you, a carpet does not.
9. Press R to take the roof off and to put it back.

When you are done, click in the terminal and press Ctrl+C. This stops the game.

![The sample house with its roof off, seen from above](images/house-guide-walk.jpg)

## Part 2: place the house on the map

For this part you need a map. If you have none, make a small one first: see [Build a world](../README.md#4-build-a-world). It takes a large download.

The commands here use `data/world-area-small`, the name from that page. If your map has another folder, use its name.

1. Start the game with the map and the house:

   ```sh
   MAP_DIR=data/world-area-small HOUSE_DIR=data/practice-house npm run viewer:dev -- --host 127.0.0.1
   ```

2. Open `https://localhost:5173/`. You fly over the map.
3. Press M to open the full-screen map.
4. Click **Edit map**, then **Your house**. The game brings you to the house. If the place of the house is outside your map, the house comes to you.
5. If you want the house far from there, fly to an open field with W, A, S and D. Then click **Bring it here**. The house now stands on the ground in front of you.
6. Drag the house with the mouse to move it. Turn the mouse wheel to turn it. The arrow keys and `[` `]` do the same in small steps. The panel lists all the controls, also for a gamepad.
7. Click **Save**.

![The panel "Your house", with the sample house on a made-up map](images/house-guide-place.jpg)

Now walk in:

1. Press 1. You stand on the ground floor.
2. Walk through a door to the outside. The doors open when you come near.
3. Press F to fly, and F again to land and walk.

The game keeps the place of your house for the next time. To change it, open **Your house** again. More about this tool: [Map and house](../viewer/README.md#map-and-house).

## Part 3: your own house

### 1. Check your drawing

The import reads walls, doors, windows, straight staircases, roofs, rooms and furniture. Look at these points in Sweet Home 3D first:

- Each floor is one level of the same file.
- Each door has "door" in its name, and each window has "window" in its name. German, French, Italian and Spanish words work too.
- A staircase is straight and goes from one floor to the next. The import leaves out curved stairs and half flights.
- A roof is one piece of furniture on the top floor, at least 2 m wide and deep, with "roof" in its name. Without one, the house has no roof.
- Furniture that you hid in the drawing is not in the game.
- The furniture of the catalog works. A model that you imported yourself works too, because Sweet Home 3D normally saves it in the format OBJ. The import names each piece that it cannot read.
- The compass of the drawing points to north. You can also turn the house later in the game.
- You saved the file with Sweet Home 3D 5.3 or newer.

The full rules are in [House schema and tools](house-schema.md#tools). That page also says what to do if you have one file for each floor.

### 2. Copy your file

Make the folder `data/personal` if you do not have it. Copy your drawing there and name it `myhouse.sh3d`.

### 3. Find the place of your house

1. Open [map.geo.admin.ch](https://map.geo.admin.ch), the official map of Switzerland.
2. Right-click on your house. You see its coordinates. Take the line **LV95**. It has two numbers: east and north.
3. Write the two numbers without `'` and without decimals, with a comma between them: `2600000,1200000`.

Also look up the **EGID** of your house. It is the official number of the building. On the same map, type "Register of Buildings and Dwellings" in the search field, choose this layer, and click on your house. With this number the game takes away its own simple model of your building. Without it, that model stands inside your house.

### 4. Import, check and build

Put your two coordinates after `--anchor` and your EGID after `--egid`. If you have no EGID, leave out `--egid` and its number.

```sh
npm run house -- import-sh3d data/personal/myhouse.sh3d --out data/personal/house --anchor 2600000,1200000 --egid 123456
npm run house -- validate data/personal/house
npm run house -- build data/personal/house
```

Read the warnings. Each one names what to check. If `validate` reports an error, correct the drawing in Sweet Home 3D and import it again.

### 5. Start the game and place the house

Your map must show the area around your house: when you [build the map](../README.md#4-build-a-world), put the centre of the area at your house.

```sh
MAP_DIR=data/world-area-small HOUSE_DIR=data/personal/house npm run viewer:dev -- --host 127.0.0.1
```

Then do steps 2 to 7 of [part 2](#part-2-place-the-house-on-the-map), but skip step 5: your house already has its real place. Move and turn it a little until it fits the aerial image (press Y to see it).

## Change your house later

1. Change the drawing in Sweet Home 3D and copy it to `data/personal/myhouse.sh3d` again.
2. Import it again with the same command and add `--force` at the end. Without `--force` the tool stops, so that it does not overwrite your house by mistake.
3. Run `build` again, and reload the page of the game.

`--force` writes `plan.json` and `manifest.json` new. If you edited them by hand, those changes are lost.

You only moved the furniture, or you want to keep your `plan.json`? Then import only the furniture. You do not need `build` after it:

```sh
npm run house -- import-sh3d data/personal/myhouse.sh3d --out data/personal/house --furniture-only
```

## When something is wrong

| You see | Do this |
|---|---|
| `plan.json exists` | See [Change your house later](#change-your-house-later). |
| `no Home.xml inside` | Open the drawing in a newer Sweet Home 3D and save it again. |
| A door or a window is missing | Look at its name, then look at the warnings of the import. |
| A piece of furniture is missing | Read the lines `Left out …` of the import. |
| None of your new furniture is there | If the folder of the house has an `interior.glb`, the game shows only that one. Rename it. |
| The house looks the wrong way | Turn it in the game with **Your house**, and click **Save**. |
| A second building stands in your house | Import again with `--egid` and `--force`, then build. |
| The floor is too low or too high | In **Your house**, drag with the right button, or press PgUp and PgDn. |

To add doors that open, measured heights or furniture of your own making, read [House schema and tools](house-schema.md). If you use a coding agent, it can do this with you.
