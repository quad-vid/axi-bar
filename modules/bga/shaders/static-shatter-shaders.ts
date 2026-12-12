// GLSL of the `static` and `shatter` scenes (GL backend). Like every scene, each writes (luminance, accent, cyan)
// and the post pass grades it through the active collection's palette.
//
//   static   a CRT television left on in the dark, showing static
//   shatter  a block of ceiling tiles floating in a void that breaks apart in slow motion
import { HEADER as BASE } from './shaders';

/** The shared header plus the camera pull-back of these flat shots. */
const HEADER = `${BASE}
float pullback() { return exp(.05 * uShotT * uPace); }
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
