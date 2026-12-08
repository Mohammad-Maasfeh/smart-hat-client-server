// "Future plan": a 3D model of the whole hat as we plan it, drawn with three.js, and a short story of what our
// vision app does today on a laptop. future.js runs this file only when the section comes near the screen.
//
// The hat: a hard hat shell with its eight HC-SR04 sensors round the lower part, one every 45 degrees (S1 at the
// forehead), the eight vibration motors on the headband inside, and our webcam (a Thronmax Stream Go X1 Pro, a
// small rectangular webcam) on a clip at the front, just above S1, looking forward. Its view is drawn as a soft
// cone, 82 degrees wide and about 2.5 m long. As on the page's first 3D picture, the hat is drawn about 3.3 times
// its real size (so its parts read) while distances are in real cm, and the things it sees are faint holograms.
// The webcam's picture is 16:9, so its view is 82 degrees wide and about 52 degrees tall; the webcam looks forward
// and a little down (18 degrees), as it must to see the floor a step or two ahead.
//
// The story loops through three scenes of 8 s: stairs going down appear ahead, then a chair, then the walls of a
// corridor. In each, a bright ring runs along the cone (the webcam's picture is being read), the cone lights up
// the thing, and the voice says what it is. Stairs and corridors are told apart by DINOv2 + SVM, which names the
// whole picture (the cone lights as a whole); obstacles by YOLO11n, which puts a box round the thing (the chair).
//
// The camera turns slowly round the hat; a drag turns it by hand. It draws only while it is on screen. With
// reduced motion nothing moves by itself: each scene is one still picture.

import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, Vector3, Vector4, MathUtils,
  LatheGeometry, CylinderGeometry, BoxGeometry, SphereGeometry, TorusGeometry, PlaneGeometry, ConeGeometry, TubeGeometry,
  BufferGeometry, Float32BufferAttribute, Vector2, CatmullRomCurve3,
  MeshPhysicalMaterial, MeshStandardMaterial, MeshBasicMaterial, ShaderMaterial, LineSegments, LineBasicMaterial,
  CanvasTexture, SRGBColorSpace, DirectionalLight, HemisphereLight, PMREMGenerator, AdditiveBlending, DoubleSide, ACESFilmicToneMapping,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { lin } from './stage/shared.js';

const BG = '#111111';           // the page's ground: the canvas clears to it
const FOV = 30;
const SCENE_S = 8;              // each scene lasts 8 s
const SCENES = 3;
const STORY_S = SCENE_S * SCENES;
const STILL_T = 4.2;            // the moment shown when the story does not play (the thing seen, the voice on)
const ORBIT_S = 90;             // one slow turn round the hat

// the hat (drawn about 3.3 times its real size, like the first 3D picture on the page)
const RIM_Y = 36;               // the shell's rim, above the floor
const RX = 47, RZ = 53;         // the shell's half width and half length at the rim (a hard hat is longer than wide)
const SH = 50;                  // the shell's height above the rim
const SENSOR_UP = 11;           // the sensors' height above the rim
// the webcam's clip sits at the front of the shell, this high above the rim (S1 is under it)
const CAM_UP = 27;

// the webcam's view: 82 degrees wide, about 2.5 m long; 16:9, so about 52 degrees tall; tipped 18 degrees down
const CONE_DEG = 82;
const CONE_LEN = 250;
const TAN_H = Math.tan(MathUtils.degToRad(CONE_DEG / 2));
const TAN_V = TAN_H * 9 / 16;
const TILT = MathUtils.degToRad(18);

// the things it sees (real distances in cm, ahead of the hat; the front is -z)
const STAIR = { x: 78, z0: -128, tread: 22, rise: 10, n: 9 };
const CHAIR = { x: -10, z: -186 };
const HALL = { x: 134, z0: 230, z1: -560, h: 96 };

