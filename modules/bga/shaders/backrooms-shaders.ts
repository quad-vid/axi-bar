// GLSL of the Backrooms collection (GL backend). Like every scene, each writes (luminance, accent, cyan) and the
// post pass grades it through the collection's palette (mono-yellow ochre, see `BACKROOMS_PALETTE`).
//
//   rooms    Level 0: endless rooms of yellow wallpaper, damp carpet and a drop ceiling of fluorescent panels,
//            walked through handheld
import { HEADER as BASE } from './shaders';

/** The shared header plus the camera pull-back of the collection's flat shots. */
const HEADER = `${BASE}
float pullback() { return exp(.05 * uShotT * uPace); }
`;

/**
 * Level 0. A grid of 4 m cells; each cell edge may carry a wall (with a doorway, or cut short) and each corner a
 * pillar, all from hashes, so the rooms never end and never repeat. The camera's column always has a doorway
 * where it walks. The ceiling is 0.6 m tiles with a fluorescent panel every other tile; one panel flickers on the
 * hats, the hum (bass) lifts them all a little. Walls carry the chevron wallpaper and a baseboard. Variants are
 * camera moves: 0 walking forward handheld, 1 standing and panning, 2 low over the carpet, 3 walking and looking
 * up at the panels.
 */
export const ROOMS = `${HEADER}
float t;
const float C = 4.;
const float CEIL = 2.6;
// 0 floor, 1 wall, 2 ceiling, 3 pillar.
float matId;
float edgeHash(vec2 e, float axis) { return hash21(e * vec2(1.37, 2.11) + axis * 17.3 + floor(uSeed * 5.) * 3.1); }
// A wall along one cell edge, in the edge's own frame: u along it (0..C), v across it.
float wallSeg(float u, float v, float y, vec2 e, float axis, bool path) {
  float h = edgeHash(e, axis);
  if (!path && h < .45) return 1e3;
  float d = sdBox2(vec2(u - C * .5, v), vec2(C * .5, .08));
  // Cut short: some walls stop part way.
  float h2 = hash21(e + axis * 5.7 + 9.1);
  if (!path && h2 < .3) d = max(d, u - C * (.35 + .5 * h2) );
  // A doorway: on the camera's path always at the middle, elsewhere at a hashed place.
  float at = path ? C * .5 : C * (.25 + .5 * hash21(e + axis * 3.3));
  float w = path ? .75 : .6;
  // Doorways stop at 2.1 m: the wall closes above them.
  if (path || h2 > .55) d = max(d, -max(abs(u - at) - w, y - 2.1));
  return d;
}
float map(vec3 p) {
  float d = p.y;
  matId = 0.;
  float c = CEIL - p.y;
  if (c < d) { d = c; matId = 2.; }
  vec2 cell = floor(p.xz / C);
  vec2 q = p.xz - cell * C;
  float wall = 1e3;
  // Walls spanning x (constant z): the camera walks along z in column 0, so those always have its doorway.
  bool col = cell.x == 0.;
  float w;
  w = wallSeg(q.x, q.y, p.y, cell, 0., col); wall = min(wall, w);
  w = wallSeg(q.x, q.y - C, p.y, cell + vec2(0., 1.), 0., col); wall = min(wall, w);
  // Walls spanning z (constant x): never along the camera's own column lines.
  if (!col && cell.x != 1.) { w = wallSeg(q.y, q.x, p.y, cell, 1., false); wall = min(wall, w); }
  if (!col && cell.x != -1.) { w = wallSeg(q.y, q.x - C, p.y, cell + vec2(1., 0.), 1., false); wall = min(wall, w); }
  if (wall < d) { d = wall; matId = 1.; }
  // Pillars at some corners, never in the camera's way.
  for (int k = 0; k < 4; k++) {
    vec2 o = vec2(float(k & 1), float(k >> 1));
    vec2 corner = cell + o;
    if (corner.x == 0. || corner.x == 1.) continue;
    if (hash21(corner * 3.7 + 1.3) > .3) continue;
    float pd = sdBox2(q - o * C, vec2(.3));
    if (pd < d) { d = pd; matId = 3.; }
  }
  return d;
}
vec3 normal(vec3 p) { vec2 e = vec2(.002, 0); return normalize(vec3(map(p + e.xyy) - map(p - e.xyy), map(p + e.yxy) - map(p - e.yxy), map(p + e.yyx) - map(p - e.yyx))); }
// The panels: a 0.6 m tile grid, a 1.2 x 0.6 light every 2.4 m, a few dead, one flickering on the hats.
float panel(vec2 xz, out float tile) {
  vec2 g = xz / .6;
  vec2 f = abs(fract(g) - .5);
  tile = smoothstep(.47, .5, max(f.x, f.y));
  vec2 cell = floor(xz / 2.4);
  vec2 lq = xz - cell * 2.4 - 1.2;
  float on = step(.08, hash21(cell + 4.4));
  float flick = hash21(cell + 9.9) < .06 ? step(.5, hash21(vec2(floor(uTime * 18.), cell.x))) * (.4 + .6 * (1. - uHat)) + .1 : 1.;
  return on * flick * step(abs(lq.x), .6) * step(abs(lq.y), .3);
}
// Light reaching a point: the nearest panels' falloff (periodic), dimmer low down, and the hum.
float lightAt(vec3 p) {
  vec2 lq = mod(p.xz, 2.4) - 1.2;
  float near = exp(-dot(lq, lq) * .35);
  float h = clamp(p.y / CEIL, 0., 1.);
  return (.55 + .35 * near) * (.72 + .28 * h) * (.92 + .1 * uBass);
}
float wallpaper(vec2 w) {
  // Chevron columns: thin darker zigzags every 0.18 m, a faint second print between them.
  float x = w.x / .18;
  float zig = abs(fract(w.y / .12) - .5) * .25;
  float line = smoothstep(.06, .0, abs(fract(x + zig) - .5) - .02);
  float dots = smoothstep(.05, .0, length(fract(vec2(x + .5, w.y / .12)) - .5) - .04);
  return 1. - .2 * line - .1 * dots;
}
void main() {
  vec2 uv = screenUv();
  t = T();
  // A walking pace: about one step every 0.55 s at normal speed, with the handheld bob and sway it brings.
  float walk = t * .9;
  float step_ = walk * 1.8;
  vec3 ro = vec3(C * .5 + .25 * sin(walk * .37), 1.55 + .035 * abs(sin(step_ * PI)) - .02, walk * 1.1);
  vec3 ta = ro + vec3(.35 * sin(walk * .23 + uSeed * 6.), -.08, 2.);
  float zoom = 1.25;
  float roll = .025 * sin(step_ * PI * .5) + .02 * sin(t * .7);
  if (uVariant == 1) {
    // Standing still, panning slowly across a room.
    ro = vec3(C * .5, 1.5, uSeed * 40.);
    float yaw = sin(t * .12) * 1.1 + uSeed * 6.;
    ta = ro + vec3(sin(yaw), -.05, cos(yaw));
    roll = .01 * sin(t * .5);
  } else if (uVariant == 2) {
    // Low over the carpet, wide, creeping forward.
    ro.y = .45 + .02 * sin(t * 1.3);
    ta = ro + vec3(.2 * sin(walk * .2), .25, 2.);
    zoom = 1.0;
  } else if (uVariant == 3) {
    // Walking, looking up at the panels passing over.
    ta = ro + vec3(.2 * sin(walk * .3), .9, 1.4);
    zoom = 1.1;
  }
  vec3 rd = rayDir(uv, ro, ta, zoom, roll);
  float d = .05; float hit = 0.;
  vec2 inv = 1. / (rd.xz + sign(rd.xz) * 1e-5 + 1e-7);
  for (int i = 0; i < 110; i++) {
    vec3 p = ro + rd * d;
    float h = map(p);
    if (h < .001 * d + .0015) { hit = 1.; break; }
    // Never step past the wall of the cell: walls only know their own cell.
    vec2 w = (floor(p.xz / C) * C + step(0., rd.xz) * C - p.xz) * inv;
    d += min(h, min(w.x, w.y) + .02);
    if (d > 60.) break;
  }
  vec3 p = ro + rd * d;
  map(p);
  float m = matId;
  float l = .6;
  float tile;
  if (hit > 0.) {
    vec3 n = normal(p);
    float ao = clamp(.45 + map(p + n * .12) / .12 * .55, 0., 1.);
    float light = lightAt(p);
    if (m < .5) {
      // Damp carpet: dull, mottled, a little darker in the stains.
      float stain = fbm(p.xz * .7 + 3.);
      float pile = hash21(floor(p.xz * 90.)) * .06;
      l = (.42 + .12 * stain - pile) * light * ao;
    } else if (m < 1.5 || m > 2.5) {
      vec2 wuv = abs(n.x) > .5 ? p.zy : p.xy;
      float base = smoothstep(.12, .1, p.y);
      l = (.62 * wallpaper(wuv) * (1. - .45 * base)) * light * ao;
      l *= .9 + .1 * abs(n.z);
    } else {
      float pn = panel(p.xz, tile);
      l = (.5 - .12 * tile) * light + pn * (1.05 + .2 * uBass);
    }
    // Distance haze: the far rooms go pale, never dark.
    l = mix(l, .66, 1. - exp(-d * .035));
  }
  l += .02 * (hash21(gl_FragCoord.xy + fract(uTime) * 91.) - .5);
  outColor = vec4(l, 0., 0., 1.);
}
`;

