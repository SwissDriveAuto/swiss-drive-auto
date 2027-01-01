/** What vehicles are made of: every patch finds its place in the shaders of three.js, and a file's materials become the right ones. */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { Color, DoubleSide, MeshPhysicalMaterial, MeshStandardMaterial, ShaderLib, Texture, Vector3, type Material, type Mesh, type Object3D, type WebGLProgramParametersWithUniforms, type WebGLRenderer } from 'three';
import { BikeModel } from './bike-model.ts';
import { CarModel } from './car.ts';
import { KartModel } from './kart-model.ts';
import { readVehicle } from './vehicle-file.ts';
import { fileMaterial, glassMaterial, groundShade, metalMaterial, paintMaterial, shadeUnder, STAND } from './vehicle-look.ts';
import { PAINT } from './vehicle-paint.ts';

/** The shader of a material after its patches. */
function shaderOf(m: Material): WebGLProgramParametersWithUniforms {
  const lib = (m as MeshPhysicalMaterial).isMeshPhysicalMaterial ? ShaderLib.physical : ShaderLib.standard;
  const shader = { ...lib, uniforms: {} } as unknown as WebGLProgramParametersWithUniforms;
  m.onBeforeCompile(shader, {} as WebGLRenderer);
  return shader;
}

describe('the materials of vehicles', () => {
  it('mirror the sky, take the light of the file, and are darker near the ground', () => {
    for (const m of [paintMaterial(), paintMaterial({}, 0), glassMaterial(), glassMaterial({}, 1), metalMaterial()]) {
      const { vertexShader, fragmentShader, uniforms } = shaderOf(m);
      assert.ok(vertexShader.includes('vtUp = '), 'the height over the ground');
      for (const part of ['vec3 vtSkyMirror(vec3 r', 'reflectedLight.indirectDiffuse *= vtOpen', 'vtOpen *= vColor.a', 'outgoingLight = outgoingLight * (1.0 - vtFresnel']) assert.equal(fragmentShader.split(part).length, 2, part);
      // (what darkens the light from all around comes before it is used, what lies over all of it after)
      assert.ok(fragmentShader.indexOf('*= vtOpen;') < fragmentShader.indexOf('vec3 outgoingLight'));
      assert.ok(fragmentShader.indexOf('vtCoat * mix') > fragmentShader.indexOf('vec3 outgoingLight'));
      assert.ok(uniforms.vtMirrorLow && uniforms.vtMirrorHigh);
    }
  });

  it('do not share a program when they differ', () => {
    const keys = [paintMaterial(), paintMaterial({}, 0), paintMaterial({}, undefined, 0), glassMaterial(), glassMaterial({}, 1), metalMaterial(), metalMaterial({}, 0.6)].map((m) => m.customProgramCacheKey());
    assert.equal(new Set(keys).size, keys.length);
    assert.equal(paintMaterial().customProgramCacheKey(), paintMaterial({ color: 0x123456 }).customProgramCacheKey(), 'two colours do');
  });

  it('let one look through the glass where the file does, more face on than flat', () => {
    const through = glassMaterial({}, 0.5);
    assert.deepEqual([through.transparent, through.depthWrite, through.opacity], [true, false, 0.5]);
    assert.ok(shaderOf(through).fragmentShader.includes('diffuseColor.a = vtCover'));
    const dark = glassMaterial({}, 1);
    assert.deepEqual([dark.transparent, dark.depthWrite], [false, true]);
    assert.ok(!shaderOf(dark).fragmentShader.includes('vtCover'));
  });

  it('take colour, sides and point colours from the file', () => {
    const paint = fileMaterial(new MeshStandardMaterial({ name: PAINT, color: 0x336699, vertexColors: true, side: DoubleSide }))! as MeshPhysicalMaterial;
    assert.ok(paint.isMeshPhysicalMaterial && paint.vertexColors);
    assert.deepEqual([paint.name, paint.color.getHex(), paint.side], [PAINT, 0x336699, DoubleSide]);
    const glass = fileMaterial(new MeshStandardMaterial({ name: 'glass', transparent: true, opacity: 0.6 }))!;
    assert.deepEqual([glass.name, glass.opacity], ['glass', 0.6]);
    assert.equal(fileMaterial(new MeshStandardMaterial({ name: 'glass', opacity: 0.6 }))!.transparent, false, 'not see-through in the file');
    assert.equal(fileMaterial(new MeshStandardMaterial({ name: 'seats' })), undefined);
  });

  it('keeps the textures, mask and blend mode of imported glass', () => {
    const map = new Texture();
    const alphaMap = new Texture();
    for (const [transparent, opacity, alphaTest] of [[true, 1, 0], [false, 0.8, 0.5]] as const) {
      const source = new MeshStandardMaterial({ name: 'glass', map, alphaMap, alphaTest, transparent, opacity, depthWrite: !transparent });
      const glass = fileMaterial(source) as MeshStandardMaterial;
      assert.equal(glass.map, map);
      assert.equal(glass.alphaMap, alphaMap);
      assert.deepEqual([glass.alphaTest, glass.transparent, glass.opacity, glass.depthWrite], [alphaTest, transparent, opacity, !transparent]);
      const { fragmentShader } = shaderOf(glass);
      assert.match(fragmentShader, /vec3 vtCoat/);
      assert.doesNotMatch(fragmentShader, /diffuseColor\.a = vtCover/);
    }
  });

  it('do not change the colour of the file\'s material', () => {
    const color = new Color(0x445566);
    const m = fileMaterial(new MeshStandardMaterial({ name: PAINT, color }))! as MeshPhysicalMaterial;
    m.color.setHex(0xffffff);
    assert.equal(color.getHex(), 0x445566);
  });
});

