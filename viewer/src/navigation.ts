/**
 * Navigation in a world package: the full-screen map (map-screen.ts), the
 * destination and the route to it (route.ts) for the way one travels now
 * (by car while driving, else on foot), the turn hint and the distance left
 * over the 3D view, a ribbon over the road for the next few hundred metres,
 * a new route when the player leaves it and a message on arrival. The road
 * graph and the place index load when the map is first opened. A
 * destination is named from the address layer (place-label.ts) once its
 * tile has loaded: the map panel, the banner and the arrival say the same.
 */
import { BufferAttribute, BufferGeometry, DoubleSide, Group, Mesh, MeshBasicMaterial, type Object3D } from 'three';
import type { LocalFrame } from '../../tools/lib/tmerc.ts';
import type { MapManifest, PlacesFile } from '../../tools/map/world/nav-format.ts';
import { MapData } from './map-tiles.ts';
import { readJson, type TileSource } from './world-package.ts';
import type { OutlineLayer } from './map-overview.ts';
import type { MapCredits } from './credits.ts';
import { MapScreen, type MapAt, type MapOverlay } from './map-screen.ts';
import type { Person } from './people.ts';
import type { LabelKind } from './place-label.ts';
import type { Arrival } from './teleport.ts';
import { checkPlaces, PlaceIndex, type CountryPlaces } from './places.ts';
import type { SettlementFile } from './race-places-at.ts';
import { t as translate } from './locale.ts';
import { checkGraph, findRoute, formatDistance, formatDuration, NavGraph, RouteTracker, TURN_ARROWS, turnText, type Route, type TravelMode } from './route.ts';
import { DrawnRoute } from './road-middle.ts';
import { hide, writeText } from './page-writes.ts';
import type { RoadNetwork } from './roadnet.ts';

export interface NavigationHost {
  /** The road graph was read; `covers`: whether it has the roads of a point (what `coverage` said when the reading began). */
  onGraph?(graph: NavGraph, covers: (x: number, z: number) => boolean): void;
  /** What the world covers now, as an answer that stays the same when it grows. */
  coverage?(): (x: number, z: number) => boolean;
  /** The package's map (undefined: a package without one). */
  map: MapManifest | undefined;
  /** Where the package files come from. */
  source: TileSource;
  /** The element the route panel and the map screen are added to (the game's container). */
  parent: HTMLElement;
  /** The credits of the data, shown on the map. */
  credits: MapCredits;
  /** Opens the page with all credits, over the map. */
  openCredits(): void;
  /** The button of the game's menu for the top line of the map (game-menu.ts). */
  menuButton?: HTMLButtonElement;
  /** Whether a page or the menu of the game is open over the map. */
  covered(): boolean;
  extent: { minX: number; maxX: number; minZ: number; maxZ: number };
  /** The package origin (the map shows LV95 coordinates with it). */
  origin?: { e0: number; n0: number };
  /** The package's own frame; absent: LV95. */
  projection?: LocalFrame;
  /** The player's height and height above the ground (copied with the position). */
  playerHeight?(): { y: number; aboveGround?: number } | undefined;
  scene: Object3D;
  /** The roads loaded around the player: the ribbon lies in their middle. */
  roads?: RoadNetwork | undefined;
  /** The player now: position, view direction (yaw 0 looks north), whether driving or flying. */
  player(): { x: number; z: number; yaw: number; driving: boolean; flying: boolean };
  /** Everybody at the screen, for the map (people.ts). */
  people?(): readonly Person[];
  house(): { x: number; z: number } | undefined;
  terrainHeightAt(x: number, z: number): number | undefined;
  note(text: string): void;
  /** The player's location line ('' when off or unknown), for the map's side panel. */
  location(): string;
  isMapKey(code: string): boolean;
  /** The map opened or closed (pause the game's input). */
  onMapOpen(open: boolean): void;
  /** A layer over the map (the race designer). */
  overlay?: MapOverlay;
  /** The label of a destination from the address layer (undefined, or an empty text: none known there). */
  label?(x: number, z: number, kind: LabelKind): Promise<string>;
  /** Teleports to a point chosen on the map (teleport.ts). */
  teleport?(x: number, z: number, label: string, arrival?: Arrival): void;
  /** Whether a race is being driven (a teleport ends it). */
  racing?(): boolean;
  /** A text was pasted into the search of the map (map-screen.ts `MapScreenHost.paste`). */
  paste?(text: string, same: () => boolean): boolean;
  /** The world's map at (x, z): there, not open yet (`far`), or none. */
  mapAt?(x: number, z: number): MapAt;
  /** Whether a teleport holds the player over its point until the world there is loaded (not arrived yet). */
  held?(): boolean;
  /** The player arrived at the start of race `id` (`setDestination`): it is no destination any more. */
  arrivedAtRace?(id: string): void;
  /** The teleport's keys, pad button and text (the `map-teleport` binding). */
  teleportBinding?(): { keys: readonly string[]; pad: number | undefined; text: string };
  /** The pad buttons that open the map. */
  mapButtons?(): readonly number[];
  /** The navigation whose road graph and places this one uses: for another person at the screen, who has a destination of their own. */
  shares?: Navigation;
  /** Another map than the large one is open for the player (half-map.ts): the destination stays, also near them. */
  choosing?(): boolean;
}