// a colour as the screen shows it (the floor's shader writes these straight to the screen, so its far edge is
// exactly the page's ground)
const raw = (hex) => { const c = parseInt(hex.slice(1), 16); return new Vector3(((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255); };
const COOL = lin('#cfe3f2');    // the cone at rest (the page's "answer" blue)
const HOT = lin('#e9c49e');     // what the vision app has found (the page's "question" bronze)
const HOLO = lin('#9aa6ae');    // the holograms (the same grey as the first 3D picture's)

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const ease = (x) => { x = clamp(x, 0, 1); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
// 1 from a to b, rising and falling over k seconds
const span = (t, a, b, k = 0.3) => Math.min(smooth(a, a + k, t), 1 - smooth(b, b + k, t));
const approach = (v, t, k, dt) => v + (t - v) * (1 - Math.exp(-k * dt));
const V3 = (x, y, z) => new Vector3(x, y, z);

// the story's beats inside one scene (seconds)
const IN_AT = 0.2, IN_S = 1.2;       // the thing appears
const SCAN_AT = 1.5, SCAN_S = 1.0;   // the ring runs along the cone: the webcam's picture is read
const HIT_AT = 2.55, HIT_END = 6.6;  // the thing is found: lit, boxed, and the voice speaks
const OUT_AT = 6.9, OUT_S = 0.9;     // the thing goes

// a point on the shell at height h above the rim, in the direction phi (0 the front, turning to the right)
function shellPoint(phi, h, out = new Vector3()) {
  const a = Math.asin(clamp(h / SH, 0, 1));
  const k = Math.pow(Math.cos(a), 0.75);
  return out.set(Math.sin(phi) * RX * k, RIM_Y + h, -Math.cos(phi) * RZ * k);
}
// the outward direction on the floor at phi (the shell is an ellipse seen from above)
function outward(phi) {
  const n = new Vector2(Math.sin(phi) / RX, -Math.cos(phi) / RZ).normalize();
  return new Vector3(n.x, 0, n.y);
}

// ---------------------------------------------------------------- shaders
// the webcam's view, shared by the floor and the holograms: its tip, its three directions and its size
const CONE_UNIFORMS = () => ({
  uApex: { value: new Vector3() },
  uFwd: { value: V3(0, -Math.sin(TILT), -Math.cos(TILT)) },
  uUp: { value: V3(0, Math.cos(TILT), -Math.sin(TILT)) },
  uRight: { value: V3(1, 0, 0) },
  uTanH: { value: TAN_H }, uTanV: { value: TAN_V }, uLen: { value: CONE_LEN },
});
// how far inside the webcam's view a point is: 1 well inside, 0 outside (soft at the edge and at the far end)
const CONE_GLSL = /* glsl */`
uniform vec3 uApex;
uniform vec3 uFwd;
uniform vec3 uUp;
uniform vec3 uRight;
uniform float uTanH;
uniform float uTanV;
uniform float uLen;
float inView(vec3 p, float soft, float far0, float far1) {
  vec3 d = p - uApex;
  float z = dot(d, uFwd);
  if (z <= 0.0) return 0.0;
  float r = length(vec2(dot(d, uRight) / (z * uTanH), dot(d, uUp) / (z * uTanV)));
  return (1.0 - smoothstep(1.0 - soft, 1.0 + soft * 0.5, r)) * (1.0 - smoothstep(uLen * far0, uLen * far1, z));
}
`;

// the holograms: an outline that glows at the edges, faint lines across, brighter inside the webcam's view
const HOLO_VERT = /* glsl */`
varying vec3 vN;
varying vec3 vV;
varying vec3 vW;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vN = normalize(mat3(modelMatrix) * normal);
  vV = normalize(cameraPosition - w.xyz);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const HOLO_FRAG = /* glsl */`
uniform vec3 uCol;
uniform vec3 uHot;
uniform float uA;
uniform float uHit;
uniform float uBody;
varying vec3 vN;
varying vec3 vV;
varying vec3 vW;
${CONE_GLSL}
void main() {
  float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
  float edge = pow(max(f, 0.0), 2.0);
  float lines = smoothstep(0.72, 1.0, fract(vW.y / 4.0));
  float inCone = inView(vW, 0.08, 0.85, 1.08);
  float fade = 1.0 - smoothstep(430.0, 640.0, length(vW.xz));
  float a = ((0.05 + 0.08 * lines) * uBody + 0.42 * edge) * (0.6 + 0.9 * inCone + 0.7 * uHit * inCone) * uA * fade;
  vec3 col = mix(uCol, uHot, clamp(uHit * (0.35 + 0.65 * inCone), 0.0, 1.0));
  gl_FragColor = vec4(col * a, 1.0);
}`;

// the webcam's view: a cone of light, brighter at its outline, fading out along its length; a ring runs along
// it while the picture is read, and it warms when something is found
const CONE_VERT = /* glsl */`
uniform float uLen;
varying vec3 vN;
varying vec3 vV;
varying float vD;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vN = normalize(mat3(modelMatrix) * normal);
  vV = normalize(cameraPosition - w.xyz);
  vD = -position.z / uLen;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const CONE_FRAG = /* glsl */`
uniform vec3 uCol;
uniform vec3 uHot;
uniform float uA;
uniform float uHit;
uniform float uScan;
varying vec3 vN;
varying vec3 vV;
varying float vD;
void main() {
  float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
  float edge = pow(max(f, 0.0), 2.4);
  float along = smoothstep(0.02, 0.2, vD) * (1.0 - smoothstep(0.3, 1.0, vD));
  float ring = uScan > 0.0 ? exp(-pow((vD - uScan) * 14.0, 2.0)) * (1.0 - 0.7 * vD) : 0.0;
  float a = ((0.03 + 0.16 * edge) * along * (1.0 + 1.2 * uHit) + 0.32 * ring) * uA;
  gl_FragColor = vec4(mix(uCol, uHot, uHit) * a, 1.0);
}`;

// the floor: the page's ground, a little lighter round the hat, with faint 60 cm tiles; the webcam's view lights
// the part of it inside the cone; the stairwell opens a hole in it
const FLOOR_VERT = /* glsl */`
varying vec3 vW;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vW = w.xyz;
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const FLOOR_FRAG = /* glsl */`
uniform vec3 uBg;
uniform vec3 uCol;
uniform vec3 uHot;
uniform float uHit;
uniform float uConeA;
uniform vec4 uHole;
varying vec3 vW;
${CONE_GLSL}
void main() {
  if (uHole.w > 0.5 && abs(vW.x) < uHole.x && vW.z < uHole.y && vW.z > uHole.z) discard;
  float r = length(vW.xz - vec2(0.0, -70.0));
  float near = 1.0 - smoothstep(80.0, 560.0, r);
  vec2 g = abs(fract(vW.xz / 60.0) - 0.5) * 60.0;
  float line = smoothstep(29.2, 29.8, max(g.x, g.y));
  float inCone = inView(vW, 0.1, 0.55, 1.0);
  vec3 col = uBg + vec3(0.028) * near + vec3(0.045) * line * near;
  col += mix(uCol, uHot, uHit) * inCone * (0.06 + 0.07 * uHit) * uConeA;
  gl_FragColor = vec4(col, 1.0);
}`;

// ---------------------------------------------------------------- the hat
function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(0,0,0,0.55)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.25)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

// the brim: a short flange all round, longer over the forehead, drooping a little
function brimGeometry() {
  const NA = 120, NR = 5, pos = [], idx = [];
  for (let i = 0; i <= NA; i++) {
    const phi = (i / NA) * Math.PI * 2;
    const front = Math.max(0, Math.cos(phi));
    const reach = 4 + 17 * Math.pow(front, 3);
    const base = shellPoint(phi, 0), n = outward(phi);
    for (let j = 0; j <= NR; j++) {
      const u = j / NR;
      pos.push(base.x + n.x * (u * reach - 0.6), RIM_Y - 0.4 - (1.2 + 3.2 * front) * Math.pow(u, 1.6), base.z + n.z * (u * reach - 0.6));
    }
  }
  for (let i = 0; i < NA; i++) for (let j = 0; j < NR; j++) {
    const a = i * (NR + 1) + j, b = a + NR + 1;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function buildHat(scene) {
  const hat = new Group();
  scene.add(hat);

  // ---- the shell: a hard hat, a glossy graphite dome with a ridge from front to back
  const shellMat = new MeshPhysicalMaterial({ color: lin('#3a3c41'), roughness: 0.42, metalness: 0, clearcoat: 0.7, clearcoatRoughness: 0.32, envMapIntensity: 1.1 });
  const prof = [];
  for (let k = 0; k <= 40; k++) {
    const a = (k / 40) * (Math.PI / 2);
    prof.push(new Vector2(Math.max(RX * Math.pow(Math.cos(a), 0.75), 0.01), RIM_Y + SH * Math.sin(a)));
  }
  const shellGeo = new LatheGeometry(prof, 120);
  shellGeo.scale(1, 1, RZ / RX);
  // (a lathe turns from +z; the shell's front is -z, so it is turned round to keep its seam at the back)
  const shell = new Mesh(shellGeo, shellMat);
  shell.rotation.y = Math.PI;
  hat.add(shell);
  const ridgePts = [];
  for (let k = -9; k <= 9; k++) {
    // (it ends at the front just behind the webcam's clip)
    const a = MathUtils.degToRad(90 - Math.abs(k) * 6.4);
    const r = RZ * Math.pow(Math.cos(a), 0.75) + 1.2;
    ridgePts.push(V3(0, RIM_Y + SH * Math.sin(a) + 1.4, (k < 0 ? -1 : 1) * r));
  }
  hat.add(new Mesh(new TubeGeometry(new CatmullRomCurve3(ridgePts), 48, 2.6, 10, false), shellMat));
  hat.add(new Mesh(brimGeometry(), new MeshPhysicalMaterial({ color: lin('#33353a'), roughness: 0.45, clearcoat: 0.6, clearcoatRoughness: 0.35, side: DoubleSide, envMapIntensity: 1.1 })));

  // ---- the headband inside, hanging under the rim (as a hard hat's does), with the eight coin motors on its inner face
  // (the band is a dark, partly see-through strap, so the motors show through it)
  const bandGeo = new CylinderGeometry(1, 1, 10, 120, 1, true);
  bandGeo.scale(RX - 6, 1, RZ - 6);
  const band = new Mesh(bandGeo, new MeshStandardMaterial({ color: lin('#3a3c42'), roughness: 0.7, transparent: true, opacity: 0.66, side: DoubleSide, depthWrite: false }));
  band.position.y = RIM_Y - 7;
  band.renderOrder = 2;
  hat.add(band);
  const clipMat = new MeshStandardMaterial({ color: lin('#202124'), roughness: 0.7 });
  for (let k = 0; k < 4; k++) {
    const phi = ((k + 0.5) * Math.PI) / 2;
    const p = shellPoint(phi, 0).multiplyScalar(0.94);
    const clip = new Mesh(new BoxGeometry(5, 13, 1.4), clipMat);
    clip.position.set(p.x, RIM_Y - 4, p.z);
    clip.lookAt(0, RIM_Y - 4, 0);
    hat.add(clip);
  }
  const motorMat = new MeshStandardMaterial({ color: lin('#b9bdc2'), roughness: 0.36, metalness: 1, envMapIntensity: 1.2, emissive: lin('#a08672'), emissiveIntensity: 0.9 });
  const motorGeo = new CylinderGeometry(2.4, 2.4, 1.0, 28).rotateX(Math.PI / 2);
  const motors = [];
  for (let i = 0; i < 8; i++) {
    const phi = (i * Math.PI) / 4;
    const m = new Mesh(motorGeo, motorMat);
    m.position.set(Math.sin(phi) * (RX - 7.2), RIM_Y - 7, -Math.cos(phi) * (RZ - 7.2));
    m.lookAt(0, RIM_Y - 7, 0);
    hat.add(m);
    motors.push(m);
  }

  // ---- the eight HC-SR04 sensors, the same modules as the first 3D picture's
  const boardMat = new MeshPhysicalMaterial({ color: lin('#17212c'), roughness: 0.42, clearcoat: 0.45, clearcoatRoughness: 0.35, envMapIntensity: 1 });
  const canMat = new MeshStandardMaterial({ color: lin('#cfd3d7'), roughness: 0.3, metalness: 1, envMapIntensity: 1.2 });
  const grilleMat = new MeshStandardMaterial({ color: lin('#0e0f10'), roughness: 0.95 });
  const xtalMat = new MeshStandardMaterial({ color: lin('#d9dcdf'), roughness: 0.22, metalness: 1, envMapIntensity: 1.2 });
  const boardGeo = new BoxGeometry(13.6, 6.4, 1.0);
  const canGeo = new CylinderGeometry(2.45, 2.45, 2.6, 28).rotateX(Math.PI / 2);
  const lipGeo = new TorusGeometry(2.3, 0.18, 6, 28);
  const grilleGeo = new CylinderGeometry(2.1, 2.1, 0.12, 28).rotateX(Math.PI / 2);
  const xtalGeo = new BoxGeometry(2.4, 1.0, 0.9);
  const sensors = [];
  for (let i = 0; i < 8; i++) {
    const phi = (i * Math.PI) / 4;
    const n = outward(phi);
    const p = shellPoint(phi, SENSOR_UP).addScaledVector(n, 1.6);
    const g = new Group();
    g.position.copy(p);
    g.lookAt(p.x + n.x * 100, p.y, p.z + n.z * 100);
    g.add(new Mesh(boardGeo, boardMat));
    for (const x of [-3.6, 3.6]) {
      const can = new Mesh(canGeo, canMat); can.position.set(x, -0.2, 1.8); g.add(can);
      const lip = new Mesh(lipGeo, canMat); lip.position.set(x, -0.2, 3.1); g.add(lip);
      const gr = new Mesh(grilleGeo, grilleMat); gr.position.set(x, -0.2, 3.12); g.add(gr);
    }
    const xtal = new Mesh(xtalGeo, xtalMat); xtal.position.set(0, 2.1, 0.95); g.add(xtal);
    hat.add(g);
    sensors.push(g);
  }

  // ---- the webcam: a small rectangular bar on a clip, its glass front and round lens looking forward
  const cam = new Group();
  const camBack = shellPoint(0, CAM_UP);                 // where the clip meets the shell
  const CAM_Z = camBack.z - 7.5;                          // the webcam's centre, in front of the shell
  const CAM_Y = camBack.y + 1;
  cam.position.set(0, CAM_Y, CAM_Z);
  cam.rotation.x = -TILT;                                // looking forward, a little down
  const bodyMat = new MeshPhysicalMaterial({ color: lin('#2b2d31'), roughness: 0.5, clearcoat: 0.35, clearcoatRoughness: 0.45, envMapIntensity: 1.1 });
  cam.add(new Mesh(new RoundedBoxGeometry(30, 10, 9, 3, 2.6), bodyMat));
  const glass = new Mesh(new RoundedBoxGeometry(27, 7.6, 0.6, 2, 1.6), new MeshPhysicalMaterial({ color: lin('#0a0b0c'), roughness: 0.08, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.6 }));
  glass.position.z = -4.45;
  cam.add(glass);
  const lensRing = new Mesh(new TorusGeometry(3.3, 0.5, 10, 40), new MeshStandardMaterial({ color: lin('#b7bcc2'), roughness: 0.25, metalness: 1, envMapIntensity: 1.4 }));
  lensRing.position.z = -4.85;
  cam.add(lensRing);
  const lens = new Mesh(new SphereGeometry(2.9, 28, 14, 0, Math.PI * 2, 0, Math.PI / 2), new MeshPhysicalMaterial({ color: lin('#16233a'), roughness: 0.05, metalness: 0.2, clearcoat: 1, envMapIntensity: 2 }));
  lens.rotation.x = -Math.PI / 2;
  lens.scale.set(1, 0.45, 1);
  lens.position.z = -4.7;
  cam.add(lens);
  const led = new Mesh(new SphereGeometry(0.55, 10, 8), new MeshBasicMaterial({ color: lin('#e8f3ff'), toneMapped: false }));
  led.position.set(9.5, 1.6, -4.8);
  cam.add(led);
  // the clip: a plate under the webcam, back to the shell, with its hinge
  const clipLen = Math.abs(camBack.z - (CAM_Z + 4.5)) + 4;
  const plate = new Mesh(new BoxGeometry(12, 1.6, clipLen), bodyMat);
  plate.position.set(0, -5.6, 4.5 + clipLen / 2 - 3);
  cam.add(plate);
  const hinge = new Mesh(new CylinderGeometry(1.6, 1.6, 13, 18).rotateZ(Math.PI / 2), bodyMat);
  hinge.position.set(0, -5.4, 2);
  cam.add(hinge);
  hat.add(cam);
  const lensAt = V3(0, CAM_Y - 5.2 * Math.sin(TILT), CAM_Z - 5.2 * Math.cos(TILT));

  return { hat, sensors, motors, cam, lensAt, camTop: V3(0, CAM_Y + 6, CAM_Z) };
}

// ---------------------------------------------------------------- the holograms
function holoMaterial(cone, body = 1) {
  return new ShaderMaterial({
    uniforms: { uCol: { value: HOLO.clone() }, uHot: { value: HOT.clone() }, uA: { value: 0 }, uHit: { value: 0 }, uBody: { value: body }, ...cone },
    vertexShader: HOLO_VERT, fragmentShader: HOLO_FRAG, transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
  });
}
const lineMat = (hex) => new LineBasicMaterial({ color: lin(hex), transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false, toneMapped: false });
function segments(list) {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(list, 3));
  return g;
}

function buildStairs(scene, cone) {
  const g = new Group();
  scene.add(g);
  const mat = holoMaterial(cone);
  const steps = [];
  const W = STAIR.x * 2;
  for (let k = 0; k < STAIR.n; k++) {
    const m = new Mesh(new BoxGeometry(W, STAIR.rise, STAIR.tread), mat);
    m.userData.z = STAIR.z0 - (k + 0.5) * STAIR.tread;
    m.userData.drop = STAIR.rise * (k + 1);
    g.add(m);
    steps.push(m);
  }
  // the stairwell's two sides, going down
  const depth = STAIR.rise * (STAIR.n + 1);
  const len = STAIR.tread * STAIR.n;
  const sideMat = holoMaterial(cone, 0.5);
  for (const s of [-1, 1]) {
    const side = new Mesh(new PlaneGeometry(len, depth), sideMat);
    side.rotation.y = Math.PI / 2;
    side.position.set(s * STAIR.x, -depth / 2, STAIR.z0 - len / 2);
    g.add(side);
  }
  // the front edge of every step, lit when the stairs are found
  const pts = [];
  for (let k = 0; k < STAIR.n; k++) {
    const y = -STAIR.rise * (k + 1) + 0.3, z = STAIR.z0 - k * STAIR.tread;
    pts.push(-STAIR.x, y, z, STAIR.x, y, z);
  }
  pts.push(-STAIR.x, 0.4, STAIR.z0, STAIR.x, 0.4, STAIR.z0);
  const edges = new LineSegments(segments(pts), lineMat('#e9c49e'));
  g.add(edges);
  return { g, mats: [mat, sideMat], steps, edges };
}

function buildChair(scene, cone) {
  const g = new Group();
  g.position.set(CHAIR.x, 0, CHAIR.z);
  scene.add(g);
  const mat = holoMaterial(cone);
  const seat = new Mesh(new BoxGeometry(42, 4, 40), mat);
  seat.position.y = 30;
  g.add(seat);
  for (const [x, z] of [[-18, -17], [18, -17], [-18, 17], [18, 17]]) {
    const leg = new Mesh(new CylinderGeometry(1.7, 1.7, 30, 10), mat);
    leg.position.set(x, 15, z);
    g.add(leg);
  }
  const back = new Mesh(new BoxGeometry(42, 30, 3.5), mat);
  back.position.set(0, 47, -18.5);       // the back is on the far side: the chair faces the hat
  g.add(back);
  // the obstacle detector's box: its eight corners
  const x0 = -25, x1 = 25, y0 = 0, y1 = 66, z0 = -24, z1 = 24, c = 9;
  const pts = [];
  for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) {
    const sx = x === x0 ? 1 : -1, sy = y === y0 ? 1 : -1, sz = z === z0 ? 1 : -1;
    pts.push(x, y, z, x + sx * c, y, z, x, y, z, x, y + sy * c, z, x, y, z, x, y, z + sz * c);
  }
  const box = new LineSegments(segments(pts), lineMat('#e9c49e'));
  g.add(box);
  return { g, mats: [mat], box, label: V3(x0, y1, z1) };
}

function buildHall(scene, cone) {
  const g = new Group();
  scene.add(g);
  const mat = holoMaterial(cone, 1.5);
  const len = HALL.z0 - HALL.z1;
  const walls = [];
  for (const s of [-1, 1]) {
    const geo = new PlaneGeometry(len, HALL.h);
    geo.translate(0, HALL.h / 2, 0);         // the wall grows up from the floor
    const w = new Mesh(geo, mat);
    w.rotation.y = Math.PI / 2;
    w.position.set(s * HALL.x, 0, (HALL.z0 + HALL.z1) / 2);
    g.add(w);
    walls.push(w);
  }
  // a door in the left wall, and the line where each wall meets the floor (lit when the corridor is named)
  const dz = -300, pts = [
    -HALL.x + 0.5, 0, dz - 22, -HALL.x + 0.5, 78, dz - 22, -HALL.x + 0.5, 78, dz - 22, -HALL.x + 0.5, 78, dz + 22, -HALL.x + 0.5, 78, dz + 22, -HALL.x + 0.5, 0, dz + 22,
  ];
  for (const s of [-1, 1]) {
    pts.push(s * HALL.x, HALL.h, HALL.z0, s * HALL.x, HALL.h, HALL.z1);
    for (let z = HALL.z0 - 30; z > HALL.z1; z -= 80) pts.push(s * HALL.x, 0, z, s * HALL.x, HALL.h, z);
  }
  const door = new LineSegments(segments(pts), lineMat('#9aa6ae'));
  g.add(door);
  const base = new LineSegments(segments([-HALL.x, 0.5, HALL.z0, -HALL.x, 0.5, HALL.z1, HALL.x, 0.5, HALL.z0, HALL.x, 0.5, HALL.z1]), lineMat('#e9c49e'));
  g.add(base);
  return { g, mats: [mat], walls, door, base };
}

// ---------------------------------------------------------------- the scene
export function createFutureScene({ section, stageEl, canvas, reducedQ, start = 0, playing: playOn = true, onScene, onFail }) {
  const labels = {
    cam: stageEl.querySelector('[data-tag="cam"]'),
    s1: stageEl.querySelector('[data-tag="s1"]'),
    band: stageEl.querySelector('[data-tag="band"]'),
    box: stageEl.querySelector('[data-tag="box"]'),
    say: stageEl.querySelector('.future__say'),
  };
  const dots = [...section.querySelectorAll('.future__dot')];
  const mobile = matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 600;

  let renderer;
  try {
    renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  } catch (err) {
    onFail(err);
    return null;
  }
  let raf = 0, running = false, onScreen = false, last = 0, dirty = 0, failed = false;
  renderer.debug.onShaderError = (gl, program) => {
    if (failed) return;
    failed = true;
    running = false;
    cancelAnimationFrame(raf);
    onFail(gl.getProgramInfoLog(program));
  };
  renderer.setClearColor(BG, 1);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 1.75));

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  scene.environmentIntensity = 0.5;
  const camera = new PerspectiveCamera(FOV, 2, 5, 4000);

  // light: a warm key from the front right, a cool rim from behind, a dim fill (as in the page's other 3D pictures)
  const key = new DirectionalLight(lin('#fff1e2'), 2.4);
  key.position.set(220, 380, -160);
  scene.add(key);
  const rim = new DirectionalLight(lin('#cfd9e4'), 1.7);
  rim.position.set(-260, 220, 380);
  scene.add(rim);
  scene.add(new HemisphereLight(lin('#9fb1c4'), lin('#1a1512'), 0.45));

  // the webcam's view, shared by the cone, the floor and the holograms
  const H = buildHat(scene);
  const cone = CONE_UNIFORMS();
  cone.uApex.value.copy(H.lensAt);

  // the floor, and the hat's soft shadow on it
  const floorMat = new ShaderMaterial({
    uniforms: {
      uBg: { value: raw(BG) }, uCol: { value: raw('#cfe3f2') }, uHot: { value: raw('#e9c49e') }, uHit: { value: 0 }, uConeA: { value: 1 },
      // the stairwell: its half width, its near and far edges, and whether it is open (w)
      uHole: { value: new Vector4(STAIR.x, STAIR.z0, STAIR.z0 - STAIR.tread * STAIR.n, 0) }, ...cone,
    },
    vertexShader: FLOOR_VERT, fragmentShader: FLOOR_FRAG,
  });
  const floor = new Mesh(new PlaneGeometry(2400, 2400), floorMat);
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const shadow = new Mesh(new PlaneGeometry(150, 165), new MeshBasicMaterial({ map: glowTexture(), transparent: true, depthWrite: false, toneMapped: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.3;
  scene.add(shadow);

  const coneGeo = new ConeGeometry(1, CONE_LEN, 72, 1, true);
  coneGeo.translate(0, -CONE_LEN / 2, 0);   // the tip at the lens
  coneGeo.rotateX(Math.PI / 2);              // pointing forward (-z)
  coneGeo.scale(CONE_LEN * TAN_H, CONE_LEN * TAN_V, 1);   // 82 degrees wide, 16:9
  const coneMat = new ShaderMaterial({
    uniforms: { uCol: { value: COOL.clone() }, uHot: { value: HOT.clone() }, uA: { value: 1 }, uHit: { value: 0 }, uScan: { value: -1 }, uLen: { value: CONE_LEN } },
    vertexShader: CONE_VERT, fragmentShader: CONE_FRAG, transparent: true, depthWrite: false, blending: AdditiveBlending, side: DoubleSide,
  });
  const coneMesh = new Mesh(coneGeo, coneMat);
  coneMesh.position.copy(H.lensAt);
  coneMesh.rotation.x = -TILT;
  coneMesh.renderOrder = 5;
  scene.add(coneMesh);

  const stairs = buildStairs(scene, cone);
  const chair = buildChair(scene, cone);
  const hall = buildHall(scene, cone);

  // ---- the story's clock
  let story = start * SCENE_S + (playOn && !reducedQ.matches ? 0 : STILL_T);
  let playing = playOn;
  let sceneIdx = -1;
  const moving = () => playing && !reducedQ.matches;
  function setPlaying(on) { playing = on; wake(true); }
  function jump(k) {
    story = k * SCENE_S + (moving() ? 0 : STILL_T);
    wake(true);
  }

  // how far each thing has come (0 gone, 1 there) at time t into its scene
  const presence = (t) => ease((t - IN_AT) / IN_S) * (1 - ease((t - OUT_AT) / OUT_S));

  function storyAt(dt) {
    const k = Math.floor(story / SCENE_S) % SCENES;
    const t = story - Math.floor(story / SCENE_S) * SCENE_S;
    if (k !== sceneIdx) { sceneIdx = k; onScene(k); }
    const d = dots[k];
    if (d) d.style.setProperty('--p', String(clamp(t / SCENE_S, 0, 1)));
    const hit = span(t, HIT_AT, HIT_END, 0.3);
    const scan = t > SCAN_AT && t < SCAN_AT + SCAN_S ? (t - SCAN_AT) / SCAN_S : -1;
    coneMat.uniforms.uScan.value = scan;
    coneMat.uniforms.uHit.value = hit;
    floorMat.uniforms.uHit.value = hit;
    const pres = presence(t);

    // the stairs: each step drops from the floor to its place, the nearest first; the floor opens over them
    const sOn = k === 0;
    stairs.g.visible = sOn && pres > 0.001;
    floorMat.uniforms.uHole.value.w = sOn && pres > 0.001 ? 1 : 0;
    if (sOn) {
      stairs.steps.forEach((m, i) => {
        const p = ease(clamp((pres * (1 + STAIR.n * 0.08) - i * 0.08), 0, 1));
        m.position.set(0, -STAIR.rise / 2 - m.userData.drop * p + (1 - p) * 0.2, m.userData.z);
      });
      for (const m of stairs.mats) { m.uniforms.uA.value = 0.35 + 0.65 * pres; m.uniforms.uHit.value = hit; }
      stairs.edges.material.opacity = 0.95 * hit * pres;
    }
    // the chair: it rises from the floor; the detector's box snaps round it when it is found
    const cOn = k === 1;
    chair.g.visible = cOn && pres > 0.001;
    if (cOn) {
      chair.g.position.y = -12 * (1 - pres);
      chair.mats[0].uniforms.uA.value = pres;
      chair.mats[0].uniforms.uHit.value = hit;
      const b = span(t, HIT_AT, HIT_END, 0.18) * pres;
      chair.box.material.opacity = b;
      chair.box.scale.setScalar(1 + 0.12 * (1 - smooth(HIT_AT, HIT_AT + 0.2, t)));
    }
    // the corridor: both walls rise from the floor
    const hOn = k === 2;
    hall.g.visible = hOn && pres > 0.001;
    if (hOn) {
      for (const w of hall.walls) w.scale.y = Math.max(0.001, ease(pres));
      hall.door.scale.y = Math.max(0.001, ease(pres));
      hall.mats[0].uniforms.uA.value = pres;
      hall.mats[0].uniforms.uHit.value = hit;
      hall.door.material.opacity = 0.42 * pres;
      hall.base.material.opacity = 0.9 * hit * pres;
    }
    return { k, t, hit, pres };
  }

  // ---- the camera: a slow turn round the hat; a drag turns it by hand (and it carries on from there)
  const view = { az: 52, el: 31, look: V3(0, 24, -78) };
  const drag = { on: false, x: 0, y: 0, el: 0 };
  let clockS = 0;
  function aim(dt, go) {
    if (go && !drag.on) view.az += (360 / ORBIT_S) * dt;
    const el = clamp(view.el + drag.el + (go ? Math.sin(clockS * 0.11) * 5 : 0), 8, 62);
    const aspect = camera.aspect;
    const tanH = Math.tan(MathUtils.degToRad(FOV / 2));
    // the frame holds the hat and what lies ahead of it: wide on a laptop, closer in on a phone
    const W = MathUtils.lerp(240, 290, clamp((aspect - 0.8) / 1.4, 0, 1));
    const dist = Math.max(W / (tanH * aspect), 100 / tanH);
    const az = MathUtils.degToRad(view.az), e = MathUtils.degToRad(el);
    camera.position.set(
      view.look.x + Math.sin(az) * Math.cos(e) * dist,
      view.look.y + Math.sin(e) * dist,
      view.look.z + Math.cos(az) * Math.cos(e) * dist,
    );
    camera.lookAt(view.look);
  }
  // (the drag is caught on the stage round the canvas; the canvas itself takes no pointer, see styles.css)
  stageEl.addEventListener('pointerdown', (e) => {
    drag.on = true; drag.x = e.clientX; drag.y = e.clientY;
    stageEl.setPointerCapture(e.pointerId);
  });
  stageEl.addEventListener('pointermove', (e) => {
    if (!drag.on) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.x = e.clientX; drag.y = e.clientY;
    view.az -= dx * 0.3;
    drag.el = clamp(drag.el + dy * 0.15, -14, 28);
    wake(true);
  });
  const endDrag = () => { drag.on = false; };
  stageEl.addEventListener('pointerup', endDrag);
  stageEl.addEventListener('pointercancel', endDrag);

  // ---- the names on the parts, and the voice
  const _p = V3(0, 0, 0), _n = V3(0, 0, 0), _c = V3(0, 0, 0);
  let W = 1, Hh = 1;
  function place(elx, at, show, dy = -14) {
    if (!elx) return;
    _p.copy(at).project(camera);
    const x = (_p.x * 0.5 + 0.5) * W, y = (-_p.y * 0.5 + 0.5) * Hh;
    const ok = show && _p.z < 1 && x > 40 && x < W - 40 && y > 30 && y < Hh - 70;
    elx.classList.toggle('is-on', ok);
    if (ok) elx.style.transform = `translate(${x.toFixed(1)}px, ${(y + dy).toFixed(1)}px) translate(-50%, -100%)`;
  }
  function overlay(s) {
    _c.copy(camera.position).sub(V3(0, RIM_Y, 0)).normalize();
    const front = -_c.z;                      // 1 when the camera looks at the hat's front
    place(labels.cam, H.camTop, front > -0.15, -10);
    _n.set(0, RIM_Y + SENSOR_UP - 9, -RZ - 2);
    place(labels.s1, _n, front > 0.1, 24);
    // the headband: named on its side, under the rim (a quarter turn from the side nearest the camera, so it
    // never sits on the S1 name)
    const phi = Math.atan2(_c.x, -_c.z) + 1.25;
    _n.set(Math.sin(phi) * (RX - 5), RIM_Y - 12, -Math.cos(phi) * (RZ - 5));
    place(labels.band, _n, true, 30);
    // the chair's box label sits on the box's top corner
    if (labels.box) {
      const on = s.k === 1 && span(s.t, HIT_AT, HIT_END, 0.18) * s.pres > 0.5;
      _n.copy(chair.label).add(chair.g.position);
      place(labels.box, _n, on, -2);
    }
    labels.say.classList.toggle('is-on', s.t > HIT_AT + 0.05 && s.t < HIT_END + 0.2);
  }

  function resize() {
    const r = stageEl.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width)); Hh = Math.max(1, Math.round(r.height));
    renderer.setSize(W, Hh, false);
    camera.aspect = W / Hh;
    camera.updateProjectionMatrix();
    wake(true);
  }
  new ResizeObserver(resize).observe(stageEl);

  // ---- the frame loop: only while on screen, and only while something moves
  function wake(force) {
    if (force) dirty = Math.max(dirty, 2);
    if (failed || running || !onScreen || document.hidden) return;
    running = true;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function frame(now) {
    if (!running) return;
    const dt = clamp((now - last) / 1000, 0, 0.05);
    last = now;
    const go = moving();
    if (go) { clockS += dt; story = (story + dt) % STORY_S; }
    const s = storyAt(dt);
    aim(dt, go);
    renderer.render(scene, camera);
    overlay(s);
    if (dirty > 0) dirty--;
    if (go || dirty > 0 || drag.on) raf = requestAnimationFrame(frame);
    else running = false;
  }
  new IntersectionObserver((list) => {
    onScreen = list[list.length - 1].isIntersecting;
    if (onScreen) {
      // what is on already is simply there when the picture comes into view (no fade on arrival)
      stageEl.classList.add('is-snap');
      resize(); wake(true);
      requestAnimationFrame(() => requestAnimationFrame(() => stageEl.classList.remove('is-snap')));
    } else { running = false; cancelAnimationFrame(raf); }
  }, { rootMargin: '120px 0px' }).observe(stageEl);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { running = false; cancelAnimationFrame(raf); } else wake(true); });
  reducedQ.addEventListener?.('change', () => { jump(sceneIdx < 0 ? 0 : sceneIdx); });

  resize();
  if (/[#&]debug\b/.test(location.hash)) window.__future = { renderer, scene, camera, jump, view, get story() { return story; } };
  return { setPlaying, jump };
}
