/**
 * Rooms behind the windows, for the walls of facade-material.ts: what one sees through a pane from close by, without any
 * geometry. The ray from the eye goes on behind the pane until it meets the back wall, a side, the ceiling or the floor, so
 * the room turns as one walks past it. Each has a paint of its own, a door or a cupboard and a picture; a shop has shelves
 * with goods and rows of lights. By day the light comes in through the window, and the sun as far as it reaches; by night
 * the lamp under the ceiling shines in the rooms that have light (town-lights.ts).
 */

/** How deep a room and a shop are, m. */
const DEEP = { room: '3.6', shop: '5.5' } as const;

/**
 * `vtInside`: the colour behind a pane by day, and in `lit` how the lamp lights the same place by night. `p`: where the ray
 * goes through the pane, from the middle of the window and from its sill; `k`, `sun`: how far a point moves along and up the
 * wall per metre of depth, seen from the eye and from the sun; `room`: half its width, its floor and its ceiling over the
 * sill, and a random number; `open`: half the width and the height of the window, how much the sun shines on the wall, and
 * how far it is to the next window of the same room;
 * `px`: the metres a pixel covers at the pane, `away`: the distance to it, straight out from the wall. Needs `vtBox` and `vtHash`.
 */
export const ROOM_GLSL = /* glsl */ `
vec3 vtInside(vec2 p, vec2 k, vec2 sun, vec4 room, vec4 open, bool shop, vec2 px, float away, out vec3 lit) {
  float half0 = room.x, low = room.y, high = room.z, h = room.w;
  float deep = shop ? ${DEEP.shop} : ${DEEP.room};
  // some shops are a café: tables and pictures instead of shelves
  bool shelves = shop && fract(h * 3.7) < 0.7;
  float tx = (k.x > 0.0 ? p.x + half0 : half0 - p.x) / max(abs(k.x), 1e-4);
  float ty = (k.y > 0.0 ? p.y - low : high - p.y) / max(abs(k.y), 1e-4);
  float t = min(deep, min(tx, ty));
  // a table, or the counter of a shop: the ray meets its front, or from above its top
  float tall = shelves ? 0.95 : 0.74, reach = shop ? shelves ? 0.95 : 0.5 : half0 * (0.35 + 0.35 * fract(h * 13.3)), front = shop ? 1.4 : 1.3;
  float over = k.y > 1e-4 ? (p.y - low - tall) / k.y : 99.0;
  bool below = p.y - low - front * k.y < tall;
  float tt = below ? front : over;
  // (in a shop one stands beside the other)
  float beyond = p.x - tt * k.x - (shop ? 0.0 : reach * (fract(h * 9.1) - 0.5));
  if (shop) beyond -= 2.7 * floor(beyond / 2.7 + 0.5);
  bool table = tt < t && tt < front + 0.8 && abs(beyond) < reach && (shop || h > 0.35);
  if (table) t = tt;
  vec2 at = p - t * k;
  bool back = !table && deep <= min(tx, ty);
  bool level = !back && !table && ty < tx;
  float y = at.y - low;
  // along the wall that the ray meets, and what a pixel covers of it
  float a = back ? at.x : t - 0.5 * deep;
  vec2 w = px * (1.0 + t / away);
  if (!back) w.x /= max(abs(k.x), 0.1);
  vec3 paint = mix(vec3(0.72, 0.66, 0.56), 0.6 + 0.2 * cos(6.2832 * (h * 7.0 + vec3(0.0, 0.3, 0.6))), 0.5);
  vec3 c = paint;
  vec3 wood = mix(vec3(0.33, 0.20, 0.11), vec3(0.70, 0.68, 0.64), step(0.55, fract(h * 41.3)));
  if (table) c = wood * (below ? 0.6 : 1.0);
  else if (level) {
    // boards in a room, large tiles in a shop
    float joint = shop ? max(vtBox(abs(fract(at.x / 0.6) - 0.5), 0.485, 1.0, w.x / 0.6), vtBox(abs(fract(t / 0.6) - 0.5), 0.485, 1.0, w.x / 0.6)) : 0.0;
    c = k.y > 0.0 ? shop ? vec3(0.50, 0.48, 0.45) * (1.0 - 0.35 * joint) : vec3(0.26, 0.17, 0.10) : vec3(0.80, 0.79, 0.76);
  }
  else if (shelves) {
    // shelves as high as one reaches; what stands on them differs from shop to shop, in size and in how colourful it is
    float wide = 0.14 + 0.3 * fract(h * 5.3), rise = 0.34 + 0.16 * fract(h * 3.1);
    float n = vtHash(floor(vec2(a / wide, y / rise)) + h * 57.0);
    float fill = vtBox(fract(y / rise), 0.08, 0.4 + 0.45 * fract(n * 7.0), w.y / rise) * vtBox(fract(a / wide), 0.05, 0.9 + 0.1 * fract(n * 11.0), w.x / wide);
    vec3 goods = mix(vec3(0.56, 0.5, 0.42) * (0.45 + 0.9 * fract(n * 23.0)), 0.45 + 0.35 * cos(6.2832 * (n * 3.0 + vec3(0.0, 0.35, 0.7))), 0.12 + 0.35 * fract(h * 17.0));
    goods = mix(vec3(0.17, 0.15, 0.13), goods, fill);
    c = mix(paint, mix(goods, vec3(0.33, 0.3, 0.26), smoothstep(0.08, 0.25, max(w.x, w.y))), vtBox(y, 0.1, 5.0 * rise, w.y));
  } else {
    float q = fract(h * 29.7);
    // (along the long wall of a café again and again)
    if (shop) a -= 3.4 * floor(a / 3.4 + 0.5);
    float from = (q - 0.5) * (shop ? 1.4 : back ? 2.0 * half0 - 1.0 : deep - 1.0);
    c = mix(c, wood, vtBox(a - from, -0.45, 0.45, w.x) * vtBox(y, 0.0, 2.0, w.y));
    float beside = from + (q > 0.5 ? -1.0 : 1.0);
    c = mix(c, 0.35 + 0.3 * cos(6.2832 * (h * 13.0 + vec3(0.1, 0.4, 0.6))), vtBox(a - beside, -0.28, 0.28, w.x) * vtBox(y, 1.35, 1.8, w.y));
  }
  // darker towards the edges of the room: the second smallest of the distances to its walls (the smallest is that to its own)
  float d1 = half0 - abs(at.x), d2 = min(high - at.y, y), d3 = deep - t;
  if (!table) c *= 0.68 + 0.32 * smoothstep(0.0, 0.5, max(min(d1, d2), min(max(d1, d2), d3)));
  // the light of the window grows weaker with the depth; the sun comes in as far as the opening lets it
  vec2 s = at + t * sun;
  s.x -= open.w * floor(s.x / open.w + 0.5);
  float sunny = open.z * vtBox(s.x, -open.x, open.x, 0.04) * vtBox(s.y, 0.0, open.y, 0.04);
  vec3 day = c * (0.28 / (1.0 + 0.4 * t * t) + 0.5 * sunny + (shop ? 0.13 : 0.0));
  if (shop) {
    lit = c * 1.25;
    if (level && k.y < 0.0) {
      float tube = vtBox(abs(fract(t / 1.5) - 0.5) * 1.5, -1.0, 0.08, w.x) * vtBox(abs(at.x), -1.0, half0 - 0.5, px.x);
      lit += 1.6 * tube;
      day += 0.5 * tube;
    }
  } else {
    // a lamp hangs under the middle of the ceiling
    vec3 d = vec3(at.x, at.y - high + 0.4, t - 0.45 * deep);
    lit = c * (0.45 + 2.0 / (0.7 + dot(d, d)));
    vec2 l = p - 0.45 * deep * k - vec2(0.0, high - 0.4);
    float bulb = t > 0.45 * deep ? clamp(0.5 - (length(l) - 0.16) / (px.y * (1.0 + 0.45 * deep / away)), 0.0, 1.0) : 0.0;
    lit = mix(lit, vec3(2.4), bulb);
    day = mix(day, vec3(0.16, 0.15, 0.13), bulb);
  }
  return day;
}`;
