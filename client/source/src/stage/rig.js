// The camera: three views (orbit, a top-down radar, and the wearer's view from
// inside the crown), smooth moves between them, the opening fly-in, and dragging
// with a little inertia. A sideways drag turns the view; on a phone a vertical
// swipe still scrolls the page.

import { Vector3, Spherical, MathUtils } from 'three';
import { easeInOutCubic, approach } from './shared.js';

const D = MathUtils.degToRad;
export const VIEWS = ['orbit', 'top', 'wearer'];
const ORBIT_POLAR = D(52);                     // 38 degrees above the floor: the hat, its reflection and the rings
const POLAR_MIN = D(28), POLAR_MAX = D(70);
const ORBIT_AZ = D(68);                        // a three-quarter view from behind and to the right: the brim shows in profile
const TOP_POLAR = D(1.2);                      // straight down (a hair off, so "up" on the screen stays the front)
const EYE = new Vector3(0, 30, -8);            // inside the crown, just behind the forehead
const EYE_PITCH = D(7);                        // looking a little down, over the band
const FOV = { orbit: 32, top: 32, wearer: 58 };
const MOVE_S = { orbit: 1.3, top: 1.3, wearer: 1.7 };

// the opening, in seconds: in from far and low in front, close on the hat while its sensors wake
// (M1 at 1.9 s, M8 at 4.0 s; the camera drifts round with them), then back to the orbit view as the
// HUD draws in. r is a share of the orbit view's distance; angles in degrees (theta 0 = behind the wearer)
const INTRO = [
  { t: 0.0, r: 3.0, polar: 82, theta: 160, fov: 24, ty: 14 },
  { t: 1.9, r: 0.5, polar: 66, theta: 126, fov: 27, ty: 13 },
  { t: 4.3, r: 0.44, polar: 60, theta: 92, fov: 28, ty: 11 },
  { t: 5.8, r: 1, polar: null, theta: null, fov: FOV.orbit, ty: 6 },     // null: the orbit view's own angles
];
export const FLY_S = INTRO[INTRO.length - 1].t;

// a smooth curve through the keyframes (cubic Hermite, still at both ends)
function curve(keys, ch, t) {
  const n = keys.length;
  if (t <= keys[0].t) return keys[0][ch];
  if (t >= keys[n - 1].t) return keys[n - 1][ch];
  let k = 0;
  while (t > keys[k + 1].t) k++;
  const a = keys[k], b = keys[k + 1], h = b.t - a.t, x = (t - a.t) / h;
  const slope = (i) => (i <= 0 || i >= n - 1 ? 0 : (keys[i + 1][ch] - keys[i - 1][ch]) / (keys[i + 1].t - keys[i - 1].t));
  const m0 = slope(k) * h, m1 = slope(k + 1) * h, x2 = x * x, x3 = x2 * x;
  return (2 * x3 - 3 * x2 + 1) * a[ch] + (x3 - 2 * x2 + x) * m0 + (-2 * x3 + 3 * x2) * b[ch] + (x3 - x2) * m1;
}

