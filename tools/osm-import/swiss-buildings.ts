/**
 * The 3D buildings swisstopo has beyond the border. swissTLM3D outlines say
 * where to look only: about a third of the outlines there have no model in
 * swissBUILDINGS3D. The sheets are large, so threads read them side by side.
 */
import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { boundingRect, rectsOverlap, rectToPolygon, type Polygon, type Rect, type Ring } from '../lib/geometry.ts';
import { sheetBuildings, sheetEnvelope } from '../map/building-sheets.ts';
import { buildingRect } from '../map/citygml.ts';
import { inRing } from './features.ts';

/** Side of the squares the outlines are found by, m. */
const SQUARE = 100;
/** How far a building's first point may lie from the outline it belongs to, m. */
const REACH = 200;
/** Threads at most: each holds a part of a sheet as text. */
const THREADS = 6;

/** The plan of the buildings of one sheet that touch one of `spots`: their ground, or their roofs. */
export async function sheetOutlines(file: string, spots: readonly Rect[]): Promise<Ring[]> {
  const near = ([e, n]: [number, number]): boolean => spots.some((s) => e >= s.minE - REACH && e <= s.maxE + REACH && n >= s.minN - REACH && n <= s.maxN + REACH);
  const out: Ring[] = [];
  const area = boundingRect(spots.flatMap(rectToPolygon));
  for await (const b of sheetBuildings(file, { minE: area.minE - REACH, minN: area.minN - REACH, maxE: area.maxE + REACH, maxN: area.maxN + REACH }, REACH, near)) {
    const r = buildingRect(b);
    if (!spots.some((s) => rectsOverlap(r, s))) continue;
    const ground = b.surfaces.filter((x) => x.type === 'ground');
    for (const x of ground.length ? ground : b.surfaces.filter((y) => y.type === 'roof'))
      for (const [outer] of x.polygons) {
        const ring: Ring = [];
        for (let i = 0; i < outer!.length; i += 3) ring.push([outer![i]!, outer![i + 1]!]);
        out.push(ring);
      }
  }
  return out;
}

interface Task {
  file: string;
  spots: Rect[];
}

async function inThreads(tasks: readonly Task[]): Promise<Ring[]> {
  const todo = [...tasks];
  const out: Ring[] = [];
  const thread = (): Promise<void> =>
    new Promise((resolve, reject) => {
      const w = new Worker(new URL(import.meta.url), { workerData: 'swiss-buildings' });
      const next = (): void => {
        const task = todo.pop();
        if (task) w.postMessage(task);
        else void w.terminate().then(() => resolve());
      };
      w.on('message', (rings: Ring[]) => {
        for (const r of rings) out.push(r);
        next();
      });
      w.on('error', reject);
      next();
    });
  await Promise.all(Array.from({ length: Math.min(THREADS, availableParallelism(), tasks.length) }, thread));
  return out;
}

/** Whether a Swiss 3D building stands where a building does, near the outlines in `spots`. */
export async function swissBuildings(sheets: readonly string[], spots: readonly Rect[]): Promise<(p: Polygon) => boolean> {
  const tasks: Task[] = [];
  for (const file of spots.length ? sheets : []) {
    const env = await sheetEnvelope(file);
    const here = env ? spots.filter((r) => rectsOverlap(r, env)) : [...spots];
    if (here.length) tasks.push({ file, spots: here });
  }
  return coveredBy(await inThreads(tasks));
}

/** Whether one of the rings covers a building's middle, or most of its corners (a neighbour in a row shares some). */
export function coveredBy(rings: readonly Ring[]): (p: Polygon) => boolean {
  const squares = new Map<string, Ring[]>();
  for (const ring of rings) {
    const box = boundingRect([[ring]]);
    for (let e = Math.floor(box.minE / SQUARE); e * SQUARE <= box.maxE; e++)
      for (let n = Math.floor(box.minN / SQUARE); n * SQUARE <= box.maxN; n++) {
        const list = squares.get(`${e},${n}`);
        if (list) list.push(ring);
        else squares.set(`${e},${n}`, [ring]);
      }
  }
  const covered = (q: [number, number]): boolean => (squares.get(`${Math.floor(q[0] / SQUARE)},${Math.floor(q[1] / SQUARE)}`) ?? []).some((r) => inRing(q, r));
  return (p) => {
    const ring = p[0]!.slice(0, -1);
    const mid: [number, number] = [ring.reduce((s, q) => s + q[0], 0) / ring.length, ring.reduce((s, q) => s + q[1], 0) / ring.length];
    return covered(mid) || ring.filter(covered).length > ring.length / 2;
  };
}

if (!isMainThread && workerData === 'swiss-buildings') parentPort!.on('message', (t: Task) => void sheetOutlines(t.file, t.spots).then(
    (rings) => parentPort!.postMessage(rings),
    // thrown outside the promise, so the thread ends with the error
    (err: unknown) => setImmediate(() => { throw err; }),
  ));
