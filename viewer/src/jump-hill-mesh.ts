/**
 * How the little hill looks: a dome in the yellow of the buttons that glow (map.css `.glow`), light on one side so that it looks round,
 * a glow on the ground around it and one in the air over it, which breathe together like the buttons do. Unlit, so it is the same by day, at
 * night and at every quality; three small draws for each hill, no light of the scene.
 */
import { BufferAttribute, BufferGeometry, Color, DataTexture, Group, LinearFilter, Mesh, MeshBasicMaterial, Sprite, SpriteMaterial, type Scene } from 'three';
import { domeRise, JUMP_HILL, type JumpHill } from './jump-hill.ts';

export const HILL_LOOK = {
  /** The yellow of the glowing buttons, #ffd21a, its side in the shade and its side in the light. */
  colour: 0xffd21a,
  shade: 0xb87000,
  shine: 0xfff7cf,
  /** The glow around it: how far over the ground beyond the edge, and how strong at the edge. */
  halo: 2.6,
  haloStrength: 0.7,
  /** The glow in the air: its size and how strong. */
  airWidth: 13,
  airHeight: 8,
  airStrength: 0.75,
  /** How long one breath is, s, as the buttons, and how much weaker the glow is at its end. */
  breath: 2.8,
  least: 0.45,
} as const;

/** Where the light on the dome comes from: the north-west, as on maps, rad. */
const LIGHT_FROM = (-3 * Math.PI) / 4;
const AROUND = 40;
const RINGS = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1] as const;
const HALO = [0, 0.15, 0.35, 0.6, 1] as const;
/** The picture of the hill lies this far over the ground, m. */
const LIFT = 0.04;

/** A disc of rings, flat until `layHill`: the dome (opaque) or the glow around it. */
function rings(radii: readonly number[], colourAt: (ring: number, angle: number) => [number, number, number, number]): BufferGeometry {
  const pos: number[] = [];
  const colour: number[] = [];
  const index: number[] = [];
  radii.forEach((r, i) => {
    for (let k = 0; k < AROUND; k++) {
      const a = (2 * Math.PI * k) / AROUND;
      pos.push(r * Math.cos(a), 0, r * Math.sin(a));
      colour.push(...colourAt(i, a));
      if (!i) continue;
      const [a0, a1] = [(i - 1) * AROUND + k, (i - 1) * AROUND + ((k + 1) % AROUND)];
      const [b0, b1] = [a0 + AROUND, a1 + AROUND];
      index.push(a0, a1, b0, a1, b1, b0);
    }
  });
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('color', new BufferAttribute(new Float32Array(colour), 4));
  g.setIndex(index);
  return g;
}

function domeGeometry(): BufferGeometry {
  const { radius } = JUMP_HILL;
  const top = new Color(HILL_LOOK.colour);
  const foot = new Color(HILL_LOOK.shade);
  const shine = new Color(HILL_LOOK.shine);
  const c = new Color();
  return rings(RINGS.map((r) => r * radius), (i, a) => {
    const slope = Math.sin((Math.PI * i) / (RINGS.length - 1));
    // light from one side, much stronger than on a real slope like this: a dome of one colour looks like a flat disc
    const light = slope * Math.cos(a - LIGHT_FROM);
    c.copy(top);
    if (light < 0) c.lerp(foot, Math.min(1, -1.1 * light));
    else c.lerp(shine, 0.75 * light);
    return [c.r, c.g, c.b, 1];
  });
}

function haloGeometry(): BufferGeometry {
  const { r, g, b } = new Color(HILL_LOOK.colour);
  return rings(HALO.map((s) => JUMP_HILL.radius * 0.96 + s * HILL_LOOK.halo), (i) => [r, g, b, HILL_LOOK.haloStrength * (1 - HALO[i]!) ** 2]);
}

/** A soft round spot, white in the middle. */
function spotTexture(): DataTexture {
  const n = 64;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const d = Math.hypot((x + 0.5) / n - 0.5, (y + 0.5) / n - 0.5) * 2;
      data.set([255, 255, 255, Math.round(255 * Math.max(0, 1 - d) ** 2)], (y * n + x) * 4);
    }
  const t = new DataTexture(data, n, n);
  t.magFilter = t.minFilter = LinearFilter;
  t.needsUpdate = true;
  return t;
}

