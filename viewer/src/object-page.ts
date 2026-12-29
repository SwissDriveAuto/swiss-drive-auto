/**
 * The page of `npm run object -- show` (object.html): one object that somebody made for the map, on a flat ground with
 * a grid of metres, between a car and a person, to see its size. The yellow arrow on the ground shows where its front
 * must look. Drag turns the view, the wheel zooms. A vehicle is shown as the game shows it: its wheels turn, and the ones
 * in front steer.
 *
 * It shows only names and numbers, what is made up or gone in the words of the credits, and the problems in the words of
 * the check, so it has no texts of its own to translate.
 * `window.shown` tells a test when the picture is there.
 */
import {
  BufferGeometry,
  CapsuleGeometry,
  CircleGeometry,
  Color,
  DirectionalLight,
  Float32BufferAttribute,
  GridHelper,
  Group,
  HemisphereLight,
  Mesh,
  type Material,
  MeshBasicMaterial,
  MeshLambertMaterial,
  NeutralToneMapping,
  PCFShadowMap,
  PerspectiveCamera,
  Scene,
  SphereGeometry,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { Finding, ObjectFile } from '../../tools/object/check.ts';
import { Bike } from './bike.ts';
import { BikeModel } from './bike-model.ts';
import { CarModel } from './car.ts';
import { Vehicle, type VehicleEnv } from './vehicle.ts';
import { readVehicle, type VehicleLook } from './vehicle-file.ts';
import { realityTexts } from './works-credits.ts';

const text = document.getElementById('text')!;

/** Somebody of 1.75 m. */
function person(): Group {
  const g = new Group();
  const part = (geometry: BufferGeometry, colour: number, x: number, y: number): void => {
    const mesh = new Mesh(geometry, new MeshLambertMaterial({ color: colour }));
    mesh.position.set(x, y, 0);
    g.add(mesh);
  };
  for (const s of [-1, 1]) {
    part(new CapsuleGeometry(0.075, 0.7, 4, 10), 0x33405a, s * 0.1, 0.425);
    part(new CapsuleGeometry(0.05, 0.52, 4, 8), 0xb4553c, s * 0.25, 1.1);
  }
  part(new CapsuleGeometry(0.17, 0.34, 6, 14), 0xb4553c, 0, 1.12);
  part(new SphereGeometry(0.115, 16, 12), 0xd9a98a, 0, 1.635);
  return g;
}

/** An arrow on the ground that points to +z. */
function arrow(size: number): Mesh {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute([-0.12, 0, 0, -0.12, 0, 1, 0.12, 0, 1, -0.12, 0, 0, 0.12, 0, 1, 0.12, 0, 0, -0.35, 0, 1, 0, 0, 1.6, 0.35, 0, 1].map((v) => v * size), 3));
  return new Mesh(g, new MeshBasicMaterial({ color: 0xffc400 }));
}

const flat: VehicleEnv = { groundAt: () => 0, surfaceAt: () => 'paved' };

/** The vehicle as the game shows it, and how it looks at a time, s: driving on the spot, steering, braking now and then. */
function vehicle(look: VehicleLook): { root: Group; at(time: number): void } {
  const state = look.kind === 'car' ? new Vehicle(flat) : new Bike(flat);
  state.place(0, 0, Math.PI);
  const model = look.kind === 'car' ? new CarModel(look.design) : new BikeModel(look.design);
  const at = (time: number): void => {
    state.wheelSpin = time * 3;
    state.steer = Math.sin(time * 0.8) * 0.45;
    state.braking = time % 6 > 4.5;
    if (state instanceof Bike) {
      state.roll = Math.sin(time * 0.8) * 0.3;
      (model as BikeModel).sync(state, 0);
    } else (model as CarModel).sync(state);
  };
  at(0);
  return { root: model.root, at };
}

const bytesOf = async (file: string): Promise<Uint8Array> => new Uint8Array(await (await fetch(file)).arrayBuffer());

