// The floor: dark and glossy, a fine 10 cm grid, the distance rings every 50 cm
// from the sensors, the eight sectors, and the alert ring (which ripples when
// the slider moves). One shader; the reflection comes from mirror.js.

import { Mesh, PlaneGeometry, ShaderMaterial, Vector2 } from 'three';
import { lin, BG, HAT_R } from './shared.js';

const VERT = /* glsl */`
uniform mat4 uMirrorMatrix;
varying vec2 vP;
varying vec3 vW;
varying vec4 vM;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vP = w.xz;
  vW = w.xyz;
  vM = uMirrorMatrix * w;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

const FRAG = /* glsl */`
float sq(float x) { return x * x; }
uniform float uR, uHatR, uAlert, uAlertKick, uSel, uHover, uReveal, uMirrorOn, uGlossy, uTime;
uniform vec3 uBg, uInk, uAccent;
uniform sampler2D tMirror;
uniform vec2 uMirrorPx;
varying vec2 vP;
varying vec3 vW;
varying vec4 vM;

float lineAA(float d, float w) { float f = fwidth(d); return 1.0 - smoothstep(w, w + f * 1.5, abs(d)); }

void main() {
  float r = length(vP);
  float ang = atan(vP.x, -vP.y + 1e-5);          // 0 at the front, clockwise seen from above (never atan(0, 0))
  if (ang < 0.0) ang += 6.2831853;
  float u = (ang + 0.3926991) / 0.7853982;       // sector coordinate: sensor k owns [k, k + 1)
  float sec = mod(floor(u), 8.0);
  float fu = fract(u);
  float edgeArc = min(fu, 1.0 - fu) * 0.7853982 * r;
  float rr = r - uR;                             // distance from the sensors' ring, in cm
  float inField = step(2.0, rr) * (1.0 - smoothstep(200.0, 214.0, rr));
  float far = 1.0 - smoothstep(uR + 150.0, uR + 520.0, r);

  vec3 V = normalize(cameraPosition - vW);
  float ndv = max(V.y, 0.0);
  float fres = 0.04 + 0.96 * pow(max(1.0 - ndv, 0.0), 5.0);

  // the studio: a soft pool of light round the hat, falling off into the dark
  vec3 col = uBg + vec3(0.016, 0.0155, 0.015) * exp(-r * r / 52000.0);

  // the reflection, blurred more the further it is from the floor contact
  // (only where the point is in front of the mirrored camera: w > 0, so the division stays finite)
  if (uMirrorOn > 0.5 && vM.w > 1e-3) {
    vec2 uv = vM.xy / vM.w;
    vec2 px = uMirrorPx * (1.5 + 2.5 * clamp(r / 400.0, 0.0, 1.0));
    vec3 m = texture2D(tMirror, uv).rgb * 0.36;
    m += texture2D(tMirror, uv + vec2( px.x,  px.y)).rgb * 0.16;
    m += texture2D(tMirror, uv + vec2(-px.x,  px.y)).rgb * 0.16;
    m += texture2D(tMirror, uv + vec2( px.x, -px.y)).rgb * 0.16;
    m += texture2D(tMirror, uv + vec2(-px.x, -px.y)).rgb * 0.16;
    col += m * mix(0.24, 0.7, fres) * uGlossy;
  }

  // contact shadow: the floor darkens where the hat stands on it
  float cs = exp(-max(r - uHatR, 0.0) / 9.0) * step(uHatR - 2.0, r);
  col *= 1.0 - 0.7 * cs;

  // the fine grid, 10 cm squares; it fades where its lines would shimmer
  vec2 gq = vP / 10.0;
  vec2 gw = fwidth(gq);
  vec2 gl = abs(fract(gq - 0.5) - 0.5) / max(gw, vec2(1e-4));
  float grid = (1.0 - min(min(gl.x, gl.y), 1.0)) * (1.0 - smoothstep(0.18, 0.45, max(gw.x, gw.y)));
  col += uInk * grid * 0.010 * far;

  // distance rings every 50 cm from the sensors, finer ones every 25 cm
  float major = 0.0, minor = 0.0;
  for (int k = 1; k <= 4; k++) major = max(major, lineAA(rr - 50.0 * float(k), 0.5));
  for (int k = 0; k < 4; k++) minor = max(minor, lineAA(rr - 25.0 - 50.0 * float(k), 0.3));
  col += uInk * (major * 0.085 + minor * 0.03) * far;
  // sector edges halfway between two sensors
  col += uInk * lineAA(edgeArc, 0.35) * 0.035 * inField;

  // hovered and chosen sectors
  float hov = 1.0 - step(0.5, abs(sec - uHover));
  float chosen = 1.0 - step(0.5, abs(sec - uSel));
  col += uInk * 0.016 * hov * inField * (0.6 + 0.4 * (1.0 - rr / 214.0));
  col += uAccent * (0.035 * inField + lineAA(edgeArc, 0.5) * 0.4 * inField) * chosen;

  // the alert distance: a crisp line in the accent, a soft band inside it, and a ripple when it moves
  float ar = uR + uAlert;
  float kick = exp(-uAlertKick * 2.6);
  col += uAccent * lineAA(r - ar, 0.75) * (0.9 + 1.6 * kick);
  // (max(.., 0): far outside the ring the exponent would overflow to infinity, and infinity times 0 is NaN)
  col += uAccent * 0.05 * step(r, ar) * step(uR, r) * exp(-max(ar - r, 0.0) / 20.0);
  float wave = uAlertKick * 120.0;
  float rip = exp(-sq((r - ar - wave) / 3.0)) + exp(-sq((r - ar + wave) / 3.0)) * step(uR, ar - wave);
  col += uAccent * rip * kick * 0.55;

  // start-up: the floor appears from the hat outwards
  float reveal = 1.0 - smoothstep(uReveal - 60.0, uReveal, r);
  col = mix(uBg, col, reveal);

  gl_FragColor = vec4(col, 1.0);
}`;

export function createFloor(mirror) {
  const uniforms = {
    uR: { value: 52 }, uHatR: { value: HAT_R }, uAlert: { value: 100 }, uAlertKick: { value: 99 },
    uSel: { value: -1 }, uHover: { value: -1 }, uReveal: { value: 1e5 }, uTime: { value: 0 },
    uMirrorOn: { value: 1 }, uGlossy: { value: 1 },
    uBg: { value: lin(BG) }, uInk: { value: lin('#f2f2f2') }, uAccent: { value: lin('#a08672') },
    tMirror: { value: mirror.target.texture }, uMirrorMatrix: { value: mirror.matrix }, uMirrorPx: { value: new Vector2(1 / 512, 1 / 512) },
  };
  const mesh = new Mesh(new PlaneGeometry(6000, 6000).rotateX(-Math.PI / 2), new ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG }));
  mesh.renderOrder = 0;
  mesh.name = 'floor';
  return {
    mesh,
    uniforms,
    resize(w, h) { uniforms.uMirrorPx.value.set(1 / Math.max(2, w * mirror.scale), 1 / Math.max(2, h * mirror.scale)); },
  };
}
