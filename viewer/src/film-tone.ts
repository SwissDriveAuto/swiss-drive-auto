/**
 * The tone mapping of medium and high quality: how light becomes a colour on the screen.
 *
 * three.js's neutral curve is made for product pictures. It takes a part of the smallest channel away from dark
 * colours, so grey asphalt in the shade of a blue or violet sky turned navy. This one is a film curve (the fit of the
 * ACES curve by Krzysztof Narkowicz): deep but not crushed shades, and lights that roll off softly. In the shades the
 * curve works on the brightness alone, so grey stays grey; towards the lights it works on each channel, so what the sun
 * hits hard goes towards white, as on film. A little more saturation makes up for what the curve takes.
 *
 * It takes the place of three.js's empty `CustomToneMapping`, so every built-in material has it without a pass of its own.
 */
import { CustomToneMapping, ShaderChunk, type ToneMapping } from 'three';

/** Exposure before the curve, and the saturation after it. */
const EXPOSURE = 0.76;
const SATURATION = 1.16;

const EMPTY = 'vec3 CustomToneMapping( vec3 color ) { return color; }';

const FILM_GLSL = /* glsl */ `
vec3 CustomToneMapping( vec3 color ) {
  color *= toneMappingExposure * ${EXPOSURE.toFixed(3)};
  float l = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
  vec4 v = vec4( color, l );
  v = ( v * ( 2.51 * v + 0.03 ) ) / ( v * ( 2.43 * v + 0.59 ) + 0.14 );
  color = mix( color * ( v.a / max( l, 1e-4 ) ), v.rgb, smoothstep( 0.04, 0.55, l ) );
  return clamp( mix( vec3( dot( color, vec3( 0.2126, 0.7152, 0.0722 ) ) ), color, ${SATURATION.toFixed(3)} ), 0.0, 1.0 );
}`;

/** Puts the curve in three.js's shaders (once; before the first material is compiled) and returns the constant that turns it on. */
export function filmToneMapping(): ToneMapping {
  ShaderChunk.tonemapping_pars_fragment = ShaderChunk.tonemapping_pars_fragment.replace(EMPTY, FILM_GLSL);
  return CustomToneMapping;
}

/** The same curve for a colour in linear light (tests, and colours that no material draws). */
export function filmTone([r, g, b]: readonly [number, number, number]): [number, number, number] {
  const luma = (c: readonly number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  const fit = (x: number) => (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14);
  const c = [r, g, b].map((v) => v * EXPOSURE);
  const l = luma(c);
  const s = Math.min(1, Math.max(0, (l - 0.04) / 0.51));
  const t = s * s * (3 - 2 * s);
  const mixed = c.map((v) => ((v * fit(l)) / Math.max(l, 1e-4)) * (1 - t) + fit(v) * t);
  const grey = luma(mixed);
  return mixed.map((v) => Math.min(1, Math.max(0, grey + (v - grey) * SATURATION))) as [number, number, number];
}
