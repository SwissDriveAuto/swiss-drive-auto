/**
 * The map in the game: the full-screen map with the routes, what is edited over it, the road tool, the outline and the
 * places of the country, and what keys and plugins do with the map. The map itself is in navigation.ts and map-screen.ts.
 */
import type { Scene, WebGLRenderer } from 'three';
import { placesInFrame } from '../../tools/blocks/place-overview.ts';
import { padText, type ActionId } from './bindings.ts';
import { BorderLine } from './border-line.ts';
import type { GameCredits } from './game-credits.ts';
import type { GameMenu } from './game-menu.ts';
import { seatFlies, seatPosition, type Seat } from './game-seat.ts';
import type { GameSettings } from './game-settings.ts';
import type { GameState } from './game-state.ts';
import type { GameTeleport } from './game-teleport.ts';
import type { GameOptions } from './game.ts';
import type { HousePlacer } from './house-placer.ts';
import type { Hud } from './hud.ts';
import type { DesktopInput } from './input.ts';
import { t } from './locale.ts';
import type { LocationHud } from './location-hud.ts';
import { areasInFrame, checkOverview, OutlineLayer, outlineShapes } from './map-overview.ts';
import { stackOverlays, type MapAt, type MapOverlay } from './map-screen.ts';
import type { Minimap } from './minimap.ts';
import { Navigation } from './navigation.ts';
import { peopleOf } from './people.ts';
import { resolvePlaceLabel } from './place-label.ts';
import { checkPlaces, type PlaceIndex } from './places.ts';
import type { PluginContext } from './plugins.ts';
import { DesignLayer, type RoadStorage, type RoadStore } from './road-design.ts';
import { RoadEditor } from './road-editor.ts';
import { roadSourceOf } from './road-facts.ts';
import type { SettingsPage } from './settings-page.ts';
import { projectionOf, type TileSource, type WorldStreamer } from './world-package.ts';

/** The road tool shows the game's crossings this far around the player, m: about as far as roads and land cover are loaded. */
const CROSSINGS_REACH = 300;

/** An area in LV95, m. */
type MapBox = Parameters<NonNullable<PluginContext['showOnMap']>>[0];

export interface GameMapHost {
  options: Pick<GameOptions, 'outline' | 'countryPlaces' | 'userStore'>;
  container: HTMLElement;
  game: Pick<GameState, 'disposed' | 'worldPkg' | 'scenery' | 'seats' | 'walker' | 'driving' | 'races' | 'raceMap' | 'removals' | 'objectEditor' | 'addressTiles'>;
  signal: AbortSignal;
  renderer: WebGLRenderer;
  scene: Scene;
  desktop: DesktopInput;
  hud: Hud;
  locationHud: LocationHud;
  minimap: Minimap;
  menu: GameMenu;
  settingsPage: Pick<SettingsPage, 'isOpen' | 'close'>;
  credits: GameCredits;
  jumps: GameTeleport;
  /** The areas of the open blocks of a published map; undefined for a map that has none. */
  loadedAreas(): ReturnType<NonNullable<TileSource['loadedAreas']>> | undefined;
  prefs: GameSettings;
  /** The key of an action for a note: the sign on a touch screen, else the key. */
  keys(id: ActionId): string;
  boundKeys(id: ActionId): string;
  updatePause(): void;
  /** Throws when the game was disposed of meanwhile. */
  alive(): void;
  /** Where the player is on the map. */
  navPlayer(): { x: number; z: number; yaw: number };
  playerPosition(): { x: number; y: number; z: number } | undefined;
  heightToCopy(): number;
  /** Where the house stands. */
  house(): { x: number; z: number } | undefined;
  /** Placing the house by hand, when the game has it. */
  housePlacer(): HousePlacer | undefined;
  openHousePlacer(placer: HousePlacer): Promise<void>;
  /** Whether there is a map at (x, z). */
  hasMap(x: number, z: number): boolean;
  mapAt(x: number, z: number): MapAt;
  /** A text was pasted into the search of the map (map-screen.ts `MapScreenHost.paste`). */
  paste(text: string, same: () => boolean): boolean;
  /** On the split screen: says something in the part of `seat`; false when there is one picture. */
  sayTo(seat: Seat, text: string): boolean;
  /** Whether `seat` has the map of their part open, or is held by a teleport of their own. */
  choosing(seat: Seat): boolean;
}

