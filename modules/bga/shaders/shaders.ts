// GLSL for the stage. Every scene writes (luminance, accent, cyan) instead of a colour: the post pass
// grades all of them through the same ultramarine ramp, which is what keeps the reference's look
// consistent (monochrome blue, blown-out whites, the hot pink-red only where a scene asks for it).
//
// Scenes and the reference shots they come from (see README "Style bible"):
//   mech     blue-lit robot limb close-up, glowing white petals drifting past
//   truss    steel lattice tower from below, white sky, chain-link mesh, a thick blue beam
//   shards   giant rotating plates and prisms, hard white / black faces, louvre stripes
//   gauge    horizontal light bars and flare behind the overlay's speedometer
//   streak   anamorphic light bars, a white-hot core and a red arc slicing through
//   city     cyan block city fly-through with a segmented diagonal light beam (pixelated in post)
//   crt      dark out-of-focus machinery, red specks, heavy scanlines (ghost text in the overlay)
//   blade    a white-hot blade with a pink tip crossing a black frame
//   rain     high-key falling light strands, sparkles and a crystal lens
//   whiteout near-white frame for the break word
//   circle   faint magic circle in deep blue with scanlines
//   smoke    fast cyan smoke behind the "Last mutation" HUD
//   title    noisy ultramarine with faint rings behind the title card
//   bloom    a ray-marched flower in close-up, lit like mech, with petal shards drifting past
//   chess    a high-key chessboard whose middle ranks turn over like louvres between two turned armies;
//            some shots throw the pieces up in slow motion
//   black / endcard

export const HEADER = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform float uShotT;
uniform float uSeed;
uniform float uPace;
uniform float uBass;
uniform float uMid;
uniform float uHigh;
uniform float uLevel;
uniform float uKick;
uniform float uSnare;
uniform float uHat;
uniform float uBeat;
uniform float uPunch;
uniform float uEnergy;
uniform int uVariant;
uniform sampler2D uSpec;
out vec4 outColor;
#define PI 3.14159265
#define TAU 6.2831853