/** Lays a disc on the ground around the hill, with its dome. */
function lay(g: BufferGeometry, hill: JumpHill, groundAt: (x: number, z: number) => number | undefined): void {
  const pos = g.getAttribute('position') as BufferAttribute;
  for (let k = 0; k < pos.count; k++) {
    const [x, z] = [pos.getX(k), pos.getZ(k)];
    pos.setY(k, (groundAt(hill.x + x, hill.z + z) ?? hill.y) - hill.y + domeRise(Math.hypot(x, z)) + LIFT);
  }
  pos.needsUpdate = true;
  g.computeBoundingSphere();
}

interface Shown {
  root: Group;
  dome: BufferGeometry;
  halo: BufferGeometry;
}

/** Draws the hills of a list. */
export class HillMeshes {
  private readonly scene: Scene;
  private readonly shown = new Map<JumpHill, Shown>();
  private materials: { dome: MeshBasicMaterial; halo: MeshBasicMaterial; air: SpriteMaterial } | undefined;

  constructor(scene: Scene) {
    this.scene = scene;
  }

  /** Per frame: shows `hills` and no others, and lets them glow; `now`: the time of the world, s. With `again` they are laid on the ground anew. */
  update(hills: readonly JumpHill[], now: number, again: boolean, groundAt: (hill: JumpHill, x: number, z: number) => number | undefined): void {
    for (const [hill, s] of this.shown) if (!hills.includes(hill)) this.drop(hill, s);
    if (!hills.length) return;
    const m = (this.materials ??= this.makeMaterials());
    const breath = 0.5 - 0.5 * Math.cos((2 * Math.PI * now) / HILL_LOOK.breath);
    const glow = HILL_LOOK.least + (1 - HILL_LOOK.least) * breath;
    m.halo.opacity = glow;
    m.air.opacity = HILL_LOOK.airStrength * glow;
    m.dome.color.setScalar(0.88 + 0.12 * breath);
    for (const hill of hills) {
      const old = this.shown.get(hill);
      if (old && !again) continue;
      const s = old ?? this.make(hill, m);
      s.root.position.set(hill.x, hill.y, hill.z);
      for (const g of [s.dome, s.halo]) lay(g, hill, (x, z) => groundAt(hill, x, z));
    }
  }

  dispose(): void {
    for (const [hill, s] of this.shown) this.drop(hill, s);
    this.materials?.dome.dispose();
    this.materials?.halo.dispose();
    this.materials?.air.map?.dispose();
    this.materials?.air.dispose();
    this.materials = undefined;
  }

  private make(hill: JumpHill, m: NonNullable<HillMeshes['materials']>): Shown {
    const s = { root: new Group(), dome: domeGeometry(), halo: haloGeometry() };
    const air = new Sprite(m.air);
    air.scale.set(HILL_LOOK.airWidth, HILL_LOOK.airHeight, 1);
    air.position.y = 0.6;
    s.root.name = 'jump-hill';
    s.root.add(new Mesh(s.dome, m.dome), new Mesh(s.halo, m.halo), air);
    this.scene.add(s.root);
    this.shown.set(hill, s);
    return s;
  }

  private drop(hill: JumpHill, s: Shown): void {
    s.root.removeFromParent();
    s.dome.dispose();
    s.halo.dispose();
    this.shown.delete(hill);
  }

  private makeMaterials(): NonNullable<HillMeshes['materials']> {
    // pulled towards the camera in depth: the foot of the hill never flickers into the road
    const near = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8, vertexColors: true, fog: false } as const;
    return {
      dome: new MeshBasicMaterial(near),
      halo: new MeshBasicMaterial({ ...near, transparent: true, depthWrite: false }),
      air: new SpriteMaterial({ map: spotTexture(), color: HILL_LOOK.colour, transparent: true, depthWrite: false, fog: false }),
    };
  }
}
