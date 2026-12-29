import { createHash } from 'node:crypto';
import { chromium } from '@playwright/test';
import { ExtrudeGeometry, Shape, Vector3 } from 'three';
import { createServer } from 'vite';
import { placeAt } from '../tools/object/check.ts';
import { MakeNode, writeGlb } from '../tools/object/write-glb.ts';
import { viewerPackages } from './package-server.ts';
import { mkdirSync } from 'node:fs';
import { checkExtraObject, readExtraModel } from './src/extra-object-file.ts';
/** A try of the branch feat/world-places, not for merging. MAP_DIR: a folder with the block 2720-1072. OUT: a folder for the pictures. CHROME: a browser of your own. */
const DRY = process.argv.includes('--dry');
if (!DRY && (!process.env.MAP_DIR || !process.env.OUT)) throw new Error('MAP_DIR and OUT are missing');
const OUT = `${process.env.OUT}/world-`;
const SCRATCH = `${process.env.OUT}/work`;
if (!DRY) mkdirSync(SCRATCH, { recursive: true });
process.env.MAP_START = '2720-1072';
process.env.USER_DIR = `${SCRATCH}/user`;
let X = { e0: 2_728_000, n0: 1_080_000 };
let [x, z] = [0, 0];
let extras: object[] = [];
let glb: Uint8Array = new Uint8Array();
/** As the map has them (in the frame of the block); the page gives its own. */
let parts: { id: string; min: [number, number, number]; max: [number, number, number]; hull: [number, number][] }[] = [
  { id: 'osm-w285868928', min: [-918.02, 197.2, 2218.46], max: [-901.69, 209.43, 2238.63], hull: [[-918.02, 2230.09], [-916.71, 2223.98], [-913.35, 2218.46], [-901.69, 2221.24], [-905.78, 2238.63], [-917.67, 2235.82]] },
  { id: 'osm-w286307070', min: [-913.35, 197.57, 2211.1], max: [-906.72, 202.76, 2219.67], hull: [[-913.35, 2218.46], [-911.44, 2211.1], [-906.72, 2212.31], [-908.63, 2219.67]] },
];
/** A red block on the outlines of the plain buildings, 11 m high and 5 m into the ground, with its middle at its place. */
async function make(): Promise<void> {
  const xs = parts.flatMap((p) => [p.min[0], p.max[0]]);
  const zs = parts.flatMap((p) => [p.min[2], p.max[2]]);
  [x, z] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2];
  const node = new MakeNode('hall', new Vector3());
  for (const p of parts) {
    const s = new Shape();
    (p.hull as [number, number][]).forEach(([px, pz], i) => (i ? s.lineTo(px - x, -(pz - z)) : s.moveTo(px - x, -(pz - z))));
    const g = new ExtrudeGeometry(s, { depth: 16, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, -5, 0);
    g.deleteAttribute('uv');
    g.setIndex([...Array(g.getAttribute('position').count).keys()]);
    node.surface('red', g);
  }
  glb = new Uint8Array(writeGlb([node], { red: { colour: 0xc8442a } }, 'try'));
  extras = [{ id: 'try-hall', kind: 'landmark', name: 'Try hall', author: 'A test', licence: 'CC-BY-4.0', collision: 'replaced', size: { width: Math.max(...xs) - Math.min(...xs), length: Math.max(...zs) - Math.min(...zs), height: 11 },
    sources: [{ use: 'measure', title: 'OpenStreetMap', author: 'OpenStreetMap contributors', url: 'https://www.openstreetmap.org/copyright', licence: 'ODbL-1.0' }],
    place: { map: 'lv95', at: [X.e0 + x, X.n0 - z], heading: 180, replaces: parts.map((p) => ({ id: p.id, at: [X.e0 + (p.min[0] + p.max[0]) / 2, X.n0 - (p.min[2] + p.max[2]) / 2], size: [p.max[0] - p.min[0], p.max[2] - p.min[2]] })) },
    model: 'http://localhost/try-model.glb', sha256: createHash('sha256').update(glb).digest('hex') }];
  const checked = checkExtraObject(extras[0]);
  if (typeof checked === 'string') throw new Error(checked);
  await readExtraModel(checked.entry, glb);
  (extras[0] as { model: string }).model = './try-model.glb';
}
if (DRY) {
  await make();
  console.log('the object is good', JSON.stringify(extras).slice(0, 700));
  process.exit(0);
}
const server = await createServer({ configFile: false, root: import.meta.dirname, base: './', cacheDir: `${SCRATCH}/vite`, logLevel: 'warn', plugins: [viewerPackages()], server: { host: '127.0.0.1', port: 5391, strictPort: true, hmr: false } });
await server.listen();
const browser = await chromium.launch({ ...(process.env.CHROME ? { executablePath: process.env.CHROME } : { channel: 'chromium' }), args: ['--use-angle=vulkan', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('console', (m) => /landmarks|extra objects|error/i.test(m.text()) && console.log('  page:', m.text().slice(0, 300)));
page.on('pageerror', (e) => console.log('  PAGE ERROR', e.message));
const P = placeAt(45.83967, 9.07438)!;
console.log('place', JSON.stringify(P));
await page.route('**/src/main.ts*', async (r) => {
  const res = await r.fetch();
  const text = await res.text();
  const at = /\.\.\.garages\.length/;
  if (!at.test(text)) throw new Error('main.ts looks different');
  return r.fulfill({ response: res, body: text.replace(at, '...{ extraObjects: window.tryExtras }, ...garages.length') });
});
await page.route('**/try-model.glb', (r) => r.fulfill({ body: Buffer.from(glb), contentType: 'model/gltf-binary' }));
const vt = <R,>(fn: string): Promise<R> => page.evaluate(`(async (vt) => { const w = vt.worldStreamer; ${fn} })(window.vt)`) as Promise<R>;
await page.addInitScript(() => void (navigator.getGamepads = () => [null, null, null, null]));
const open = async (de: number, dn: number, up: number, heading: number): Promise<void> => {
  await page.addInitScript(`window.tryExtras = ${JSON.stringify(extras)}`);
  await page.goto(`http://127.0.0.1:5391/?quality=high&at=${P.at[0] + de},${P.at[1] + dn},${up},${heading}`);
  await page.waitForFunction(() => 'vt' in window, undefined, { timeout: 120_000 });
  await vt('await vt.ready');
  await page.locator('#splash').waitFor({ state: 'hidden', timeout: 180_000 });
  await page.waitForTimeout(4000);
};
await open(-45, -45, 25, 45);
X = await vt(`return { e0: w.origin.e0, n0: w.origin.n0 }`);
[x, z] = [P.at[0] - X.e0, X.n0 - P.at[1]];
const state = (): string => `const m = w.landmarks.ready.find((l) => l.replaces.length); const b = w.buildingAt(${x}, ${z}); const cam = w.views[0];
  return { building: b && b.ref, shown: w.landmarks.shown, y: m && m.root.position.y, waits: m && m.waits, ground: w.terrainHeightAt(${x}, ${z}), levels: w.levelAt ? w.levelAt(${x}, ${z}) : undefined, far: cam && Math.round(Math.hypot(cam.x - ${x}, cam.z - ${z})), camY: cam && Math.round(cam.y), previewsawaited: w.landmarks.awaitedGround().length };`;
parts = await vt(`const out = []; for (const it of w.items.values()) if (it.kind === 'buildings' && it.state === 'ready' && it.extras) it.extras.buildings.forEach((b, i) => { if (/osm-w(285868928|286307070)$/.test(b.id)) { const d = w.describeBuilding(it, i, 0); out.push({ id: d.ref, min: d.min.toArray(), max: d.max.toArray(), hull: d.hull }); } }); return out;`);
console.log('parts', JSON.stringify(parts).slice(0, 900));
console.log('plain', JSON.stringify(await vt(state())));
await page.screenshot({ path: `${OUT}1-plain-near.png` });
await make();
// far first: the finest ground there is not needed for the picture
for (const [name, de, dn, up, h] of [['2-far-1500', -1060, -1060, 350, 45], ['3-far-600', -424, -424, 160, 45], ['4-near', -45, -45, 25, 45], ['5-other-side', 40, 40, 12, 225]] as const) {
  await open(de, dn, up, h);
  await page.waitForFunction(`window.vt.worldStreamer.landmarks.shown.length > 0`, undefined, { timeout: 40_000 }).catch(() => console.log('  NOT SHOWN'));
  await page.waitForTimeout(1500);
  console.log(name, JSON.stringify(await vt(state())));
  await page.screenshot({ path: `${OUT}${name}.png` });
}
// in one visit: from near to far and back it keeps its height
await vt(`const c = vt.walker.position; window.home = c.clone(); c.x -= 1000; c.y += 300; c.z += 1000;`);
await page.waitForTimeout(8000);
console.log('gone far', JSON.stringify(await vt(state())));
await vt(`vt.walker.position.copy(window.home);`);
await page.waitForTimeout(6000);
console.log('back', JSON.stringify(await vt(state())));
console.log('solid', JSON.stringify(await vt(`return { wall: !!w.buildingAt(${x}, ${z}), credits: vt.shownExtraObjects().map((o) => o.id) }`)));
await browser.close();
await server.close();
process.exit(0);
