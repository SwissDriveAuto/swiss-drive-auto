/**
 * The walls of airports (tools/map/airport-style.ts) in the shader of the facades (facade-material.ts): terminals with
 * long rows of glass between bands of metal, hangars of metal with their doors, the glass cabin of a control tower, and
 * boarding bridges. All of it is counted down from the top edge of the wall: the lowest point of a building is
 * metres under the ground.
 */
import { BRIDGE_STEP, lookCode, TOWER_STEP } from '../../tools/map/airport-style.ts';

const f = (v: number): string => (Number.isInteger(v) ? `${v}.0` : `${v}`);

/**
 * `vtAirport(look, more, seed, p, L, top, eave, pw, eye, tex, col, glass, room, far)`: `p` is the place along the wall and
 * above the building's base, `top` the top edge there, `eave` the height of its level ends, `eye` how far a point moves per metre of depth. Writes the
 * colour, the share of glass, the light of the rooms by night and the colour from afar.
 */
export const AIRPORT_GLSL = /* glsl */ `
void vtAirport(int look, float more, float seed, vec2 p, float L, float top, float eave, float pw, vec2 eye, vec4 tex, inout vec3 col, inout float glass, inout vec3 room, inout vec3 far) {
  float down = top - p.y;
  // (under a sloped roof the rows and the doors stay level)
  float level = eave - p.y;
  float tone = vtHash(vec2(seed, 7.7));
  vec3 metal = mix(vec3(0.42, 0.44, 0.46), vec3(0.56, 0.57, 0.57), tone);
  vec3 pane = vec3(0.035, 0.05, 0.058);
  glass = 0.0;
  room = vec3(0.0);
  float ends = vtBox(p.x, 0.35, L - 0.35, pw);
  if (look == ${lookCode('terminal')}) {
    // a parapet, then storeys: a row of glass and a band of metal under it
    float storey = 3.9 + 0.2 * mod(seed, 4.0);
    float y = (level - 1.0) / storey;
    float at = fract(y) * storey;
    float high = storey - 1.0;
    float row = vtBox(down, 1.0, 400.0, pw) * vtBox(at, 0.0, high, pw) * ends;
    float mullion = vtBox(abs(fract(p.x / 1.5 + 0.5) - 0.5) * 1.5, -1.0, 0.035, pw);
    float column = vtBox(abs(fract(p.x / 9.0 + 0.5) - 0.5) * 9.0, -1.0, 0.16, pw);
    float rail = vtBox(abs(at - high * 0.3), -1.0, 0.03, pw);
    float bars = max(column, max(mullion, rail) * 0.8);
    // cassettes of metal, 3 m long, with a groove under the roof and at the foot of the parapet
    vec3 wall = metal * (0.96 + 0.08 * tex.a) * (1.0 - 0.3 * vtBox(abs(fract(p.x / 3.0 + 0.5) - 0.5) * 3.0, -1.0, 0.012, pw));
    wall *= 1.0 - 0.45 * vtBox(down, 0.18, 0.26, pw) - 0.3 * step(1.0, down) * vtBox(at, high, high + 0.1, pw);
    // behind the glass: the lit ceiling of the halls, their floor in the dark
    float deep = at + 1.2 * eye.y;
    float bay = vtHash(vec2(floor(p.x / 9.0) + seed, floor(y)));
    vec3 hall = pane + vec3(0.05, 0.055, 0.055) * smoothstep(1.4, 0.0, deep) * (0.5 + bay);
    // the parapet throws its shade on the first metre
    hall *= mix(0.55, 1.0, smoothstep(0.0, 0.35, min(at, down - 1.0)));
    col = mix(wall, mix(hall, metal * 0.75, bars), row);
    glass = row * (1.0 - bars);
    room = vtRoomColour(0.45 + 0.4 * bay) * (row * (1.0 - bars) * (bay < 0.12 ? 0.08 : 0.34) * (1.0 - 0.5 * at / high));
    // the rows are seen from much farther away than their bars
    vec3 rows = mix(metal, pane * 1.8, row * 0.88);
    vec3 mean = mix(metal, pane * 1.8, 0.88 * high / storey * ends);
    far = mix(rows, mean, smoothstep(0.6, 1.8, pw));
  } else if (look == ${lookCode('hangar')}) {
    vec3 skin = mix(metal, vec3(0.30, 0.37, 0.44), step(0.72, tone));
    float rib = 0.95 + 0.05 * sin(p.x * 20.94) * (1.0 - smoothstep(0.05, 0.15, pw));
    col = skin * rib * (0.95 + 0.1 * tex.a) * (1.0 - 0.25 * vtBox(down, 0.25, 0.33, pw));
    far = skin;
    if (more > 0.5) {
      // sliding leaves over the whole wall under a beam, with a row of windows
      float w = max(L - 2.0, 1.0) / max(1.0, floor((L - 2.0) / 7.0 + 0.5));
      float head = clamp(eave * 0.12, 1.2, 2.4);
      float inDoor = vtBox(p.x, 1.0, L - 1.0, pw) * vtBox(level, head, 200.0, pw);
      float leafAt = (p.x - 1.0) / w;
      float leaf = floor(leafAt);
      float edge = (0.5 - abs(fract(leafAt) - 0.5)) * w;
      vec3 door = mix(vec3(0.60, 0.61, 0.61), skin, 0.25) * (0.93 + 0.1 * mod(leaf, 2.0));
      door *= 1.0 - 0.16 * vtBox(abs(fract(level / 1.2) - 0.5) * 1.2, 0.56, 1.0, pw);
      door *= 1.0 - 0.75 * vtBox(edge, -1.0, 0.07, pw);
      // the beam's shade, and the windows about 5 m above the ground
      door *= mix(0.6, 1.0, smoothstep(head, head + 0.9, level));
      float win = vtBox(p.y, 7.6, 8.9, pw) * step(9.6 + head, eave) * vtBox(edge, 0.6, 20.0, pw);
      float bar = vtBox(abs(fract((edge - 0.6) / 1.4 + 0.5) - 0.5) * 1.4, -1.0, 0.05, pw);
      door = mix(door, mix(pane, skin * 0.6, bar), win);
      glass = win * (1.0 - bar) * inDoor;
      room = vtRoomColour(0.5) * (glass * (vtHash(vec2(leaf + seed, 3.3)) < 0.5 ? 0.45 : 0.05));
      col = mix(col, door, inDoor);
      col *= 1.0 - 0.45 * vtBox(level, head - 0.2, head, pw) * step(1.0, p.x) * step(p.x, L - 1.0);
      far = mix(skin, mix(vec3(0.60, 0.61, 0.61), skin, 0.25), 0.9 * inDoor);
    } else {
      // a band of light panels high in the other walls
      float light = vtBox(level, 1.3, 2.5, pw) * vtBox(p.x, 2.0, L - 2.0, pw) * step(12.0, L) * step(7.0, eave);
      float bar = vtBox(abs(fract(p.x / 2.0 + 0.5) - 0.5) * 2.0, -1.0, 0.04, pw);
      col = mix(col, vec3(0.24, 0.27, 0.28) * (1.0 - 0.4 * bar), light);
      glass = 0.3 * light * (1.0 - bar);
      room = vtRoomColour(0.5) * (0.22 * light * (1.0 - bar));
    }
  } else if (look == ${lookCode('tower')}) {
    vec3 concrete = vec3(0.44, 0.44, 0.42) * (0.88 + 0.12 * tex.g + 0.1 * tex.a);
    col = concrete * (1.0 - 0.25 * vtBox(abs(fract(p.y / 3.0) - 0.5) * 3.0, 1.485, 2.0, pw));
    far = vec3(0.42, 0.42, 0.40);
    float high = more * ${f(TOWER_STEP)};
    if (high > 0.0) {
      // the cabin: glass all round between two rims, with thin posts
      float band = vtBox(down, 0.45, high - 0.7, pw);
      float post = vtBox(min(p.x, L - p.x), -1.0, 0.07, pw);
      vec3 inner = mix(vec3(0.02, 0.045, 0.05), vec3(0.10, 0.12, 0.12), smoothstep(1.2, 0.3, down + eye.y));
      col = mix(vec3(0.60, 0.61, 0.61), mix(inner, vec3(0.12), post), band);
      glass = band * (1.0 - post);
      room = vtRoomColour(0.1) * (0.05 * glass);
      far = mix(vec3(0.60, 0.61, 0.61), vec3(0.03, 0.06, 0.065), vtBox(down, 0.45, high - 0.7, min(pw, 3.0)));
    }
  } else {
    // a corridor of metal with a row of windows; under it the dark of the open space, with posts
    float over = p.y - more * ${f(BRIDGE_STEP)};
    float row = vtBox(over, 1.05, 2.05, pw) * ends;
    float bar = vtBox(abs(fract(p.x / 1.6 + 0.5) - 0.5) * 1.6, -1.0, 0.09, pw);
    vec3 skin = mix(vec3(0.58, 0.59, 0.59), vec3(0.40, 0.43, 0.46), step(0.6, tone));
    vec3 side = skin * (0.96 + 0.04 * sin(p.x * 31.4) * (1.0 - smoothstep(0.03, 0.1, pw))) * (1.0 - 0.3 * vtBox(over, 0.22, 0.3, pw));
    side = mix(side, mix(pane, skin * 0.8, bar), row);
    float post = vtBox(min(abs(p.x - 0.9), abs(L - 0.9 - p.x)), -1.0, 0.2, pw);
    vec3 under = mix(vec3(0.05, 0.05, 0.052), vec3(0.10, 0.10, 0.098), smoothstep(0.0, -5.0, over));
    under = mix(under, vec3(0.34, 0.35, 0.35) * mix(0.5, 1.0, smoothstep(0.0, -1.5, over)), post);
    float isUnder = vtBox(over, -200.0, 0.0, pw);
    col = mix(side, under, isUnder);
    glass = row * (1.0 - bar) * (1.0 - isUnder);
    room = vtRoomColour(0.5) * (0.4 * glass);
    far = mix(skin * 0.85, vec3(0.07), isUnder);
  }
}
`;
