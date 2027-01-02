/**
 * The frame loop: what moves, loads and is drawn in each frame and in which order, the boxes with the numbers, and the
 * measurement of the frame rate.
 */
import { Vector3, type Scene, type WebGLRenderer } from 'three';
import type { OpeningBox } from '../../tools/map/tunnels.ts';
import type { ConfirmDialog } from './confirm-dialog.ts';
import { EarlyShaders } from './early-shaders.ts';
import { type EngineSound, type Heard, heardFrom, voicePan } from './engine-sound.ts';
import type { makeGameBenchmark } from './game-benchmark.ts';
import type { makeGameControls } from './game-controls.ts';
import type { makeGameDisplays } from './game-displays.ts';
import type { GameHills } from './game-hills.ts';
import type { makeGameHouse } from './game-house.ts';
import type { makeGameLastPlace } from './game-last-place.ts';
import type { makeGameLoad } from './game-load.ts';
import type { GameMenu } from './game-menu.ts';
import type { makeGameObjects } from './game-objects.ts';
import type { GameOpenPicture } from './game-open-picture.ts';
import type { GameOptions } from './game-options.ts';
import type { GamePause } from './game-pause.ts';
import type { makeRaceDialogs } from './game-race-dialogs.ts';
import { nearOf, seatFlies, seatPosition, type Seat } from './game-seat.ts';
import type { DrawnPixels, GameSettings } from './game-settings.ts';
import type { makeGameSplit } from './game-split.ts';
import type { makeSplitRace } from './split-race.ts';
import type { GameState } from './game-state.ts';
import type { GameTeleport } from './game-teleport.ts';
import type { makeGameVehicles } from './game-vehicles.ts';
import type { makeGameWalk } from './game-walk.ts';
import type { Hud } from './hud.ts';
import type { InputHold } from './input-hold.ts';
import type { Graphics } from './lighting.ts';
import { t } from './locale.ts';
import type { LocationHud } from './location-hud.ts';
import { headingOf, lv95Of } from './location.ts';
import { hide } from './page-writes.ts';
import type { SettingsPage } from './settings-page.ts';
import type { SplitFly } from './split-fly.ts';
import type { makeSplitGuides } from './split-guides.ts';
import type { SplitMaps } from './split-maps.ts';
import { partsOf, VIEW_ANGLE, viewAngle, type Part } from './split-layout.ts';
import type { SplitVehicles } from './split-vehicles.ts';
import { FrameWindow, Measurement, type FrameSummary } from './stats.ts';
import type { TouchControls } from './touch-controls.ts';
import type { WorldView } from './stream-view.ts';
import type { WorldStreamer } from './world-package.ts';

const MEASURE_MS = 30_000;

type RaceDialogs = ReturnType<typeof makeRaceDialogs>;