float hash11(float p) { p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), u.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) { float s = 0., a = .5; for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + 17.1; a *= .5; } return s; }
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float spec(float x) { return texture(uSpec, vec2(clamp(x, 0., 1.), .5)).r; }
float sdBox(vec3 p, vec3 b) { vec3 q = abs(p) - b; return length(max(q, 0.)) + min(max(q.x, max(q.y, q.z)), 0.); }
float sdBox2(vec2 p, vec2 b) { vec2 q = abs(p) - b; return length(max(q, 0.)) + min(max(q.x, q.y), 0.); }
float sdCapsule(vec3 p, vec3 a, vec3 b, float r) { vec3 pa = p - a, ba = b - a; float h = clamp(dot(pa, ba) / dot(ba, ba), 0., 1.); return length(pa - ba * h) - r; }
float sdTorus(vec3 p, vec2 t) { vec2 q = vec2(length(p.xz) - t.x, p.y); return length(q) - t.y; }
float smin(float a, float b, float k) { float h = clamp(.5 + .5 * (b - a) / k, 0., 1.); return mix(b, a, h) - k * h * (1. - h); }
vec3 rayDir(vec2 uv, vec3 ro, vec3 ta, float zoom, float roll) {
  vec3 f = normalize(ta - ro); vec3 r = normalize(cross(vec3(sin(roll), cos(roll), 0.), f)); vec3 u = cross(f, r);
  return normalize(uv.x * r + uv.y * u + zoom * f);
}
vec2 screenUv() {
  vec2 uv = (gl_FragCoord.xy - .5 * uRes) / uRes.y;
  // A small push-in and drifting aim, driven by the same shot clock as the scene.
  float aim = uShotT * 1.7 + uSeed * TAU;
  return uv * (1. - uPunch * .12) + uPunch * vec2(.055 * sin(aim), .035 * cos(aim));
}
float T() { return uShotT * uPace + uSeed * 97.; }
`;

/** Lambert + rim + a cheap AO for SDF scenes, as luminance. */
const LIGHTING = `
float shade(vec3 n, vec3 rd, vec3 l, float ao) {
  float dif = max(dot(n, l), 0.);
  float rim = pow(1. - max(dot(n, -rd), 0.), 3.);
  return (.06 + dif * .75) * ao + rim * .9;
}
`;

export const MECH = `${HEADER}${LIGHTING}
float t;
float limb(vec3 p, vec3 a, vec3 b, float r) {
  float d = sdCapsule(p, a, b, r);
  // Armour plates and grooves.
  vec3 ba = normalize(b - a); vec3 pa = p - a; float h = dot(pa, ba);
  float groove = abs(fract(h * 3.1) - .5) - .45;
  d = max(d, -max(groove, sdCapsule(p, a, b, r * .98) + .03) * .5);
  return d;
}
float map(vec3 p) {
  p.xy *= rot(.25 * sin(t * .21));
  float a1 = .6 + .25 * sin(t * .5) + uBass * .1;
  float a2 = -.9 + .3 * sin(t * .37 + 1.);
  vec3 j0 = vec3(-1.8, -2.4, .4);
  vec3 j1 = j0 + vec3(cos(a1), sin(a1), .2) * 2.2;
  vec3 j2 = j1 + vec3(cos(a1 + a2), sin(a1 + a2), -.1) * 1.8;
  float d = limb(p, j0, j1, .42);
  d = min(d, limb(p, j1, j2, .34));
  d = min(d, sdTorus((p - j1).xzy, vec2(.5, .12)));
  d = min(d, length(p - j1) - .38);
  // Fingers: three plates off the wrist.
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float ang = a1 + a2 + (fi - 1.) * .45 + .15 * sin(t + fi);
    vec3 dir = vec3(cos(ang), sin(ang), (fi - 1.) * .25);
    vec3 q = p - (j2 + dir * .55);
    q.xy *= rot(-ang);
    d = smin(d, sdBox(q, vec3(.55, .09, .14)) - .04, .08);
  }
  // A big hull plate behind.
  vec3 q = p - vec3(1.6, .4, -2.2); q.xz *= rot(.5); q.xy *= rot(.2);
  d = min(d, sdBox(q, vec3(2.2, 1.6, .25)) - .05);
  return d;
}
vec3 normal(vec3 p) { vec2 e = vec2(.002, 0); return normalize(vec3(map(p + e.xyy) - map(p - e.xyy), map(p + e.yxy) - map(p - e.yxy), map(p + e.yyx) - map(p - e.yyx))); }
float petals(vec2 uv) {
  float l = 0.;
  for (int i = 0; i < 22; i++) {
    float fi = float(i);
    vec2 h = hash22(vec2(fi, uSeed * 13.));
    float z = fract(h.x - t * (.05 + h.y * .06));
    float s = mix(.11, .012, z);
    vec2 c = (h - .5) * vec2(2.4, 1.6) / (z + .35) + vec2(sin(t * .3 + fi), cos(t * .2 + fi)) * .1;
    vec2 q = (uv - c) * rot(fi + t * (.4 + h.y));
    q.x /= 2.2;
    float d = length(q) / s;
    l += smoothstep(1., .55, d) * (1.1 + uKick * 1.2) * smoothstep(0., .15, z) + exp(-d * 2.5) * .18;
  }
  return l;
}
void main() {
  vec2 uv = screenUv();
  t = T();
  float orbit = t * .15 + float(uVariant) * 1.7;
  vec3 ro = vec3(4.2 * sin(orbit), .6 + .5 * sin(t * .1), 4.2 * cos(orbit));
  vec3 rd = rayDir(uv, ro, vec3(0., -.3, 0.), 1.5, .2 * sin(t * .13));
  float d = 0.; float hit = 0.;
  for (int i = 0; i < 80; i++) { float h = map(ro + rd * d); if (h < .002) { hit = 1.; break; } d += h * .9; if (d > 18.) break; }
  float l = .02 + .04 * fbm(uv * 3. + t * .1);
  if (hit > 0.) {
    vec3 p = ro + rd * d; vec3 n = normal(p);
    float ao = clamp(map(p + n * .25) / .25, 0., 1.);
    l = shade(n, rd, normalize(vec3(-.4, .8, .5)), ao) * .85;
    l += pow(max(dot(reflect(rd, n), normalize(vec3(.3, .6, .7))), 0.), 24.) * 1.3;
    l *= exp(-d * .06);
  }
  l += petals(uv);
  outColor = vec4(l, 0., 0., 1.);
}
`;

export const TRUSS = `${HEADER}
float t;
float girder(vec3 p) {
  vec3 q = p; q.y = mod(q.y, 2.) - 1.;
  vec3 a = abs(q);
  float cols = sdBox(vec3(a.x - 1., q.y, a.z - 1.), vec3(.13, 1.1, .13));
  float beams = min(sdBox(vec3(q.x, q.y + 1., a.z - 1.), vec3(1.05, .09, .09)), sdBox(vec3(a.x - 1., q.y + 1., q.z), vec3(.09, .09, 1.05)));
  vec3 dq = vec3(q.x, q.y, a.z - 1.); dq.xy *= rot(.785);
  float diag = sdBox(dq, vec3(1.4, .055, .055));
  vec3 eq = vec3(a.x - 1., q.y, q.z); eq.zy *= rot(-.785);
  diag = min(diag, sdBox(eq, vec3(.055, .055, 1.4)));
  return min(cols, min(beams, diag));
}
float map(vec3 p) {
  float d = girder(p);
  // A second, bigger tower behind.
  vec3 q = (p - vec3(-6., 0., -5.)) / 1.8;
  q.xz *= rot(.6);
  d = min(d, girder(q) * 1.8);
  // The thick blue beam crossing near the camera.
  vec3 b = p - vec3(0., 5. + float(uVariant) * 1.5, 0.); b.xz *= rot(.9 + uSeed); b.xy *= rot(.25);
  d = min(d, sdBox(b, vec3(14., .45, .45)));
  return d;
}
void main() {
  vec2 uv = screenUv();
  t = T();
  float ang = t * .12 + uSeed * 6. + float(uVariant) * 1.6;
  vec3 ro = vec3(3.2 * cos(ang), 1. + t * .35, 3.2 * sin(ang));
  vec3 ta = vec3(.3 * sin(t * .3), ro.y + 5.5, .3 * cos(t * .2));
  vec3 rd = rayDir(uv, ro, ta, 1., .35 * sin(t * .2) + .3);
  float d = 0.; float hit = 0.; float steps = 0.; float h = 1.;
  for (int i = 0; i < 100; i++) { h = map(ro + rd * d); steps += 1.; if (h < .0015 * d + .002) { hit = 1.; break; } d += h; if (d > 50.) break; }
  if (hit < .5 && h < .08 && d < 50.) hit = 1.;
  // Blown-out sky, brighter toward the zenith.
  float l = 1.2 + .3 * rd.y + uLevel * .25;
  if (hit > 0.) {
    vec3 p = ro + rd * d;
    float side = .5 + .5 * sin(p.x * 3. + p.z * 2.);
    l = .16 + .22 * side + .45 * pow(1. - abs(dot(rd, vec3(0., 1., 0.))), 4.);
    l = mix(l, 1.1, 1. - exp(-d * .025));
  } else {
    // Chain-link mesh against the sky on the tower faces.
    vec2 m = rd.xz / max(rd.y, .05) * 5.;
    vec2 g = abs(fract(m * rot(.785)) - .5);
    l -= smoothstep(.07, .0, min(g.x, g.y)) * smoothstep(.3, .7, rd.y) * .5;
  }
  outColor = vec4(l, 0., 0., 1.);
}
`;

export const SHARDS = `${HEADER}
float t;
float prism(vec3 p, vec2 h) { vec3 q = abs(p); return max(q.z - h.y, max(q.x * .866025 + p.y * .5, -p.y) - h.x * .5); }
float id;
float map(vec3 p) {
  float d = 1e9;
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    vec3 q = p - vec3(sin(fi * 2.1 + uSeed * 5.) * 2.2, cos(fi * 1.7) * 1.4, -fi * .9);
    q.xy *= rot(t * (.3 + .1 * fi) + fi + uKick * .3);
    q.yz *= rot(t * .21 + fi * 2.);
    float s = fi < 3. ? prism(q, vec2(1.6, .04)) : sdBox(q, vec3(2.2, .03, 1.2));
    if (s < d) { d = s; id = fi; }
  }
  return d;
}
vec3 normal(vec3 p) { vec2 e = vec2(.002, 0); return normalize(vec3(map(p + e.xyy) - map(p - e.xyy), map(p + e.yxy) - map(p - e.yxy), map(p + e.yyx) - map(p - e.yyx))); }
void main() {
  vec2 uv = screenUv();
  t = T() * 1.4;
  vec3 ro = vec3(0., 0., 4.5);
  vec3 rd = rayDir(uv, ro, vec3(0., 0., -1.), 1.2, t * .15 + float(uVariant));
  float d = 0.; float hit = 0.;
  for (int i = 0; i < 70; i++) { float h = map(ro + rd * d); if (h < .002) { hit = 1.; break; } d += h; if (d > 14.) break; }
  float l = .12 + .2 * smoothstep(-.6, .8, uv.y + uv.x * .3);
  if (hit > 0.) {
    vec3 p = ro + rd * d; vec3 n = normal(p);
    float key = dot(n, normalize(vec3(.5, .7, .6)));
    // Hard, posterised light: faces are either blown white, mid blue or black.
    l = key > .35 ? 1.35 : key > -.1 ? .45 : .02;
    // Louvre / grille stripes on some faces.
    if (mod(id, 2.) < 1.) {
      vec3 a = abs(n);
      vec2 f = a.x > a.y && a.x > a.z ? p.yz : a.y > a.z ? p.xz : p.xy;
      float stripe = step(.5, fract(f.x * 9. + f.y * 2.));
      l *= mix(1., .35 + .4 * stripe, step(.2, key));
    }
  }
  outColor = vec4(l, 0., 0., 1.);
}
`;

export const GAUGE = `${HEADER}
void main() {
  vec2 uv = screenUv();
  float t = T();
  float l = .08 + .1 * smoothstep(.8, -.6, uv.y);
  // Stacked horizontal light bars drifting.
  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    float y = -.4 + fi * .2 + .05 * sin(t * .5 + fi * 2.);
    float w = .004 + .02 * hash11(fi + uSeed);
    l += exp(-pow((uv.y - y) / w, 2.)) * (.35 + .5 * spec(fi * .2 + .1)) * smoothstep(1.2, .0, abs(uv.x - .2 * sin(t + fi)));
  }
  // Flare core on the upper left.
  vec2 c = vec2(-.35 + .1 * sin(t * .3), .22);
  l += .9 * exp(-length((uv - c) * vec2(.6, 2.2)) * 5.) * (.6 + uKick);
  // Bokeh specks.
  vec2 g = uv * 7. + vec2(t * .3, 0.);
  vec2 cell = floor(g); vec2 h = hash22(cell);
  l += smoothstep(.18, .05, length(fract(g) - h)) * step(.8, hash21(cell + 3.)) * .35;
  float accent = float(uVariant >= 2) * .25 * exp(-abs(uv.y + .1) * 6.);
  outColor = vec4(l, accent, 0., 1.);
}
`;

export const STREAK = `${HEADER}
void main() {
  vec2 uv = screenUv();
  float t = T();
  float l = .05;
  for (int i = 0; i < 7; i++) {
    float fi = float(i);
    float y = (hash11(fi * 3.1 + uSeed) - .5) * .9 + .04 * sin(t * (.4 + fi * .1));
    float w = mix(.003, .05, hash11(fi + 7.));
    float b = exp(-pow((uv.y - y) / w, 2.)) * (.4 + .9 * hash11(fi + 2.)) * (.7 + uLevel);
    l += b * smoothstep(1.6, .1, abs(uv.x - (hash11(fi) - .5) * 1.5));
  }
  // White-hot core with an anamorphic smear.
  vec2 c = vec2(.15 * sin(t * .4 + uSeed * 5.), .2 * cos(t * .3));
  vec2 q = uv - c;
  l += 1.8 * exp(-length(q * vec2(.45, 3.)) * 4.) * (.7 + uKick * .8);
  l += .7 * exp(-abs(q.y) * 40.) * exp(-abs(q.x) * 1.2);
  // The red arc slicing across.
  float k = .9 + .3 * float(uVariant);
  float arc = abs(uv.y - (k * (uv.x - c.x) * (uv.x - c.x) - .25 + .1 * sin(t)));
  float accent = exp(-arc * 120.) * 1.4 + exp(-arc * 25.) * .3;
  outColor = vec4(l, accent * smoothstep(-.9, .3, uv.x), 0., 1.);
}
`;

export const CITY = `${HEADER}
float t;
float map(vec3 p) {
  vec2 cell = floor(p.xz / 1.6);
  vec3 q = p; q.xz = mod(q.xz, 1.6) - .8;
  float hgt = .4 + 3.2 * pow(hash21(cell), 2.) + 1.2 * spec(fract(hash21(cell + 9.)) * .6) * uBass;
  float b = sdBox(q - vec3(0., hgt * .5, 0.), vec3(.55, hgt * .5, .55));
  return min(b, p.y + .02);
}
void main() {
  vec2 uv = screenUv();
  t = T() * 1.6;
  vec3 ro = vec3(.8 + sin(t * .2) * .4, 2.4 + .6 * sin(t * .13), t * 3.);
  vec3 rd = rayDir(uv, ro, ro + vec3(sin(t * .17) * 1.5, -1.1, 4.), 1.1, .25 * sin(t * .1) + float(uVariant) * .3);
  float d = 0.; float hit = 0.;
  for (int i = 0; i < 90; i++) { float h = map(ro + rd * d); if (h < .003) { hit = 1.; break; } d += h * .8; if (d > 45.) break; }
  float l = .22 + .2 * rd.y;
  if (hit > 0.) {
    vec3 p = ro + rd * d;
    // Lit windows: a grid of cells, some on.
    vec2 w = floor(vec2(p.x + p.z, p.y) * 5.);
    float on = step(.62, hash21(w + floor(t * 2.)));
    l = .08 + .6 * on + .12 * fract(p.y * .3);
    l = mix(l, .3, 1. - exp(-d * .05));
  }
  // The segmented diagonal beam.
  vec2 bq = uv * rot(-.9 + uSeed);
  float seg = step(.35, fract(bq.x * 14. - t * 4.));
  l += exp(-abs(bq.y + .15 * sin(uSeed * 9.)) * 70.) * 2.2 * seg * (.6 + uKick);
  outColor = vec4(l, 0., 1., 1.);
}
`;

export const CRT = `${HEADER}
void main() {
  vec2 uv = screenUv();
  float t = T();
  vec2 p = uv * rot(.35 + uSeed);
  float l = .12 + .25 * fbm(p * vec2(1.2, 3.) + vec2(t * .2, 0.));
  // Out-of-focus machinery: blurred slanted slabs.
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float x = (hash11(fi + uSeed * 3.) - .5) * 1.6 + .05 * sin(t + fi);
    l += .22 * smoothstep(.18, .0, abs(p.x - x) - .04 * fi) * smoothstep(-.8, .4, p.y);
  }
  l -= .18 * smoothstep(.12, .0, abs(p.x * .7 - p.y - .2));
  // Red specks.
  vec2 g = uv * 9. + vec2(0., t * .4);
  vec2 cell = floor(g);
  float speck = smoothstep(.12, .02, length(fract(g) - hash22(cell))) * step(.88, hash21(cell));
  outColor = vec4(max(l, 0.), speck * (1.2 + uSnare), 0., 1.);
}
`;

export const BLADE = `${HEADER}
void main() {
  vec2 uv = screenUv();
  float t = T();
  float travel = fract(uShotT * .35 + uSeed);
  vec2 dir = normalize(vec2(1., .32 + .2 * float(uVariant)));
  vec2 c = mix(vec2(-1.3, -.5), vec2(.9, .25), travel);
  vec2 q = uv - c;
  vec2 b = vec2(dot(q, dir), dot(q, vec2(-dir.y, dir.x)));
  // A long wedge: thick behind, a sharp tip ahead.
  float width = mix(.085, .0, smoothstep(-1., .45, b.x)) * smoothstep(-1.4, -.8, b.x);
  float body = smoothstep(width, width * .4, abs(b.y + .03 * sin(b.x * 6.)));
  float ridges = .7 + .3 * step(.5, fract(b.x * 18.));
  float l = body * (1.5 * ridges) + exp(-abs(b.y) * 26.) * .22 * smoothstep(.6, -1.5, b.x);
  l += .12 * exp(-abs(b.y + .25) * 30.) * step(b.x, .2);
  float tip = exp(-length(b - vec2(.38, 0.)) * 9.) * 1.6;
  outColor = vec4(l, tip * (1. + uKick), 0., 1.);
}
`;

export const RAIN = `${HEADER}
void main() {
  vec2 uv = screenUv();
  float t = T();
  float l = .62 + .18 * fbm(uv * 2. + t * .05);
  // Falling strands, three depth layers.
  for (int k = 0; k < 3; k++) {
    float fk = float(k);
    float scale = 18. + fk * 22.;
    vec2 g = vec2(uv.x * scale + fk * 7., uv.y * 2. + t * (1.2 + fk * .6));
    float col = floor(g.x);
    float h = hash11(col + fk * 31.);
    float x = abs(fract(g.x) - .5);
    float seg = smoothstep(.0, .3, fract(g.y + h * 9.)) * step(.35, h);
    l += smoothstep(.12, .0, x) * seg * (.5 - fk * .12);
  }
  // Sparkles.
  vec2 g = uv * 24.;
  vec2 cell = floor(g);
  float s = smoothstep(.1, .0, length(fract(g) - hash22(cell))) * step(.75, hash21(cell + floor(t * 3.)));
  l += s * (1. + uHat * 2.);
  // A crystal lens on the right.
  vec2 lc = uv - vec2(.45 - .1 * float(uVariant), .1);
  float r = length(lc * vec2(1., 1.25));
  l += smoothstep(.02, .0, abs(r - .2)) * .8 + smoothstep(.2, .0, r) * .25 - smoothstep(.07, .0, r) * .5;
  outColor = vec4(l, 0., .55, 1.);
}
`;

export const WHITEOUT = `${HEADER}
void main() {
  vec2 uv = screenUv();
  float t = T();
  float l = 1.12 - .12 * fbm(uv * 3. + t * .1) - .1 * length(uv);
  outColor = vec4(l, 0., 0., 1.);
}
`;

export const CIRCLE = `${HEADER}
void main() {
  vec2 uv = screenUv();
  float t = T();
  float l = .14 + .1 * fbm(uv * 4. + t * .1);
  vec2 p = uv * rot(t * .1 + uSeed);
  float r = length(p);
  float ring = smoothstep(.006, .0, abs(r - .42)) + smoothstep(.006, .0, abs(r - .36)) + smoothstep(.004, .0, abs(r - .18));
  // Pentagram: five chords of the inner circle.
  float star = 0.;
  for (int i = 0; i < 5; i++) {
    float a0 = TAU * float(i) / 5. + PI * .5;
    float a1 = TAU * float(i + 2) / 5. + PI * .5;
    vec2 A = vec2(cos(a0), sin(a0)) * .36; vec2 B = vec2(cos(a1), sin(a1)) * .36;
    vec2 pa = p - A, ba = B - A;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0., 1.);
    star += smoothstep(.006, .0, length(pa - ba * h));
  }
  // Glyph ticks between the two outer rings.
  float a = atan(p.y, p.x);
  float ticks = step(.36, r) * step(r, .42) * step(.7, fract(a * 24. / TAU)) * step(.5, hash11(floor(a * 24. / TAU)));
  l += (ring + star + ticks * .6) * (.32 + uKick * .5);
  outColor = vec4(l, 0., 0., 1.);
}
`;

export const SMOKE = `${HEADER}
void main() {
  vec2 uv = screenUv();
  float t = T() * 1.8;
  vec2 p = uv * 2.2;
  vec2 q = vec2(fbm(p + t * .3), fbm(p + vec2(5.2, 1.3) - t * .25));
  vec2 r = vec2(fbm(p + 4. * q + vec2(1.7, 9.2) + t * .4), fbm(p + 4. * q + vec2(8.3, 2.8)));
  float f = fbm(p + 4. * r);
  float l = pow(f, 3.2) * 1.7 * (.7 + uLevel * .7) + .03;
  outColor = vec4(l, 0., .75, 1.);
}
`;

export const TITLE = `${HEADER}
void main() {
  vec2 uv = screenUv();
  float t = T();
  float l = .32 + .16 * fbm(uv * 6. + t * .05) - .12 * fbm(uv * vec2(30., 2.) + t * .02);
  vec2 c = uv - vec2(-.35, -.1);
  float r = length(c);
  l += .05 * smoothstep(.01, .0, abs(fract(r * 7. - t * .05) - .5) - .45);
  l -= .1 * length(uv);
  outColor = vec4(l, 0., 0., 1.);
}
`;

export const BLACK = `${HEADER}
void main() { outColor = vec4(0., 0., 0., 1.); }
`;

/**
 * bloom: a flower in close-up, built like the mech shot. Three rings of thin, cupped petals (veined,
 * ruffled, notched at the tip, translucent against the light), stamens with anthers, a pistil, sepals and
 * a stem, blue-lit on the dark void with white blown highlights and petal shards drifting past. It opens
 * with the bass and its petals flutter on kicks. Variants are camera shots: 0 orbit, 1 macro on the heart,
 * 2 low and backlit, 3 from above.
 */
export const BLOOM = `${HEADER}
float t;
float openness;
float matId;
vec2 petalUv;
vec2 hitUv;