/** Metres from the route before a new one is found, by how one travels. */
const OFF_ROUTE = { car: 40, foot: 30, fly: 150 };
/** Seconds off the route before a new one (and at least between two). */
const OFF_ROUTE_SECONDS = 2;
const REROUTE_GAP_MS = 4000;
/** Arrival: this close to the destination (m). */
const ARRIVED = 25;
/** The ribbon runs this far ahead (m), this wide (m), this high over the ground (m). */
const RIBBON_AHEAD = 600;
const RIBBON_WIDTH = { car: 3.2, foot: 1.4 };
const RIBBON_LIFT = 0.35;

export interface Destination {
  x: number;
  z: number;
  label: string;
  /** How a teleport arrives there (a pasted position's height and heading). */
  arrival?: Arrival;
  /** The race whose start it is. */
  race?: string;
}

/** Whether two lists have the same places, in the same order. */
const samePlaces = (a: PlacesFile['places'] | undefined, b: PlacesFile['places']): boolean => a?.length === b.length && b.every((p, i) => p === a[i] || p.join() === a[i]!.join());

export class Navigation {
  private readonly host: NavigationHost;
  private screen: MapScreen | undefined;
  private graph: NavGraph | undefined;
  private places: PlaceIndex | undefined;
  /** What the index is made from: the loaded area's places, the map's place overview, the country's places. */
  private placeParts: { loaded?: PlacesFile; overview?: PlacesFile; country?: CountryPlaces } = {};
  /** The places of the whole map (the same object while a later load reads the same again), else the country's, with their origin. */
  private wide: { overview?: SettlementFile | undefined; country?: SettlementFile | undefined } = {};
  private outline: OutlineLayer | undefined;
  private loading: Promise<void> | undefined;
  private dest: Destination | undefined;
  /** An arrival before this time says nothing (`teleported`). */
  private quietUntil = 0;
  private route: Route | undefined;
  private tracker: RouteTracker | undefined;
  /** Why there is no route to the destination, if there is none. */
  private problem = '';
  /** The problem shown when the road graph failed to load (cleared once a graph loads). */
  private graphProblem = '';
  private offSince = 0;
  private offChecked = 0;
  private lastRoute = 0;
  private readonly panel: HTMLElement;
  private readonly arrow: HTMLElement;
  private readonly next: HTMLElement;
  private readonly rest: HTMLElement;
  private readonly ribbon: Mesh;
  /** Holds the ribbon: `aim` hides it in the pictures of the others. */
  private readonly own = new Group();
  /** Those who use this one's graph and places. */
  private readonly followers = new Set<Navigation>();
  private ribbonAt = -Infinity;
  /** The route in the middle of the drawn roads, and its `version` when the ribbon was made. */
  private drawn: DrawnRoute | undefined;
  private ribbonVersion = 0;
  /** The last route's search time, ms (tests). */
  lastRouteMs = 0;
  /** Counts the loads of the graph and places (a newer one wins). */
  private loads = 0;
  /** Done when the place overview of the last load is in the index (or there is none). */
  private overviewRead: Promise<void> | undefined;

