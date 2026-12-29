/**
 * A landmark from its two files (docs/make-an-object.md): checked by the object kit, read, and made of the game's own
 * materials. Loaded only when a landmark is near (landmark-layer.ts). `readModel` reads the extra objects of a host too
 * (extra-object-file.ts).
 */
import { Group, Mesh, MeshLambertMaterial, type BufferGeometry, type MeshStandardMaterial } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { checkFiles, LICENCE_TXT, MODEL_GLB, OBJECT_JSON, type ObjectFile, type ObjectPlace } from '../../tools/object/check.ts';
import { bake } from './model-bake.ts';

/** Checks the two files and reads them: one mesh for each material, in the frame of the model. Throws with the first problem. */
export async function readLandmark(json: Uint8Array, glb: Uint8Array): Promise<{ object: ObjectFile; place: ObjectPlace; root: Group }> {
  // (the text of a licence is a matter of whoever passes the model on)
  const { problems, object } = checkFiles(new Map([[OBJECT_JSON, json], [MODEL_GLB, glb], [LICENCE_TXT, new Uint8Array()]]));
  const problem = problems[0];
  if (problem) throw new Error(`${problem.where}: ${problem.problem}`);
  // (nothing says beside a landmark that it is not real, and it stands before every extra object)
  if (object?.reality && object.reality.outside !== 'real') throw new Error(`it is a ${object.reality.outside} building, and a landmark is a real one: give it as an extra object`);
  const place = object?.place;
  if (object?.kind !== 'landmark' || place?.map !== 'lv95') throw new Error('it is not a landmark with a place in Switzerland');
  return { object, place, root: await readModel(glb) };
}

/** Reads a checked model: one mesh for each material, in the frame of the model. */
export async function readModel(glb: Uint8Array): Promise<Group> {
  // (a copy that is exactly the file: the bytes may be a part of a larger buffer)
  const { scene } = await new GLTFLoader().parseAsync(glb.slice().buffer, '');
  scene.updateMatrixWorld(true);
  const byMaterial = new Map<MeshStandardMaterial, BufferGeometry[]>();
  scene.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const material = mesh.material as MeshStandardMaterial;
    byMaterial.set(material, [...(byMaterial.get(material) ?? []), bake(mesh.geometry, mesh.matrixWorld, !!(material.map ?? material.emissiveMap), material.vertexColors)]);
  });
  const root = new Group();
  for (const [m, parts] of byMaterial) {
    const geometry = parts.length > 1 ? mergeGeometries(parts) : parts[0]!;
    // (what shines does so by night: Graphics.glowAtNight)
    // walls and roofs are dull: the cheapest material that takes light, as the plain buildings have
    const material = new MeshLambertMaterial({ name: m.name, color: m.color, map: m.map, side: m.side, transparent: m.transparent, opacity: m.opacity, alphaTest: m.alphaTest, vertexColors: m.vertexColors, emissive: m.emissive, emissiveMap: m.emissiveMap });
    material.userData.sheltered = m.userData.sheltered === true;
    root.add(new Mesh(geometry, material));
  }
  return root;
}
