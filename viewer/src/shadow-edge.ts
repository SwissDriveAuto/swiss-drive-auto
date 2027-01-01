/**
 * The soft edge of the sun's shadows.
 *
 * three.js reads the shadow map at five places in a disk, turned differently for each pixel. Close up one sees the dots,
 * and they crawl while the camera moves. As the two cascades of the sun lie side by side in one texture, its edge is
 * also twice as wide in one direction.
 *
 * Here nine places, each of them a blend of four texels, weigh 5 × 5 texels like a tent: an even edge without dots. A
 * small radius (medium quality) takes four places for 3 × 3 texels. The places and weights are those of Ignacio Castaño,
 * "Shadow Mapping Summary" (2013).
 */
import { ShaderChunk } from 'three';

/** From this radius on (`LightShadow.radius`) the edge is the wide one. */
const WIDE = 1.75;

/** The five samples of three.js in its `getShadow` (its built files have no comments). */
const THEIRS = /vec2 texelSize = vec2\( 1\.0 \) \/ shadowMapSize;[^}]*?vogelDiskSample\( 4, 5, phi \)[^}]*?\) \* 0\.2;/;

const OURS = /* glsl */ `// (viewer/src/shadow-edge.ts)
				vec2 size = vec2( textureSize( shadowMap, 0 ) );
				vec2 at = shadowCoord.xy * size;
				vec2 base = floor( at + 0.5 );
				vec2 s = at + 0.5 - base;
				base = ( base - 0.5 ) / size;
				#define vtTap( x, y ) texture( shadowMap, vec3( base + vec2( x, y ), shadowCoord.z ) )
				if ( shadowRadius > ${WIDE.toFixed(2)} ) {
					vec2 w0 = 4.0 - 3.0 * s, w2 = 1.0 + 3.0 * s;
					vec2 a = ( ( 3.0 - 2.0 * s ) / w0 - 2.0 ) / size, b = ( 3.0 + s ) / 7.0 / size, c = ( s / w2 + 2.0 ) / size;
					shadow = (
						w0.y * ( w0.x * vtTap( a.x, a.y ) + 7.0 * vtTap( b.x, a.y ) + w2.x * vtTap( c.x, a.y ) ) +
						7.0 * ( w0.x * vtTap( a.x, b.y ) + 7.0 * vtTap( b.x, b.y ) + w2.x * vtTap( c.x, b.y ) ) +
						w2.y * ( w0.x * vtTap( a.x, c.y ) + 7.0 * vtTap( b.x, c.y ) + w2.x * vtTap( c.x, c.y ) )
					) / 144.0;
				} else {
					vec2 w0 = 3.0 - 2.0 * s, w1 = 1.0 + 2.0 * s;
					vec2 a = ( ( 2.0 - s ) / w0 - 1.0 ) / size, b = ( s / w1 + 1.0 ) / size;
					shadow = ( w0.y * ( w0.x * vtTap( a.x, a.y ) + w1.x * vtTap( b.x, a.y ) ) + w1.y * ( w0.x * vtTap( a.x, b.y ) + w1.x * vtTap( b.x, b.y ) ) ) / 16.0;
				}`;

/** Puts the edge in three.js's shaders (once; before the first material is compiled). */
export function smoothShadowEdges(): void {
  ShaderChunk.shadowmap_pars_fragment = ShaderChunk.shadowmap_pars_fragment.replace(THEIRS, () => OURS);
}