/**
 * A narrow service corridor: 1.4 m wide, a low tiled ceiling with most panels dead, recessed doors along the walls
 * and a hot light at the far end that swells with the bass. Ray-cast analytically (a box seen from inside).
 * Variants: 0 dolly toward the light, 1 standing, the light flickering, 2 dolly with a pixelated figure standing in
 * the light and a four-point glare, 3 tracking sideways along the doors.
 */
export const HALL = `${HEADER}
float t;
void main() {
  vec2 uv = screenUv();
  t = T();
  const float HW = .7;
  const float HH = 2.3;
  float END = 26. + 10. * uSeed;
  // The walk is bounded: it never reaches the light (the shot clock, not the seeded scene clock).
  float walk = 2. + min(uShotT * uPace * .55, END - 9.);
  vec3 ro = vec3(.12 * sin(t * .31), 1.5 + .02 * abs(sin(walk * 5.6)), walk);
  vec3 ta = ro + vec3(.05 * sin(t * .2), -.04, 3.);
  float roll = .015 * sin(walk * 2.8);
  float zoom = 1.3;
  if (uVariant == 1) { ro = vec3(0., 1.45, 2. + uSeed * 4.); ta = ro + vec3(0., 0., 3.); roll = 0.; }
  else if (uVariant == 3) { ro = vec3(.15, 1.5, 2. + min(uShotT * uPace * .5, END - 9.)); ta = ro + vec3(-1., -.05, .9); zoom = 1.1; }
  vec3 rd = rayDir(uv, ro, ta, zoom, roll);
  // Inside the box: the nearest of the side walls, floor, ceiling and the end wall.
  float tx = rd.x > 0. ? (HW - ro.x) / rd.x : (-HW - ro.x) / rd.x;
  float ty = rd.y > 0. ? (HH - ro.y) / rd.y : -ro.y / rd.y;
  float tz = rd.z > 0. ? (END - ro.z) / rd.z : 1e3;
  float d = min(tx, min(ty, tz));
  vec3 p = ro + rd * d;
  float glow = .55 + .25 * uBass + .1 * sin(uTime * 2.3);
  // How much of the end light reaches p: falls off with the distance to the end and the angle.
  float toEnd = max(END - p.z, 0.);
  float reach = exp(-toEnd * .11) * glow;
  float l;
  float ceilOn = 0.;
  if (d == tz) {
    // The end wall is an open, blown-out doorway in a dark frame.
    vec2 q = p.xy - vec2(0., 1.05);
    float door = step(abs(q.x), .45) * step(abs(q.y), 1.05);
    l = mix(.12 * reach, 2.2 * glow, door);
  } else if (d == ty && rd.y > 0.) {
    // Ceiling tiles; one panel in five still lit.
    vec2 g = p.xz / vec2(.6, .6);
    vec2 f = abs(fract(g) - .5);
    float grid = smoothstep(.46, .5, max(f.x, f.y));
    float cell = floor(p.z / 3.);
    float lit = step(.8, hash11(cell * 1.7 + floor(uSeed * 9.))) * step(abs(p.x), .3) * step(abs(mod(p.z, 3.) - 1.5), .6);
    lit *= hash11(cell + floor(uTime * 12.)) < .1 ? .3 : 1.;
    ceilOn = lit;
    l = (.16 - .06 * grid) * (.35 + reach) + lit * 1.3;
  } else if (d == ty) {
    float stain = fbm(p.xz * 1.3);
    l = (.18 + .08 * stain) * (.25 + 1.2 * reach);
  } else {
    // Walls with recessed doors every few metres.
    float zz = mod(p.z + uSeed * 3., 5.) - 2.5;
    float doorWall = step(abs(zz), .45) * step(p.y, 2.05);
    float frame = doorWall * (1. - step(abs(zz), .38) * step(p.y, 1.98));
    float base = smoothstep(.12, .1, p.y);
    l = (.32 - .14 * doorWall + .1 * frame - .1 * base) * (.25 + 1.3 * reach);
  }
  // Light from the lit panels falls on the near walls and floor.
  float near = exp(-pow(mod(p.z, 3.) - 1.5, 2.) * .5) * step(.8, hash11(floor(p.z / 3.) * 1.7 + floor(uSeed * 9.)));
  l += near * .12 * (1. - ceilOn);
  // A figure standing in the far light, blocky as if pixelated, with a four-point glare behind it.
  if (uVariant == 2) {
    vec3 fc = vec3(0., 1., END - 1.5);
    vec3 fr = normalize(fc - ro);
    vec3 fx = normalize(cross(vec3(0., 1., 0.), fr));
    vec3 fy = cross(fr, fx);
    float fd = dot(fc - ro, fr);
    vec2 sp = vec2(dot(rd, fx), dot(rd, fy)) / max(dot(rd, fr), 1e-3) * fd;
    // Quantised in blocks, as if pixelated: a head over narrow shoulders, legs apart.
    vec2 blk = (floor(sp / .1) + .5) * .1;
    float head = length(blk - vec2(0., .62)) - .13;
    float torso = sdBox2(blk - vec2(0., .2), vec2(.19, .3));
    float legs = sdBox2(vec2(abs(blk.x) - .09, blk.y + .5), vec2(.06, .42));
    float body = step(min(head, min(torso, legs)) + .03 * (fbm(blk * 4. + t * .5) - .5), 0.);
    l = mix(l, .02, body * step(fd, d + 1.));
    float star = exp(-abs(sp.x) * 9.) * exp(-abs(sp.y) * 1.2) + exp(-abs(sp.y) * 9.) * exp(-abs(sp.x) * 1.2);
    l += star * .5 * glow * step(fd, d + 1.);
  }
  outColor = vec4(l, 0., 0., 1.);
}
`;

