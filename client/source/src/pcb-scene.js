// "PCB design (concept)": the shield in 3D, to turn by hand. pcb.js runs this only when the section comes near.
//
// The model is KiCad's 3D export of the board, made light for the web by pcb/scripts/web_assets.py: 25 pieces
// (one per colour), its numbers stored as 16-bit integers (KHR_mesh_quantization, which three.js reads as it is),
// and the whole file gzip-compressed (1.5 MB). The browser's own DecompressionStream unpacks it here.
//
// Nothing moves by itself. A drag turns the board (on a touch screen only sideways, so an up-and-down swipe still
// scrolls the page); the view buttons glide to the top, the three-quarter or the underneath view (with reduced
// motion they jump). The picture is drawn only when something changes.

import {
  WebGLRenderer, Scene, PerspectiveCamera, DirectionalLight, HemisphereLight, PMREMGenerator,
  ACESFilmicToneMapping, Box3, Sphere, Vector3, MathUtils,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { lin } from './stage/shared.js';

const BG = '#111111';       // the frame's ground: the canvas clears to it
const FOV = 30;             // degrees, top to bottom
const GLIDE_MS = 650;       // a view button's glide
const FRICTION = 4;         // how fast a flick dies away (per second)
// the views: az turns round the board (0 = from the back edge, looking at S1 at the front), el is the height
// (90 = straight down, negative = from underneath)
export const VIEWS = {
  iso: { az: 22, el: 42 },
  top: { az: 0, el: 89 },
  under: { az: 200, el: -58 },
};

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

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

export async function createPcbScene({ stage, canvas, url, reducedQ }) {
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
  // the board's box (its 8 corners) and the ball round it (for the camera's near and far limits)
  const box = new Box3().setFromObject(board);
  const ball = box.getBoundingSphere(new Sphere());
  const corners = [];
  for (let i = 0; i < 8; i++) {
    corners.push(new Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(ball.center));
  }
  const camera = new PerspectiveCamera(FOV, 2, ball.radius / 20, ball.radius * 20);

  // ---- the view: where the camera is, round the board
  const view = { az: VIEWS.iso.az, el: VIEWS.iso.el };
  let glide = null;          // { from, to, t0 } while a view button's glide runs
  let spin = 0;              // degrees per second left from a flick
  let raf = 0, last = 0, W = 1, H = 1;
  const at = new Vector3(), dir = new Vector3(), right = new Vector3(), up = new Vector3(), Y = new Vector3(0, 1, 0);
  const MARGIN = 0.88;       // the board fills at most 88 % of the frame's width or height

  // how far the camera must be, looking from (az, el), for every corner of the board's box to fit the frame
  function fitAt(az, el) {
    dir.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));   // centre to camera
    right.crossVectors(Y, dir).normalize();
    up.crossVectors(dir, right);
    const tanV = Math.tan(MathUtils.degToRad(FOV / 2)) * MARGIN, tanH = tanV * camera.aspect;
    let d = 0;
    for (const c of corners) {
      const near = c.dot(dir);   // how much nearer the camera this corner is than the centre
      d = Math.max(d, near + Math.abs(c.dot(right)) / tanH, near + Math.abs(c.dot(up)) / tanV);
    }
    return d;
  }
  function place() {
    const el = MathUtils.degToRad(clamp(view.el, -85, 89)), az = MathUtils.degToRad(view.az);
    // just far enough for this view (it changes smoothly as the board turns, so a drag keeps it framed)
    const dist = fitAt(az, el);
    at.copy(dir).multiplyScalar(dist).add(ball.center);
    camera.position.copy(at);
    camera.lookAt(ball.center);
  }
  function draw() { place(); renderer.render(scene, camera); }

  // ---- the frame loop: only while a glide or a flick runs
  function tick(now) {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    let more = false;
    if (glide) {
      const k = clamp((now - glide.t0) / GLIDE_MS, 0, 1), e = ease(k);
      view.az = glide.from.az + (glide.to.az - glide.from.az) * e;
      view.el = glide.from.el + (glide.to.el - glide.from.el) * e;
      if (k < 1) more = true; else glide = null;
    } else if (Math.abs(spin) > 2) {
      view.az += spin * dt;
      spin *= Math.exp(-FRICTION * dt);
      more = true;
    }
    draw();
    raf = more ? requestAnimationFrame(tick) : 0;
  }
  function run() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(tick); } }

  // ---- a drag turns the board (the stage takes the pointer; the canvas under the buttons takes none)
  const drag = { on: false, id: 0, x: 0, y: 0, t: 0, v: 0 };
  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    glide = null; spin = 0;
    Object.assign(drag, { on: true, id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), v: 0 });
    stage.setPointerCapture?.(e.pointerId);
  });
  stage.addEventListener('pointermove', (e) => {
    if (!drag.on || e.pointerId !== drag.id) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y, now = performance.now();
    drag.x = e.clientX; drag.y = e.clientY;
    const turn = -dx * 0.4;
    view.az += turn;
    if (e.pointerType !== 'touch') view.el = clamp(view.el + dy * 0.3, -85, 89);
    drag.v = (turn / Math.max(now - drag.t, 1)) * 1000;   // degrees per second, for the flick
    drag.t = now;
    draw();
  });
  const end = (e) => {
    if (!drag.on || e.pointerId !== drag.id) return;
    drag.on = false;
    if (!reducedQ.matches && performance.now() - drag.t < 80) { spin = clamp(drag.v, -360, 360); run(); }
  };
  stage.addEventListener('pointerup', end);
  stage.addEventListener('pointercancel', end);

  function resize() {
    const r = stage.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width)); H = Math.max(1, Math.round(r.height));
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    draw();
  }
  new ResizeObserver(resize).observe(stage);
  resize();

  return {
    // glide (or jump, with reduced motion) to one of VIEWS, the short way round
    setView(name) {
      const to = { ...VIEWS[name] };
      spin = 0;
      to.az = view.az + ((((to.az - view.az) % 360) + 540) % 360) - 180;
      if (reducedQ.matches) { glide = null; Object.assign(view, to); draw(); return; }
      glide = { from: { ...view }, to, t0: performance.now() };
      run();
    },
  };
}
