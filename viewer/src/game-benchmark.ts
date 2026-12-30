/**
 * The benchmark in the game (benchmark-run.ts runs it): what it needs of the world and the player, the objects that its
 * sweep switches off, the recorded routes, and the camera during a run.
 */
import type { Group, PerspectiveCamera, WebGLRenderer } from 'three';
import type { BenchmarkReport, MoveMode as PlayMode, SweepItem } from './benchmark-report.ts';
import { Benchmark, type BenchmarkOptions } from './benchmark-run.ts';
import type { ActionId } from './bindings.ts';
import type { GameSettings, makeGameSettings } from './game-settings.ts';
import type { GameState } from './game-state.ts';
import type { GameHandle } from './game.ts';
import { DETAIL_OFF, QUALITY_SETTINGS } from './graphics.ts';
import type { Hud } from './hud.ts';
import type { DesktopInput } from './input.ts';
import type { Graphics } from './lighting.ts';
import { t } from './locale.ts';
import type { PluginHost } from './plugins.ts';
import { packageStamp } from './races.ts';
import type { SettingsPage } from './settings-page.ts';
import type { UserStore } from './user-store.ts';
import { ENGINE_API_VERSION } from './version.ts';

export interface GameBenchmarkHost {
  game: Pick<GameState, 'disposed' | 'worldPkg' | 'scenery' | 'seats' | 'walker' | 'driving' | 'nav' | 'races'>;
  userStore: UserStore | undefined;
  renderer: WebGLRenderer;
  camera: PerspectiveCamera;
  /** At the feet of the player. */
  rig: Group;
  /** The eyes above the feet, m. */
  eyeHeight: number;
  desktop: DesktopInput;
  graphics: Graphics;
  hud: Hud;
  plugins: PluginHost<GameHandle>;
  settingsPage: Pick<SettingsPage, 'close' | 'refresh'>;
  prefs: GameSettings;
  applied: Pick<ReturnType<typeof makeGameSettings>, 'buildingStyle' | 'usePhysics'>;
  /** The render resolution: the sweep halves it for one step. */
  drawn: { sweepScale: number };
  pixelRatio(): number;
  /** What the sweep has switched off now. */
  sweptOff: Set<SweepItem>;
  /** Resolves once the game can be played. */
  ready(): Promise<void>;
  /** The keys of an action, '' when none is bound. */
  boundKeys(id: ActionId): string;
  leaveCar(): void;
  onTrain(): boolean;
  leaveTrain(): void;
  /** Ends a walk that the game does for the player. */
  stopAutopilot(): void;
}