/**
 * A CRT television left on in the dark, showing static. Variants: 0 the screen close up (curved glass, bezel),
 * 1 far down a dark room, a pool of its light on the floor, 2 nearer, on the floor, 3 the static filling the frame.
 * The static runs at 30 ticks a second, a rolling bar passes, the snare tears a few lines, the level brightens it.
 */
export const STATIC = `${HEADER}
float staticAt(vec2 s, float tick) {
  float n = hash21(floor(s * vec2(220., 160.)) + tick * 13.1);
  n = n * n * (1.2 + .6 * uLevel);
  float bar = smoothstep(.0, .08, fract(s.y * .5 - uTime * .35)) * smoothstep(.2, .08, fract(s.y * .5 - uTime * .35));
  float tear = step(.92, hash21(vec2(floor(s.y * 40.), tick))) * uSnare;
  float lines = .8 + .2 * step(.5, fract(s.y * 80.));
  return (n * .9 + bar * .25 + tear * .6) * lines;
}
void main() {
  vec2 uv = screenUv();
  // The slow pull-back of the reference's held shots (about 2.5% a second when calm).
  uv *= pullback();
  float t = T();
  float tick = floor(uTime * 30.);
  float l = .0;
  if (uVariant == 3) {
    l = staticAt(uv + .5, tick) * .85;
    outColor = vec4(l, 0., 0., 1.);
    return;
  }
  // Where the set sits, and how big it is on screen.
  float scale = uVariant == 0 ? 1.15 : uVariant == 1 ? .09 : .34;
  vec2 c = uVariant == 0 ? vec2(.02 * sin(t * .2), .0) : uVariant == 1 ? vec2(-.12 + .05 * sin(t * .1), -.08) : vec2(.04 * sin(t * .15), -.12);
  c += vec2(.006 * sin(t * 1.3), .004 * sin(t * 1.7));
  vec2 q = (uv - c) / scale;
  // The tube's face: a rounded, slightly bulged rectangle inside a dark bezel.
  vec2 bulge = q * (1. + .08 * dot(q, q));
  float face = sdBox2(bulge, vec2(.62, .46)) - .06;
  float bezel = sdBox2(q - vec2(0., -.04), vec2(.78, .64)) - .04;
  float screen = smoothstep(.01, -.01, face);
  float body = smoothstep(.01, -.01, bezel);
  float s = staticAt(bulge * .5 + .5, tick);
  float vign = 1. - .5 * dot(bulge, bulge);
  float glowR = exp(-max(face, 0.) * (uVariant == 0 ? 6. : 2.5));
  // The room: black, lit only by the set (a pool of light on the floor below it).
  float floorPool = uVariant == 0 ? 0. : exp(-length((uv - c - vec2(0., -.55 * scale)) * vec2(1., 4.)) / (scale * 1.8)) * .35;
  l = .015 + floorPool * (.7 + .4 * uLevel) + glowR * .18 * (1. - body);
  l = mix(l, .05 + .04 * fbm(q * 4.), body);
  l = mix(l, s * vign * .95 + .06, screen);
  // A thin highlight on the glass.
  l += screen * .1 * smoothstep(.2, 0., abs(bulge.y - .3 + bulge.x * .2));
  outColor = vec4(l, 0., 0., 1.);
}
`;