describe('the shade near the ground', () => {
  it('is only on what is drawn from the ground up, not on a wheel or a mirror with a middle of its own', async () => {
    const folder = path.resolve(import.meta.dirname, '../public/models/vehicles');
    const file = (id: string, name: string): Uint8Array<ArrayBuffer> => new Uint8Array(readFileSync(path.join(folder, id, name)));
    const models: [string, Object3D][] = [['coupe', new CarModel().root], ['kart', new KartModel().root], ['bike', new BikeModel().root]];
    for (const id of ['ghepardo', 'marmotta', 'lucertola']) {
      const { look } = await readVehicle(file(id, 'object.json'), file(id, 'model.glb'));
      models.push([id, look.kind === 'car' ? new CarModel(look.design).root : new BikeModel(look.design).root]);
    }
    let shaded = 0;
    for (const [name, root] of models) {
      root.updateMatrixWorld(true);
      root.traverse((o) => {
        const mesh = o as Mesh;
        const foot = mesh.isMesh && /vt-shine-[^|]*-([\d.]+)-(?:true|false)/.exec((mesh.material as Material).customProgramCacheKey());
        if (!foot || !Number(foot[1])) return;
        shaded++;
        assert.ok(mesh.matrixWorld.equals(root.matrixWorld), `${name}: ${(mesh.material as Material).name} at ${new Vector3().setFromMatrixPosition(mesh.matrixWorld).toArray()}`);
      });
    }
    assert.ok(shaded > 2, 'the bodies are');
  });
});

describe('a vehicle on the road', () => {
  it('has a dark spot under it that ends softly', () => {
    const shade = shadeUnder(1.9, 4.3);
    const [w, l] = [48, 96];
    assert.equal(shade.length, w * l);
    const at = (x: number, z: number): number => shade[z * w + x]!;
    assert.equal(at(w / 2, l / 2), 255, 'dark in the middle');
    for (const [x, z] of [[0, 0], [w - 1, 0], [0, l - 1], [w / 2, 0], [0, l / 2]] as const) assert.ok(at(x, z) < 8, `${x}, ${z}: ${at(x, z)}`);
    for (let x = 1; x <= w / 2; x++) assert.ok(at(x, l / 2) >= at(x - 1, l / 2), 'lighter to the side');
    let parts = 0;
    const mesh = groundShade(1.9, 4.3, () => parts++);
    assert.equal(parts, 3, 'the shape, the material and its picture go with the model');
    assert.ok(mesh.position.y > 0.03, 'over the road');
  });

  it('stands with its tyres on the road, which is drawn 3 cm over the ground', () => {
    assert.ok(STAND > 0.01 && STAND < 0.03);
    const pose = { position: { x: 1, y: 5, z: 2 }, yaw: 0, pitch: 0, roll: 0, steer: 0, wheelSpin: 0, speed: 0, braking: false } as unknown as Parameters<CarModel['sync']>[0] & Parameters<KartModel['sync']>[0];
    const [car, kart, bike] = [new CarModel(), new KartModel(), new BikeModel()];
    car.sync(pose);
    kart.sync(pose);
    bike.showPose({ x: 1, y: 5, z: 2, yaw: 0, pitch: 0, roll: 0 });
    assert.equal(car.root.position.y, 5 + STAND);
    assert.equal(kart.root.position.y, 5 + STAND);
    let lowest = Infinity;
    bike.root.traverse((o) => (lowest = Math.min(lowest, Math.abs(o.position.y - (5 + STAND)))));
    assert.equal(lowest, 0);
  });
});
