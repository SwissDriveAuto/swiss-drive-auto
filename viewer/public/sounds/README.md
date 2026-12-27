# Recorded engine sounds

The engines on the settings page (Driving and sound → Car engine / Motorbike engine / Go-kart engine, marked "recorded") are the recorded packs listed here, in the order of `packs.json`; the first of each vehicle is its default. Each vehicle also has one engine made in code (`src/engine-sound.ts`): it gives the recorded engines their gearbox and is heard while their loops load, or where no packs are shipped; it is offered only then. The go-kart is different: its two engines made in code come first and are always offered (the first, the calm two-stroke, is the default), then its packs.

A recorded engine is a few seamless loops of the engine held at a steady speed (for example at 1000, 2500, 4000, 5500 and 7000 rpm, under load). The viewer plays the two loops nearest to the engine's speed, crossfaded, each faster or slower to match it, and keeps the built-in gearbox, tyres, wind and landings.

1. Put the loops in a folder here, for example `sounds/v8-sports/1000.ogg` … `7000.ogg` (Ogg, MP3 or WAV; mono is enough).
2. List the engine in `packs.json` (the first car pack is the default car engine, the first bike pack the default motorbike engine):

```json
[
  {
    "name": "V8 sports car",
    "vehicle": "car",
    "loops": [
      { "file": "v8-sports/1000.ogg", "rpm": 1000 },
      { "file": "v8-sports/4000.ogg", "rpm": 4000 },
      { "file": "v8-sports/7000.ogg", "rpm": 7000 }
    ]
  }
]
```

`vehicle` is `car`, `bike` or `kart`. `idle` and `redline` (rpm) are optional; by default they are the lowest and the highest loop. Also optional, in place of those of the built-in engine: `gears` (the top of each gear as a share of the paved top speed, from first up), `shiftTime` (seconds without drive while shifting) and `calm` (`true`: the engine gets softer and a little lower when the speed stays the same for some seconds, and is full again with the throttle).

Only add recordings whose licence allows it (CC0 or a licence you follow, with its credit: below), and commit them only when the licence allows redistribution. A pack in this repository gets a row in [`CREDITS.md`](../../../CREDITS.md), which the game shows and a test asks for; a host lists the works of its own packs with the `credits` option ([ENGINE.md](../../ENGINE.md)).

## Where to find engine sounds

This repository is public, so a committed sound file is redistributed to everyone who clones it. Many "royalty-free" licences allow using a sound in a work but not sharing the file itself; such sounds can be used locally or served from your own storage, but not committed. Licences change: check each file's licence page when you download it, and note the source URL and licence in the pack's credit.

Can be committed:

- [Freesound](https://freesound.org): filter the licence to *Creative Commons 0* (or *Attribution*, with the credit). Search for "engine loop", "engine rpm", "car idle", "car rev". Some uploaders publish sets of loops at steady speeds, which suit the crossfade best; the `fs-` packs come from here. A sound's page plays and links a free MP3 preview; the original file needs a (free) login.
- [OpenGameArt](https://opengameart.org): CC0 and CC-BY packs, often already looped; search "engine" or "car". The two `oga-` packs come from here.
- Your own recordings (see below).

Usable, but not to be committed (keep them under the git-ignored `data/` folder or in your own storage):

- [Sonniss GDC game audio bundles](https://sonniss.com/gameaudiogdc): free professional recordings each year, vehicles included; royalty-free in a project, no redistribution of the files themselves.
- [Pixabay sounds](https://pixabay.com/sound-effects/) and [Zapsplat](https://www.zapsplat.com): usable in a work, no redistribution as standalone files (Zapsplat's free tier also asks for a credit).

Not usable:

- BBC Sound Effects: personal, educational and research use only.
- Sounds taken from games, films or videos, whether ripped from the files or recorded from the speakers: both are copies of someone else's recording. A private copy for your own use is not something to publish or host.

Generated: [Engine Simulator](https://github.com/ange-yaghi/engine-sim) by AngeTheGreat simulates an engine physically and plays its sound; recorded at steady speeds it gives loops for a pack. Check its licence for what you may do with what it generates.

### Recording your own

The sound of an engine is nobody's work; a recording you make yourself is yours, so you choose its licence (CC0 or CC-BY makes reuse clear).

- Record on private ground, with the car standing: idle for about 20 s, then about 5 s each held at steady speeds (for example 1500, 2500, 3500, 4500 and 5500 rpm), on and off the throttle if you can.
- One microphone near the exhaust, out of the wind, and one in the cabin give two characters to choose from. A phone in a sock works.
- Ask the owner before recording someone else's vehicle and before publishing it.
- Cut out every voice; do not record people talking.
- Strip the metadata before committing (phone recordings can carry the place, date and device): `ffmpeg -i in.m4a -map_metadata -1 -ac 1 out.ogg`. Name files and folders after the engine (`petrol-4cyl/2500.ogg`), never after a person or place.

## Shipped packs

Authors, sources and licences are in [`CREDITS.md`](../../../CREDITS.md); here is how each pack was made.

- `oga-car/`: cut from a public-domain pdsounds.org recording. The six files are the original WAVs, renamed `loop_0` … `loop_5`; they differ in pitch only. Their rpm in `packs.json` comes from the measured firing pitch (about 43 Hz for `loop_0`, 60–76 Hz for the others), scaled so the lowest loop is 1700 rpm.
- `oga-car-2/`: the work is also offered under GPL 2.0 / 3.0; here it is used under CC BY. `engine-loop-1.wav` is the author's normalized 44.1 kHz version mixed down to mono (changed: mono). One 4 s loop; its main tone is about 87 Hz, set as 2600 rpm.
- `fs-car-4cyl/`: a four-cylinder saloon. Loopable clips at steady speeds, the D6 microphone behind the exhaust: `idle.wav` is "21_500_D6" (sound 162515, no load), `low.wav` "19_500_D6" (162506), `mid.wav` "19_2500_D6" (162509) and `high.wav` "20_6500_D6" (162512), all three at full load. Made from the Freesound MP3 previews: 20 ms cut from each end, looped with an equal-power crossfade (60–150 ms), mono, 44.1 kHz, levelled to about -10 dBFS RMS. The rpm in `packs.json` is the measured firing pitch × 30 (34, 43, 85 and 207 Hz); the uploader's labels (500, 2500, 6500) are approximate.
- `fs-bike/`: a 12 s steady ride at 50 km/h on an unnamed motorcycle; `cruise.wav` is the Freesound MP3 preview, looped with a 200 ms crossfade, mono, levelled (changed: looped, mono, level). Its firing pitch is about 75 Hz, set as 4500 rpm (a twin, or a single at 37.5 Hz, both give that speed). One loop, so a coarse range, as with `oga-car-2`.
- `fs-kart-2stroke/`: a 50 cm³ two-stroke scooter without its speed limiter, the microphone at the exhaust; not a go-kart, but the same kind of engine, and the only free two-stroke found with steady high revs (searched on 2026-12-25: the free recordings of real karts are of whole tracks, or from a pocket). Made from the Freesound MP3 preview: four parts where the engine holds a speed (at 55, 46, 28 and 31 s), each played so that its strongest line stays at one pitch, looped with a 90 ms crossfade, mono, 32 kHz, about -13 dBFS RMS. That line (107, 210, 243 and 320 Hz) is taken as two firings, which gives the rpm in `packs.json`.
- `fs-kart-4stroke/`: a real go-kart with a 6.5 hp four-stroke, running at a steady 12 firings a second (1430 rpm). `1430.wav` is a loop of the Freesound MP3 preview. It has no other speed, so `2300.wav`, `3300.wav` and `4500.wav` are built from it: its single strokes, laid closer together, with the clatter between them; so the tone of the exhaust does not rise as it would when played faster. Mono, 22 kHz, about -13 dBFS RMS.