/**
 * A strip of wallpaper panels in the dark: a band of the chevron print across the frame, split into panels by dark
 * gaps, a fluorescent tube lying on the top of some panels. It slides past slowly (the camera tracks along it),
 * the tubes buzz on the hats. The overlay sets a lyric in big pixel lettering over it.
 * Variants: track left, track right, a high band, a split band (two strips).
 */
export const WALL = `${HEADER}
float strip(vec2 uv, float y0, float y1, float off) {
  float inBand = step(y0, uv.y) * step(uv.y, y1);
  float x = uv.x + off;
  float panelW = .62;
  float k = floor(x / panelW);
  float px = fract(x / panelW);
  float gap = step(.94, px) * step(.5, hash11(k * 3.7 + 1.));
  // The print: thin zigzag columns and faint flowers between them.
  float col = (x * 9.);
  float zig = abs(fract((uv.y - y0) * 7.) - .5) * .35;
  float line = smoothstep(.07, .0, abs(fract(col + zig) - .5) - .03);
  float flower = smoothstep(.12, .0, length(fract(vec2(col + .5, (uv.y - y0) * 7.)) - .5) - .08);
  float paper = .5 - .1 * line - .05 * flower + .06 * fbm(vec2(x, uv.y) * 6.);
  // Dimmer toward the band's ends, as if lit from the tubes above.
  paper *= .7 + .3 * smoothstep(y0, y1, uv.y);
  float tube = step(abs(uv.y - y1 - .012), .009) * step(.12, px) * step(px, .6) * step(.35, hash11(k + 7.7));
  tube *= .6 + .4 * step(.2, hash21(vec2(k, floor(uTime * 24.)))) * (1. - .5 * uHat);
  return inBand * (1. - gap) * paper + tube * 1.6;
}
void main() {
  vec2 uv = screenUv();
  // The slow pull-back of the reference's held shots (about 2.5% a second when calm).
  uv *= pullback();
  float t = T();
  float dir = uVariant == 1 ? -1. : 1.;
  float off = dir * t * .06 + uSeed * 10.;
  float l = .035 + .02 * fbm(uv * 3. + t * .02);
  if (uVariant == 2) l += strip(uv, .02, .4, off);
  else if (uVariant == 3) l += strip(uv, -.38, -.05, off) + strip(uv, .1, .38, -off * 1.3 + 3.);
  else l += strip(uv, -.2, .26, off);
  outColor = vec4(l, 0., 0., 1.);
}
`;

/**
 * Camcorder footage of a dim room: two arched windows glowing in the back wall (the second hue), a round table with
 * a red top (accent), chairs around it, a figure standing by the window. The handheld camera breathes and drifts,
 * refocusing now and then. Graded through the VHS tape look and carries the camcorder display.
 * Variants: 0 wide from the door, 1 closer on the table, 2 slow pan along the windows, 3 low from a chair.
 */
