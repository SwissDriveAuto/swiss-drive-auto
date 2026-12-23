/**
 * Serves a folder of map blocks (`tools/blocks/README.md` "Map blocks", `data/ch/<id>/`) as one world package, so the viewer drives from block
 * to block without knowing about blocks: the Node file-system adapter of the shared stitch (src/block-stitch.ts, which
 * the browser uses for published blocks too). Nothing in the block folders is changed.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { WorldManifest } from '../tools/map/world/types.ts';
import { mergeNavFiles, Stitch, transformFile, type Shift } from './src/block-stitch.ts';

export { match, mergeGraphs, shiftGlb, shiftRoadLines, shiftTunnels } from './src/block-stitch.ts';

/** A built block as the stitch sees it. */
export interface StitchBlock {
  id: string;
  dir: string;
  manifest: WorldManifest;
}

/** What a request maps to: a block's file (absolute path) and how to shift it, or a merged file. */
export type Route =
  | { kind: 'file'; file: string; shift?: Shift; dx: number; dz: number }
  | { kind: 'graph' }
  | { kind: 'places' };

/** The built blocks in `dir`: subfolders with a block.json and a world manifest. */
export function readBlocks(dir: string): StitchBlock[] {
  if (!existsSync(dir)) return [];
  const out: StitchBlock[] = [];
  for (const id of readdirSync(dir).sort()) {
    const sub = path.join(dir, id);
    if (!/^\d{4}-\d{4}$/.test(id) || !existsSync(path.join(sub, 'block.json')) || !existsSync(path.join(sub, 'manifest.json'))) continue;
    try {
      out.push({ id, dir: sub, manifest: JSON.parse(readFileSync(path.join(sub, 'manifest.json'), 'utf8')) as WorldManifest });
    } catch {
      // a block being written: left out until it is readable
    }
  }
  return out;
}

/** Whether `dir` is a folder of blocks rather than one package. */
export const isBlocksFolder = (dir: string): boolean => !existsSync(path.join(dir, 'manifest.json')) && readBlocks(dir).length > 0;

const isFile = (file: string): boolean => existsSync(file) && statSync(file).isFile();

/**
 * One world over `blocks`, in the frame of block `startId` (default: the first). Blocks that do not fit the start
 * block's grid are left out and named in `skipped`.
 */
export class StitchedWorld {
  readonly stitch: Stitch;
  private readonly dirs = new Map<string, string>();
  private graph?: Uint8Array;
  private places?: Uint8Array;

  constructor(blocks: readonly StitchBlock[], startId?: string) {
    for (const b of blocks) this.dirs.set(b.id, b.dir);
    this.stitch = new Stitch(blocks, startId, { has: (block, file) => isFile(this.fileOf(block, file)) });
  }

  get manifest(): WorldManifest {
    return this.stitch.manifest;
  }

  get start(): string {
    return this.stitch.start;
  }

  get skipped(): string[] {
    return this.stitch.skipped;
  }

  /** The blocks shown, with their root column and row. */
  get blocks(): { id: string; col: number; row: number }[] {
    return this.stitch.blocks.map((p) => ({ id: p.id, col: p.col, row: p.row }));
  }

  private fileOf(block: string, file: string): string {
    return path.join(this.dirs.get(block)!, file);
  }

  /** The block file behind a request path of the stitched package, or undefined. */
  route(rel: string): Route | undefined {
    const r = this.stitch.route(rel);
    if (r?.kind !== 'file') return r;
    return { kind: 'file', file: this.fileOf(r.block, r.file), ...(r.shift ? { shift: r.shift } : {}), dx: r.dx, dz: r.dz };
  }

  /** The bytes to serve for a route, shifted into the stitched frame. */
  read(route: Route): Buffer | undefined {
    if (route.kind === 'graph' || route.kind === 'places') {
      const merged = route.kind === 'graph' ? (this.graph ??= this.mergeNav('graph')) : (this.places ??= this.mergeNav('places'));
      return Buffer.from(merged.buffer, merged.byteOffset, merged.byteLength);
    }
    if (!isFile(route.file)) return undefined;
    const out = transformFile(route.shift, readFileSync(route.file), route.dx, route.dz);
    return Buffer.isBuffer(out) ? out : Buffer.from(out.buffer, out.byteOffset, out.byteLength);
  }

  private mergeNav(kind: 'graph' | 'places'): Uint8Array {
    return mergeNavFiles(
      kind,
      this.stitch.navParts(kind).map((p) => {
        const file = this.fileOf(p.block, p.file);
        return { bytes: isFile(file) ? readFileSync(file) : undefined, dx: p.dx, dz: p.dz };
      }),
    );
  }
}