export interface GameFrameHost {
  options: Pick<GameOptions, 'extraObjects'>;
  game: GameState;
  signal: AbortSignal;
  renderer: WebGLRenderer;
  /** How many pixels are drawn, and the pixel ratio that makes. */
  drawn: DrawnPixels;
  pixelRatio(): number;
  scene: Scene;
  /** The eyes above the feet, m. */
  eyeHeight: number;
  graphics: Graphics;
  touch: TouchControls;
  inputHold: InputHold;
  hud: Hud;
  locationHud: LocationHud;
  /** The lines with the host's version. */
  version: readonly string[];
  /** The crosshair of the race designer. */
  aimEl: HTMLElement;
  /** The line on the screen that says that an object nobody has reviewed is drawn. */
  previewEl: HTMLElement;
  engineSound: EngineSound;
  menu: GameMenu;
  settingsPage: SettingsPage;
  confirmDialog: ConfirmDialog;
  boardDialog: RaceDialogs['boardDialog'];
  playersDialog: RaceDialogs['playersDialog'];
  prefs: GameSettings;
  jumps: GameTeleport;
  /** A pasted text that a plugin still reads may not count any more (game-paste.ts). */
  watchPaste(): void;
  houseArea: ReturnType<typeof makeGameHouse>;
  objectArea: ReturnType<typeof makeGameObjects>;
  vehicleArea: Pick<ReturnType<typeof makeGameVehicles>, 'updateDriving' | 'updateTrains' | 'updateTrainHelp' | 'updateRide'>;
  walkArea: Pick<ReturnType<typeof makeGameWalk>, 'updateDesktop' | 'updateXr' | 'levelLabel'>;
  controlArea: Pick<ReturnType<typeof makeGameControls>, 'pollGamepad'>;
  displayArea: ReturnType<typeof makeGameDisplays>;
  benchArea: ReturnType<typeof makeGameBenchmark>;
  loadArea: Pick<ReturnType<typeof makeGameLoad>, 'worldReaches' | 'reportPosition'>;
  placeArea: Pick<ReturnType<typeof makeGameLastPlace>, 'update'>;
  pause: Pick<GamePause, 'frame' | 'time' | 'picture' | 'fullView'>;
  split: Pick<ReturnType<typeof makeGameSplit>, 'dialog' | 'display' | 'racers' | 'beforePicture' | 'afterPicture'>;
  splitRace: ReturnType<typeof makeSplitRace>;
  splitGuides: ReturnType<typeof makeSplitGuides>;
  splitMaps: SplitMaps;
  splitFly: SplitFly;
  splitVehicles: SplitVehicles;
  hills: Pick<GameHills, 'update'>;
  openPicture: Pick<GameOpenPicture, 'update' | 'light'>;
  /** Says of each vehicle whether it must wait for the map data under it (`Seat.dataHold`); `active`: they drive now. */
  waitForData(now: number, active: boolean): void;
}