export function createRig(camera, canvas, { reduced, onTap }) {
  let view = 'orbit';
  const user = { az: ORBIT_AZ, polar: ORBIT_POLAR, yaw: 0, topAz: 0 };
  const vel = { x: 0, y: 0 };
  const fit = { orbit: 900, top: 900 };
  const target = new Vector3(0, 6, 0);
  let move = null;          // a move between two poses { from, t0, dur }, or the opening { intro, t0, frozenT }
  let dragging = false;

  const sph = new Spherical();
  const tmpA = new Vector3(), tmpB = new Vector3();

  // where the camera sits in a view: position, the point it looks at, its field of view
  function pose(v, out) {
    out.target = out.target || new Vector3();
    out.pos = out.pos || new Vector3();
    if (v === 'wearer') {
      out.pos.copy(EYE);
      const fx = Math.sin(user.yaw), fz = -Math.cos(user.yaw);
      out.target.set(EYE.x + fx * 150, EYE.y - 150 * Math.tan(EYE_PITCH), EYE.z + fz * 150);
      out.fov = FOV.wearer;
    } else if (v === 'top') {
      out.target.set(0, 0, 0);
      sph.set(fit.top, TOP_POLAR, user.topAz);
      out.pos.setFromSpherical(sph);
      out.fov = FOV.top;
    } else {
      out.target.set(0, 6, 0);
      sph.set(fit.orbit, user.polar, user.az);
      out.pos.setFromSpherical(sph).add(out.target);
      out.fov = FOV.orbit;
    }
    return out;
  }

  const cur = { pos: new Vector3(), target: new Vector3(), fov: FOV.orbit };
  const goal = { pos: new Vector3(), target: new Vector3(), fov: FOV.orbit };
  const s0 = new Spherical(), s1 = new Spherical();

  function apply(p) {
    camera.position.copy(p.pos);
    camera.lookAt(p.target);
    if (Math.abs(camera.fov - p.fov) > 1e-3) { camera.fov = p.fov; camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld();
  }

  // between two poses: the position moves round the hat (spherical), the distance changes
  // exponentially (a natural zoom), the look-at point and the field of view in straight lines
  function blend(a, b, k, kr, out) {
    s0.setFromVector3(a.pos); s1.setFromVector3(b.pos);
    let dt = s1.theta - s0.theta;
    dt = Math.atan2(Math.sin(dt), Math.cos(dt));
    const r = Math.exp(MathUtils.lerp(Math.log(Math.max(1, s0.radius)), Math.log(Math.max(1, s1.radius)), kr));
    sph.set(r, MathUtils.lerp(s0.phi, s1.phi, k), s0.theta + dt * k);
    out.pos.setFromSpherical(sph);
    out.target.lerpVectors(a.target, b.target, k);
    out.fov = MathUtils.lerp(a.fov, b.fov, k);
    return out;
  }

  function setView(v, instant = false) {
    if (!VIEWS.includes(v)) return;
    view = v;
    vel.x = vel.y = 0;
    if (instant || reduced()) { move = null; apply(pose(view, goal)); copyPose(goal, cur); return; }
    move = { from: { pos: cur.pos.clone(), target: cur.target.clone(), fov: cur.fov }, t0: performance.now(), dur: MOVE_S[v] * 1000, fly: false };
  }
  const copyPose = (a, b) => { b.pos.copy(a.pos); b.target.copy(a.target); b.fov = a.fov; };

  // the opening; frozenT: hold it at that second (for a still)
  function flyIn(now, frozenT = null) {
    view = 'orbit';
    move = { intro: true, t0: now, frozenT };
  }
  const keys = INTRO.map((k) => ({ ...k }));
  function introPose(t, out) {
    // the last keyframe is the orbit view as it stands (the angles the user has, the distance that fits)
    const last = keys[keys.length - 1];
    last.polar = MathUtils.radToDeg(user.polar);
    last.theta = MathUtils.radToDeg(user.az);
    const lr = (k) => Math.log(k.r);
    for (const k of keys) k.lr = lr(k);
    const r = fit.orbit * Math.exp(curve(keys, 'lr', t));
    const ty = curve(keys, 'ty', t);
    sph.set(r, D(curve(keys, 'polar', t)), D(curve(keys, 'theta', t)));
    out.target.set(0, ty, 0);
    out.pos.setFromSpherical(sph).add(out.target);
    out.fov = curve(keys, 'fov', t);
    return out;
  }

  function resetUser() {
    user.az = ORBIT_AZ; user.polar = ORBIT_POLAR; user.yaw = 0; user.topAz = 0;
    setView(view);
  }

  // ---- dragging
  let down = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    down = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, t: performance.now(), id: e.pointerId, moved: false };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!down || e.pointerId !== down.id) return;
    const dx = e.clientX - down.lx, dy = e.clientY - down.ly;
    down.lx = e.clientX; down.ly = e.clientY;
    if (!down.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) {
      down.moved = true;
      dragging = true;
      // a move under way (the opening, or a change of view) eases into the dragged view instead of jumping
      if (move) move = { from: { pos: cur.pos.clone(), target: cur.target.clone(), fov: cur.fov }, t0: performance.now(), dur: 700 };
      canvas.setPointerCapture?.(e.pointerId);
      canvas.style.cursor = 'grabbing';
    }
    if (!down.moved) return;
    vel.x = dx; vel.y = e.pointerType === 'mouse' ? dy : 0;
    turn(dx, vel.y);
  });
  const up = (e) => {
    if (!down || (e && e.pointerId !== down.id)) return;
    const wasTap = !down.moved;
    down = null;
    dragging = false;
    canvas.style.cursor = '';
    if (wasTap && e && e.type === 'pointerup') onTap(e.clientX, e.clientY);
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', (e) => { if (down && e.pointerId === down.id) { down = null; dragging = false; vel.x = vel.y = 0; } });
  canvas.addEventListener('dblclick', () => resetUser());

  function turn(dx, dy) {
    if (view === 'orbit') {
      user.az -= dx * 0.006;
      user.polar = MathUtils.clamp(user.polar - dy * 0.004, POLAR_MIN, POLAR_MAX);
    } else if (view === 'top') {
      user.topAz -= dx * 0.006;
    } else {
      user.yaw += dx * 0.005;
    }
  }

  // ---- every frame
  function update(now, dt) {
    if (move && move.intro) {
      const t = move.frozenT ?? (now - move.t0) / 1000;
      introPose(Math.min(t, FLY_S), cur);
      if (t >= FLY_S && move.frozenT == null) move = null;
    } else if (move) {
      const t = (now - move.t0) / move.dur;
      const k = easeInOutCubic(t);
      pose(view, goal);
      blend(move.from, goal, k, k, cur);
      if (t >= 1) move = null;
    } else {
      if (!dragging && (Math.abs(vel.x) > 0.01 || Math.abs(vel.y) > 0.01)) {
        turn(vel.x, vel.y);
        vel.x = approach(vel.x, 0, 7, dt);
        vel.y = approach(vel.y, 0, 7, dt);
      }
      pose(view, cur);
    }
    apply(cur);
  }

  function setFit(v, d) {
    fit[v] = d;
    if (!move) { pose(view, cur); apply(cur); }
  }

  // a pose for measuring (the fit): the camera put in a view at a trial distance, then given back
  function measure(v, d, fn) {
    const keepFit = fit[v];
    fit[v] = d;
    pose(v, tmpPose);
    apply(tmpPose);
    const r = fn();
    fit[v] = keepFit;
    return r;
  }
  const tmpPose = { pos: tmpA, target: tmpB, fov: FOV.orbit };

  apply(pose(view, cur));
  return {
    update, setView, flyIn, setFit, measure, resetUser,
    get view() { return view; },
    get moving() { return !!move || dragging || Math.abs(vel.x) > 0.01 || Math.abs(vel.y) > 0.01; },
    get flying() { return !!(move && move.intro); },
    insideAmount() {
      // how far the camera is inside the crown (0 outside, 1 at the eye): the crown fades with it
      const d = camera.position.distanceTo(EYE);
      return 1 - MathUtils.smoothstep(d, 10, 60);
    },
    FOV,
  };
}