/**
 * A petal as a thin curved sheet. q is in the petal frame: x along the petal from its base, y across,
 * z along the sheet normal. Returns a conservative distance and the petal uv (u along 0..1, v across -1..1).
 */
float sheet(vec3 q, float len, float wid, float cup, float curl, float seed, out vec2 uv) {
  float u = clamp(q.x / len, 0., 1.);
  // Obovate outline: a narrow claw at the base, widest past the middle, a rounded tip with a slight notch.
  float half_ = wid * pow(u, .55) * sqrt(max(1. - pow(u, 2.2), 0.)) * 1.25 + .002;
  float notch = 1. - .035 * exp(-pow(q.y / (wid * .12), 2.));
  float outline = max(abs(q.y) - half_, max(-q.x, q.x - len * notch));
  // Cupped across, curled along, a crease down the middle, a soft ruffle toward the edge.
  float across = q.y / max(wid, 1e-3);
  float bend = cup * across * across * wid + curl * u * u * len;
  bend -= .025 * wid * exp(-across * across * 14.) * smoothstep(0., .5, u);
  bend += .014 * sin(across * 9. + seed * 40. + t * 1.3) * u * u * smoothstep(.2, .9, abs(across));
  float thick = .006 * (1. - .6 * u) + .0018;
  float d = max(abs(q.z - bend) - thick, outline);
  uv = vec2(u, q.y / max(half_, 1e-3));
  // The bend makes this a loose bound: march conservatively so close-ups never tear the edges.
  return d * .48;
}

