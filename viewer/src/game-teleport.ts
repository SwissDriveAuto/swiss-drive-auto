/**
 * The teleport in the game (its rules are in teleport.ts): it holds the player over the point until the world there is
 * loaded, puts them down in the vehicle, on foot or in the air, ends a race, and shows the screen of the host while a
 * jump waits (jump-wait.ts) until the picture near the player is finished.
 */
import { waitWhileDrawn } from './drawn-wait.ts';
import type { Group, WebGLRenderer } from 'three';
import { coverScreen } from './cover-screen.ts';
import { FINISHED_VIEW } from './finished-view.ts';
import type { GameOptions, LoadingScreen } from './game.ts';
import type { GameState } from './game-state.ts';
import type { Hud } from './hud.ts';
import type { DesktopInput } from './input.ts';
import { JUMP_WAIT, JumpWait } from './jump-wait.ts';
import { t } from './locale.ts';
import { lv95Of } from './location.ts';
import type { ObjectScene } from './object-scene.ts';
import type { PluginHost } from './plugins.ts';
import type { Scenery } from './scenery.ts';
import { TELEPORT, Teleporter, type Arrival, type MoveMode } from './teleport.ts';
import { teleportWorld } from './teleport-world.ts';
import type { CompositeWorld } from './world.ts';

export interface GameTeleportHost {
  options: Pick<GameOptions, 'container' | 'loading' | 'source'>;
  game: Pick<GameState, 'disposed' | 'loaded' | 'worldPkg' | 'scenery' | 'walker' | 'driving' | 'nav' | 'races'>;
  splash: LoadingScreen;
  /** Stops the keys, the mouse and the pad until the returned function is called. */
  holdInput(): () => void;
  /** A jump is over (`JumpWaitHost.ended`). */
  jumpEnded(jump: object): void;
  renderer: WebGLRenderer;
  /** At the feet of the player. */
  rig: Group;
  desktop: DesktopInput;
  hud: Hud;
  world: CompositeWorld;
  plugins: Pick<PluginHost, 'events'>;
  boundKeys(action: 'drive' | 'fly'): string;
  covers(x: number, z: number): boolean;
  worldReaches(x: number, z: number): boolean;
  /** Where the player is, in a vehicle or not; undefined before the load. */
  position(): { x: number; y: number; z: number; yaw: number } | undefined;
  /** The same on the map. */
  place(): { x: number; z: number; yaw: number };
  /** What the engine draws of the placed and the mapped objects, near the ground. */
  drawnObjects(): Pick<ObjectScene, 'covered' | 'laying'>[];
  leaveCar(): void;
  /** The player was placed: who plays with them comes along. */
  placed(): void;
  leaveTrain(): void;
  /** Ends a walk that the game does by itself. */
  stopAutopilot(): void;
  recentreXr(): void;
  /** Tells a world that grows where the player is at the next frame, not half a second later. */
  reportSoon(): void;
}

export type GameTeleport = ReturnType<typeof makeGameTeleport>;

