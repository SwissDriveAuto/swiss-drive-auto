import { byte, cellular, hash } from './procedural.ts';

/** Four 4 m repeats in one mipmapped texture. The bevel is baked into the
 * brightness so joints filter out naturally at driving distance. */
export function pavingData(size: number) {
  const data = new Uint8Array(size * size * 4);
  function block(u: number, v: number, nx: number, ny: number) {
    const y = v * ny,
      row = Math.floor(y);
    const x = u * nx + (row & 1) * 0.5;
    const dx = x - Math.floor(x) - 0.5,
      dy = y - row - 0.5;
    const gap = Math.min((0.5 - Math.abs(dx)) / nx, (0.5 - Math.abs(dy)) / ny);
    const tone = 0.49 + 0.33 * hash(Math.floor(x) % nx, ((row % ny) + ny) % ny, 55);
    return byte(0.13 + Math.min(1, gap * 300) * (tone - 0.13 + (0.5 - Math.min(1, gap * 100)) * (dx + dy) * 0.34));
  }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size,
        v = (y + 0.5) / size;
      const c = cellular(u, v, 23, 91);
      const bevel = Math.min(1, Math.max(0, Math.min(0.79 - c.f1, c.f2 - c.f1 - 0.015) * 7));
      const i = 4 * (y * size + x);
      data[i] = byte(0.18 + bevel * (0.42 + 0.38 * c.id - 0.39 * c.f1));
      data[i + 1] = block(u, v, 18, 30);
      // Circular courses meeting at cusps every 2 m.
      const across = ((u * 2) % 1) - 0.5;
      const rise = 0.5 * (0.62 - Math.sqrt(0.62 * 0.62 - across * across));
      data[i + 2] = block(u, v + rise, 24, 32);
      data[i + 3] = block(u, v, 5, 8);
    }
  return data;
}

export const pavingShader = /* glsl */ `
#ifdef ROAD_DESIGN
  if(vtStyle.z>0.5){
    float id=floor(vtStyle.z+0.5)-1.0;
    float kind=mod(id,8.0);
    float lines=floor(id/8.0);
    float s=vtStyle.w;
    float wheel=abs(au-(hw>2.6?hw*0.5:0.0));
    float tracks=1.0-smoothstep(.08,.47,abs(wheel-.8+.13*(mid-.5)));
    float loose=smoothstep(hw*.58,hw,au);
    float grit=mix(fine.r,fine2.r,.4)-.5;
    if(kind<1.5){
      float repair=smoothstep(.42,.64,mix(mid,macro,.4)+.16*(fine.a-.5));
      col=kind<.5 ? vec3(.061,.068,.077)*(.94+.13*mid) :
        mix(vec3(.214,.202,.181),vec3(.091,.096,.10),repair);
      col*=1.0+1.95*grit+.24*(fine2.g-.5)+(.5-tracks)*(kind<.5?.10:.29);
    }else if(kind<2.5){
      col=vec3(.34,.211,.107)*(.66+.43*fine.b+.32*mid-.16*tracks);
    }else if(kind<3.5){
      float chips=texture2D(vtRoadTex,wp*.42).g;
      col=vec3(.36,.347,.31)*(.92+(chips-.5)*1.7+.36*loose-.31*tracks+.20*(mid-.5));
    }else{
      vec4 stone=texture2D(vtPaving,vec2(u,s)*.25);
      float relief=kind<4.5?stone.r:kind<5.5?stone.g:kind<6.5?stone.b:stone.a;
      vec3 base=kind<4.5?vec3(.46,.36,.273):kind<5.5?vec3(.38,.397,.42):kind<6.5?vec3(.50,.455,.384):vec3(.675,.616,.527);
      col=base*relief*(.92+.16*mid+grit);
    }
    float edge=max(0.0,hw-.25);
    float paint=0.0;
    if(lines==1.0||lines==2.0)paint=vtLine(u,0.0,.12)*vtDash(s,9.0,3.0);
    if(lines==3.0)paint=vtLine(u,0.0,.15);
    if(lines>=2.0)paint=max(paint,vtLine(au,edge,.15));
    if(lines>=5.0)paint=max(paint,vtLine(au,lines==6.0?edge/3.0:0.0,.15)*vtDash(s,18.0,6.0));
    col=mix(col,vec3(.74,.74,.71),paint*clamp(.86+grit,.5,1.0));
  }
#endif
`;