/** One ring of n petals around the y axis, each tilted \`ang\` from vertical. Checks the two neighbours too. */
float ring(vec3 p, float n, float len, float wid, float ang, float r0, float phase, float cup, float curl, float ringId, out vec2 uv) {
  float sec = TAU / n;
  float id = floor((atan(p.z, p.x) - phase) / sec + .5);
  float best = 1e9;
  uv = vec2(0.);
  for (int k = -1; k <= 1; k++) {
    float i = id + float(k);
    float ai = i * sec + phase;
    float c = cos(ai), s = sin(ai);
    vec3 b = vec3(c * p.x + s * p.z - r0, p.y, -s * p.x + c * p.z);
    float h = hash11(i + ringId * 13.17 + floor(uSeed * 9.));
    float a = ang + .1 * (h - .5) + .045 * sin(t * 1.9 + i * 2.3 + ringId) * (.35 + uKick);
    vec2 dir = vec2(sin(a), cos(a));
    vec3 lq = vec3(dot(b.xy, dir), b.z, dot(b.xy, vec2(cos(a), -sin(a))));
    vec2 puv;
    float d = sheet(lq, len * (.9 + .18 * h), wid * (.92 + .16 * h), cup, curl, h, puv);
    if (d < best) { best = d; uv = puv; }
  }
  return best;
}