export function makeGameMap(host: GameMapHost) {
  const { options, container, game, signal, renderer, scene, desktop, hud, locationHud, minimap, menu, settingsPage, credits, jumps, prefs } = host;
  const { loadedAreas, keys, boundKeys, updatePause, alive, navPlayer, playerPosition, heightToCopy, house, housePlacer, openHousePlacer, hasMap, mapAt } = host;
  /** The map, destination and route (M); made once the scenery is loaded. */
  let nav: Navigation | undefined;
  let roadEditor: RoadEditor | undefined;
  /** Done when the country's places were read, or could not be. */
  let countryRead: Promise<void> | undefined;

  /** The same menu in the top line of the map, which covers the button at the top right. */
  const mapMenuButton = document.createElement('button');
  mapMenuButton.type = 'button';
  mapMenuButton.className = 'map-menu-button';
  menu.addButton(mapMenuButton, () => !!nav?.mapOpen);

  /** The road tool on the map, with the road styles that are saved. */
  async function setupRoadTool(w: WorldStreamer, store: RoadStore | RoadStorage): Promise<void> {
    const projection = projectionOf(w.manifest);
    const layer = await DesignLayer.open(store, { origin: w.origin, ...(projection ? { projection } : {}) });
    alive();
    roadEditor = new RoadEditor(layer, {
      show(design) {
        if (!game.disposed) w.setRoadDesign(design);
      },
      showCrossings(crossings) {
        if (!game.disposed) w.setCrossings(crossings);
      },
      crossings() {
        const { x, z } = navPlayer();
        return w.crossingsAt(x, z, CROSSINGS_REACH);
      },
      linesAt: (x, z) => w.roadLinesAt(x, z),
      source: () => roadSourceOf(w.manifest),
      fit: (box, opts) => nav?.mapScreen?.fit(box, opts),
    });
    if (layer.notice) hud.setNote(layer.notice);
    if (!options.userStore) roadEditor.panel.classList.add('map-panel', 'map-races');
  }

  /** The map of a world package. */
  function setup(w: WorldStreamer): void {
    nav = makeNavigation(w);
    minimap.border = new BorderLine(w.source);
    minimap.border.add(w.manifest.map?.border);
    // the country's outline and places are in LV95: a world with its own frame lies elsewhere
    const swiss = !projectionOf(w.manifest);
    if (swiss && options.outline) void loadOutline(nav, options.outline, w.origin);
    if (swiss && options.countryPlaces) countryRead = loadCountryPlaces(nav, options.countryPlaces, w.origin);
    if (roadEditor?.layer.changes.length) void nav.load();
  }

  /** Reads the country outline for the map (`options.outline`); the map works without it. */
  async function loadOutline(n: Navigation, url: string, origin: { e0: number; n0: number }): Promise<void> {
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const ov = checkOverview(await res.json());
      // the open blocks of a published map, else the world's extent
      const covered = (): [number, number, number, number][] => {
        const areas = loadedAreas();
        if (areas) return areasInFrame(areas, origin);
        const e = game.scenery?.extent;
        return e ? [[e.minX, e.minZ, e.maxX, e.maxZ]] : [];
      };
      if (!game.disposed) n.setOutline(new OutlineLayer(outlineShapes(ov, origin), covered));
    } catch (err) {
      if (!game.disposed) console.warn('[map] the country outline could not be loaded; the map shows the loaded area only', err);
    }
  }

  /** Reads the country's places for the map's search (`options.countryPlaces`); the search works without them. */
  async function loadCountryPlaces(n: Navigation, url: string, origin: { e0: number; n0: number }): Promise<void> {
    try {
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const file = checkPlaces(await res.json());
      if (!file.origin) throw new Error('a places file without an origin');
      if (!game.disposed) n.setCountryPlaces({ file: placesInFrame(file, origin), reaches: hasMap });
    } catch (err) {
      if (!game.disposed) console.warn('[map] the country places could not be loaded; the search covers the map only', err);
    }
  }

  /** The map and routes over the scenery (a package without the map layer: the map key says so). */
  function makeNavigation(v: WorldStreamer): Navigation {
    const [first] = game.seats;
    const projection = projectionOf(v.manifest);
    return new Navigation({
      parent: container,
      map: game.worldPkg?.manifest.map,
      source: v.source,
      credits: credits.sources,
      openCredits: credits.open,
      menuButton: mapMenuButton,
      covered: () => settingsPage.isOpen || menu.isOpen,
      extent: v.extent,
      scene,
      roads: game.worldPkg?.network,
      player: () => {
        const d = game.driving?.active ? game.driving.vehicle : undefined;
        const p = d?.position ?? game.walker!.position;
        return { x: p.x, z: p.z, yaw: d ? d.yaw : desktop.yaw, driving: !!d || game.seats.length > 1, flying: !d && game.walker!.fly };
      },
      people: () => peopleOf(game.seats),
      house,
      origin: v.origin,
      ...(projection ? { projection } : {}),
      playerHeight: () => playerPosition() && { y: playerPosition()!.y, aboveGround: heightToCopy() },
      terrainHeightAt: (x, z) => v.terrainHeightAt(x, z),
      note: (text) => void (host.sayTo(first, text) || hud.setNote(text)),
      choosing: () => host.choosing(first),
      location: () => (prefs.options().showAddress ? locationHud.line : ''),
      isMapKey: (code) => prefs.settings.bindings.map.keys.includes(code),
      onMapOpen(open) {
        menu.close(false);
        if (open && document.pointerLockElement) document.exitPointerLock();
        if (open && roadEditor?.open) roadEditor.render();
        updatePause();
        if (!open) game.removals?.closePicked();
      },
      onGraph: (graph, covers) => roadEditor?.setGraph(graph, covers),
      ...(game.worldPkg ? { coverage: () => game.worldPkg!.coverage() } : {}),
      ...mapOverlay(),
      label: labelOf,
      teleport: jumps.to,
      racing: () => !!game.races?.racing,
      paste: host.paste,
      mapAt,
      held: () => !!jumps.teleporter?.holding,
      mapButtons: () =>
        (['map', 'drive-map'] as const).flatMap((id) => {
          const pad = /^b(\d+)$/.exec(prefs.settings.bindings[id].pad[0] ?? '');
          return pad ? [Number(pad[1])] : [];
        }),
      arrivedAtRace: (id) => game.races?.choose(id),
      teleportBinding() {
        const b = prefs.settings.bindings['map-teleport'];
        const pad = /^b(\d+)$/.exec(b.pad[0] ?? '');
        return { keys: b.keys, pad: pad ? Number(pad[1]) : undefined, text: `${boundKeys('map-teleport')} | ${padText(prefs.settings.bindings, 'map-teleport')}` };
      },
    });
  }

  /** The destination and the route of a second person on the split screen: on the same roads, without a large map (split-maps.ts). */
  function navigationOf(seat: Seat, parent: HTMLElement): Navigation {
    const w = game.worldPkg!;
    return new Navigation({
      parent,
      map: undefined,
      source: w.source,
      credits: credits.sources,
      openCredits: credits.open,
      covered: () => false,
      extent: w.extent,
      scene,
      roads: w.network,
      player() {
        const { x, z } = seatPosition(seat);
        const flying = seatFlies(seat);
        // (nobody walks on the split screen: a route is for a vehicle)
        return { x, z, yaw: flying ? seat.desktop.yaw : (seat.driving?.vehicle.yaw ?? 0), driving: true, flying };
      },
      house,
      terrainHeightAt: (x, z) => w.terrainHeightAt(x, z),
      note: (text) => void host.sayTo(seat, text),
      choosing: () => host.choosing(seat),
      location: () => '',
      isMapKey: () => false,
      onMapOpen: () => undefined,
      label: labelOf,
      shares: nav!,
    });
  }

  // the address lookup at the time of asking: a block with addresses may join later
  const labelOf = (x: number, z: number, kind: Parameters<typeof resolvePlaceLabel>[3]): Promise<string> => (game.addressTiles ? resolvePlaceLabel(game.addressTiles, x, z, kind) : Promise.resolve(''));

  /** What is drawn and edited over the map, and the entries of its "Edit map" menu. */
  function mapOverlay(): { overlay?: MapOverlay } {
    const placer = housePlacer();
    const tools: MapOverlay | undefined = placer && {
      panel: Object.assign(document.createElement('div'), { hidden: true }),
      draw: () => undefined,
      mapTools: () => [{ id: 'house', label: t('edit.house.open'), disabled: !!game.races?.editor || !!game.races?.racing || game.seats.length > 1, open: () => void openHousePlacer(placer) }],
    };
    // (the tools whose clicks come first in front)
    const list = [game.objectEditor, game.removals, game.raceMap ?? roadEditor, tools].filter((o): o is NonNullable<typeof o> => !!o);
    return list.length > 1 ? { overlay: stackOverlays(...list) } : list[0] ? { overlay: list[0] } : {};
  }

  /** The map key: opens the map or closes it. */
  function toggle(): void {
    if (renderer.xr.isPresenting) return hud.setNote(t('game.map.desktopOnly'));
    return nav ? nav.toggleMap() : hud.setNote(t('game.map.none'));
  }

  /** The teleport key outside the map: to the destination chosen on it. */
  function teleportToDestination(): void {
    const d = nav?.state.destination;
    if (d) jumps.to(d.x, d.z, d.label, d.arrival);
    else hud.setNote(t('game.teleport.howTo', { keys: keys('map') }));
  }

  /** All places that the map's search can find, read now if they were not yet. */
  async function allPlaces(): Promise<PlaceIndex | undefined> {
    await countryRead;
    return nav?.allPlaces();
  }

  /** Opens the map on an area (`PluginContext.showOnMap`). */
  function showOnMap({ minE, minN, maxE, maxN }: MapBox): boolean {
    if (game.disposed || !nav || !game.scenery) return false;
    const { e0, n0 } = game.scenery.origin;
    settingsPage.close();
    if (!nav.mapOpen) nav.toggleMap();
    nav.mapScreen?.fit({ minX: minE - e0, maxX: maxE - e0, minZ: n0 - maxN, maxZ: n0 - minN });
    return nav.mapOpen;
  }

  return {
    get nav() { return nav; },
    get roadEditor() { return roadEditor; },
    setupRoadTool,
    setup,
    navigationOf,
    toggle,
    teleportToDestination,
    allPlaces,
    showOnMap,
  };
}
