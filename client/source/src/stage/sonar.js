// The eight sonar beams. Each is a soft cone in the air (fresnel edges, mist
// from 3D noise, scan bands travelling outward, an echo pulse flying back to
// the head when something is close) and its footprint on the floor (the same
// bands, and a bright arc where the echo came from). Additive, so they glow.

import { Group, Mesh, ConeGeometry, RingGeometry, ShaderMaterial, AdditiveBlending, DoubleSide, Color } from 'three';
import { NOISE_GLSL, SENSOR_Y, fromSrgb, lin } from './shared.js';

const SCAN_SPEED = 85;   // cm a second: the bands move out like the sound does (slowed down a great deal)
const SCAN_GAP = 32;     // cm between two bands

const CONE_VERT = /* glsl */`
varying vec3 vN;
varying vec3 vV;
varying vec3 vW;
varying float vX;
varying float vDepth;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vec4 mv = viewMatrix * w;
  vN = normalize(normalMatrix * normal);
  vV = normalize(-mv.xyz);
  vW = w.xyz;
  vX = position.x;
  vDepth = -mv.z;
  gl_Position = projectionMatrix * mv;
}`;

const CONE_FRAG = /* glsl */`
uniform vec3 uCol, uPingCol;
uniform float uLen, uTime, uI, uHot, uNoEcho, uEcho, uRipple, uPhase, uReveal, uHover, uPing, uPingA, uStill;
varying vec3 vN;
varying vec3 vV;
varying vec3 vW;
varying float vX;
varying float vDepth;
${NOISE_GLSL}
void main() {
  float d = vX * uLen;
  float facing = abs(dot(normalize(vN), normalize(vV)));
  float edge = pow(max(1.0 - facing, 0.0), 2.2);
  float body = smoothstep(2.0, 14.0, d) * (1.0 - smoothstep(uLen - 3.0, uLen + 0.5, d));
  body *= mix(1.0, pow(max(1.0 - vX, 0.0), 1.3), uNoEcho);
  float n1 = vnoise(vW * 0.045 + vec3(0.0, uTime * 0.12, -uTime * 0.35));
  float n2 = vnoise(vW * 0.11 - vec3(uTime * 0.2, 0.0, 0.0));
  float mist = 0.35 + 0.65 * (n1 * 0.7 + n2 * 0.3);
  float s = fract((d - uTime * ${SCAN_SPEED.toFixed(1)}) / ${SCAN_GAP.toFixed(1)});
  float scan = smoothstep(0.0, 0.04, s) * (1.0 - smoothstep(0.04, 0.17, s)) * (1.0 - uStill);
  float pulse = exp(-sq((d - uLen * (1.0 - uPhase)) / 3.2)) * uRipple * smoothstep(0.0, 0.12, uPhase);
  float hit = exp(-sq((d - uLen) / 4.0)) * uEcho * (1.0 - uNoEcho);
  // the wake-up ping: runs out along the beam as far as its echo, no brighter than the beam is shown yet
  float ping = exp(-sq((d - uPing) / 5.0)) * uPingA * (1.0 - smoothstep(uLen - 3.0, uLen + 0.5, d)) * (0.4 + 0.6 * uReveal);
  float a = (0.035 * mist + 0.28 * edge * (0.6 + 0.4 * mist)) * body;
  a += scan * body * (0.09 + 0.32 * edge) * uHot;
  a += pulse * (0.4 + 0.9 * edge) * uHot;
  a += hit * (0.22 + 0.6 * edge) * uHot;
  a *= uI * uReveal * (1.0 + 0.7 * uHover);
  float nearCam = 0.25 + 0.75 * smoothstep(30.0, 140.0, vDepth);
  // (mostly on the outline: a pulse running along the beam, never a hoop hanging in the air)
  gl_FragColor = vec4((uCol * a + uPingCol * ping * (0.25 + edge) * 1.6) * nearCam, 1.0);
}`;

const FAN_VERT = /* glsl */`
varying vec2 vL;
void main() {
  vL = vec2(position.x, -position.z);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FAN_FRAG = /* glsl */`
