#!/usr/bin/env node
/**
 * Makes the 3D models of the sample house's furniture: simple shapes of our own (CC0 1.0), in folders with a number as
 * in a Sweet Home 3D file. In centimetres, y up, the front of a piece towards +z. Run it again after a change:
 *   node examples/sample-house/sweet-home/make-models.ts
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { writePng } from '../../../tools/house/image.ts';

const COLOURS: Record<string, string> = {
  wood: '0.62 0.43 0.26',
  darkwood: '0.36 0.24 0.16',
  cloth: '0.35 0.47 0.55',
  linen: '0.93 0.91 0.86',
  metal: '0.25 0.26 0.28',
  lamp: '0.98 0.9 0.7',
  glass: '0.75 0.87 0.9',
  leaf: '0.25 0.45 0.2',
  clay: '0.72 0.38 0.24',
};

class Obj {
  private readonly lines: string[] = [];
  private readonly used = new Set<string>();
  private points = 0;

  material(name: string): this {
    this.used.add(name);
    this.lines.push(`usemtl ${name}`);
    return this;
  }

  group(name: string): this {
    this.lines.push(`g ${name}`);
    return this;
  }

  /** From one corner to the opposite one. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): this {
    for (const y of [y0, y1]) for (const [x, z] of [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]) this.lines.push(`v ${x} ${y} ${z}`);
    const f = (...c: number[]) => this.lines.push(`f ${c.map((i) => this.points + i).join(' ')}`);
    f(1, 2, 3, 4);
    f(8, 7, 6, 5);
    f(1, 5, 6, 2);
    f(2, 6, 7, 3);
    f(3, 7, 8, 4);
    f(4, 8, 5, 1);
    this.points += 8;
    return this;
  }

  /** A round part around the y axis at x, z: rings from the bottom to the top, each `[y, radius]`. */
  round(x: number, z: number, rings: [number, number][], sides = 16): this {
    for (const [y, r] of rings) {
      for (let i = 0; i < sides; i++) {
        const a = (i / sides) * 2 * Math.PI;
        this.lines.push(`v ${+(x + r * Math.cos(a)).toFixed(2)} ${y} ${+(z - r * Math.sin(a)).toFixed(2)}`);
      }
    }
    const at = (ring: number, i: number) => this.points + ring * sides + (i % sides) + 1;
    const all = Array.from({ length: sides }, (_, i) => i);
    this.lines.push('s 1');
    for (let r = 0; r + 1 < rings.length; r++) for (const i of all) this.lines.push(`f ${at(r, i)} ${at(r, i + 1)} ${at(r + 1, i + 1)} ${at(r + 1, i)}`);
    this.lines.push('s off', `f ${all.map((i) => at(0, sides - 1 - i)).join(' ')}`, `f ${all.map((i) => at(rings.length - 1, i)).join(' ')}`);
    this.points += rings.length * sides;
    return this;
  }

  write(folder: number, name: string): void {
    const dir = path.join(import.meta.dirname, String(folder));
    mkdirSync(dir, { recursive: true });
    const header = '# Your Map, Your Rules: sample house, CC0 1.0, made by make-models.ts\n';
    writeFileSync(path.join(dir, `${name}.obj`), `${header}mtllib ${name}.mtl\n${this.lines.join('\n')}\n`);
    writeFileSync(path.join(dir, `${name}.mtl`), header + [...this.used].map((m) => `newmtl ${m}\nKd ${COLOURS[m]}\n${m === 'glass' ? 'd 0.35\n' : ''}`).join(''));
  }
}

new Obj()
  .material('darkwood').box(0, 0, 0, 140, 30, 200).box(0, 30, 0, 140, 95, 6)
  .material('linen').box(4, 30, 6, 136, 48, 196).box(12, 48, 10, 66, 58, 45).box(74, 48, 10, 128, 58, 45)
  .material('cloth').box(2, 32, 70, 138, 50, 199)
  .write(1, 'bed');
new Obj()
  .material('wood').box(0, 71, 0, 160, 75, 90)
  .box(4, 0, 4, 11, 71, 11).box(149, 0, 4, 156, 71, 11).box(4, 0, 79, 11, 71, 86).box(149, 0, 79, 156, 71, 86)
  .write(2, 'table');
// one sits on it looking to the front, so its back is at the back
new Obj()
  .material('cloth').box(0, 42, 0, 45, 47, 45)
  .material('wood').box(0, 0, 0, 4, 90, 4).box(41, 0, 0, 45, 90, 4).box(0, 0, 41, 4, 42, 45).box(41, 0, 41, 45, 42, 45).box(4, 62, 0, 41, 86, 3)
  .write(3, 'chair');
new Obj()
  .material('cloth').box(0, 8, 0, 200, 42, 90).box(0, 42, 0, 200, 80, 22).box(0, 42, 22, 18, 60, 90).box(182, 42, 22, 200, 60, 90)
  .material('darkwood').box(4, 0, 6, 12, 8, 14).box(188, 0, 6, 196, 8, 14).box(4, 0, 78, 12, 8, 86).box(188, 0, 78, 196, 8, 86)
  .write(4, 'sofa');
new Obj().material('linen').box(0, 0, 0, 240, 1, 170).write(5, 'carpet');
new Obj()
  .material('metal').round(0, 0, [[22, 0.6], [60, 0.6]], 6)
  .material('lamp').round(0, 0, [[0, 20], [22, 6]])
  .write(6, 'hanging lamp');
// the drawers are on its right, seen from the front: one sees when it is mirrored
new Obj()
  .material('wood').box(0, 71, 0, 140, 74, 65).box(0, 0, 0, 4, 71, 65)
  .material('darkwood').box(98, 4, 2, 140, 71, 63)
  .material('metal').box(112, 58, 63, 126, 60, 65).box(112, 38, 63, 126, 40, 65).box(112, 16, 63, 126, 18, 65)
  .write(7, 'desk');
new Obj()
  .material('darkwood').box(0, 0, 0, 90, 4, 35).box(0, 176, 0, 90, 180, 35).box(0, 4, 0, 90, 176, 2).box(0, 4, 2, 3, 176, 35).box(87, 4, 2, 90, 176, 35)
  .box(3, 60, 2, 87, 62, 32).box(3, 118, 2, 87, 120, 32)
  .group('sweethome3d_window_pane').material('glass').box(3, 4, 33, 87, 176, 34)
  .write(8, 'cabinet');
new Obj()
  .material('clay').round(0, 0, [[0, 14], [30, 20]])
  .material('leaf').round(0, 0, [[30, 6], [55, 30], [85, 34], [120, 8]], 10)
  .write(9, 'plant');

// a woven pattern for the carpet, 50 cm of it
const side = 64;
const data = new Uint8Array(side * side * 4);
for (let y = 0; y < side; y++) {
  for (let x = 0; x < side; x++) {
    const stripe = (x + y) % 32 < 4 || (x - y + side) % 32 < 4;
    const thread = (x + y) % 2 ? 0 : 10;
    data.set(stripe ? [214 - thread, 196 - thread, 160 - thread, 255] : [150 - thread, 62 - thread, 52 - thread, 255], (y * side + x) * 4);
  }
}
mkdirSync(path.join(import.meta.dirname, '10'), { recursive: true });
writeFileSync(path.join(import.meta.dirname, '10', 'carpet.png'), writePng({ width: side, height: side, data }));
