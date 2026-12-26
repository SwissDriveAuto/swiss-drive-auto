/** The night: a step over any weather, and the headlights of the vehicle. Without a GPU. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BufferGeometry, Float32BufferAttribute, Matrix3, type Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial, MeshPhongMaterial, MeshStandardMaterial, PerspectiveCamera, Scene, ShaderLib, Vector3, type Material, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from 'three';
import { FACADE_UNIT } from '../../tools/map/facade-style.ts';
import type { WorldManifest } from '../../tools/map/world/types.ts';
import { HEAD, headlightReach, Headlights, lightAtNight, nightUniforms, type HeadlightPose } from './headlights.ts';
import { Graphics, LightView } from './lighting.ts';
import { createRoadMaterials } from './road-material.ts';
import { mirrorSky } from './sky-mirror.ts';
import { disposeObject, WorldStreamer, type WorldOptions } from './world-package.ts';
import { CompositeWorld } from './world.ts';
import { LIGHT_LOOKS, lightLook, type LightLookName } from './light-looks.ts';

const WEATHERS = Object.keys(LIGHT_LOOKS) as LightLookName[];

describe('the night of a weather', () => {
  it('leaves the day as it is, and is the same object each time', () => {
    for (const w of WEATHERS) {
      assert.equal(lightLook(w, false), LIGHT_LOOKS[w]);
      assert.equal(lightLook(w, false).night, undefined);
      assert.equal(lightLook(w, true), lightLook(w, true));
    }
  });

  it('is darker than the day in all that gives or mirrors light', () => {
    const bright = (hex: number) => (hex >> 16) + ((hex >> 8) & 255) + (hex & 255);
    const sum = (v: readonly number[]) => v.reduce((a, b) => a + b, 0);
    for (const w of WEATHERS) {
      const day = lightLook(w, false);
      const night = lightLook(w, true);
      for (const k of ['zenith', 'horizon'] as const) assert.ok(bright(night.atmosphere[k]) < 0.25 * bright(day.atmosphere[k]), `${w} ${k}`);
      assert.ok(bright(night.flat.sky) < 0.25 * bright(day.flat.sky));
      for (const k of ['sun', 'hemi', 'indoor'] as const) assert.ok(night.atmosphere[k] < 0.25 * day.atmosphere[k], `${w} ${k}`);
      for (const k of ['sun', 'hemi'] as const) assert.ok(night.flat[k] < 0.25 * day.flat[k], `${w} flat ${k}`);
      for (const k of ['low', 'high', 'cloud', 'land'] as const) assert.ok(sum(night.mirror[k]) < 0.1 * sum(day.mirror[k]), `${w} mirror ${k}`);
      for (const k of ['low', 'high'] as const) assert.ok(sum(night.water[k]) < 0.1 * sum(day.water[k]), `${w} water ${k}`);
      assert.ok(sum(night.night!.unlit) < 0.75);
    }
  });

  it('keeps what makes the weather: no moon, stars or shadows behind closed clouds, and its haze and flakes', () => {
    const snow = lightLook('snowing', true);
    assert.equal(snow.night!.stars, 0);
    assert.equal(snow.atmosphere.sunDisc, 0);
    assert.equal(snow.atmosphere.shadows, false);
    assert.equal(snow.atmosphere.minFogDensity, LIGHT_LOOKS.snowing.atmosphere.minFogDensity);
    assert.equal(snow.flat.fogFar, LIGHT_LOOKS.snowing.flat.fogFar);
    assert.ok(snow.flakes);
    assert.equal(lightLook('sunny', true).night!.stars, 1);
    assert.equal(lightLook('sunny', true).flakes, undefined);
  });
});

/** How far the headlights reach, m. */
const reach = (head: Matrix4): number => head.elements[HEAD.reach]!;