float map(vec3 p) {
  // Stem, gently bowed, under everything.
  float d = sdCapsule(p, vec3(0., -.04, 0.), vec3(.18 * sin(t * .15), -3.5, .08), .042);
  matId = 3.;
  float bound = length(p - vec3(0., .25, 0.)) - 1.45;
  if (bound > .2) return min(d, bound);
  float rec = length(p * vec3(1., 1.4, 1.)) / 1.4 - .1;
  if (rec < d) { d = rec; matId = 4.; }
  vec2 uv;
  // Outer, middle and inner petals: longer and flatter outside, cupped inside.
  float r = ring(p, 8., 1., .36, mix(.95, 1.4, openness), .07, 0., .75, -.22, 1., uv);
  if (r < d) { d = r; matId = 0.; petalUv = uv; }
  r = ring(p, 8., .8, .32, mix(.55, .98, openness), .06, TAU / 16., .95, -.12, 2., uv);
  if (r < d) { d = r; matId = 0.; petalUv = uv; }
  r = ring(p, 6., .55, .29, mix(.22, .5, openness), .045, .3, 1.35, .05, 3., uv);
  if (r < d) { d = r; matId = 0.; petalUv = uv; }
  // Sepals under the petals, pointing down and out.
  r = ring(p - vec3(0., -.03, 0.), 5., .36, .12, 2.1, .06, .2, .3, .1, 4., uv);
  if (r < d) { d = r; matId = 3.; }
  // Stamens: a ring of filaments leaning out, each ending in an anther.
  float sec = TAU / 18.;
  float id = floor(atan(p.z, p.x) / sec + .5);
  float c = cos(id * sec), s = sin(id * sec);
  vec3 q = vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
  float h = hash11(id + 3.1);
  float lean = .3 + .3 * h + .15 * openness;
  float flen = .26 + .1 * h;
  vec3 tip = vec3(.03 + sin(lean) * flen, .06 + cos(lean) * flen, 0.);
  float fil = sdCapsule(q, vec3(.03, .06, 0.), tip, .0065);
  if (fil < d) { d = fil; matId = 1.; }
  float anther = length((q - tip) * vec3(1., 1.6, 1.)) / 1.6 - .02;
  if (anther < d) { d = anther; matId = 2.; }
  // Pistil and stigma.
  float pis = sdCapsule(p, vec3(0., .05, 0.), vec3(.01 * sin(t), .4, 0.), .014);
  if (pis < d) { d = pis; matId = 1.; }
  float stig = length(p - vec3(.01 * sin(t), .42, 0.)) - .03;
  if (stig < d) { d = stig; matId = 2.; }
  return d;
}

vec3 normal(vec3 p) {
  vec2 e = vec2(.0015, -.0015);
  return normalize(e.xyy * map(p + e.xyy) + e.yyx * map(p + e.yyx) + e.yxy * map(p + e.yxy) + e.xxx * map(p + e.xxx));
}

/** White petal shards and pollen drifting in front, like the mech shot's petals. */
vec2 drift(vec2 uv) {
  float l = 0.;
  for (int i = 0; i < 12; i++) {
    float fi = float(i);
    vec2 h = hash22(vec2(fi, uSeed * 17.));
    float z = fract(h.x - t * (.04 + h.y * .05));
    float sz = mix(.07, .01, z);
    vec2 c = (h - .5) * vec2(2.6, 1.7) / (z + .45) + vec2(sin(t * .25 + fi), cos(t * .2 + fi * 1.3)) * .12;
    vec2 q = (uv - c) * rot(fi * 1.7 + t * (.3 + h.y));
    q.x /= 2.3;
    float d = length(q) / sz;
    l += smoothstep(1., .5, d) * (.8 + uKick) * smoothstep(0., .2, z) + exp(-d * 3.) * .12;
  }
  vec2 g = uv * 22. + vec2(t * .1, t * .35);
  vec2 cell = floor(g);
  float pollen = smoothstep(.09, .0, length(fract(g) - hash22(cell))) * step(.86, hash21(cell + 2.));
  return vec2(l, pollen * (.5 + 1.5 * uHat));
}

