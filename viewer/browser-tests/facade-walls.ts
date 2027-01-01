/**
 * Draws made-up walls with the real wall shader, for facades.spec.ts: `openings(walls)` answers which pixels of each wall
 * are a part of a door, its steps or a window. They are found by comparing it with the same wall without openings.
 */
import { AmbientLight, BufferAttribute, BufferGeometry, Color, Mesh, OrthographicCamera, Scene, WebGLRenderer } from 'three';
import { FACADE_UNIT, facadeDetails, grandStoreyCode, packStyle, type Rgb } from '../../tools/map/facade-style.ts';
import { GROUND_ATTRIBUTES, groundFacades, TOPS_ATTRIBUTE } from '../src/facade-ground.ts';
import { createFacadeMaterials } from '../src/facade-material.ts';

/** A wall of 12 × 11 m seen from the front, its lower edge `edge` m above the lowest point of the building. */
export interface MadeWall {
  seed: number;
  material: number;
  /** The ground at both ends of it, above the lowest point of the building; none: the terrain is not loaded. */
  ground?: [number, number];
  edge?: number;
  height?: number;
  /** The right half of the wall ends at this height: the map data gives it for the whole wall. */
  low?: number;
  /** A representative building with this many storeys. */
  grand?: number;
  wallColour?: Rgb;
}
export const WALL = { length: 12, height: 11, pixels: 40 } as const;

const W = WALL.length * WALL.pixels;
const H = WALL.height * WALL.pixels;
const renderer = new WebGLRenderer({ preserveDrawingBuffer: true });
renderer.setSize(W, H, false);
const camera = new OrthographicCamera(0, WALL.length, WALL.height, 0, 1, 1000);
camera.position.z = 200;
/** The light of the rooms: black by day. */
const rooms = { value: new Color(0, 0, 0) };
/** 1: as with the photographs (photo-surfaces.ts), which also bring the rooms behind the windows. */
const photos = { value: 0 };
const mats = createFacadeMaterials(1, (m) => {
  // the place in the world and the light of the windows, as lighting.ts gives them
  const compile = m.onBeforeCompile.bind(m);
  m.onBeforeCompile = (shader, r) => {
    compile(shader, r);
    shader.uniforms.vtWindowLight = rooms;
    shader.uniforms.vtPhotoOn = photos;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vtWorldPos;').replace('#include <project_vertex>', '#include <project_vertex>\nvtWorldPos = transformed;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vtWorldPos;\nuniform vec3 vtWindowLight;');
  };
});

