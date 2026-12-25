/**
 * The shapes of the placed street furniture (object-street-types.ts) that the map itself does not have: the others are
 * those of the streets (street-furniture.ts). All are made in code and look towards −z. Nothing here copies a real
 * product: the posters are invented and have no writing, and the clock is a plain one.
 */
import { BufferAttribute, BufferGeometry, CircleGeometry, CylinderGeometry, SphereGeometry } from 'three';
import type { Rgb } from './object-catalog.ts';
import { bar, block, shape, tube } from './object-shapes.ts';
import { coloured, LAMP_GLASS, STEEL } from './street-furniture.ts';

/** What stands goes on this far below the ground, for a slope, m. */
const FOOT = 0.5;
const DARK: Rgb = [0.035, 0.037, 0.04];
const CONCRETE: Rgb = [0.3, 0.295, 0.28];
const PAPER: Rgb = [0.7, 0.7, 0.66];

/** A shape that is made once for each colour. */
const inColour = (name: string, make: (rgb: Rgb) => BufferGeometry[]): ((rgb: Rgb) => BufferGeometry) => (rgb) => shape(`${name} ${rgb.join(' ')}`, () => make(rgb));

/** Two blocks of concrete with three thick beams on them, without a back. */
export const modernBench = inColour('modern-bench', (rgb) => [
  ...[-0.72, 0.72].map((x) => block([0.28, 0.38 + FOOT, 0.46], [x, (0.38 - FOOT) / 2, 0], CONCRETE)),
  ...[-0.17, 0, 0.17].map((z) => block([2.1, 0.07, 0.15], [0, 0.415, z], rgb)),
]);

/** A round bin with a lid on three posts, and the dark opening between them. */
export const litterBin = inColour('litter-bin', (rgb) => [
  tube(0.23, 0.21, 0.72, 0.08, 14, rgb),
  tube(0.13, 0.13, 0.08 + FOOT, -FOOT, 8, STEEL),
  tube(0.19, 0.19, 0.16, 0.8, 10, DARK),
  tube(0.17, 0.25, 0.07, 0.96, 14, rgb),
]);

/** The post of a lamp for parks and paths, with a round lantern under a flat hat. */
export const PARK_LAMP = { up: 3.75, reach: 13 } as const;
export const parkLamp = inColour('park-lamp', (rgb) => [
  tube(0.085, 0.1, 0.55 + FOOT, -FOOT, 8, rgb),
  tube(0.04, 0.055, 3, 0.55, 8, rgb),
  tube(0.13, 0.07, 0.08, 3.5, 10, rgb),
  tube(0.17, 0.12, 0.38, 3.57, 10, LAMP_GLASS),
  tube(0.06, 0.29, 0.13, 3.95, 12, rgb),
]);

/** A thick post with a ring and a round top. */
export const bollard = inColour('bollard', (rgb) => [
  tube(0.09, 0.115, 0.78 + FOOT, -FOOT, 12, rgb),
  tube(0.115, 0.115, 0.05, 0.68, 12, rgb),
  coloured(new SphereGeometry(0.095, 12, 5, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 0.78, 0), rgb),
]);

/** From one hoop of a bicycle rack to the next, m: a bicycle on each side. */
const HOOPS = 0.8;
/** The width of a rack with so many hoops, m. */
export const rackWidth = (hoops: number): number => Number(((hoops - 1) * HOOPS + 0.1).toFixed(1));
/** Hoops of steel, as many as there is room for in the width; the front wheel comes from −z. */
export const bicycleRack = (width: number): BufferGeometry => {
  const hoops = Math.max(1, Math.round((width - 0.1) / HOOPS) + 1);
  return shape(`bicycle-rack ${hoops}`, () =>
    Array.from({ length: hoops }, (_, i) => {
      const x = (i - (hoops - 1) / 2) * HOOPS;
      const r = 0.024;
      const [z, cut, h] = [0.36, 0.12, 0.8];
      const path = [[-z, -FOOT], [-z, h - cut], [-z + cut, h], [z - cut, h], [z, h - cut], [z, -FOOT]] as const;
      return [...path.slice(1).map(([z1, y1], k) => bar([x, path[k]![1], path[k]![0]], [x, y1, z1], r, STEEL)), bar([x, 0.4, -z], [x, 0.4, z], r, STEEL)];
    }).flat(),
  );
};

