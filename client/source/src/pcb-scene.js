// "PCB design (concept)": the shield in 3D, to turn by hand. pcb.js runs this only when the section comes near.
//
// The model is KiCad's 3D export of the board, made light for the web by pcb/scripts/web_assets.py: 25 pieces
// (one per colour), its numbers stored as 16-bit integers (KHR_mesh_quantization, which three.js reads as it is),
// and the whole file gzip-compressed (1.5 MB). The browser's own DecompressionStream unpacks it here.
//
// Nothing moves by itself. three.js's OrbitControls turn the camera round the board's centre:
//   - a drag (any mouse button, or one finger) only turns the board; nothing ever moves it sideways (no pan);
//     the mouse shows an open hand over the board and a closed hand while it drags;
//   - the mouse wheel (or two fingers pinching) zooms; over the board the wheel zooms and the page stays still;
//   - each view (Angled, Top, Under) starts with the board about 78 % of the frame's width, in its middle;
//   - at every angle and zoom the whole board stays in the frame: where a turn would push a part past an edge, the
//     camera backs off just enough (and comes back when the turn no longer needs it);
//   - the tilt stops a little under the board's edge, so it never turns upside down, until "Under" is chosen;
//   - a released drag slows down smoothly (damping);
//   - a double-click (a double tap on a touch screen) glides back to the Angled view, at its starting size.
// The view buttons glide to the Angled, Top or Under view (with reduced motion they jump, and there is no
// damping). The picture is drawn only while something moves.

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
// how big the board is: a view starts with the board 78 % of the frame's width (less if it would then be too
// tall); at any angle and zoom its outermost point stays within 96 % of the way from the centre to the left or
// right edge and 94 % of the way to the top or bottom (a thin margin all round)
const WIDTH = 0.78;
const EDGE_X = 0.96;
const EDGE_Y = 0.94;
const FAR = 2.5;            // the farthest zoom: 2.5 times the Angled view's starting distance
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