void main() {
  vec2 uv = screenUv();
  t = T();
  openness = clamp(.72 + .2 * uBass + .06 * sin(t * .3), 0., 1.);
  vec3 ta = vec3(0., .22, 0.);
  vec3 ro;
  float zoom = 1.6;
  float roll = .1 * sin(t * .13);
  vec3 L = normalize(vec3(-.5, .9, .4));
  if (uVariant == 0) {
    float a = t * .12 + uSeed * 6.;
    ro = vec3(2.5 * cos(a), 1.35 + .2 * sin(t * .1), 2.5 * sin(a));
  } else if (uVariant == 1) {
    // Macro on the heart: stamens and the inner cup fill the frame.
    float a = t * .08 + uSeed * 6.;
    ro = vec3(1.2 * cos(a), 1.05, 1.2 * sin(a));
    ta = vec3(0., .2, 0.);
    zoom = 2.2;
  } else if (uVariant == 2) {
    // Low and backlit: the petals glow through.
    float a = t * .06 + uSeed * 6.;
    ro = vec3(2.4 * cos(a), .25, 2.4 * sin(a));
    ta = vec3(0., .38, 0.);
    L = normalize(vec3(-cos(a), .35, -sin(a)));
  } else {
    ro = vec3(.15, 2.9, .1);
    ta = vec3(0., 0., 0.);
    roll = t * .1 + uSeed * 6.;
    zoom = 1.4;
  }
  vec3 rd = rayDir(uv, ro, ta, zoom, roll);
  float d = 0.; float hit = 0.;
  for (int i = 0; i < 140; i++) {
    float h = map(ro + rd * d);
    if (h < .0008 * d + .0006) { hit = 1.; break; }
    d += h;
    if (d > 9.) break;
  }
  // The void: deep navy with a soft halo behind the flower.
  float bg = .02 + .16 * exp(-length(uv - vec2(0., .05)) * 2.4) + .03 * fbm(uv * 3. + t * .05);
  float l = bg;
  float accent = 0.;
  if (hit > 0.) {
    vec3 p = ro + rd * d;
    map(p);
    float m = matId;
    hitUv = petalUv;
    vec3 n = normal(p);
    float ao = clamp(.4 + map(p + n * .05) / .05 * .6, 0., 1.);
    float front = max(dot(n, L), 0.);
    float back = max(dot(-n, L), 0.);
    float rim = pow(1. - abs(dot(n, -rd)), 3.);
    if (m < .5) {
      float u = hitUv.x;
      float v = hitUv.y;
      // Ultramarine at the base, white toward the edge; veins run along the petal.
      float albedo = .45 + .55 * smoothstep(.05, .7, u);
      // Fine veins fanning out from the claw (they bend toward the edges as they rise).
      float fan = v * (1. + .35 * u) + .08 * sin(u * 7.);
      float vein = smoothstep(.06, .0, abs(fract(fan * 4.5 + .5) - .5)) * smoothstep(.05, .45, u) * (1.1 - u);
      float midrib = smoothstep(.06, .0, abs(v)) * (1. - u);
      albedo *= 1. - .3 * vein - .25 * midrib;
      float edge = smoothstep(.75, 1., abs(v)) + smoothstep(.85, 1., u);
      // Two-sided: light passing through the thin petal glows on the far side.
      l = albedo * (.06 + front * .95 + back * .7) * ao + rim * .5 + edge * (.18 + .35 * uKick);
      l += pow(max(dot(reflect(rd, n), L), 0.), 20.) * .6;
    } else if (m < 1.5) {
      l = (.12 + front * .45) * ao + rim * .3;
    } else if (m < 2.5) {
      // Anthers: shaded little volumes, warm on the hats, not light bulbs.
      l = (.22 + front * .5) * ao + rim * .3 + .3 * uHat;
      accent = .03 + .18 * uHat;
    } else {
      l = (.06 + front * .35) * ao + rim * .25;
    }
    l = mix(l, bg, 1. - exp(-d * d * .006));
  }
  vec2 dr = drift(uv);
  l += dr.x + dr.y;
  outColor = vec4(l, accent, 0., 1.);
}
`;

export const CHESS = `${HEADER}
float t;
// 0 floor, 1 light square, 2 dark square, 3 square edge, 4 light piece, 5 dark piece.
float matId;
// 1 on a king's cross (the only accent in the scene).
float tip;
// Some shots (picked by the seed) throw the pieces: they fly up and apart in slow motion, turn over and land back
// on their squares. flight 0..1 runs over the jump, arc is its height curve and spread how far apart they drift.
float flight;
float arc;
float spread;
// The board's bounding volume (centre y, half height), taller while the pieces are up.
vec2 boxY;
// The middle ranks turn over like louvres: a wave runs across the board on the diagonal and every square it
// passes flips half a turn and pops up (higher on kicks), so the checker pattern smears into stripes and back.
vec2 flipOf(vec2 cell) {
  float s = (cell.x + cell.y) * .5;
  float ph = t * .3 - s * .2 + uSeed * 3.;
  float e = smoothstep(0., .3, fract(ph));
  return vec2(PI * (floor(ph) + e), sin(PI * e) * (.32 + uKick * .3));
}
// A turned piece standing at the origin, as a lathe profile plus its head. dir: which way a knight faces.
float piece(vec3 p, int type, float dir) {
  float r = length(p.xz), y = p.y;
  float H = type == 0 ? .42 : type == 1 ? .5 : type == 2 ? .5 : type == 3 ? .68 : type == 4 ? .8 : .84;
  // Foot, ring and tapered body: the base every piece shares.
  float d = sdBox2(vec2(r, y - .06), vec2(.29, .05)) - .02;
  d = smin(d, sdBox2(vec2(r, y - .14), vec2(.23, .025)) - .01, .03);
  float k = clamp((y - .14) / (H - .14), 0., 1.);
  float body = max(r - mix(.18, .085, sqrt(k)), abs(y - (H + .14) * .5) - (H - .14) * .5);
  d = smin(d, body * .8, .05);
  d = min(d, sdBox2(vec2(r, y - H), vec2(.15, .022)) - .01);
  tip = 0.;
  float ang = atan(p.z, p.x) / TAU;
  if (type == 0) {
    d = smin(d, length(vec3(p.x, y - H - .12, p.z)) - .12, .03);
  } else if (type == 1) {
    // Rook: a hollow turret with four slots.
    float cr = sdBox2(vec2(r, y - H - .1), vec2(.16, .1)) - .01;
    float slot = max(abs(fract(ang * 4.) - .5) * r * 1.57 - .035, H + .14 - y);
    float hollow = max(r - .1, H + .16 - y);
    d = min(d, max(cr, -min(slot, hollow)));
  } else if (type == 2) {
    // Knight: a blocky head and snout, mirrored for the dark side.
    vec3 q = vec3(p.x, y - H, p.z * dir);
    vec3 q1 = q - vec3(0., .14, -.02); q1.yz *= rot(.35);
    vec3 q2 = q - vec3(0., .25, .1); q2.yz *= rot(-.5);
    float head = smin(sdBox(q1, vec3(.07, .16, .1)) - .03, sdBox(q2, vec3(.065, .06, .13)) - .025, .05);
    head = min(head, sdBox(q - vec3(0., .36, -.06), vec3(.05, .05, .02)));
    d = smin(d, head, .03);
  } else if (type == 3) {
    // Bishop: a tall cap with a slit and a bead on top.
    float head = length(vec3(p.x, (y - H - .17) * .72, p.z)) - .12;
    float slit = max(abs(dot(vec2(p.x, y - H - .2), vec2(.78, .62))) - .014, H + .15 - y);
    d = smin(d, max(head, -slit), .03);
    d = min(d, length(p - vec3(0., H + .37, 0.)) - .035);
  } else {
    // Queen and king: a flared crown; the queen's is pointed and carries a ball, the king's a cross.
    float flare = max(r - mix(.09, type == 4 ? .17 : .15, clamp((y - H) / .22, 0., 1.)), abs(y - H - .11) - .11);
    if (type == 4) {
      flare = max(flare, (y - H - .22 + .06 * abs(fract(ang * 8.) - .5) * 2.) * .8);
      d = smin(d, flare, .02);
      d = min(d, length(p - vec3(0., H + .27, 0.)) - .06);
    } else {
      d = smin(d, flare, .02);
      d = smin(d, length(p - vec3(0., H + .2, 0.)) - .08, .02);
      float crs = min(sdBox(p - vec3(0., H + .38, 0.), vec3(.025, .1, .025)), sdBox(p - vec3(0., H + .41, 0.), vec3(.08, .025, .025)));
      tip = step(crs, d) * step(H + .27, y);
      d = min(d, crs);
    }
  }
  return d;
}
// Each 1x1 cell only knows its own square and piece; the march never steps past a cell wall.
float map(vec3 p) {
  float d = p.y + 1.6;
  matId = 0.;
  tip = 0.;
  float box = sdBox(p - vec3(0., boxY.x, 0.), vec3(4. * spread + .3, boxY.y, 4. * spread + .3));
  if (box > .1) return min(d, box);
  vec2 c = clamp(floor(p.xz), -4., 3.);
  vec3 q = vec3(p.x - c.x - .5, p.y, p.z - c.y - .5);
  float iz = c.y + 4.;
  float parity = mod(c.x + c.y + 8., 2.);
  vec3 tq = q;
  if (iz > 1.5 && iz < 5.5) { vec2 fl = flipOf(c); tq.y -= fl.y; tq.yz *= rot(fl.x); }
  float sq = sdBox(tq, vec3(.47, .05, .47)) - .01;
  if (sq < d) {
    d = sq;
    float face = abs(tq.y) > .045 ? (tq.y > 0. ? parity : 1. - parity) : 2.;
    matId = face > 1.5 ? 3. : face > .5 ? 1. : 2.;
  }
  // The pieces sit on their own lattice, the board's scaled by spread: while they fly apart each still owns one
  // cell (wider than the piece turning in it), so the march can keep stepping cell by cell.
  vec2 pc = clamp(floor(p.xz / spread), -4., 3.);
  float jx = pc.x + 4., jz = pc.y + 4.;
  if (jz < 1.5 || jz > 5.5) {
    bool dark = jz > 5.5;
    int type = 0;
    if (jz < .5 || jz > 6.5) {
      float col = min(jx, 7. - jx);
      type = col < .5 ? 1 : col < 1.5 ? 2 : col < 2.5 ? 3 : jx < 3.5 ? 4 : 5;
    }
    vec3 r = vec3(p.x - (pc.x + .5) * spread, p.y - .06, p.z - (pc.y + .5) * spread);
    if (arc > 0.) {
      vec2 h = hash22(pc + uSeed * 7.);
      vec2 g = hash22(pc * 1.7 + 3.1);
      r.y -= arc * (.7 + 1.1 * h.x) + .45;
      // Whole turns about the piece's middle, so it lands upright.
      float turn = TAU * smoothstep(0., 1., flight);
      r.yz *= rot(turn * (g.x < .5 ? -1. : 1.));
      r.xy *= rot(turn * floor(g.y * 2.) * (h.y < .5 ? -1. : 1.));
      r.y += .45;
    }
    float pd = piece(r, type, dark ? -1. : 1.);
    if (pd < d) { d = pd; matId = dark ? 5. : 4.; } else tip = 0.;
  }
  return d;
}
vec3 normal(vec3 p) { vec2 e = vec2(.0015, 0); return normalize(vec3(map(p + e.xyy) - map(p - e.xyy), map(p + e.yxy) - map(p - e.yxy), map(p + e.yyx) - map(p - e.yyx))); }
float shadow(vec3 ro, vec3 rd) {
  float res = 1., d = .02;
  for (int i = 0; i < 48; i++) {
    vec3 p = ro + rd * d;
    float h = map(p);
    res = min(res, 10. * h / d);
    // Short steps through the board volume (cells only see themselves), long ones outside it.
    d += clamp(h, .02, p.y > -1.4 && p.y < boxY.x + boxY.y + .1 ? .1 : .6);
    if (res < .01 || d > 14.) break;
  }
  return clamp(res, 0., 1.);
}
void main() {
  vec2 uv = screenUv();
  // About one shot in three throws the pieces, a second or two in; they stay up for FLY seconds. Never on the
  // close-up of the king: from there they would only leave the frame.
  const float FLY = 4.;
  float since = step(hash11(uSeed * 71.3), .35) * float(uVariant != 2) * max(uShotT - .8 - 1.2 * hash11(uSeed * 53.1), 0.);
  flight = clamp(since / FLY, 0., 1.);
  arc = 4. * flight * (1. - flight);
  spread = 1. + .45 * arc;
  float top = 2.3 + 2.1 * arc;
  boxY = vec2((top - 1.3) * .5, (top + 1.3) * .5);
  // Slow motion: while they are up the whole scene (camera, turning squares) runs at a quarter of its speed.
  t = (uShotT - .75 * min(since, FLY)) * uPace + uSeed * 97.;
  float a = t * .05 + uSeed * 6.;
  vec3 ro; vec3 ta; float zoom = 1.4; float roll = 0.;
  if (uVariant == 0) {
    // Low dutch angle down the files, from behind the light army toward the dark one.
    ro = vec3(-3.2 + 1.4 * sin(a), 1.1, -7.2 + .6 * sin(t * .07));
    ta = vec3(.5, .2, 2.5);
    roll = .5 + .1 * sin(t * .2);
    zoom = 1.5;
  } else if (uVariant == 1) {
    // From above: the board as a graphic, turning.
    ro = vec3(2.6 * cos(a * 2.), 8.5, 2.6 * sin(a * 2.));
    ta = vec3(0.);
    roll = .3 * sin(t * .1);
    zoom = 1.6;
  } else if (uVariant == 2) {
    // Close on the dark king, looking up past its pawns into the white.
    ro = vec3(.5 + .7 * sin(a * 3.), 1.4, 1.2);
    ta = vec3(.5, .9, 3.5);
    roll = -.3;
    zoom = 1.8;
  } else {
    // Wide orbit: the board hangs over a white floor and its shadow stripes as the squares turn.
    ro = vec3(9. * cos(a), 5.5, 9. * sin(a));
    ta = vec3(0., -.6, 0.);
    roll = .35;
  }
  vec3 rd = rayDir(uv, ro, ta, zoom, roll);
  vec2 inv = 1. / (rd.xz + sign(rd.xz) * 1e-5 + 1e-7);
  float d = 0.; float hit = 0.;
  for (int i = 0; i < 128; i++) {
    vec3 p = ro + rd * d;
    float h = map(p);
    if (h < .001 * d + .001) { hit = 1.; break; }
    float s = h;
    if (abs(p.x) < 4.2 * spread && abs(p.z) < 4.2 * spread && p.y > -1.4 && p.y < top + .1) {
      // Stop at the next wall of either lattice (board squares, flying pieces).
      vec2 w = (floor(p.xz) + step(0., rd.xz) - p.xz) * inv;
      vec2 v = ((floor(p.xz / spread) + step(0., rd.xz)) * spread - p.xz) * inv;
      s = min(h, min(min(w.x, w.y), min(v.x, v.y)) + .01);
    }
    d += s;
    if (d > 40.) break;
  }
  // A blown-out white void, as high-key as truss.
  float sky = 1.08 + .12 * rd.y + .15 * uLevel;
  float l = sky;
  float accent = 0.;
  if (hit > 0.) {
    vec3 p = ro + rd * d;
    map(p);
    float m = matId;
    float crown = tip;
    vec3 n = normal(p);
    vec3 L = normalize(vec3(-.45, .75, .5));
    float sh = shadow(p + n * .01, L);
    float ao = clamp(.35 + map(p + n * .06) / .06 * .65, 0., 1.);
    float front = max(dot(n, L), 0.) * sh;
    float back = max(dot(-n, L), 0.);
    float rim = pow(1. - abs(dot(n, -rd)), 3.);
    float gloss = pow(max(dot(reflect(rd, n), L), 0.), 30.) * sh;
    if (m < .5) {
      // The floor: white, with the board's shadow cut into stripes by the turning squares.
      l = .32 + .85 * sh;
    } else if (m < 1.5) {
      l = (.25 + .95 * front) * ao + rim * .2;
    } else if (m < 2.5) {
      l = .03 + .1 * front * ao + gloss * .7;
    } else if (m < 3.5) {
      l = (.25 + .45 * front) * ao;
    } else if (m < 4.5) {
      // Light pieces: pale and translucent against the key light.
      l = (.2 + .9 * front + .35 * back) * ao + rim * .6;
    } else {
      // Dark pieces: hard silhouettes with a rim and a glossy highlight.
      l = .02 + .08 * front * ao + rim * .25 + gloss * .9;
    }
    accent = crown * (.2 + .6 * uKick);
    l = mix(l, sky, 1. - exp(-max(d - 6., 0.) * .05));
  }
  l += .025 * (fbm(uv * 4. + t * .2) - .5);
  outColor = vec4(l, accent, 0., 1.);
}
`;

export const ENDCARD = `${HEADER}
void main() {
  vec2 uv = screenUv();
  float t = T();
  float f = fbm(uv * 5. + vec2(0., t * .05));
  float l = f > .52 ? .35 : f > .44 ? .14 : .02;
  outColor = vec4(l, 0., 0., 1.);
}
`;

/** Trails: mixes the new scene frame over the previous output, slightly zoomed (motion smear). */
export const FEEDBACK = `#version 300 es
precision highp float;
uniform sampler2D uScene;
uniform sampler2D uPrev;
uniform vec2 uRes;
uniform float uTrail;
uniform float uZoom;
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec4 s = texture(uScene, uv);
  vec4 p = texture(uPrev, (uv - .5) / uZoom + .5);
  outColor = max(s, p * uTrail);
}
`;

/**
 * Dissolve between the outgoing (`uFrom`) and incoming (`uTo`) scene: a crossfade broken up by slow noise so it
 * melts rather than fades, with a little extra light in the middle of the change.
 */
export const TRANSITION_DISSOLVE = `#version 300 es
precision highp float;
uniform sampler2D uFrom;
uniform sampler2D uTo;
uniform vec2 uRes;
uniform float uProgress;
uniform float uTime;
out vec4 outColor;
float hash21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3. - 2. * f);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), u.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), u.x), u.y);
}
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec4 a = texture(uFrom, uv);
  vec4 b = texture(uTo, uv);
  float n = .6 * noise(uv * 5. + uTime * .2) + .4 * noise(uv * 13. - uTime * .3);
  float w = smoothstep(n - .35, n + .35, uProgress * 1.7 - .35);
  vec4 c = mix(a, b, w);
  c.r += .12 * sin(3.14159 * uProgress);
  outColor = c;
}
`;

/**
 * Glitch between the outgoing and incoming scene: horizontal bands slide sideways by noise (strongest mid-way)
 * and each band flips to the incoming shot at its own moment, all of them by the end. `uSlices` is the number
 * of bands, `uAmount` the widest slide as a fraction of the width.
 */
export const TRANSITION_GLITCH = `#version 300 es
precision highp float;
uniform sampler2D uFrom;
uniform sampler2D uTo;
uniform vec2 uRes;
uniform float uProgress;
uniform float uTime;
uniform float uSlices;
uniform float uAmount;
out vec4 outColor;
float hash21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  float row = floor(uv.y * uSlices);
  float tick = floor(uTime * 24.);
  float strength = sin(3.14159 * uProgress);
  float slide = (hash21(vec2(row, tick)) - .5) * 2. * uAmount * strength;
  vec2 suv = vec2(fract(uv.x + slide), uv.y);
  float flip = step(hash21(vec2(row, 7.7)), uProgress);
  outColor = mix(texture(uFrom, suv), texture(uTo, suv), flip);
}
`;

/** Pixelates both shots toward the midpoint, crossfading while the tiles are coarsest. */
export const TRANSITION_MOSAIC = `#version 300 es
precision highp float;
uniform sampler2D uFrom;
uniform sampler2D uTo;
uniform vec2 uRes;
uniform float uProgress;
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  if (uProgress <= 0.) { outColor = texture(uFrom, uv); return; }
  if (uProgress >= 1.) { outColor = texture(uTo, uv); return; }
  float envelope = sin(3.14159265 * uProgress);
  // Square tiles scale with the target's short edge; preserve sharp detail at the endpoints.
  float size = max(1., floor(min(uRes.x, uRes.y) * .085 * envelope * envelope));
  vec2 center = (floor(gl_FragCoord.xy / size) + .5) * size;
  vec2 sampleUv = clamp(center, vec2(.5), uRes - .5) / uRes;
  outColor = mix(texture(uFrom, sampleUv), texture(uTo, sampleUv), smoothstep(.25, .75, uProgress));
}
`;

/** Reveals sharp cells along diagonals, from the top-left to the bottom-right. */
export const TRANSITION_GRID = `#version 300 es
precision highp float;
uniform sampler2D uFrom;
uniform sampler2D uTo;
uniform vec2 uRes;
uniform float uProgress;
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  if (uProgress <= 0.) { outColor = texture(uFrom, uv); return; }
  if (uProgress >= 1.) { outColor = texture(uTo, uv); return; }
  const vec2 dimensions = vec2(12., 8.);
  vec2 cell = floor(vec2(uv.x, 1. - uv.y) * dimensions);
  // Cells on the same diagonal share a rank. Keep every threshold strictly between the endpoints.
  float threshold = (cell.x + cell.y + .5) / (dimensions.x + dimensions.y - 1.);
  outColor = uProgress >= threshold ? texture(uTo, uv) : texture(uFrom, uv);
}
`;

/** A plain linear crossfade: every pixel mixes the two shots by the progress, nothing else. */
export const TRANSITION_CROSSFADE = `#version 300 es
precision highp float;
uniform sampler2D uFrom;
uniform sampler2D uTo;
uniform vec2 uRes;
uniform float uProgress;
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  outColor = mix(texture(uFrom, uv), texture(uTo, uv), clamp(uProgress, 0., 1.));
}
`;

/** A dip: the outgoing shot fades to a tone (`uTone`: 0 black, 1 white) over the first half, the incoming one out of it. */
export const TRANSITION_DIP = `#version 300 es
precision highp float;
uniform sampler2D uFrom;
uniform sampler2D uTo;
uniform vec2 uRes;
uniform float uProgress;
uniform float uTone;
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec4 tone = vec4(uTone, 0., 0., 1.);
  float p = clamp(uProgress, 0., 1.);
  outColor = p < .5 ? mix(texture(uFrom, uv), tone, p * 2.) : mix(tone, texture(uTo, uv), p * 2. - 1.);
}
`;

/**
 * A stutter: whole frames flicker between the two shots (and now and then black) at `uRate` frames a second,
 * the incoming shot winning more of them as it goes, all of them by the end. The reference's single-frame bursts.
 */
export const TRANSITION_STUTTER = `#version 300 es
precision highp float;
uniform sampler2D uFrom;
uniform sampler2D uTo;
uniform vec2 uRes;
uniform float uProgress;
uniform float uTime;
uniform float uRate;
out vec4 outColor;
float hash21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  float p = clamp(uProgress, 0., 1.);
  float tick = floor(uTime * uRate);
  float r = hash21(vec2(tick, 5.3));
  float dark = step(.84, hash21(vec2(tick, 9.1))) * step(p, .85);
  vec4 c = r < p * 1.2 - .1 || p >= .9 ? texture(uTo, uv) : texture(uFrom, uv);
  outColor = mix(c, vec4(0., 0., 0., 1.), dark);
}
`;

/** Bright-pass + downsample. */
export const BRIGHT = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uRes;
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec4 c = texture(uSrc, uv);
  outColor = vec4(max(c.r - .7, 0.), c.g, 0., 1.);
}
`;

/** Separable blur; `uDir` picks the axis and spread (wide horizontal = anamorphic streak). */
export const BLUR = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uRes;
uniform vec2 uDir;
out vec4 outColor;
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec4 s = texture(uSrc, uv) * .2;
  for (int i = 1; i < 8; i++) {
    float fi = float(i);
    float w = exp(-fi * fi / 18.) * .2;
    s += (texture(uSrc, uv + uDir * fi / uRes) + texture(uSrc, uv - uDir * fi / uRes)) * w;
  }
  outColor = s;
}
`;