  constructor(host: NavigationHost) {
    this.host = host;
    this.panel = Object.assign(document.createElement('div'), { ...(host.shares ? { className: 'split-nav' } : { id: 'nav' }), hidden: true });
    this.arrow = Object.assign(document.createElement('div'), { className: 'nav-arrow' });
    this.next = Object.assign(document.createElement('div'), { className: 'nav-next' });
    this.rest = Object.assign(document.createElement('div'), { className: 'nav-rest' });
    const text = document.createElement('div');
    text.append(this.next, this.rest);
    this.panel.append(this.arrow, text);
    host.parent.appendChild(this.panel);
    this.ribbon = new Mesh(new BufferGeometry(), new MeshBasicMaterial({ color: 0xc77dff, transparent: true, opacity: 0.6, depthWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16 }));
    this.ribbon.frustumCulled = false;
    this.ribbon.renderOrder = 5;
    this.ribbon.visible = false;
    this.ribbon.name = 'route-ribbon';
    this.own.add(this.ribbon);
    host.scene.add(this.own);
    host.shares?.followers.add(this);
  }

  /** Stops the map screen's listeners and takes the route panel and the map off the page. */
  dispose(): void {
    this.host.shares?.followers.delete(this);
    this.screen?.dispose();
    this.panel.remove();
    this.own.removeFromParent();
    this.ribbon.geometry.dispose();
    (this.ribbon.material as MeshBasicMaterial).dispose();
  }

  get mapOpen(): boolean {
    return this.screen?.isOpen ?? false;
  }

  /** Opens or closes the map (the `map` action). */
  toggleMap(): void {
    const map = this.host.map;
    if (!map) {
      this.host.note(translate('map.nav.noMapData', { command: 'npm run map:world' }));
      return;
    }
    if (this.screen?.isOpen) {
      this.screen.close();
      return;
    }
    if (!this.screen) {
      this.screen = new MapScreen({
        data: new MapData(map, this.host.source),
        places: () => this.placeIndex,
        player: () => this.host.player(),
        ...(this.host.people ? { people: this.host.people } : {}),
        house: () => this.host.house(),
        destination: () => this.dest,
        route: () => this.route,
        routeStatus: () => this.status(),
        location: () => this.host.location(),
        setDestination: (x, z, label, resolve, arrival) => this.setDestination(x, z, label, resolve, arrival),
        clearDestination: () => this.clearDestination(),
        ...(this.host.teleport ? { teleport: this.host.teleport } : {}),
        ...(this.host.racing ? { racing: this.host.racing } : {}),
        ...(this.host.paste ? { paste: this.host.paste } : {}),
        ...(this.host.mapAt ? { mapAt: this.host.mapAt } : {}),
        ...(this.host.teleportBinding ? { teleportBinding: this.host.teleportBinding } : {}),
        ...(this.host.mapButtons ? { mapButtons: this.host.mapButtons } : {}),
        isMapKey: (code) => this.host.isMapKey(code),
        credits: this.host.credits,
        openCredits: () => this.host.openCredits(),
        ...(this.host.menuButton ? { menuButton: this.host.menuButton } : {}),
        covered: () => this.host.covered(),
        extent: this.host.extent,
        outline: () => this.outline,
        ...(this.host.origin ? { origin: this.host.origin } : {}),
        ...(this.host.projection ? { projection: this.host.projection } : {}),
        ...(this.host.playerHeight ? { playerHeight: () => this.host.playerHeight!() } : {}),
        onClose: () => {
          this.host.onMapOpen(false);
        },
        ...(this.host.overlay ? { overlay: this.host.overlay } : {}),
      });
      this.host.parent.appendChild(this.screen.root);
    }
    this.screen.openAt();
    this.host.onMapOpen(true);
    void this.load();
  }