async function show(): Promise<void> {
  const answer = await fetch('./object/object.json');
  if (answer.status === 422) throw new Error(((await answer.json()) as Finding[]).map((p) => `${p.where}: ${p.problem}\n    ${p.fix}`).join('\n'));
  if (!answer.ok) throw new Error(await answer.text());
  const object = (await answer.json()) as ObjectFile;
  const { width, length, height } = object.size;
  document.title = object.name;
  const { reality } = object;
  text.textContent = [`${object.name} · ${width} × ${length} × ${height} m`, ...(reality ? [...realityTexts(reality), ...(reality.note ? [reality.note] : [])] : [])].join('\n');

  const scene = new Scene();
  scene.background = new Color(0xa9c4dc);
  const driven = object.kind === 'vehicle' ? vehicle((await readVehicle(await bytesOf('./object/object.json'), await bytesOf('./object/model.glb'))).look) : undefined;
  const model = driven?.root ?? (await new GLTFLoader().loadAsync('./object/model.glb')).scene;
  const car = new CarModel().root;
  car.position.set(width / 2 + 2.2, 0, 0);
  // vehicles of the game look to -z
  car.rotation.y = Math.PI;
  const somebody = person();
  somebody.position.set(-width / 2 - 0.9, 0, length / 2);
  for (const root of [model, car, somebody]) {
    root.traverse((o) => {
      // (not the dark spot under a vehicle)
      o.castShadow = o.receiveShadow = !((o as Mesh).material as Material | undefined)?.transparent;
    });
    scene.add(root);
  }

  const reach = Math.max(width + 9, length + 6, height * 1.5);
  const ground = new Mesh(new CircleGeometry(reach * 40, 64).rotateX(-Math.PI / 2), new MeshLambertMaterial({ color: 0x7d8a68 }));
  ground.receiveShadow = true;
  const metres = 2 * Math.ceil(reach);
  const grid = new GridHelper(metres, metres, 0x39422f, 0x5d694b);
  grid.position.y = 0.005;
  const front = arrow(Math.max(0.3, Math.min(2, width / 4)));
  front.position.set(0, 0.01, length / 2 + 0.3);
  scene.add(ground, grid, front);

  const sun = new DirectionalLight(0xfff2dd, 2.6);
  sun.position.set(-0.5, 1, 0.8).multiplyScalar(reach * 2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 0.1, far: reach * 6 });
  scene.add(sun, new HemisphereLight(0xcfe2f5, 0x6d7355, 1.6));

  const renderer = new WebGLRenderer({ antialias: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.toneMapping = NeutralToneMapping;
  renderer.setPixelRatio(Math.min(2, devicePixelRatio));
  document.body.append(renderer.domElement);
  const camera = new PerspectiveCamera(45, 1, 0.05, reach * 60);
  // `?eye=x,y,z`: where to look from, m, for a picture
  const eye = new URLSearchParams(location.search).get('eye')?.split(',').map(Number);
  if (eye?.length === 3 && eye.every(Number.isFinite)) camera.position.fromArray(eye);
  else camera.position.set(-0.55, 0.45, 1).normalize().multiplyScalar(reach * 0.85);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target = new Vector3(0, height / 2, 0);
  controls.maxPolarAngle = Math.PI / 2 - 0.02;
  controls.maxDistance = reach * 5;
  controls.update();
  const draw = (): void => renderer.render(scene, camera);
  const fit = (): void => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    draw();
  };
  controls.addEventListener('change', draw);
  addEventListener('resize', fit);
  fit();
  const started = performance.now();
  // `?time=<s>`: the vehicle at that moment, for a picture
  const still = new URLSearchParams(location.search).get('time');
  if (still !== null) driven?.at(Number(still));
  else if (driven)
    renderer.setAnimationLoop(() => {
      driven.at((performance.now() - started) / 1000);
      draw();
    });
  draw();
  Object.assign(window, { shown: { triangles: renderer.info.render.triangles } });
}

show().catch((err: Error) => {
  text.textContent = err.message;
  Object.assign(window, { shown: { error: err.message } });
});