/** A clock with a face on both sides on a post: always ten past ten. */
export const publicClock = inColour('public-clock', (rgb) => {
  const [up, r, deep] = [3.45, 0.42, 0.11];
  const parts = [tube(0.05, 0.07, 3.05 + FOOT, -FOOT, 8, rgb), tube(0.12, 0.13, 0.5 + FOOT, -FOOT, 8, rgb), coloured(new CylinderGeometry(r, r, 2 * deep, 24).rotateX(Math.PI / 2).translate(0, up, 0), rgb)];
  for (const side of [0, Math.PI]) {
    /** On the face, `angle` clockwise from twelve, seen from its side: a mark or hand from one distance from the middle to another. */
    const hand = (angle: number, from: number, to: number, wide: number, lift: number): BufferGeometry =>
      block([wide, to - from, 0.006], [0, (from + to) / 2, -deep - lift], DARK).rotateZ(angle).translate(0, up, 0).rotateY(side);
    parts.push(coloured(new CircleGeometry(r - 0.035, 24).rotateY(Math.PI).translate(0, up, -deep - 0.004).rotateY(side), PAPER));
    for (let h = 0; h < 12; h++) parts.push(hand((h * Math.PI) / 6, h % 3 ? 0.31 : 0.27, 0.36, h % 3 ? 0.02 : 0.035, 0.007));
    parts.push(hand(((10 + 1 / 6) * Math.PI) / 6, -0.05, 0.2, 0.04, 0.011), hand(Math.PI / 3, -0.06, 0.31, 0.028, 0.015));
  }
  return parts;
});

// ------------------------------------------------------------------ posters

/** An invented picture without writing, from the bottom to the top: bands of colour, and for each border between two of them its height (0 … 1) at `u`, 0 … 1 from the left. */
interface Artwork {
  colours: readonly Rgb[];
  borders(u: number): number[];
}
/** The lower and the upper edge of a disc at `u`; beside it both are its middle. */
const disc = (u: number, at: number, y: number, wide: number, high: number): [number, number] => {
  const half = Math.sqrt(Math.max(0, 1 - ((u - at) / wide) ** 2)) * high;
  return [y - half, y + half];
};
/** The height at `u` between the corners of a line. */
const along = (u: number, corners: readonly (readonly [number, number])[]): number => {
  const i = Math.max(1, corners.findIndex(([x]) => x >= u));
  const [[ax, ay], [bx, by]] = [corners[i - 1]!, corners[i]!];
  return ay + ((by - ay) * (u - ax)) / (bx - ax);
};
export const ARTWORKS: readonly Artwork[] = [
  // mountains before a large sun
  {
    colours: [[0.03, 0.07, 0.09], [0.06, 0.2, 0.23], [0.55, 0.2, 0.05], [0.72, 0.5, 0.1], [0.55, 0.2, 0.05]],
    borders: (u) => [along(u, [[0, 0.22], [0.25, 0.36], [0.55, 0.16], [0.8, 0.3], [1, 0.2]]), along(u, [[0, 0.34], [0.35, 0.6], [0.55, 0.42], [0.75, 0.54], [1, 0.36]]), ...disc(u, 0.62, 0.7, 0.26, 0.17)],
  },
  // waves under a moon
  {
    colours: [[0.015, 0.05, 0.16], [0.03, 0.16, 0.3], [0.08, 0.36, 0.42], [0.02, 0.03, 0.09], [0.66, 0.64, 0.5], [0.02, 0.03, 0.09]],
    borders: (u) => [0.14 + 0.04 * Math.sin(u * 12), 0.28 + 0.05 * Math.sin(u * 9 + 2), 0.43 + 0.05 * Math.sin(u * 11 + 4), ...disc(u, 0.35, 0.74, 0.2, 0.13)],
  },
  // arcs, one inside the other
  {
    colours: [[0.62, 0.55, 0.42], [0.4, 0.03, 0.05], [0.62, 0.55, 0.42], [0.03, 0.2, 0.2], [0.62, 0.55, 0.42], [0.55, 0.28, 0.02], [0.62, 0.55, 0.42]],
    borders: (u) => [0.2, ...[0.12, 0.2, 0.3, 0.38, 0.5].map((r) => 0.2 + disc(u, 0.5, 0, r * 0.95, r * 1.2)[1])],
  },
];