  /**
   * The world grew (a neighbouring block of a published map joined): the map and its extent cover the larger area, and
   * the road graph and the places are read again if they were (the old ones serve meanwhile), and the destination's
   * route is planned again on the new roads. An open map stays open, paints the new tiles and shows the new credits.
   */
  setWorld(map: MapManifest | undefined, credits: MapCredits): void {
    this.host.map = map;
    this.host.credits = credits;
    this.screen?.setCredits(credits);
    if (map && this.screen) this.screen.setData(new MapData(map, this.host.source));
    // read again if it was ever read (also after a failed read)
    if (this.loads > 0) {
      this.loading = undefined;
      void this.load();
    }
  }

  /** The country outline under the map (map-overview.ts), once the host has read it. */
  setOutline(layer: OutlineLayer): void {
    this.outline = layer;
    this.screen?.redraw();
  }

  /** The country's places (the host read them): searched and labelled beyond the loaded area. */
  setCountryPlaces(country: CountryPlaces): void {
    this.placeParts.country = country;
    this.wide.country = this.withOrigin(country.file);
    this.rebuildPlaces();
  }

  private withOrigin(file: PlacesFile): SettlementFile | undefined {
    const { origin } = this.host;
    return origin && { origin, places: file.places };
  }

  /** The search index again from its parts (the loaded area's places first: no index before them). */
  private rebuildPlaces(): void {
    const { loaded, overview, country } = this.placeParts;
    if (!loaded) return;
    this.places = new PlaceIndex(loaded, overview, country);
    this.screen?.redraw();
  }

  /** Loads the road graph and the place index (once, and again after `setWorld`). */
  load(): Promise<void> {
    const { shares } = this.host;
    if (shares) return shares.load();
    const map = this.host.map;
    if (!map) return Promise.resolve();
    if (this.loading) return this.loading;
    const generation = ++this.loads;
    const covers = this.host.coverage?.() ?? (() => true);
    const loading: Promise<void> = (this.loading = (async () => {
      // the overview is read in the background lane: the roads and the loaded area's places never wait for it
      const overview = this.overview();
      const [g, p] = await Promise.all([readJson(this.host.source, map.graph), readJson(this.host.source, map.places)]);
      // a newer load (the world grew meanwhile) wins
      if (generation !== this.loads) return;
      this.graph = new NavGraph(checkGraph(g));
      this.host.onGraph?.(this.graph, covers);
      this.placeParts = { loaded: checkPlaces(p), ...(this.placeParts.country ? { country: this.placeParts.country } : {}) };
      this.rebuildPlaces();
      this.overviewRead = overview.then((o) => {
        if (!o || generation !== this.loads) return;
        this.placeParts.overview = o;
        // (the same one while it has the same places: another one has the places of all own races computed again)
        if (!samePlaces(this.wide.overview?.places, o.places)) this.wide.overview = this.withOrigin(o);
        // the far places' labels on a map open now
        this.rebuildPlaces();
      });
      if (this.graphProblem && this.problem === this.graphProblem) this.problem = '';
      // planned again on a grown graph too: a route that ended at the old edge may now reach the destination
      for (const n of [this, ...this.followers]) if (n.dest) n.plan();
    })().catch((err: unknown) => {
      if (generation !== this.loads) return;
      console.error('[map]', err);
      this.problem = this.graphProblem = translate('map.nav.graphFailed', { error: err instanceof Error ? err.message : String(err) });
      // the next opening of the map tries again
      if (this.loading === loading) this.loading = undefined;
    }));
    return loading;
  }

  /** The index with the places of the whole map, read now if it was not yet; undefined: there is none (`status` says why). */
  async allPlaces(): Promise<PlaceIndex | undefined> {
    for (;;) {
      const loading = this.load();
      const generation = this.loads;
      await loading;
      await this.overviewRead;
      // (the world grew meanwhile: it is read again)
      if (generation === this.loads) return this.placeIndex;
    }
  }

