// "PCB design (concept)": the shield in 3D, to turn by hand. pcb.js runs this only when the section comes near.
//
// The model is KiCad's 3D export of the board, made light for the web by pcb/scripts/web_assets.py: 25 pieces
// (one per colour), its numbers stored as 16-bit integers (KHR_mesh_quantization, which three.js reads as it is),
// and the whole file gzip-compressed (1.5 MB). The browser's own DecompressionStream unpacks it here.
//
// Nothing moves by itself. three.js's OrbitControls turn the camera round the board's centre:
//   - a drag (any mouse button, or one finger) only turns the board; nothing ever moves it sideways (no pan);
//   - the mouse wheel (or two fingers pinching) zooms, between a closest and a farthest distance at which the
//     whole board still fits the frame at every angle; over the board the wheel zooms and the page stays still;
//   - the tilt stops a little under the board's edge, so it never turns upside down, until "Under" is chosen;
//   - a released drag slows down smoothly (damping);
//   - a double-click (a double tap on a touch screen) glides back to the first view.
// The view buttons glide to the top, the three-quarter or the underneath view (with reduced motion they jump,
// and there is no damping). The picture is drawn only while something moves.

import {
  WebGLRenderer, Scene, PerspectiveCamera, DirectionalLight, HemisphereLight, PMREMGenerator,
  ACESFilmicToneMapping, Box3, Sphere, Spherical, Vector3, MathUtils, MOUSE, TOUCH,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { lin } from './stage/shared.js';

const BG = '#111111';       // the frame's ground: the canvas clears to it
const FOV = 30;             // degrees, top to bottom
const GLIDE_MS = 650;       // a view button's glide
const DAMPING = 0.08;       // how much of a drag's leftover turn is used up each frame (smaller = longer glide)
// how big the board may be in the frame, at the angle where it looks biggest: 0.88 = 88 % of the frame's width
// or height when the view starts (and after a reset), 0.98 when zoomed in as far as it goes
const FIT_HOME = 0.88;
const FIT_NEAR = 0.98;
const FAR = 2.5;            // the farthest zoom: 2.5 times the starting distance (the board still about 35 % of the frame)
// the views: az turns round the board (0 = from the back edge, looking at S1 at the front), el is the height
// (90 = straight down, negative = from underneath)
export const VIEWS = {
  iso: { az: 22, el: 42 },
  top: { az: 0, el: 89 },
  under: { az: 200, el: -58, under: true },
};
// how far a drag may tilt the board, as the angle down from straight above (0 = from the top, 90 = level with
// the board's edge, 180 = from straight below). From above: down to 8 degrees under the edge. After "Under":
// from 8 degrees over the edge to nearly straight below.
const TILT = {
  above: { min: 0.5, max: 98 },
  under: { min: 82, max: 176 },
};

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const rad = MathUtils.degToRad;

// fetch the model, unpack it (unless the server already did), and read it with three.js's loader
async function loadModel(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  let buf = await res.arrayBuffer();
  const head = new Uint8Array(buf, 0, 2);
  if (head[0] === 0x1f && head[1] === 0x8b) {
    buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  }
  return new Promise((ok, fail) => new GLTFLoader().parse(buf, '', ok, fail));
}

export async function createPcbScene({ stage, canvas, url, reducedQ, onReset }) {
  let renderer;
  try {
    renderer = new WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
  } catch (err) {
    return null;            // no WebGL: pcb.js keeps the picture
  }
  const gltf = await loadModel(url);

  const mobile = matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 600;
  renderer.setClearColor(BG, 1);
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.85;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, mobile ? 1.5 : 2));

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();
  scene.environmentIntensity = 0.35;
  // light: a warm key from the front right, a cool rim from behind, a dim fill (as in the page's other 3D pictures)
  const key = new DirectionalLight(lin('#fff1e2'), 1.5);
  key.position.set(0.12, 0.25, -0.1);
  scene.add(key);
  const rim = new DirectionalLight(lin('#cfd9e4'), 0.9);
  rim.position.set(-0.18, 0.12, 0.22);
  scene.add(rim);
  scene.add(new HemisphereLight(lin('#9fb1c4'), lin('#1a1512'), 0.35));

  const board = gltf.scene;
  scene.add(board);
  // the board's box (its 8 corners, measured from its centre) and the ball round it (for the camera's near and
  // far limits). The centre is the one point the camera always looks at.
  const box = new Box3().setFromObject(board);
  const ball = box.getBoundingSphere(new Sphere());
  const centre = ball.center.clone();
  const corners = [];
  for (let i = 0; i < 8; i++) {
    corners.push(new Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(centre));
  }
  const camera = new PerspectiveCamera(FOV, 2, ball.radius / 20, ball.radius * 20);

  // ---- the controls: turn and zoom round the board's centre, never pan
  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(centre);
  controls.enablePan = false;                 // so right-drag, Shift/Ctrl-drag and two fingers never move it sideways
  controls.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.ROTATE };
  controls.touches = { ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN };   // two fingers: the pinch zooms, the pan part is off
  controls.zoomToCursor = false;              // zooming never moves the centre either
  controls.enableDamping = !reducedQ.matches;
  controls.dampingFactor = DAMPING;

  // ---- distances: how far the camera must be for every corner of the board's box to fit the frame
  const dir = new Vector3(), right = new Vector3(), up = new Vector3(), Y = new Vector3(0, 1, 0), off = new Vector3();
  const sph = new Spherical();
  const dist = { home: 1 };
  // looking from (az, el), with the board taking at most `fill` of the frame's width or height
  function fitAt(az, el, fill) {
    dir.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));   // centre to camera
    right.crossVectors(Y, dir).normalize();
    up.crossVectors(dir, right);
    const tanV = Math.tan(rad(FOV / 2)) * fill, tanH = tanV * camera.aspect;
    let d = 0;
    for (const c of corners) {
      const near = c.dot(dir);   // how much nearer the camera this corner is than the centre
      d = Math.max(d, near + Math.abs(c.dot(right)) / tanH, near + Math.abs(c.dot(up)) / tanV);
    }
    return d;
  }
  // the same at the worst angle of all (every 15 degrees round, every 8 up and down), so the board fits at any angle
  function fitAll(fill) {
    let d = 0;
    for (let el = -88; el <= 88; el += 8) {
      for (let az = 0; az < 360; az += 15) d = Math.max(d, fitAt(rad(az), rad(el), fill));
    }
    return d;
  }
  function measure() {
    dist.home = fitAll(FIT_HOME);
    controls.minDistance = fitAll(FIT_NEAR);
    controls.maxDistance = dist.home * FAR;
  }

  // where the camera is now, as (theta round, phi down from the top, r away), and putting it somewhere
  function where() {
    sph.setFromVector3(off.copy(camera.position).sub(centre));
    return { theta: sph.theta, phi: sph.phi, r: sph.radius };
  }
  function put(theta, phi, r) {
    sph.set(r, phi, theta);
    camera.position.setFromSpherical(sph).add(centre);
    camera.lookAt(centre);
  }
  function setTilt(t) {
    controls.minPolarAngle = rad(t.min);
    controls.maxPolarAngle = rad(t.max);
  }
  const inTilt = (t, phi) => phi >= rad(t.min) - 1e-6 && phi <= rad(t.max) + 1e-6;

  // ---- the frame loop: only while a finger or button is down, a glide runs, or a drag is slowing down
  let glide = null;          // { from, to, t0 } while a view button's glide runs
  let held = false;          // a drag (or pinch) is going on
  let raf = 0;
  function frame(now) {
    let more = held;
    if (glide) {
      const k = clamp((now - glide.t0) / GLIDE_MS, 0, 1), e = ease(k), a = glide.from, b = glide.to;
      put(a.theta + (b.theta - a.theta) * e, a.phi + (b.phi - a.phi) * e, a.r + (b.r - a.r) * e);
      if (k < 1) more = true;
      else { setTilt(TILT[b.tilt]); glide = null; controls.update(); }
    } else if (controls.update()) {
      more = true;           // still slowing down after a drag
    }
    renderer.render(scene, camera);
    raf = more ? requestAnimationFrame(frame) : 0;
  }
  function run() { if (!raf) raf = requestAnimationFrame(frame); }

  // glide (or jump, with reduced motion) to a view, the short way round
  function goTo(v, r) {
    // a flick's leftover turn would carry on after the glide: drop it (OrbitControls keeps it in _sphericalDelta)
    controls._sphericalDelta?.set(0, 0, 0);
    const from = where();
    const to = { theta: rad(v.az), phi: rad(90 - v.el), r, tilt: v.under ? 'under' : 'above' };
    to.theta = from.theta + ((((to.theta - from.theta) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
    if (reducedQ.matches) {
      glide = null;
      setTilt(TILT[to.tilt]);
      put(to.theta, to.phi, to.r);
      controls.update();
      run();
      return;
    }
    setTilt({ min: TILT.above.min, max: TILT.under.max });   // the way there may cross both ranges
    glide = { from, to, t0: performance.now() };
    run();
  }

  // a drag, a pinch or the wheel stops a glide where it is; the tilt range is then the one the board is in
  controls.addEventListener('start', () => {
    held = true;
    if (glide) {
      const phi = where().phi, want = glide.to.tilt, other = want === 'under' ? 'above' : 'under';
      setTilt(TILT[inTilt(TILT[want], phi) ? want : other]);
      glide = null;
    }
    run();
  });
  controls.addEventListener('end', () => { held = false; run(); });
  controls.addEventListener('change', run);

  // ---- back to the first view: a double-click, or two quick taps on a touch screen
  let lastReset = 0;
  function reset() {
    lastReset = performance.now();
    goTo(VIEWS.iso, dist.home);
    onReset?.();
  }
  canvas.addEventListener('dblclick', () => { if (performance.now() - lastReset > 500) reset(); });
  let down = null, tap = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') down = { x: e.clientX, y: e.clientY, t: e.timeStamp };
  });
  canvas.addEventListener('pointerup', (e) => {
    if (e.pointerType !== 'touch' || !down) return;
    const quick = e.timeStamp - down.t < 300 && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 10;   // a tap, not a drag
    down = null;
    if (!quick) { tap = null; return; }
    if (tap && e.timeStamp - tap.t < 350 && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 30) { tap = null; reset(); }
    else tap = { x: e.clientX, y: e.clientY, t: e.timeStamp };
  });

  // ---- the frame's size: the distances follow it, and a zoom keeps its share of the frame
  function resize() {
    const r = stage.getBoundingClientRect();
    const W = Math.max(1, Math.round(r.width)), H = Math.max(1, Math.round(r.height));
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    const now = where(), zoom = now.r / dist.home;
    measure();
    put(now.theta, now.phi, clamp(zoom * dist.home, controls.minDistance, controls.maxDistance));
    if (glide) glide.to.r = dist.home;
    else controls.update();
    renderer.render(scene, camera);
  }
  // the first view, then the size (which keeps the camera where it is, at the right distance)
  camera.aspect = Math.max(1, stage.clientWidth) / Math.max(1, stage.clientHeight);
  measure();
  setTilt(TILT.above);
  put(rad(VIEWS.iso.az), rad(90 - VIEWS.iso.el), dist.home);
  new ResizeObserver(resize).observe(stage);
  resize();

  return {
    setView(name) { goTo(VIEWS[name], dist.home); },
  };
}
