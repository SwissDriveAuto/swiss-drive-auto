import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { srgbToLinear } from '../house/gltf.ts';
import { Mesh } from '../house/mesh.ts';
import { buildingNode, colourBuilding, ROOF_COLOUR } from './buildings.ts';
import { parseMember } from './citygml.ts';
import { fromHex, hash32, paintBuilding, PLASTER, robustColour, roofPixels, toHex, wallColour, type Rgb } from './colours.ts';
import type { Grid } from './raster.ts';
import { boxBuilding } from './test-helpers.ts';
import type { BuildingExtras } from './types.ts';

const origin = { e0: 2600000, n0: 1200000 };

/** A 0.25 m RGB grid over E 2600000–2600040, N 1200000–1200040: brick red inside [10, 20] × [10, 20] m, grass green elsewhere. */
function roofGrid(roof: Rgb = [170, 80, 60]): Grid {
  const res = 0.25;
  const size = 160;
  const data = new Uint8Array(size * size * 3);
  for (let row = 0; row < size; row++)
    for (let col = 0; col < size; col++) {
      const e = (col + 0.5) * res;
      const n = 40 - (row + 0.5) * res;
      const c: Rgb = e >= 10 && e <= 20 && n >= 10 && n <= 20 ? roof : [70, 120, 50];
      data.set(c, (row * size + col) * 3);
    }
  return { minE: origin.e0, maxN: origin.n0 + 40, res, width: size, height: size, bands: 3, data };
}

const luma = (c: Rgb) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];

describe('building colours', () => {
  it('takes a robust, slightly desaturated median of the roof pixels', () => {
    assert.equal(robustColour([]), undefined);
    const c = robustColour([
      [100, 50, 40],
      [110, 60, 50],
      [105, 55, 45],
      [255, 255, 255], // a skylight
      [60, 140, 50], // a tree over the roof edge
    ])!;
    // median of the four non-green pixels is (107.5, 57.5, 47.5), then 20 % towards its grey
    const l = luma([107.5, 57.5, 47.5]);
    assert.deepEqual(c, [107.5, 57.5, 47.5].map((v) => Math.round(l + (v - l) * 0.8)));
    // a green roof stays green when green is the majority
    const green = robustColour([[60, 140, 50], [62, 138, 52], [58, 142, 48]])!;
    assert.ok(green[1] > green[0] && green[1] > green[2]);
  });

  it('samples the imagery under the roof polygons only', () => {
    const b = parseMember(boxBuilding('R', 2600010, 1200010, 2600020, 1200020, 400, 406))!;
    const roofs = buildingNode(b, origin)!.node.children!.find((c) => c.extras?.kind === 'building-roof')!.mesh!;
    const pixels = roofPixels(roofs, origin, roofGrid());
    // 10 m × 10 m at 0.25 m: about 1600 pixel centres, all brick red
    assert.ok(Math.abs(pixels.length - 1600) <= 81, `${pixels.length} pixels`);
    assert.ok(pixels.every((p) => p[0] === 170 && p[1] === 80));
    // a roof smaller than a pixel still gets the colour under its centre
    const tiny = parseMember(boxBuilding('T', 2600015, 1200015, 2600015.1, 1200015.1, 400, 403))!;
    const tinyRoof = buildingNode(tiny, origin)!.node.children!.find((c) => c.extras?.kind === 'building-roof')!.mesh!;
    const few = roofPixels(tinyRoof, origin, roofGrid());
    assert.ok(few.length >= 1 && few.every((p) => p[0] === 170));
  });

  it('picks a light plaster wall colour per building, the same every time', () => {
    assert.deepEqual(wallColour('B-12'), wallColour('B-12'));
    assert.equal(hash32('abc'), hash32('abc'));
    const colours = new Set(Array.from({ length: 200 }, (_, i) => toHex(wallColour(`building-${i}`))));
    assert.ok(colours.size > 50, `${colours.size} different wall colours for 200 buildings`);
    for (const hex of colours) assert.ok(luma(fromHex(hex)) > 200, `${hex} is light`);
    // a red roof warms the wall a little, no more
    const plain = wallColour('B-12');
    const tinted = wallColour('B-12', [170, 60, 40]);
    assert.ok(tinted[0] - tinted[2] > plain[0] - plain[2]);
    assert.ok(Math.max(...plain.map((v, k) => Math.abs(v - tinted[k]!))) < 15);
    assert.ok(PLASTER.length >= 6);
  });

  it('paints roofs flat and walls darker at the foot, as linear vertex colours', () => {
    const walls = new Mesh();
    walls.quad([0, 0, 0], [4, 0, 0], [4, 10, 0], [0, 10, 0], [0, 0, 1]);
    const roofs = new Mesh();
    roofs.quad([0, 10, 0], [4, 10, 0], [4, 10, -4], [0, 10, -4], [0, 1, 0]);
    paintBuilding(walls, roofs, [200, 200, 200], [150, 70, 50]);
    assert.equal(roofs.colors.length, roofs.positions.length);
    assert.ok(Math.abs(roofs.colors[0]! - srgbToLinear(150 / 255)) < 1e-12);
    const wall = srgbToLinear(200 / 255);
    for (let i = 0; i < walls.positions.length; i += 3) {
      const expected = walls.positions[i + 1] === 0 ? wall * 0.8 : wall;
      assert.ok(Math.abs(walls.colors[i]! - expected) < 1e-12, `vertex ${i / 3}`);
    }
  });

  it('colours a building node and records its colours in extras', () => {
    const b = parseMember(boxBuilding('S', 2600010, 1200010, 2600020, 1200020, 400, 406, 9000001))!;
    const built = buildingNode(b, origin)!;
    assert.equal(colourBuilding(built.node, origin, roofGrid()), true);
    const extras = built.node.extras as unknown as BuildingExtras;
    const roof = robustColour([[170, 80, 60]])!;
    assert.deepEqual(extras.colours, { wall: toHex(wallColour('S', roof)), roof: toHex(roof), roofSampled: true });
    for (const child of built.node.children!) assert.equal(child.mesh!.colors.length, child.mesh!.positions.length);
    // without roof triangles the plain roof colour is used
    const walls = { ...built.node, children: built.node.children!.filter((c) => c.extras?.kind === 'building-wall') };
    assert.equal(colourBuilding(walls, origin, roofGrid()), false);
    assert.equal((walls.extras as unknown as BuildingExtras).colours!.roof, ROOF_COLOUR);
  });
});