  /** Opens the map with `text` in its search and what it finds. */
  searchOnMap(text: string): void {
    if (!this.mapOpen) this.toggleMap();
    this.screen?.searchFor(text);
  }

  /** The source's place overview (places of the whole map, not loaded yet), if it has one; the search works without it. */
  private async overview(): Promise<PlacesFile | undefined> {
    try {
      const o = await this.host.source.overviewPlaces?.();
      return o && checkPlaces(o);
    } catch (err) {
      console.warn('[map] the place overview could not be loaded; only the loaded area is searched', err);
      return undefined;
    }
  }

  /** The road graph, once loaded with the map (the race designer snaps to it and draws routes on it). */
  get roads(): NavGraph | undefined {
    return this.host.shares ? this.host.shares.roads : this.graph;
  }

  /** The places with a name, once loaded with the map. */
  get placeIndex(): PlaceIndex | undefined {
    return this.host.shares ? this.host.shares.placeIndex : this.places;
  }

  /** The settlements of the whole map, else of the country, once one of them is here (race-places-at.ts `settlementsOf`). */
  get settlements(): SettlementFile | undefined {
    return this.wide.overview ?? this.wide.country;
  }

  /** The country's outline, once the host has read it. */
  get country(): OutlineLayer | undefined {
    return this.host.shares ? this.host.shares.country : this.outline;
  }

  get destination(): Readonly<Destination> | undefined {
    return this.dest;
  }

  get currentRoute(): Route | undefined {
    return this.route;
  }

  /** Before a picture is drawn: whether it is that of the one who follows this route. */
  aim(own: boolean): void {
    this.own.visible = own;
  }

  /** The directions stand at the top of this part of a split screen; undefined: of the whole one. */
  place(part?: { x: number; y: number; width: number }): void {
    Object.assign(this.panel.style, part ? { left: `${part.x + part.width / 2}px`, top: `${part.y + 10}px`, maxWidth: `${Math.round(part.width * 0.7)}px` } : { left: '', top: '', maxWidth: '' });
  }

  /** The map's view (tests and the race designer). */
  get mapScreen(): MapScreen | undefined {
    return this.screen;
  }

  /** Sets the destination; `resolve` names it from the address layer when that has loaded (the label meanwhile: `label`); `race`: the race whose start it is. */
  setDestination(x: number, z: number, label: string, resolve?: LabelKind, arrival?: Arrival, race?: string): void {
    const dest: Destination = { x, z, label, ...(arrival ? { arrival } : {}), ...(race === undefined ? {} : { race }) };
    this.dest = dest;
    this.plan();
    if (resolve && this.host.label)
      void this.host
        .label(x, z, resolve)
        .then((text) => {
          if (this.dest !== dest || !text || text === dest.label) return;
          dest.label = text;
          if (this.problem) this.problem = this.problem.replace(label, text);
        })
        .catch((err: unknown) => console.warn('[map] label', err));
  }

  /** The race whose start is the destination now, if it is one. */
  get raceTo(): string | undefined {
    return this.dest?.race;
  }

  /** A teleport put the player somewhere: an arrival right after it needs no message. */
  teleported(): void {
    this.quietUntil = performance.now() + 5000;
  }

  clearDestination(): void {
    this.dest = undefined;
    this.setRoute(undefined);
    this.problem = '';
  }

  /** The way one travels now. */
  private mode(): TravelMode {
    return this.host.player().driving ? 'car' : 'foot';
  }

  /** Finds the route from the player to the destination. */
  private plan(): void {
    const dest = this.dest;
    const g = this.roads;
    if (!dest || !g) return;
    const t0 = performance.now();
    this.lastRoute = t0;
    const mode = this.mode();
    const p = this.host.player();
    const from = g.nearest(p.x, p.z, mode, 5000, p.driving ? p.yaw : undefined, true);
    const to = g.nearest(dest.x, dest.z, mode, 5000, undefined, true);
    const route = from && to ? findRoute(g, from, to, mode, dest) : undefined;
    this.lastRouteMs = performance.now() - t0;
    this.problem = route ? '' : translate(mode === 'car' ? 'map.nav.noRoadForCars' : 'map.nav.noWay', { place: dest.label });
    this.setRoute(route);
    console.info(`[map] route ${mode} ${route ? `${(route.length / 1000).toFixed(1)} km, ${route.maneuvers.length} turns` : 'none'} in ${this.lastRouteMs.toFixed(1)} ms (${route?.settled ?? 0} nodes)`);
  }

