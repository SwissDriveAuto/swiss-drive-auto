/**
 * Makes viewer/public/models/landmarks/tell-monument/: the bronze statue of Tell and his son on its pedestal, in front of
 * the painted tower (tell-monument-tower.mjs). The map has nothing there, so it replaces nothing and is solid by itself.
 *
 *   node tools/object/landmarks/tell-monument.mjs [folder]
 *
 * All of it is our own shape, made of simple rounded parts. From looking at openly licensed photos of Wikimedia Commons
 * (none is in the files): the posture, the crossbow on the shoulder, the boy, the rock, the steps of the pedestal and the
 * colours. A guess: all sizes (the statue is 3.9 m high here) and the distance from the tower, whose wall is in the data.
 *
 * It is made in its own frame: x to the right as one looks at it, y away from it (its front is −y), so it is turned in the map.
 */
import { Matrix4, Quaternion, Vector3 } from 'three';
import { Landmark } from './building.mjs';

const BRONZE = 0x3f4a42;
const BRONZE_DARK = 0x343d37;
const GREEN = 0x5c7a69;
const PEDESTAL = [0x7d7166, 0x857a6e, 0x766b61];

const GROUND = 458.4;
/** In front of the middle of the front wall of the tower. */
const m = new Landmark([2691868.87, 1193001.33]);
const rect = (w, front, back) => [[-w / 2, front], [w / 2, front], [w / 2, back], [-w / 2, back]];
const BACK = 1.75;

// the pedestal: steps, a shaft that gets narrower, a round top on the front
const steps = [[3.5, -1.75, 455.8, 458.95], [3.25, -1.6, 458.95, 459.35], [3, -1.45, 459.35, 459.6]];
for (const [w, front, from, to] of steps) m.loft('plain', rect(w, front, BACK), from, rect(w, front, BACK), to, PEDESTAL[0], { top: true });
m.loft('plain', rect(2.85, -1.35, BACK), 459.6, rect(2.65, -1.2, BACK), 460.7, PEDESTAL[1]);
m.loft('plain', rect(2.8, -1.3, BACK), 460.7, rect(2.8, -1.3, BACK), 460.85, PEDESTAL[2], { top: true, bottom: true });
m.loft('plain', rect(2.6, -1.18, BACK), 460.85, rect(2.5, -1.1, BACK), 462.2, PEDESTAL[1], { top: true });
{
  const arc = Array.from({ length: 11 }, (_, i) => (i / 10) * Math.PI).map((a) => [0.95 * Math.cos(a), 462.2 + 0.75 * Math.sin(a)]);
  m.piece('plain', arc.map(([x, h]) => [x, -1.12, h]), PEDESTAL[0]);
  arc.slice(1).forEach(([x, h], i) => m.piece('plain', [[arc[i][0], -1.12, arc[i][1]], [arc[i][0], -0.5, arc[i][1]], [x, -0.5, h], [x, -1.12, h]], PEDESTAL[2]));
}

/** A rounded part from `a` to `b` (x, y, height over the feet of Tell), with its half widths at both ends; `flat`: how deep it is against its width. */
const FEET = 463.35;
function limb(a, b, ra, rb, colour = BRONZE, { flat = 1, sides = 9, shift = [0, 0], scale = 1 } = {}) {
  const put = (p) => [p[0] * scale + shift[0], p[1] * scale + shift[1], p[2] * scale];
  const [from, to] = [new Vector3(...put(a)), new Vector3(...put(b))];
  const axis = to.clone().sub(from);
  const length = axis.length();
  const turn = new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), axis.normalize()));
  const [r, q] = [ra * scale, rb * scale];
  // half a ball at each end
  const rings = [[-r, 0], [-r * 0.7, r * 0.7], [0, r], [length, q], [length + q * 0.7, q * 0.7], [length + q, 0]].map(([along, radius]) =>
    Array.from({ length: sides }, (_, i) => {
      const t = (i / sides) * 2 * Math.PI;
      const p = new Vector3(radius * Math.cos(t), radius * Math.sin(t) * flat, along).applyMatrix4(turn).add(from);
      return [p.x, p.y, p.z + FEET];
    }),
  );
  rings.slice(1).forEach((ring, k) => {
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      if (k === 0) m.triangle('plain', [rings[0][0], ring[j], ring[i]], colour);
      else if (k === rings.length - 2) m.triangle('plain', [rings[k][i], rings[k][j], ring[0]], colour);
      else m.piece('plain', [rings[k][i], rings[k][j], ring[j], ring[i]], colour);
    }
  });
}

// the rock that they walk down
for (const [x, y, h, r, flat] of [[-0.35, 0.2, -0.75, 1, 0.9], [0.6, 0.45, -0.7, 0.95, 0.9], [0, 1, -0.55, 0.9, 0.8], [-0.95, 0.7, -0.95, 0.75, 1], [1.25, 0.75, -1, 0.7, 1], [0.35, -0.35, -0.85, 0.6, 1], [-0.6, -0.3, -0.6, 0.62, 0.9]]) limb([x - 0.25, y, h], [x + 0.25, y + 0.05, h + 0.06], r * 0.72, r * 0.68, GREEN, { flat, sides: 7 });

