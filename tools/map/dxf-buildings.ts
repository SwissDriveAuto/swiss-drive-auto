/**
 * Streaming reader for the DXF files of swissBUILDINGS3D 2.0, zipped as swisstopo publishes them (one file per map
 * sheet): the buildings of the places where swissBUILDINGS3D 3.0 has no CityGML file. It gives the same bodies as
 * citygml.ts.
 *
 * A building is a `POLYLINE` that is a polyface mesh: `VERTEX` records with the corners, then `VERTEX` records with the
 * triangles, which name their corners by number. The layer names the kind. The file does not say what is a wall and what
 * a roof, and has neither an EGID nor a number of the building that lasts:
 *
 * - **Walls and roofs:** the corners of a triangle run counter-clockwise seen from outside. What stands upright is a
 *   wall, what faces up is a roof, and what faces down is the floor, or the underside of the eaves, which is left out
 *   because CityGML has none.
 * - **Open buildings** are thin plates. CityGML has only their roof, so the rest of the plate is left out.
 * - **The id** is made from the place and the height of the building, so it stays when the file is published again.
 */
import type { Rect } from '../lib/geometry.ts';
import { buildingRect, gmlText, type CityBuilding, type Surface } from './citygml.ts';

/** The kinds (layers) that are a roof without walls. */
const OPEN_KINDS: ReadonlySet<string> = new Set(['Offenes Gebaeude', 'Flugdach']);
/** The upward part of a unit normal: up to this much is a wall (the walls of the data stand exactly upright), and a face that looks down at least this much is no wall. */
const UPRIGHT = 0.05;
const DOWN = -0.3;
/** The underside of the eaves lies at most this far under the roof, m. */
const EAVES_DEPTH = 0.5;
/** Longest header that is searched for the extent, characters. */
const HEADER = 200_000;

type P3 = readonly [number, number, number];

/** One entity of the file: what it is, and the values of its group codes (the first of each). */
type Entity = { type: string; values: Map<number, string> };

/** The entities of the drawing. Throws for a file that is cut off or is no DXF. */
async function* entities(file: string): AsyncGenerator<Entity> {
  let rest = '';
  let code: number | undefined;
  let line = 0;
  let inside = false;
  let named = false;
  let ended = false;
  let entity: Entity | undefined;
  for await (const chunk of gmlText(file)) {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop()!;
    for (const raw of lines) {
      line++;
      const text = raw.trim();
      if (code === undefined) {
        code = /^-?\d+$/.test(text) ? Number(text) : Number.NaN;
        if (Number.isNaN(code)) throw new Error(`${file}: line ${line} is no DXF group code`);
        continue;
      }
      if (code === 0) {
        if (entity) yield entity;
        entity = undefined;
        named = text === 'SECTION';
        if (text === 'ENDSEC') inside = false;
        else if (text === 'EOF') ended = true;
        else if (inside) entity = { type: text, values: new Map() };
      } else if (named && code === 2) {
        inside = text === 'ENTITIES';
        named = false;
      } else if (entity && !entity.values.has(code)) entity.values.set(code, text);
      code = undefined;
    }
  }
  if (!ended && !(code === 0 && rest.trim() === 'EOF')) throw new Error(`${file} ends before its end: download it again`);
}

/** The extent of the drawing from the header of the file, or undefined. */
export async function readDxfEnvelope(file: string): Promise<Rect | undefined> {
  let text = '';
  for await (const chunk of gmlText(file)) {
    text += chunk;
    const corner = (name: string): [number, number] | undefined => {
      const m = new RegExp(`\\$${name}\\s+10\\s+(\\S+)\\s+20\\s+(\\S+)\\s`).exec(text);
      return m ? [Number(m[1]), Number(m[2])] : undefined;
    };
    const [min, max] = [corner('EXTMIN'), corner('EXTMAX')];
    // (an empty drawing has its corners the wrong way round)
    if (min && max) return min[0] <= max[0] && min[1] <= max[1] ? { minE: min[0], minN: min[1], maxE: max[0], maxN: max[1] } : undefined;
    if (text.length > HEADER) return undefined;
  }
  return undefined;
}

/** The triangles without those that lie back to back (the wall between two parts of a building) or are there twice. */
function outerFaces(faces: readonly (readonly [number, number, number])[]): (readonly [number, number, number])[] {
  // a triangle from its smallest corner on, which keeps its direction
  const key = ([a, b, c]: readonly [number, number, number]): string => (a < b && a < c ? [a, b, c] : b < c ? [b, c, a] : [c, a, b]).join();
  const all = new Map(faces.map((f) => [key(f), f]));
  return [...all.values()].filter(([a, b, c]) => !all.has(key([c, b, a])));
}

