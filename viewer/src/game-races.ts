/**
 * The races in the game: the races of the player with their designers on the map and in the world, the start of a run,
 * the box after a finish, removed trees and buildings, and what plugins do with races. The races themselves are in
 * races.ts, their dialogs in game-race-dialogs.ts.
 */
import { Raycaster, Vector2, Vector3, type Group, type PerspectiveCamera, type Scene, type WebGLRenderer } from 'three';
import { projectionOf, type WorldStreamer } from './world-package.ts';
import type { Scenery } from './scenery.ts';
import type { CompositeWorld } from './world.ts';
import type { Hud } from './hud.ts';
import type { DesktopInput } from './input.ts';
import type { GamepadInput } from './gamepad.ts';
import { padText, type ActionId, type Bindings } from './bindings.ts';
import { groundOnLevel, levelByRoute, roadLevel, type Leg, type RoadLevel } from './gate-level.ts';
import { DrawnRoute, roadUnder } from './road-middle.ts';
import { findRoute, type NavGraph } from './route.ts';
import { RACE_TOP_SPEED_KMH, raceStartsReach, type Options } from './settings.ts';
import type { SettingsPage } from './settings-page.ts';
import { seatPosition } from './game-seat.ts';
import type { GameState } from './game-state.ts';
import { padHintText } from './controls-help.ts';
import type { Driving } from './drive.ts';
import { KART_TOP_SPEED_KMH, type VehicleKind } from './car-specs.ts';
import type { Graphics } from './lighting.ts';
import { packageStamp, Races } from './races.ts';
import { RaceMap } from './race-map.ts';
import type { LocalPlayers } from './players.ts';
import type { PlayersDialog } from './players-dialog.ts';
import { Designer3d } from './race-design.ts';
import { testFrom, type Selection } from './race-editor.ts';
import type { Pose, RaceDoc } from './race-model.ts';
import type { Level } from './roadnet.ts';
import type { SplitTimes } from './split-times.ts';
import type { UserStore } from './user-store.ts';
import { RemovalBook } from './removals.ts';
import { RemovalTool } from './removal-tool.ts';
import { describeLocation } from './location.ts';
import { TOWN_REACH, townNear } from './place-label.ts';
import type { TouchControls } from './touch-controls.ts';
import { t } from './locale.ts';
import type { PluginHost, PluginRaces, SlotSpecs, PhysicsOptions, RaceFinishedEvent, RaceStartedEvent, RaceRef } from './plugins.ts';
import { iconButton, titleRow } from './ui-buttons.ts';
import type { GameTeleport } from './game-teleport.ts';
import type { GameFeatures, GameHandle } from './game.ts';

/**
 * How a vehicle drives (plugins.ts `PhysicsOptions`): the settings, or in a race (test drives too) the race's own: both
 * vehicles at `RACE_TOP_SPEED_KMH` and the trees' trunks always stopping them (trees switched off, or a ground without
 * trees, take their trunks with them: such a run is in the class without trees, race-model.ts `RaceClass`).
 */
export const physicsOf = (o: Options, racing: boolean): PhysicsOptions =>
  racing ? { carTopSpeed: RACE_TOP_SPEED_KMH, bikeTopSpeed: RACE_TOP_SPEED_KMH, kartTopSpeed: KART_TOP_SPEED_KMH, treeCollisions: true } : { carTopSpeed: o.carTopSpeed, bikeTopSpeed: o.bikeTopSpeed, kartTopSpeed: KART_TOP_SPEED_KMH, treeCollisions: o.treeCollisions };