export function makeGameFrame(host: GameFrameHost) {
  const { options, game, signal, renderer, drawn, scene, eyeHeight, graphics, touch, inputHold, hud, locationHud, version, aimEl, previewEl, engineSound } = host;
  const { menu, settingsPage, confirmDialog, boardDialog, playersDialog, prefs, jumps, houseArea, objectArea, placeArea, pause, openPicture, split, splitMaps, splitRace, splitFly, splitVehicles, hills, waitForData } = host;
  const { updateDriving, updateTrains, updateTrainHelp, updateRide } = host.vehicleArea;
  const { updateDesktop, updateXr, levelLabel } = host.walkArea;
  const { pollGamepad } = host.controlArea;
  const { playerPosition, heightAboveGround, updateFlyingHud } = host.displayArea;
  const { bench, playMode, placeBenchCamera } = host.benchArea;
  const { worldReaches, reportPosition } = host.loadArea;
  const { seats } = game;
  /** Who does alone what one person does: VR, walking, the teleport, the benchmark, the pause; and whose picture it is while there is one. */
  const seat = seats[0];
  const { rig, camera, desktop } = seat;

  let measurement: Measurement | undefined;
  let lastSummary: FrameSummary | undefined;
  const frames = new FrameWindow(1000);
  let cpuMs = 0;
  let lastRender = { calls: 0, triangles: 0 };

  const formatSummary = (s: FrameSummary): string =>
    t('game.stats.summary', { seconds: s.seconds.toFixed(1), count: s.frames, fps: s.avgFps.toFixed(1), ms: s.avgFrameMs.toFixed(1), low: s.low1Fps.toFixed(1), p99: s.p99FrameMs.toFixed(1), max: s.maxFrameMs.toFixed(1) });

  function measure(ms = MEASURE_MS): Promise<FrameSummary> {
    return new Promise((resolve, reject) => {
      if (game.disposed) return reject(new Error('the game was disposed'));
      // the frames stop with `dispose`: the measurement ends there too
      signal.addEventListener('abort', () => reject(new Error('the game was disposed')), { once: true });
      hud.setNote(t('game.measure.start', { seconds: ms / 1000 }));
      measurement = new Measurement(ms, (s) => {
        lastSummary = s;
        const presenting = renderer.xr.isPresenting;
        const text = t(presenting ? 'game.measure.vr' : 'game.measure.desktop', { summary: formatSummary(s), calls: lastRender.calls, triangles: lastRender.triangles });
        console.info(`[viewer] frame-rate measurement: ${text}`, { ...s, ...lastRender, presenting });
        hud.setNote(text);
        measurement = undefined;
        resolve(s);
      });
    });
  }

  const camPos = new Vector3();

  /** Whether the camera of `s` is inside the house (its lowest level's outline, below the top of the house). */
  function insideHouse(s: Seat): boolean {
    if (!houseArea.house || !houseArea.footprint || (s.driving?.active && !s.view)) return false;
    s.camera.getWorldPosition(camPos);
    const top = houseArea.top(houseArea.house);
    if (camPos.y < houseArea.placement.y + houseArea.footprint.floor - 0.5 || camPos.y > top) return false;
    return houseArea.overHouse(camPos.x, camPos.z);
  }

  /** Whether the vehicle that `s` uses, also where it was left, stands in a tunnel. */
  function inTunnel({ driving }: Seat): boolean {
    if (!driving?.placed) return false;
    const { x, y, z } = driving.vehicle.position;
    return !!driving.world.roads.tubeAt(x, z, y + 0.5);
  }

  /** Where no snow falls within r of (x, z): the tunnels and the house (the box around its lowest level, up to its top). */
  function shelters(x: number, z: number, r: number): OpeningBox[] {
    const found = game.worldPkg?.tunnels?.insides(x, z, r) ?? [];
    found.push(...(game.worldPkg?.garages?.insides(x, z, r) ?? []));
    const houseInside = houseArea.inside();
    if (houseInside && Math.hypot(houseInside[0] - x, houseInside[1] - z) <= r + Math.hypot(houseInside[4], houseInside[5])) found.unshift(houseInside);
    return found;
  }

  let last = performance.now();
  let lastHud = 0;
  let lastEdgeNote = 0;

  /** A soft boundary at the edge of a world package: the walker is held inside, with a note. */
  function keepInside(s: Seat, w: WorldStreamer, time: number): void {
    const p = s.walker!.position;
    const hold = splitMaps.heldAt(s) ?? (s === seat ? jumps.hold : undefined);
    if (!w.outside(p.x, p.z, 2)) return;
    // a joined block whose ground is still loading: a flyer, or a teleport waiting there, stays (a walker is held out)
    if ((s.walker!.fly || hold) && w.loadingAt(p.x, p.z)) return;
    // a teleport waiting over a block of the map that is still opening (teleport.ts holds it, or brings the player back)
    if (hold && worldReaches(p.x, p.z)) return;
    const q = w.nearestInside(p.x, p.z, 2);
    p.x = q.x;
    p.z = q.z;
    s.rig.position.x = p.x;
    s.rig.position.z = p.z;
    if (time - lastEdgeNote > 4000) {
      lastEdgeNote = time;
      if (!splitMaps.say(s, t('game.map.edge'))) hud.setNote(t('game.map.edge'));
    }
  }

  function setNear(s: Seat): void {
    const { camera } = s;
    // (a headset has cameras of its own)
    const near = nearOf(s, renderer.xr.isPresenting ? undefined : game.worldPkg?.garages);
    if (camera.near === near) return;
    camera.near = near;
    camera.updateProjectionMatrix();
  }

  /** Where each picture is on the screen. */
  let parts: readonly Part[] = [];
  let whole = { count: 0, width: 0, height: 0 };

  /** Gives each person their part of the screen and their camera its shape; the free camera of a pause has the whole screen. */
  function shareScreen(): void {
    // (a headset has cameras of its own)
    if (renderer.xr.isPresenting) return;
    const [count, width, height] = [pause.fullView ? 1 : seats.length, window.innerWidth, window.innerHeight];
    if (whole.count !== count || whole.width !== width || whole.height !== height) {
      whole = { count, width, height };
      parts = partsOf(count, width, height);
    }
    for (let i = 0; i < seats.length; i++) {
      const { camera } = seats[i]!;
      const part = parts[i] ?? parts[0]!;
      const aspect = part.width / part.height;
      // (the free camera zooms)
      const fov = pause.fullView ? camera.fov : count > 1 ? viewAngle(aspect) : VIEW_ANGLE;
      if (camera.aspect === aspect && camera.fov === fov) continue;
      camera.aspect = aspect;
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  /** What everybody at the screen hears: the vehicle of each one who drove in this frame. */
  function everyVehicleHeard(): Heard[] {
    // (a headset or the free camera has one picture)
    const beside = parts.length > 1 && parts[1]!.x > 0;
    // (somebody in the air may be far from the others; while all drive, each sits in what is heard)
    const apart = seats.some(seatFlies);
    return seats.map((s, i) => {
      const { driving, controls: input } = s;
      s.controls = undefined;
      const vehicle = driving?.active ? driving.vehicle : undefined;
      const loudness = apart && vehicle ? heardFrom(seats.map((o) => o.rig.position.distanceTo(vehicle.position))) : 1;
      return { vehicle, input, crashed: driving?.kind === 'bike' && !!driving.bike.crash, pan: voicePan(i, seats.length, beside), loudness };
    });
  }

  const views: WorldView[] = [];

  /** What everybody at the screen sees now: the map loads for all of them at once (the same list, filled again). */
  function allViews(): readonly WorldView[] {
    for (let i = 0; i < seats.length; i++) {
      const s = seats[i]!;
      s.rig.updateMatrixWorld(true);
      const v = (views[i] ??= { camera: s.camera, focus: s.rig.position });
      v.camera = s.camera;
      v.focus = seatPosition(s);
      v.flies = seats.length > 1 && seatFlies(s);
      v.drives = !!s.driving?.active && !seatFlies(s);
      if (parts.length > 1) v.height = parts[i]!.height * renderer.getPixelRatio();
      else delete v.height;
    }
    views.length = seats.length;
    return views;
  }

  /** Moves the light, the fog, the sky and the snow to the camera of `s`. `worldDt`: the step of the world. */
  function lightFor(s: Seat, dt: number, worldDt: number): void {
    const pictured = openPicture.light();
    graphics.aim(s.light, s.camera, { heightAboveGround: heightAboveGround(s), indoor: insideHouse(s), gameGround: !game.scenery || game.worldPkg?.look === 'game', shelters, inTunnel: pictured ? pictured.inTunnel : inTunnel(s) }, dt, worldDt);
  }

  /** Draws the picture of everybody at the screen, each in their part: what looks different from each camera is set just before. */
  function drawParts(dt: number, worldDt: number): void {
    const { height } = whole;
    const { info } = renderer;
    // (the numbers of all parts together)
    info.autoReset = false;
    info.reset();
    renderer.setScissorTest(true);
    for (let i = 0; i < parts.length; i++) {
      const s = seats[i]!;
      const p = parts[i]!;
      // (their map or a loading screen is over it)
      if (splitMaps.covers(s)) continue;
      game.worldPkg?.aim(i);
      splitMaps.aim(i);
      lightFor(s, dt, worldDt);
      s.camera.getWorldPosition(camPos);
      game.races?.aim(camPos.x, camPos.z, camPos.y, i);
      // a rider is missing in their own view only
      for (let j = 0; j < seats.length; j++) seats[j]!.driving?.showWhole(j !== i || seatFlies(s));
      split.beforePicture(i);
      // (counted from the bottom)
      renderer.setViewport(p.x, height - p.y - p.height, p.width, p.height);
      renderer.setScissor(p.x, height - p.y - p.height, p.width, p.height);
      renderer.render(scene, s.camera);
      split.afterPicture();
    }
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, whole.width, height);
    info.autoReset = true;
  }

  /** The automatic resolution: all pixels while the world stands still, loads or is measured. */
  function adaptResolution(frameMs: number, still: boolean): void {
    // (a headset has a size of its own)
    if (renderer.xr.isPresenting) return;
    const auto = still || bench.running || !game.loaded ? undefined : drawn.auto;
    auto?.frame(frameMs);
    const share = auto?.share ?? 1;
    if (share === drawn.share) return;
    drawn.share = share;
    renderer.setPixelRatio(host.pixelRatio());
  }

  /** Their map, a loading screen or the box of their vehicle is over the part of `s`. */
  const hidesTrains = (s: Seat): boolean => splitMaps.covers(s) || splitVehicles.busy(s);

  const marks = { frame: false, drivable: false };
  const shaders = new EarlyShaders(renderer);

  /**
   * Performance marks for measurements (`performance.getEntriesByName(...)`): `yourmap:first-frame` once the first
   * frame after the loading screen is drawn, `yourmap:drivable` once the terrain and roads under the player are loaded
   * well enough to drive there (a car could be taken and driven at once).
   */
  function markProgress(): void {
    if (!game.loaded) return;
    if (!marks.frame) {
      marks.frame = true;
      performance.mark('yourmap:first-frame');
    }
    if (!marks.drivable && game.worldPkg) {
      const p = playerPosition();
      if (p && game.worldPkg.drivableAt(p.x, p.z).ok) {
        marks.drivable = true;
        performance.mark('yourmap:drivable');
      }
    }
  }

  /** One frame of the game. */
  function frame(time: number): void {
    const before = last;
    const frameMs = time - last;
    last = time;
    if (frameMs > 0 && frameMs < 1000) {
      frames.push(frameMs);
      measurement?.push(frameMs);
    }
    const dt = Math.min(Math.max(frameMs, 0) / 1000, 0.1);
    const t0 = performance.now();
    const readsPad = !!game.walker && !renderer.xr.isPresenting;
    const padHeld = inputHold.padSilent(readsPad);
    if (readsPad) for (let i = 0; i < seats.length; i++) pollGamepad(seats[i]!, padHeld);
    else touch.update(undefined);
    /** A question or a dialog is over the map, the settings and the menu, and takes the gamepad. */
    const dialogOpen = confirmDialog.isOpen || boardDialog.isOpen || !!playersDialog?.isOpen || split.dialog.isOpen || splitRace.result.isOpen;
    settingsPage.update(performance.now(), padHeld || dialogOpen);
    menu.update(padHeld || dialogOpen);
    const asked = confirmDialog.isOpen;
    confirmDialog.update(padHeld);
    split.dialog.update(padHeld);
    if (game.nav?.mapScreen) game.nav.mapScreen.padPaused = padHeld || dialogOpen || settingsPage.isOpen || menu.isOpen;
    game.nav?.update(performance.now());
    const held = !!jumps.teleporter?.update(performance.now(), jumps.pictureReady) && !!jumps.hold;
    // the pause: nothing moves, and the free camera is drawn
    const still = pause.frame(before, dt, held || bench.running || renderer.xr.isPresenting || !!game.nav?.mapOpen, asked || confirmDialog.isOpen);
    const worldTime = pause.time(time);
    const taken = padHeld || dialogOpen || settingsPage.isOpen || menu.isOpen || still || held || !!game.nav?.mapOpen;
    host.watchPaste();
    splitMaps.update(performance.now(), taken);
    shareScreen();
    split.display.update(parts, seats, split.racers.map((r) => r.name), splitFly.flight);
    splitVehicles.update(performance.now(), taken, parts);
    // (the button that has just answered a question is not for the box under it)
    splitRace.update(padHeld || asked || confirmDialog.isOpen, taken);
    // the map pauses the game too: nothing moves and the 3D view is not drawn behind it
    const mapOpen = !!game.nav?.mapOpen;
    const paused = mapOpen || still;
    // every frame, so the panel goes when the player leaves the vehicle or enters XR
    waitForData(performance.now(), !!game.walker && !paused && !held && !renderer.xr.isPresenting);
    const benchPose = game.walker && !renderer.xr.isPresenting ? bench.pose(performance.now()) : undefined;
    if (game.walker && !paused && benchPose) placeBenchCamera(benchPose);
    else if (game.walker && !paused && held) {
      // held over a teleport's point while the world there loads: nothing moves, the camera looks on
      const h = jumps.hold!;
      rig.position.set(h.x, h.y, h.z);
      // (behind a screen nobody looks round: what they will see is loaded)
      rig.rotation.y = desktop.yaw = game.driving?.active || jumps.hasScreen ? h.yaw : desktop.yaw;
      camera.position.y = eyeHeight;
      camera.rotation.set(-0.12, 0, 0);
    } else if (game.walker && !paused) {
      updateTrains(dt);
      // (also when one player goes on alone in the air, above a vehicle that still falls)
      splitFly.update(dt);
      if (renderer.xr.isPresenting) updateXr(dt);
      else if (seat.driving?.active || seats.length > 1) {
        splitRace.begin(dt);
        const holds = splitRace.holds || jumps.covering;
        for (let i = 0; i < seats.length; i++) {
          const s = seats[i]!;
          const at = splitMaps.heldAt(s);
          if (at) {
            // (the world there loads)
            s.ride = undefined;
            s.rig.position.set(at.x, at.y, at.z);
            s.rig.rotation.y = at.yaw;
            s.camera.rotation.set(-0.12, 0, 0);
          } else if (s.ride) updateRide(s, s.ride, dt);
          else if (seatFlies(s)) splitFly.fly(s, dt, holds || splitMaps.holds(s));
          else if (s.driving?.active) updateDriving(s, dt, worldTime / 1000, holds || s.dataHold || splitMaps.holds(s) || splitVehicles.holds(s));
        }
        splitRace.look(dt);
      } else if (seat.ride) updateRide(seat, seat.ride, dt);
      else updateDesktop(dt);
      houseArea.doors?.update(game.driving?.active ? rig.position : game.walker.position, dt);
      houseArea.interior?.update(game.driving?.active ? rig.position : game.walker.position, dt, houseArea.roof?.visible ?? true);
      if (game.scenery) for (let i = 0; i < seats.length; i++) setNear(seats[i]!);
    }
    // (the trains stand, and are drawn for the free camera)
    if (still) updateTrains(0);
    // (the free camera flies out of a garage; a picture that is opened has its own)
    if (still && game.scenery && !seat.view) setNear(seat);
    if (!paused && !held && !dialogOpen) (objectArea.placer ?? houseArea.placer)?.update(performance.now());
    if (game.scenery?.update) {
      if (game.worldPkg && !benchPose && !still) for (const s of seats) if (s.walker && !s.driving?.active) keepInside(s, game.worldPkg, time);
      if (game.loaded) reportPosition(time);
      jumps.coverWorld();
      game.scenery.update(allViews(), performance.now(), pause.time(performance.now()));
    }
    // (also once more after the last one is gone)
    if (options.extraObjects || objectArea.ownObjects.size || !previewEl.hidden) objectArea.markPreview();
    if (game.worldPkg && (objectArea.scene || objectArea.mappedPitches)) {
      const { eyes } = game.worldPkg;
      objectArea.scene?.update(eyes, game.worldPkg);
      objectArea.mappedPitches?.update(eyes, game.worldPkg, objectArea.scene, graphics.quality);
      objectArea.mappedAirports?.update(eyes, game.worldPkg, graphics.dark ? graphics.quality : undefined);
    }
    camera.getWorldPosition(camPos);
    // (an opened picture has a race of its own, and the player's run waits)
    if (!openPicture.update(worldTime / 1000, camPos) && game.races && game.walker) game.races.update(worldTime / 1000, camPos.x, camPos.z, camPos.y, seats.length > 1 ? seatPosition(seats[1]!) : undefined);
    game.removals?.update();
    hills.update(worldTime / 1000);
    engineSound.update(dt, everyVehicleHeard());
    hide(aimEl, !game.designer?.on || paused);
    const worldDt = still ? 0 : dt;
    const pictured = openPicture.light();
    // the headlights of a vehicle are on also where it was left
    graphics.step(pictured ? [pictured.headlights] : seats.map(({ driving }) => (driving?.placed ? driving.headlights() : undefined)), dt, worldDt);
    if (parts.length < 2) lightFor(seat, dt, worldDt);
    host.splitGuides.update(parts, time);
    updateTrainHelp(parts, taken || bench.running || !!game.designer?.on || !!(objectArea.placer ?? houseArea.placer), hidesTrains);
    splitMaps.draw(performance.now(), parts);
    const timed = bench.measuring && !renderer.xr.isPresenting;
    if (timed) bench.gpuTimer.begin();
    jumps.updateJump(performance.now());
    if (still) pause.picture.draw();
    // a jump that waits keeps the last picture until its screen is there
    if ((!mapOpen && !jumps.jumpWait.keepsPicture) || renderer.xr.isPresenting) {
      adaptResolution(frameMs, still);
      const apart = parts.length > 1 && parts.length === seats.length;
      // (one picture of the shore for one camera)
      if (apart || renderer.xr.isPresenting) graphics.waterMirror.none();
      if (apart) drawParts(dt, worldDt);
      // (the first picture waits behind the loading screen for all its shaders at once)
      else if (game.loaded || renderer.xr.isPresenting || shaders.ready(scene, camera)) {
        if (!renderer.xr.isPresenting) graphics.waterMirror.draw(camera, game.worldPkg?.water);
        renderer.render(scene, camera);
      }
    }
    if (timed) bench.gpuTimer.end();
    markProgress();
    placeArea.update();
    const jsMs = performance.now() - t0;
    cpuMs = cpuMs * 0.9 + jsMs * 0.1;
    lastRender = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
    if (bench.measuring && game.walker && frameMs > 0 && !still) {
      camera.getWorldPosition(camPos);
      const car = game.driving?.active ? game.driving.vehicle : undefined;
      const waiting = bench.running ? bench.waits && !!game.worldPkg && !game.worldPkg.drivableAt(camPos.x, camPos.z).ok : seat.dataHold;
      bench.frame(
        { frameMs, jsMs, ...lastRender, mode: playMode(), x: camPos.x, y: camPos.y, z: camPos.z, ...(car ? { car: { y: car.drawn.position.y, grounded: car.grounded } } : {}), waiting },
        { x: camPos.x, y: camPos.y, z: camPos.z, yaw: rig.rotation.y, pitch: camera.rotation.x, roll: -camera.rotation.z },
        performance.now(),
      );
    }

    if (game.walker) {
      const o = prefs.options();
      const car = game.driving?.active ? game.driving.vehicle : undefined;
      const p = car?.position ?? game.walker.position;
      locationHud.update(performance.now(), { coords: o.showCoords, address: o.showAddress }, { x: p.x, y: p.y, z: p.z, driving: !!car, aboveGround: heightAboveGround(seat) });
      updateFlyingHud(o, time, paused);
    }
    if (time - lastHud > 500) {
      lastHud = time;
      const s = frames.summary();
      const p = game.walker?.position;
      const q = game.scenery && playerPosition();
      const { e, n } = q ? lv95Of(game.scenery!.origin, q.x, q.z) : { e: 0, n: 0 };
      // numbers of a fixed width: what follows them must not jump
      const speed = [
        t('game.stats.frame', { fps: s.avgFps.toFixed(0).padStart(3), ms: s.avgFrameMs.toFixed(1).padStart(4), cpu: cpuMs.toFixed(1).padStart(4) }),
        t(renderer.xr.isPresenting ? 'game.stats.renderVr' : 'game.stats.render', { draws: String(lastRender.calls).padStart(4), tris: (lastRender.triangles / 1000).toFixed(1).padStart(6), quality: t(`game.quality.${graphics.quality}`) }),
      ];
      const local = p ? `${levelLabel(p)}  ${game.scenery ? `x ${p.x.toFixed(0)} z ${p.z.toFixed(0)} ` : ''}y ${p.y.toFixed(2)}${game.walker!.fly ? `  ${t('game.stats.fly')}` : ''}${game.driving?.active ? `  ${t('game.stats.drive')}` : ''}`.trimStart() : t('game.stats.loading');
      const position = q ? t('game.stats.position', { e, n, height: String(Math.round(q.y)).padStart(4), heading: String(headingOf(q.yaw)).padStart(3) }) : undefined;
      const measured = measurement ? t('game.stats.measuring', { percent: (measurement.progress * 100).toFixed(0) }) : lastSummary ? t('game.stats.last', { avg: lastSummary.avgFps.toFixed(1), low: lastSummary.low1Fps.toFixed(1) }) : undefined;
      const map = game.scenery?.stats?.();
      const last = measured ? [measured] : [];
      hud.setStats(
        { speed: [...speed, ...(map ? [map.load] : []), ...last], position, local, map: map?.groups.flat() ?? [] },
        // the VR panel has room for seven lines: the details of the map come last
        [...speed, local, ...(position ? [position] : []), ...last, ...(map ? [map.load, ...map.groups.map((g) => g.join('  '))] : []), ...version],
      );
    }
  }

  return {
    frame,
    measure,
    /** Measures the frame rate, unless it is measured already. */
    startMeasuring: () => void (measurement ?? measure()),
    /** The frame rate of the last second, and what the last frame drew. */
    stats: () => ({ ...frames.summary(), ...lastRender, cpuMs }),
  };
}