export const TAPE = `${HEADER}
float t;
// 0 room, 1 table top, 2 chair, 3 figure.
float matId;
float map(vec3 p) {
  // The room: 8 x 3 x 8, seen from inside.
  float d = -sdBox(p - vec3(0., 1.5, 0.), vec3(4., 1.5, 4.));
  matId = 0.;
  float top = max(length(p.xz - vec2(.3, .8)) - .95, abs(p.y - .75) - .03);
  if (top < d) { d = top; matId = 1.; }
  float leg = sdCapsule(p, vec3(.3, 0., .8), vec3(.3, .74, .8), .06);
  if (leg < d) { d = leg; matId = 2.; }
  for (int i = 0; i < 4; i++) {
    float a = float(i) * 1.5708 + .4;
    vec3 c = vec3(.3 + cos(a) * 1.3, 0., .8 + sin(a) * 1.3);
    vec3 q = p - c;
    q.xz *= rot(-a);
    float seat = sdBox(q - vec3(0., .45, 0.), vec3(.22, .025, .22));
    float back = sdBox(q - vec3(.2, .75, 0.), vec3(.025, .3, .22));
    float legs = sdBox(vec3(abs(q.x) - .19, q.y - .22, abs(q.z) - .19), vec3(.02, .22, .02));
    float ch = min(seat, min(back, legs));
    if (ch < d) { d = ch; matId = 2.; }
  }
  float fig = sdCapsule(p, vec3(2.6, .1, 3.2), vec3(2.6, 1.45, 3.2), .2);
  fig = min(fig, length(p - vec3(2.6, 1.72, 3.2)) - .14);
  if (fig < d) { d = fig; matId = 3.; }
  return d;
}
vec3 normal(vec3 p) { vec2 e = vec2(.003, 0); return normalize(vec3(map(p + e.xyy) - map(p - e.xyy), map(p + e.yxy) - map(p - e.yxy), map(p + e.yyx) - map(p - e.yyx))); }
// The arched windows on the back wall (z = 4): bright, in the second hue.
float window(vec3 p) {
  if (p.z < 3.95) return 0.;
  float w = 0.;
  for (int i = 0; i < 2; i++) {
    vec2 c = vec2(i == 0 ? -1.4 : 1.2, 1.35);
    vec2 q = p.xy - c;
    float rect = sdBox2(q + vec2(0., .35), vec2(.45, .55));
    float arch = length(q - vec2(0., .2)) - .45;
    float s = min(rect, max(arch, -(q.y - .2)));
    w = max(w, smoothstep(.02, -.02, s));
  }
  return w;
}
void main() {
  vec2 uv = screenUv();
  t = T();
  // Handheld: breathing, drifting, a small correction now and then.
  vec2 shake = vec2(sin(t * 1.1) + .5 * sin(t * 2.7), sin(t * .9 + 1.) + .4 * sin(t * 3.1)) * .012;
  vec3 ro = vec3(-2.8 + .3 * sin(t * .1), 1.6, -3.2);
  vec3 ta = vec3(.6, 1., 1.6);
  float zoom = 1.25 + .05 * sin(t * .23);
  if (uVariant == 1) { ro = vec3(-1.2, 1.5, -.9); ta = vec3(.3, .7, .8); zoom = 1.6; }
  else if (uVariant == 2) { float a = t * .07 + uSeed; ro = vec3(-.5, 1.6, -2.); ta = vec3(-1.6 + 3. * fract(a * .2) , 1.3, 4.); }
  else if (uVariant == 3) { ro = vec3(-1., .85, -.4); ta = vec3(1., 1., 3.); zoom = 1.1; }
  vec3 rd = rayDir(uv + shake, ro, ta, zoom, .03 * sin(t * .4));
  float d = 0.; float hit = 0.;
  for (int i = 0; i < 90; i++) { float h = map(ro + rd * d); if (h < .002) { hit = 1.; break; } d += h; if (d > 20.) break; }
  vec3 p = ro + rd * d;
  map(p);
  float m = matId;
  vec3 n = normal(p);
  float win = window(p);
  // The windows are the light: the room falls off away from them.
  vec3 L = normalize(vec3(-.1, .4, 4.) - p + vec3(0., 0., 0.));
  float toWin = length(p - vec3(0., 1.3, 4.));
  float light = (.08 + .35 * max(dot(n, L), 0.)) * exp(-toWin * .22) + .04;
  float l = light * (m == 1. ? .7 : m == 3. ? .15 : m == 2. ? .5 : .55);
  float cyan = win;
  l += win * (.5 + .15 * uBass);
  float accent = m == 1. ? .1 + .12 * light : 0.;
  // Wood grain of the table top, and the floor's darker boards.
  if (m == 1.) l *= .8 + .2 * fbm(p.xz * vec2(6., 1.));
  if (m == 0. && p.y < .02) l *= .7 + .3 * step(.5, fract(p.x * 2.5));
  // Refocusing: soft every few seconds (a blur stand-in: lift and flatten).
  float focus = smoothstep(.6, 1., sin(t * .5 + uSeed * 6.)) * .5;
  l = mix(l, .12 + .5 * win, focus * .4);
  outColor = vec4(l, accent, cyan, 1.);
}
`;

/**
 * The loop, drawn: squares of blue tape stuck on the wallpaper, one inside the other forever (a Droste zoom, each
 * level half the size and turned a little), concentric rings at their heart and small square glyph tiles over the
 * wall. Variants: 0 falling inward, 1 pulling out, 2 holding while the rings pulse on the kicks, 3 falling inward
 * and turning.
 */
export const FRAMES = `${HEADER}
// A square of tape, half-size s, turned by a: four strips whose ends overhang and cross at the corners.
float tape(vec2 q, float s, float a) {
  q *= rot(a);
  float w = s * .09;
  vec2 b = abs(q);
  float h = step(abs(b.y - s), w) * step(b.x, s * 1.16);
  float v = step(abs(b.x - s), w) * step(b.y, s * 1.16);
  return max(h, v);
}
// What a level holds between its tape and the next one in: the wallpaper with glyph tiles (even levels) or
// concentric rings (odd levels), in the level's own coordinates (square radius .25 .. .5).
float level(vec2 q, float k) {
  if (mod(k, 2.) < 1.) {
    float paper = .42 + .05 * fbm(q * 9. + k * 3.) - .07 * smoothstep(.05, .0, abs(fract(q.x * 26. + abs(fract(q.y * 14.) - .5) * .3) - .5) - .03);
    vec2 gq = q * 22.;
    vec2 gc = floor(gq);
    float glyph = step(.84, hash21(gc + k * 7.)) * step(.45, hash21(floor(gq * 5.) + gc));
    return paper - .2 * glyph;
  }
  float r = length(q);
  return .32 + .3 * (.5 + .5 * sin(log2(r) * 30. - uShotT * 2. - uKick * 1.5));
}
void main() {
  vec2 uv = screenUv();
  float t = T();
  float dir = uVariant == 1 ? -1. : uVariant == 2 ? 0. : 1.;
  vec2 p = uv * rot(uVariant == 3 ? t * .08 : 0.);
  // The Droste: the picture repeats at every halving. z runs one level every four seconds at normal speed.
  float z = dir * uShotT * uPace * .25 + uSeed * 4.;
  p *= exp2(-fract(z));
  float m = max(abs(p.x), abs(p.y)) + 1e-6;
  float k = floor(log2(m / .25));
  vec2 q = p / exp2(k);
  float lvl = k - floor(z);
  // Each level's tape sits on its outer edge, turned a little more than the one outside it.
  float l = level(q, lvl);
  float aOut = lvl * .21 + uSeed;
  float aIn = (lvl - 1.) * .21 + uSeed;
  float tp = max(tape(q, .46, aOut), tape(q * 2., .46, aIn));
  float shade = max(tape(q - vec2(.006, -.006), .46, aOut), tape((q - vec2(.003, -.003)) * 2., .46, aIn));
  l -= .1 * shade * (1. - tp);
  l = mix(l, .42, tp);
  // The far levels sink into a soft glow at the centre.
  l = mix(l, .55 + .3 * uBass, smoothstep(.06, .0, length(uv)) * .6);
  outColor = vec4(l, 0., tp, 1.);
}
`;