float sq(float x) { return x * x; }
uniform vec3 uCol, uPingCol;
uniform float uLen, uHalf, uNoEcho, uRipple, uPhase, uEcho, uBreath, uReveal, uI, uHot, uTime, uStill, uPing, uPingA, uHover;
varying vec2 vL;
void main() {
  float r = length(vL);
  float ang = abs(atan(vL.y, vL.x));
  float angM = 1.0 - smoothstep(uHalf * 0.55, uHalf, ang);
  float t = clamp(r / max(uLen, 1.0), 0.0, 1.0);
  float inside = 1.0 - smoothstep(uLen - 1.5, uLen + 0.6, r);
  float body = mix(0.03, 0.09, t) * inside;
  body *= mix(1.0, (1.0 - t) * 0.8, uNoEcho);
  float s = fract((r - uTime * ${SCAN_SPEED.toFixed(1)}) / ${SCAN_GAP.toFixed(1)});
  float scan = smoothstep(0.0, 0.04, s) * (1.0 - smoothstep(0.04, 0.17, s)) * (1.0 - uStill) * inside;
  float arcW = 1.0 - smoothstep(uHalf * 0.85, uHalf * 1.08, ang);
  float arc = exp(-sq((r - uLen) / 1.6)) * uEcho * arcW * (1.0 - uNoEcho);
  float rip = exp(-sq((r - uLen * (1.0 - uPhase)) / 2.4)) * uRipple * inside * smoothstep(0.0, 0.12, uPhase);
  float a = (body * uBreath + scan * 0.09 * uHot + rip * 0.32 * uHot) * angM + arc * (0.45 + 0.9 * uHot);
  a *= uI * uReveal * smoothstep(1.0, 6.0, r) * (1.0 + 0.5 * uHover);
  float ping = exp(-sq((r - uPing) / 4.0)) * uPingA * (1.0 - smoothstep(uHalf * 0.7, uHalf * 1.1, ang)) * (1.0 - smoothstep(uLen - 3.0, uLen + 0.5, r)) * (0.4 + 0.6 * uReveal);
  gl_FragColor = vec4(uCol * a + uPingCol * ping * 1.6, 1.0);
}`;

// how hot each state burns: the bands, pulse and echo arc of a near or dangerous beam pass the
// bloom threshold; calm beams stay under it
const HOT = { clear: 0.55, far: 0.75, near: 1.7, danger: 2.8, fault: 0 };
const INTENSITY = { clear: 1, far: 1, near: 1.12, danger: 1.28, fault: 0.35 };

export function createSonar(rVis, maxRange) {
  const group = new Group();
  group.name = 'sonar';
  const coneGeo = new ConeGeometry(1, 1, 48, 20, true).translate(0, -0.5, 0).rotateZ(Math.PI / 2);
  const fanGeo = new RingGeometry(0.5, maxRange + 8, 48, 1, -0.4, 0.8).rotateX(-Math.PI / 2);
  const accent = lin('#c8ab93');
  const beams = [];
  for (let i = 0; i < 8; i++) {
    const g = new Group();
    const a = (i * Math.PI) / 4;
    g.position.set(Math.sin(a) * rVis, 0, -Math.cos(a) * rVis);
    g.rotation.y = Math.PI / 2 - a;
    const shared = {
      uCol: { value: new Color(1, 1, 1) }, uPingCol: { value: accent }, uLen: { value: maxRange }, uTime: { value: 0 },
      uI: { value: 1 }, uHot: { value: 0.55 }, uNoEcho: { value: 1 }, uEcho: { value: 0 }, uRipple: { value: 0 }, uPhase: { value: 0 },
      uReveal: { value: 1 }, uHover: { value: 0 }, uPing: { value: -20 }, uPingA: { value: 0 }, uStill: { value: 0 },
    };
    const fanU = { ...shared, uHalf: { value: 0.26 }, uBreath: { value: 1 } };
    const fan = new Mesh(fanGeo, new ShaderMaterial({ uniforms: fanU, vertexShader: FAN_VERT, fragmentShader: FAN_FRAG, transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide }));
    fan.position.y = 0.35;
    fan.renderOrder = 2;
    g.add(fan);
    const cone = new Mesh(coneGeo, new ShaderMaterial({ uniforms: shared, vertexShader: CONE_VERT, fragmentShader: CONE_FRAG, transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide }));
    cone.position.y = SENSOR_Y;
    cone.renderOrder = 3;
    g.add(cone);
    group.add(g);
    beams.push({ g, cone, fan, u: shared, fu: fanU });
  }

  const tmp = new Color();
  // b: the model's beam; o: { time, still, reveal, hover, ping, pingA }
  function updateBeam(i, b, o) {
    const B = beams[i];
    fromSrgb(b.col, tmp);
    B.u.uCol.value.copy(tmp);
    B.u.uLen.value = b.len.x;
    B.u.uNoEcho.value = b.noEcho.x;
    B.u.uEcho.value = b.echo;
    B.u.uRipple.value = o.still ? 0 : b.ripple.x;
    B.u.uPhase.value = b.phase;
    B.u.uTime.value = o.time;
    B.u.uStill.value = o.still ? 1 : 0;
    B.u.uI.value = INTENSITY[b.zone] ?? 1;
    B.u.uHot.value = HOT[b.zone] ?? 0.55;
    B.u.uReveal.value = o.reveal;
    B.u.uHover.value = o.hover;
    B.u.uPing.value = o.ping;
    B.u.uPingA.value = o.pingA;
    B.fu.uHalf.value = b.half.x;
    B.fu.uBreath.value = b.breath;
    // the cone's size: as long as the echo distance, as wide as the beam (a little flatter than round)
    const L = Math.max(1, b.len.x);
    const rad = Math.max(0.5, Math.tan(b.half.x) * L * 0.92);
    B.cone.scale.set(L, rad * 0.55, rad);
  }

  return { group, beams, updateBeam };
}