/** The pixels of the picture of a wall, `across` wide. */
function draw({ seed, material, ground, edge = 0, low, grand, wallColour, height: h = WALL.height }: MadeWall, across: number = W): Uint8Array {
  const l = WALL.length;
  const u = (m: number) => Math.round(m / FACADE_UNIT);
  const part = (from: number, to: number, top: number) => [[from, edge], [to, edge], [to, top], [from, edge], [to, top], [from, top]] as const;
  const corners = low === undefined ? part(0, l, h) : [...part(0, l / 2, h), ...part(l / 2, l, low)];
  const eave = low ?? h;
  const g = new BufferGeometry();
  const put = (name: string, size: number, values: number[], short = true) => g.setAttribute(name, new BufferAttribute(short ? new Int16Array(values) : new Float32Array(values), size));
  put('position', 3, corners.flatMap(([x, y]) => [x, y, 0]), false);
  put('normal', 3, corners.flatMap(() => [0, 0, 1]), false);
  const colour = wallColour ? new Color().setRGB(...wallColour.map((v) => v / 255) as [number, number, number], 'srgb').toArray() : [0.8, 0.8, 0.75];
  put('color', 3, corners.flatMap(() => colour), false);
  put('vtFacade', 4, corners.flatMap(([x, y]) => [u(x), u(y), u(edge), u(grand ? -l : l)]));
  put('vtFacadeShape', 4, corners.flatMap(() => [u(eave), u(l / 2), u(eave), packStyle(material, grand ? grandStoreyCode(eave, grand) : 6, seed)]));
  if (grand || wallColour) put('vtFacadeLook', 2, corners.flatMap(() => facadeDetails(eave, grand, !!wallColour)));
  const out = [0, 1].map(() => new Int16Array(corners.length * 4)) as [Int16Array, Int16Array];
  const tops = new Int16Array(corners.length * 4);
  const walls = { position: g.getAttribute('position').array, facade: g.getAttribute('vtFacade').array, shape: g.getAttribute('vtFacadeShape').array, index: corners.map((_, i) => i) };
  if (groundFacades(walls, [0, corners.length / 3], (x) => ground && ground[0] + ((ground[1] - ground[0]) * x) / l, out, tops)) {
    GROUND_ATTRIBUTES.forEach((name, i) => g.setAttribute(name, new BufferAttribute(out[i]!, 4)));
    g.setAttribute(TOPS_ATTRIBUTE, new BufferAttribute(tops, 4));
  }
  const scene = new Scene().add(new Mesh(g, mats.walls), new AmbientLight(0xffffff, 3));
  camera.top = h;
  camera.updateProjectionMatrix();
  renderer.setViewport(0, 0, across, H);
  renderer.render(scene, camera);
  const pixels = new Uint8Array(across * H * 4);
  const gl = renderer.getContext();
  gl.readPixels(0, 0, across, H, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  g.dispose();
  return pixels;
}

/** Each connected part of the openings of a wall that is above the ground: its columns and its lowest and highest point over the highest ground under it, m. */
export interface Part {
  from: number;
  to: number;
  low: number;
  high: number;
}

export function openings(w: MadeWall, standsOn: [number, number] = w.ground ?? [0, 0]): Part[] {
  const now = draw(w);
  // the ground up to the eaves: nothing fits
  const height = w.height ?? WALL.height;
  const bare = draw({ ...w, ground: [height - 0.1, height - 0.1] });
  const pixelsUp = H / height;
  const line = (px: number) => standsOn[0] + ((standsOn[1] - standsOn[0]) * (px + 0.5)) / W;
  const open = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const over = (Math.floor(i / W) + 0.5) / pixelsUp > line(i % W);
    open[i] = over && Math.abs(now[i * 4]! - bare[i * 4]!) + Math.abs(now[i * 4 + 1]! - bare[i * 4 + 1]!) + Math.abs(now[i * 4 + 2]! - bare[i * 4 + 2]!) > 24 ? 1 : 0;
  }
  const parts: Part[] = [];
  for (let s = 0; s < W * H; s++) {
    if (!open[s]) continue;
    const stack = [s];
    open[s] = 0;
    let [x0, x1, y0, y1, size] = [W, 0, Infinity, 0, 0];
    while (stack.length) {
      const i = stack.pop()!;
      const [x, y] = [i % W, Math.floor(i / W)];
      size++;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y / pixelsUp - line(x));
      y1 = Math.max(y1, (y + 1) / pixelsUp);
      for (const [n, ok] of [[i - 1, x > 0], [i + 1, x < W - 1], [i - W, y > 0], [i + W, y < H - 1]] as const)
        if (ok && open[n]) {
          open[n] = 0;
          stack.push(n);
        }
    }
    // (single pixels of an edge)
    if (size > 40) parts.push({ from: x0 / WALL.pixels, to: (x1 + 1) / WALL.pixels, low: y0, high: y1 - Math.max(line(x0), line(x1)) });
  }
  return parts;
}
/** The share of a wall's picture that is an opening, where a pixel covers `metres` of its length, as down a street, and 1/40 m of its height. */
export function openShare(w: MadeWall, metres: number): number {
  const across = Math.round(WALL.length / metres);
  const now = draw(w, across);
  const bare = draw({ ...w, ground: [WALL.height - 0.1, WALL.height - 0.1] }, across);
  let open = 0;
  for (let i = 0; i < now.length; i += 4) if (Math.abs(now[i]! - bare[i]!) + Math.abs(now[i + 1]! - bare[i + 1]!) + Math.abs(now[i + 2]! - bare[i + 2]!) > 24) open++;
  return open / (now.length / 4);
}
/** The mean colour of a wall without its openings, 0 to 255. */
export function wallColour(w: MadeWall): number[] {
  const bare = draw({ ...w, ground: [WALL.height - 0.1, WALL.height - 0.1] });
  const sum = [0, 0, 0];
  for (let i = 0; i < bare.length; i++) if (i % 4 < 3) sum[i % 4]! += bare[i]!;
  return sum.map((v) => v / (W * H));
}
/** The longest part of a wall, up from the ground, without an opening or another colour across it, m. */
export function plainHeight(w: MadeWall): number {
  const now = draw(w);
  // the mean colour of each row of pixels
  const rows = Array.from({ length: H }, (_, y) => [0, 1, 2].map((c) => { let s = 0; for (let x = 0; x < W; x++) s += now[(y * W + x) * 4 + c]!; return s / W; }));
  // over 80 cm, so that the joints of the panels do not count, only what is wider
  const n = 0.8 * WALL.pixels;
  const mean = (y: number) => [0, 1, 2].map((c) => rows.slice(y, y + n).reduce((s, row) => s + row[c]!, 0) / n);
  let [run, most] = [0, 0];
  for (let y = Math.max(...(w.ground ?? [0, 0])) * WALL.pixels; y < H - 2 * n; y++) {
    const [a, b] = [mean(y), mean(y + n)];
    run = Math.max(...a.map((v, c) => Math.abs(v - b[c]!) / v)) > 0.07 ? 0 : run + 1;
    most = Math.max(most, run);
  }
  return most / WALL.pixels;
}
/** From a pixel to those at most two away (5 cm). */
const AROUND = [-2, -1, 0, 1, 2].flatMap((y) => [-2, -1, 0, 1, 2].map((x) => 4 * (y * W + x)));
/** The pixels that shine by night, and how many of them are more than two pixels from every window and door of the same wall by day. */
export function lights(w: MadeWall): { lit: number; beside: number } {
  const day = draw(w);
  const bare = draw({ ...w, ground: [WALL.height - 0.1, WALL.height - 0.1] });
  rooms.value.set(1, 1, 1);
  const night = draw(w);
  rooms.value.set(0, 0, 0);
  const differ = (a: Uint8Array, b: Uint8Array, i: number) => Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!) > 24;
  let [lit, beside] = [0, 0];
  for (let i = 0; i < day.length; i += 4) {
    if (!differ(night, day, i)) continue;
    lit++;
    // (the edge of a frame is mixed with the wall and can have its colour, on some graphics cards two pixels wide)
    if (!AROUND.some((d) => i + d >= 0 && i + d < day.length && differ(day, bare, i + d))) beside++;
  }
  return { lit, beside };
}
/** How many pixels of a wall the rooms behind its windows change, seen from 100 m to its left (200 m away), and in how many they show something else from as far to its right. */
export function behind(w: MadeWall): { rooms: number; turned: number } {
  const [left, right] = [-100, 100].map((x) => {
    camera.position.x = x;
    [camera.left, camera.right] = [-x, WALL.length - x];
    camera.updateProjectionMatrix();
    // (without the rooms: what the panes mirror, which is another part of the sky from each place)
    const [plain, seen] = [0, 1].map((on) => ((photos.value = on), draw(w)));
    return Array.from(seen!, (v, i) => v - plain![i]!);
  });
  photos.value = 0;
  camera.position.x = 0;
  [camera.left, camera.right] = [0, WALL.length];
  camera.updateProjectionMatrix();
  const count = (of: (i: number) => number) => {
    let n = 0;
    for (let i = 0; i < left!.length; i += 4) if (Math.abs(of(i)) + Math.abs(of(i + 1)) + Math.abs(of(i + 2)) > 24) n++;
    return n;
  };
  return { rooms: count((i) => left![i]!), turned: count((i) => left![i]! - right![i]!) };
}
/** A picture of the wall, to look at. */
const canvasOf = (w: MadeWall): string => (draw(w), renderer.domElement.toDataURL());
Object.assign(window, { openings, openShare, wallColour, plainHeight, lights, behind, canvasOf });
