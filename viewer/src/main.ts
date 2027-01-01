/**
 * The local app: reads the URL and asks the local server what it serves (`/packages.json`), then starts the game
 * engine (game.ts) with the house at `./house/`, the world package at `./map/`, the user data under `./api/user/`
 * and the settings in this browser. `boot` starts it again after `window.vt.dispose()`. See viewer/README.md.
 *
 * `?published=<base URL>[&block=<id>]` plays a published map instead (tools/blocks/README.md, "Publishing"): the
 * blocks streamed from any static web server or public bucket (published-world.ts), starting in `block` (default the
 * first active one), its neighbours joining as the player comes within `&reach=<m>` (default 10 km; `&neighbours=0`: the start block only;
 * `&release=<id>:<revision>,…`: those revisions only), without the house; without the local server (a static copy of
 * the built viewer) races are kept for the visit only.
 *
 * `?lastplace=1` starts where the last visit with it ended (`GameOptions.lastPlace`), unless `?at=` names a place.
 *
 * `?garages=<name>,…` opens underground garages of `models/garages/` (an experiment, garages.ts); without it there are none.
 *
 * `?benchmark=run` (or `1`), `?benchmark=sweep` or `?benchmark=route:<id>` runs the benchmark once the game is ready
 * (game.ts `GameHandle.benchmark`, viewer/README.md "Measuring the frame rate").
 */
import { startGame, type GameHandle, type StartPoint } from './game.ts';
import { urlOptions } from './settings.ts';
import { blockPickerPlugin } from './local-plugins.ts';
import { Splash } from './splash.ts';
import { CATALOG_KEY } from '../../tools/blocks/publish-format.ts';
import { baseUrlResolver } from './published-source.ts';
import { PublishedWorld, type Release } from './published-world.ts';
import { SavedMaps } from './saved-maps.ts';
import { savedMapsPlugin } from './saved-maps-page.ts';
import { tryObjectPlugin } from './try-object.ts';
import { HttpUserStore, MemoryUserStore } from './user-store.ts';
import { landmarkFolder } from './landmark-layer.ts';
import { vehicleFolder } from './vehicle-list.ts';
import { PackageSource, type TileSource } from './world-package.ts';
import { parsePosition } from './location.ts';
import { WorkshopObjects } from './workshop-objects.ts';
import { workshopPlugin } from './workshop-page.ts';
import type { Garage } from './garage.ts';
import { gameLocale, t, useLocale } from './locale.ts';
import { readLastPlace } from './last-place.ts';
import { LAST_PLACE_KEY } from './storage-keys.ts';

const HOUSE_URL = './house/';
const MAP_URL = './map/';
const BLOCK_PICKER_URL = './blocks.html';

/** `?at=E,N[,height[,heading]]`: start over this LV95 point (height above the ground, m, default 180; heading in degrees from north, default 0). */
function startPoint(params: URLSearchParams): StartPoint | undefined {
  const p = parsePosition(params.get('at') ?? '');
  return p && { e: p.e, n: p.n, height: p.above ?? 180, heading: p.heading ?? 0 };
}

function numberParam(params: URLSearchParams, name: string): number | undefined {
  const v = Number(params.get(name));
  return params.has(name) && Number.isFinite(v) ? v : undefined;
}

function localStore(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined; // storage disabled: settings and best times last for the visit only
  }
}

/** Which packages the local server serves (undefined: a server that does not say). */
async function served(): Promise<{ house?: boolean; map?: boolean; interior?: string | false; workshop?: boolean } | undefined> {
  const res = await fetch('./packages.json', { cache: 'no-store' });
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`./packages.json: HTTP ${res.status}`);
  return res.json();
}

