/** The motorbike's looks: the rider holds on in every pose, the hat stays on, and a look changes nothing but the look. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Box3, Group, Mesh, Vector3, type Object3D } from 'three';
import { BIKE_DESIGNS, BikeModel, FOREARM, UPPER_ARM } from './bike-model.ts';
import { Bike } from './bike.ts';
import { GhostCar } from './race-scene.ts';
import { BIKE_LOOKS } from './settings.ts';

const make = (): Bike => {
  const b = new Bike({ groundAt: () => 0, surfaceAt: () => 'paved' });
  b.place(0, 0, 0, 0);
  return b;
};
const meshes = (o: Object3D): Mesh[] => {
  const out: Mesh[] = [];
  o.traverse((c) => {
    if ((c as Mesh).isMesh) out.push(c as Mesh);
  });
  return out;
};
const triangles = (o: Object3D) => meshes(o).reduce((n, m) => n + m.geometry.index!.count / 3, 0);
/** World positions of the vertices of the meshes of one colour. */
function points(root: Object3D, hex: number): Vector3[] {
  root.updateMatrixWorld(true);
  return meshes(root)
    .filter((m) => (m.material as unknown as { color: { getHex(): number } }).color.getHex() === hex)
    .flatMap((m) => {
      const p = m.geometry.getAttribute('position');
      return Array.from({ length: p.count }, (_, i) => new Vector3().fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld));
    });
}

const POSES: Record<string, Partial<Bike>> = {
  straight: {},
  'steering left': { steer: -0.7 },
  'steering right': { steer: 0.7 },
  leaning: { steer: 0.15, roll: 0.8 },
  wheelie: { wheelie: 0.9, pitch: 0.9 },
  jump: { grounded: false, pitch: 0.3 },
  'jump, steering': { grounded: false, pitch: -0.2, steer: 0.4 },
  landing: { compress: 1 },
};

describe('the looks of the motorbike', () => {
  it('keeps the naked bike rider on the grips and pegs in every pose, without stretching the arms or legs', () => {
    for (const [name, pose] of Object.entries(POSES)) {
      const m = new BikeModel('naked');
      const b = make();
      Object.assign(b, pose);
      m.sync(b, 0);
      m.root.updateMatrixWorld(true);
      // the limbs in the order they are added: upper arm, forearm, thigh, shin, hand, knee, elbow, boot (left, then right)
      const parts = m.root.getObjectByName('rider')!.children.filter((c) => (c as Mesh).isMesh);
      assert.equal(parts.length, 16);
      for (const side of [0, 8]) {
        const [upper, fore, thigh, shin] = parts.slice(side) as [Mesh, Mesh, Mesh, Mesh];
        assert.ok(Math.abs(upper.scale.y - UPPER_ARM) < 0.01, `${name}: upper arm ${upper.scale.y}`);
        assert.ok(Math.abs(fore.scale.y - FOREARM) < 0.02, `${name}: forearm ${fore.scale.y}`);
        assert.ok(Math.abs(thigh.scale.y - 0.44) < 0.01 && Math.abs(shin.scale.y - 0.46) < 0.02, `${name}: leg ${thigh.scale.y} ${shin.scale.y}`);
        // the hand is around the bar: some of the bar's dark parts lie within the fist
        const hand = parts[side + 4]!.getWorldPosition(new Vector3());
        assert.ok(points(m.root, 0x25272b).some((p) => p.distanceTo(hand) < 0.06), `${name}: the hand holds the grip`);
        const boot = new Box3().setFromObject(parts[side + 7]!);
        assert.ok(points(m.root, 0x25272b).some((p) => boot.distanceToPoint(p) < 0.005), `${name}: the boot stands on the peg`);
      }
      m.dispose();
    }
  });

  it('keeps the hat on the helmet in every pose and in a crash, and out of the view over the bars', () => {
    const FUR = 0xf6f5f1;
    const HELMET = 0xaeb4bd;
    const crash: Partial<Bike> = { crash: { t: 1, cause: 'loop', side: 1, rider: { x: 2, y: 0.5, z: 1, vx: 0, vy: 0, vz: 0, spin: 1 } } };
    for (const [name, pose] of Object.entries({ ...POSES, crash })) {
      const m = new BikeModel('naked');
      const b = make();
      Object.assign(b, pose);
      m.sync(b, 0);
      const helmet = new Box3().setFromPoints(points(m.root, HELMET)).getCenter(new Vector3());
      const fur = points(m.root, FUR);
      assert.ok(fur.length > 0);
      for (const p of fur) assert.ok(p.distanceTo(helmet) < 0.5, `${name}: the hat is on the head`);
      m.firstPerson = true;
      if (!b.crash) {
        m.sync(b, 0);
        for (const mesh of meshes(m.root)) {
          const c = (mesh.material as unknown as { color: { getHex(): number } }).color.getHex();
          if (c !== FUR) continue;
          let o: Object3D | null = mesh;
          while (o && o.visible) o = o.parent;
          assert.ok(o, `${name}: hidden over the bars`);
        }
      }
      m.dispose();
    }
  });

  it('draws no more meshes with the naked bike than with the motocross bike, all closed shapes in a sane size', () => {
    const moto = new BikeModel('motocross');
    const naked = new BikeModel('naked');
    assert.ok(meshes(naked.root).length <= meshes(moto.root).length);
    assert.ok(triangles(naked.root) < 22_000, `${triangles(naked.root)} triangles`);
    naked.sync(make(), 0);
    const size = new Box3().setFromObject(naked.root).getSize(new Vector3());
    assert.ok(size.x < 1.05 && size.y > 1.5 && size.y < 2 && size.z > 2 && size.z < 2.4, size.toArray().join(' '));
    for (const m of meshes(naked.root)) assert.ok([...m.geometry.getAttribute('position').array].every(Number.isFinite));
  });

  it('has a design for every look', () => {
    assert.deepEqual(Object.keys(BIKE_DESIGNS), [...BIKE_LOOKS]);
  });

  it('replaces a model in its place in the scene', () => {
    const scene = new Group();
    const old = new BikeModel();
    old.root.name = 'mine';
    old.root.visible = false;
    scene.add(old.root);
    const next = old.replaceBy('naked');
    assert.deepEqual(scene.children, [next.root]);
    assert.equal(next.look, 'naked');
    assert.equal(next.root.name, 'mine');
    assert.equal(next.root.visible, false);
  });

  it('shows the ghost with the chosen look, translucent', () => {
    const scene = new Group();
    const ghost = new GhostCar();
    scene.add(ghost.model.root, ghost.bike.root);
    ghost.setBikeLook('naked');
    ghost.show({ x: 1, y: 0, z: 2, yaw: 0, pitch: 0, roll: 0 }, 'bike');
    assert.equal(ghost.bike.look, 'naked');
    assert.ok(ghost.bike.root.visible && ghost.bike.root.parent === scene);
    for (const m of meshes(ghost.bike.root)) assert.ok((m.material as { transparent: boolean }).transparent && !m.castShadow);
  });
});