/**
 * The collage of the loop: two marquee bands of hexagonal warning plates (a chevron on each) running in opposite
 * directions top and bottom; between them halftone panels cut by big zigzag shards, a thin ring with a four-point
 * star and a sun flare. The bands step on the beat; the shards jolt on the kicks. Variants: 0 shards right,
 * 1 shards left and a second ring, 2 the flare up front, 3 tighter bands (more plates).
 */
export const SIGNS = `${HEADER}
float hexPlate(vec2 p) {
  p = abs(p);
  return max(p.x * .866 + p.y * .5, p.y) - .5;
}
float band(vec2 uv, float y0, float dir, float size) {
  if (abs(uv.y - y0) > size * .62) return -1.;
  // Beat-stepped scroll: a plate per beat, eased.
  float stepPos = floor(uTime * .0) + uBeat;
  float x = uv.x / size + dir * (uShotT * uPace * 1.1 + smoothstep(.0, .25, uBeat) * .25);
  float k = floor(x);
  vec2 q = vec2(fract(x) - .5, (uv.y - y0) / size);
  float plate = smoothstep(.02, -.02, hexPlate(q * 1.15));
  float rim = smoothstep(.06, .0, abs(hexPlate(q * 1.15) + .07));
  // The plate's glyph: a chevron, alternating direction.
  vec2 g = q * 3.;
  g.x *= mod(k, 2.) < 1. ? 1. : -1.;
  float chev = smoothstep(.12, .05, abs(abs(g.y) * .8 - g.x + .1) - .05) * step(abs(g.y), .7);
  return plate * (.55 - .4 * rim - .35 * chev) + (1. - plate) * .08;
}
void main() {
  vec2 uv = screenUv();
  // The slow pull-back of the reference's held shots (about 2.5% a second when calm).
  uv *= pullback();
  float t = T();
  float size = uVariant == 3 ? .17 : .23;
  float top = band(uv, .5 - size * .55, 1., size);
  float bot = band(uv, -.5 + size * .55, -1., size);
  float l;
  if (top >= 0.) l = top;
  else if (bot >= 0.) l = bot;
  else {
    // Halftone: a 45° dot screen over two tones of panel.
    vec2 hp = uv * rot(.785) * 80.;
    float tone = .5 + .5 * sin(uv.x * 3. + t * .4 + uSeed * 6.) * cos(uv.y * 2.);
    float dots = smoothstep(.05, -.05, length(fract(hp) - .5) - .5 * sqrt(tone));
    float side = uVariant == 1 ? -1. : 1.;
    // Zigzag shards: big lightning bolts across the middle, jolting on the kicks.
    float jolt = uKick * .04;
    float x = uv.x * side - .1 * sin(t * .3) + jolt;
    float zz = abs(fract(uv.y * 2.2 + t * .05) - .5) * .55;
    float bolt = step(abs(x - zz + .05), .09) + step(abs(x - zz - .45), .06);
    l = mix(.3 + .35 * dots, .95, clamp(bolt, 0., 1.));
    // The ring and its four-point star.
    vec2 rc = vec2(-.45 * side, .02 * sin(t * .5));
    float rr = length(uv - rc);
    l += smoothstep(.008, 0., abs(rr - .16)) * 1.2;
    vec2 sq = abs(uv - rc - vec2(.0, -.0));
    l += .9 * smoothstep(.02, 0., min(sq.x * 6. + sq.y, sq.y * 6. + sq.x) - .02) * step(rr, .11);
    if (uVariant == 1) l += smoothstep(.006, 0., abs(length(uv - vec2(.5, .1)) - .09));
    // The sun flare.
    vec2 fc = uVariant == 2 ? vec2(.1, .02) : vec2(.55, .15);
    float fd = length(uv - fc);
    l += exp(-fd * 7.) * (.7 + .5 * uBass) + exp(-abs(uv.y - fc.y) * 60.) * exp(-abs(uv.x - fc.x) * 2.) * .4;
  }
  outColor = vec4(l, 0., 0., 1.);
}
`;

/**
 * A block of the drop ceiling floating in a black void (tiles below, a fluorescent panel in it, the plenum's grey
 * above), turning slowly over a glowing ring with a four-point star. A second into the shot it breaks apart in slow
 * motion: 27 pieces drift out and tumble, pushed further on the kicks, with dust around them.
 * Variants: 0 three-quarter view, 1 from below (the panel lit), 2 close, the break sooner, 3 it never breaks.
 */