/** `?release=<block>:<revision>[:<index sha256>],…`: pinned revisions (undefined: the catalog's active ones). */
function releaseParam(params: URLSearchParams): Release | undefined {
  const v = params.get('release');
  if (!v) return undefined;
  const out: Release = {};
  for (const part of v.split(',')) {
    const [block, revision, indexSha256] = part.split(':');
    if (block && revision) out[block] = { revision, ...(indexSha256 ? { indexSha256 } : {}) };
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * The published map to play, starting in `block` (default: the release's first, else the catalog's first active
 * block). The catalog is read by the world itself, so the blocks still play from the browser's cache when it cannot
 * be read.
 */
function openPublished(base: string, params: URLSearchParams): Promise<PublishedWorld> {
  const baseUrl = new URL(base.endsWith('/') ? base : `${base}/`, location.href).href;
  const block = params.get('block');
  const release = releaseParam(params);
  return PublishedWorld.open({
    catalog: new URL(CATALOG_KEY, baseUrl).href,
    resolve: baseUrlResolver(baseUrl),
    ...(block ? { start: block } : {}),
    ...(release ? { release } : {}),
    neighbours: params.get('neighbours') !== '0',
    ...(numberParam(params, 'reach') !== undefined ? { reach: numberParam(params, 'reach')! } : {}),
  });
}

/** `?garages=<name>,…`: the garages with these names that come with the viewer. */
function garagesParam(params: URLSearchParams): Promise<Garage[]> {
  const names = (params.get('garages') ?? '').split(',').filter((n) => /^[a-z0-9-]+$/.test(n));
  const load = async (n: string): Promise<Garage[]> => {
    try {
      const res = await fetch(`./models/garages/${n}.json`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return [(await res.json()) as Garage];
    } catch (e) {
      console.error(`[garages] models/garages/${n}.json:`, e);
      return [];
    }
  };
  return Promise.all(names.map(load)).then((list) => list.flat());
}

/** Starts the local game; the handle's debug object becomes `window.vt` (console and test scripts). */
export async function boot(): Promise<GameHandle> {
  const params = new URLSearchParams(location.search);
  // the start screen's texts in the game's language (startGame chooses the same one)
  await useLocale(gameLocale(localStore()));
  const splash = new Splash(document.getElementById('splash')!);
  const publishedBase = params.get('published');
  splash.step(t(publishedBase ? 'game.loading.published' : 'game.loading.packages'), 0, 0.05);
  let packages: Awaited<ReturnType<typeof served>>;
  let published: PublishedWorld | undefined;
  try {
    // a static copy of the viewer has no local server: no packages.json (a bucket answers 403 or 404), or not JSON
    // (a page in its place); no connection at all is an error, not a reason to keep the races for this visit only
    packages = publishedBase ? await served().catch((err: unknown) => (err instanceof TypeError ? Promise.reject(err) : undefined)) : await served();
    if (publishedBase) published = await openPublished(publishedBase, params);
  } catch (err) {
    splash.fail(err instanceof Error ? err.message : String(err));
    throw err;
  }
  const source: TileSource | undefined = published ?? (packages?.map === false ? undefined : new PackageSource(MAP_URL));
  /** The local server keeps races and removals; a published map served without it keeps races for the visit. */
  const localServer = !published || packages !== undefined;
  /** A published map can be saved in the browser (settings, "Saved maps"). */
  const saved = published && new SavedMaps(published);
  /** The objects of the workshop, where the local server has an address for them and there is a map to stand in. */
  const workshop = source && packages?.workshop ? new WorkshopObjects() : undefined;
  const storage = localStore();
  // the races, the road styles and the placed objects
  const userStore = localServer ? new HttpUserStore() : new MemoryUserStore();
  const lastPlace = storage && params.get('lastplace') === '1' ? { storage, key: LAST_PLACE_KEY } : undefined;
  const garages = await garagesParam(params);
  const handle = await startGame({
    container: document.getElementById('game')!,
    ...(source ? { source } : {}),
    // the country outline under the map (also served for the block picker)
    outline: './ch-overview.json',
    countryPlaces: './ch-places.json',
    ...(published || packages?.house === false ? {} : { house: { url: HOUSE_URL, interior: params.get('interior') !== '0' && (packages?.interior ?? false) } }),
    // both stores stay on this computer, so the players' names may be kept in them (features.localPlayers)
    userStore,
    settingsStorage: storage,
    // (the built-in car shows until this one is loaded)
    defaults: { carModel: 'ghepardo' },
    // the vehicles that come with the game, and those in the user folder (vehicles-server.ts)
    vehicles: [vehicleFolder('./models/vehicles/'), ...(localServer ? [vehicleFolder('./vehicles/')] : [])],
    // the landmarks that come with the game (`?landmarks=0`: every building plain, to compare)
    ...(params.get('landmarks') === '0' ? {} : { landmarks: [landmarkFolder('./models/landmarks/')] }),
    ...(garages.length ? { garages } : {}),
    ...(workshop ? { extraObjects: workshop.inArea } : {}),
    // earlier versions kept the road styles in the browser: those are copied into the user folder once
    ...(published ? {} : { roadStyles: { store: userStore, ...(storage ? { copyFrom: { mapId: new URL(MAP_URL, document.baseURI).pathname, storage } } : {}) }, placedObjects: { store: userStore } }),
    // `?imagery=0` / `?addresses=0`: play without the aerial imagery looks or the address layer, as a published map without them does
    features: { imagery: params.get('imagery') !== '0', removals: localServer, xr: true, addresses: params.get('addresses') !== '0', localPlayers: true },
    start: startPoint(params) ?? (lastPlace && readLastPlace(lastPlace)),
    ...(lastPlace ? { lastPlace } : {}),
    visit: {
      settings: urlOptions(params),
      quality: params.get('quality'),
      reversedDepth: params.get('depth') !== 'standard',
      framebufferScale: numberParam(params, 'fb'),
      foveation: numberParam(params, 'foveation'),
      colours: params.get('colours') === 'finish' ? 'finish' : 'kind',
      roads: params.get('roads') !== '0',
      buildings: params.get('buildings'),
      ground: params.get('ground'),
    },
    loading: splash,
    plugins: [blockPickerPlugin(BLOCK_PICKER_URL), tryObjectPlugin(), ...(saved ? [savedMapsPlugin(saved)] : []), ...(workshop ? [workshopPlugin(workshop)] : [])],
  });
  // `window.vt` lets go of a disposed game, so its scene and data can be freed (unless a newer game has taken its place)
  const debug = handle.debug;
  debug.shownExtraObjects = handle.shownExtraObjects;
  debug.openGarages = handle.openGarages;
  // the published map's world: its counters, blocks and `preload` (console and test scripts)
  if (published) debug.published = published;
  if (saved) debug.saved = saved;
  debug.dispose = () =>
    handle.dispose().then(() => {
      published?.dispose();
      if ((window as { vt?: unknown }).vt === debug) delete (window as { vt?: unknown }).vt;
    });
  Object.assign(window, { vt: debug });
  const bench = params.get('benchmark');
  if (bench) {
    const route = /^route:(.+)$/.exec(bench)?.[1];
    // a failure is told in the game's note
    handle.benchmark(route ? { kind: 'route', route } : { kind: bench === 'sweep' ? 'sweep' : 'run' }).catch(() => undefined);
  }
  return handle;
}

void boot();
