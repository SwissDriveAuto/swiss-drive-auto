# Photos for the map

Real photos help a coding agent (or a person) to make a place look right: which wall it is, how a facade looks, what stands beside the road. This page says how to take them with a phone.

**Status:** first version, for phones and normal cameras. It is not tested in a real session yet. Instructions for drones, video walks and 360° cameras follow after tests ([#138](https://github.com/SwissDriveAuto/swiss-drive-auto/issues/138)).

## Before you go

- Ask your agent for a **shot list**: the places, what to take at each, and why. Ten good photos of the right things are better than two hundred of everything.
- Go on a dry, cloudy day, around noon. Clouds give soft light without hard shadows.
- Switch on the location in the camera app, so that each photo knows its place. Without it, write down the place of each photo.
- Clean the lens. Use the normal lens (1×), not the wide one, and no zoom, filter or flash.

## What to take

| For | How |
|---|---|
| **A street** | Hold the phone level at eye height, in landscape format. Take one photo along the street in each direction, then walk 10 to 15 m and do it again. |
| **A facade** | Stand straight in front of it, on the other side of the street. Get the ground, both corners and the edge of the roof in the picture. Add one photo from an angle of about 45°, which shows the depth of windows and balconies. |
| **A texture** (wall, paving, plaster) | Hold the phone parallel to the surface, 2 to 3 m away, and fill the picture with it. No shadow, plant or sign in it. Take two or three parts of the same surface. |
| **An object** (fountain, bench, sign) | Take the front, the side and one photo from an angle, with the whole object and the ground it stands on. |
| **A junction or a traffic island** | Take one photo from each corner, looking to the middle. |

**Size:** put something of known size in one photo of each kind, for example a sheet of A4 paper on the wall, or write down one measured width.

## Rules

- Stay on public ground and out of the traffic. Never take photos while you drive.
- Do not photograph people, and nothing private: no look into windows or gardens. Leave out photos that show faces or number plates, or blur them.
- Take photos of public places. Your own home is private (see [AGENTS.md](../AGENTS.md), section 1).

## Give them to the agent

1. Copy the photos to `data/personal/photos/<name of the place>/`. This folder is never committed.
2. Tell the agent the folder, and what should become better.
3. Know that an online AI service receives the photos that the agent opens.

The photos stay on your computer. Only the result goes into the project: a model, a colour, a texture. A texture cut from your own photo may be committed, without the location and other metadata in the file.