export function makeGameBenchmark(host: GameBenchmarkHost) {
  const { game, userStore, renderer, camera, rig, eyeHeight, desktop, graphics, hud, plugins, settingsPage, prefs, applied, drawn, pixelRatio, sweptOff } = host;
  const { ready, boundKeys, leaveCar, onTrain, leaveTrain, stopAutopilot } = host;
  const { usePhysics } = applied;

  /** Whether the game.walker flew before a benchmark run. */
  let flewBefore = false;
  const bench = new Benchmark({
    async routeData() {
      if (!game.worldPkg) return undefined;
      await game.nav?.load().catch((err: unknown) => console.warn('[viewer] benchmark: the road graph could not be loaded', err));
      return { manifest: game.worldPkg.manifest, graph: game.nav?.roads };
    },
    blocked: () => (!game.walker ? t('game.bench.notReady') : game.races?.racing ? t('game.bench.racing') : game.seats.length > 1 ? t('game.split.onlyDrive') : undefined),
    begin() {
      if (game.driving?.active) leaveCar();
      leaveTrain();
      stopAutopilot();
      if (game.nav?.mapOpen) game.nav.toggleMap();
      settingsPage.close();
      flewBefore = !!game.walker?.fly;
      if (game.walker) game.walker.fly = true;
      settingsPage.refresh();
    },
    end() {
      if (game.walker) game.walker.fly = flewBefore;
      settingsPage.refresh();
    },
    settle: (ms) => game.worldPkg?.settled(ms) ?? Promise.resolve(),
    counts() {
      const i = game.worldPkg?.info();
      return i && { tiles: i.terrain.reduce((a, b) => a + b, 0) + i.imagery + i.buildings + i.far + i.roads + i.lines + i.ground, loading: i.loading, gpuMB: i.gpuMB };
    },
    header() {
      const gl = renderer.getContext();
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      const gpu = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
      const m = game.worldPkg?.manifest;
      const stamp = packageStamp(m as Parameters<typeof packageStamp>[0]);
      return {
        gpu,
        software: /swiftshader|llvmpipe|softpipe|software/i.test(gpu),
        gpuTimer: bench.gpuTimer.available,
        browser: navigator.userAgent,
        window: { width: window.innerWidth, height: window.innerHeight },
        pixelRatio: renderer.getPixelRatio(),
        devicePixelRatio: window.devicePixelRatio,
        quality: graphics.quality,
        settings: { ...prefs.options(), buildingStyle: applied.buildingStyle, groundShown: game.worldPkg?.look ?? null },
        map: { revision: m ? mapRevision(JSON.stringify([m.raceBuild ?? null, m.totals, stamp.data])) : 'none', blocks: m?.raceBuild?.length ?? (m ? 1 : 0), data: stamp.data },
        game: ENGINE_API_VERSION,
      };
    },
    sweep: sweepItem,
    stamp: () => packageStamp(game.worldPkg?.manifest as Parameters<typeof packageStamp>[0]),
    finished(report, where) {
      hud.setNote(t(where === 'saved' ? 'game.bench.saved' : 'game.bench.downloaded', { id: report.id }));
      plugins.events.emit('benchmarkFinished', { report });
      void refreshRoutes();
    },
    progress: (step, count) => hud.setNote(t('game.bench.step', { step, count })),
    store: userStore,
    gl: renderer.getContext() as WebGL2RenderingContext,
  });

  /** A short id of a map's build, the same for the same map (FNV-1a of `text`, 8 hex digits). */
  function mapRevision(text: string): string {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  /** Switches a kind of object off for a step of the sweep, or back as the settings say; false where it cannot be. */
  function sweepItem(item: SweepItem, off: boolean): boolean {
    if (off) sweptOff.add(item);
    else sweptOff.delete(item);
    const done = switchSweepItem(item, off);
    // an item that cannot be switched here is not off (usePhysics reads sweptOff later)
    if (!done) sweptOff.delete(item);
    return done;
  }

  function switchSweepItem(item: SweepItem, off: boolean): boolean {
    const o = prefs.options();
    switch (item) {
      case 'trees':
        if (!game.worldPkg?.treesStand && off) return false;
        if (game.worldPkg) game.worldPkg.showTrees = !off && o.trees;
        return true;
      case 'grass':
        if (!game.worldPkg || game.worldPkg.look !== 'game' || (off && o.grassDetail === DETAIL_OFF)) return false;
        game.worldPkg.grassDetail = off ? DETAIL_OFF : o.grassDetail;
        return true;
      case 'lampsAndCars':
      case 'streetObjects':
        if (!game.worldPkg?.obstaclesStand) return false;
        usePhysics(o);
        return true;
      case 'pavements':
        if (!game.worldPkg?.obstaclesStand || (off && !o.pavements)) return false;
        game.worldPkg.pavements = !off && o.pavements;
        return true;
      case 'farBuildings':
        if (!game.worldPkg || (off && !o.farBuildings)) return false;
        game.worldPkg.farBuildings = !off && o.farBuildings;
        return true;
      case 'facades':
        if (!game.scenery?.hasFacades || applied.buildingStyle !== 'facades') return false;
        game.scenery.setBuildingStyle(off ? 'coloured' : applied.buildingStyle);
        return true;
      case 'surfaces':
        if (off && (!o.surfaces || !QUALITY_SETTINGS[graphics.quality].surfaces)) return false;
        graphics.setSurfaces(!off && o.surfaces);
        return true;
      case 'shadows':
        if (off && (!o.shadows || !QUALITY_SETTINGS[graphics.quality].shadows)) return false;
        graphics.setShadows(!off && o.shadows);
        return true;
      case 'haze':
        if (off && (!o.sky || !QUALITY_SETTINGS[graphics.quality].atmosphere)) return false;
        graphics.setSky(!off && o.sky);
        return true;
      case 'halfResolution':
        drawn.sweepScale = off ? 0.5 : 1;
        renderer.setPixelRatio(pixelRatio());
        renderer.setSize(window.innerWidth, window.innerHeight);
        return true;
      case 'antialias':
        // a context attribute: only a new start of the game changes it (tools/benchmark measures it so)
        return false;
    }
  }

  /** The ids of the routes recorded while playing (for the settings page). */
  let routeIds: string[] = [];
  async function refreshRoutes(): Promise<void> {
    if (!userStore) return;
    try {
      routeIds = (await userStore.list('routes')).map((e) => e.id).reverse();
    } catch {
      routeIds = [];
    }
    if (!game.disposed) settingsPage.refresh();
  }

  /** Starts a run from the page or the URL: its end, or why it stopped, is told in a note. */
  function startBenchmark(opts: BenchmarkOptions = {}): Promise<BenchmarkReport> {
    const run = ready().then(() => bench.run(opts));
    run.catch((err: unknown) => {
      console.warn('[viewer] benchmark', err);
      if (!game.disposed) hud.setNote(t('game.bench.failed', { reason: err instanceof Error ? err.message : String(err) }));
    });
    return run;
  }

  /** The record action: starts a recording while playing, or stops it and saves the report and the route. */
  function toggleRecording(): void {
    if (bench.running) return;
    const starting = !bench.recording;
    void bench.toggleRecording().catch((err: unknown) => hud.setNote(t('game.bench.failed', { reason: err instanceof Error ? err.message : String(err) })));
    if (starting) hud.setNote(boundKeys('record') ? t('game.record.onKeys', { keys: boundKeys('record') }) : t('game.record.on'));
  }

  /** Puts the camera where an automated benchmark run has it. */
  function placeBenchCamera(p: { x: number; y: number; z: number; yaw: number; pitch: number; roll?: number }): void {
    const w = game.walker!;
    w.position.set(p.x, p.y - eyeHeight, p.z);
    w.velocityY = 0;
    rig.position.copy(w.position);
    rig.rotation.y = desktop.yaw = p.yaw;
    desktop.pitch = p.pitch;
    camera.position.y = eyeHeight;
    camera.rotation.set(p.pitch, 0, -(p.roll ?? 0));
    const near = bench.mode === 'drive' ? 0.2 : 0.5;
    if (camera.near !== near) {
      camera.near = near;
      camera.updateProjectionMatrix();
    }
  }

  /** How the player moves now (for the recorder). */
  const playMode = (): PlayMode => bench.mode ?? (game.races?.racing ? 'race' : game.driving?.active ? 'drive' : onTrain() ? 'train' : game.walker?.fly ? 'fly' : 'walk');

  return {
    bench,
    /** The ids of the recorded routes. */
    get routeIds() { return routeIds; },
    playMode,
    refreshRoutes,
    startBenchmark,
    toggleRecording,
    placeBenchCamera,
  };
}