/** The height of a triangle over a place, or undefined beside it. */
function heightAt([a, b, c]: readonly [P3, P3, P3], e: number, n: number): number | undefined {
  const turn = (p: P3, q: P3): number => (q[0] - p[0]) * (n - p[1]) - (q[1] - p[1]) * (e - p[0]);
  const [u, v, w] = [turn(b, c), turn(c, a), turn(a, b)];
  const all = u + v + w;
  const edge = -1e-6 * Math.abs(all);
  if (Math.abs(all) < 1e-9 || u * Math.sign(all) < edge || v * Math.sign(all) < edge || w * Math.sign(all) < edge) return undefined;
  return (u * a[2] + v * b[2] + w * c[2]) / all;
}

/** Walls, roofs and floors of a mesh: triangles, as in the CityGML files. */
export function surfacesOf(points: readonly P3[], faces: readonly (readonly [number, number, number])[], open: boolean): Surface[] {
  const walls: [P3, P3, P3][] = [];
  const roofs: [P3, P3, P3][] = [];
  const under: [P3, P3, P3][] = [];
  for (const f of outerFaces(faces)) {
    const [a, b, c] = f.map((i) => points[i]!) as [P3, P3, P3];
    const [u, v] = [[b[0] - a[0], b[1] - a[1], b[2] - a[2]] as const, [c[0] - a[0], c[1] - a[1], c[2] - a[2]] as const];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]] as const;
    const length = Math.hypot(...n);
    if (length < 1e-9) continue;
    const up = n[2] / length;
    (up > UPRIGHT ? roofs : up > DOWN ? walls : under).push([a, b, c]);
  }
  const floors = under.filter((t) => {
    const mid = [0, 1, 2].map((k) => (t[0][k]! + t[1][k]! + t[2][k]!) / 3) as [number, number, number];
    return !roofs.some((r) => {
      const h = heightAt(r, mid[0], mid[1]);
      return h !== undefined && h > mid[2] - 0.01 && h < mid[2] + EAVES_DEPTH;
    });
  });
  const surface = (type: Surface['type'], list: readonly [P3, P3, P3][]): Surface[] => (list.length ? [{ type, polygons: list.map((t) => [t.flat()]) }] : []);
  return [...surface('roof', roofs), ...(open ? [] : [...surface('wall', walls), ...surface('ground', floors)])];
}

/** The id of a building: the middle of its box and its highest point, in decimetres. */
function idOf(b: CityBuilding): string {
  const r = buildingRect(b);
  let top = -Infinity;
  for (const s of b.surfaces) for (const [ring] of s.polygons) for (let i = 2; i < ring!.length; i += 3) top = Math.max(top, ring![i]!);
  return `b2-${[(r.minE + r.maxE) / 2, (r.minN + r.maxN) / 2, top].map((v) => Math.round(v * 10)).join('-')}`;
}

/** As `readBuildings` of citygml.ts: the buildings whose middle lies in `area` (west and south edges included). A mesh without a roof is no building and is left out. */
export async function* readDxfBuildings(file: string, area: Rect, wanted: (p: [number, number]) => boolean = () => true): AsyncGenerator<CityBuilding> {
  const ids = new Map<string, number>();
  let mesh: { kind: string; points: P3[]; faces: [number, number, number][] } | undefined;
  const open = (): Error => new Error(`${file}: a building has no end (SEQEND): download it again`);
  for await (const { type, values } of entities(file)) {
    const number = (code: number): number => Number(values.get(code) ?? 0);
    if (mesh && type !== 'VERTEX' && type !== 'SEQEND') throw open();
    if (type === 'POLYLINE') mesh = number(70) & 64 ? { kind: values.get(8) ?? '', points: [], faces: [] } : undefined;
    else if (type === 'VERTEX' && mesh) {
      if (number(70) & 64) mesh.points.push([number(10), number(20), number(30)]);
      else {
        // (a negative number hides the edge that follows)
        const corners = [71, 72, 73, 74].map((c) => Math.abs(number(c)) - 1).filter((i) => i >= 0);
        for (let i = 2; i < corners.length; i++) mesh.faces.push([corners[0]!, corners[i - 1]!, corners[i]!]);
      }
    } else if (type === 'SEQEND' && mesh) {
      const { kind, points, faces } = mesh;
      mesh = undefined;
      if (points.some((p) => !p.every(Number.isFinite)) || faces.some((f) => f.some((i) => i >= points.length))) throw new Error(`${file}: a building has corners that are not in the file: download it again`);
      if (!points.length || !wanted([points[0]![0], points[0]![1]])) continue;
      const surfaces = surfacesOf(points, faces, OPEN_KINDS.has(kind));
      if (!surfaces.some((s) => s.type === 'roof')) continue;
      const b: CityBuilding = { id: '', egids: [], surfaces };
      const r = buildingRect(b);
      const [e, n] = [(r.minE + r.maxE) / 2, (r.minN + r.maxN) / 2];
      if (!(e >= area.minE && e < area.maxE && n >= area.minN && n < area.maxN)) continue;
      const id = idOf(b);
      const count = (ids.get(id) ?? 0) + 1;
      ids.set(id, count);
      b.id = count > 1 ? `${id}-${count}` : id;
      yield b;
    }
  }
  if (mesh) throw open();
}