  private setRoute(route: Route | undefined): void {
    this.route = route;
    this.tracker = route && new RouteTracker(route);
    this.drawn = route && this.roads && new DrawnRoute(this.roads, route, this.host.roads);
    this.offSince = 0;
    this.ribbonAt = -Infinity;
    this.ribbon.visible = false;
    if (this.tracker) {
      const p = this.host.player();
      this.tracker.update(p.x, p.z);
    }
  }

  /** The destination with the way to it, or why there is none. */
  status(): string {
    if (!this.roads) return this.problem || this.host.shares?.problem || translate('map.nav.loading');
    if (!this.dest) return translate('map.nav.noDestination');
    const to = translate('map.nav.to', { place: this.dest.label });
    if (!this.route || !this.tracker) return this.problem || to;
    const r = this.route;
    const left = this.tracker.remaining;
    const how = translate(r.mode === 'car' ? 'map.nav.byCar' : 'map.nav.onFoot', { distance: formatDistance(left), duration: formatDuration((r.seconds * left) / Math.max(1, r.length + r.dest.gap)) });
    return `${to}\n${how}`;
  }

  /** The route for the driving minimap (drive-hud.ts), from where the player is on it. */
  get minimapRoute(): { pts: Float32Array; cum: Float32Array; from: number } | undefined {
    return this.route && this.tracker ? { pts: this.route.pts, cum: this.route.cum, from: this.tracker.s } : undefined;
  }

  /** State for tests. */
  get state() {
    return {
      loaded: !!this.roads,
      mapOpen: this.mapOpen,
      view: this.screen?.state,
      destination: this.dest,
      route: this.route && { mode: this.route.mode, length: this.route.length, seconds: this.route.seconds, turns: this.route.maneuvers.length, settled: this.route.settled, ms: this.lastRouteMs, first: [this.route.pts[0], this.route.pts[1]] },
      along: this.tracker?.s,
      offset: this.tracker?.offset,
      remaining: this.tracker?.remaining,
      hint: this.panel.hidden ? '' : `${this.next.textContent} | ${this.rest.textContent}`,
      problem: this.problem,
    };
  }

  /** Search the places (tests). */
  search(q: string) {
    return this.placeIndex?.search(q, 8, this.host.player()) ?? [];
  }

  /** Map screen access for tests. */
  get map(): MapScreen | undefined {
    return this.screen;
  }

  /** Per frame. */
  update(now: number): void {
    this.screen?.update(now);
    const dest = this.dest;
    const r = this.route;
    const t = this.tracker;
    if (!dest || !r || !t) {
      hide(this.panel, true);
      this.ribbon.visible = false;
      return;
    }
    const p = this.host.player();
    t.update(p.x, p.z);
    // arrived: at the destination, or at the end of the road to it (not while the map is open: a point chosen near the
    // player stays, to teleport to its height and heading)
    if (!this.mapOpen && !this.host.choosing?.() && !this.host.held?.() && (Math.hypot(p.x - dest.x, p.z - dest.z) < ARRIVED || (r.length - t.s < ARRIVED && t.offset < ARRIVED))) {
      // (after a teleport its own note stays: it says that a race ended, for example)
      if (performance.now() > this.quietUntil) this.host.note(translate('map.nav.arrived', { place: dest.label }));
      if (dest.race !== undefined) this.host.arrivedAtRace?.(dest.race);
      this.clearDestination();
      this.panel.hidden = true;
      return;
    }
    // a new route when the way of travelling changes, or after a while off the route
    const mode = this.mode();
    const limit = p.flying ? OFF_ROUTE.fly : OFF_ROUTE[mode];
    // off the route: far from it, and a road is nearer (away from all roads, a new route would start at the same place)
    if (t.offset > limit && !this.offSince && now - this.offChecked > 1000) {
      this.offChecked = now;
      const road = this.roads?.nearest(p.x, p.z, mode, t.offset, undefined, true);
      if (road && road.distance + limit < t.offset) this.offSince = now;
    } else if (t.offset <= limit) this.offSince = 0;
    if (now - this.lastRoute > REROUTE_GAP_MS && (mode !== r.mode || (this.offSince && now - this.offSince > OFF_ROUTE_SECONDS * 1000))) {
      this.plan();
      if (this.route) this.host.note(translate(mode !== r.mode ? (mode === 'car' ? 'map.nav.newRouteCar' : 'map.nav.newRouteFoot') : 'map.nav.offRoute'));
      return;
    }
    this.hud(t);
    this.updateRibbon(t);
  }