export function makeGameTeleport({ options, game, renderer, rig, desktop, hud, world, plugins, ...host }: GameTeleportHost) {
  /** Where the player is held while the world loads after a teleport (no physics until then). */
  let teleportHold: { x: number; y: number; z: number; yaw: number } | undefined;
  /** Where the last teleport put the player, and how they moved then. */
  let placedAt: { x: number; z: number; mode: MoveMode } | undefined;
  /** The teleport asked for last took the player along: held over its point, or placed at once. */
  let taken = false;
  /** The number of the last teleport that took the player along. */
  let lastTaken = 0;
  let teleporter: Teleporter | undefined;
  /** The teleport on its way ended a race: its notes say so. */
  let raceLeft = false;
  let asks: ReturnType<typeof teleportWorld> | undefined;

  /** The host has a screen for a jump that waits for the world. */
  const hasScreen = !!options.loading?.jump;
  /** What `cover` prepares, as its screen says it; undefined: no `cover` is on. */
  let covering: string | undefined;
  /** The work of `cover` is not done yet. */
  let preparing = false;
  /** The screen of a jump that waits for the world, or of what is prepared (jump-wait.ts). */
  const jumpWait = new JumpWait({
    open: (label) => (!hasScreen ? coverScreen(options.container, covering ?? '') : covering === undefined ? host.splash.jump!(label) : host.splash.jump!('', covering)),
    holdInput: host.holdInput,
    ended: host.jumpEnded,
  });
  /** The last jump that only takes the player somewhere (`to`): nothing goes on by itself after it, such as the start of a race. */
  let plain: object | undefined;
  /** The jump that waits goes to a block that must be opened first: the opening is this share of its progress. */
  let opens = false;
  const OPENING_SHARE = 0.25;
  /** The picture near the player was finished behind the screen, at the last frame. */
  let pictureReady = false;

  /** A screen covers the game: the world makes the picture near the player first, and quickly. */
  function coverWorld(): void {
    const covered = !game.loaded || jumpWait.waiting;
    game.worldPkg?.coverView(covered);
    for (const s of host.drawnObjects()) s.covered = covered;
  }

  /** Whether nothing near the player changes any more, after a jump and at the start, and how many of its files are there (finished-view.ts). */
  function pictureNear(): { ready: boolean; done: number; total: number } {
    const view = game.worldPkg!.view;
    const p = host.position();
    const at = p && lv95Of(game.worldPkg!.origin, p.x, p.z);
    // a hill behind the place may belong to a block that is on its way
    const joins = at && options.source?.joining?.(at.e, at.n, FINISHED_VIEW.blocks) !== undefined;
    return { ...view, ready: view.ready && !joins && !host.drawnObjects().some((s) => s.laying) };
  }

  /** Resolves when the picture near the player is finished, or after `limitMs` in which the page was drawn. */
  async function pictureFinished(limitMs: number, onProgress: (done: number, total: number) => void): Promise<void> {
    return waitWhileDrawn(limitMs, () => {
      if (game.disposed) return true;
      const { ready, done, total } = pictureNear();
      onProgress(done, total);
      return ready;
    });
  }

  /** Every frame, after the world has heard where the player is. */
  function updateJump(now: number): void {
    // there is no page to see in VR
    if (renderer.xr.isPresenting) return jumpWait.end();
    const p = host.position();
    if (!p || !game.worldPkg) return jumpWait.update(now, !teleporter?.holding, 0);
    if (!jumpWait.waiting) return void (pictureReady = false);
    const { ready, done, total } = pictureNear();
    pictureReady = ready;
    // (while its block opens, its files are not known yet)
    const { e, n } = lv95Of(game.worldPkg.origin, p.x, p.z);
    const opened = opens ? (options.source?.openShare?.(e, n) ?? 1) : 1;
    const files = opened < 1 || !total || game.worldPkg.outside(p.x, p.z) ? 0 : done / total;
    // (an opened picture in a block that is still opening: nothing holds the player there)
    const there = !opens || host.covers(p.x, p.z);
    const share = opens ? OPENING_SHARE * opened + (1 - OPENING_SHARE) * files : files;
    // (what is prepared needs more files later: half of the bar until then)
    jumpWait.update(now, ready && there && !preparing && !teleporter?.holding && !teleporter?.rising, covering === undefined ? share : preparing ? share / 2 : (1 + share) / 2);
  }

  /**
   * Covers the game at once while `work` prepares something, and then until the picture near everybody at the screen is
   * finished, as after a jump; nobody can do anything meanwhile. `text` says what is prepared. `work` returns why it
   * failed, or undefined: a failure takes the screen away at once. Resolves with the same when the screen is gone.
   */
  async function cover(text: string, work: () => Promise<string | undefined>): Promise<string | undefined> {
    covering = text;
    preparing = true;
    opens = false;
    jumpWait.begin('', performance.now(), Infinity, 0);
    try {
      const failed = await work();
      if (failed === undefined) jumpWait.limit(performance.now(), JUMP_WAIT.maxMs);
      else jumpWait.end();
      preparing = false;
      await jumpWait.over();
      return failed;
    } catch (err) {
      jumpWait.end();
      throw err;
    } finally {
      preparing = false;
      covering = undefined;
    }
  }

  /** The view is somewhere else now, and nobody moved (an opened picture, and back again): the screen of a jump until the world there is loaded. Resolves then. */
  async function lookThere(): Promise<void> {
    const p = host.position();
    if (!p || !game.worldPkg) return;
    opens = !host.covers(p.x, p.z);
    host.reportSoon();
    const limit = opens ? TELEPORT.farHoldMs + 500 : JUMP_WAIT.maxMs;
    if (hasScreen) {
      jumpWait.begin('', performance.now(), limit);
      return jumpWait.over();
    }
    // (first a few frames, so that the world has heard of the place)
    await new Promise((r) => setTimeout(r, 100));
    return pictureFinished(limit, () => undefined);
  }

  function moveMode(): MoveMode {
    return game.driving?.active ? 'drive' : game.walker?.fly ? 'fly' : 'walk';
  }

  function makeTeleporter(v: Scenery): Teleporter {
    const tw = teleportWorld({
      world,
      terrainAt: (x, z) => v.terrainHeightAt(x, z),
      roads: () => game.driving?.world.roads ?? game.worldPkg?.network,
      ...(game.worldPkg ? { trunksNear: (x: number, z: number, reach: number) => game.worldPkg!.trunksNear(x, z, reach), streamer: game.worldPkg } : {}),
    });
    asks = tw;
    return new Teleporter({
      mode: moveMode,
      player() {
        const d = game.driving?.active ? game.driving.vehicle : undefined;
        const p = d?.position ?? game.walker!.position;
        return { x: p.x, y: p.y, z: p.z, yaw: d ? d.yaw : desktop.yaw };
      },
      leave() {
        if (!game.races?.racing) return;
        game.races.abort('', 'teleport');
        raceLeft = true;
      },
      extent: v.extent,
      covers: host.covers,
      ...(options.source?.reaches ? { reaches: host.worldReaches } : {}),
      ...tw,
      hold(x, y, z, yaw) {
        taken = true;
        teleportHold = { x, y, z, yaw };
        host.leaveTrain();
        host.stopAutopilot();
        game.walker!.position.set(x, y, z);
        game.walker!.velocityY = 0;
        // the streamer loads around the vehicle while driving: it waits at the point too
        if (game.driving?.active) game.driving.vehicle.position.set(x, y, z);
      },
      place(p) {
        taken = true;
        teleportHold = undefined;
        const w = game.walker!;
        if (p.mode === 'drive' && game.driving?.active) {
          // (on the level that was chosen, else on the road or the ground that is there)
          if (p.y !== undefined) game.driving.placeBack(p.x, p.y, p.z, p.yaw);
          else game.driving.placeClear(p.x, p.z, p.yaw);
          w.position.copy(game.driving.vehicle.position);
          desktop.yaw = desktop.pitch = 0;
        } else if (p.mode === 'fly') {
          // over a building: the vehicle stays below, as when one gets out
          if (game.driving?.active) host.leaveCar();
          w.fly = true;
          w.position.set(p.x, p.y!, p.z);
          w.velocityY = 0;
          desktop.yaw = p.yaw;
          if (p.pitch !== undefined) desktop.pitch = p.pitch;
        } else {
          w.fly = false;
          w.teleport(p.x, (v.terrainHeightAt(p.x, p.z) ?? w.position.y) + 0.05, p.z);
          desktop.yaw = p.yaw;
          desktop.pitch = p.pitch ?? 0;
        }
        host.placed();
        rig.position.copy(w.position);
        if (p.mode !== 'drive') rig.rotation.y = desktop.yaw;
        game.nav?.teleported();
        host.recentreXr();
        // the `teleported` event reports this point, not where the player has moved by the time it is sent
        const at = host.place();
        placedAt = { x: at.x, z: at.z, mode: moveMode() };
      },
      setFlyY(y) {
        game.walker!.position.y = y;
        rig.position.y = y;
      },
      backKey: (mode) => host.boundKeys(mode === 'drive' ? 'drive' : 'fly'),
      note: (text) => hud.setNote(raceLeft ? `${t('races.run.ended')} · ${text}` : text),
    });
  }

  /** Teleports to (x, z) (the map's Teleport here, a race start, a removed object) and closes the map. A race being driven ends, without a time. */
  function to(x: number, z: number, label: string, arrival?: Arrival): void {
    if (!teleporter) return;
    if (game.nav?.mapOpen) game.nav.toggleMap();
    void go(x, z, { ...arrival, label });
    if (taken) plain = jumpWait.current;
  }

  /** A teleport (teleport.ts `go`); tells the plugins when it arrived. Resolves when the screen of the jump is gone: false when it was refused, or when another one took the player along meanwhile. */
  async function go(x: number, z: number, opts: Parameters<Teleporter['go']>[2]): Promise<boolean> {
    if (!teleporter || !game.scenery) return false;
    placedAt = undefined;
    taken = false;
    const from = host.position();
    const near = !!from && Math.hypot(x - from.x, z - from.z) <= JUMP_WAIT.near;
    const going = teleporter.go(x, z, opts);
    // (a refused one takes the player nowhere)
    if (taken) lastTaken++;
    const mine = lastTaken;
    if (taken) {
      // a block that must be opened first may take longer (and who cannot get there is back before the screen goes)
      opens = teleporter.far;
      if (hasScreen) jumpWait.begin(opts?.label ?? '', performance.now(), opens ? TELEPORT.farHoldMs + 500 : JUMP_WAIT.maxMs, near ? JUMP_WAIT.nearDelayMs : JUMP_WAIT.delayMs);
      host.reportSoon();
    }
    const ok = await going;
    raceLeft = false;
    if (ok && !game.disposed) {
      const p = placedAt ?? { ...host.place(), mode: moveMode() };
      const { e, n } = lv95Of(game.scenery.origin, p.x, p.z);
      plugins.events.emit('teleported', { x: p.x, z: p.z, e, n, label: opts?.label ?? '', mode: p.mode });
      // (it waits for the screen of a later teleport too)
      await jumpWait.over();
    }
    return ok && mine === lastTaken;
  }

  /** Puts the player at a point at once, without waiting for the world there. */
  function put(x: number, y: number, z: number, yaw?: number): void {
    if (!game.walker) return;
    host.leaveTrain();
    if (game.walker.fly) game.walker.position.set(x, y, z);
    else game.walker.teleport(x, y, z);
    if (yaw !== undefined) {
      desktop.yaw = yaw;
      desktop.pitch = 0;
      rig.rotation.y = yaw;
    }
    rig.position.copy(game.walker.position);
    host.recentreXr();
  }

  return {
    /** Of the world that is loaded (`setup`). */
    get teleporter() {
      return teleporter;
    },
    /** What the teleport asks of the world: roads, blocked spots, the highest thing at a point. */
    get queries() {
      return asks?.queries;
    },
    /** The same with what is loaded and how high it is, for a teleport of one person on the split screen (split-jump.ts). */
    get asks() {
      return asks;
    },
    /** Where the player is held while the world loads after a teleport (no physics until then). */
    get hold() {
      return teleportHold;
    },
    jumpWait,
    /** The jump that a key pressed now waits for: the last picture is still there, and the note may name the key already ("F: land"). */
    get keysWaitFor() {
      return jumpWait.keepsPicture && jumpWait.current === plain ? plain : undefined;
    },
    hasScreen,
    /** How many teleports took the player along so far. */
    get count() {
      return lastTaken;
    },
    cover,
    /** `cover` holds everybody: nothing may drive. */
    get covering() {
      return covering !== undefined && jumpWait.waiting;
    },
    /** The picture near the player was finished behind the screen, at the last frame. */
    get pictureReady() {
      return pictureReady;
    },
    setup(v: Scenery) {
      teleporter = makeTeleporter(v);
    },
    /** A teleport that waits no longer takes the player to its point. */
    cancel() {
      teleporter?.cancel();
      teleportHold = undefined;
    },
    to,
    go,
    put,
    coverWorld,
    pictureFinished,
    lookThere,
    updateJump,
  };
}