// the board's outline as seen from any side: of all the model's points, the one that sticks out furthest in
// each of 256 directions spread evenly round it (each kept once). Fitting the camera to these points fits the
// board itself, not the box round it (the board is an octagon, so its box is much bigger seen from an angle).
function outlinePoints(root, centre) {
  root.updateMatrixWorld(true);
  const N = 256, D = new Float64Array(N * 3);
  for (let i = 0; i < N; i++) {
    const y = 1 - (2 * i + 1) / N, s = Math.sqrt(1 - y * y), a = i * 2.399963229728653;   // the golden angle
    D[3 * i] = Math.cos(a) * s; D[3 * i + 1] = y; D[3 * i + 2] = Math.sin(a) * s;
  }
  const best = new Float64Array(N).fill(-Infinity), at = new Float64Array(N * 3), v = new Vector3();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const pos = o.geometry.getAttribute('position');
    for (let k = 0; k < pos.count; k += 2) {        // every other point is plenty (each corner is stored more than once)
      v.fromBufferAttribute(pos, k).applyMatrix4(o.matrixWorld).sub(centre);
      for (let j = 0; j < N; j++) {
        const d = v.x * D[3 * j] + v.y * D[3 * j + 1] + v.z * D[3 * j + 2];
        if (d > best[j]) { best[j] = d; at[3 * j] = v.x; at[3 * j + 1] = v.y; at[3 * j + 2] = v.z; }
      }
    }
  });
  const seen = new Set(), pts = [];
  for (let j = 0; j < N; j++) {
    const key = `${at[3 * j]},${at[3 * j + 1]},${at[3 * j + 2]}`;
    if (!seen.has(key)) { seen.add(key); pts.push(at[3 * j], at[3 * j + 1], at[3 * j + 2]); }
  }
  return Float64Array.from(pts);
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
  // the ball round the board (for the camera's near and far limits) and the board's outline points (measured
  // from its centre). The centre is the one point the camera always looks at.
  const ball = new Box3().setFromObject(board).getBoundingSphere(new Sphere());
  const centre = ball.center.clone();
  const P = outlinePoints(board, centre);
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
  controls.cursorStyle = 'grab';              // an open hand over the board, a closed hand while dragging it

  // ---- distances. The camera looks from (theta round the board, phi down from straight above); seen from there,
  // where do the outline points land in the frame at a distance d? x and y run from -1 to 1, edge to edge.
  function basis(theta, phi) {
    const sp = Math.sin(phi);
    const dx = sp * Math.sin(theta), dy = Math.cos(phi), dz = sp * Math.cos(theta);   // centre to camera
    const rl = Math.hypot(dz, dx) || 1, rx = dz / rl, rz = -dx / rl;                  // right: up x (centre to camera)
    return { dx, dy, dz, rx, rz, ux: dy * rz, uy: dz * rx - dx * rz, uz: -dy * rx };   // up: (centre to camera) x right
  }
  function span(b, d) {
    const tanV = Math.tan(rad(FOV / 2)), tanH = tanV * camera.aspect;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < P.length; i += 3) {
      const px = P[i], py = P[i + 1], pz = P[i + 2];
      const depth = d - (px * b.dx + py * b.dy + pz * b.dz);
      if (depth <= 1e-9) return null;                      // a point behind the camera: far too near
      const x = (px * b.rx + pz * b.rz) / (depth * tanH), y = (px * b.ux + py * b.uy + pz * b.uz) / (depth * tanV);
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    return { x0, x1, y0, y1 };
  }
  // the whole board inside the frame, with the thin margin (put() moves the board's outline to the middle of the
  // frame, so only its size counts)
  const inside = (s) => s !== null && (s.x1 - s.x0) / 2 <= EDGE_X && (s.y1 - s.y0) / 2 <= EDGE_Y;
  // the nearest distance at which test() holds (farther only makes the board smaller), by halving the gap
  function nearest(theta, phi, test) {
    const b = basis(theta, phi);
    let lo = ball.radius * 0.2, hi = ball.radius * 60;
    for (let i = 0; i < 36; i++) { const m = (lo + hi) / 2; if (test(span(b, m))) hi = m; else lo = m; }
    return hi;
  }
  // the nearest the camera may be at this angle
  const fitNow = (theta, phi) => nearest(theta, phi, inside);
  // a view's starting distance: the board 78 % of the frame's width, and all of it inside the frame
  const homeOf = (v) => nearest(rad(v.az), rad(90 - v.el), (s) => inside(s) && (s.x1 - s.x0) / 2 <= WIDTH);

  const home = { iso: 1, top: 1, under: 1 };   // each view's starting distance
  let want = 1;              // the distance chosen by a view, a reset or a zoom (the camera backs off from it only
                             // where the board would not fit)
  let placed = 0;            // the distance the camera was last put at
  function measure() {
    for (const k of Object.keys(VIEWS)) home[k] = homeOf(VIEWS[k]);
    controls.minDistance = ball.radius * 0.2;  // OrbitControls' own nearest limit hardly matters: place() keeps
    controls.maxDistance = home.iso * FAR;     // the camera far enough for the whole board to fit
  }

  // where the camera is now, as (theta round, phi down from the top, r away), and putting it somewhere
  const sph = new Spherical(), off = new Vector3();
  function where() {
    sph.setFromVector3(off.copy(camera.position).sub(centre));
    return { theta: sph.theta, phi: sph.phi, r: sph.radius };
  }
  function put(theta, phi, r) {
    sph.set(r, phi, theta);
    camera.position.setFromSpherical(sph).add(centre);
    camera.lookAt(centre);
    placed = r;
    // the board's outline in the middle of the frame: the camera still looks at the centre, but the picture is
    // shifted (as a camera's shift lens does) by the outline's offset. Without it the board sits low when seen
    // from above, because the pins underneath pull the centre down.
    const s = span(basis(theta, phi), r), m = camera.projectionMatrix.elements;
    m[8] = s ? (s.x0 + s.x1) / 2 : 0;
    m[9] = s ? (s.y0 + s.y1) / 2 : 0;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }
  // put the camera at the distance r, or farther if the whole board would not fit the frame from there
  function place(theta, phi, r) {
    const fit = fitNow(theta, phi);
    put(theta, phi, clamp(r, fit, Math.max(fit, controls.maxDistance)));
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
      place(a.theta + (b.theta - a.theta) * e, a.phi + (b.phi - a.phi) * e, a.r + (b.r - a.r) * e);
      if (k < 1) more = true;
      else { setTilt(TILT[b.tilt]); glide = null; want = b.r; controls.update(); }
    } else {
      // the wheel and the pinch zoom inside OrbitControls' own handlers: a new distance means the user zoomed,
      // and that distance becomes the chosen one (never nearer than the board fits at this angle)
      const s0 = where();
      if (Math.abs(s0.r - placed) > placed * 1e-4) want = Math.max(s0.r, fitNow(s0.theta, s0.phi));
      if (controls.update()) more = true;     // still slowing down after a drag
      const s = where();
      place(s.theta, s.phi, want);
    }
    renderer.render(scene, camera);
    raf = more ? requestAnimationFrame(frame) : 0;
  }
  function run() { if (!raf) raf = requestAnimationFrame(frame); }

  // glide (or jump, with reduced motion) to a view at its starting distance, the short way round
  function goTo(name) {
    const v = VIEWS[name];
    // a flick's leftover turn would carry on after the glide: drop it (OrbitControls keeps it in _sphericalDelta)
    controls._sphericalDelta?.set(0, 0, 0);
    const from = where();
    const to = { theta: rad(v.az), phi: rad(90 - v.el), r: home[name], tilt: v.under ? 'under' : 'above', view: name };
    to.theta = from.theta + ((((to.theta - from.theta) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
    if (reducedQ.matches) {
      glide = null;
      setTilt(TILT[to.tilt]);
      want = to.r;
      place(to.theta, to.phi, to.r);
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
      const phi = where().phi, tilt = glide.to.tilt, other = tilt === 'under' ? 'above' : 'under';
      setTilt(TILT[inTilt(TILT[tilt], phi) ? tilt : other]);
      glide = null;
      want = where().r;        // where the glide stopped is now the chosen distance
    }
    run();
  });
  controls.addEventListener('end', () => { held = false; run(); });
  controls.addEventListener('change', run);

  // ---- back to the first view: a double-click, or two quick taps on a touch screen
  let lastReset = 0;
  function reset() {
    lastReset = performance.now();
    goTo('iso');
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
    const zoom = want / home.iso, now = where();
    measure();
    want = Math.min(zoom * home.iso, controls.maxDistance);
    if (glide) glide.to.r = home[glide.to.view];
    else { place(now.theta, now.phi, want); controls.update(); }
    renderer.render(scene, camera);
  }
  // the first view, then the size (which keeps the camera where it is, at the right distance)
  camera.aspect = Math.max(1, stage.clientWidth) / Math.max(1, stage.clientHeight);
  measure();
  setTilt(TILT.above);
  want = home.iso;
  place(rad(VIEWS.iso.az), rad(90 - VIEWS.iso.el), want);
  new ResizeObserver(resize).observe(stage);
  resize();

  return {
    setView(name) { goTo(name); },
  };
}