export interface GameRacesHost {
  /** Whether the first player looks at a train: the button that starts a race is for the train then. */
  aimsAtTrain(): boolean;
  container: HTMLElement;
  game: Pick<GameState, 'disposed' | 'worldPkg' | 'seats' | 'walker' | 'driving' | 'nav' | 'roadEditor' | 'objectEditor' | 'addressTiles'>;
  userStore: UserStore | undefined;
  features: Pick<GameFeatures, 'removals'>;
  renderer: WebGLRenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  /** At the feet of the player. */
  rig: Group;
  desktop: DesktopInput;
  gamepad: GamepadInput;
  touch: TouchControls;
  graphics: Graphics;
  world: CompositeWorld;
  hud: Hud;
  plugins: PluginHost<GameHandle>;
  jumps: GameTeleport;
  settingsPage: Pick<SettingsPage, 'close'>;
  players: LocalPlayers | undefined;
  playersDialog: PlayersDialog | undefined;
  /** Opens a race's "All times". */
  openBoard(race: RaceRef): void;
  /** The box after a finish. */
  finishedEl: HTMLElement;
  /** The settings tab with what the player removed. */
  removedTab: HTMLElement;
  /** The times of races on the split screen. */
  splitTimes: SplitTimes;
  /** The options now, with those of the address of the page. */
  options(): Options;
  bindings(): Bindings;
  /** The key of an action for a note: the sign on a touch screen, else the key. */
  keys(id: ActionId): string;
  boundKeys(id: ActionId): string;
  askConfirm(question: string, onYes: () => void): void;
  /** Where the player is on the map. */
  navPlayer(): { x: number; z: number; yaw: number };
  placingHouse(): boolean;
  /** What the player drives, or would drive now; on the split screen the first one. */
  vehicle(): VehicleKind;
  usePhysics(o: Options): void;
  useVehicleLooks(): void;
  toggleDriving(): Promise<void>;
  leaveCar(): void;
  /** Starts a race for everybody on the split screen (split-race.ts). */
  startTogether(race: RaceDoc): boolean;
}

