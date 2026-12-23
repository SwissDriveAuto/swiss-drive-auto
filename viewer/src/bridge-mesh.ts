import { BufferGeometry, Color, DoubleSide, Float32BufferAttribute, Mesh, MeshLambertMaterial } from 'three';
import { evenRims, RIM } from './snow-cover.ts';
import { between, RAIL_HEIGHT, type Bridge, type EdgePoint } from './bridge.ts';

/** One batch per road tile. Offsets from the exposed edge are positive outwards.
 * The package already draws the road at +3 cm and the sides down to −77 cm. */
export function bridgeMesh(bridge: Bridge, detail: boolean) {
  const positions: number[] = [];
  const colours: number[] = [];
  const indices: number[] = [];
  const colour = new Color();
  type Point = [number, number, number];
  const at = (p: EdgePoint, offset: number, h: number): Point => [p.x + offset * p.nx, p.y + h, p.z + offset * p.nz];
  function quad(a: Point, b: Point, c: Point, d: Point, tint: number) {
    const i = positions.length / 3;
    positions.push(...a, ...b, ...c, ...d);
    colour.setHex(tint);
    for (let k = 0; k < 4; k++) colours.push(colour.r, colour.g, colour.b);
    indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  function beam(a: EdgePoint, b: EdgePoint, inner: number, outer: number, low: number, high: number, tint: number) {
    const al = at(a, inner, low), ar = at(a, outer, low), bl = at(b, inner, low), br = at(b, outer, low);
    const tl = at(a, inner, high), tr = at(a, outer, high), ul = at(b, inner, high), ur = at(b, outer, high);
    quad(al, bl, ul, tl, tint);
    quad(br, ar, tr, ur, tint);
    quad(tl, ul, ur, tr, tint);
    quad(ar, br, bl, al, tint);
    quad(ar, al, tl, tr, tint);
    quad(bl, br, ur, ul, tint);
  }

  for (const [a, b, c, d] of bridge.slabs) {
    // The road material fades through its shoulder. Give it a solid backing.
    quad(at(a, 0, -0.04), at(b, 0, -0.04), at(c, 0, -0.04), at(d, 0, -0.04), 0x85837e);
    quad(at(a, 0, -0.77), at(b, 0, -0.77), at(c, 0, -0.77), at(d, 0, -0.77), 0x777773);
    if (detail) for (const [start, end] of [[a, d], [b, c]] as const)
      beam(start, end, -0.87, -0.53, -1.04, -0.76, 0x898985);
  }
  // the deck is the road's: snow lies on the rails and their curb only
  const deck = positions.length / 3;
  for (const { a, b } of bridge.rails) {
    // Projecting concrete cornice with a dark reveal below the raised curb.
    beam(a, b, -0.07, 0.34, -0.32, 0.18, 0xb9b8af);
    beam(a, b, 0.02, 0.29, -0.42, -0.32, 0x686965);
    beam(a, b, 0, 0.14, 0.47, 0.71, 0x969fa3);
    beam(a, b, 0.04, 0.18, 0.84, RAIL_HEIGHT, 0xb9c0c1);
    if (!detail) continue;
    beam(a, b, -0.018, 0.01, 0.49, 0.54, 0xc6cecf);
    beam(a, b, -0.018, 0.01, 0.64, 0.69, 0xc6cecf);
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    const count = length < 1 ? 1 : 1 + Math.ceil((length - 0.44) / 2.5);
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : (0.22 + (length - 0.44) * i / (count - 1)) / length;
      const half = Math.min(0.5 / count, 0.055 / length);
      const u = between(a, b, t - half);
      const v = between(a, b, t + half);
      beam(u, v, 0.14, 0.24, 0.18, 0.88, 0x646f75);
      beam(u, v, 0.09, 0.29, 0.18, 0.23, 0x82888a);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colours, 3));
  geometry.setIndex(indices);
  const rims = evenRims(positions.length / 3);
  rims.array.fill(0, 0, deck * 4);
  geometry.setAttribute(RIM, rims);
  geometry.computeVertexNormals();
  const mesh = new Mesh(geometry, new MeshLambertMaterial({ vertexColors: true, side: DoubleSide }));
  mesh.name = 'bridge';
  mesh.receiveShadow = true;
  return mesh;
}
