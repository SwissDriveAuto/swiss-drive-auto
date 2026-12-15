# Recorded engine sounds

The viewer has built-in engines made in code (`src/engine-sound.ts`). Recorded engines can be added here and are then offered on the settings page (Driving and sound → Car engine / Motorbike engine, marked "recorded"); the built-in engines stay as the fallback.

A recorded engine is a few seamless loops of the engine held at a steady speed (for example at 1000, 2500, 4000, 5500 and 7000 rpm, under load). The viewer plays the two loops nearest to the engine's speed, crossfaded, each faster or slower to match it, and keeps the built-in gearbox, tyres, wind and landings.

1. Put the loops in a folder here, for example `sounds/v8-sports/1000.ogg` … `7000.ogg` (Ogg, MP3 or WAV; mono is enough).
2. List the engine in `packs.json` (the first car pack is the default car engine; recorded engines are offered before the built-in ones):

```json
[
  {
    "name": "V8 sports car",
    "vehicle": "car",
    "credit": "author, source URL, licence",
    "loops": [
      { "file": "v8-sports/1000.ogg", "rpm": 1000 },
      { "file": "v8-sports/4000.ogg", "rpm": 4000 },
      { "file": "v8-sports/7000.ogg", "rpm": 7000 }
    ]
  }
]
```

`vehicle` is `car` or `bike`. `idle` and `redline` (rpm) are optional; by default they are the lowest and the highest loop.

Only add recordings whose licence allows it (CC0 or a licence you follow, with the credit in `credit`), and commit them only when the licence allows redistribution.

## Shipped packs

- `oga-car/`: "racing car engine sound loops" by domasx2, https://opengameart.org/content/racing-car-engine-sound-loops, CC0, cut from a public-domain pdsounds.org recording. The six files are the original WAVs, renamed `loop_0` … `loop_5`; they differ in pitch only. Their rpm in `packs.json` comes from the measured firing pitch (about 43 Hz for `loop_0`, 60–76 Hz for the others), scaled so the lowest loop is 1700 rpm.
- `oga-car-2/`: "Car Engine Loop 96kHz, 4s" by qubodup, https://opengameart.org/content/car-engine-loop-96khz-4s, CC-BY 3.0 (credit required; also GPL 2.0 / 3.0). `engine-loop-1.wav` is the author's normalized 44.1 kHz version mixed down to mono (changed: mono). One 4 s loop; its main tone is about 87 Hz, set as 2600 rpm.
