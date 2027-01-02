# Manual tests

This guide leads you through every feature of the game that needs a person: your eyes, your ears, your hands or your judgement. Tests that a script can do are not here.

- Each test has a number that never changes, for example D3. A letter is a group. The number of a deleted test is not used again.
- Do the groups in any order. You do not have to do all of them. A pull request names the numbers to test.
- Do the steps on the left. Compare the game with the text on the right. When they differ, the test fails.

## Start

1. Install the game and build a map: [README](../README.md#run-it-locally), steps 1 to 4. The best map has a town, a lake, a forest, a motorway junction and a road tunnel. Group H needs no map.
2. Start the game with an empty user folder and on a port of its own, so your races and settings stay safe. Use a folder name that does not exist yet:

   ```sh
   USER_DIR=data/user-test-guide MAP_DIR=data/<your map> npm run viewer:dev -- --port 5180
   ```

   For a folder of map blocks, add the block to start in: `MAP_DIR=data/ch MAP_START=<block>`. To test with your own races, copy your user folder first: [AGENTS.md](../AGENTS.md#test-in-the-viewer). If another game runs from the same folder, stop it first.
3. Open `https://localhost:5180/`. The browser warns about the certificate. Accept it: this is your own computer.

You need only a few keys: **H** shows all keys, **M** opens the map, the **comma** key opens the settings, **V** gets into the car and out, **F** flies and lands. To go to a place, press M, click the place and press T.

A test starts with the default settings if it says nothing else. After a test, set back what you changed.

## Report

- Write the results into an issue, not into this guide. For a failed test, write the number, what you saw, and add a picture.
- Name the map, the browser and the graphics quality.
- Issues are public. Do not show your home, and do not write where it is.

## Groups

| Group | Topic | Time | You need |
|---|---|---|---|
| [W](#w-walk-and-fly) | Walk and fly | 10 min | A map |
| [D](#d-drive-the-car) | Drive the car | 15 min | A map |
| [B](#b-motorbike) | Motorbike | 10 min | A map |
| [M](#m-map-and-routes) | Map and routes | 15 min | A map of a place that you know |
| [R](#r-races) | Races | 15 min | A race (make one with group E) |
| [E](#e-race-editor) | Race editor | 15 min | A map |
| [S](#s-road-styles) | Road styles | 10 min | A map |
| [L](#l-landscape-and-buildings) | Landscape and buildings | 15 min | A map |
| [N](#n-snow-and-night) | Snow and night | 15 min | A map with a tunnel |
| [A](#a-sound) | Sound | 10 min | Headphones or loudspeakers |
| [J](#j-roads-and-junctions) | Roads and junctions | 15 min | A map with a motorway and a tunnel |
| [K](#k-streets-with-survey-data) | Streets with survey data | 10 min | A map built with `--survey` |
| [O](#o-streets-with-openstreetmap-data) | Streets with OpenStreetMap data | 15 min | A map built with `--osm` |
| [T](#t-trains) | Trains | 15 min | A map with the layer `rails` |
| [X](#x-across-the-swiss-border) | Across the Swiss border | 10 min | A map with a border strip |
| [I](#i-screens-and-languages) | Screens and languages | 30 min | A phone, a tablet; a second language |
| [G](#g-gamepad) | Gamepad | 15 min | A gamepad |
| [V](#v-vr-headset) | VR headset | 15 min | A headset with a browser, for example a Quest |
| [P](#p-two-players) | Two players | 25 min | A second person, a race; for P4 to P8 a map and one or two gamepads |
| [H](#h-house) | House | 10 min | No map; for H6 to H8 your own house |
| [U](#u-installation-and-map-build) | Installation and map build | 15 min and waiting | A second computer or a new folder |

## W: Walk and fly

| No. | Do | You must see |
|---|---|---|
| W1 | Load the page again. Watch the start. | The start screen looks clean and the bar moves. The first picture has no holes. |
| W2 | Fly over the town with W. Hold a mouse button and look around. Hold Shift. | The view moves softly. It does not jump or shake. |
| W3 | Fly up with Space until you see far. Look at the horizon. | Far hills fade into a light haze. No hill ends with a hard edge. |
| W4 | Press = some times. Fly fast and low over houses and forest. | Houses and trees are there before you arrive. They do not pop up in front of you. |
| W5 | Land in a street with F. Stand beside a door, a car and a tree. | Their size is right for a person. |
| W6 | Walk, run with Shift, jump with Space, crouch with C. | Each movement feels natural, also on a slope. |
| W7 | Press L. Look around with the mouse for one minute. | It is comfortable. The speed of the view is right. |
| W8 | Fly in a circle. Look at the compass and at the minimap. | Both are easy to read and turn the right way. |
| W9 | Fly to the end of the built map. | A striped curtain shows that the map ends here. It does not disturb the view from far. |
| W10 | Add `?lastplace=1` to the address (without `?at=`). Drive into a tunnel or onto a bridge, stop, and load the page again. | You sit in the same vehicle at the same place. You see at once where you are, and the picture has no holes. |

## D: Drive the car

| No. | Do | You must see |
|---|---|---|
| D1 | Drive at about 80 km/h on a road with bends. | The car goes where you steer. It is easy to keep on the road. |
| D2 | Drive at 120 km/h. Brake hard. | The car slows down in a believable way. |
| D3 | Drive at 60 km/h. Steer and hold Space. | The back of the car slides. You can catch it. |
| D4 | Drive on a motorway at 300 km/h. | You can still read the road. The world is there before you arrive. |
| D5 | Drive over hills and a sharp crest. | The car tilts with the road. The wheels touch the road. It lands softly after the crest. |
| D6 | Leave the road onto grass, a gravel road and a path. | You feel and hear the difference: a little less grip. The car stays nearly as fast as on the road. |
| D7 | Drive into a wall, first slowly, then fast. | The car stops or slides along. The camera does not go into the wall. |
| D8 | Press X. Drive some bends. Press X again. | Both views are good to drive with. |
| D9 | Hold a mouse button and look around the car while you drive. Release it. | The camera swings back softly behind the car. |
| D10 | Look at the car from all sides, in the sun and in the shade. | The car looks good. Its paint mirrors the sky. |
| D11 | Drive fast through a town. Look at the speed and the minimap for a moment. | You can read both at one glance. |
| D12 | Drive as fast as you can straight over the middle of three roundabouts. Fly over them after that. | The car stays on the ground, or nearly. The islands are flat and tidy, without a step at the road. No tree stands in them. |
| D13 | Settings, "World": switch on "Roundabouts and road humps". Look at the same roundabouts and drive over them. | The mounds and trees are back at once and look natural. A tree stops the car. |
| D14 | Settings, "Driving and sound": paint the car black, white and strong yellow. Look at it from all sides in the sun and in the shade. | You see the shape of the black car. The white one does not glow. The yellow one looks like paint. |
| D15 | Do D14 with both motorbikes. | The painted parts change together. The rider, the tyres and the metal stay as they are. |
| D16 | Settings, "Driving and sound": choose the car "Marmotta". Drive it and look at it from all sides, in the sun and in the shade. | It looks as good as the game's own car. The wheels turn and steer, and stand on the road. |
| D17 | Do D16 at night, and brake. | The headlights light the road. The rear lights shine, and shine more when you brake. |
| D18 | Settings, "Driving and sound": click the colour of the car and find one that you like, without help. Open "More colours" too. Go back to the first colour. Do it on a phone too. | You find a colour fast, and see at once which one is chosen. The way back to the first colour is easy to see. |
| D19 | Drive on a motorway at 300 km/h for some minutes. Press X and do it again. Do both with the motorbike too. | The road, the walls and the car move evenly. Nothing trembles or jumps back. |
| D20 | Jump off a ramp as far as you can. Watch the car and the land below. | The flight is even from the ramp to the landing. The car does not tremble in the picture. |
| D21 | Drive over a bump or a small hill in the road at about 120 km/h: uphill, on the flat and downhill. Then drive some normal roads. | The car jumps each time, about as high, and lands softly. It does not hop on a normal road. |
| D22 | Press F3 until the note says go-kart. Drive a paved road with many bends at full speed, without the brake. | It goes where you steer, also at top speed. The back slides a little in fast bends, you catch it easily, and it never spins by itself. |
| D23 | Drive the go-kart from asphalt onto gravel and grass, and back. | It stays fast, shakes and slides a little more, and you can still drive it. The shaking is not unpleasant. |
| D24 | Look at the go-kart from all sides. Press X and drive some bends, by day and at night. | The kart and its driver look real. From the seat you see the hands turn the wheel. The small lamp is enough to drive slowly at night. |
| D25 | Drive a race on roads with the go-kart to the finish. Press N and drive it again. | It is a good race also at 130 km/h, and the estimated time is about right. The ghost is a go-kart and looks real when you drive beside it. |
| D26 | With the go-kart, go to the start of a race that leads over a meadow. Drive it. | Before the start you read how much of it is open ground, and it is true. You are slow there, but you get to the finish. |
| D27 | Drive fast over a meadow, also uphill, to a jump: a bank, a hump or a ramp. Do it with the car, the motorbike and the go-kart. | It is fun. No grass, dirt or gravel stops your run-up, you jump far, and you can steer and brake all the time. |
| D28 | Do a race that leads over grass. Drive on over the grass after the finish. | In the race the ground is slow, as before. After the finish the vehicle becomes fast again, without a jolt. |
| D29 | Drive a mountain road and jump off a crest or a ramp. In the air press J. Move the camera with the mouse, W, S, Space and Z, then press Escape. | The picture is good enough for a screenshot. The camera moves softly and always stays above the ground. The flight goes on as if nothing had happened, and you are not surprised. |
| D30 | Pause on a mountain road with the mountains behind the car. Press Enter and save a picture in each of the four formats. Look at them on a phone too. | Each picture looks like the screen and shows what the frame showed. Nothing is written on it, except the logo if the game has one; you see the logo well on light and on dark ground. You would like to send one to a friend. The box says in words that you understand at once what the file holds, and does not cover the view. |
| D31 | Save a picture in the pause. Drive somewhere else and drop the file on the game. Try each choice under "Graphics" and "Change the view", then close it. | You see the same view as in the picture at once, and it does not jump when you change something. The best quality looks better. You understand each sentence in the box. After closing you are back where you were, as if nothing had happened. |
| D32 | Make a race over a dirt road, a narrow path, a square and a car park. Drive it with the car, the motorbike and the go-kart. Leave the path onto the grass once. | All of it is as fast as a road and fun to drive, also with the go-kart. You can stay on the path at speed. Only the grass slows you down. |
| D33 | Stand on a free, flat place and press G. Drive over the hill slowly, then fast, from several sides, also with the motorbike and the go-kart. | You see the hill at once, by day and at night. You feel the boost, each jump is high and fun, and it feels the same from every side. The landing is soft. |
| D34 | Put a hill in front of you and press I (left on the D-pad) before each jump, five times. | Each strength feels clearly different, and the text on the screen says which one it is. The strongest is wild, but the vehicle lands without a crash. |
| D35 | Jump onto roofs in a town, for example from a strong hill (G) or a slope: a flat one, and one with a ridge. Land low on the slope and drive over the ridge, then land close to the ridge. Do it with the car and the go-kart. | It is fun. After a run up the slope you jump at the ridge, else you slide on and fall over the edge. You see the vehicle well all the time, also in the fall beside the house. You never get stuck. |
| D36 | Get out of the vehicle on a flat and on a steep roof, in the middle and at the edge. | You stand on the roof beside the vehicle. |
| D37 | Stand on a large flat roof and on a wide sloping one, and press G. Jump from the hill with the car, the motorbike and the go-kart. Then stand close to the edge and press G. | The hill lies on the roof as if it belongs there, nothing of it hangs in the air, and the jump is as much fun as on the ground. Where the roof has no room, you understand the note. |
| D38 | Get out on a flat and on a sloping roof, walk a few metres, and press V. Then fly low over other roofs, and high over a town, and press V. Do it with the car and the motorbike. | On foot you get back into your vehicle. From low above, it starts on the roof below you and stands well there. From high up you are in the street, or on the roof if you looked down at it. It is always what you expected. |
| D39 | Start with a browser that has never played (a private window). Drive the car, look at it from all sides in the sun and in the shade, brake, and switch on "Evening sun" and "Night" in the settings, "World". | It is the red "Ghepardo". The sky and the houses show in its paint, one can see the driver through the glass, and the gaps and wheel arches are dark. The lights behind glow when it brakes. No part flickers. |
| D40 | Import a vehicle with textured glass that uses texture alpha. Look at its windows face on and from the side in daylight. | The windows keep their texture and transparent parts. The glass reflects the sky. |

## B: Motorbike

| No. | Do | You must see |
|---|---|---|
| B1 | Press F3, then V. Ride a road with bends. | The bike and the rider lean into the bend. It feels lighter than the car. |
| B2 | Ride at more than 70 km/h. Hold W and Q. | The front wheel rises. You can hold the wheelie and end it softly. |
| B3 | Ride at 60 km/h. Hold S and E. | The back wheel rises a little, then comes down. |
| B4 | Jump over a ramp of a race. Do not lean. | The flight looks right. The bike lands on both wheels. |
| B5 | Ride fast into a wall. | The crash looks believable. After about 2 seconds the bike stands again. |
| B6 | Settings, "Driving and sound", "Motorbike": choose the other bike. Look at it from all sides. | Both bikes and riders look good. Hands, feet and seat fit. |
| B7 | Press X and ride. | The view over the bars is good to ride with. |
| B8 | Settings, "Driving and sound": choose the motorbike "Lucertola". Ride curves and lift the front wheel. | The rider sits well: hands on the grips, feet on the pegs. The bike leans and steers like the others. |
| B9 | With the "Lucertola", press X and ride. | The view over the bars is good to ride with. |
| B10 | Choose the red motorbike and look at the rider from all sides. Switch "Xmas Edition" on and off. | The helmet looks like one of a real race, without a face. The Santa hat comes and goes at once, sits well and moves in the wind. |
| B11 | Do D21 with the motorbike. | It jumps a little higher than the car. The jump looks right for the size of the bump. |
| B12 | Do D35 with the motorbike. Hold its nose along the roof with Q and E before you land. | You can land without a crash after a little practice. After a crash you stand up on the roof again. |

## M: Map and routes

| No. | Do | You must see |
|---|---|---|
| M1 | Press M. Zoom from the whole country to one street. | At each step you can read the map. Names do not cover each other. |
| M2 | Drag the map and zoom with the wheel, quickly. | The map follows your hand. It has no empty squares for long. |
| M3 | Search for a street, a station and a village that you know. Type only a part of the name. | The place that you mean is near the top. The point is at the right place. |
| M4 | Make a route by car between two places that you know. | It is a way that a driver would take. The time is believable. |
| M5 | Drive the route. Do not look at the map. | The next turn is shown early enough and is right, also at a roundabout. |
| M6 | On the route, look at the line on the road, also on a motorway, its ramps and a street with separated carriageways. | It lies in the middle of your carriageway. It does not float or hide in the ground. |
| M7 | Get out of the car. Make a route on foot. | The route uses paths and short ways, and no motorway. |
| M8 | Teleport to a street in a town, a forest and a mountain side. Do it on foot and in the car. | You arrive at a sensible place, free to move. |
| M9 | Walk or drive along streets that you know. Read the line at the top left. | It names the right street, house number or motorway exit. |
| M10 | Press M, "Edit map", "Place objects". Place a football pitch with two corners. Move it, turn it and pull a corner. Zoom out and move it again. | The tool is easy to use. The pitch does what your hand does. |
| M11 | Place a pitch on a steep meadow. Look at it from the ground, from the air and from 600 m. | The grass and the lines follow the slope. Nothing floats, sinks or flickers. The goals stand upright. |
| M12 | Press M, "Edit map", "Place objects". Draw a fence around a meadow. Move a point, add one, remove one. | The tool is easy to use. You always know what the next click does. |
| M13 | Draw a fence and a hedge over a steep slope, with a sharp corner. Look at them from the ground and from the air. | They follow the ground. Nothing floats and there are no gaps. They look like a fence and a hedge. |
| M14 | Place a row of benches along a curved path. Change the spacing, the direction and "Turn with the line". | The benches stand well on the ground and look where you want. |
| M15 | Choose each colour of a bench, a fence, a hedge and a post. Look at them from near, by day and at night. | Each colour looks real and is easy to tell from the others. |
| M16 | On a phone: draw a hedge, move a point and remove one. | You can do it with your finger. The panel leaves enough of the map free. |
| M17 | Place each of the three pools and a table for table tennis on a meadow. Look at them from the ground and from the air, by day and at night. | You see at once what each is. The water looks like water, and no grass grows in it. |
| M18 | Place a swimming pool and a garden pool on a gentle slope. Take their ladders away. | They lie on the ground without gaps. A pool on a slope still looks acceptable. |
| M19 | Fill a meadow with posts: "Placement", "An area". Try the spacing, the direction, 30 % disorder and another arrangement. Pull a corner, then look at them from the ground. | You always know what the next click does. The disorder looks natural. The posts stay where they are when you pull a corner. |
| M32 | Place a bench, a hedge and some posts. Select them with Shift, make a group, turn it and duplicate it. Do the same on a phone with "Select several". | You always see what is selected. Turning and moving feel easy. |
| M33 | Keep the group to place it again. Load the game again, choose it under "My groups" and place it twice. Switch "Visible in the game" off for one of them. | You find the group at once. Only the one you chose is gone from the game, and you still find it on the map. |
| M34 | Place five benches roughly in a row and select them. Click "Put them in one line", then "Space them evenly", then Undo twice. | The benches do what the two icons promise. You find the icons without help. |
| M35 | Place each thing of "Street furniture" on a square. Look at them from near, by day and at night. | You see at once what each is. They fit the street furniture of the map. The posters show no real brand. |
| M36 | At night: place a row of street lamps along a road on a slope and two park lamps at the entrance of a park. Then turn a street lamp. | The lamps stand upright and light the ground around them. The light moves with the lamp. They look like the lamps of the map. |
| M37 | Place each thing of "Trees and gardens" on a meadow, a row of trees along a road and an area of fruit trees. Look from near and from 1 km, in summer and in winter. | The trees look like those of the map beside them. The row looks like an avenue, the area like an orchard. Nothing pops up or disappears on the way. |
| M38 | Try to place a tree, and a hedge across, on a road. Then drive with the car through a tree that you placed on a meadow. | The tool says why it does not place them. The car drives through the placed tree. |
| M39 | Click a church, a tall building and a landmark on the map and teleport: on foot, in the car, and flying low. Go back with the key of the note. | You arrive above it and see it below you. You are never inside it. You understand how to go back to the car or on foot. |
| M47 | In the car, click a road bridge that crosses a building and teleport. Then do it with a road that goes through or under a building. | First you stand on the bridge in the car and can drive on. Then you are in the air above the building. Both feel right. |
| M48 | In the workshop, choose "See in the game" for a small object in a town and for a tall one, once while you fly in the game and once on foot. | You stand on the ground beside it, and you see all of it at once. Nothing big hides it, and the distance feels right. |
| M40 | Menu → Credits: use the button at the right of a landmark, once near it and once in another part of the map. | You see the landmark below you, also when it is far away. A landmark whose area is not in the game yet has a grey button, and you understand why. |
| M41 | Place each thing of "Patio" and a privacy fence on a meadow. Walk around them, also by night. | You see at once what each is. The sizes fit a person and a house. Nothing flickers or hangs in the air. |
| M42 | Place the group "Garden with a pool" beside a house. Move the parasol, turn the whole group and remove the shed. | It looks like a garden that somebody uses. Each thing can be changed alone, and the rest stays together. |
| M44 | Place a bench beside a slanted street, one beside the wall of a slanted house, and one far from both. Then move the first one to the house. | The first two stand parallel by themselves and look to the sensible side. The panel says what they are aligned with. The move turns nothing. |
| M45 | Turn a bench beside a slanted house with the yellow handle, with Shift, with the three buttons, and with "Align with the building" off. Do the same on a phone, with the handle and the buttons. | The handle stops at the angles that you want, and the picture is smooth. You understand the icons and the box without help. |
| M46 | Select a group beside a street. Turn it with the handle, with Shift and with the three buttons. | All things turn together around their middle, and you always know how far. |
| M20 | Fly around a landmark (`viewer/public/models/landmarks/index.json` says where they stand). Look at it from near and from 1 km. | You recognise the building. Walls, roofs and windows look right. Nothing floats, flickers or has a gap at the ground. |
| M21 | Fly to a landmark from 5 km away, at full speed. Then teleport next to it. | The change from plain to detailed is hardly visible. The building is never there twice and never missing. |
| M22 | Look at a landmark at night, and with the Xmas Edition. Walk along its wall. | It fits the houses around it. The snow lies on its roofs. The wall stops you where you see it. |
| M23 | Fly around the landmark that is a castle with two drawbridges and a ring wall. Walk through its two gates into the inner yard. | A person who knows it says its name at once. The merlons follow the walls, also on slopes and round towers. Both gates are open. |
| M24 | Go to the football stadium of Lugano (`lugano-stadium` in the same list). Walk up the long ramp in the south-west, over the terrace, into a stand and down to the pitch. Do it again at night. | You can walk all the way, and up the stairs beside the pitch again. The seats, the roof and the glass look right from inside. At night the floodlights shine and the pitch is bright. |
| M25 | Run `npm run example:dev` with a map, as in U7. Add `MAP_START=<block>` for a block with open grass in its middle, because the start is there. Look at the two fountains in front of the start, from near and from 100 m. | They look alike, stand well on the ground and fit the place. |
| M26 | Read the text "Preview" at the top left. Walk into both fountains. | You understand that one fountain is not final. It lets you through, the other one stops you where you see it. |
| M27 | Open the menu at the top right, "Credits". Go to "Objects of the community". | You understand who made the fountains and what the licence is. |
| M28 | Drag `examples/objects/wooden-fountain/model.glb` from a folder of your computer onto the ground in the game. Move it with the mouse, turn it with the wheel, and save. | It lands where you let it go. Moving and turning feel easy, and you always know what to do next. |
| M29 | Open the settings, "Try an object". Read the page and the row of the fountain. Then drop a photo, and a 3D model from the internet, on the game. | You understand what the page is for. When a file is refused, you understand why and what to change. |
| M30 | Drop a large model, for example `viewer/public/models/landmarks/<name>/model.glb`, on the ground right in front of you. Walk around it, by day and at night. | You do not stand inside it. It fits the place, its light and its shadow look right. |
| M49 | Drop a large model as in M30 on a house in a row of houses. Move it away, and remove it. | You see only your building, and nothing of the old one comes through it. The houses beside it stay. When yours goes, the old house is back. |
| M31 | Teleport to a place far away, on foot, in the car and flying. Then teleport 200 m further. | Far away: a screen with the name of the place, then the finished place: the roads, the ground and the grass near you do not change any more. Nothing flickers, and the wait feels short. 200 m: no screen. |
| M43 | Start the example host as in M25. Open the settings, "Example host", choose "Show the new fountain", then "Go to the fountain". Show the old one again. | One fountain changes into the other in the same moment. There are never two, and never none. |

## R: Races

| No. | Do | You must see |
|---|---|---|
| R1 | Drive to the start of a race. | The arch, the light and the sign on the road look good. You see at once how to start. |
| R2 | Press Enter. Drive the race as fast as you can. | You always know where the next checkpoint is. The arrow helps when it is behind you. |
| R3 | Finish the race. | Time and result are easy to read. It feels like a finish. |
| R4 | Compare your time with the estimated time in the races list. | The estimate is believable for a good driver. |
| R5 | Drive the race again. Watch the ghost car. | It drives as you did, smoothly. It does not block your view. |
| R6 | Drive a race with a ramp and one with a flat boost pad (steepness 0). | The jump and the push feel good. The landing is fair. |
| R7 | Drive a race with a checkpoint on a bridge and one in a tunnel or below a bridge. | Each arch stands on your road, not above or below it. |
| R8 | Settings, "Driving and sound": switch on "Realistic races". Race through a town. | Parked cars and lamps stand in the way, but there is always room to pass. |
| R9 | Drive the same race with the motorbike. | It is fun and fair. The ghost is a motorbike too. |
| R10 | Open "All times" of a race that you drove some times. | You understand the table without help. |
| R11 | Open the race list on the map. Click a point-to-point race, then a circuit. | You see at once where each race goes and in which direction. |
| R12 | Open the race list on the map. Move and zoom the map over a region with some races, then click a race. | The list follows soon after the map stops, and does not flicker or distract. It stays the same when you click a race. |
| R13 | In the race list, open a race far down the list with its name. Press Tab to its "All times" and back with Escape. | You find at once that the name opens the box. You see which row is open, and the list does not jump. |
| R14 | Start a race on a road through a wood. Watch the trees beside the road when the car is put on the line, and after the finish. | The trees grow to their full size before you drive off, and get lower again after the race. It does not disturb you. |
| R15 | During a race, open the map and click a place. Close the map and drive on. Then open it again and teleport. | The race goes on after the first look. The teleport takes you there, and you understand that the race ended. |
| R16 | Start the example host as in U7. Open the race list on the map, "Public races". Move the map with "This area" off, then on, and change to "My races" and back. | You see all public races first. You understand what the box does, and why each list has its own choice. The map does not jump when you do not expect it. |
| R17 | Settings, "Driving and sound": switch off "Show race starts". Drive past some starts. Then choose a race in the list on the map with the route button, drive there and start it. | Nothing on the way looks like a race. You find the start of your race easily, and after the race it is gone. |
| R18 | Start the example host as in U7. Open the race list on the map, "Public races". Write the name of a town that a race passes, click the choices under the search, then choose a canton. Do it on a phone too. | You find the races at once. You understand why each one is in the list, and what the choices do. The list does not get crowded on the phone. |
| R19 | In a race, hit a wall, the railing of a long narrow bridge and a tree, at an angle and straight ahead. Steer away each time. Do it with the car, the motorbike and the go-kart. | You never get stuck. You slide along or turn away at once, and the hit costs time without spoiling the race. |
| R20 | Drive a race over a short, low bridge of a path and over a long or high one. Steer against the railing of each. | You drive off the low one at its side, and nothing pushes or turns you there. The other one holds you. Each bridge does what you expect from its look. |

## E: Race editor

| No. | Do | You must see |
|---|---|---|
| E1 | Press M, then Races, then New. Make a race with five checkpoints without reading a help. | You can do it in about three minutes. Each point goes onto the road that you mean. |
| E2 | Drag a checkpoint. Turn it with the round handle. | It is easy with a mouse. The direction is clear. |
| E3 | Look at the map while you edit. | The panel does not hide what you need. Numbers and arrows show the order. |
| E4 | Press "Edit in 3D". Drive the course and press Insert at some places. | The new checkpoints stand where you were and face the right way. |
| E5 | Add a ramp in 3D. Change its length, steepness and boost. | The ramp changes at once. The numbers fit what you see. |
| E6 | Select a checkpoint. Press "Test here". | You start a little before it, on the road, in the right direction. |
| E7 | In 3D, click a tree near the road. Press Delete two times. | The tree that you clicked gets the red outline, and only this tree goes. |
| E8 | Make a new race and press "Test here". Press M during the drive and add a checkpoint. Press "End test". | You always know that the test runs and where your race is. The editor is as you left it, with the new checkpoint. |

## S: Road styles

| No. | Do | You must see |
|---|---|---|
| S1 | Press M, "Edit map", "Road styles". Click two points on a road. | The marked line follows the road that you mean. |
| S2 | Try each surface, from asphalt to slabs. Close the map each time and look at the road. | Each surface looks real from near and from far. It does not flicker. |
| S3 | Try each layout. Drive over the road. | The lines have the right place and width, also in bends. |
| S4 | Press "Apply". Look at the place where the new style meets the old road. | The change looks tidy. |
| S5 | In "Road styles", click roads that you know: a main road, a small street, a bridge, a tunnel. | The box says what they are in reality. It leaves out what the map does not know. |
| S6 | Make two changes. Find one of them again without help and give it another surface. Do it on a phone too. | It is always clear what a click does. The panel leaves enough of the map free. |
| S7 | Choose the quality "Medium". In "Road styles", zoom in to a town street and click the road. Add a zebra crossing. Look at it in the street, from near and from the car. | It lies flat on the road, from edge to edge and at a right angle. It has the same colour and look as the other crossings. |
| S8 | Drag your crossing into a bend, near a junction and onto a divided street. Look at each place. | You can place it where you want without help. It never lies beside the road or in the middle of the junction. |
| S9 | Look at the crossings of the map near you in "Road styles". Hide one in a wrong place. | You see at once which crossings are yours, which are of the game and which one is hidden. The hidden one is gone from the street. |
| S10 | Add a crossing in a town street where a parked car stands. Look at it, then drive a realistic race over it, to the finish. | In the free drive no car stands on the crossing. In the race the car is there from the start line on. No car appears in front of you while you drive. |
| S11 | Give a style to a motorway exit and to one direction of a divided town street, on a map with new roads and on an old one. | The style covers the whole road from edge to edge, and not the other direction. |

## L: Landscape and buildings

Use the quality "High", if the test says nothing else.

| No. | Do | You must see |
|---|---|---|
| L1 | Look at a meadow, a field, rock and a forest floor, from your feet and from 300 m. | They look natural. You see no pattern of equal squares. |
| L2 | Stand in a forest. Look at the trees from near. | Leaves and trunks look natural and move a little in the wind. |
| L3 | Drive a road through a forest at 100 km/h. Then fly over it, low and high, slowly and fast. | Trees do not pop up or change their shape in front of you, and do not jump up or down on a slope. They look as if they had always stood there. |
| L4 | Stand at a lake and at a river. | The water moves softly and mirrors the sky. The shore looks right. |
| L5 | Walk through a town. Look at the fronts of the houses. | Windows, doors and walls look believable. Nothing is cut in the middle. |
| L6 | Fly over the town. Look at the roofs, near and far. | Colours and tiles look real. Far houses fit the near ones. |
| L7 | Press B two times. Look at each look of the houses. | Each look is tidy and pleasant. |
| L8 | Look at the shadows of houses and trees while you walk. | They are soft at the edge, without dots. They do not jump or shake. On the shady side of a house the shade begins right at its wall, and sunny walls and roofs have no stripes, also with "Evening sun". |
| L9 | Look at the sky and at the shadows of the clouds for one minute. | The clouds move slowly. It looks like a fine day. |
| L10 | Walk through a town. Look at parked cars, lamps, kerbs and crossings. | They stand at sensible places, not in the road or in a wall. |
| L11 | Press O until you saw all four qualities. Drive a little with each. | Each step looks good for its speed. "Lowest" is still nice to play. |
| L12 | Settings, "Graphics": set the render resolution to 50 %. | The picture is softer, but you can still play with it. |
| L13 | Set the season of the trees to winter. Look at trees from near, and at a far forest. | Trees without leaves look natural. The far forest has a fitting colour. |
| L14 | With a map that has aerial images: press Y two times. | Roads and houses fit the picture on the ground. |
| L15 | On a slow or old computer: use "Lowest" and drive through a town. | You can drive well. The game does not stop for moments. |
| L16 | On a map built with this version: look at a church and at a chapel, from near and from 300 m. | Both look like churches: tall windows, no shutters. The houses beside them look like houses. |
| L17 | Fly around a church tower over 30 m tall. Look at its clocks by day and at night. Look down the shaft below the belfry. | Each clock is whole and sits below the roof. The ledges and slit windows look in proportion to the tower. |
| L18 | Walk along a flat street and a steep one with many houses. Look at the foot of the walls. | Doors stand on the ground or on a step, at sensible places. No window is cut. |
| L19 | Drive the same streets fast, with the quality "High" and then "Lowest". Watch the houses ahead. | The fronts far down a street have windows too. Doors and windows do not jump or flicker when you come near. |
| L20 | Drive a road over a pass higher than 1,900 m. Then drive in a wide valley and look at the farthest mountains. | There are clouds all the way up. The sky does not change suddenly. Far mountains are blue and a little darker than the sky. |
| L21 | Drive roads through woods below high mountains, with both cameras. | You often see the mountains over the trees. The wood still looks like a wood, not like a cut hedge. |
| L22 | Drive the same roads at 100 km/h. Then fly over them. | No tree changes its size in front of you. From above, the lower trees beside the roads look natural. |
| L24 | Drive through a commercial area with high halls, by day and at night. | The halls look like halls and differ from each other. No high wall is one empty surface. The colours are quiet, and nothing changes suddenly when you come near. |
| L25 | Drive through a street of modern blocks. Come back to one of them. | Neighbours differ in colour, windows or loggias, and the colours look natural. The same block looks the same again. |
| L26 | Walk through a town with houses of different heights. Look at large walls, also behind lower parts of a house. | Most large walls have windows. Only a few side walls are empty, as in reality. No window is cut by a roof. |
| L27 | On a map made with `npm run osm:import`, walk around a palace or an old town hall, near and from 300 m, by day and at night. Look at a building with a wall colour set in `--looks` from near and far. | The old public building has tall windows, pilasters and a cornice. Its storeys look well spaced, and no window is cut. The supplied wall colour looks consistent as you move away. |
| L28 | Quality "High", in a town on a sunny day: walk along a street. Look at the asphalt, a manhole cover, the pavement, a lawn, old walls and a roof, from near and from 100 m. | They look like real ones and catch the sun. From afar no pattern repeats. Most houses are clean, a few old ones have stains or bricks. |
| L29 | In the same street: look at the kerbs, also around a junction and at a crossing. Drive over them. | The pavement stands a little above the street, without gaps, and reaches up to the houses. A row of setts lies along the kerb. No kerb lies across a street. The car rolls over it. |
| L30 | Settings, "Graphics": switch "Real surfaces" and "Raised pavements" off and on again. | Each change shows at once or after a moment. Without them the street still looks good. |
| L31 | On a notebook: switch on "Automatic resolution" and drive through a town for some minutes. | The game runs more smoothly. The picture may get softer, but it does not swing between soft and sharp. |
| L32 | Walk along a row of houses, in the sun and in the shade. Look at the ground beside the walls. Then switch "Soft shade at walls" off and on. | The ground gets softly darker towards the walls. There is no hard edge, not at corners and not between two houses. |
| L33 | Quality "High", on a sunny day and with "Evening sun": look around at the sky, at the horizon and towards the sun, from the street and from the air. Then switch "Real sky" off and on. | Real clouds, brightest around the sun, no seam and no edge at the horizon. In the evening the clouds are golden. Windows and cars mirror them. Off, the drawn clouds come back. |
| L34 | Quality "High", at a river or a lake with houses on the other shore: look at the water by day, with "Evening sun" and at night, standing, driving along it and from a bridge. Then switch "Reflections in water" off and on. | The houses, trees and bridges are upside down in the water, each below itself, and sway a little with the waves. At night their lit windows are in it. The reflection does not lag behind or tear while you move. Off, only the sky is mirrored. |
| L35 | Quality "High", in a park or at the edge of a wood with broadleaf trees and firs: walk under the trees, look up, walk around a tree, drive past and fly over them. Do it on a sunny day, with "Evening sun" and with "Xmas Edition". Then switch "Real leaves" off and on. | Real leaves, needles and bark, no dark holes. The sun shines through the leaves. The trees further away look like those close by, and one sees no ring where they change (between 120 and 70 m). No tree jumps or changes its size when you come near. Off, the painted trees come back in the same places. |
| L36 | Quality "High", on a lawn in a park and on a meadow: walk, look down and ahead, turn round fast. Do it on a sunny day, with "Evening sun" towards the sun, and with "Xmas Edition". Then set "Grass" to "Off" and back. | The grass is dense and has no gaps, rows or edges in the distance. Nothing pops up when you turn or walk. The lawn is short, the meadow longer, some places have flowers. In winter grass shows only where the snow is thin. |
| L37 | Open the game in a private window (its shaders are not there yet), get into the car as soon as the loading screen is gone, and drive off. | The game does not stand still for a second or more, neither when you get in nor when you drive off. |
| L38 | With "High" quality and "Real surfaces" on, walk around parked cars and look at the signs, bins, and drain covers and grates on a wide paved street. Drive into a sign and a bin. Switch "Street details" off and on. | The cars stand on the ground and the signs face oncoming traffic. A sign and a bin fall in the direction you drive without stopping you. The switch hides and restores the drain covers and grates, and the asphalt keeps its texture. |
| L39 | Quality "High", in the old part of a town: walk along the houses and the shops, by day and at night, and look in and up at the windows. Then switch "Real surfaces" off and on. | Behind the windows there are rooms, shops and cafés that turn as you walk past. A shop is the same one through each of its windows. The lit ones have a lamp at night. Nothing stands out of a window or moves along with you. |
| L40 | At "High" quality, drive into a sign or bin and pause while it is falling. Wait a second, then resume. | It freezes where it was and finishes falling when play resumes. |

## N: Snow and night

All switches are in the settings, "World".

| No. | Do | You must see |
|---|---|---|
| N1 | Switch on "Xmas Edition". Fly over land, forest and town. | It looks like a winter day. Grass and rock show at some places. Walls and water have no snow. |
| N2 | Drive into a town. Watch the roofs while they load. | Snow lies on the roofs from the start. Its edge looks natural. |
| N3 | Fly towards a forest with snow. | Near and far trees have the same white. You see no line between them. |
| N4 | Switch on "Snowing". Walk, then drive at full speed. | The snow falls softly. At speed you can still read the road. |
| N5 | Drive through a tunnel while it snows. | No snow falls in the tunnel. |
| N6 | Switch on "Night". Walk through a town and over open land. | It is dark, but you can find your way. |
| N7 | Look at the sky at night. | Moon and stars look good. |
| N8 | Drive at night on a country road, up to 300 km/h. | The headlights reach far enough. They follow the hills. |
| N9 | Look at a town at night from far, then drive into it. | The windows look warm and different from house to house. A soft light lies on the ground before lit houses. No light jumps when you come near. |
| N10 | Drive at night past street lamps, if your map has them. | They light the road and the car. The light does not go through the ground. |
| N11 | Drive a race at night. | Checkpoints and ghost are easy to see. They do not blind you. |
| N12 | Switch on "Night", "Snowing" and "Xmas Edition". Drive through a town. | The three fit together. You see the snow in the headlights. |
| N13 | Switch on "Evening sun". Drive through a town, towards the sun and away from it. | The light is warm and the shadows are long. Asphalt in the shade is grey, not blue. You can still see the road when you drive towards the sun. |

## A: Sound

| No. | Do | You must hear |
|---|---|---|
| A1 | Drive the car from 0 to top speed, then brake. | The engine follows the speed. The gear changes sound right. |
| A2 | Hold one speed for one minute. | No click and no gap in the engine sound. |
| A3 | Settings, "Driving and sound": try each car engine. | Each one sounds good and is about as loud as the others. |
| A4 | Ride the motorbike. Do a jump. | It sounds like a motorbike. The engine and the landing fit what you see. |
| A5 | Slide with the handbrake. Drive over gravel. Drive fast. | Tyres and wind fit what you do. They are not too loud. |
| A6 | Drive. Open the map, then the settings. Get out of the car. | The sound does not go on in a disturbing way. |
| A7 | Drive the go-kart: start, full speed, bends. Then roll without throttle. | It sounds like a small kart with a two-stroke, without gears, and is pleasant to hear. At a steady full speed it gets softer after some seconds. The tyres squeal in bends and are not too loud. |
| A8 | Settings, Keyboard and mouse, Driving: give "Next engine sound" a key. Drive the go-kart and press it for each of the four sounds. With each one drive as in A7, stay at full speed for 30 seconds, then release the throttle and press it again. | You know at once which sound is on. After some seconds at full speed it is softer and does not annoy you, and with the throttle the full sound is back, without a jolt. Only "Kart two-stroke" stays loud and high all the time. |

## J: Roads and junctions

Choose places that you know. Compare with the real road or with an official map.

| No. | Do | You must see |
|---|---|---|
| J1 | Drive all entries and exits of a motorway junction, at 80 and 120 km/h. | The ramps join the motorway without a step, a gap or a wall. |
| J2 | Fly over the same junction. Count lanes and ramps. | They are as in reality. Note each difference. |
| J3 | Drive where a motorway becomes a normal road. | The road bends softly. The two directions lie beside each other. |
| J4 | Look at a roundabout from above. Then drive through it. | Its size and its island are right. The entries fit. |
| J5 | Drive over a long bridge, on and off. Look at it from the side. | You feel no step. Sides and pillars reach the ground. |
| J6 | Drive through a low underpass, and on the road above it. | You fit through. Above, the road is closed and flat. |
| J7 | Drive into a road tunnel and out again, in both directions. | The entrance is open and free of plants. The change of light is pleasant. |
| J8 | Drive through a tunnel with two directions and through a motorway tunnel. | The first has two lanes and a centre line. The second has its own tube for each direction. |
| J9 | Drive a place where tunnels meet. | No wall stands in the way, and nothing pushes you aside. |
| J10 | Drive a mountain road with sharp bends. | The road is smooth. The ground does not come through it. |
| J11 | Look at the lines and the asphalt while you stand and while you drive. | They look worn and real. They do not flicker. |
| J12 | Drive through a village and a town centre. | Roads have a believable width. Pavements lie beside the town streets, not beside forest roads. |
| J13 | Drive both directions of a town street with a green strip or a wall between them, best on a slope. | Each direction is a road of its own, beside the strip. You feel no step, and you do not drive on the other direction. |
| J14 | Find a wide bridge that goes on in a narrower road. Drive over its end in both directions, close to the guardrail. | The bridge gets narrower evenly, and the guardrail follows its edge. No wheel falls, and nothing stops you. |
| J15 | Leave a motorway at an exit and enter it again at an entry, once at 120 km/h and once as fast as you can. Change between the lanes beside the ramp. | The slip lane begins and ends softly. You feel no step and no gap between the motorway, the slip lane, the barred area and the ramp. |
| J16 | Stand in the slip lane of an exit and of an entry. Look at the lines, the arrows and the barred area. | They look like on a real motorway. You see early which lane leaves. |
| J17 | Drive towards an exit at 300 km/h and look at the lines and the barred area far ahead. | They do not flicker, and the picture stays smooth. |
| J18 | Settings, "World": switch on "Roundabouts and road humps". Drive over a speed table by car, at 30 and at 50 km/h. | The car goes up and down softly. It does not jump at the edge. |
| J19 | Do J18 with the motorbike, and drive over a round hump or a cushion too. | You feel each one. The bike stays on the road and does not shake. |
| J20 | Stop before a speed table with a zebra crossing and look at it from the side and from above. | You see that it is higher than the road. The crossing lies on top, the white triangles look real, and nothing flickers. |
| J21 | Drive over a raised junction from each street. | The whole junction is one flat level. You feel only the ramps. |
| J22 | Drive ten minutes on motorways and look at the right edge of the road. | The hard shoulder is wide on some roads, narrow or missing on others. It changes slowly, and you feel no step on it. |
| J23 | Drive on a motorway where it gets one lane more and one lane less, on the right lane at 120 km/h. | The new lane opens softly. The left edge runs straight on, and nothing pulls the car to the side. |
| J24 | Stop at an exit and look at the ground right of the road and of the ramp. | It is asphalt like the road. You see no paving stones beside the motorway. |
| J25 | Drive through a town on wide streets with a strip or an island in the middle, in both directions. | Each half of the street is as wide as the asphalt that you see around it. No lane lies on the strip or on the pavement. |
| J26 | Drive past a short traffic island, slowly and then at 60 km/h. | The two halves go around the island and do not lie on each other. The road has no step, and the way around the island feels soft. |
| J27 | Look from above at a place where a street splits into two halves, and at one where a half gets one lane more. | The edges run on in smooth curves. You see no sharp corner and no paving stones on the lanes. |
| J40 | With a map built with `--osm`: fly over a football ground that you know, then walk on it. | The pitch has the right place, size and direction. The goals stand at its ends, and the lines do not flicker. |
| J41 | Compare a grass pitch, a pitch of artificial turf and a small hard court. | You see at once what each is made of. None lies on a road or in a building. |
| J42 | Look at a football pitch on sloping ground from the side. Then start a race near it. | The pitch follows the ground without holes. It is still there in the race. |
| J43 | With a map built with `--osm`: walk over a multi-use court that you know, then over a basketball court. | Size and direction are right. The multi-use court has goals and baskets, and you can tell the lines of the sports apart. |
| J44 | Fly over a tennis ground and a beach volleyball court that you know. Then stand beside a net. | The number of courts, their places and the floor are right. The net has the right height. Fences stand only where there are some. |
| J45 | With a map built with `--osm`: walk over a hockey rink and a skatepark that you know. | The rink has boards with round corners and two goals. The ramps of the skatepark are made up: they stand inside it and look possible. |
| J46 | Fly over a running track that you know. Then open "Edit map", "Place objects" and place a running track, a rink and a tennis court. | The lanes follow the real ring, and the pitch inside is whole. The placed ones look like those of the map, and nothing flickers. |
| J47 | With a map built with `--osm`: walk through a park that you know, then fly over it. | The lawn is an even green and different from a meadow. The paths are where you know them, and trees and benches stand only once. |
| J48 | Walk over two playgrounds that you know, one small and one large. Look at them from all sides. | The ground is soft, and nothing stands on a path or a road. The equipment looks like real one and has believable sizes. Some of it can be made up. |
| J49 | Open "Edit map", "Place objects" and place a swing, a slide and a play tower on flat ground and on a slope. Then start a race near them. | They are easy to find. No foot hangs in the air, and nothing flickers. They do not stop the car. |
| J50 | Drive towards the entrance of a long motorway tunnel, by day and at night. | You see early where your lane goes. Nothing stands in it, and each mouth looks like a real one. |
| J51 | Drive through a tunnel longer than 5 km in both directions, at 80 to 100 km/h. | You feel no step and no jerk, also where the map loads the next part. The picture stays smooth. |
| J52 | Look at the walls while you drive in the tunnel, then get out and walk along them. | Light walls, lamps, emergency exits, phones and green signs look real. You can read the distances, and nothing flickers. |
| J53 | Drive through three short tunnels and an underpass. | They look as good as before. Nothing hides the road or stops you. |
| J60 | With a map built with `--osm`: fly at about 300 m over an airport that you know. | The runways, their numbers and the yellow lines are sharp and in the right place. Aircraft stand on the stands, and nothing flickers. |
| J61 | Drive from the grass onto a runway, along it at full speed, and over a taxiway to the aircraft. | You feel no step, and the car is as fast as on a road. The marks look like on a real runway. |
| J62 | Look at a small airfield with a grass runway from the air and from its end. | You see at once where the runway is. Its white corners and marks lie on the grass. |
| J63 | Set the night. Fly at about 200 m towards the runway of a large airport, then stand on it. | The runway and the taxiways are lines of small lights: white, green, red and blue. They do not flicker, and none is too bright. |
| J64 | Look at the same place by day. | The lamps are small and do not disturb. The windsock looks real. |
| J65 | Drive against the fence of an airport, then along a road that goes through it. | The fence stops the car, and you see it in time. The road is open. |
| J66 | With a map built with `--osm`: stand on the apron of a large airport, then drive along its terminals. | The terminals and piers have long rows of glass and bands of metal, not the windows of houses. Nothing flickers when you drive. |
| J67 | Look at the hangars from the apron and from behind. | You see at once that they are hangars: metal walls, and large doors on the side of the apron. |
| J68 | Look at the control tower from the ground and from the air, then by night. | Its cabin at the top is of glass, on a plain tower. By night only a weak light is in it, and the terminals are lit. |
| J69 | Look at the aircraft beside a terminal, from the ground and from about 100 m above. | A boarding bridge goes from the front left door of some of them to the building. None goes through an aircraft or ends in the air. |
| J70 | With a map built with `--osm`: drive ten minutes on motorways, over exits, entries and junctions. | A guardrail stands on both sides, outside the hard shoulder. None stands on a road or closes a ramp. |
| J71 | Drive against the guardrail at a small angle, at 120 and at 300 km/h. | The car slides along it. It does not stop dead, jump over it or get stuck, also where a bridge begins. |
| J72 | Drive on a motorway at 120 km/h, by day and at night, and look at the guardrails far ahead. | They look like steel on posts. They do not flicker, and the picture stays smooth. |
| J73 | Look at a noise barrier and a guardrail beside a normal road that you know. | They have the right place and a believable height, and leave every side road open. |
| J80 | Drive towards a place where a motorway parts into two, at 120 km/h. Take the left way, then do it again and take the right one. | You see early which lane goes where. Your lane runs straight on past the barred area, and you feel no step. |
| J81 | Drive where two motorways become one, once from each side. | The barred area ends softly between the two. No lane ends without a sign of it, and nothing pulls the car aside. |
| J82 | In a free drive, drive into a large car park, along the lanes and out again. | You see at once where the way in is. There is room to turn between the rows, and no car stands in your way. |
| J83 | Walk through a car park. Look at the lines and the cars from near. | The lines lie flat on the ground and do not flicker. The cars stand between them, in several shapes and colours. |
| J84 | Fly over a large, a small and an oddly shaped car park that you know. | The rows look believable for the shape. No car is on a road, a path or the grass beside it. |
| J85 | Drive a race past a car park, once as an arcade race and once as a realistic one. | Arcade: the car park has its lines and no cars. Realistic: the cars are there and stop you. |
| J90 | On a map built with this version: drive along a vineyard on a slope, then walk into it. | The rows are straight, stand on the ground and leave roads, paths and houses free. They look like vines. |
| J91 | Fly away from a vineyard, up to 1 km, and slowly around it. | You see no line where the vines end and the bands of the ground begin. Nothing flickers, and the plots look natural. |
| J92 | Look at the same vineyard in winter, with "Xmas Edition" and at night. | Each picture fits: bare vines on their wires, snow between the rows, dark at night. |
| J93 | Open the game with `?garages=lugano-piazza-castello` and drive down the round ramp to both floors. Park, and drive out on the inner lane. | You find the way without help. The camera shows the car all the time, and nothing stops it in the lanes. |
| J94 | In the same garage, get out, walk up the stairs and look from the square down into the ramp. Do it at night too. | You see no sky and no grass in the hole. The light looks like that of a garage, by day and by night. |
| J95 | Open the garage of J93 on a map with walls beside the roads. Drive in from the street, then look at the ends of the walls nearby. | No wall of the map stands in the way in. The other walls are whole, and their ends are closed. |
| J96 | Drop the zip of an object with a garage on the game ([how to write one](make-an-object.md#an-underground-garage)). Close the tool with Escape, and drive in. Then remove the object while you stand in the hall, and walk out. | The game takes you to its place. The ramp fits the street and the hall its building. The garage closes only after you have left it. |
| J97 | Drive the go-kart along a footpath over two or three small bridges, slowly and fast. Then look at one from the side. | It looks like a footbridge: planks, a railing on both sides, clean ends at the banks. You feel no step, and nothing stops you at its ends. |
| J98 | Open the game with `?garages=straight`, then with the garage of J93. Drive in from the street and out again, by day and at night, at high and at lowest quality. | The ramp is as dark as the road before it. Floors look like asphalt and walls like concrete. You see all lines and the low walls. |
| J99 | Drop the zip of an object whose garage has a level way in ([the second example](make-an-object.md#an-underground-garage)). Drive in, turn around, and drive out slowly. | The edges of the door are calm, near and far. You see no gap beside the door. You see the car all the time, and the camera comes out through the door without a jump. |
| J100 | Drive the car, the motorbike and the go-kart against the railing of a small bridge of a path in a free drive, at a small and at a large angle. Then drive on, and back. | You stay on the bridge and slide along the railing. Nothing shakes or throws you, and you always get away. |
| J101 | With the garage of J93 open, make a race whose start line is on its ramp. Load the game again, go far away, and start the race from the list. Do it on the split screen too. | The vehicle stands on the ramp, facing the right way, and does not drop. The start feels as quick as that of any other race. |

A map built some time ago does not have the newest roads. Build its roads again first: [Rebuild some layers](../tools/blocks/README.md#rebuild-some-layers).

## K: Streets with survey data

You need a map block that was built with `--survey`: [Cadastral survey](../tools/blocks/README.md#cadastral-survey). For most tests, the same block without the option is a good comparison.

| No. | Do | You must see |
|---|---|---|
| K1 | Drive streets that you know in a village. | Narrow and wide places are as in reality. The width changes softly. |
| K2 | Look at a town from 50 m above. | Pavements, islands and squares have their real shape. |
| K3 | Walk through the same town. | Pavements and yards join the road well. No car is parked on an island. |
| K4 | Drive a road with walls on a slope, by day and at night. | The walls look like stone or concrete. Their tops run evenly, they stand in the ground, and none is on the road. |
| K5 | Drive into a wall in a bend, slowly and at 100 km/h. Then do it with the motorbike. | You slide along the wall and lose speed. You do not stop dead, and you do not go through. |
| K6 | Drive a saved race on a road with walls. | The walls help or disturb as on a real road. No wall blocks the way. |

## O: Streets with OpenStreetMap data

You need a map block that was built with `--osm`: [Street objects from OpenStreetMap](../tools/blocks/README.md#street-objects-from-openstreetmap). Use a town that you know.

| No. | Do | You must see |
|---|---|---|
| O1 | Drive through the town. Look at the crossings. | They are where they really are. In Switzerland they are yellow. |
| O2 | Look at street lamps by day. Then switch on "Night". | They stand beside the road and light it, as in reality. |
| O3 | Stop at a junction with traffic lights for one minute. | The lights look at the drivers. They change slowly, and crossing roads are not green together. |
| O4 | Look at bus stops, also on a slope. | Sign, shelter and bench stand well. The shelter reaches the ground and is open to the street. |
| O5 | Look at benches and fountains in a park and on a square. | They look good and stand at sensible places. |
| O6 | Drive streets with parked cars. | The cars stand in the parking areas, in the right direction. You have room to pass. |
| O7 | Look at a paved square. | The paving has its real shape, with lawns and trees in it. |
| O8 | Drive a motorway junction with exits of one and of two lanes. | Each exit has its real number of lanes. |
| O9 | Drive where a road gets one lane more or less. | It gets wider or narrower evenly. The lines follow. |
| O10 | Drive a main road with two lanes in one direction and one in the other. | The solid line lies between the two directions. |
| O11 | Drive through a junction or a roundabout that was rebuilt in the last three years, on all of its roads. | The roads are the new ones. Old and new roads meet without a step or a gap, and no piece of the old junction is left. |

## T: Trains

You need a map with a railway station and the layer `rails`. A map block that you build now has it. To add it to an older block, run `npm run blocks -- build --blocks <id> --layers rails --yes`, with `--map-dir` for a copy: [Rebuild some layers](../tools/blocks/README.md#rebuild-some-layers).

| No. | Do | You must see |
|---|---|---|
| T1 | Fly to a station. Walk along the tracks. | Rails, sleepers and stones look right. The tracks of a switch join well. |
| T2 | Drive over a level crossing. | The rails lie in the road. You feel no step. |
| T3 | Look at a railway bridge from the side. | The track lies on the bridge. It does not float. |
| T4 | Walk around a waiting train. | The train looks good from near. It stands on the rails, at the platform. |
| T5 | Stand anywhere beside a waiting train and look at it. Look to one end, then to the other. Press V. Ride to the next station. | A label at the train says the key and where it goes. It changes with your look. The first times, a line under it says how to go the other way. The train goes that way. While you ride, you see the next station and the speed. It starts and brakes softly, and the cars follow the bends. |
| T6 | While you ride, look around with the mouse. Ride through a tunnel. | The view is pleasant. In the tunnel you do not get lost. |
| T7 | Press Space, press it again. Press F to fly away. Fly after the train, look at it and press V. Then get off with V. | You understand each message. It is easy to get back to the train while it goes. In the end you stand at a sensible place. |
| T8 | Ride to the end of the line. Get off, look along the train the other way and start it. | The way back is clear without help. |
| T9 | Give a gamepad to a person who does not know the game, near a waiting train. Say nothing. | The person starts the train, stops it, goes on, flies away, comes back and gets off. The label and the line of keys are enough. |
| T10 | On a train, use the keyboard and the gamepad in turn. | The line names the keys or the buttons of the one in your hands. It covers nothing. |
| T11 | Fly to a waiting train. Look at any part of it and press V. | You go with the train at once, seen from outside. You do not land first. |
| T12 | Park your vehicle beside a waiting train. Look at the vehicle, then past it at the train. Press V each time. | You get into what you look at. The label is there only for the train. |
| T13 | On the split screen, one person starts a train and the other one flies beside it. The second one gets on too. Both fly away again. | Each one has an own label and an own line. X (F with the whole keyboard) flies away, as for one player. The train goes on. |
| T14 | Look at a train through a house, and at one far away. | There is no label. |
| T15 | Open the settings (hold Menu on a gamepad), page "World", and switch off "Speed while you ride a train". Ride a train, then drive a car. Reload the page. | There is no speed on the train, also on the split screen. The car still shows it. The game remembers it. |
| T16 | Walk and drive along a street with a tram, in a map from OpenStreetMap (import and build an older one again). Go across the tracks. | The rails lie in the paving, in two narrow strips of concrete, with a bright top. There is no bank of stones. You feel no step. |
| T17 | Quality "High", in the same street: look up at the wires over the tracks, by day and at night, and drive along under them. Then switch "Street details" off and on. | There is a wire over each track, and poles beside the road hold it. No pole stands on a road, on a track or in a house. The wires do not flicker while you drive. The switch takes them away and brings them back. |

## X: Across the Swiss border

You need a map with a strip of open data beyond the border: [Blocks across the Swiss border](../tools/osm-import/README.md#blocks-across-the-swiss-border-strip).

| No. | Do | You must see |
|---|---|---|
| X1 | Fly along the border. | The ground has no step. Forest and fields go on. |
| X2 | Drive over the border on a small road, a bridge and a motorway, both ways. | The road goes on without a step or a sharp bend. |
| X3 | Drive through the customs buildings. | The way is free. The buildings do not look cut. |
| X4 | Compare the houses of both sides from above. | They look like one region. |
| X5 | Press M. Zoom from far to near at the border. Then look at the minimap. | The border is easy to see. You do not take it for a road or a route. |
| X6 | Look at a crossing on each side. | It is yellow in Switzerland and white on the other side. |

## I: Screens and languages

| No. | Do | You must see |
|---|---|---|
| I1 | Settings, "World", "Language": choose a language that you speak well. Read all pages of the settings. | The texts sound natural and are right. They fit into their place. |
| I2 | In this language, use the map, the race editor and drive a race. | The same. Also the short messages are clear. |
| I3 | Press H three times, on foot and in the car. Scroll the full help with the wheel. | You find a key quickly. The boxes do not hide what you need. |
| I4 | Read the messages at the top right while you play. | You have time to read them. They do not disturb you. |
| I5 | Open each panel in a small window (1280 × 720). | Nothing is cut or lies over other texts. |
| I6 | Open the game on a phone (use the `Network` address). Open the settings with the button. | You can read all and use it with a finger. |
| I7 | With a keyboard that is not English: look at the keys in the help. | The names are the letters on your keyboard. |
| I8 | Give the game to a person who does not know it. Say nothing. | After five minutes the person can drive and use the map. |
| I9 | On a phone that never ran the game, open it and fly for a minute. Look at Settings, "Graphics". Tap a field and some small buttons. | The picture moves smoothly, the quality is "Lowest". The page does not zoom, and each tap hits. |
| I10 | On a phone, land, walk, get into the car and drive for five minutes. Look around while you drive. | The thumbs find the stick and the pedals without looking. Steering is fine enough to stay on the road. |
| I11 | On a phone, start a race from the map's list and finish it. Do it upright and sideways. | You need no key. No box is under your thumbs, the notch or the home bar. |
| I12 | On a phone, hold the throttle and go to another app, or lock the screen. Come back. | The car rolls to a stop. The controls work at the next touch, and you hear the engine. |
| I13 | On a phone, move and zoom the map with one and two fingers. Tap a destination. | The map stays under your fingers. A tap hits, and moving never sets a destination. |
| I14 | On a tablet, walk, drive and use the map. | You reach all controls with your thumbs while you hold it. |
| I15 | Switch on the frame-rate box and drive. Click the small icon after the coordinates and paste the text somewhere. Do the same with only the coordinates switched on. | Both boxes are small and easy to read. The icon does not move while the numbers change. You see that the copy worked. |
| I16 | Open the game in a browser profile that never ran it. Fly, land, and get into the car. Press H on foot. | No big box covers the picture. A short note says how to see all keys, and you had time to read it. H shows them at once. |
| I17 | Switch on the frame-rate box. Fly, then drive fast. Then make the window half as wide. | The box is wide and low and easy to read. It does not tremble while the numbers change, and it never lies under the compass or the menu. |
| I18 | Open the map in a small and in a large window, and on a phone. Look at the lower right corner. | One quiet line names the makers of the map data. You can read it, and it does not disturb you. |
| I19 | Click "Credits" in this line. Read the page to the end, in a language that you speak well. | The page is friendly and easy to read. You understand who made the map, the models and the sounds, and each link goes where it says. |
| I20 | On the map, open a race of your own and move the map. Open the menu beside "Races", change a setting, and close the page. Do it again on a phone. | You find the menu at once. The page lies over the map. After it the map, the race and the list are as you left them. |
| I21 | In a published map, open Settings, "Saved maps". Read the names of areas that you know. Search a canton by its two letters, then click an area. | Each name fits its area: you would call it so. The canton is in two letters, like "TI". The map shows the area. |

## G: Gamepad

| No. | Do | You must see or feel |
|---|---|---|
| G1 | Connect the pad. Press a button. Press Menu. | A message says that the pad is active. The layout on the screen fits your pad. |
| G2 | Walk and look around with the sticks. Then release them. | The control is fine and even. The view does not drift. |
| G3 | Drive with the triggers. Press them only a little. | You can control throttle and brake finely. |
| G4 | Steer at low and at high speed. | It is precise and not nervous. |
| G5 | Ride the motorbike. Lean with the right stick. | You can hold a wheelie. |
| G6 | Drive into a wall. Drive through a checkpoint and a finish. | The pad shakes: strong, short, and a little longer. |
| G7 | Hold the throttle. Pull out the pad or switch it off. | The car rolls to a stop. A message tells you. |
| G8 | Use the map with the pad only: move, zoom, set a point, teleport. | You need no mouse. |
| G9 | Hold Menu to open the settings. Change some settings with the pad only. | You always see where you are. |
| G10 | Edit a race in 3D with the pad only. | You can add, choose, change and save checkpoints. |
| G11 | Settings, "Gamepad": change the look speed, the steering and the dead zone. | You feel each change. |

## V: VR headset

Start: [Quest 2](../viewer/README.md#quest-2). Stop at once when you feel sick, and write that down.

| No. | Do | You must see or feel |
|---|---|---|
| V1 | Open the `Network` address on the headset. Press "Enter VR". | The world appears around you. |
| V2 | Stand still. Look at the floor, a door and your height. | The sizes are right. The floor is at your feet. |
| V3 | Walk with the left stick for two minutes. Turn with the right stick. | It is comfortable. The picture does not shake. |
| V4 | Press A on the right controller. Walk for 30 seconds. Note the numbers. | The picture is smooth. The goal on a Quest 2 is 72 pictures per second. |
| V5 | In a house: press X, then Y on the left controller. | The roof goes and comes back. You go to the next floor. |
| V6 | Press B on the right controller. | You can read the panel. |
| V7 | Switch on "Night", then "Snowing". Enter VR again. | Both look right in both eyes. They are comfortable. |
| V8 | Leave VR. | The normal game goes on with the quality from before. |

## P: Two players

| No. | Do | You must see |
|---|---|---|
| P1 | At a race start, click the name of the driver. Add the second person. | Both of you understand the box without help. |
| P2 | Drive the race in turns. Press P before each start. | You always see whose turn it is. |
| P3 | After some runs each, open "All times". | You see at once who is faster. |
| P4 | With two gamepads: menu ☰, "Split screen". Each presses a button, then start and drive ten minutes together. | Nobody needs help to join. Each drives only their own vehicle, and both pictures stay smooth. |
| P5 | The same with one gamepad and the keyboard. | Each knows at once which half of the screen is theirs. |
| P6 | Two people on one keyboard. In the dialog, hold all the keys that you both need, then drive. | You understand which keys are yours. The keys that light up show you if this keyboard is good enough. |
| P7 | On the split screen, drive side by side, then far apart. One drives into a tunnel, also at night and with snow. | Each picture has its own light, and nothing flickers. You see the headlights of the other one on the road. |
| P8 | On the split screen, switch one gamepad off. Go on with it, switch it off again and end the split screen there. | You understand the box without help. Afterwards one player goes on as before. |
| P9 | On the split screen, drive to the start of a race and start it. Drive to the finish, then again. Use only the gamepads. | Nobody needs help. You always know what to press, and the countdown is fair for both. |
| P10 | Race close together, and pass each other often. | You always know who is first, and by how much. The other vehicle never hides the road from you. |
| P11 | One of you finishes far behind the other one. | The one behind knows at once that the race is decided, and what they can do now. The result is easy to read from the sofa. |
| P12 | Away from every start, open the list of races with the gamepad and choose one. After it, take "Another race". | You find the race fast, and both of you know what happens. |
| P13 | Make the window high and narrow, and drive a race. | Both of you can read everything, and nothing covers the road. |
| P15 | In the dialog of the split screen, both type a name, correct one of them, and choose a vehicle and a colour. Load the game again and open the dialog. | You find out without help how to type and correct a name. The wrong one is not in the list. Names, vehicles and colours are there again. |
| P16 | Now change places on the sofa: change sides in the dialog, once with the mouse and once with the gamepads only. | It takes a few seconds, and nobody has to think about it. Each vehicle comes along with its name. |
| P17 | Finish a race for two. Without the mouse, each of you moves to the other button and back, with the stick and with the D-pad, and one of you presses it. | From the sofa you see at once which button is chosen. One push is one step. |
| P18 | With gamepads only: start the split screen from the menu, choose names and vehicles, drive a race, end it before the finish, and end the split screen. | Nobody needs the mouse. You always see at once which button is chosen, and nothing ends by accident. |
| P19 | Drive a race alone, and the same race on the split screen with typed names, one of them your name as the driver. Then open "All times" of the race. | You see at once who is faster. You find out what the small mark at a time means, and nobody is there twice in one category. |
| P20 | On the split screen, listen while both drive: first the same vehicle, then two different ones. One of you stops and starts again. | You can tell the two vehicles apart. It is never too loud, never crackles, and does not tire the ears. |
| P21 | Load the game again. As soon as you can, open the menu and start the split screen. Both press the gas all the time. | A loading screen comes at once. When it goes, both pictures are complete, and both of you can drive. |
| P22 | On the split screen, drive apart, then find each other with the small map. Do it again with the small map off in the settings. | You always know where the other one is and how far. You can read the distance while you drive, and nothing disturbs you. |
| P23 | On the split screen, look at all boxes of your half while you drive, and open your map. | You read everything without searching. You know at once which arrow on the map is you. |
| P24 | With one player and a gamepad, drive and press D-pad up. Choose a place on the map and close it with the same button. | The map opens and closes at once, and you drive on. Nothing else happens when you press the button. |
| P25 | Open Settings, "Gamepad", and look for the button of the map. | You find it fast, and you understand where each button works: walking, flying or driving. |
| P26 | Drive alone with a gamepad. Then press a button on a second gamepad. | A short note says where two can play. It comes only once, and you find the entry at once. |
| P27 | On the split screen, one of you opens the map and chooses a destination while the other one drives. Then both open the map. | Each controls only their own map, and finds the buttons without help. The picture of the one who drives stays smooth. |
| P28 | On the split screen, one of you teleports far away from the map. The other one drives fast all the time. | Only one half shows the loading screen. The other picture does not stop or jerk. When the screen goes, the new place is complete. |
| P29 | After such a teleport, answer "Teleport too?" once with yes, once with no, and once not at all. | You have time to read and to answer while you drive. After yes you stand beside the other one. |
| P30 | On the split screen, each of you chooses another vehicle, model and colour while the other one drives: once with gamepads, once with both halves of the keyboard. | You find the button without help. You see the change at once, and nothing disturbs the one who drives. |
| P31 | On the split screen for the first time, both take the same kind of vehicle. Drive close to each other. | You always know which vehicle is yours. |
| P34 | On the split screen, drive a race with a ramp at the finish, or a little after it. Do it once close together and once far apart. | You both enjoy your jump to the end, and the result never covers it. Who is first knows at once that they are at the finish. You do not wait longer than you expect. |
| P40 | On the split screen, one of you flies (R3, or 1 / 0 on the keyboard) and follows the other one, who drives over jumps. | You find the buttons without help. It is easy to follow the vehicle and to look at it. |
| P41 | One of you flies very fast over new areas. The other one drives fast in another direction all the time. | The driver's picture stays smooth, and the road is always there in time. |
| P42 | Leave the vehicle to fly in the middle of a jump. Later get in again, once above a road and once far from every road. | The empty vehicle lands and stays there. You are back on a road, or a note says why not. |
| P43 | One of you flies away from the vehicle of the other one, and comes back. | The engine gets quieter and louder without a jump. The driver still hears their own vehicle well. |
| P44 | Open the dialog of the split screen with two gamepads. Type a name, choose vehicles, and both press all buttons and push the sticks. Then start. | It never starts before you want it. You find out without help how to start with the gamepad. The typed name is there while you drive. |
| P45 | Open the game as in J93. One of you drives into the garage, the other one stays on the street above it. | Each of you sees the right picture: the hall below, the closed street above. |
| P46 | Each of you puts a hill in front of the own vehicle (G and K, or right on the D-pad). Jump over both, and take away the one of the other. | It is always clear what the key will do. The hills are easy to see in both parts. |

## H: House

For H1 to H5, start the game without a map: `USER_DIR=data/user-test-guide npm run viewer:dev -- --port 5180`. This shows the sample house. If you started it before, first build it again: `npm run house -- build examples/sample-house`. For H19 and H20, import your own drawing with its furniture first ([guide](build-your-house.md)). For your own house: [house schema and tools](house-schema.md).

For H14 and H15, start with a map and the sample house: `USER_DIR=data/user-test-guide HOUSE_DIR=examples/sample-house MAP_DIR=data/ch MAP_START=2704-1088 npm run viewer:dev -- --port 5180`. Fly over an open field, press M, then "Edit map", "Your house".

For H16, give the person only the guide and a map. It takes about half an hour.

| No. | Do | You must see |
|---|---|---|
| H1 | Walk through all rooms and doors. | The rooms have the right size. You do not get stuck. |
| H2 | Walk up and down the stairs. Then press G. | Both ways feel smooth. |
| H3 | Press R. Fly over the house. | You can look into the rooms from above. |
| H4 | Look at the light in the rooms and on the floor. | It looks like sunlight through the windows. No light comes through a wall. |
| H5 | Look at walls, corners and ceilings from near. | No gaps and no flicker. |
| H6 | With a map and your own house: look at the house from all sides. | It stands well on the ground, at its real place, in the right direction. |
| H7 | Walk through your own house. Compare it with the real one. | Rooms, doors, windows and stairs are at their place. |
| H8 | Stand in the house at night. Look out of a window. | The room is light, the land outside is dark. |
| H9 | Walk slowly through some doors. Read the line at the top left. | It names the room that you are in. It does not jump between two names in a doorway. |
| H10 | Walk through the front door and the inner doors, from both sides. | Each door opens before you reach it and closes behind you. It turns free of the wall. |
| H11 | Look at the windows from inside and from outside. | Frames and glass look real. You can see through the glass. |
| H12 | Look at the railings of the stairs, from below and from the upper floor. | They look real, stand on the steps and leave the way free. |
| H13 | Fly around the roof. Look at its edges, and at the walls under it. | The walls end at the roof. No gaps, and no wall comes through the roof. |
| H14 | Place the house by hand with the mouse and with the keys. Save it, load the page again, walk in. | The house goes where you want, in small steps. The ground and the trees follow. After the reload it stands at the same place. |
| H15 | Do H14 with a gamepad. | You find every step in the panel. Moving and turning feel right. |
| H16 | Ask a person who is no programmer to follow [Build your own house](build-your-house.md), parts 1 and 2. Do not help. | The person walks through the sample house, also on the map. No step is missing or unclear. |
| H17 | Walk through the living room and the upper floor of the sample house. Look at the furniture from all sides. | The pieces look right and stand on the floor. Nothing flickers. The glass of the cabinet is see-through. |
| H18 | Walk into the table, over the carpet and around the chairs. | Furniture stops you, the carpet does not. You do not get stuck. |
| H19 | With your own drawing: compare each room with the 3D view of Sweet Home 3D. | Each piece has the right place, size, direction and colour. The import named each one that is missing. |
| H20 | Walk through your own furnished house, through every door. | You reach every room. The picture stays smooth. |

If your house has furniture, look at it in H7 too: doors open when you come near, and you cannot walk through solid furniture.

## U: Installation and map build

Do this group before a release. The downloads and builds take from minutes to hours.

| No. | Do | You must see |
|---|---|---|
| U1 | On a second computer or in a new folder: follow the [README](../README.md#run-it-locally), step 1 to 3. Do only what it says. | The sample house opens. No step is missing or unclear. |
| U2 | Go on with step 4, "Fast path, a small square". | You always know what happens and how long it takes. At the end you can drive. |
| U3 | Open `/blocks.html`. Choose a block, download it and build it. | You understand colours, sizes and progress. The block is in the game after a reload. |
| U4 | Build a place outside Switzerland that you know: [osm-import](../tools/osm-import/README.md). Drive there. | You recognise the place. |
| U5 | Run `npm run play` without a name. | You can choose a map, and the browser opens. |
| U6 | Open the game in another browser, for example Firefox. Drive for five minutes. | It looks and feels the same. |
| U7 | Run `MAP_DIR=data/<your map> npm run example:dev`. Open `http://localhost:5190/` and the menu at the top right. | The pages of the example fit the look of the game. |
| U8 | Run `npm run object -- show examples/objects/wooden-fountain`. Turn the view. | The fountain, the person and the car have believable sizes. You understand the arrow for the front. |
| U9 | Make a small object of your own with [the guide](make-an-object.md), with an AI if you like. Make one mistake and check it. | You always know what to do next. The message tells you how to correct the mistake. |
| U20 | Set `WORKSHOP_URL` and start the game. Open the settings, "Workshop objects", and take all objects. Load the game again as it says, and go to one of them. | You always know what happens. The object has the right size, and stands on the ground at its real place. |
| U21 | Drive a race that you know past an object that is an obstacle. | It fits the street, you see it early enough, and the picture stays smooth. |
| U22 | Do U20 on a phone, in another language of the game. Open "Authors and licences" too. | The texts are clear and natural in that language. You reach every button with a finger. |
| U23 | Start the example host as in U7 and make a race. Look at the button "Hello" in its row of "My races", and at the right of the race's name in the editor. Do it on a phone too. | You see it at once, and its glow is calm. The row is still easy to read. |

## Change this guide

- A change that a person must see adds a test here, or changes one. The pull request names the numbers to do.
- First ask: can a script test it? Then write a [browser test](../viewer/README.md#browser-tests), not a manual one. "The setting is saved" is for a script. "The snow looks natural at 100 km/h" is for a person.
- A new test gets the next free number of its group. Never give a number a new meaning: when a test changes completely, delete it and add a new one.
- One line for each test, at most three short steps, in simple English. No place names and no private data: write "a motorway junction", not which one.
- A new group has 10 to 15 minutes of tests and says what you need.