describe('headlights', () => {
  const pose: HeadlightPose = { kind: 'car', x: 100, y: 20, z: -50, yaw: 0.7, pitch: 0.05, speed: 0 };
  const white = [1, 1, 1];
  /** Where the lamps are. */
  const place = ({ elements: e }: Matrix4) => new Vector3(e[3], e[7], e[11]);

  it('reach at least three seconds ahead at any speed', () => {
    for (const kmh of [0, 80, 150, 300]) assert.ok(headlightReach(kmh / 3.6) >= (3 * kmh) / 3.6);
    assert.ok(headlightReach(300 / 3.6) > headlightReach(100 / 3.6));
    assert.equal(headlightReach(400 / 3.6), headlightReach(300 / 3.6));
  });

  it('stand at the front of the vehicle and look where it drives', () => {
    const h = new Headlights();
    h.update([pose], white, 0.016);
    const u = h.uniforms;
    const ahead = new Vector3(-Math.sin(pose.yaw), Math.tan(pose.pitch), -Math.cos(pose.yaw)).normalize();
    // 50 m along the slope from the lamps: straight ahead
    const q = ahead.clone().multiplyScalar(50).applyMatrix3(new Matrix3().setFromMatrix4(u.vtHead0.value));
    assert.ok(Math.abs(q.x) < 1e-4 && Math.abs(q.y) < 1e-4 && Math.abs(q.z - 50) < 1e-4, `${q.toArray()}`);
    // to its right, and above it
    const right = new Vector3(Math.cos(pose.yaw), 0, -Math.sin(pose.yaw)).applyMatrix3(new Matrix3().setFromMatrix4(u.vtHead0.value));
    assert.ok(right.x > 0.999);
    assert.ok(new Vector3(0, 1, 0).applyMatrix3(new Matrix3().setFromMatrix4(u.vtHead0.value)).y > 0.99);
    assert.ok(place(u.vtHead0.value).sub(new Vector3(pose.x, pose.y, pose.z)).dot(ahead) > 1);
  });

  it('are off by day and without a vehicle, two on the car and one on the motorbike', () => {
    const h = new Headlights();
    h.update([pose], undefined, 0.016);
    assert.equal(reach(h.uniforms.vtHead0.value), 0);
    h.update([pose], white, 0.016);
    assert.ok(reach(h.uniforms.vtHead0.value) > 0 && h.uniforms.vtHead0.value.elements[HEAD.side]! > 0);
    h.update([{ ...pose, kind: 'bike' }], white, 0.016);
    assert.equal(h.uniforms.vtHead0.value.elements[HEAD.side]!, 0);
    h.update([undefined], white, 0.016);
    assert.equal(reach(h.uniforms.vtHead0.value), 0);
  });

  it('are on for each vehicle on its own', () => {
    const h = new Headlights();
    h.update([pose, { ...pose, kind: 'bike', x: pose.x + 500 }], white, 0.016);
    const u = h.uniforms;
    assert.ok(reach(u.vtHead0.value) > 0 && reach(u.vtHead1.value) > 0);
    assert.ok(place(u.vtHead1.value).x - place(u.vtHead0.value).x > 490);
    h.update([undefined, pose], white, 0.016);
    assert.equal(reach(u.vtHead0.value), 0);
    assert.ok(reach(u.vtHead1.value) > 0);
    h.update([pose], white, 0.016);
    assert.equal(reach(u.vtHead1.value), 0);
  });

  it('do not jump when the speed or the slope does', () => {
    const h = new Headlights();
    h.update([{ ...pose, speed: 80 }], white, 0.016);
    const before = reach(h.uniforms.vtHead0.value);
    h.update([pose], white, 0.016);
    assert.ok(before - reach(h.uniforms.vtHead0.value) < 0.05 * before);
  });

  it('are added to every kind of lit material after its other patches', () => {
    const uniforms = nightUniforms();
    for (const [make, lib] of [
      [() => new MeshLambertMaterial(), ShaderLib.lambert],
      [() => new MeshPhongMaterial(), ShaderLib.phong],
      [() => new MeshStandardMaterial(), ShaderLib.standard],
    ] as [() => Material, { vertexShader: string; fragmentShader: string }][]) {
      const m = make();
      let before = 0;
      m.onBeforeCompile = () => void before++;
      const lamps = { light: { value: new Vector3() }, beam: { value: 1 }, street: { value: 1 } };
      lightAtNight(m, uniforms, { lamps });
      const shader = { uniforms: {}, ...lib } as WebGLProgramParametersWithUniforms;
      m.onBeforeCompile(shader, {} as WebGLRenderer);
      assert.equal(before, 1);
      assert.equal(shader.uniforms.vtHead0, uniforms.vtHead0);
      assert.equal(shader.uniforms.vtLamps, lamps.light);
      assert.equal(shader.uniforms.vtLampsBeam, lamps.beam);
      assert.ok(shader.fragmentShader.includes('directDiffuse += diffuseColor.rgb * (vtHeadlights(vtFrom, vtFace) * vtLampsBeam + vtStreetLit(vtFrom, vtFace) * VT_OPEN * vtLampsStreet)'));
      assert.ok(shader.fragmentShader.includes('indirectDiffuse += diffuseColor.rgb * vtLamps'));
      const plain = make();
      lightAtNight(plain, uniforms);
      assert.notEqual(plain.customProgramCacheKey(), m.customProgramCacheKey());
      const unlit = make();
      lightAtNight(unlit, uniforms, { unlit: true });
      const own = { uniforms: {}, ...lib } as WebGLProgramParametersWithUniforms;
      unlit.onBeforeCompile(own, {} as WebGLRenderer);
      assert.ok(own.fragmentShader.includes('outgoingLight *= vtUnlit'));
    }
  });

  it('lets no street lamp shine on the road in a tunnel, but the headlights and the tunnel lamps', () => {
    const roads = createRoadMaterials();
    for (const m of [roads.textured, roads.designed]) {
      lightAtNight(m, nightUniforms());
      const shader = { ...ShaderLib.standard, uniforms: {} } as unknown as WebGLProgramParametersWithUniforms;
      m.onBeforeCompile(shader, {} as WebGLRenderer);
      const text = shader.fragmentShader;
      const [open, use] = [text.indexOf('#define VT_OPEN (1.0 - vtInTunnel)'), text.indexOf('(vtHeadlights(vtFrom, vtFace) + vtStreetLit(vtFrom, vtFace) * VT_OPEN)')];
      assert.ok(open > text.indexOf('float vtInTunnel') && use > open, `${open} ${use}`);
      assert.ok(text.includes('vtTunnelLight * vtInTunnel'));
    }
    roads.dispose();
  });
});