/** A picture as triangles on a surface: `at` gives the place and the normal at (u, v), 0 … 1 to the right and up, for one who looks at it. */
function poster(art: Artwork, columns: number, at: (u: number, v: number) => { p: readonly number[]; n: readonly number[] }): BufferGeometry {
  const [position, normal, colour]: number[][] = [[], [], []];
  const edges = (u: number): number[] => {
    // (no border below the one under it)
    let low = 0;
    return [0, ...art.borders(u).map((v) => (low = Math.min(1, Math.max(low, v)))), 1];
  };
  for (let c = 0; c < columns; c++) {
    const [u0, u1] = [c / columns, (c + 1) / columns];
    const [a, b] = [edges(u0), edges(u1)];
    art.colours.forEach((rgb, k) => {
      const corners = [[u0, a[k]!], [u1, b[k]!], [u1, b[k + 1]!], [u0, a[k + 1]!]] as const;
      for (const [i, j, l] of [[0, 1, 2], [0, 2, 3]] as const) {
        const three = [corners[i], corners[j], corners[l]];
        // (nothing where a band has no height)
        if (Math.abs((three[1]![0] - three[0]![0]) * (three[2]![1] - three[0]![1]) - (three[2]![0] - three[0]![0]) * (three[1]![1] - three[0]![1])) < 1e-6) continue;
        for (const [u, v] of three) {
          const { p, n } = at(u, v);
          position!.push(...p);
          normal!.push(...n);
          colour!.push(...rgb);
        }
      }
    });
  }
  const g = new BufferGeometry();
  for (const [name, list] of [['position', position], ['normal', normal], ['color', colour]] as const) g.setAttribute(name, new BufferAttribute(new Float32Array(list!), 3));
  return g;
}

/** A round pillar with four posters, a ledge and a flat dome. */
export const advertisingPillar = inColour('advertising-pillar', (rgb) => {
  const [r, sides, posters] = [0.6, 36, 4];
  // (one side is left free between two posters)
  const wide = sides / posters - 1;
  const corner = (i: number): [x: number, z: number] => [Math.sin((i * 2 * Math.PI) / sides), Math.cos((i * 2 * Math.PI) / sides)];
  return [
    tube(0.66, 0.68, 0.45 + FOOT, -FOOT, sides / 2, rgb),
    tube(r, r, 2.35, 0.45, sides, PAPER),
    ...Array.from({ length: posters }, (_, i) =>
      poster(ARTWORKS[i % ARTWORKS.length]!, 2 * wide, (u, v) => {
        // (it lies on the flat sides of the pillar; to the right for one who looks at it is anticlockwise from above)
        const at = i * (wide + 1) + u * wide;
        const [k, t] = [Math.floor(at + 1e-6), at - Math.floor(at + 1e-6)];
        const [a, b] = [corner(k), corner(k + 1)];
        const [x, z] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        return { p: [x * (r + 0.006), 0.75 + v * 1.75, z * (r + 0.006)], n: [x, 0, z] };
      }),
    ),
    tube(0.7, 0.66, 0.14, 2.8, sides / 2, rgb),
    tube(0.12, 0.68, 0.3, 2.94, sides / 2, rgb),
  ];
});

/** A board on two posts with another poster on each side. */
export const posterBoard = inColour('poster-board', (rgb) => {
  const [w, h, low, deep] = [1.2, 1.7, 0.75, 0.07];
  return [
    ...[-0.62, 0.62].map((x) => block([0.07, 2.55 + FOOT, 0.09], [x, (2.55 - FOOT) / 2, 0], rgb)),
    block([w, h + 0.1, 2 * deep - 0.02], [0, low + h / 2, 0], rgb),
    ...[-1, 1].map((side, i) =>
      poster(ARTWORKS[i]!, 24, (u, v) => ({ p: [side * (u - 0.5) * (w - 0.08), low + 0.02 + v * (h - 0.04), side * deep], n: [0, 0, side] })),
    ),
  ];
});