  private hud(t: RouteTracker): void {
    const r = t.route;
    const next = t.next();
    const left = t.remaining;
    const eta = formatDuration((r.seconds * left) / Math.max(1, r.length + r.dest.gap));
    hide(this.panel, this.mapOpen || !!this.host.choosing?.());
    if (next && next.distance < 3000) {
      writeText(this.arrow, TURN_ARROWS[next.maneuver.kind]);
      writeText(this.next, translate('map.nav.turnIn', { distance: formatDistance(next.distance), turn: turnText(next.maneuver) }));
    } else {
      writeText(this.arrow, '↑');
      const end = r.length - t.s;
      writeText(this.next, next ? translate('map.nav.follow', { distance: formatDistance(next.distance) }) : translate(end > 30 ? 'map.nav.destinationIn' : 'map.nav.destinationOffRoad', { distance: formatDistance(left) }));
    }
    writeText(this.rest, `${this.dest!.label} · ${formatDistance(left)} · ${eta}${t.offset > 30 ? ` · ${translate('map.nav.offRouteBy', { distance: formatDistance(t.offset) })}` : ''}`);
  }

  /** The ribbon from the player's place on the route over the next few hundred metres (rebuilt every 10 m, and when roads are loaded). */
  private updateRibbon(t: RouteTracker): void {
    const r = t.route;
    const drawn = this.drawn;
    if (this.mapOpen || !drawn) return;
    if (Math.abs(t.s - this.ribbonAt) < 10 && this.ribbonVersion === drawn.version && this.ribbon.visible) return;
    this.ribbonAt = t.s;
    this.ribbonVersion = drawn.version;
    const s0 = Math.max(0, t.s - 15);
    const s1 = Math.min(r.length, t.s + RIBBON_AHEAD);
    if (s1 - s0 < 2) {
      this.ribbon.visible = false;
      return;
    }
    const pts = drawn.line(s0, s1);
    const half = RIBBON_WIDTH[r.mode] / 2;
    const pos = new Float32Array(pts.length * 6);
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)]!;
      const b = pts[Math.min(pts.length - 1, i + 1)]!;
      let dx = b[0] - a[0];
      let dz = b[1] - a[1];
      const l = Math.hypot(dx, dz) || 1;
      dx /= l;
      dz /= l;
      const [x, z, roadY] = pts[i]!;
      const ground = this.host.terrainHeightAt(x, z);
      // on the ground, or on the road's own height where it runs above (bridges), far below (tunnels) or the ground is not loaded
      const y = (ground === undefined || roadY > ground + 2 || roadY < ground - 3 ? roadY : ground) + RIBBON_LIFT;
      pos.set([x - dz * half, y, z + dx * half, x + dz * half, y, z - dx * half], i * 6);
    }
    const index: number[] = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = i * 2;
      index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const geo = this.ribbon.geometry;
    geo.setAttribute('position', new BufferAttribute(pos, 3));
    geo.setIndex(index);
    geo.computeBoundingSphere();
    this.ribbon.visible = true;
  }
}
