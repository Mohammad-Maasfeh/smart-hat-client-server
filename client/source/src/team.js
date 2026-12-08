// "Five engineers, one hat": a 3D workshop drawn with three.js. Five stick-figure engineers build and test the hat:
//   1 Code     uploads smart_hat_8way from the laptop to the Arduino (by USB)
//   2 Motors   solders the PCA9685 motor board, then watches the start-up buzz, M1 to M8
//   3 Sensors  fits the eight HC-SR04 sensors, then holds a hand 25 cm in front of S1
//   4 Network  turns on the 2.4 GHz phone hotspot that the hat and the laptop join
//   5 MATLAB   reads the same /data answers in MATLAB and plots them
// The story has six chapters (CHAPTERS, about 41 s) and then starts again. Each chapter has one lead engineer:
// the camera frames them, they speak (a bubble over their head), and the others carry on quietly with their
// own work. Things react to their cause: heads turn to the hat when M1 starts buzzing (the nearest person
// first), the MATLAB plot changes when the new alert distance arrives. The hat, the Arduino's LED matrix and
// every screen use the same numbers as the panel at the top of the page (the real hat's, or the simulation's).
//
// Arms and legs are placed by "inverse kinematics": we say where a hand (or a foot) must be, and ik2() works
// out the shoulder and elbow angles that put it there, the way a real arm bends.
//
// It draws only while it is on screen. The story can be paused (the button beside the chapters). With reduced
// motion it does not play by itself: each chapter is one still picture. Without WebGL a flat drawing is shown.

import {
  WebGLRenderer, Scene, PerspectiveCamera, Group, Mesh, Vector3, Vector2, Quaternion, MathUtils,
  CapsuleGeometry, SphereGeometry, BoxGeometry, CylinderGeometry, PlaneGeometry, CircleGeometry, TorusGeometry, ConeGeometry,
  TubeGeometry, CatmullRomCurve3, QuadraticBezierCurve3, InstancedMesh, Matrix4,
  MeshStandardMaterial, MeshPhysicalMaterial, MeshBasicMaterial, CanvasTexture, SRGBColorSpace,
  DirectionalLight, HemisphereLight, PCFShadowMap, PMREMGenerator, Fog, AdditiveBlending, DoubleSide, Raycaster,
  ACESFilmicToneMapping,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createHat } from './stage/hat.js';
import { lin, HAT_R } from './stage/shared.js';
import { zoneOf, inPulseSlot, PULSE_TOTAL_MS } from './hat-model.js';
import { SKETCH } from './code.js';

const BG = '#111111';          // the page's ground: the canvas clears to it
const FOV = 30;                // a long lens: little distortion, like a product film
const HAT_SCALE = 0.3;         // the hero's hat model is built big; here it sits on a stand on the bench
const HOTSPOT = 'Hotspot';     // the hotspot's name as the Serial Monitor shows it (yours is in arduino_secrets.h)

// ---------------------------------------------------------------- the people and the story
const ROLES = [
  { name: 'Code', helmet: '#a08672' },
  { name: 'Motors', helmet: '#f2b33d' },
  { name: 'Sensors', helmet: '#7fa7c9' },
  { name: 'Network', helmet: '#9fbf8f' },
  { name: 'MATLAB', helmet: '#e0703a' },
];
// lead: the engineer the chapter is about (-1: all of them). lines: [second in the chapter, who, words, seconds shown]
const CHAPTERS = [
  { key: 'upload', lead: 0, len: 7, title: 'The program goes onto the board',
    lines: [[0.5, 0, 'Uploading smart_hat_8way…', 3.4], [4.3, 0, 'Done. The hat is running it.', 2.5]] },
  { key: 'buzz', lead: 1, len: 5.5, title: 'The motors buzz, M1 to M8',
    lines: [[0.4, 1, 'Start-up buzz: M1 to M8, in order.', 2.6], [3.0, 0, '“Hat ready” on the Serial Monitor.', 2.4]] },
  { key: 'hotspot', lead: 3, len: 6.5, title: 'The hat joins the phone hotspot',
    lines: [[0.4, 3, 'Hotspot on. It must be 2.4 GHz!', 2.8], [3.4, 0, 'It joined: {ip}', 2.9]] },
  { key: 'stream', lead: 4, len: 7, title: 'Readings stream five times a second',
    lines: [[0.5, 4, 'MATLAB asks /data too.', 3], [3.7, 0, 'Five answers a second.', 3]] },
  { key: 'hand', lead: 2, len: 7, title: 'A hand at 25 cm: motor M1 buzzes',
    lines: [[0.7, 2, 'My hand: 25 cm from S1…', 2.6], [3.4, 1, '…and M1 buzzes hard.', 3]] },
  { key: 'tune', lead: -1, len: 8.5, title: 'The team tunes the alert distance',
    lines: [[0.8, 4, 'Alert at 100 cm indoors?', 2.4], [3.2, 3, 'Too far. Try 60 cm.', 2.2], [5.4, 0, 'Sent: /settings?alert=60', 2.8]] },
];
const STARTS = [];
{ let a = 0; for (const c of CHAPTERS) { STARTS.push(a); a += c.len; } }
const STORY_S = STARTS[STARTS.length - 1] + CHAPTERS[CHAPTERS.length - 1].len;
const STILL_AT = [3.2, 1.45, 4.4, 4.6, 4.6, 7.4];   // the moment shown for each chapter when the story does not play
// moments inside the chapters (seconds into the chapter)
const UPLOAD_FROM = 0.6, UPLOAD_TO = 4.0;          // the upload bar fills
const PULSE_AT = 0.2;                               // the start-up buzz begins
const READY_AT = PULSE_AT + PULSE_TOTAL_MS / 1000;  // "Hat ready" (after M8)
const JOIN_AT = 3.2;                                // the hat joins the hotspot
const SEND_AT = 5.4, TRIP_S = 1.15;                 // Code sends /settings?alert=60; it reaches the hat a trip later
const HAND_AT = 2.3;                                // the hand is 25 cm from S1

// ---------------------------------------------------------------- the workshop's layout (centimetres; y is up)
const V3 = (x, y, z) => new Vector3(x, y, z);
const BENCH_Y = 76;
const HAT_POS = V3(0, 103, -8);                     // the hat on its stand
const ARDUINO = V3(30, BENCH_Y, 8);
const PCA = V3(-38, BENCH_Y, 4);
const LAPTOP = V3(68, BENCH_Y, 24);
const LAPTOP_YAW = MathUtils.degToRad(58);          // the laptop's screen faces the Code engineer
const DESK = V3(-178, 0, -44);                      // the MATLAB desk
const DESK_YAW = MathUtils.degToRad(40);
const PALM = V3(0, HAT_POS.y + 3, HAT_POS.z - (HAT_R * HAT_SCALE + 25));   // 25 cm in front of S1 (the hat's front is -z)
const PLACES = [
  { pos: V3(116, 0, 54), face: LAPTOP, sit: true },  // 1 Code, on a stool at the laptop
  { pos: V3(-46, 0, -52), face: V3(-40, 0, 10) },    // 2 Motors, behind the bench, left
  { pos: V3(16, 0, -70), face: V3(0, 0, -8) },       // 3 Sensors, behind the hat
  { pos: V3(-140, 0, 40), face: V3(0, 0, 60) },      // 4 Network, at the left
  { pos: V3(-119, 0, -52), face: V3(-119, 0, 60) },  // 5 MATLAB, beside the desk
];
const MATLAB_TALK = V3(-116, 0, -4);                // where MATLAB steps to, to talk it over
const MATLAB_TALK_FACE = V3(0, 0, 30);

// camera shots: what it looks at, from which side (az: degrees round from the front; el: degrees up), and how
// much must fit (W: half the width, H: half the height, in cm; Wm: the half-width kept on a narrow screen).
// The shots run from the bench top up to well above the helmets: the space above a head is where its name tag
// and speech bubble go. While the story plays, the camera follows each cause to its effect (the hat buzzing,
// then the Serial Monitor; the phone, then the board that joins); a still picture shows everyone who speaks.
const SHOTS = {
  wide: { look: V3(-40, 112, -6), az: 4, el: 14, W: 215, H: 140, Wm: 130 },     // the whole team (the story's end)
  group: { look: V3(-20, 134, 4), az: 4, el: 12, W: 180, H: 72, Wm: 110 },      // the team talks it over
  groupR: { look: V3(-14, 134, 16), az: 12, el: 12, W: 175, H: 72, Wm: 110 },   // from the phone to the laptop
  groupL: { look: V3(-34, 134, -4), az: -12, el: 13, W: 185, H: 72, Wm: 110 },  // from MATLAB's screen to the laptop
  // close shots (close: only the speaker's and the chapter's own name tags are shown)
  upload: { look: V3(60, 124, 22), az: 30, el: 16, W: 86, H: 62, Wm: 60, close: true },     // Code, the laptop, the board
  bench: { look: V3(36, 128, 8), az: 18, el: 15, W: 112, H: 64, Wm: 72, close: true },      // the hat, the board, the laptop
  buzzHat: { look: V3(-6, 114, -16), az: -8, el: 14, W: 60, H: 40, Wm: 44, close: true },   // close on the hat: M1 to M8
  phone: { look: V3(-112, 140, 32), az: 44, el: 8, W: 60, H: 42, Wm: 44, close: true },     // the phone in Network's hand
  joined: { look: V3(42, 102, 14), az: 24, el: 30, W: 70, H: 44, Wm: 50, close: true },     // from above: the board's IP
  matlab: { look: V3(-165, 124, -44), az: 50, el: 10, W: 70, H: 44, Wm: 50, close: true },  // MATLAB at its radar
  hand: { look: V3(-4, 114, -30), az: 135, el: 14, W: 60, H: 38, Wm: 44, close: true },     // close: the hand, S1 and M1
};

