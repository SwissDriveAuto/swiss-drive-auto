/**
 * The edge of the world's data, drawn where it ends: a translucent curtain along every side of a root tile (a map
 * block) that has no root next to it. Beyond it there is nothing to drive on (the streamer keeps an invisible floor at
 * the edge's height); the curtain says so instead of showing a hole: a block not published, one that could not be
 * opened (offline) or one on another grid (published-world.ts). It is made again when the world grows. It shows only
 * near the player (`SEEN`): from far its bands would stand as stripes in the sky behind the last hills.
 */
import { BufferAttribute, BufferGeometry, CanvasTexture, DoubleSide, Group, Mesh, MeshBasicMaterial, RepeatWrapping, SRGBColorSpace } from 'three';
import type { TileNode, TileTree } from './tiles.ts';
import { still } from './still.ts';

/** A piece of the edge: from (x0, z0) to (x1, z1), from `bottom` to `top` (m). */
export interface EdgePiece {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  bottom: number;
  top: number;
}

/** Pieces along a side are about this long, m (each follows the terrain tile it borders). */
const PIECE = 1000;
/** Below and above the terrain the curtain reaches, m. */
const BELOW = 30;
const ABOVE = 120;
/** How far from the camera the curtain starts to fade, and where it is gone, m. */
const SEEN = [300, 1000] as const;

const inside = (t: TileNode, x: number, z: number): boolean => x >= t.box.minX && x <= t.box.maxX && z >= t.box.minZ && z <= t.box.maxZ;

/**
 * The edge of the area the tree's root tiles cover: per root side without a neighbouring root, pieces of about
 * `PIECE` m, each from below to above the terrain tile it borders (the finest whose size is at least `PIECE`).
 */
export function edgePieces(tree: TileTree): EdgePiece[] {
  const roots = tree.roots.filter((r) => r.level === 0);
  const covered = (x: number, z: number) => roots.some((r) => inside(r, x, z));
  const out: EdgePiece[] = [];
  const rootSize = tree.manifest.grid.rootSize;
  const level = Math.max(0, Math.floor(Math.log2(rootSize / PIECE)));
  for (const r of roots) {
    const b = r.box;
    const size = b.maxX - b.minX;
    const n = Math.max(1, Math.round(size / PIECE));
    const step = size / n;
    // each side: its two corners, and the outward direction to look for a neighbour
    const sides: [number, number, number, number, number, number][] = [
      [b.minX, b.minZ, b.maxX, b.minZ, 0, -1], // north (−z)
      [b.maxX, b.minZ, b.maxX, b.maxZ, 1, 0], // east
      [b.maxX, b.maxZ, b.minX, b.maxZ, 0, 1], // south
      [b.minX, b.maxZ, b.minX, b.minZ, -1, 0], // west
    ];
    for (const [ax, az, bx, bz, ox, oz] of sides) {
      for (let i = 0; i < n; i++) {
        const t0 = i / n;
        const t1 = (i + 1) / n;
        const x0 = ax + (bx - ax) * t0;
        const z0 = az + (bz - az) * t0;
        const x1 = ax + (bx - ax) * t1;
        const z1 = az + (bz - az) * t1;
        const mx = (x0 + x1) / 2;
        const mz = (z0 + z1) / 2;
        if (covered(mx + ox * step * 0.5, mz + oz * step * 0.5)) continue;
        const t = tree.finestAt(mx - ox * 1, mz - oz * 1, level) ?? r;
        out.push({ x0, z0, x1, z1, bottom: t.box.minY - BELOW, top: t.box.maxY + ABOVE });
      }
    }
  }
  return out;
}

/** The curtain's look: diagonal bands fading upwards. */
function curtainTexture(): CanvasTexture | undefined {
  if (typeof document === 'undefined') return undefined;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d');
  if (!g) return undefined;
  const fade = g.createLinearGradient(0, 64, 0, 0);
  fade.addColorStop(0, 'rgba(255,190,60,0.75)');
  fade.addColorStop(0.5, 'rgba(255,190,60,0.3)');
  fade.addColorStop(1, 'rgba(255,190,60,0)');
  g.fillStyle = fade;
  g.fillRect(0, 0, 64, 64);
  g.globalCompositeOperation = 'destination-out';
  g.fillStyle = 'rgba(0,0,0,0.55)';
  for (let k = -64; k < 128; k += 32) {
    g.beginPath();
    g.moveTo(k, 64);
    g.lineTo(k + 16, 64);
    g.lineTo(k + 80, 0);
    g.lineTo(k + 64, 0);
    g.fill();
  }
  const tex = new CanvasTexture(c);
  tex.wrapS = RepeatWrapping;
  tex.colorSpace = SRGBColorSpace;
  return tex;
}

/** The curtain at the edge of the world's data (one mesh). */
export class WorldEdge {
  readonly root = new Group();
  readonly material: MeshBasicMaterial;
  private mesh: Mesh | undefined;

  constructor() {
    const map = curtainTexture();
    this.material = new MeshBasicMaterial({ color: 0xffffff, ...(map ? { map } : {}), transparent: true, opacity: map ? 1 : 0.35, depthWrite: false, side: DoubleSide, fog: true });
    this.material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vtFromCamera;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvtFromCamera = mvPosition.xyz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vtFromCamera;')
        .replace('#include <map_fragment>', `#include <map_fragment>\ndiffuseColor.a *= 1.0 - smoothstep(${SEEN[0].toFixed(1)}, ${SEEN[1].toFixed(1)}, length(vtFromCamera));`);
    };
    this.root.name = 'world-edge';
    still(this.root);
  }

  /** Draws the edge of what `world` covers now. */
  update(world: { tree: TileTree }): void {
    const pieces = edgePieces(world.tree);
    if (this.mesh) {
      this.root.remove(this.mesh);
      this.mesh.geometry.dispose();
      this.mesh = undefined;
    }
    if (!pieces.length) return;
    const pos = new Float32Array(pieces.length * 12);
    const uv = new Float32Array(pieces.length * 8);
    const index: number[] = [];
    pieces.forEach((p, i) => {
      // u runs along the edge (one band pattern per 60 m), v from the bottom (0) to the top (1)
      const len = Math.hypot(p.x1 - p.x0, p.z1 - p.z0) / 60;
      pos.set([p.x0, p.bottom, p.z0, p.x1, p.bottom, p.z1, p.x1, p.top, p.z1, p.x0, p.top, p.z0], i * 12);
      uv.set([0, 0, len, 0, len, 1, 0, 1], i * 8);
      const k = i * 4;
      index.push(k, k + 1, k + 2, k, k + 2, k + 3);
    });
    const geo = new BufferGeometry();
    geo.setAttribute('position', new BufferAttribute(pos, 3));
    geo.setAttribute('uv', new BufferAttribute(uv, 2));
    geo.setIndex(index);
    geo.computeBoundingSphere();
    this.mesh = still(new Mesh(geo, this.material));
    this.mesh.renderOrder = 4;
    this.root.add(this.mesh);
  }

  dispose(): void {
    this.mesh?.geometry.dispose();
    this.material.map?.dispose();
    this.material.dispose();
  }
}