export const SHATTER = `${HEADER}
float t;
float burst;
float matId;
vec3 pieceOff(vec3 id) {
  vec3 h = vec3(hash21(id.xy + id.z * 7.1), hash21(id.yz + 3.3), hash21(id.zx + 9.7)) - .5;
  return (normalize(id + h * .8 + 1e-3)) * burst * (1.2 + h.x);
}
float map(vec3 p) {
  float d = 1e3;
  matId = 0.;
  for (int i = 0; i < 27; i++) {
    vec3 id = vec3(float(i % 3), float((i / 3) % 3), float(i / 9)) - 1.;
    vec3 c = id * .5 + pieceOff(id);
    vec3 q = p - c;
    // A piece's bounding sphere: skip the rotation and the box when it cannot be the nearest.
    float bound = length(q) - .43;
    if (bound > d) continue;
    float sp = burst * (hash21(id.xy + 1.7) - .5) * 4.;
    q.xy *= rot(sp);
    q.yz *= rot(sp * .7);
    float b = sdBox(q, vec3(.24)) - .006;
    if (b < d) { d = b; matId = id.y < -.5 && q.y < -.2 ? 1. : 0.; }
  }
  return d;
}
vec3 normal(vec3 p) { vec2 e = vec2(.003, 0); return normalize(vec3(map(p + e.xyy) - map(p - e.xyy), map(p + e.yxy) - map(p - e.yxy), map(p + e.yyx) - map(p - e.yyx))); }
void main() {
  vec2 uv = screenUv();
  t = T();
  float start = uVariant == 2 ? .5 : 1.1 + hash11(uSeed * 31.);
  float since = max(uShotT - start, 0.);
  burst = uVariant == 3 ? 0. : (1. - exp(-since * .45)) * 1.6 + uKick * .05 * step(.01, since);
  float a = t * .15 + uSeed * 6.;
  vec3 ro = vec3(4.2 * cos(a), 1.6, 4.2 * sin(a));
  float zoom = 1.5;
  if (uVariant == 1) ro = vec3(2. * cos(a), -3.4, 2. * sin(a));
  else if (uVariant == 2) { ro *= .7; zoom = 1.7; }
  vec3 rd = rayDir(uv, ro, vec3(0.), zoom, .1);
  float d = 0.; float hit = 0.;
  for (int i = 0; i < 80; i++) { float h = map(ro + rd * d); if (h < .002) { hit = 1.; break; } d += h; if (d > 14.) break; }
  // The void: black, with the ring and star glowing under the block.
  vec2 rc = uv - vec2(0., -.28);
  float l = .01 + smoothstep(.012, 0., abs(length(rc * vec2(1., 1.)) - .13)) * (1.1 + .4 * uBass);
  vec2 sq = abs(rc);
  l += 1.2 * smoothstep(.02, 0., min(sq.x * 7. + sq.y, sq.y * 7. + sq.x) - .015) * step(length(rc), .09);
  if (hit > 0.) {
    vec3 p = ro + rd * d;
    map(p);
    float m = matId;
    vec3 n = normal(p);
    // Tiles on the underside (grid lines), plenum grey on top and sides, the panel lit.
    vec3 lq = p * 1.667;
    vec2 g = abs(fract(n.y < -.5 ? lq.xz : n.x > .5 || n.x < -.5 ? lq.zy : lq.xy) - .5);
    float grid = smoothstep(.45, .5, max(g.x, g.y));
    float key = max(dot(n, normalize(vec3(.4, -.8, .3))), 0.);
    float under = step(n.y, -.5);
    l = (.12 + .55 * key) * (under > .5 ? .9 - .25 * grid : .45) + pow(1. - abs(dot(n, -rd)), 3.) * .3;
    if (m > .5 && under > .5) l = 1.4 + .3 * uBass;
  }
  // Dust drifting out with the pieces.
  vec2 dq = uv * 30.;
  float dust = step(.985, hash21(floor(dq + vec2(0., burst * 6.)))) * burst * .5;
  l += dust;
  outColor = vec4(l, 0., 0., 1.);
}
`;

/**
 * Error dialogs: grey windows with a title bar, a round red error icon, two lines of text and two buttons. Variant 0
 * cascades them over a white screen, one more on every beat-ish tick; 1 lets them fall and tumble into black;
 * 2 fills the screen with a grid of them, popping on the kicks; 3 a single huge one, shaking.
 */