// Tell: his weight on the left leg, the right one a step ahead
const tell = { shift: [-0.3, 0.25] };
limb([0.22, 0.05, 0.1], [0.2, 0.02, 1.02], 0.13, 0.17, BRONZE, tell);
limb([0.2, 0.02, 1.02], [0.17, 0.06, 1.85], 0.18, 0.24, BRONZE, tell);
limb([-0.3, -0.42, 0.08], [-0.26, -0.3, 0.98], 0.13, 0.17, BRONZE, tell);
limb([-0.26, -0.32, 0.98], [-0.15, 0.03, 1.85], 0.18, 0.24, BRONZE, tell);
limb([0.22, 0.02, 0.08], [0.24, -0.28, 0.05], 0.12, 0.09, BRONZE_DARK, tell);
limb([-0.3, -0.44, 0.06], [-0.34, -0.76, 0.03], 0.12, 0.09, BRONZE_DARK, tell);
// the smock, the belt, the chest, the hood
limb([0.02, 0, 1.5], [0.02, 0.05, 2.1], 0.47, 0.36, BRONZE, { ...tell, flat: 0.75, sides: 11 });
limb([0.02, 0.05, 2.14], [0.02, 0.05, 2.2], 0.385, 0.385, BRONZE_DARK, { ...tell, flat: 0.75, sides: 11 });
limb([0.02, 0.05, 2.25], [0, 0.08, 2.9], 0.36, 0.48, BRONZE, { ...tell, flat: 0.68, sides: 11 });
limb([-0.32, 0.08, 3.05], [0.34, 0.08, 3.05], 0.2, 0.2, BRONZE, tell);
limb([0, 0.13, 3.05], [0, 0.05, 3.3], 0.2, 0.15, BRONZE_DARK, tell);
limb([0, 0, 3.46], [0, 0.03, 3.66], 0.185, 0.2, BRONZE, tell);
limb([0, -0.1, 3.36], [0, -0.13, 3.44], 0.12, 0.13, BRONZE_DARK, tell);
limb([0, 0.08, 3.62], [0, 0.12, 3.74], 0.215, 0.17, BRONZE_DARK, tell);
// the right arm holds the crossbow on the shoulder, the left one is around the boy
limb([-0.45, 0.06, 3], [-0.66, -0.05, 2.45], 0.17, 0.13, BRONZE, tell);
limb([-0.66, -0.05, 2.45], [-0.5, -0.42, 2.85], 0.125, 0.09, BRONZE, tell);
limb([-0.5, -0.42, 2.86], [-0.49, -0.45, 2.94], 0.1, 0.09, BRONZE_DARK, tell);
limb([-0.52, -0.62, 2.88], [-0.36, 0.72, 3.42], 0.06, 0.08, BRONZE_DARK, tell);
limb([-0.98, 0.6, 3.24], [-0.38, 0.68, 3.42], 0.04, 0.06, BRONZE_DARK, tell);
limb([-0.38, 0.68, 3.42], [0.2, 0.62, 3.6], 0.06, 0.04, BRONZE_DARK, tell);
limb([0.46, 0.06, 3], [0.8, 0, 2.5], 0.17, 0.13, BRONZE, tell);
limb([0.8, 0, 2.5], [1.12, -0.2, 2.3], 0.125, 0.09, BRONZE, tell);

// the boy: the same parts, smaller, his face up to his father
const boy = { shift: [0.55, 0.15], scale: 0.68 };
limb([0.18, 0, -0.1], [0.16, -0.02, 1.02], 0.12, 0.15, BRONZE, boy);
limb([0.16, -0.02, 1.02], [0.14, 0.04, 1.8], 0.16, 0.22, BRONZE, boy);
limb([-0.22, 0.3, -0.05], [-0.2, 0.05, 0.98], 0.12, 0.15, BRONZE, boy);
limb([-0.2, 0.02, 0.98], [-0.12, 0.04, 1.8], 0.16, 0.22, BRONZE, boy);
limb([0.18, -0.04, -0.12], [0.2, -0.32, -0.12], 0.11, 0.08, BRONZE_DARK, boy);
limb([-0.22, 0.24, -0.08], [-0.24, 0, -0.12], 0.11, 0.08, BRONZE_DARK, boy);
limb([0, 0, 1.45], [0, 0.04, 2.1], 0.46, 0.32, BRONZE, { ...boy, flat: 0.78 });
limb([0, 0.04, 2.15], [0, 0.06, 2.85], 0.32, 0.4, BRONZE, { ...boy, flat: 0.72 });
limb([0, 0.06, 2.95], [-0.02, 0.02, 3.25], 0.2, 0.15, BRONZE, boy);
limb([-0.03, -0.02, 3.42], [-0.05, 0.02, 3.66], 0.26, 0.28, BRONZE_DARK, boy);
limb([0.36, 0.06, 2.85], [0.62, -0.1, 2.35], 0.15, 0.12, BRONZE, boy);
limb([0.62, -0.1, 2.35], [0.42, -0.42, 2.75], 0.115, 0.09, BRONZE, boy);
limb([-0.34, 0.06, 2.85], [-0.62, 0.02, 2.5], 0.15, 0.1, BRONZE, boy);

m.write({
  id: 'tell-monument',
  name: 'Tell monument',
  ground: GROUND,
  heading: 304.3,
  collision: [{ shape: 'box', at: [0, 0], width: 3.4, length: 3.4, height: 3.8 }],
  notes: ['Openly licensed photos on Wikimedia Commons, to see the posture and the colours'],
}, process.argv[2]);
