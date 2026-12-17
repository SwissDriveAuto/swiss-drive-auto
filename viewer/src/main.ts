/**
 * The local app: reads the URL and asks the local server what it serves (`/packages.json`), then starts the game
 * engine (game.ts) with the house at `./house/`, the world package at `./map/`, the user data under `./api/user/`
 * and the settings in this browser. `boot` starts it again after `window.vt.dispose()`. See viewer/README.md.
 *
 * `?published=<base URL>[&block=<id>]` plays a published map instead (tools/blocks/README.md, "Publishing"): the
 * block streamed from any static web server or public bucket (published-source.ts), without the house; without the
 * local server (a static copy of the built viewer) races are kept for the visit only.
 */
import { startGame, type GameHandle, type StartPoint } from './game.ts';
import { urlOptions } from './settings.ts';
import { blockPickerPlugin } from './local-plugins.ts';
import { Splash } from './splash.ts';
import { CATALOG_KEY, checkCatalog } from '../../tools/blocks/publish-format.ts';
import { baseUrlResolver, PublishedSource } from './published-source.ts';
import { HttpUserStore, MemoryUserStore } from './user-store.ts';
import { PackageSource, type TileSource } from './world-package.ts';

const HOUSE_URL = './house/';
const MAP_URL = './map/';
const BLOCK_PICKER_URL = './blocks.html';

/** `?at=E,N[,height[,heading]]`: start over this LV95 point (height above the ground, m, default 180; heading in degrees from north, default 0). */
function startPoint(params: URLSearchParams): StartPoint | undefined {
  const v = (params.get('at') ?? '').split(',').map(Number);
  if (v.length < 2 || v.some((x) => !Number.isFinite(x))) return undefined;
  return { e: v[0]!, n: v[1]!, height: v[2] ?? 180, heading: v[3] ?? 0 };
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
async function served(): Promise<{ house?: boolean; map?: boolean; interior?: boolean } | undefined> {
  const res = await fetch('./packages.json', { cache: 'no-store' });
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`./packages.json: HTTP ${res.status}`);
  return res.json();
}

/**
 * The published block to play: `block`, or the first block of the catalog with an active revision. With a block named,
 * the catalog is read by the source itself, so the block still plays from the browser's cache when it cannot be read.
 */
async function openPublished(base: string, block: string | null): Promise<PublishedSource> {
  const baseUrl = new URL(base.endsWith('/') ? base : `${base}/`, location.href).href;
  const catalogUrl = new URL(CATALOG_KEY, baseUrl).href;
  const resolve = baseUrlResolver(baseUrl);
  if (block) return PublishedSource.open({ catalog: catalogUrl, block, resolve });
  const res = await fetch(catalogUrl, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${catalogUrl}: HTTP ${res.status}`);
  const catalog = checkCatalog(await res.json());
  const first = Object.keys(catalog.blocks)
    .sort()
    .find((id) => catalog.blocks[id]!.active);
  if (!first) throw new Error('the published map has no active block');
  return PublishedSource.open({ catalog, block: first, resolve, storeId: catalogUrl });
}

/** Starts the local game; the handle's debug object becomes `window.vt` (console and test scripts). */
export async function boot(): Promise<GameHandle> {
  const params = new URLSearchParams(location.search);
  const splash = new Splash(document.getElementById('splash')!);
  const publishedBase = params.get('published');
  splash.step(publishedBase ? 'Reading the published map…' : 'Reading the packages…', 0, 0.05);
  let packages: Awaited<ReturnType<typeof served>>;
  let published: PublishedSource | undefined;
  try {
    // a static copy of the viewer has no local server: no packages.json (a bucket answers 403 or 404), or not JSON
    // (a page in its place); no connection at all is an error, not a reason to keep the races for this visit only
    packages = publishedBase ? await served().catch((err: unknown) => (err instanceof TypeError ? Promise.reject(err) : undefined)) : await served();
    if (publishedBase) published = await openPublished(publishedBase, params.get('block'));
  } catch (err) {
    splash.fail(err instanceof Error ? err.message : String(err));
    throw err;
  }
  const source: TileSource | undefined = published ?? (packages?.map === false ? undefined : new PackageSource(MAP_URL));
  /** The local server keeps races and removals; a published map served without it keeps races for the visit. */
  const localServer = !published || packages !== undefined;
  const handle = await startGame({
    container: document.getElementById('game')!,
    ...(source ? { source } : {}),
    ...(published || packages?.house === false ? {} : { house: { url: HOUSE_URL, interior: !!packages?.interior && params.get('interior') !== '0' } }),
    userStore: localServer ? new HttpUserStore() : new MemoryUserStore(),
    settingsStorage: localStore(),
    // `?imagery=0` / `?addresses=0`: play without the aerial imagery looks or the address layer, as a published map without them does
    features: { imagery: params.get('imagery') !== '0', removals: localServer, xr: true, addresses: params.get('addresses') !== '0' },
    start: startPoint(params),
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
    plugins: [blockPickerPlugin(BLOCK_PICKER_URL)],
  });
  // `window.vt` lets go of a disposed game, so its scene and data can be freed (unless a newer game has taken its place)
  const debug = handle.debug;
  // the published map's source: its counters and `preload` (console and test scripts)
  if (published) debug.published = published;
  debug.dispose = () =>
    handle.dispose().then(() => {
      if ((window as { vt?: unknown }).vt === debug) delete (window as { vt?: unknown }).vt;
    });
  Object.assign(window, { vt: debug });
  return handle;
}

void boot();
