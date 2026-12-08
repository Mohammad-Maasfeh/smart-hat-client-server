// In simulation, the things the virtual hat is "seeing" (the wall, a person
// walking past, a chair) drawn as faint holograms, so the beams visibly hit
// something. Read from the simulation's world; nothing in it is changed.
// The world is in cm with the head at (0, 0) and the sensors 14 cm out; the
// stage draws the sensors further out (rVis), so every point moves out by the
// same amount along its own direction: an echo then lands exactly on its object.

import { Group, Mesh, BufferGeometry, BufferAttribute, CapsuleGeometry, BoxGeometry, ShaderMaterial, AdditiveBlending, DoubleSide } from 'three';
import { lin, approach } from './shared.js';

const SENSOR_R_CM = 14;   // the real distance of the sensors from the centre of the head (sim.js)
const WALL_H = 42;
const WALL_STEPS = 48;

const VERT = /* glsl */`
varying vec3 vN;
varying vec3 vV;
varying vec3 vW;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vec4 mv = viewMatrix * w;
  vN = normalize(mat3(modelMatrix) * normal);
  vV = normalize(cameraPosition - w.xyz);
  vW = w.xyz;
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = /* glsl */`
uniform vec3 uCol;
uniform float uA, uTop, uBody;
varying vec3 vN;
varying vec3 vV;
varying vec3 vW;
void main() {
  float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
  float edge = pow(max(f, 0.0), 2.2);
  float lines = smoothstep(0.7, 1.0, fract(vW.y / 3.0));
  float fade = 1.0 - smoothstep(300.0, 470.0, length(vW.xz));
  float foot = 1.0 - smoothstep(0.0, 2.5, vW.y);
  float top = 1.0 - smoothstep(0.0, 1.4, abs(vW.y - uTop));
  float rise = 1.0 - 0.55 * clamp(vW.y / uTop, 0.0, 1.0);
  float a = ((0.07 + 0.1 * lines) * rise * uBody + 0.34 * edge + 0.5 * foot + 0.32 * top) * uA * fade;
  gl_FragColor = vec4(uCol * a, 1.0);
}`;

export function createGhosts(rVis) {
  const group = new Group();
  group.name = 'ghosts';
  // top: the object's height; body: how much its face shows (the long wall's face is kept faint)
  const mat = (top, body = 1) => new ShaderMaterial({
    uniforms: { uCol: { value: lin('#9aa6ae') }, uA: { value: 0 }, uTop: { value: top }, uBody: { value: body } },
    vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
  });
  const map = (xw, yw, out) => {
    const a = Math.atan2(xw, yw);
    const R = rVis + (Math.hypot(xw, yw) - SENSOR_R_CM);
    out[0] = Math.sin(a) * R; out[1] = -Math.cos(a) * R;
    return out;
  };

  // the wall: a ribbon through the mapped points of a straight wall
  const wallGeo = new BufferGeometry();
  const wallPos = new Float32Array((WALL_STEPS + 1) * 2 * 3);
  // BufferAttribute keeps these very arrays (Float32BufferAttribute would copy them), so placeWall's writes reach the GPU
  wallGeo.setAttribute('position', new BufferAttribute(wallPos, 3));
  const wallNrm = new Float32Array(wallPos.length);
  wallGeo.setAttribute('normal', new BufferAttribute(wallNrm, 3));
  const idx = [];
  for (let k = 0; k < WALL_STEPS; k++) { const a = k * 2; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  wallGeo.setIndex(idx);
  const wall = new Mesh(wallGeo, mat(WALL_H, 0.45));
  wall.frustumCulled = false;
  wall.renderOrder = 1;
  const person = new Mesh(new CapsuleGeometry(20, 30, 6, 24), mat(70));
  person.position.y = 35;
  person.renderOrder = 1;
  const chair = new Mesh(new BoxGeometry(34, 28, 34), mat(28));
  chair.position.y = 14;
  chair.renderOrder = 1;
  group.add(wall, person, chair);
  const items = { wall: { m: wall, a: 0 }, person: { m: person, a: 0 }, chair: { m: chair, a: 0 } };

  const p = [0, 0];
  let lastWallY = NaN;
  function placeWall(y) {
    if (Math.abs(y - lastWallY) < 0.05) return;
    lastWallY = y;
    for (let k = 0; k <= WALL_STEPS; k++) {
      const xw = -460 + (920 * k) / WALL_STEPS;
      map(xw, y, p);
      const o = k * 6;
      wallPos[o] = p[0]; wallPos[o + 1] = 0; wallPos[o + 2] = p[1];
      wallPos[o + 3] = p[0]; wallPos[o + 4] = WALL_H; wallPos[o + 5] = p[1];
    }
    // normals: across the ribbon, on the floor
    for (let k = 0; k <= WALL_STEPS; k++) {
      const k0 = Math.max(0, k - 1), k1 = Math.min(WALL_STEPS, k + 1);
      const tx = wallPos[k1 * 6] - wallPos[k0 * 6], tz = wallPos[k1 * 6 + 2] - wallPos[k0 * 6 + 2];
      const l = Math.hypot(tx, tz) || 1;
      for (const o of [k * 6, k * 6 + 3]) { wallNrm[o] = -tz / l; wallNrm[o + 1] = 0; wallNrm[o + 2] = tx / l; }
    }
    wallGeo.attributes.position.needsUpdate = true;
    wallGeo.attributes.normal.needsUpdate = true;
  }

  // objects: the simulation's list ({ kind: 'wall', y } or { kind: 'circle', x, y, r }), or null when live
  function update(objects, dt) {
    let hasWall = false, hasPerson = false, hasChair = false;
    if (objects) {
      for (const o of objects) {
        if (o.kind === 'wall') { hasWall = true; placeWall(o.y); }
        else if (o.x < 0) { hasPerson = true; map(o.x, o.y, p); person.position.x = p[0]; person.position.z = p[1]; }
        else { hasChair = true; map(o.x, o.y, p); chair.position.x = p[0]; chair.position.z = p[1]; chair.rotation.y = Math.atan2(o.x, o.y); }
      }
    }
    for (const [k, on] of [['wall', hasWall], ['person', hasPerson], ['chair', hasChair]]) {
      const it = items[k];
      it.a = dt > 0 ? approach(it.a, on ? 1 : 0, 6, dt) : (on ? 1 : 0);
      it.m.visible = it.a > 0.01;
      it.m.material.uniforms.uA.value = it.a;
    }
  }

  return { group, update };
}