export const DIALOGS = `${HEADER}
// One dialog with its top-left corner at the origin, size (w, h); returns (luminance, accent, coverage).
vec3 dialog(vec2 p, vec2 size) {
  vec2 q = p / size;
  if (q.x < 0. || q.x > 1. || q.y > 0. || q.y < -1.) return vec3(0.);
  float l = .78;
  // Bevel: light top-left edge, dark bottom-right.
  float e = .012 * 1. / size.x;
  if (q.x < .01 || q.y > -.02) l = .95;
  if (q.x > .99 || q.y < -.98) l = .35;
  float title = step(-.2, q.y) * step(q.y, -.03) * step(.02, q.x) * step(q.x, .98);
  if (title > 0.) l = .2 + .15 * q.x;
  // The close box on the title bar.
  if (title > 0. && q.x > .9 && q.x < .965) l = .78;
  float icon = length((q - vec2(.13, -.45)) * vec2(size.x / size.y, 1.)) ;
  float acc = 0.;
  if (icon < .11) { acc = .8; l = .35; if (abs(abs(q.x - .13) * size.x / size.y - abs(q.y + .45)) < .02) { acc = 0.; l = .98; } }
  // Text lines and buttons.
  if (q.x > .27 && q.x < .85 && (abs(q.y + .38) < .025 || (abs(q.y + .5) < .025 && q.x < .7))) l = .15;
  vec2 b1 = abs(q - vec2(.38, -.8)) - vec2(.13, .08);
  vec2 b2 = abs(q - vec2(.66, -.8)) - vec2(.13, .08);
  if (max(b1.x, b1.y) < 0. || max(b2.x, b2.y) < 0.) l = max(b1.y, b2.y) > -.015 ? .4 : .85;
  return vec3(l, acc, 1.);
}
void main() {
  vec2 uv = screenUv();
  // The slow pull-back of the reference's held shots (about 2.5% a second when calm).
  uv *= pullback();
  float t = T();
  vec2 size = vec2(.42, .2);
  float l = uVariant == 1 ? .01 : 1.05;
  float accent = 0.;
  if (uVariant == 0) {
    float n = min(28., floor(uShotT * uPace * 5. + 2.));
    for (int i = 0; i < 28; i++) {
      float fi = float(i);
      if (fi >= n) break;
      vec2 o = vec2(-.85 + mod(fi, 14.) * .06 + floor(fi / 14.) * .45, .45 - mod(fi, 14.) * .045);
      vec3 dlg = dialog(uv - o, size);
      if (dlg.z > 0.) { l = dlg.x; accent = dlg.y; }
    }
  } else if (uVariant == 1) {
    for (int i = 0; i < 12; i++) {
      float fi = float(i);
      vec2 h = hash22(vec2(fi, uSeed * 13.));
      float fall = fract(h.y + uShotT * uPace * (.08 + .05 * h.x));
      vec2 o = vec2((h.x - .5) * 1.6, .7 - fall * 1.8);
      vec2 p = (uv - o) * rot((h.x - .5) * 2. + fall * (h.y - .5) * 3.);
      vec3 dlg = dialog(p + size * vec2(.5, -.5), size * .7);
      if (dlg.z > 0.) { l = dlg.x * .9; accent = dlg.y; }
    }
  } else if (uVariant == 2) {
    vec2 g = (uv + vec2(t * .03, 0.)) / vec2(.3, .16);
    vec2 c = floor(g);
    float pop = step(hash21(c + floor(uShotT * 2.)), .25 + .5 * uKick);
    vec3 dlg = dialog((fract(g) - vec2(0., 1.)) * vec2(.3, .16), vec2(.3, .16) * .96);
    l = mix(1.05, dlg.x, dlg.z * (.6 + .4 * pop));
    accent = dlg.y * pop;
  } else {
    vec2 shake = (hash22(vec2(floor(uTime * 20.))) - .5) * .01 * (1. + 3. * uKick);
    vec3 dlg = dialog(uv - vec2(-.75, .4) + shake, vec2(1.5, .8));
    if (dlg.z > 0.) { l = dlg.x; accent = dlg.y; }
  }
  // The mouse pointer, idle in a corner.
  vec2 mp = uv - vec2(.55, -.3);
  if (mp.x > 0. && mp.y < 0. && mp.y > -.06 && mp.x < -mp.y * .55) l = uVariant == 1 ? .9 : .05;
  outColor = vec4(l, accent, 0., 1.);
}
`;

/**
 * A doorway in the dark with light pouring through it: the frame, the door ajar, the slit of blown-out light
 * widening slowly, a halo ring around it and dust in the beam. The breakdown opens here.
 * Variants: 0 straight on, 1 off to the side and low, 2 close on the slit, 3 straight on with the halo ring.
 */
export const DOORWAY = `${HEADER}
void main() {
  vec2 uv = screenUv();
  // The slow pull-back of the reference's held shots (about 2.5% a second when calm).
  uv *= pullback();
  float t = T();
  vec2 c = uVariant == 1 ? vec2(.24, .04) : vec2(0.);
  float s = uVariant == 2 ? 2.4 : uVariant == 1 ? .7 : 1.;
  vec2 o = (uv - c) / s - vec2(0., -.02);
  float light = 1.5 + .45 * uBass + .08 * sin(uTime * 3.1);
  // The door swings in slowly through the shot: the lit gap between it and the jamb widens.
  float open = .025 + .06 * smoothstep(0., 14., uShotT * uPace) + .01 * uBass;
  float inside = step(abs(o.x), .2) * step(abs(o.y), .42);
  float gap = inside * step(o.x, -.2 + 2. * open);
  // The door leaf, seen edge-on as it opens: a dark panel beside the gap with a lit edge.
  float leaf = inside * (1. - gap);
  float edgeGlow = exp(-abs(o.x + .2 - 2. * open) * 70.) * inside;
  // The frame: a thin moulding catching the light from inside.
  float frame = (1. - inside) * step(abs(o.x), .23) * step(abs(o.y), .45) * step(-.42, o.y);
  float l = .01;
  l += gap * light;
  l += leaf * (.025 + .02 * fbm(o * 8.));
  l += edgeGlow * .8 * light;
  l += frame * (.12 + .25 * exp(-abs(o.x + .2) * 6.)) * light * .5;
  // A wedge of light thrown onto the floor through the gap, and a soft glow around the door.
  vec2 f = o - vec2(-.2 + open, -.42);
  float wedge = step(f.y, 0.) * step(-.5, f.y) * smoothstep(.0, -.04, f.x * 1. + f.y * (.3 + 6. * open)) * smoothstep(-.6, .0, f.x);
  l += wedge * exp(f.y * 3.) * .35 * light;
  l += exp(-length(o * vec2(2.2, 1.)) * 3.5) * .12 * light;
  // Dust in the beam.
  vec2 dq = uv * 60. + vec2(0., uShotT * 1.5);
  l += step(.994, hash21(floor(dq))) * exp(-length(o) * 4.) * 1.2;
  if (uVariant == 3) {
    float r = length(o - vec2(.17, .26));
    l += smoothstep(.008, 0., abs(r - .1)) * .9 + exp(-r * 20.) * .35;
  }
  outColor = vec4(l, 0., 0., 1.);
}
`;
