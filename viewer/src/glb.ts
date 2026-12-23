/**
 * Small edits of binary glTF (GLB) files before they are parsed.
 */

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a;

/**
 * The JSON of a GLB that is exactly one JSON chunk and at most one more after it, as `GLTFLoader` reads it: a file
 * whose header or chunks say something else throws, so a check of this JSON holds for what the loader uses.
 */
export function glbJson(glb: ArrayBuffer): unknown {
  const dv = new DataView(glb);
  if (glb.byteLength < 20 || dv.getUint32(0, true) !== GLB_MAGIC || dv.getUint32(4, true) !== 2 || dv.getUint32(8, true) !== glb.byteLength || dv.getUint32(16, true) !== CHUNK_JSON) throw new Error('not a binary glTF file');
  const jsonLength = dv.getUint32(12, true);
  const next = 20 + jsonLength;
  if (next !== glb.byteLength && (dv.getUint32(next + 4, true) === CHUNK_JSON || next + 8 + dv.getUint32(next, true) !== glb.byteLength)) throw new Error('not a binary glTF file');
  return JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, jsonLength)));
}

/**
 * The GLB without its images: `images`, `textures` and `samplers` removed and
 * no material refers to a texture any more, so the loader neither decodes nor
 * uploads them (the image bytes stay in the binary chunk, unused). Used for
 * terrain tiles in the game look, which does not show the aerial image.
 * Returns the input unchanged when it has no images.
 */
export function stripGlbImages(glb: ArrayBuffer): ArrayBuffer {
  const dv = new DataView(glb);
  if (glb.byteLength < 20 || dv.getUint32(0, true) !== GLB_MAGIC || dv.getUint32(16, true) !== CHUNK_JSON) throw new Error('not a binary glTF file');
  const jsonLength = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(glb, 20, jsonLength))) as {
    images?: unknown[];
    textures?: unknown[];
    samplers?: unknown[];
    materials?: { pbrMetallicRoughness?: Record<string, unknown>; emissiveTexture?: unknown; normalTexture?: unknown; occlusionTexture?: unknown }[];
  };
  if (!json.images?.length) return glb;
  delete json.images;
  delete json.textures;
  delete json.samplers;
  for (const m of json.materials ?? []) {
    if (m.pbrMetallicRoughness) {
      delete m.pbrMetallicRoughness.baseColorTexture;
      delete m.pbrMetallicRoughness.metallicRoughnessTexture;
    }
    delete m.emissiveTexture;
    delete m.normalTexture;
    delete m.occlusionTexture;
  }
  let text = JSON.stringify(json);
  // the JSON chunk is padded with spaces to 4 bytes
  while (new TextEncoder().encode(text).byteLength % 4) text += ' ';
  const bytes = new TextEncoder().encode(text);
  const rest = new Uint8Array(glb, 20 + jsonLength);
  const out = new Uint8Array(20 + bytes.byteLength + rest.byteLength);
  const ov = new DataView(out.buffer);
  ov.setUint32(0, GLB_MAGIC, true);
  ov.setUint32(4, dv.getUint32(4, true), true);
  ov.setUint32(8, out.byteLength, true);
  ov.setUint32(12, bytes.byteLength, true);
  ov.setUint32(16, CHUNK_JSON, true);
  out.set(bytes, 20);
  out.set(rest, 20 + bytes.byteLength);
  return out.buffer;
}
