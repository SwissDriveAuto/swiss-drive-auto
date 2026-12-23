/**
 * The national border for the minimap: read from the files the package names
 * for it (`MapManifest.border`), one for each block the border runs through.
 * The full-screen map draws the border from its own tiles (map-tiles.ts).
 */
import type { MapTileFile } from '../../tools/map/world/nav-format.ts';
import { decodeTile, type Shape } from './map-tiles.ts';
import { readJson, type TileSource } from './world-package.ts';

export class BorderLine {
  private readonly source: TileSource;
  /** The pieces of each file; none while it is on its way. */
  private readonly files = new Map<string, readonly Shape[]>();

  constructor(source: TileSource) {
    this.source = source;
  }

  /** Reads the files not read yet (a world may grow by blocks that have more of the border). */
  add(files: readonly string[] = []): void {
    for (const f of files) {
      if (this.files.has(f)) continue;
      this.files.set(f, []);
      readJson(this.source, f).then(
        (json) => this.files.set(f, decodeTile(json as MapTileFile).lines.get('border') ?? []),
        (err: unknown) => {
          // read again when the world grows next
          this.files.delete(f);
          console.warn(`[map] ${f}:`, err);
        },
      );
    }
  }

  /** The lines (world x, z pairs) whose box comes within `radius` m of a point along both axes. */
  forEachNear(x: number, z: number, radius: number, fn: (line: Float32Array) => void): void {
    for (const pieces of this.files.values())
      for (const s of pieces) if (s.minX <= x + radius && s.maxX >= x - radius && s.minZ <= z + radius && s.maxZ >= z - radius) for (const l of s.parts) fn(l);
  }
}
