/**
 * The sky as window panes and car paint mirror it: the photographed sky
 * (sky-photo.ts), or the gradient of the sky dome and its clouds (where the
 * material has lighting.ts's cloud uniforms), and a dark skyline of roofs and
 * trees along the horizon. No extra pass: a few instructions in the shader of
 * what reflects.
 */
import { Vector3, type Material } from 'three';
import { LIGHT_LOOKS } from './light-looks.ts';
import { SKY_PHOTO_GLSL, skyPhotoUniforms } from './sky-photo.ts';

/**
 * The colours of the mirrored sky (linear), a sunny day's at first. Each
 * `Graphics` has its own set, changes it with the light look, and gives it to
 * every material it adopts, so two games on a page mirror their own skies.
 */
export const skyMirrorUniforms = () => ({
  vtMirrorLow: { value: new Vector3(...LIGHT_LOOKS.sunny.mirror.low) },
  vtMirrorHigh: { value: new Vector3(...LIGHT_LOOKS.sunny.mirror.high) },
  vtMirrorCloud: { value: new Vector3(...LIGHT_LOOKS.sunny.mirror.cloud) },
  vtMirrorLand: { value: new Vector3(...LIGHT_LOOKS.sunny.mirror.land) },
  ...skyPhotoUniforms(),
});

/** `vtSkyMirror(r, p)`: linear colour seen from `p` along the world direction `r`; `vtSkySoft(r)`: the same blurred, for what is not smooth. Put it after `#include <common>`. */
export const SKY_MIRROR_GLSL = /* glsl */ `${SKY_PHOTO_GLSL}
uniform vec3 vtMirrorLow;
uniform vec3 vtMirrorHigh;
uniform vec3 vtMirrorCloud;
uniform vec3 vtMirrorLand;
vec3 vtSkySoft(vec3 r) {
  vec3 sky = mix(vtMirrorLow, vtMirrorHigh, smoothstep(0.1, 0.95, r.y));
  return mix(vec3(0.11, 0.108, 0.1) * vtMirrorLand, sky, smoothstep(-0.3, 0.35, r.y));
}
vec3 vtSkyMirror(vec3 r, vec3 p) {
  vec3 sky = mix(vtMirrorLow, vtMirrorHigh, smoothstep(0.0, 0.7, r.y));
  if (vtSkyPhotoOn > 0.0) {
    // (display colours, made light again)
    vec3 seen = texture2D(vtSkyPhoto, vtSkyPlace(r), 1.0).rgb;
    sky = mix(sky, 1.25 * seen * seen * (0.25 + 0.75 * seen), smoothstep(0.0, 0.12, r.y));
  }
#ifdef VT_CLOUDS
  else if (r.y > 0.03) sky = mix(sky, vtMirrorCloud, 0.9 * vtCloudCover(p.xz + r.xz / r.y * 1900.0) * smoothstep(0.03, 0.2, r.y));
#endif
  // what stands across the street: roofs and crowns of different heights, by the compass bearing
  float b = atan(r.z, r.x) * 9.0 + (p.x + p.z) * 0.02;
  float line = 0.1 + 0.05 * sin(b) + 0.035 * sin(b * 2.7 + 1.3) + 0.02 * sin(b * 7.1);
  vec3 town = mix(vec3(0.16, 0.15, 0.13), vec3(0.06, 0.08, 0.045), 0.5 + 0.5 * sin(b * 1.7 + 0.6)) * vtMirrorLand;
  sky = mix(town, sky, smoothstep(line - 0.02, line + 0.02, r.y));
  return mix(vec3(0.11, 0.108, 0.1) * vtMirrorLand, sky, smoothstep(-0.06, 0.0, r.y));
}`;

/**
 * Lets a Phong material mirror the sky like a coat of clear varnish: a little
 * face on, much at grazing angles. Call it before `Graphics` adopts the
 * material, which then mirrors that game's sky (and its clouds, where it has
 * them); without, it mirrors a sunny day. `share`: how much each point
 * mirrors, 0 … 1, in GLSL.
 */
export function mirrorSky(material: Material, faceOn: number, strength: number, share = '1.0'): void {
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    Object.assign(shader.uniforms, skyMirrorUniforms());
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>${SKY_MIRROR_GLSL}`).replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
  {
    vec3 vtTo = normalize(vViewPosition);
    vec3 vtRay = (vec4(reflect(-vtTo, normal), 0.0) * viewMatrix).xyz;
    float vtFresnel = ${faceOn.toFixed(3)} + ${(1 - faceOn).toFixed(3)} * pow(1.0 - clamp(dot(vtTo, normal), 0.0, 1.0), 4.0);
    totalEmissiveRadiance += vtSkyMirror(vtRay, cameraPosition) * (vtFresnel * ${strength.toFixed(3)} * ${share});
  }`,
    );
  };
  const key = material.customProgramCacheKey;
  material.customProgramCacheKey = () => `${key.call(material)}|vt-mirror-${faceOn}-${strength}-${share}`;
}
