# Swiss Drive Auto: vision

Race, fly and explore the place you live, built from open map data. This page says where the project is going. The work itself is planned on the [project board](https://github.com/orgs/SwissDriveAuto/projects/1) and in the [milestones](https://github.com/SwissDriveAuto/swiss-drive-auto/milestones).

## Principles

- **Open data, open code.** The map is built from free official data (swisstopo for Switzerland) and, where it adds detail, OpenStreetMap. The code is MIT. Map improvements from the community are ODbL (see `LICENSE-DATA.md`).
- **Private stays private.** Your house, your photos and your location never go into this repository or a public map. They stay on your computer, or with a host you choose, and you share them only by your own choice.
- **One map, many clients.** The map tools build packages in a documented format. The browser game in `viewer/` is one client. Other apps and other engines can use the same maps.
- **Tools do the work.** Maps and houses are built and changed through the command-line tools and the designers in the game, not by hand-editing 3D files. So anyone, or their coding agent, can do it again.

## Where we are going

### Play anywhere: VR headsets and phones

The game runs in a browser, so it can run on more than a desktop. A WebXR mode for headsets exists but has not been tested on a device. Phones start on a lighter graphics setting and have touch controls to walk, drive and race; the editors still need a mouse.

### One map, many engines (wanted: an Unreal Engine client)

The browser game uses three.js. The same maps could also be driven in Unreal Engine, Godot or Unity with better graphics, or used in something that is not a game at all. **If you know Unreal Engine (or Godot, or Unity) and want to build a client, you are very welcome.** Start with [#78](https://github.com/SwissDriveAuto/swiss-drive-auto/issues/78) (what a client needs) and the milestone [Maps for other engines](https://github.com/SwissDriveAuto/swiss-drive-auto/milestones), which brings a format guide and an export. The guide is here: [the format of a published map](MAP_FORMAT.md).

### Your own house in the map

You can already import a Sweet Home 3D model of your house and walk through it, placed in the map: see [Build your own house, step by step](build-your-house.md). The house stays private: it lives in your own folder, never in the repository. The import takes the straight stairs, the roof, the doors and the windows of your drawing. You can also place the house by hand in the game. Next: sharing it with family and friends through a private link, the same way races are shared.

### A map that the community makes real

The base map comes from official data. It is correct, but it looks generic up close. Contributors make it look like the real place: road styles, trees and gardens, street furniture, landmarks such as churches and summit crosses, and villages and landscapes that you can recognise. The designers in the game make these edits. They are saved as records, so you can export, review and share them.

## What this project is not

- Not a copy of any commercial game, and not a street-view service.
- Not a map of private people: no names, no addresses, no photos of private houses.
