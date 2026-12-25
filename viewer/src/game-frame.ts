/**
 * The frame loop: what moves, loads and is drawn in each frame and in which order, the boxes with the numbers, and the
 * measurement of the frame rate.
 */
import { Vector3, type Group, type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three';
import type { OpeningBox } from '../../tools/map/tunnels.ts';
import type { ConfirmDialog } from './confirm-dialog.ts';
import type { EngineSound } from './engine-sound.ts';
import type { makeGameBenchmark } from './game-benchmark.ts';
import type { makeGameControls } from './game-controls.ts';
import type { makeGameDisplays } from './game-displays.ts';
import type { makeGameHouse } from './game-house.ts';
import type { makeGameLastPlace } from './game-last-place.ts';
import type { makeGameLoad } from './game-load.ts';
import type { GameMenu } from './game-menu.ts';
import type { makeGameObjects } from './game-objects.ts';
import type { GameOptions } from './game-options.ts';
import type { GamePause } from './game-pause.ts';
import type { makeRaceDialogs } from './game-race-dialogs.ts';
import type { GameSettings } from './game-settings.ts';
import type { GameState } from './game-state.ts';
import type { GameTeleport } from './game-teleport.ts';
import type { makeGameVehicles } from './game-vehicles.ts';
import type { makeGameWalk } from './game-walk.ts';
import type { HeadlightPose } from './headlights.ts';
import type { Hud } from './hud.ts';
import type { InputHold } from './input-hold.ts';
import type { DesktopInput } from './input.ts';
import type { Graphics } from './lighting.ts';
import { t } from './locale.ts';
import type { LocationHud } from './location-hud.ts';
import { headingOf, lv95Of } from './location.ts';
import type { SettingsPage } from './settings-page.ts';
import { FrameWindow, Measurement, type FrameSummary } from './stats.ts';
import type { TouchControls } from './touch-controls.ts';
import type { VehicleInput } from './vehicle.ts';
import type { WorldStreamer } from './world-package.ts';

const MEASURE_MS = 30_000;

type RaceDialogs = ReturnType<typeof makeRaceDialogs>;

export interface GameFrameHost {
  options: Pick<GameOptions, 'extraObjects'>;
  game: GameState;
  signal: AbortSignal;
  renderer: WebGLRenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  /** At the feet of the player. */
  rig: Group;
  /** The eyes above the feet, m. */
  eyeHeight: number;
  graphics: Graphics;
  desktop: DesktopInput;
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
  houseArea: ReturnType<typeof makeGameHouse>;
  objectArea: ReturnType<typeof makeGameObjects>;
  vehicleArea: Pick<ReturnType<typeof makeGameVehicles>, 'updateDriving' | 'updateTrains' | 'updateRide'>;
  walkArea: Pick<ReturnType<typeof makeGameWalk>, 'updateDesktop' | 'updateXr' | 'levelLabel'>;
  controlArea: Pick<ReturnType<typeof makeGameControls>, 'pollGamepad' | 'padIntent'>;
  displayArea: ReturnType<typeof makeGameDisplays>;
  benchArea: ReturnType<typeof makeGameBenchmark>;
  loadArea: Pick<ReturnType<typeof makeGameLoad>, 'worldReaches' | 'reportPosition'>;
  placeArea: Pick<ReturnType<typeof makeGameLastPlace>, 'update'>;
  pause: Pick<GamePause, 'frame' | 'time' | 'picture'>;
  /** Whether the vehicle must wait for the map data under it. */
  waitForData(now: number, active: boolean): boolean;
}

export function makeGameFrame(host: GameFrameHost) {
  const { options, game, signal, renderer, scene, camera, rig, eyeHeight, graphics, desktop, touch, inputHold, hud, locationHud, version, aimEl, previewEl, engineSound } = host;
  const { menu, settingsPage, confirmDialog, boardDialog, playersDialog, prefs, jumps, houseArea, objectArea, placeArea, pause, waitForData } = host;
  const { updateDriving, updateTrains, updateRide } = host.vehicleArea;
  const { updateDesktop, updateXr, levelLabel } = host.walkArea;
  const { pollGamepad } = host.controlArea;
  const { playerPosition, heightAboveGround, updateFlyingHud } = host.displayArea;
  const { bench, playMode, placeBenchCamera } = host.benchArea;
  const { worldReaches, reportPosition } = host.loadArea;

  let measurement: Measurement | undefined;
  let lastSummary: FrameSummary | undefined;
  const frames = new FrameWindow(1000);
  let cpuMs = 0;
  let lastRender = { calls: 0, triangles: 0 };
  /** The controls of a frame that drove (else the sound fades out). */
  let soundInput: VehicleInput | undefined;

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

  /** Whether the camera is inside the house (its lowest level's outline, below the top of the house). */
  function insideHouse(): boolean {
    if (!houseArea.house || !houseArea.footprint || game.driving?.active) return false;
    camera.getWorldPosition(camPos);
    const top = houseArea.top(houseArea.house);
    if (camPos.y < houseArea.placement.y + houseArea.footprint.floor - 0.5 || camPos.y > top) return false;
    return houseArea.overHouse(camPos.x, camPos.z);
  }

  /** The headlights of the vehicle in use, also where it was left, and whether it stands in a tunnel. */
  function vehicleLight(): { headlights?: HeadlightPose; inTunnel?: boolean } {
    if (!game.driving?.placed) return {};
    const { x, y, z } = game.driving.vehicle.position;
    return { headlights: game.driving.headlights(), inTunnel: !!game.driving.world.roads.tubeAt(x, z, y + 0.5) };
  }

  /** Where no snow falls within r of (x, z): the tunnels and the house (the box around its lowest level, up to its top). */
  function shelters(x: number, z: number, r: number): OpeningBox[] {
    const found = game.worldPkg?.tunnels?.insides(x, z, r) ?? [];
    const houseInside = houseArea.inside();
    if (houseInside && Math.hypot(houseInside[0] - x, houseInside[1] - z) <= r + Math.hypot(houseInside[4], houseInside[5])) found.unshift(houseInside);
    return found;
  }

  let last = performance.now();
  let lastHud = 0;
  let lastEdgeNote = 0;

  /** A soft boundary at the edge of a world package: the walker is held inside, with a note. */
  function keepInside(w: WorldStreamer, time: number): void {
    const p = game.walker!.position;
    if (!w.outside(p.x, p.z, 2)) return;
    // a joined block whose ground is still loading: a flyer, or a teleport waiting there, stays (a walker is held out)
    if ((game.walker!.fly || jumps.hold) && w.loadingAt(p.x, p.z)) return;
    // a teleport waiting over a block of the map that is still opening (teleport.ts holds it, or brings the player back)
    if (jumps.hold && worldReaches(p.x, p.z)) return;
    const q = w.nearestInside(p.x, p.z, 2);
    p.x = q.x;
    p.z = q.z;
    rig.position.x = p.x;
    rig.position.z = p.z;
    if (time - lastEdgeNote > 4000) {
      lastEdgeNote = time;
      hud.setNote(t('game.map.edge'));
    }
  }

  const marks = { frame: false, drivable: false };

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
    if (readsPad) pollGamepad(padHeld);
    else touch.update(undefined);
    /** A question or a dialog is over the map, the settings and the menu, and takes the gamepad. */
    const dialogOpen = confirmDialog.isOpen || boardDialog.isOpen || !!playersDialog?.isOpen;
    settingsPage.update(performance.now(), padHeld || dialogOpen);
    menu.update(padHeld || dialogOpen);
    confirmDialog.update(padHeld);
    if (game.nav?.mapScreen) game.nav.mapScreen.padPaused = padHeld || dialogOpen || settingsPage.isOpen || menu.isOpen;
    game.nav?.update(performance.now());
    const held = !!jumps.teleporter?.update(performance.now(), jumps.pictureReady) && !!jumps.hold;
    // the pause: nothing moves, and the free camera is drawn
    const still = pause.frame(before, dt, host.controlArea.padIntent, held || bench.running || renderer.xr.isPresenting || !!game.nav?.mapOpen);
    const worldTime = pause.time(time);
    // the map pauses the game too: nothing moves and the 3D view is not drawn behind it
    const mapOpen = !!game.nav?.mapOpen;
    const paused = mapOpen || still;
    // every frame, so the panel goes when the player leaves the vehicle or enters XR
    const dataHold = waitForData(performance.now(), !!game.walker && !paused && !held && !renderer.xr.isPresenting && !!game.driving?.active);
    const benchPose = game.walker && !renderer.xr.isPresenting ? bench.pose(performance.now()) : undefined;
    if (game.walker && !paused && benchPose) placeBenchCamera(benchPose);
    else if (game.walker && !paused && held) {
      // held over a teleport's point while the world there loads: nothing moves, the camera looks on
      const h = jumps.hold!;
      rig.position.set(h.x, h.y, h.z);
      // (behind a screen nobody looks round: what they will see is loaded)
      rig.rotation.y = desktop.yaw = game.driving?.active || jumps.jumpWait ? h.yaw : desktop.yaw;
      camera.position.y = eyeHeight;
      camera.rotation.set(-0.12, 0, 0);
    } else if (game.walker && !paused) {
      updateTrains(dt);
      if (renderer.xr.isPresenting) updateXr(dt);
      else if (game.driving?.active) updateDriving(dt, worldTime / 1000, dataHold);
      else if (game.ride) updateRide(game.ride, dt);
      else updateDesktop(dt);
      houseArea.doors?.update(game.driving?.active ? rig.position : game.walker.position, dt);
      houseArea.interior?.update(game.driving?.active ? rig.position : game.walker.position, dt, houseArea.roof?.visible ?? true);
      if (game.scenery) {
        // a far-reaching view needs a larger near plane while flying, to keep depth precision
        const near = game.walker.fly || game.ride ? 0.5 : game.driving?.active ? 0.2 : 0.1;
        if (camera.near !== near) {
          camera.near = near;
          camera.updateProjectionMatrix();
        }
      }
    }
    // (the trains stand, and are drawn for the free camera)
    if (still) updateTrains(0);
    if (!paused && !held && !dialogOpen) (objectArea.placer ?? houseArea.placer)?.update(performance.now());
    if (game.scenery?.update) {
      if (game.worldPkg && game.walker && !game.driving?.active && !benchPose && !still) keepInside(game.worldPkg, time);
      if (game.loaded) reportPosition(time);
      rig.updateMatrixWorld(true);
      jumps.coverWorld();
      game.scenery.update(camera, game.driving?.active ? game.driving.vehicle.position : (game.walker?.position ?? rig.position), performance.now(), pause.time(performance.now()));
    }
    // (also once more after the last one is gone)
    if (options.extraObjects || objectArea.ownObjects.size || !previewEl.hidden) objectArea.markPreview();
    if (game.worldPkg && (objectArea.scene || objectArea.mappedPitches)) {
      camera.getWorldPosition(camPos);
      objectArea.scene?.update(camPos, game.worldPkg);
      objectArea.mappedPitches?.update(camPos, game.worldPkg, objectArea.scene, graphics.quality);
      objectArea.mappedAirports?.update(camPos, game.worldPkg, graphics.dark ? graphics.quality : undefined);
    }
    if (game.races && game.walker) {
      camera.getWorldPosition(camPos);
      game.races.update(worldTime / 1000, camPos.x, camPos.z, camPos.y);
    }
    game.removals?.update();
    engineSound.update(dt, soundInput && game.driving?.active ? game.driving.vehicle : undefined, soundInput, game.driving?.kind === 'bike' && !!game.driving.bike.crash);
    soundInput = undefined;
    aimEl.hidden = !game.designer?.on || paused;
    graphics.update(camera, { heightAboveGround: heightAboveGround(), indoor: insideHouse(), gameGround: !game.scenery || game.worldPkg?.look === 'game', shelters, ...vehicleLight() }, dt, still ? 0 : dt);
    const timed = bench.measuring && !renderer.xr.isPresenting;
    if (timed) bench.gpuTimer.begin();
    jumps.updateJump(performance.now());
    if (still) pause.picture.draw();
    // a jump that waits keeps the last picture until its screen is there
    if ((!mapOpen && !jumps.jumpWait?.keepsPicture) || renderer.xr.isPresenting) renderer.render(scene, camera);
    if (timed) bench.gpuTimer.end();
    markProgress();
    placeArea.update();
    const jsMs = performance.now() - t0;
    cpuMs = cpuMs * 0.9 + jsMs * 0.1;
    lastRender = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
    if (bench.measuring && game.walker && frameMs > 0 && !still) {
      camera.getWorldPosition(camPos);
      const car = game.driving?.active ? game.driving.vehicle : undefined;
      const waiting = bench.running ? bench.waits && !!game.worldPkg && !game.worldPkg.drivableAt(camPos.x, camPos.z).ok : dataHold;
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
      locationHud.update(performance.now(), { coords: o.showCoords, address: o.showAddress }, { x: p.x, y: p.y, z: p.z, driving: !!car, aboveGround: heightAboveGround() });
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
    /** The controls of a frame that drove. */
    useControls: (input: VehicleInput) => void (soundInput = input),
    /** The frame rate of the last second, and what the last frame drew. */
    stats: () => ({ ...frames.summary(), ...lastRender, cpuMs }),
  };
}