describe('the light of one game', () => {
  const game = () => new Graphics({ shadowMap: {} } as unknown as WebGLRenderer, new Scene(), 'high');
  /** What a material's shader reads, by name. */
  const read = (m: Material): Record<string, { value: unknown }> => {
    const shader = { ...ShaderLib.lambert, uniforms: {} } as unknown as WebGLProgramParametersWithUniforms;
    m.onBeforeCompile(shader, {} as WebGLRenderer);
    return shader.uniforms as Record<string, { value: unknown }>;
  };
  const painted = () => {
    const m = new MeshPhongMaterial();
    mirrorSky(m, 0.05, 0.75);
    return new Mesh(new BufferGeometry(), m);
  };

  it('is the sky its own paint mirrors, and no other game’s', () => {
    const [a, b] = [game(), game()];
    const [carA, carB] = [painted(), painted()];
    a.adopt(carA, { lamps: 'vehicle' });
    b.adopt(carB, { lamps: 'vehicle' });
    const day = (read(carA.material).vtMirrorLow!.value as Vector3).clone();
    b.setLook('sunny', true);
    assert.deepEqual(read(carA.material).vtMirrorLow!.value, day);
    assert.ok((read(carB.material).vtMirrorLow!.value as Vector3).length() < 0.1 * day.length());
  });

  it('keeps a shared photo material until the last tile that shows it goes', () => {
    const g = game();
    const plain = new MeshBasicMaterial();
    const [one, two] = [new Mesh(new BufferGeometry(), plain), new Mesh(new BufferGeometry(), plain)] as [Mesh, Mesh];
    g.adoptTerrain(one);
    g.adoptTerrain(two);
    const photo = one.material as Material;
    assert.notEqual(photo, plain);
    assert.equal(two.material, photo);
    let disposed = 0;
    photo.addEventListener('dispose', () => disposed++);
    g.release(one);
    disposeObject(one, [plain]);
    assert.equal(disposed, 0);
    assert.equal(two.material, photo);
    g.release(two);
    disposeObject(two, [plain]);
    assert.equal(disposed, 1);
  });

  it('keeps the headlights on outside while the camera is in the house, and out of the rooms', () => {
    const g = game();
    g.setLook('sunny', true);
    const room = new Mesh(new BufferGeometry(), new MeshLambertMaterial());
    const land = new Mesh(new BufferGeometry(), new MeshLambertMaterial());
    g.adopt(room, { lamps: 'rooms' });
    g.adopt(land);
    const headlights: HeadlightPose = { kind: 'car', x: 0, y: 0, z: 0, yaw: 0, pitch: 0, speed: 0 };
    const view = new LightView();
    const frames = (indoor: boolean) => {
      for (let i = 0; i < 120; i++) {
        g.step([headlights], 0.05);
        g.aim(view, new PerspectiveCamera(), { heightAboveGround: 2, indoor } as Parameters<Graphics['aim']>[2], 0.05);
      }
    };
    frames(true);
    assert.ok(reach(read(land.material).vtHead0!.value as Matrix4) > 0);
    assert.equal(read(land.material).vtLampsBeam, undefined);
    assert.ok((read(room.material).vtLampsBeam!.value as number) < 0.01);
    frames(false);
    assert.ok((read(room.material).vtLampsBeam!.value as number) > 0.99);
  });

  /** A world of one terrain tile, nothing loaded. */
  const world = (g: Graphics): WorldStreamer => {
    const manifest = { origin: { e0: 0, n0: 0 }, area: { minX: 0, maxX: 1, minZ: 0, maxZ: 1 }, attribution: 'invented', sources: [], version: 2, levels: [{ level: 0, metresPerPixel: 1 }], grid: {}, terrain: { files: 't/{level}/{x}_{y}.bin', tiles: [[0, 0, 0, 0, 1, 0, 0]] }, posts: 2 } as unknown as WorldManifest;
    return new WorldStreamer(manifest, {
      renderer: { capabilities: { getMaxAnisotropy: () => 1 } } as unknown as WebGLRenderer,
      loader: {} as WorldOptions['loader'],
      graphics: g,
      world: new CompositeWorld([]),
      source: { fetch: async () => undefined },
      quality: () => 'high',
    });
  };

  it('reaches the walls and roofs of every building look before a tile shows them', () => {
    const lit = new Set<Material>();
    const g = game();
    const fade = g.fadeAtEdge.bind(g);
    g.fadeAtEdge = (m) => (lit.add(m), fade(m));
    const w = world(g);
    const { wallMat, roofMat } = w as unknown as { wallMat: Material; roofMat: Material };
    assert.ok(lit.has(wallMat) && lit.has(roofMat));
    for (const m of [wallMat, roofMat]) assert.ok(read(m).vtHead0);
  });

  it('works out the light of the windows on the ground again when terrain comes in, and not else', () => {
    const w = world(game());
    const u = (m: number): number => Math.round(m / FACADE_UNIT);
    // a wall 10 m long and 9 m high with its foot at 20 m
    const corners = [[0, 0], [10, 0], [10, 9], [0, 9]] as const;
    const g = new BufferGeometry().setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('position', new Float32BufferAttribute(corners.flatMap(([x, y]) => [x, 20 + y, 0]), 3));
    g.setAttribute('vtFacade', new Float32BufferAttribute(corners.flatMap(([x, y]) => [u(x), u(y), 0, u(10)]), 4));
    g.setAttribute('vtFacadeShape', new Float32BufferAttribute(corners.flatMap(() => [u(9), 0, u(9), 1 << 7]), 4));
    const box = { minX: 0, maxX: 10, minY: 0, maxY: 40, minZ: -5, maxZ: 5 };
    type Tile = { spill: Float32Array };
    const inner = w as unknown as { buildingStyle: string; items: Map<string, unknown>; views: { x: number; z: number }[]; spillsNear(): Tile[][]; makeReady(it: unknown): void; readyTileAt(): unknown };
    inner.buildingStyle = 'facades';
    inner.views.push({ x: 0, z: 0 });
    inner.items.set('buildings:b', { kind: 'buildings', state: 'ready', facades: true, box, walls: { geometry: g } });
    let height: number | undefined;
    inner.readyTileAt = () => ({ heights: { at: () => height } });
    const terrain = (h: number): Tile[] => {
      height = h;
      inner.makeReady({ kind: 'terrain', id: 't', key: 'terrain:t', box, textures: [], object: new Mesh(), bytes: 0 });
      return inner.spillsNear()[0]!;
    };
    // no terrain yet: nobody knows
    assert.equal(inner.spillsNear()[0]![0]!.spill.length, 0);
    // the wall stands on the ground of the coarse terrain
    const lit = terrain(19);
    assert.equal(lit[0]!.spill.length, 8);
    // finer terrain that says the same: the same light, nothing to paint
    assert.equal(terrain(19.5), lit);
    assert.equal(inner.spillsNear()[0], lit);
    // the finest: it stands on a roof
    assert.equal(terrain(8)[0]!.spill.length, 0);
  });
});