// ---------------------------------------------------------------- small helpers
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const approach = (v, t, k, dt) => v + (t - v) * (1 - Math.exp(-k * dt));
const ease = (x) => { x = clamp(x, 0, 1); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wrapAngle = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
const approachAngle = (a, b, k, dt) => a + wrapAngle(b - a) * (1 - Math.exp(-k * dt));
const yawTo = (from, to) => Math.atan2(to.x - from.x, to.z - from.z);
const V = () => new Vector3();
// put an object at a place (three.js objects keep their own position vector, so it is set, not replaced)
const at = (o, x, y, z) => { o.position.set(x, y, z); return o; };

function canvasTex(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return { c, g: c.getContext('2d'), t };
}

// ---------------------------------------------------------------- two-bone inverse kinematics
// Put the end of a two-part limb (upper arm + forearm, or thigh + shin) on `target`, with the middle joint
// (elbow, knee) bending towards `pole`. upper: the joint at the shoulder or hip; lower: the joint at the elbow or
// knee (a child of upper, `a` below it); a and b: the two lengths. Each part hangs down its joint's -y axis.
const DOWN = new Vector3(0, -1, 0);
const _S = V(), _E = V(), _T = V(), _d = V(), _m = V(), _v = V(), _q = new Quaternion(), _pq = new Quaternion();
function ik2(upper, lower, a, b, target, pole) {
  upper.getWorldPosition(_S);
  _d.subVectors(target, _S);
  const dist = clamp(_d.length(), Math.abs(a - b) + 0.5, (a + b) * 0.995);   // a limb cannot stretch
  _d.normalize();
  _m.subVectors(pole, _S);
  _m.addScaledVector(_d, -_m.dot(_d));                                        // the bend's direction
  if (_m.lengthSq() < 1e-6) _m.set(0, 0, 1);
  _m.normalize();
  // the elbow: from the triangle with sides a, b and dist (the law of cosines)
  const cosA = clamp((a * a + dist * dist - b * b) / (2 * a * dist), -1, 1);
  const sinA = Math.sqrt(1 - cosA * cosA);
  _E.copy(_S).addScaledVector(_d, cosA * a).addScaledVector(_m, sinA * a);
  _T.copy(_S).addScaledVector(_d, dist);
  // turn the upper part from hanging straight down to pointing at the elbow (in its parent's frame)
  _v.subVectors(_E, _S).normalize();
  _q.setFromUnitVectors(DOWN, _v);
  upper.parent.getWorldQuaternion(_pq);
  upper.quaternion.copy(_pq.invert().multiply(_q));
  upper.updateMatrixWorld(true);
  // and the lower part from the elbow to the hand
  _v.subVectors(_T, _E).normalize();
  _q.setFromUnitVectors(DOWN, _v);
  upper.getWorldQuaternion(_pq);
  lower.quaternion.copy(_pq.invert().multiply(_q));
  lower.updateMatrixWorld(true);
}

// ---------------------------------------------------------------- an engineer (a 3D stick figure)
const LEN = { thigh: 44, shin: 44, upper: 29, fore: 28, torso: 46 };
let G = null;     // the shapes all five share, made once
function shapes() {
  if (G) return G;
  G = {
    body: new MeshStandardMaterial({ color: lin('#e8e4de'), roughness: 0.5, metalness: 0 }),
    eye: new MeshBasicMaterial({ color: lin('#161616') }),
    thigh: new CapsuleGeometry(2.7, LEN.thigh, 4, 10),
    shin: new CapsuleGeometry(2.5, LEN.shin, 4, 10),
    upper: new CapsuleGeometry(2.4, LEN.upper, 4, 10),
    fore: new CapsuleGeometry(2.2, LEN.fore, 4, 10),
    torso: new CapsuleGeometry(3.4, LEN.torso, 4, 12),
    bar: new CapsuleGeometry(2.3, 15, 4, 8),
    neck: new CapsuleGeometry(2.2, 5, 4, 8),
    joint: new SphereGeometry(3.1, 12, 8),
    hand: new SphereGeometry(3.4, 12, 8),
    foot: new SphereGeometry(4.2, 12, 8),
    head: new SphereGeometry(11, 28, 18),
    eyeBall: new SphereGeometry(1.35, 10, 8),
    mouth: new SphereGeometry(1.6, 10, 6),
    helmet: new SphereGeometry(12.1, 28, 12, 0, Math.PI * 2, 0, Math.PI / 2),
    brim: new CylinderGeometry(13.4, 13.6, 0.9, 32),
  };
  return G;
}

function makeEngineer(role, idx) {
  const g = shapes();
  const mesh = (geo, mat = g.body) => { const m = new Mesh(geo, mat); m.castShadow = true; m.userData.who = idx; return m; };
  const part = (geo, len) => { const m = mesh(geo); m.position.y = -len / 2; return m; };
  const root = new Group();
  const pelvis = new Group(); pelvis.position.y = 92; root.add(pelvis);
  const torso = new Group(); pelvis.add(torso);
  const spine = mesh(g.torso); spine.position.y = LEN.torso / 2; torso.add(spine);
  const hips = mesh(g.bar); hips.rotation.z = Math.PI / 2; hips.scale.set(1, 0.8, 1); pelvis.add(hips);
  const chest = new Group(); chest.position.y = LEN.torso; torso.add(chest);
  const shoulders = mesh(g.bar); shoulders.rotation.z = Math.PI / 2; shoulders.position.y = -3; chest.add(shoulders);
  const neck = new Group(); neck.position.y = 3; chest.add(neck);
  const neckMesh = mesh(g.neck); neckMesh.position.y = 3; neck.add(neckMesh);
  const head = new Group(); head.position.y = 15; head.rotation.order = 'YXZ'; neck.add(head);
  head.add(mesh(g.head));
  // the face looks down +z: two eyes and a mouth that moves while they talk (all under the hard hat's brim)
  for (const s of [-1, 1]) { const e = mesh(g.eyeBall, g.eye); e.position.set(s * 3.8, -1.2, 10.2); e.castShadow = false; head.add(e); }
  const mouth = mesh(g.mouth, g.eye); mouth.position.set(0, -6, 9.1); mouth.scale.set(1.5, 0.35, 0.6); mouth.castShadow = false; head.add(mouth);
  // the hard hat, in the engineer's colour
  const helmetMat = new MeshPhysicalMaterial({ color: lin(role.helmet), roughness: 0.38, clearcoat: 0.6, clearcoatRoughness: 0.3 });
  head.add(at(mesh(g.helmet, helmetMat), 0, 3.2, 0));
  head.add(at(mesh(g.brim, helmetMat), 0, 3.2, 1.4));

  const arm = (s) => {
    const sh = new Group(); sh.position.set(s * 7.6, -3, 0); chest.add(sh);
    sh.add(part(g.upper, LEN.upper));
    const el = new Group(); el.position.y = -LEN.upper; sh.add(el);
    el.add(mesh(g.joint));
    el.add(part(g.fore, LEN.fore));
    const hand = mesh(g.hand); hand.position.y = -LEN.fore; el.add(hand);
    return { sh, el, hand };
  };
  const leg = (s) => {
    const hip = new Group(); hip.position.set(s * 6.4, 0, 0); pelvis.add(hip);
    hip.add(part(g.thigh, LEN.thigh));
    const kn = new Group(); kn.position.y = -LEN.thigh; hip.add(kn);
    kn.add(mesh(g.joint));
    kn.add(part(g.shin, LEN.shin));
    const foot = mesh(g.foot); foot.scale.set(1, 0.55, 1.7); root.add(foot);   // the foot stays flat on the floor
    return { hip, kn, foot };
  };
  return {
    idx, role, root, pelvis, torso, chest, neck, head, mouth,
    arms: { L: arm(-1), R: arm(1) }, legs: { L: leg(-1), R: leg(1) },
    // what the story asks of the body this frame ...
    want: { crouch: 0, lean: 0, look: V(), hand: { L: V(), R: V() }, pole: { L: V(), R: V() }, sit: false, talk: 0 },
    // ... and where the body is now (it eases towards what is asked)
    now: { crouch: 0, lean: 0, twist: 0, yaw: 0, pitch: 0, hand: { L: V(), R: V() }, look: V(), walk: 0, phase: idx * 1.3 },
    home: V(), pos: V(), faceYaw: 0, speed: 0, first: true,
  };
}

// a point given in the engineer's own frame (x sideways, y up from the floor, z forward) to the workshop's frame
function toWorld(e, x, y, z, out) {
  const c = Math.cos(e.faceYaw), s = Math.sin(e.faceYaw);
  return out.set(e.pos.x + x * c + z * s, y, e.pos.z - x * s + z * c);
}

// lay the body out from what it was asked (`want`), smoothly, then bend the limbs to their targets
const _w = V(), _w2 = V(), _pl = V(), _pr = V();
function poseEngineer(e, dt, t, snap) {
  const k = snap ? 1e3 : 1;
  const n = e.now, w = e.want;
  n.crouch = approach(n.crouch, w.crouch, 5 * k, dt);
  n.lean = approach(n.lean, w.lean, 4 * k, dt);
  for (const s of ['L', 'R']) {
    if (snap || e.first) n.hand[s].copy(w.hand[s]);
    else n.hand[s].lerp(w.hand[s], 1 - Math.exp(-7 * dt));
  }
  if (snap || e.first) n.look.copy(w.look); else n.look.lerp(w.look, 1 - Math.exp(-6 * dt));
  e.first = false;

  // walking: the legs swing while the body moves (MATLAB steps over to talk)
  n.walk = approach(n.walk, clamp(e.speed / 40, 0, 1), 6 * k, dt);
  n.phase += dt * (e.speed / 11);
  const bob = n.walk * Math.abs(Math.sin(n.phase)) * 1.6;
  const breathe = Math.sin(t * 1.6 + e.idx) * 0.5;

  e.root.position.copy(e.pos);
  e.root.rotation.y = e.faceYaw;
  e.pelvis.position.y = (w.sit ? 63 : 92 - n.crouch) - bob;
  e.pelvis.rotation.y = Math.sin(n.phase) * 0.08 * n.walk;
  // the shoulders take a third of a big turn of the head, as people do
  _w.copy(n.look).sub(e.pos);
  const turn = clamp(wrapAngle(Math.atan2(_w.x, _w.z) - e.faceYaw) * 0.35, -0.5, 0.5);
  n.twist = approach(n.twist, turn, 4 * k, dt);
  e.torso.rotation.set(n.lean + breathe * 0.004, n.twist, 0);
  e.root.updateMatrixWorld(true);

  // the head turns to what it looks at (within what a neck can do)
  _w.copy(n.look);
  e.chest.worldToLocal(_w);
  _w.y -= 18;
  const yaw = clamp(Math.atan2(_w.x, _w.z), -1.25, 1.25);
  const pitch = clamp(-Math.atan2(_w.y, Math.hypot(_w.x, _w.z)), -0.6, 0.75);
  n.yaw = approach(n.yaw, yaw, 7 * k, dt);
  n.pitch = approach(n.pitch, pitch + w.talk * Math.sin(t * 7.5) * 0.06, 7 * k, dt);
  e.head.rotation.set(n.pitch, n.yaw, 0);
  e.mouth.scale.y = 0.35 + w.talk * (0.35 + 0.35 * Math.abs(Math.sin(t * 17)));

  // arms: elbows bend down, out and a little back unless the story says otherwise
  for (const s of ['L', 'R']) {
    const side = s === 'L' ? -1 : 1;
    const a = e.arms[s];
    const pole = w.pole[s].lengthSq() ? w.pole[s] : toWorld(e, side * 40, 70, -30, s === 'L' ? _pl : _pr);
    ik2(a.sh, a.el, LEN.upper, LEN.fore, n.hand[s], pole);
  }
  // legs: the feet stay on the floor (they step while walking); knees bend forward
  for (const s of ['L', 'R']) {
    const side = s === 'L' ? -1 : 1;
    const l = e.legs[s];
    const ph = n.phase + (s === 'L' ? 0 : Math.PI);
    let fx = side * 8.5, fy = 4.2, fz = 2;
    if (w.sit) { fx = side * 10; fz = 30; }
    else if (n.walk > 0.01) { fz += Math.sin(ph) * 15 * n.walk; fy += Math.max(0, Math.cos(ph)) * 7 * n.walk; }
    const foot = toWorld(e, fx, fy, fz, _w);
    l.foot.position.copy(e.root.worldToLocal(_w2.copy(foot)));
    l.foot.position.z += 2.2;
    const knee = toWorld(e, side * 9, w.sit ? 70 : 55, w.sit ? 80 : 60, _w2);
    ik2(l.hip, l.kn, LEN.thigh, LEN.shin, foot, knee);
  }
}

// ---------------------------------------------------------------- the 3 x 5 font of the Arduino's LED matrix
const FONT = {
  0: ['111', '101', '101', '101', '111'], 1: ['010', '110', '010', '010', '111'], 2: ['111', '001', '111', '100', '111'],
  3: ['111', '001', '111', '001', '111'], 4: ['101', '101', '111', '001', '001'], 5: ['111', '100', '111', '001', '111'],
  6: ['111', '100', '111', '101', '111'], 7: ['111', '001', '001', '001', '001'], 8: ['111', '101', '111', '101', '111'],
  9: ['111', '101', '111', '001', '111'], '.': ['0', '0', '0', '0', '1'],
};
// the text as columns of 5 dots, one blank column between letters
function textColumns(text) {
  const cols = [];
  for (const ch of text) {
    const f = FONT[ch];
    if (!f) continue;
    for (let x = 0; x < f[0].length; x++) cols.push(f.map((row) => row[x] === '1'));
    cols.push([false, false, false, false, false]);
  }
  return cols;
}

// ---------------------------------------------------------------- the workshop
function init() {
  const section = document.getElementById('team');
  const stageEl = section && section.querySelector('.team__stage');
  const canvas = document.getElementById('team-gl');
  if (!stageEl || !canvas) return;
  const labels = stageEl.querySelector('.team__labels');
  const ui = {
    step: document.getElementById('team-step'),
    title: document.getElementById('team-title'),
    dots: [...section.querySelectorAll('.team__dot')],
    play: document.getElementById('team-play'),
  };
  const playLabel = ui.play && ui.play.querySelector('.btn__label');
  const reducedQ = matchMedia('(prefers-reduced-motion: reduce)');
  const mobile = matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 600;

  // the chapter's name beside the dots
  function chapterText(k) {
    if (ui.step) ui.step.textContent = `Chapter ${k + 1} of ${CHAPTERS.length}`;
    if (ui.title) ui.title.textContent = CHAPTERS[k].title;
    ui.dots.forEach((d, i) => { if (i === k) d.setAttribute('aria-current', 'step'); else d.removeAttribute('aria-current'); });
  }
  let goTo = (k) => chapterText(k);           // replaced by jump() once the 3D workshop runs
  ui.dots.forEach((d, k) => d.addEventListener('click', () => goTo(k)));
  chapterText(0);

  // without WebGL: the flat drawing (it is in the page, hidden until this class is set)
  function flat(err) {
    console.warn('Smart Hat: the 3D workshop cannot be drawn here; showing the flat drawing.', err || '');
    section.classList.add('is-flat');
  }

  let renderer;
  try {
    renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  } catch (err) {
    flat(err);
    return;
  }
  // the frame loop's state (declared here: a shader error, below, can stop the loop before it ever runs)
  let raf = 0, running = false, onScreen = false, last = 0, clockS = 0, dirtyFrames = 0;
  let failed = false;
  renderer.debug.onShaderError = (gl, program) => {
    if (failed) return;
    failed = true;
    running = false;
    cancelAnimationFrame(raf);
    flat(gl.getProgramInfoLog(program));
  };
  renderer.setClearColor(BG, 1);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 1.75));

  const scene = new Scene();
  scene.fog = new Fog(BG, 560, 1400);
  const pmrem = new PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.45;
  const camera = new PerspectiveCamera(FOV, 2, 5, 4000);

  // ---- light: a warm key from the front right (it casts the shadows), a cool rim from behind, a dim fill
  const key = new DirectionalLight(lin('#fff1e2'), 2.6);
  key.position.set(170, 430, 280);
  key.target.position.set(-30, 70, -10);
  key.castShadow = true;
  key.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048);
  Object.assign(key.shadow.camera, { left: -290, right: 270, top: 220, bottom: -220, near: 100, far: 1100 });
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.5;
  key.shadow.radius = 3;          // softer shadow edges
  scene.add(key, key.target);
  const rim = new DirectionalLight(lin('#cfd9e4'), 1.6);
  rim.position.set(-260, 260, -420);
  scene.add(rim);
  scene.add(new HemisphereLight(lin('#9fb1c4'), lin('#1a1512'), 0.35));

  // ---- the floor: dark, a little lighter in the middle, fading into the page; faint 60 cm tiles
  {
    const { g, t } = canvasTex(512, 512);
    const grad = g.createRadialGradient(256, 256, 0, 256, 256, 256);
    grad.addColorStop(0, '#2a2725');
    grad.addColorStop(0.45, '#1a1918');
    grad.addColorStop(1, '#111111');
    g.fillStyle = grad;
    g.fillRect(0, 0, 512, 512);
    g.strokeStyle = 'rgba(255,255,255,0.035)';
    g.lineWidth = 1;
    for (let p = 0; p <= 512; p += 512 / 30) { g.beginPath(); g.moveTo(p, 0); g.lineTo(p, 512); g.moveTo(0, p); g.lineTo(512, p); g.stroke(); }
    const floor = new Mesh(new CircleGeometry(900, 64), new MeshStandardMaterial({ map: t, roughness: 0.92, metalness: 0 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);
  }

  const shadowy = (m) => { m.castShadow = true; m.receiveShadow = true; return m; };
  const box = (w, h, d, color, rough = 0.7, metal = 0) => shadowy(new Mesh(new BoxGeometry(w, h, d), new MeshStandardMaterial({ color: lin(color), roughness: rough, metalness: metal })));

  // ---- the workbench (190 x 90 cm, 76 cm high)
  const bench = new Group();
  bench.add(at(box(190, 5, 90, '#3a322b', 0.78), 0, BENCH_Y - 2.5, 0));
  bench.add(at(box(192, 1.2, 92, '#4a4038', 0.6), 0, BENCH_Y - 5.6, 0));
  for (const [x, z] of [[-88, -38], [88, -38], [-88, 38], [88, 38]]) bench.add(at(box(5, BENCH_Y - 5, 5, '#2b2b2d', 0.5, 0.6), x, (BENCH_Y - 5) / 2, z));
  bench.add(at(box(180, 3, 3, '#2b2b2d', 0.5, 0.6), 0, 18, -38));
  scene.add(bench);

  // ---- the hat on a stand (a head on a neck): the same hat model as the 3D picture at the top
  const standMat = new MeshStandardMaterial({ color: lin('#5a5550'), roughness: 0.55, metalness: 0.1 });
  scene.add(at(shadowy(new Mesh(new CylinderGeometry(9, 11, 3, 32), standMat)), HAT_POS.x, BENCH_Y + 1.5, HAT_POS.z));
  scene.add(at(shadowy(new Mesh(new CylinderGeometry(4.6, 5.6, 14, 24), standMat)), HAT_POS.x, BENCH_Y + 9, HAT_POS.z));
  const dummy = shadowy(new Mesh(new SphereGeometry(10, 32, 20), new MeshStandardMaterial({ color: lin('#8a837b'), roughness: 0.6 })));
  dummy.scale.set(0.95, 1.12, 1);
  scene.add(at(dummy, HAT_POS.x, HAT_POS.y - 4, HAT_POS.z));
  const hat = createHat();
  hat.group.scale.setScalar(HAT_SCALE);
  hat.group.position.copy(HAT_POS);
  for (const c of hat.casters) c.receiveShadow = true;
  scene.add(hat.group);
  hat.group.updateMatrixWorld(true);
  const S1 = V();
  hat.modules[0].g.getWorldPosition(S1);

  // S1's sound cone, drawn in the "hand" chapter: from the sensor out to the hand
  const beamMat = new MeshBasicMaterial({ color: lin('#ff5a47'), transparent: true, opacity: 0, depthWrite: false, blending: AdditiveBlending, side: DoubleSide, toneMapped: false });
  const beamLen = S1.z - PALM.z;
  const beam = new Mesh(new ConeGeometry(8, beamLen, 32, 1, true), beamMat);
  beam.rotation.x = Math.PI / 2;            // the cone's point at S1, opening towards the hand
  scene.add(at(beam, S1.x, S1.y, S1.z - beamLen / 2));

  // ---- the Arduino UNO R4 WiFi (drawn about twice its size), with its 12 x 8 LED matrix
  const arduino = new Group();
  arduino.position.copy(ARDUINO);
  arduino.rotation.y = -0.22;
  arduino.add(at(box(15, 1.3, 11, '#0e7c86', 0.45), 0, 0.65, 0));
  arduino.add(at(box(3.6, 2.6, 4.2, '#c9ccd1', 0.3, 0.8), -6.4, 2.6, -2.6));   // the USB-C socket
  arduino.add(at(box(4.4, 2.8, 3.4, '#1b1b1b', 0.6), -6, 2.7, 3.2));           // the power socket
  arduino.add(at(box(11, 1.4, 1.2, '#151515', 0.6), 1.5, 2, -4.9));            // the pin headers
  arduino.add(at(box(11, 1.4, 1.2, '#151515', 0.6), 1.5, 2, 4.9));
  const leds = new InstancedMesh(new BoxGeometry(0.46, 0.32, 0.46), new MeshBasicMaterial({ color: 0xffffff, toneMapped: false }), 96);
  const LED_ON = lin('#ff3b2e').multiplyScalar(2.2), LED_DARK = lin('#2a1210');
  {
    const m = new Matrix4();
    for (let r = 0; r < 8; r++) for (let c = 0; c < 12; c++) {
      m.makeTranslation(-1.6 + c * 0.72, 1.5, -2.6 + r * 0.72);
      leds.setMatrixAt(r * 12 + c, m);
      leds.setColorAt(r * 12 + c, LED_DARK);
    }
  }
  arduino.add(leds);
  scene.add(arduino);
  arduino.updateMatrixWorld(true);
  const ARDUINO_TOP = arduino.localToWorld(V().set(0, 3, 0));
  let hatIp = '192.168.43.17';
  let ledText = textColumns(hatIp);

  // ---- the PCA9685 board (it drives the 8 motors through the ULN2803), and a power bank
  const pca = new Group();
  pca.position.copy(PCA);
  pca.rotation.y = 0.15;
  pca.add(at(box(13, 1.1, 6.2, '#1f4f9a', 0.45), 0, 0.55, 0));
  {
    const pins = new InstancedMesh(new BoxGeometry(0.42, 1.6, 0.42), new MeshStandardMaterial({ color: lin('#d4af37'), metalness: 0.9, roughness: 0.3 }), 48);
    const m = new Matrix4();
    for (let c = 0; c < 16; c++) for (let r = 0; r < 3; r++) { m.makeTranslation(-5.2 + c * 0.7, 1.7, 1.4 + r * 0.7); pins.setMatrixAt(c * 3 + r, m); }
    pca.add(pins);
  }
  scene.add(pca);
  scene.add(at(box(11, 3.2, 7, '#232323', 0.5), -12, BENCH_Y + 1.6, 26));

  // ---- wires: the Arduino and the motor board to the hat, and the I2C pair between the two boards
  const wire = (pts, color, r = 0.42) => {
    const m = new Mesh(new TubeGeometry(new CatmullRomCurve3(pts), 48, r, 6), new MeshStandardMaterial({ color: lin(color), roughness: 0.45 }));
    m.castShadow = true;
    scene.add(m);
  };
  wire([V3(26, 79, 4), V3(18, 82, -2), V3(8, 84, -8), V3(4, 90, -8)], '#d43c2f');
  wire([V3(27, 79, 6), V3(20, 81, 2), V3(10, 82, -4), V3(5, 88, -6)], '#2a2a2a');
  wire([V3(-33, 78, 3), V3(-24, 81, -2), V3(-12, 83, -8), V3(-5, 89, -8)], '#e2b23a');
  wire([V3(-33, 78, 5), V3(-22, 80, 2), V3(-12, 82, -3), V3(-5, 87, -6)], '#3f7fd0');
  wire([V3(24, 79, 10), V3(0, 86, 16), V3(-24, 82, 10), V3(-32, 78, 7)], '#4caf50');
  wire([V3(24, 79, 11), V3(0, 85, 18), V3(-24, 81, 11), V3(-32, 78, 8)], '#f0f0f0');
  // the USB cable from the laptop to the Arduino, and the beads that run along it while the program uploads
  const usbCurve = new CatmullRomCurve3([V3(58, 77, 20), V3(48, 77.5, 22), V3(36, 78, 14), V3(24.5, 79, 6)]);
  scene.add(shadowy(new Mesh(new TubeGeometry(usbCurve, 40, 0.55, 6), new MeshStandardMaterial({ color: lin('#9a9a9a'), roughness: 0.4 }))));
  const beadMat = new MeshBasicMaterial({ color: lin('#ffd9a8').multiplyScalar(2), transparent: true, opacity: 0, toneMapped: false, blending: AdditiveBlending, depthWrite: false });
  const beads = [0, 1, 2].map(() => { const b = new Mesh(new SphereGeometry(0.9, 10, 8), beadMat); scene.add(b); return b; });

  // ---- the laptop (its screen is a canvas: the code, the Serial Monitor, then this page reading the hat)
  const laptop = new Group();
  laptop.position.copy(LAPTOP);
  laptop.rotation.y = LAPTOP_YAW;
  laptop.add(at(box(34, 1.6, 23, '#2c2d30', 0.35, 0.7), 0, 0.8, 2));
  const keyboard = at(new Mesh(new PlaneGeometry(30, 10), new MeshStandardMaterial({ color: lin('#17181a'), roughness: 0.8 })), 0, 1.65, 3);
  keyboard.rotation.x = -Math.PI / 2;
  laptop.add(keyboard);
  const lid = new Group();
  lid.position.set(0, 1.6, -9.5);
  lid.rotation.x = -0.28;
  lid.add(at(box(34, 22.5, 1, '#2c2d30', 0.35, 0.7), 0, 11.25, -0.5));
  const lapScreen = canvasTex(640, 400);
  lid.add(at(new Mesh(new PlaneGeometry(31.4, 19.6), new MeshBasicMaterial({ map: lapScreen.t, toneMapped: false })), 0, 11.25, 0.02));
  laptop.add(lid);
  scene.add(laptop);
  laptop.updateMatrixWorld(true);
  const KEYS = { L: laptop.localToWorld(V().set(-6, 4.2, 2)), R: laptop.localToWorld(V().set(6, 4.2, 2)) };
  const LAPTOP_SCREEN = laptop.localToWorld(V().set(0, 13, -9));
  // the stool
  const stool = new Group();
  stool.position.copy(PLACES[0].pos);
  stool.add(at(box(30, 3, 30, '#3b3b3e', 0.5, 0.4), 0, 57, 0));
  for (const [x, z] of [[-12, -12], [12, -12], [-12, 12], [12, 12]]) stool.add(at(box(2.4, 56, 2.4, '#2a2a2c', 0.4, 0.7), x, 28, z));
  scene.add(stool);

  // ---- the MATLAB desk and monitor (the screen: a MATLAB window plotting the same 8 distances)
  const desk = new Group();
  desk.position.copy(DESK);
  desk.rotation.y = DESK_YAW;
  desk.add(at(box(80, 3, 50, '#2f2b28', 0.75), 0, 72.5, 0));
  for (const [x, z] of [[-36, -21], [36, -21], [-36, 21], [36, 21]]) desk.add(at(box(3, 71, 3, '#2b2b2d', 0.5, 0.6), x, 35.5, z));
  desk.add(at(box(10, 1.2, 8, '#2b2b2d', 0.4, 0.7), 0, 74.6, -8));
  desk.add(at(box(2.4, 16, 2.4, '#2b2b2d', 0.4, 0.7), 0, 82, -9));
  desk.add(at(box(58, 35, 2, '#1c1c1e', 0.4, 0.5), 0, 104, -9.5));
  const monScreen = canvasTex(768, 448);
  desk.add(at(new Mesh(new PlaneGeometry(55, 32), new MeshBasicMaterial({ map: monScreen.t, toneMapped: false })), 0, 104, -8.4));
  desk.add(at(box(36, 1.2, 12, '#26262a', 0.5, 0.3), 0, 74.6, 10));   // the keyboard
  scene.add(desk);
  desk.updateMatrixWorld(true);
  const MONITOR_SCREEN = desk.localToWorld(V().set(0, 104, -8));

  // ---- the people
  const team = ROLES.map((r, i) => makeEngineer(r, i));
  team.forEach((e, i) => {
    const p = PLACES[i];
    e.home.copy(p.pos);
    e.pos.copy(p.pos);
    e.faceYaw = yawTo(p.pos, p.face);
    e.want.sit = !!p.sit;
    scene.add(e.root);
  });
  const [coder, motors, sensors, network, matlab] = team;

  // the soldering iron (in Motors' hand), and its smoke
  const iron = new Group();
  iron.add(at(new Mesh(new CylinderGeometry(0.9, 1.1, 11, 12), new MeshStandardMaterial({ color: lin('#c33b2a'), roughness: 0.5 })), 0, -2, 0));
  iron.add(at(new Mesh(new CylinderGeometry(0.45, 0.6, 7, 10), new MeshStandardMaterial({ color: lin('#b8b8b8'), metalness: 0.9, roughness: 0.25 })), 0, -11, 0));
  const tipMat = new MeshBasicMaterial({ color: lin('#ff8a3c').multiplyScalar(2.5), toneMapped: false });
  const tip = at(new Mesh(new ConeGeometry(0.45, 2.4, 10), tipMat), 0, -15.6, 0);
  tip.rotation.x = Math.PI;
  iron.add(tip);
  iron.traverse((m) => { m.castShadow = true; });
  iron.position.y = -LEN.fore;
  motors.arms.R.el.add(iron);
  const smoke = [];
  {
    const { g, t } = canvasTex(64, 64);
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,0.55)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    for (let i = 0; i < 14; i++) {
      const m = new Mesh(new PlaneGeometry(4, 4), new MeshBasicMaterial({ map: t, transparent: true, opacity: 0, depthWrite: false, color: lin('#cfcfcf') }));
      m.visible = false;
      scene.add(m);
      smoke.push({ m, born: -99, x: 0, y: 0, z: 0 });
    }
  }
  const TIP = V();

  // the phone (in Network's hand): its screen shows the hotspot switch and how many devices joined
  const phone = new Group();
  phone.add(box(7.4, 14.6, 0.9, '#1a1a1c', 0.3, 0.6));
  const phoneScreen = canvasTex(160, 320);
  phone.add(at(new Mesh(new PlaneGeometry(6.6, 13.6), new MeshBasicMaterial({ map: phoneScreen.t, toneMapped: false })), 0, 0, 0.47));
  scene.add(phone);
  const PHONE = V();
  // Wi-Fi waves travelling from the phone to the Arduino while the hat joins
  const rings = [0, 1, 2].map(() => {
    const m = new Mesh(new TorusGeometry(1, 0.05, 6, 48), new MeshBasicMaterial({ color: lin('#9fbf8f').multiplyScalar(1.8), transparent: true, opacity: 0, depthWrite: false, toneMapped: false, blending: AdditiveBlending }));
    scene.add(m);
    return m;
  });

  // data dots: questions go laptop (or MATLAB) -> phone -> Arduino; each answer comes back the same way
  const dotGeo = new SphereGeometry(1.5, 12, 8);
  const ASK_COL = lin('#e9c49e').multiplyScalar(2.4), ANSWER_COL = lin('#cfe3f2').multiplyScalar(2.2), MATLAB_COL = lin('#ff9a5c').multiplyScalar(2.4);
  const routes = {};
  const two = () => [new QuadraticBezierCurve3(V(), V(), V()), new QuadraticBezierCurve3(V(), V(), V())];
  for (const k of ['lapAsk', 'lapAnswer', 'matAsk', 'matAnswer']) routes[k] = two();
  const arc = (c, from, to) => {         // a curve from one point to another, rising in the middle
    c.v0.copy(from); c.v2.copy(to);
    c.v1.copy(from).lerp(to, 0.5);
    c.v1.y += from.distanceTo(to) * 0.28;
  };
  function updateRoutes() {
    arc(routes.lapAsk[0], LAPTOP_SCREEN, PHONE); arc(routes.lapAsk[1], PHONE, ARDUINO_TOP);
    arc(routes.lapAnswer[0], ARDUINO_TOP, PHONE); arc(routes.lapAnswer[1], PHONE, LAPTOP_SCREEN);
    arc(routes.matAsk[0], MONITOR_SCREEN, PHONE); arc(routes.matAsk[1], PHONE, ARDUINO_TOP);
    arc(routes.matAnswer[0], ARDUINO_TOP, PHONE); arc(routes.matAnswer[1], PHONE, MONITOR_SCREEN);
  }
  const ANSWER_OF = { lapAsk: 'lapAnswer', matAsk: 'matAnswer' };
  const packets = Array.from({ length: 40 }, () => {
    const m = new Mesh(dotGeo, new MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, toneMapped: false, blending: AdditiveBlending, depthWrite: false }));
    m.visible = false;
    scene.add(m);
    return { m, on: false, t0: 0, kind: 'lapAsk' };
  });
  function sendPacket(kind, color, now, big = false) {
    const p = packets.find((q) => !q.on);
    if (!p) return;
    Object.assign(p, { on: true, t0: now, kind });
    p.m.material.color.copy(color);
    p.m.scale.setScalar(big ? 1.9 : kind.endsWith('Answer') ? 0.8 : 1);
    p.m.visible = true;
  }

  // ---- the speech bubbles and name tags (HTML over the canvas)
  const tags = team.map((e) => {
    const tag = document.createElement('span');
    tag.className = 'team__tag';
    tag.dataset.who = String(e.idx);
    tag.innerHTML = `<b>${e.idx + 1}</b>${e.role.name}`;
    // the bubble holds its whole line twice: once hidden (so the bubble has its final size from the start)
    // and once typed out over it
    const bub = document.createElement('span');
    bub.className = 'team__bubble';
    bub.innerHTML = '<span class="team__ghost"></span><span class="team__say"></span>';
    labels.append(tag, bub);
    return { tag, bub, ghost: bub.firstChild, say: bub.lastChild, shown: '', full: '', ts: {}, bs: {}, x: 0, y: 0, top: 0, vis: false, line: null };
  });
  // two small markers: the name of the motor that buzzes now (M1 to M8), and the hand's distance from S1
  const chip = document.createElement('span');
  chip.className = 'team__chip';
  const cmTag = document.createElement('span');
  cmTag.className = 'team__chip team__chip--cm';
  cmTag.textContent = '25 cm';
  labels.append(chip, cmTag);
  const chipS = {}, cmS = {};

  // ---- what the page knows: its newest answer (from the real hat, or the simulation)
  let page = null, pageMode = 'sim';
  document.addEventListener('hat:state', (e) => {
    page = e.detail.s;
    pageMode = e.detail.mode;
    // in the streaming chapters, each answer the page receives sends one dot on its trip
    if (storyOn('stream', 'hand', 'tune') && running && moving()) sendPacket('lapAsk', ASK_COL, clockS);
  });
  document.addEventListener('hat:link', (e) => {
    if (!e.detail.base) return;
    hatIp = e.detail.base.replace(/^https?:\/\//, '').replace(/:\d+$/, '');
    ledText = textColumns(hatIp);
  });

  // what the hat and the screens show: the page's answer, with the story's own moments laid over it
  const FALLBACK = { dist: [118, null, 64, null, 150, null, 42, 170], ok: Array(8).fill(true), motor: [0, 0, 1, 0, 0, 0, 1, 0], strength: [0, 0, 51, 0, 0, 0, 79, 0], paused: false };
  let alertNow = 100;
  const shownState = { dist: [], ok: [], motor: [], strength: [], alert: 100, paused: false };
  function shown() {
    const s = page || FALLBACK;
    const o = shownState;
    o.dist = s.dist.slice(); o.ok = s.ok.slice(); o.motor = s.motor.slice(); o.strength = s.strength.slice();
    o.alert = Math.round(alertNow); o.paused = s.paused;
    if (chapter.key === 'hand' && handIn > 0.95) { o.dist[0] = 25; o.ok[0] = true; o.motor[0] = 2; o.strength[0] = 93; }
    return o;
  }

  // ---- the story's clock
  let story = 0;            // seconds into the story
  let playing = !reducedQ.matches;
  let chapter = CHAPTERS[0], chIdx = -1, chT = 0;
  let handIn = 0;
  const moving = () => playing && !reducedQ.matches;
  const storyOn = (...keys) => keys.includes(chapter.key);
  const reactAt = [];       // when each engineer turns to the hat (buzz and hand chapters): the nearest first
  function setChapterFromStory() {
    let k = 0;
    while (k < CHAPTERS.length - 1 && story >= STARTS[k + 1]) k++;
    const changed = k !== chIdx;
    chIdx = k;
    chapter = CHAPTERS[k];
    chT = story - STARTS[k];
    if (changed) onChapter();
  }
  function onChapter() {
    chapterText(chIdx);
    const cause = chapter.key === 'buzz' ? PULSE_AT : chapter.key === 'hand' ? HAND_AT : null;
    team.forEach((e, i) => {
      const d = e.home.distanceTo(HAT_POS);
      reactAt[i] = cause == null ? null : cause + 0.05 + d / 1400 + (i % 2) * 0.04;
    });
    for (const p of packets) { p.on = false; p.m.visible = false; }
  }
  function jump(k, still) {
    story = STARTS[k] + (still ? STILL_AT[k] : 0);
    setChapterFromStory();
    snapAll = true;
    wake(true);
  }
  goTo = (k) => jump(k, !moving());
  function setPlaying(on) {
    playing = on;
    if (ui.play) ui.play.setAttribute('aria-pressed', String(!on));
    if (playLabel) playLabel.textContent = on ? 'Pause the story' : 'Play the story';
  }
  if (ui.play) ui.play.addEventListener('click', () => {
    setPlaying(!playing);
    if (reducedQ.matches && playing) story = STARTS[chIdx];   // reduced motion: Play plays from the chapter's start
    wake(true);
  });
  setPlaying(playing);

  // ---- the camera: it eases from shot to shot; a drag turns it a little, and it drifts back
  const cam = { look: V(), az: 0, el: 0, dist: 500 };
  let snapAll = true;
  const drag = { yaw: 0, pitch: 0, on: false, x: 0, y: 0, idle: 0, moved: 0 };
  // which shot now. The camera moves on a little before the effect it goes to see, so it arrives in time.
  function shotFor() {
    const k = chapter.key, ct = chT, play = moving();
    if (k === 'upload') return SHOTS.upload;
    if (k === 'buzz') return !play || ct < READY_AT - 0.3 ? SHOTS.buzzHat : SHOTS.bench;
    if (k === 'hotspot') return !play ? SHOTS.groupR : ct < JOIN_AT - 0.6 ? SHOTS.phone : SHOTS.joined;
    if (k === 'stream') return !play ? SHOTS.groupL : ct < 3.3 ? SHOTS.matlab : SHOTS.bench;
    if (k === 'hand') return SHOTS.hand;
    return play && ct > 6.9 ? SHOTS.wide : SHOTS.group;   // the story ends on the whole team
  }
  let shotNow = SHOTS.wide;
  function aim(dt, t, snap) {
    const s = shotNow = shotFor();
    const aspect = camera.aspect;
    const tanH = Math.tan(MathUtils.degToRad(FOV / 2));
    const W = MathUtils.lerp(s.Wm, s.W, clamp((aspect - 0.55) / 1.1, 0, 1));
    const dist = Math.max(W / (tanH * aspect), s.H / tanH);
    const k = snap ? 1e3 : 1.5;
    if (snap) cam.look.copy(s.look); else cam.look.lerp(s.look, 1 - Math.exp(-k * dt));
    cam.az = approach(cam.az, s.az, k, dt);
    cam.el = approach(cam.el, s.el, k, dt);
    cam.dist = approach(cam.dist, dist, k, dt);
    if (!drag.on) {
      drag.idle += dt;
      if (drag.idle > 2.5) { drag.yaw = approach(drag.yaw, 0, 1.2, dt); drag.pitch = approach(drag.pitch, 0, 1.2, dt); }
    }
    const drift = moving() ? 1 : 0;
    const az = MathUtils.degToRad(cam.az + drag.yaw + drift * Math.sin(t * 0.13) * 3);
    const el = MathUtils.degToRad(clamp(cam.el + drag.pitch + drift * Math.sin(t * 0.09) * 1.2, 3, 50));
    camera.position.set(
      cam.look.x + Math.sin(az) * Math.cos(el) * cam.dist,
      cam.look.y + Math.sin(el) * cam.dist,
      cam.look.z + Math.cos(az) * Math.cos(el) * cam.dist,
    );
    camera.lookAt(cam.look);
  }
  canvas.addEventListener('pointerdown', (e) => {
    drag.on = true; drag.x = e.clientX; drag.y = e.clientY; drag.moved = 0; drag.idle = 0;
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag.on) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    drag.moved += Math.abs(dx) + Math.abs(dy);
    drag.x = e.clientX; drag.y = e.clientY;
    drag.yaw = clamp(drag.yaw - dx * 0.25, -40, 40);
    drag.pitch = clamp(drag.pitch + dy * 0.12, -10, 18);
    drag.idle = 0;
    wake(true);
  });
  const ray = new Raycaster(), ndc = new Vector2();
  canvas.addEventListener('pointerup', (e) => {
    drag.on = false;
    if (drag.moved > 6) return;
    // a click (not a drag) on an engineer opens their chapter
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hit = ray.intersectObjects(team.map((m) => m.root), true)[0];
    if (hit && hit.object.userData.who != null) pick(hit.object.userData.who);
  });
  canvas.addEventListener('pointercancel', () => { drag.on = false; });
  labels.addEventListener('click', (e) => {
    const tg = e.target.closest('.team__tag');
    if (tg) pick(+tg.dataset.who);
  });
  function pick(who) {
    const k = CHAPTERS.findIndex((c) => c.lead === who);
    if (k >= 0) goTo(k);
  }

  // ---- what each engineer does now: the chapter's part, or their own quiet work
  const _a = V(), _b = V();
  function direct(t) {
    const k = chapter.key, ct = chT;
    for (const e of team) {
      const w = e.want;
      w.crouch = 0; w.lean = 0; w.talk = 0;
      w.pole.L.set(0, 0, 0); w.pole.R.set(0, 0, 0);
      const sway = Math.sin(t * 1.3 + e.idx * 1.7) * 0.8;   // hands at rest move a little with the breath
      toWorld(e, -15, 81 + sway, 4, w.hand.L);
      toWorld(e, 15, 81 - sway, 4, w.hand.R);
      w.look.copy(HAT_POS);
    }
    // 1 Code: types at the laptop, eyes on its screen
    {
      const w = coder.want;
      w.lean = 0.25;
      const typing = k === 'upload' ? (ct < UPLOAD_TO ? 1 : 0.2) : k === 'stream' || k === 'tune' ? 0.6 : 0.3;
      w.hand.L.copy(KEYS.L); w.hand.L.y += Math.abs(Math.sin(t * 13)) * 1.4 * typing;
      w.hand.R.copy(KEYS.R); w.hand.R.y += Math.abs(Math.sin(t * 11 + 1.3)) * 1.4 * typing;
      toWorld(coder, -40, 60, -10, w.pole.L);
      toWorld(coder, 40, 60, -10, w.pole.R);
      w.look.copy(LAPTOP_SCREEN);
      if (k === 'hotspot' && ct > JOIN_AT) network.head.getWorldPosition(w.look);
    }
    // 2 Motors: solders the motor board; stops to watch the buzz and the hand
    {
      const w = motors.want;
      const watching = k === 'buzz' || (k === 'hand' && ct > HAND_AT) || k === 'tune';
      if (watching) {
        w.lean = 0.06; w.crouch = 1;
        toWorld(motors, 16, 100, 14, w.hand.R);
      } else {
        w.lean = 0.42; w.crouch = 9;
        w.hand.R.set(PCA.x + 2 + Math.sin(t * 2.6) * 1.6, PCA.y + 19 + Math.sin(t * 5) * 0.6, PCA.z + 6 + Math.cos(t * 2.1) * 1.2);
        w.hand.L.set(PCA.x - 8, PCA.y + 5, PCA.z - 2);
        w.look.copy(PCA);
      }
      toWorld(motors, 45, 90, -20, w.pole.R);
    }
    // 3 Sensors: fits the sensors on the hat; in the hand chapter holds a palm 25 cm in front of S1
    {
      const w = sensors.want;
      w.lean = 0.3; w.crouch = 7;
      const fiddle = Math.sin(t * 3.1) * 1.2;
      w.hand.L.set(HAT_POS.x - 14.5, HAT_POS.y + 4 + fiddle, HAT_POS.z - 3);
      w.hand.R.set(HAT_POS.x + 14.5, HAT_POS.y + 4 - fiddle, HAT_POS.z - 3);
      toWorld(sensors, -50, 80, -10, w.pole.L);
      toWorld(sensors, 50, 80, -10, w.pole.R);
      handIn = 0;
      if (k === 'hand') {
        const reach = smooth(0.4, HAND_AT, ct) * (1 - smooth(6.2, 6.9, ct));
        handIn = reach;
        w.hand.R.lerp(PALM, reach);
        w.hand.L.lerp(toWorld(sensors, -15, 81, 4, _a), reach);
        w.lean = MathUtils.lerp(0.3, 0.12, reach);
        w.crouch = MathUtils.lerp(7, 4, reach);
      }
      if (k === 'tune') { w.lean = 0.05; w.crouch = 0; toWorld(sensors, -15, 81, 4, w.hand.L); toWorld(sensors, 15, 81, 4, w.hand.R); }
    }
    // 4 Network: holds the phone; raises it to show the hotspot coming on
    {
      const w = network.want;
      const up = k === 'hotspot' ? smooth(0.1, 0.9, ct) * (1 - smooth(5.6, 6.4, ct)) : 0;
      toWorld(network, 10, 112 + up * 30, 22 + up * 10, w.hand.R);
      toWorld(network, 50, 80, -20, w.pole.R);
      w.look.copy(up > 0.2 ? PHONE : storyOn('stream', 'hand') ? HAT_POS : PHONE);
      if (k === 'hotspot' && ct > JOIN_AT) w.look.copy(ARDUINO);
    }
    // 5 MATLAB: watches the plot; points at it while explaining
    {
      const w = matlab.want;
      w.look.copy(MONITOR_SCREEN);
      if (k === 'buzz') w.look.copy(HAT_POS);
      if (k === 'stream') {
        const point = smooth(0.3, 1.0, ct) * (1 - smooth(5.8, 6.6, ct));
        const sh = toWorld(matlab, -8, 136, 0, _a);
        _b.subVectors(MONITOR_SCREEN, sh).normalize();
        w.hand.L.lerp(sh.addScaledVector(_b, 54), point);
        if (ct > 3.5) coder.head.getWorldPosition(w.look);
      }
    }
    // the talk itself: whoever has a bubble up moves their mouth and gestures a little
    let speaker = -1;
    for (const [atS, who, , dur] of chapter.lines) {
      if (ct < atS || ct >= atS + dur) continue;
      speaker = who;
      const e = team[who];
      e.want.talk = 1;
      const busy = who === 0 || (who === 2 && k === 'hand') || (who === 4 && k === 'stream');
      if (!busy) toWorld(e, 12 + Math.sin(t * 2.3) * 4, 108 + Math.sin(t * 3.1) * 5, 24, e.want.hand.R);
    }
    // the discussion (last chapter): everyone looks at whoever is talking
    if (k === 'tune' && speaker >= 0) {
      team[speaker].head.getWorldPosition(_b);
      team.forEach((e, i) => { if (i !== speaker) e.want.look.copy(_b); });
    }
    // once the new alert distance has arrived, the team checks the MATLAB plot
    if (k === 'tune' && ct > SEND_AT + TRIP_S) team.forEach((e, i) => { if (i !== 0) e.want.look.copy(MONITOR_SCREEN); });
    // the turn to the hat, at its cause (the first buzz, the hand arriving): the nearest person first
    team.forEach((e, i) => { if (reactAt[i] != null && ct >= reactAt[i] && ct < reactAt[i] + 2.2) e.want.look.copy(HAT_POS); });
  }

  // MATLAB steps over to talk in the last chapter, and back to the desk at its end
  function walk(dt, snap) {
    const going = chapter.key === 'tune' && chT > 0.2 && chT < 7.6;
    const goal = going ? MATLAB_TALK : matlab.home;
    const faceTo = going ? MATLAB_TALK_FACE : PLACES[4].face;
    if (snap) { matlab.pos.copy(goal); matlab.faceYaw = yawTo(goal, faceTo); matlab.speed = 0; return; }
    const d = goal.distanceTo(matlab.pos);
    if (d > 0.5) {
      const step = Math.min(d, 58 * dt);
      _a.subVectors(goal, matlab.pos).normalize();
      matlab.pos.addScaledVector(_a, step);
      matlab.faceYaw = approachAngle(matlab.faceYaw, Math.atan2(_a.x, _a.z), 8, dt);
      matlab.speed = dt > 0 ? step / dt : 0;
    } else {
      matlab.faceYaw = approachAngle(matlab.faceYaw, yawTo(matlab.pos, faceTo), 5, dt);
      matlab.speed = 0;
    }
  }

  // ---- the screens, drawn on canvases a few times a second
  const MONO = '"JetBrains Mono", ui-monospace, monospace', SANS = 'Manrope, system-ui, sans-serif';
  const codeLines = SKETCH.split('\n');
  const SETUP_LINE = Math.max(0, codeLines.findIndex((l) => /^void setup\(\)/.test(l)) - 2);
  // one line of the sketch's own Serial Monitor table (printStep), first four sensors
  function tableLine(s) {
    let out = '';
    for (let i = 0; i < 4; i++) {
      const d = !s.ok[i] ? 'err' : s.dist[i] == null ? '---' : String(s.dist[i]).padStart(3, ' ');
      out += `S${i + 1} ${d}cm ${String(s.strength[i]).padStart(3, ' ')}% | `;
    }
    return out + '…';
  }
  // the Serial Monitor at this moment of the story (the lines are the sketch's own)
  function serialLines(k, ct, s) {
    const out = [{ t: 'Smart Hat (smart_hat_8way) starting.' }, { t: `Wi-Fi: joining "${HOTSPOT}" ...` }];
    if (k === 'buzz' && ct < READY_AT) return out;
    out.push({ t: 'Hat ready: each sensor now drives its motor.', c: '#9fbf8f' });
    const from = k === 'buzz' ? READY_AT : -3;
    const n = Math.floor((ct - from) * 4);       // the table: 4 lines a second
    for (let j = 0; j < n; j++) {
      const when = from + j / 4;
      if (k === 'hotspot' && when >= JOIN_AT && when - 0.25 < JOIN_AT) {
        out.push({ t: '' }, { t: `Wi-Fi: connected. Hat IP address: ${hatIp}`, c: '#e9c49e' }, { t: 'Type this address into the web page (index.html).', c: '#e9c49e' }, { t: '' });
      }
      out.push({ t: tableLine(s), c: '#8d949b' });
    }
    return out;
  }
  function drawLaptop(k, ct, s) {
    const { g, c, t } = lapScreen;
    const W = c.width, H = c.height;
    g.fillStyle = '#16171a';
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#212226';
    g.fillRect(0, 0, W, 34);
    g.font = `500 15px ${SANS}`;
    g.fillStyle = '#c9c9c9';
    if (k === 'upload') {
      g.fillText('smart_hat_8way.ino  ·  Arduino IDE', 16, 23);
      g.font = `14px ${MONO}`;
      const first = SETUP_LINE + (Math.floor(ct * 1.6) % 24);
      for (let j = 0; j < 15; j++) {
        const line = (codeLines[first + j] || '').slice(0, 60);
        g.fillStyle = /^\s*\/\//.test(line) ? '#7f8b96' : '#d6d6d6';
        g.fillText(String(first + j + 1).padStart(3, ' '), 10, 60 + j * 19.5);
        g.fillText(line, 52, 60 + j * 19.5);
      }
      const u = clamp((ct - UPLOAD_FROM) / (UPLOAD_TO - UPLOAD_FROM), 0, 1);
      g.fillStyle = 'rgba(17,17,17,0.94)';
      g.fillRect(0, H - 66, W, 66);
      g.fillStyle = '#e9e5df';
      g.font = `500 17px ${SANS}`;
      g.fillText(u < 1 ? `Uploading… ${Math.round(u * 100)}%` : 'Done uploading.', 18, H - 39);
      g.fillStyle = '#2d2d30';
      g.fillRect(18, H - 26, W - 36, 9);
      g.fillStyle = u < 1 ? '#a08672' : '#9fbf8f';
      g.fillRect(18, H - 26, (W - 36) * u, 9);
    } else if (k === 'buzz' || k === 'hotspot') {
      g.fillText('Serial Monitor  ·  115200 baud', 16, 23);
      g.font = `14px ${MONO}`;
      serialLines(k, ct, s).slice(-16).forEach((l, j) => { g.fillStyle = l.c || '#d6d6d6'; g.fillText(l.t, 14, 60 + j * 21); });
    } else {
      // this web page reading the hat: the 8 distances as bars
      g.fillText('Smart Hat  ·  this page', 16, 23);
      g.font = `600 16px ${SANS}`;
      g.fillStyle = '#9fbf8f';
      g.fillText(pageMode === 'live' ? 'Live: reading the real hat' : 'Reading the hat (simulated here)', 18, 66);
      for (let i = 0; i < 8; i++) {
        const cm = s.dist[i];
        const z = zoneOf(cm, s.alert, s.ok[i]);
        const h = cm == null ? 6 : Math.max(10, 190 - cm * 0.85);
        g.fillStyle = z === 'danger' ? '#ff5a47' : z === 'near' ? '#f2b33d' : '#5b636b';
        g.fillRect(30 + i * 74, 300 - h, 44, h);
        g.fillStyle = '#9a9a9a';
        g.font = `13px ${MONO}`;
        g.fillText(`S${i + 1}`, 38 + i * 74, 322);
        g.fillText(cm == null ? '--' : `${cm}`, 38 + i * 74, 342);
      }
      g.fillStyle = '#7f8b96';
      g.font = `14px ${MONO}`;
      g.fillText(`GET /data  →  200 OK   alert ${s.alert} cm`, 18, 380);
    }
    t.needsUpdate = true;
  }
  function drawMonitor(s) {
    const { g, c, t } = monScreen;
    const W = c.width;
    g.fillStyle = '#111111';
    g.fillRect(0, 0, W, c.height);
    g.fillStyle = '#2b2b2e';
    g.fillRect(0, 0, W, 34);
    g.fillStyle = '#e5e5e5';
    g.font = `500 16px ${SANS}`;
    g.fillText('Smart Hat · MATLAB', 14, 23);
    // the radar, as the MATLAB program draws it: a wedge out to each distance, the alert ring dashed
    const cx = 230, cy = 250, head = 22, sc = 0.82;
    g.strokeStyle = '#3c3c3c';
    g.lineWidth = 1.5;
    for (let r = 50; r <= 200; r += 50) { g.beginPath(); g.arc(cx, cy, head + r * sc, 0, Math.PI * 2); g.stroke(); }
    g.setLineDash([7, 6]);
    g.strokeStyle = '#e9c49e';
    g.lineWidth = 2.5;
    g.beginPath(); g.arc(cx, cy, head + s.alert * sc, 0, Math.PI * 2); g.stroke();
    g.setLineDash([]);
    for (let i = 0; i < 8; i++) {
      const cm = s.dist[i];
      const z = zoneOf(cm, s.alert, s.ok[i]);
      const reach = cm == null ? 200 : cm;
      const a = (i * 45 - 90) * (Math.PI / 180);
      const strong = z === 'near' || z === 'danger';
      g.fillStyle = z === 'danger' ? 'rgba(255,90,71,0.78)' : z === 'near' ? 'rgba(242,179,61,0.72)' : 'rgba(223,230,234,0.16)';
      g.beginPath();
      g.arc(cx, cy, head, a - 0.31, a + 0.31);
      g.arc(cx, cy, head + reach * sc, a + 0.31, a - 0.31, true);
      g.closePath();
      g.fill();
      g.fillStyle = strong ? '#f2f2f2' : '#9a9a9a';
      g.font = `600 14px ${SANS}`;
      const lr = Math.min(head + reach * sc + 16, 205);
      g.fillText(`S${i + 1}`, cx + Math.cos(a) * lr - 9, cy + Math.sin(a) * lr + 5);
    }
    g.fillStyle = '#36383c';
    g.beginPath(); g.arc(cx, cy, head, 0, Math.PI * 2); g.fill();
    // the table beside it
    g.font = `600 15px ${SANS}`;
    g.fillStyle = '#e5e5e5';
    g.fillText(`Alert distance: ${s.alert} cm`, 470, 70);
    g.font = `14px ${MONO}`;
    for (let i = 0; i < 8; i++) {
      const cm = s.dist[i];
      const z = zoneOf(cm, s.alert, s.ok[i]);
      g.fillStyle = i % 2 ? '#1a1a1a' : '#202020';
      g.fillRect(466, 88 + i * 34, 282, 32);
      g.fillStyle = z === 'danger' ? '#ff5a47' : z === 'near' ? '#f2b33d' : '#d6d6d6';
      g.fillText(`S${i + 1}`, 476, 109 + i * 34);
      g.fillText(cm == null ? 'nothing' : `${cm} cm`, 530, 109 + i * 34);
      g.fillText(`${s.strength[i]} %`, 680, 109 + i * 34);
    }
    g.fillStyle = '#7f8b96';
    g.font = `13px ${MONO}`;
    g.fillText('webread(".../data") every 0.2 s', 470, 400);
    t.needsUpdate = true;
  }
  let phoneKey = '';
  function drawPhone(on, joined) {
    const k = `${on}-${joined}`;
    if (phoneKey === k) return;
    phoneKey = k;
    const { g, c, t } = phoneScreen;
    g.fillStyle = '#0d0d0f';
    g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#e8e8e8';
    g.font = `600 18px ${SANS}`;
    g.fillText('Hotspot', 16, 48);
    g.fillStyle = on ? '#9fbf8f' : '#3a3a3a';
    g.beginPath(); g.roundRect(100, 30, 44, 24, 12); g.fill();
    g.fillStyle = '#ffffff';
    g.beginPath(); g.arc(on ? 132 : 112, 42, 9, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#9a9a9a';
    g.font = `13px ${SANS}`;
    g.fillText('2.4 GHz', 16, 84);
    g.fillStyle = '#e8e8e8';
    g.font = `600 48px ${SANS}`;
    g.fillText(String(joined), 16, 176);
    g.font = `13px ${SANS}`;
    g.fillStyle = '#9a9a9a';
    g.fillText(joined === 1 ? 'device joined' : 'devices joined', 16, 200);
    t.needsUpdate = true;
  }

  // ---- the hat, the LED matrix, the beads, the waves, the dots, the smoke: all from the story's clock
  const MOTOR_COL = { test: lin('#c8ab93').multiplyScalar(3.2), near: lin('#f2b33d').multiplyScalar(2.4), danger: lin('#ff5a47').multiplyScalar(3.4) };
  const LED_COL = { clear: lin('#dfe6ea').multiplyScalar(1.1), far: lin('#dfe6ea').multiplyScalar(1.3), near: lin('#f2b33d').multiplyScalar(2.6), danger: lin('#ff5a47').multiplyScalar(3.2), fault: lin('#3a3a3a') };
  const LED_OFF = lin('#2a2a2a');
  const TIP_HOT = lin('#ff8a3c');
  let lastMatrix = -1, lastScreens = -1;
  let buzzing = -1, measuring = false;   // for the markers: the motor named now (-1: none); the 25 cm shown or not
  function world(t, dt, snap) {
    const k = chapter.key, ct = chT;
    // the alert distance: 100 cm, and 60 once Code's /settings?alert=60 has reached the hat
    const alertGoal = k === 'tune' && ct >= SEND_AT + TRIP_S ? 60 : 100;
    alertNow = snap ? alertGoal : approach(alertNow, alertGoal, 5, dt);
    const s = shown();
    // the hat's sensors and motors: the page's numbers; in the buzz chapter, the start-up pulse with its real timing
    const pulseMs = k === 'buzz' ? (ct - PULSE_AT) * 1000 : -1;
    buzzing = -1;
    if (pulseMs >= 0) for (let i = 0; i < 8; i++) if (inPulseSlot(i, pulseMs)) buzzing = i;
    if (k === 'hand' && handIn > 0.95 && ct > HAND_AT) buzzing = 0;   // the hand at 25 cm from S1: M1 buzzes
    const hatOn = !(k === 'upload' && ct < UPLOAD_TO + 0.3);
    let shake = 0;
    hat.modules.forEach((m, i) => {
      const z = zoneOf(s.dist[i], s.alert, s.ok[i]);
      m.ledMat.color.copy(!hatOn ? LED_OFF : pulseMs >= 0 && inPulseSlot(i, pulseMs) ? MOTOR_COL.test : LED_COL[z]);
    });
    hat.motors.forEach((m, i) => {
      let level = 0, kind = 'near';
      if (pulseMs >= 0 && inPulseSlot(i, pulseMs)) { level = 1; kind = 'test'; }
      else if (hatOn && k !== 'buzz' && !s.paused && s.motor[i] > 0) {
        level = 0.3 + 0.7 * (s.strength[i] / 100);
        kind = zoneOf(s.dist[i], s.alert, s.ok[i]) === 'danger' ? 'danger' : 'near';
      }
      const col = MOTOR_COL[kind];
      m.haloMat.color.copy(col);
      m.haloMat.opacity = Math.min(1, level * 1.1);
      m.glow.material.color.copy(col);
      m.glow.material.opacity = Math.min(1, level * 0.85);
      const gs = 7 + (kind === 'test' ? 24 : 18) * level;
      m.glow.scale.set(gs, gs, 1);
      m.disc.position.set(snap ? 0 : Math.sin(t * 90 + i) * 0.35 * level, snap ? 0 : Math.cos(t * 77 + i) * 0.35 * level, 0.45);
      shake = Math.max(shake, level);
    });
    if (snap) shake = 0;
    hat.group.position.set(HAT_POS.x + Math.sin(t * 70) * 0.06 * shake, HAT_POS.y, HAT_POS.z + Math.cos(t * 83) * 0.06 * shake);
    // S1's sound cone while the hand is there
    beamMat.opacity = k === 'hand' ? 0.24 * smooth(HAND_AT - 0.1, HAND_AT + 0.3, ct) * (1 - smooth(6.0, 6.6, ct)) : 0;
    measuring = beamMat.opacity > 0.08;

    // beads on the USB cable while the program uploads
    const uploading = k === 'upload' && ct > UPLOAD_FROM && ct < UPLOAD_TO;
    beadMat.opacity = uploading ? 0.95 : 0;
    beads.forEach((b, i) => { usbCurve.getPoint(Math.abs(t * 0.9 + i / 3) % 1, b.position); });

    // the LED matrix: a filling bar while uploading, then the IP address scrolling once the hat has joined
    const joined = !storyOn('upload', 'buzz') && !(k === 'hotspot' && ct < JOIN_AT);
    if (snap || t - lastMatrix > 0.07) {
      lastMatrix = t;
      const step = Math.floor(t * 9);
      for (let r = 0; r < 8; r++) for (let c = 0; c < 12; c++) {
        let on = false;
        if (k === 'upload' && ct < UPLOAD_TO + 0.3) on = r === 3 && c < Math.floor(clamp((ct - UPLOAD_FROM) / (UPLOAD_TO - UPLOAD_FROM), 0, 1) * 12);
        else if (joined) { const col = ledText[(step + c) % (ledText.length + 6)]; on = !!(col && r >= 1 && r <= 5 && col[r - 1]); }
        leds.setColorAt(r * 12 + c, on ? LED_ON : LED_DARK);
      }
      leds.instanceColor.needsUpdate = true;
    }

    // the phone in Network's hand; raised, it turns its screen towards us
    network.arms.R.hand.getWorldPosition(PHONE);
    PHONE.y += 7;
    phone.position.copy(PHONE);
    network.head.getWorldPosition(_a);
    const show = k === 'hotspot' ? smooth(0.2, 1.0, ct) * (1 - smooth(5.6, 6.4, ct)) : 0;
    _a.lerp(camera.position, show * 0.8);
    phone.lookAt(_a);
    phone.scale.setScalar(1 + show * 0.9);      // raised, it is drawn bigger, so its screen can be read
    const hotspotOn = !storyOn('upload', 'buzz') && !(k === 'hotspot' && ct < 0.6);
    drawPhone(hotspotOn, !hotspotOn ? 0 : k === 'hotspot' && ct < JOIN_AT ? 1 : 2);
    // Wi-Fi waves from the phone to the Arduino until it joins
    const wavesOn = k === 'hotspot' && ct > 0.6 && ct < JOIN_AT + 0.5;
    rings.forEach((r, i) => {
      const u = (t * 0.7 + i / 3) % 1;
      r.position.copy(PHONE).lerp(ARDUINO_TOP, u * 0.92);
      r.lookAt(ARDUINO_TOP);
      r.scale.setScalar(3 + u * 6);
      r.material.opacity = wavesOn ? Math.sin(u * Math.PI) * 0.9 : 0;
    });

    // the data dots
    updateRoutes();
    if (storyOn('stream', 'hand', 'tune') && moving()) {
      // MATLAB asks five times a second, on its own clock
      if (Math.floor(t * 5) !== Math.floor((t - dt) * 5)) sendPacket('matAsk', MATLAB_COL, t);
    }
    if (k === 'tune' && moving() && ct >= SEND_AT && ct - dt < SEND_AT) sendPacket('lapAsk', ASK_COL, t, true);
    for (const p of packets) {
      if (!p.on) continue;
      const u = (t - p.t0) / TRIP_S;
      if (u >= 1) {
        p.on = false; p.m.visible = false;
        if (ANSWER_OF[p.kind]) sendPacket(ANSWER_OF[p.kind], ANSWER_COL, t);   // the hat answers the way it was asked
        continue;
      }
      const half = u < 0.5 ? 0 : 1;
      routes[p.kind][half].getPoint(ease(u < 0.5 ? u * 2 : (u - 0.5) * 2), p.m.position);
      p.m.material.opacity = Math.min(1, u * 10, (1 - u) * 10);
    }

    // solder smoke rising from the iron's tip while Motors works
    tip.getWorldPosition(TIP);
    const soldering = !(k === 'buzz' || (k === 'hand' && ct > HAND_AT) || k === 'tune');
    tipMat.color.copy(TIP_HOT).multiplyScalar(soldering ? 2.6 + Math.sin(t * 9) * 0.4 : 1.2);
    smoke.forEach((sm, i) => {
      let age = t - sm.born;
      if (age > 2.4 && soldering && !snap && Math.random() < dt * 3) { sm.born = t; sm.x = TIP.x; sm.y = TIP.y; sm.z = TIP.z; age = 0; }
      const visible = age >= 0 && age < 2.4 && !snap;
      sm.m.visible = visible;
      if (!visible) return;
      sm.m.position.set(sm.x + Math.sin(age * 2 + i) * 2.5, sm.y + age * 12, sm.z + Math.cos(age * 1.7 + i) * 2);
      sm.m.scale.setScalar(0.6 + age * 1.2);
      sm.m.material.opacity = 0.35 * (1 - age / 2.4) * Math.min(1, age * 4);
      sm.m.quaternion.copy(camera.quaternion);
    });

    // the two screens, about eight times a second
    if (snap || t - lastScreens > 0.12) {
      lastScreens = t;
      drawLaptop(k, ct, s);
      drawMonitor(s);
    }
  }

  // ---- bubbles, name tags and the two markers: placed where the heads (and the motor, and the hand) are on
  // screen. Then they are moved apart: one that would cover a label placed before it moves up, above that label.
  const _h = V(), _m = V();
  let lastW = 0, lastH = 0;
  const placed = [];                         // the labels placed so far in this frame: [left, top, right, bottom]
  const covers = (l, t, w, h) => placed.find((p) => l < p[2] && l + w > p[0] && t < p[3] && t + h > p[1]);
  function clearTop(l, t, w, h) {            // the top at which a w x h label covers no label placed before it
    let up = t;                              // first try above whatever it covers...
    for (let n = 0; n < 10; n++) { const q = covers(l, up, w, h); if (!q) break; up = q[1] - h - 4; }
    if (up < 6) {                            // ...and when that leaves the picture, below it
      up = Math.max(t, 6);
      for (let n = 0; n < 10; n++) { const q = covers(l, up, w, h); if (!q) break; up = q[3] + 4; }
    }
    placed.push([l, up, l + w, up + h]);
    return up;
  }
  // a label's size, measured again only when its words change (measuring makes the browser lay the page out)
  function sizeOf(el, o, words) {
    if (o.words !== words || !o.w) { o.words = words; o.w = el.offsetWidth; o.h = el.offsetHeight; }
    return o;
  }
  const px = (l, t) => `translate3d(${l.toFixed(1)}px, ${t.toFixed(1)}px, 0)`;
  const toScreen = (p, W, H) => { _m.copy(p).project(camera); return [(_m.x * 0.5 + 0.5) * W, (-_m.y * 0.5 + 0.5) * H]; };
  function overlay() {
    const W = lastW, H = lastH;
    const still = !moving();
    placed.length = 0;
    // 1. the markers: "M1" to "M8" under the motor that buzzes now; "25 cm" over the hand's sound cone
    chip.classList.toggle('is-on', buzzing >= 0);
    if (buzzing >= 0) {
      const words = `M${buzzing + 1}`;
      if (chip.textContent !== words) chip.textContent = words;
      const o = sizeOf(chip, chipS, words);
      const [x, y] = toScreen(hat.motors[buzzing].g.getWorldPosition(_h), W, H);
      const l = x - o.w / 2, t = y + 10;
      placed.push([l, t, l + o.w, t + o.h]);
      chip.style.transform = px(l, t);
    }
    cmTag.classList.toggle('is-on', measuring);
    if (measuring) {
      const o = sizeOf(cmTag, cmS, 'cm');
      const [x, y] = toScreen(_h.copy(S1).add(PALM).multiplyScalar(0.5), W, H);
      const l = x - o.w / 2, t = y - o.h - 16;
      placed.push([l, t, l + o.w, t + o.h]);
      cmTag.style.transform = px(l, t);
    }
    // 2. what each engineer says now, typed out. In a still picture: every line of the chapter said by then.
    tags.forEach((tg, i) => {
      tg.line = null;
      for (const [atS, who, text, dur] of chapter.lines) {
        if (who !== i) continue;
        if (still) { if (atS <= chT) tg.line = { text, n: 999, at: atS }; }
        else if (chT >= atS && chT < atS + dur) tg.line = { text, n: Math.floor((chT - atS) * 42), at: atS };
      }
    });
    // 3. the name tags, over the heads; the lowest on screen first (the nearer people keep their places)
    const order = [];
    team.forEach((e, i) => {
      const tg = tags[i];
      e.head.getWorldPosition(_h);
      _h.y += 26;
      _h.project(camera);
      // shown while the head is in the picture. A head just above the top edge keeps its tag at the edge, but
      // only for the one the chapter is about or one who speaks (a close shot is not crowded with tags).
      const inX = _h.z < 1 && Math.abs(_h.x) < 1.02 && _h.y > -1.02;
      const nearTop = (-_h.y * 0.5 + 0.5) * H < 34;
      const wanted = chapter.lead === i || !!tg.line;
      const sparse = shotNow.close || W < 560;   // a close shot or a narrow frame: only the tags that matter
      tg.vis = inX && (wanted ? _h.y < 3 : _h.y < 1.4 && !nearTop && !sparse);
      tg.x = (_h.x * 0.5 + 0.5) * W;
      tg.y = Math.max((-_h.y * 0.5 + 0.5) * H, 30);
      tg.tag.classList.toggle('is-off', !tg.vis);
      tg.tag.classList.toggle('is-lead', chapter.lead === i);
      if (tg.vis) order.push(tg);
    });
    order.sort((a, b) => b.y - a.y);
    for (const tg of order) {
      const o = sizeOf(tg.tag, tg.ts, 'tag');
      tg.left = clamp(tg.x - o.w / 2, 6, W - o.w - 6);
      tg.top = clearTop(tg.left, tg.y - o.h, o.w, o.h);
      tg.tag.style.transform = px(tg.left, tg.top);
    }
    // 4. the bubbles: above the speaker's tag, opening to the right (to the left near the right edge). With no
    // room above (a head near the top), beside the tag instead. The newest line keeps its place; older ones move.
    const says = tags.filter((tg) => tg.line && tg.vis);
    for (const tg of tags) if (!says.includes(tg)) tg.bub.classList.remove('is-on');
    says.sort((a, b) => b.line.at - a.line.at);
    for (const tg of says) {
      const full = tg.line.text.replace('{ip}', hatIp);
      if (tg.full !== full) { tg.full = full; tg.ghost.textContent = full; }
      const txt = full.slice(0, tg.line.n);
      if (tg.shown !== txt) { tg.say.textContent = txt; tg.shown = txt; }
      tg.bub.classList.add('is-on');
      const o = sizeOf(tg.bub, tg.bs, full);
      const right = tg.x < W * 0.6;
      let l = clamp(right ? tg.x - 16 : tg.x - o.w + 16, 6, W - o.w - 6);
      let t = tg.top - 8 - o.h;
      const side = t < 6;
      if (side) {
        const tw = tg.ts.w || 0;
        l = right ? tg.left + tw + 8 : tg.left - o.w - 8;
        l = clamp(l, 6, W - o.w - 6);
        t = Math.max(6, tg.top + (tg.ts.h || 0) / 2 - o.h / 2);
      }
      const top = clearTop(l, t, o.w, o.h);
      tg.bub.classList.toggle('is-left', !right);
      tg.bub.classList.toggle('is-side', side);
      tg.bub.classList.toggle('is-below', !side && top > tg.top);   // pushed under its tag: the tail points up
      tg.bub.style.transform = px(l, top);
    }
  }

  // ---- size: the canvas fills its frame
  function resize() {
    const r = stageEl.getBoundingClientRect();
    const W = Math.max(1, Math.round(r.width)), H = Math.max(1, Math.round(r.height));
    if (W === lastW && H === lastH) return;
    lastW = W; lastH = H;
    // the labels' sizes depend on the frame's width (a bubble is at most about half of it): measure them again
    for (const tg of tags) { tg.ts.w = 0; tg.bs.w = 0; }
    chipS.w = 0; cmS.w = 0;
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    snapAll = true;
    wake(true);
  }
  new ResizeObserver(resize).observe(stageEl);

  // ---- the frame loop: only while on screen, and only while something moves
  function wake(force) {
    if (force) dirtyFrames = Math.max(dirtyFrames, 3);
    if (failed || running || !onScreen || document.hidden) return;
    running = true;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function frame(now) {
    if (!running) return;
    // (the first frame's time can be a little before the moment wake() ran: never step backwards)
    const dt = clamp((now - last) / 1000, 0, 0.05);
    last = now;
    const go = moving();
    const snap = snapAll || !go;          // a still picture: everything is put straight where it belongs
    snapAll = false;
    if (go) { clockS += dt; story = (story + dt) % STORY_S; }
    setChapterFromStory();
    direct(clockS);
    walk(dt, !go);
    for (const e of team) poseEngineer(e, dt, clockS, snap);
    world(clockS, dt, snap);
    aim(dt, clockS, snap && !drag.on && Math.abs(drag.yaw) < 0.05);
    // a still picture settles in a second pass (some poses depend on where the phone and the heads now are)
    if (snap) { direct(clockS); for (const e of team) poseEngineer(e, dt, clockS, true); world(clockS, dt, true); }
    renderer.render(scene, camera);
    overlay();
    const d = ui.dots[chIdx];
    if (d) d.style.setProperty('--p', String(clamp(chT / chapter.len, 0, 1)));
    if (dirtyFrames > 0) dirtyFrames--;
    const dragging = drag.on || Math.abs(drag.yaw) > 0.05 || Math.abs(drag.pitch) > 0.05;
    if (go || dirtyFrames > 0 || dragging) raf = requestAnimationFrame(frame);
    else running = false;
  }
  // (one call can carry several changes at once: the last one is where the frame is now)
  new IntersectionObserver((list) => {
    onScreen = list[list.length - 1].isIntersecting;
    if (onScreen) {
      // what is already being said is simply there when the stage comes into view (no fade on arrival);
      // the class lasts for the first drawn frame only, so later lines still fade in as they are spoken
      stageEl.classList.add('is-snap');
      resize(); wake(true);
      requestAnimationFrame(() => requestAnimationFrame(() => stageEl.classList.remove('is-snap')));
    } else { running = false; cancelAnimationFrame(raf); }
  }, { rootMargin: '120px 0px' }).observe(stageEl);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { running = false; cancelAnimationFrame(raf); } else wake(true); });
  reducedQ.addEventListener?.('change', () => { setPlaying(!reducedQ.matches); jump(chIdx, !moving()); });

  // start on the first chapter (its still picture when the story does not play)
  story = moving() ? 0 : STILL_AT[0];
  setChapterFromStory();
  if (/[#&]debug\b/.test(location.hash)) window.__team = { renderer, scene, camera, team, jump, get story() { return story; }, get chapter() { return chIdx; }, get onScreen() { return onScreen; }, get running() { return running; } };
}

init();