export function makeGameRaces(host: GameRacesHost) {
  const { container, game, features, renderer, scene, camera, rig, desktop, gamepad, touch, graphics, world, hud, plugins, jumps, settingsPage, players, playersDialog, openBoard, finishedEl, removedTab } = host;
  const { options, bindings, keys, boundKeys, askConfirm, navPlayer, placingHouse, usePhysics, useVehicleLooks, toggleDriving, leaveCar } = host;
  /** User-made races (races.ts), their designer on the map and in the world; made once the scenery is loaded. */
  let races: Races | undefined;
  let raceMap: RaceMap | undefined;
  let designer: Designer3d | undefined;
  /** Removing trees in the race designers, and the buildings removed earlier (removal-tool.ts); world packages only. */
  let removals: RemovalTool | undefined;

  /** The nodes the entries of a slot render (an entry that throws or gives nothing is left out). */
  function pluginNodes<S extends 'race.startPanel' | 'race.finished'>(slot: S, render: (entry: SlotSpecs[S]) => Node | undefined): Node[] {
    return plugins.slots.get(slot).flatMap((entry) => plugins.call(`a ${slot} entry`, () => render(entry)) ?? []);
  }

  /** Shows the `race.finished` slot's content for a finish, or hides it (undefined). */
  let finishShown: RaceFinishedEvent | undefined;
  function showFinished(result: RaceFinishedEvent | undefined): void {
    finishShown = result;
    const nodes = result ? pluginNodes('race.finished', (entry) => entry.render(structuredClone(result))) : [];
    // a counted run: the race's name with its "All times" first
    if (result?.counts) {
      const ref: RaceRef = { id: result.raceId, name: result.race.name, race: structuredClone(result.race) };
      nodes.unshift(titleRow(result.race.name, undefined, 'panel-title race-finished-head'));
      (nodes[0] as HTMLElement).append(iconButton('board', t('races.board.openTip'), () => openBoard(ref)));
    }
    finishedEl.replaceChildren(...nodes);
    finishedEl.hidden = !nodes.length;
  }

  /** The Start button of the Races list or a start flag: to the start in the current vehicle (getting in when on foot), then the race starts. */
  async function startRace(id: string): Promise<void> {
    const r = races;
    // (on the split screen everybody starts, and nothing is placed)
    if (!r || !jumps.teleporter || (game.seats.length === 1 && placingHouse())) return;
    const action = r.promptFor(id, 'drive')?.action?.id;
    if (!action || action === 'edit') return hud.setNote(r.promptFor(id, 'drive')?.reason ?? t('game.race.cannotStart'));
    if (game.nav?.mapOpen) game.nav.toggleMap();
    const race = await r.prepare(id, action);
    if (game.disposed || !race?.start) return;
    if (r.racing) r.abort('', 'other-run');
    r.choose(id);
    const p = game.driving?.active ? game.driving.vehicle.position : game.walker!.position;
    // far away: the world at the start is loaded first (and the roads, to put the vehicle on the line)
    // (also while a teleport holds the player over its point: the race's own replaces it)
    const far = jumps.teleporter.holding || Math.hypot(p.x - race.start.x, p.z - race.start.z) > 200;
    if (far && !(await jumps.go(race.start.x, race.start.z, { yaw: race.start.yaw, roads: true, label: t('races.dest.teleport', { name: race.name }) }))) return;
    if (game.disposed) return;
    // two people race: each part has its own displays now, and the note of the teleport would stand among them
    if (far && game.seats.length > 1) hud.setNote('');
    await r.start(race, { how: far ? 'teleport' : 'normal' });
  }

  /** Races over the scenery: saved in the user store, the 2D and 3D designers. */
  function setupRaces(v: Scenery, store: UserStore): void {
    // on foot before the first drive the roads of the map are there already
    const roadsNow = () => game.driving?.world.roads ?? game.worldPkg?.network;
    const groundAt = (x: number, z: number, on?: RoadLevel): number | undefined => {
      const t = v.terrainHeightAt(x, z);
      const roads = roadsNow();
      if (t === undefined || !roads) return t;
      const at = (y: number, level?: Level) => (game.driving ? game.driving.groundAt(x, z, y, level) : roads.groundAt(x, z, y, t, undefined, level));
      if (on) return groundOnLevel(roads, x, z, on, at) ?? t;
      // a junction on a bridge is meant, not the road under it
      const near = Math.max(t, roads.junctionAt(x, z) ?? t);
      // over a low tunnel without a road on top, the road in the tunnel
      const tube = roads.tubeAt(x, z, near);
      return at(tube && !roads.coversTunnel(x, z, near + 1, t, tube.deck, true) ? tube.deck : near) ?? t;
    };
    // the road of a gate; the route's answers are kept, the gates near the camera ask every second
    let graphAsked = false;
    let routed: { graph?: NavGraph; levels: Map<string, RoadLevel | undefined> } = { levels: new Map() };
    const levelAt = (pose: Pose & { width?: number }, leg?: Leg): RoadLevel | undefined => {
      const roads = roadsNow();
      return roads && roadLevel(roads, pose, (levels) => {
        const graph = game.nav?.roads;
        if (!graph || !leg) return undefined;
        if (routed.graph !== graph || routed.levels.size > 600) routed = { graph, levels: new Map() };
        const key = JSON.stringify([pose.x, pose.z, pose.yaw, leg.before, leg.after, levels.map((l) => l.y.toFixed(1))]);
        if (!routed.levels.has(key)) routed.levels.set(key, levelByRoute(graph, levels, pose, leg));
        return routed.levels.get(key);
      });
    };
    const stamp = packageStamp((game.worldPkg?.manifest ?? (v as { manifest?: object }).manifest) as Parameters<typeof packageStamp>[0]);
    const r = new Races({
      store,
      splitTimes: host.splitTimes,
      parent: container,
      // the town a new race is named after (the address layer as it is now)
      async locality(x, z) {
        const address = game.addressTiles;
        return address ? townNear(await address.load(x, z, TOWN_REACH), x, z) : '';
      },
      stamp,
      raceBuilds: () => game.worldPkg?.manifest.raceBuild,
      objectsKnown: (x, z) => game.worldPkg?.objectsKnownAt(x, z) ?? true,
      railsKnown: (x, z) => game.worldPkg?.railsKnownAt(x, z) ?? true,
      scene,
      world,
      adopt: (root) => graphics.adopt(root, { lamps: 'marks' }),
      keepBright: (root) => graphics.lightTree(root, 'marks'),
      groundAt,
      levelAt,
      async enterCar() {
        if (!game.driving?.active) await toggleDriving();
        // a run puts the car on its line: a teleport still waiting must not take it back to its point
        if (game.driving?.active && jumps.teleporter?.holding) jumps.cancel();
        return game.driving?.active ? game.driving : t('game.race.noRoad');
      },
      leaveCar,
      driving: () => game.driving,
      canDrive: () => v.hasRoads,
      split: () => game.seats.length > 1,
      startTogether: async (race) => host.startTogether(race),
      others: () => game.seats.slice(1).map(seatPosition),
      player() {
        const d = game.driving?.active ? game.driving.vehicle : undefined;
        const p = d?.position ?? game.walker!.position;
        return { x: p.x, y: p.y, z: p.z, yaw: d ? d.yaw : desktop.yaw, driving: !!d, flying: !d && game.walker!.fly };
      },
      vehicle: () => host.vehicle(),
      // a finger taps the panel's buttons
      startKeys: () => (touch.inUse ? { key: '', pad: '' } : { key: boundKeys('race-start').split(' / ')[0]!, pad: host.aimsAtTrain() ? '' : padText(bindings(), 'drive'), driver: boundKeys('race-driver').split(' / ')[0]! }),
      ...(players && playersDialog ? { driver: () => players.current, openPlayers: () => playersDialog.open() } : {}),
      editOnMap(id) {
        void r.edit(id).then(() => {
          const st = r.current(id)?.start;
          if (game.disposed || !game.nav) return;
          if (!game.nav.mapOpen) game.nav.toggleMap();
          if (st) game.nav.mapScreen?.show(st.x, st.z, 2);
        });
      },
      note: (text) => hud.setNote(text),
      hint(id) {
        const sign = id === 'race-start' && touch.inUse ? t('races.prompt.start') : touch.sign(id);
        if (sign) return sign;
        const b = bindings();
        // at a start the pad's get-in button (Y) starts the race
        const pad = id === 'race-start' ? padText(b, 'drive') : gamepad.active ? padHintText(b, id) : '';
        return [pad, boundKeys(id).split(' / ')[0]].filter((x) => x).join(' / ');
      },
      rumble: (strong, weak, ms, d) => (game.seats.find((s) => s.driving === d)?.gamepad ?? gamepad).rumble(strong, weak, ms),
      ghostOn: () => options().ghostCar,
      startsShown: () => options().showRaceStarts,
      raceTo: () => game.nav?.raceTo,
      startsReach: () => raceStartsReach(options()),
      trees: () => !!game.worldPkg?.treesStand,
      realistic: () => options().realisticRaces,
      obstaclesStand: () => !!game.worldPkg?.obstaclesStand,
      // at once, before the vehicle is placed on the line: the race's physics and obstacles, and every building standing
      rulesChanged() {
        usePhysics(options());
        removals?.syncPlay();
      },
      placeObstacles: (x, z) => game.worldPkg?.placeObstacles(x, z),
      route(a, b) {
        const g = game.nav?.roads;
        const from = g && roadUnder(g, a.x, a.z, a.yaw);
        const to = g && roadUnder(g, b.x, b.z);
        const route = g && from && to ? findRoute(g, from, to, 'car', b) : undefined;
        if (!g || !route) return undefined;
        const drawn = new DrawnRoute(g, route, game.worldPkg?.network);
        return { length: route.length, at: (s) => drawn.point(s).slice(0, 2) as [number, number], pts: route.pts };
      },
      onRun(e) {
        // the race's physics; the trunks stop the vehicle while the trees stand (the run's class)
        const physics: PhysicsOptions = { ...physicsOf(options(), true), treeCollisions: e.trees };
        if (e.type !== 'finish') {
          if (e.type === 'ready') {
            showFinished(undefined);
            // (a plugin that heard the end of the run before may have asked for a teleport: the new run wins)
            if (jumps.teleporter?.holding) jumps.cancel();
          }
          const ev: RaceStartedEvent = { raceId: e.race.id, race: e.race, vehicle: e.vehicle, trees: e.trees, realistic: e.realistic, start: e.start, counts: e.counts, stamp, physics, ...(e.fromGate !== undefined ? { fromGate: e.fromGate } : {}) };
          if (e.type === 'abort') plugins.events.emit('raceAborted', { ...ev, reason: e.reason });
          else if (e.type === 'gate') plugins.events.emit('raceGatePassed', { ...ev, gate: e.gate, gates: e.gates, time: e.time });
          else plugins.events.emit(e.type === 'ready' ? 'raceReady' : 'raceStarted', ev);
          return;
        }
        const ev: RaceFinishedEvent = { raceId: e.race.id, race: e.race, vehicle: e.vehicle, trees: e.trees, realistic: e.realistic, start: e.start, counts: e.counts, time: e.time, splits: e.splits, record: e.record, paused: e.paused, stamp, ...(e.build ? { build: e.build } : {}), physics, physicsModified: e.realistic || !e.trees };
        plugins.events.emit('raceFinished', ev);
        // told after the earlier runs are saved: the player may have left or started again meanwhile
        if (r.run?.run.state === 'finished') showFinished(ev);
      },
      beforeRun: (race, how, vehicle, together) => plugins.beforeRun({ raceId: race.id, race, vehicle, start: how === 'teleport' ? 'teleport' : 'normal', ...(together ? { together } : {}) }),
      roadGraph() {
        // it comes with the map otherwise; asked for once, for who stands at a start with the go-kart (after a failure the map tries again)
        if (game.nav && !game.nav.roads && !graphAsked) {
          graphAsked = true;
          void game.nav.load();
        }
        return game.nav?.roads;
      },
      roadLinesAt: async (x, z) => (game.worldPkg?.coverage()(x, z) ? game.worldPkg.roadLinesAt(x, z) : undefined),
      hardGroundAt: async (x, z) => game.worldPkg?.hardGroundFileAt(x, z),
      openBoard: (id) => void r.whole(id).then((race) => race && !game.disposed && openBoard({ id, name: r.current(id)?.name ?? '', race: structuredClone(race) })),
      promptExtra: (id) => pluginNodes('race.startPanel', (entry) => entry.render({ id, name: r.current(id)?.name ?? '', race: structuredClone(r.race(id)) })),
    });
    races = r;
    useVehicleLooks();
    // the finished box goes with the run (aborted, left the car, a new run)
    r.subscribe(() => {
      if (!r.racing) showFinished(undefined);
    });
    const testDrive = (sel?: Selection) => {
      if (game.nav?.mapOpen) game.nav.toggleMap();
      if (r.editor && !placingHouse()) void r.start(r.editor.race, { ...testFrom(r.editor.race, sel), test: true });
    };
    if (game.worldPkg && features.removals) setupRemovals(game.worldPkg, r, store);
    designer = new Designer3d({
      races: r,
      parent: container,
      pose() {
        const d = game.driving?.active ? game.driving.vehicle : undefined;
        const p = d?.position ?? game.walker!.position;
        return { x: p.x, z: p.z, yaw: d ? d.yaw : desktop.yaw, viewYaw: rig.rotation.y, driving: !!d };
      },
      snap(x, z, yaw) {
        const hit = (game.driving?.world.roads ?? game.worldPkg?.network)?.nearest(x, z, 15, yaw);
        return hit && hit.distance <= hit.segment.half + 0.5 ? { x: hit.x, z: hit.z, yaw: hit.yaw } : undefined;
      },
      note: (text) => hud.setNote(text),
      keys: (id) => keys(id),
      testDrive,
      openMap: () => game.nav?.toggleMap(),
      ray(at) {
        if (!at) return { origin: camera.getWorldPosition(new Vector3()), dir: camera.getWorldDirection(new Vector3()) };
        const rect = renderer.domElement.getBoundingClientRect();
        const ray = new Raycaster();
        ray.setFromCamera(new Vector2(((at.x - rect.left) / rect.width) * 2 - 1, -((at.y - rect.top) / rect.height) * 2 + 1), camera);
        return { origin: ray.ray.origin, dir: ray.ray.direction };
      },
      groundAt,
      ...(removals ? { objects: removals } : {}),
    });
    // (a world with a frame of its own lies elsewhere)
    const lv95 = !!game.worldPkg && !projectionOf(game.worldPkg.manifest);
    raceMap = new RaceMap({
      roadEditor: game.roadEditor,
      races: r,
      roads: () => game.nav?.roads,
      mapOpen: () => !!game.nav?.mapOpen,
      ...(lv95 ? { settlements: () => game.nav?.settlements } : {}),
      linesAt: async (x, z) => (await game.worldPkg?.roadLinesAt(x, z)) ?? [],
      player: () => game.nav ? { ...navPlayer() } : { x: 0, z: 0, yaw: 0 },
      setDestination(x, z, label, race) {
        // the destination says which race it is, until the player arrives there or clears it
        r.choose(undefined);
        game.nav?.setDestination(x, z, label, { named: label }, { aim: 'ground' }, race);
      },
      startRace: (id) => void startRace(id),
      teleport(x, z, label, race) {
        r.choose(race);
        jumps.to(x, z, label, { aim: 'ground' });
      },
      design3d() {
        if (game.nav?.mapOpen) game.nav.toggleMap();
        if (!placingHouse()) void designer?.toggle(true);
      },
      testDrive,
      // without the removals feature the designer has no Remove object tool
      ...(removals ? { removeAt: (x: number, z: number, mpp: number) => removals?.mapClick(x, z, mpp), removalPanel: (toolOn: boolean) => removals?.designerPanel('map', toolOn) } : {}),
      closeMap: () => game.nav?.mapOpen && game.nav.toggleMap(),
      closeOthers: () => game.objectEditor?.close(),
      centre: (x, z) => game.nav?.mapScreen?.show(x, z, 4),
      fit: (box, opts) => game.nav?.mapScreen?.fit(box, opts),
      confirm: askConfirm,
      keys: (id) => keys(id),
      tabs: () => plugins.slots.get('races.tabs'),
      raceButtons: (race) => {
        const entries = plugins.slots.get('races.raceActions');
        if (!entries.length) return undefined;
        return entries.flatMap((entry) =>
          (plugins.call('a races.raceActions entry', () => entry.buttons(structuredClone(race))) ?? []).map((b) => ({ ...b, onClick: () => void plugins.call(`the race button "${b.label}"`, () => b.onClick()) })),
        );
      },
      isPublic: (race) => {
        const answers = plugins.slots.get('races.raceActions').flatMap((entry) => (entry.isPublic ? [plugins.call('isPublic of a races.raceActions entry', () => entry.isPublic!(structuredClone(race)))] : []));
        return answers.includes(true) || (answers.includes(undefined) ? undefined : false);
      },
      hasStats: () => plugins.slots.get('races.stats').length > 0,
      loadStats: (ids) => {
        const entry = plugins.slots.get('races.stats')[0];
        return entry ? entry.load(ids) : Promise.resolve({});
      },
      openBoard,
      hasBoards: () => plugins.slots.get('races.board').length > 0,
      board: (race) => {
        for (const entry of plugins.slots.get('races.board')) {
          const b = plugins.call('a races.board entry', () => entry.board(structuredClone(race)));
          if (b) return b;
        }
        return undefined;
      },
    });
    void r.load();
  }

  /** Removed buildings and trees: the records in the user store, the tool in both designers, the map markers and the settings list. */
  function setupRemovals(w: WorldStreamer, r: Races, store: UserStore): void {
    const book = new RemovalBook(store);
    const tool = new RemovalTool({
      book,
      world: w,
      races: r,
      scene,
      note: (text) => hud.setNote(text),
      keys: (id) => keys(id),
      async label(x, z) {
        // the address lookup of the world as it is now (it grows when a block joins)
        const address = game.addressTiles;
        if (!address) return '';
        // the address tiles load on demand: wait a little for them
        let tiles = address.near(x, z, 100);
        for (let i = 0; i < 15 && !tiles.length; i++) {
          await new Promise((res) => setTimeout(res, 100));
          tiles = address.near(x, z, 100);
        }
        return describeLocation(tiles, { x, z, driving: false, aboveGround: 0 }).text;
      },
      mapBuildingAt: (x, z) => game.nav?.mapScreen?.data.buildingAt(x, z),
      showRemoved: () => options().showRemoved,
      removeTool: () => !!raceMap?.removing,
      roadTool: () => !!game.roadEditor?.open,
      teleport(x, z, label) {
        settingsPage.close();
        jumps.to(x, z, label);
      },
      showOnMap(x, z) {
        settingsPage.close();
        if (!game.nav) return;
        if (!game.nav.mapOpen) game.nav.toggleMap();
        game.nav.mapScreen?.show(x, z, 1.5);
      },
      changed() {
        designer?.render();
        raceMap?.render();
      },
    });
    removals = tool;
    removedTab.replaceChildren(tool.list);
    void book.load().catch((err: unknown) => {
      console.error('[removals] could not load', err);
      hud.setNote(t('game.removed.loadFailed', { message: err instanceof Error ? err.message : String(err) }));
    });
  }

  /** What plugins do with races (plugins.ts `PluginRaces`): answers that there are none until the game has a user store and a world. */
  const pluginRaces: PluginRaces = {
    addShared: async (race) => (races ? races.addShared(race) : t('game.race.unavailable')),
    removeShared: (id) => races?.removeShared(id),
    async goToStart(id) {
      const race = await races?.whole(id);
      if (!races || !race?.start) return false;
      races.choose(id);
      if (game.nav?.mapOpen) game.nav.toggleMap();
      return jumps.go(race.start.x, race.start.z, { yaw: race.start.yaw, roads: true, label: t('races.dest.teleport', { name: race.name }) });
    },
    start: (id) => startRace(id),
    async courseLength(race) {
      if (!races || !game.nav) return undefined;
      await game.nav.load();
      // a graph that could not be loaded is not a course without roads: the host tries again
      if (!game.nav.roads) throw new Error('the road graph is not loaded');
      return races.courseLength(race);
    },
    refreshList() {
      if (game.disposed) return;
      raceMap?.render();
      raceMap?.redraw?.();
    },
  };

  return {
    get races() {
      return races;
    },
    get raceMap() {
      return raceMap;
    },
    get designer() {
      return designer;
    },
    get removals() {
      return removals;
    },
    /** Once the scenery is loaded; needs a user store. */
    setup: setupRaces,
    startRace,
    /** Draws the box after a finish again (a plugin added or removed something). */
    refreshFinished() {
      if (finishShown) showFinished(finishShown);
    },
    forPlugins: pluginRaces,
  };
}
