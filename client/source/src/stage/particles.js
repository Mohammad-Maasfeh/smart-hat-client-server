// Fine dust drifting outward inside the beams (one draw call for all eight),
// and the rings that run across the floor from a motor while it buzzes.

import {
  BufferGeometry, Float32BufferAttribute, Points, ShaderMaterial, AdditiveBlending, Sphere, Vector3, Color,
  Mesh, PlaneGeometry, Group,
} from 'three';
import { HAT_R, SENSOR_Y, dirOf, easeOutCubic } from './shared.js';

const DUST_VERT = /* glsl */`
attribute float aBeam;
attribute vec4 aSeed;
uniform float uLen[8];
uniform float uHalf[8];
uniform vec3 uCol[8];
uniform float uI[8];
uniform float uNo[8];
uniform float uRev[8];
uniform float uTime, uScale, uR, uY, uStill;
varying vec3 vC;
varying float vA;
void main() {
  int b = int(aBeam + 0.5);
  float ang = float(b) * 0.7853982;
  vec3 dir = vec3(sin(ang), 0.0, -cos(ang));
  vec3 side = vec3(cos(ang), 0.0, sin(ang));
  float u = fract(aSeed.x + uTime * (0.012 + 0.02 * aSeed.w));
  float d = u * 215.0;
  float spread = tan(uHalf[b]) * d * 0.9;
  vec3 p = dir * (uR + d) + side * (aSeed.y * spread) + vec3(0.0, uY + aSeed.z * spread * 0.55, 0.0);
  p += side * sin(uTime * 0.6 + aSeed.w * 30.0) * 1.2 * (1.0 - uStill);
  float inside = 1.0 - smoothstep(uLen[b] - 6.0, uLen[b], d);
  float tw = 0.5 + 0.5 * sin(uTime * (1.5 + aSeed.w * 2.5) + aSeed.x * 40.0);
  vA = inside * smoothstep(4.0, 18.0, d) * (0.25 + 0.75 * tw) * uI[b] * uRev[b] * mix(1.0, 1.0 - u, uNo[b]) * 0.6;
  vC = uCol[b];
  vec4 mv = viewMatrix * vec4(p, 1.0);
  // a grain right in front of the camera (the wearer's view) would be a large blur: keep it small and fade it out
  gl_PointSize = min((0.8 + 1.3 * aSeed.w) * uScale / max(1.0, -mv.z), 7.0);
  vA *= smoothstep(25.0, 80.0, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const DUST_FRAG = /* glsl */`
varying vec3 vC;
varying float vA;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float a = smoothstep(0.25, 0.0, dot(q, q)) * vA;
  gl_FragColor = vec4(vC * a, 1.0);
}`;

export function createDust(count, rVis) {
  const geo = new BufferGeometry();
  const beam = new Float32Array(count);
  const seed = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    beam[i] = i % 8;
    const rr = Math.sqrt(Math.random());
    const th = Math.random() * Math.PI * 2;
    seed[i * 4] = Math.random();
    seed[i * 4 + 1] = rr * Math.cos(th);
    seed[i * 4 + 2] = rr * Math.sin(th);
    seed[i * 4 + 3] = Math.random();
  }
  geo.setAttribute('position', new Float32BufferAttribute(new Float32Array(count * 3), 3));
  geo.setAttribute('aBeam', new Float32BufferAttribute(beam, 1));
  geo.setAttribute('aSeed', new Float32BufferAttribute(seed, 4));
  geo.boundingSphere = new Sphere(new Vector3(), 400);
  const uniforms = {
    uLen: { value: new Array(8).fill(200) }, uHalf: { value: new Array(8).fill(0.26) },
    uCol: { value: Array.from({ length: 8 }, () => new Color(1, 1, 1)) }, uI: { value: new Array(8).fill(1) },
    uNo: { value: new Array(8).fill(1) }, uRev: { value: new Array(8).fill(1) },
    uTime: { value: 0 }, uScale: { value: 1000 }, uR: { value: rVis }, uY: { value: SENSOR_Y }, uStill: { value: 0 },
  };
  const points = new Points(geo, new ShaderMaterial({ uniforms, vertexShader: DUST_VERT, fragmentShader: DUST_FRAG, transparent: true, depthWrite: false, blending: AdditiveBlending }));
  points.frustumCulled = false;
  points.renderOrder = 4;
  // a slower device draws fewer grains
  function setCount(n) { geo.setDrawRange(0, Math.max(8, Math.min(count, n))); }
  return { points, uniforms, setCount };
}

// ---- the motor rings: a pool of flat quads; each draws one crisp ring of a set width at any size
const RING_VERT = /* glsl */`
varying vec2 vQ;
void main() {
  vQ = position.xy;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const RING_FRAG = /* glsl */`
float sq(float x) { return x * x; }
uniform vec3 uCol;
uniform float uRad, uA;
varying vec2 vQ;
void main() {
  float d = length(vQ) * uRad;           // the quad is 1 unit; scaled to the ring's radius in the mesh
  float ring = exp(-sq((d - uRad) / 0.7));
  float inner = smoothstep(uRad * 0.4, uRad, d) * 0.08 * step(d, uRad);
  gl_FragColor = vec4(uCol * (ring + inner) * uA, 1.0);
}`;

export function createBursts(size = 36) {
  const group = new Group();
  group.name = 'bursts';
  // one quad for all rings; the mesh lies it flat on the floor, the shader reads its own x-y
  const flat = new PlaneGeometry(2.4, 2.4);
  const pool = [];
  for (let k = 0; k < size; k++) {
    const u = { uCol: { value: new Color() }, uRad: { value: 4 }, uA: { value: 0 } };
    const m = new Mesh(flat, new ShaderMaterial({ uniforms: u, vertexShader: RING_VERT, fragmentShader: RING_FRAG, transparent: true, depthWrite: false, blending: AdditiveBlending }));
    m.rotation.x = -Math.PI / 2;
    m.visible = false;
    m.renderOrder = 5;
    m.userData = { age: 1, life: 0.9, level: 1, delay: 0, reach: 30 };
    group.add(m);
    pool.push({ m, u });
  }
  let next = 0;
  // i: motor; col: a three colour (linear, may be over 1 for bloom); level 0..1; delay in s;
  // reach: how far the ring runs across the floor, in cm (a Test press runs further, so it is seen)
  function emit(i, col, level, delay = 0, reach = 30) {
    const p = pool[next];
    next = (next + 1) % pool.length;
    const [dx, dz] = dirOf(i);
    p.m.position.set(dx * (HAT_R + 0.6), 0.6, dz * (HAT_R + 0.6));
    p.u.uCol.value.copy(col);
    p.m.userData.age = 0;
    p.m.userData.level = level;
    p.m.userData.delay = delay;
    p.m.userData.reach = reach;
    p.m.userData.life = 0.5 + reach / 75;      // 0.9 s for the usual 30 cm ring
    p.m.visible = true;
  }
  function update(dt, still) {
    for (const p of pool) {
      if (!p.m.visible) continue;
      const d = p.m.userData;
      if (d.delay > 0) { d.delay -= dt; p.u.uA.value = 0; continue; }
      d.age += dt / d.life;
      if (d.age >= 1 || still) { p.m.visible = false; continue; }
      const r = 3 + d.reach * easeOutCubic(d.age);
      p.m.scale.setScalar(r);
      p.u.uRad.value = r;
      p.u.uA.value = Math.pow(1 - d.age, 1.6) * (0.35 + 0.65 * d.level);
    }
  }
  return { group, emit, update };
}
