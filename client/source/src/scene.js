// The 3D instrument. A dark studio: the hat as a product render on a glossy
// floor, eight sonar beams, dust in the beams, rings from the motors, and the
// HUD over it all. three.js plus the "postprocessing" library, one WebGL
// context, pixel ratio at most 1.5 and lower when frames run long.
//
// Start-up (about 4.8 s, skipped under reduced motion): the camera flies in to
// the hat, the sensors wake one by one with their motors (M1 to M8, as the
// real hat does at power-up), then the HUD draws itself.

import {
  WebGLRenderer, Scene, PerspectiveCamera, Color, Mesh, PlaneGeometry, Vector3, Vector2, Raycaster, Plane,
  DirectionalLight, HemisphereLight, ShadowMaterial, PCFShadowMap, PMREMGenerator, MathUtils,
} from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { HAT, PULSE_TOTAL_MS } from './hat-model.js';
import { R_VIS } from './beams.js';
import { BG, HAT_R, SENSOR_Y, lin, dirOf, clamp01, easeOutCubic, approach } from './stage/shared.js';
import { Mirror } from './stage/mirror.js';
import { createFloor } from './stage/floor.js';
import { createHat } from './stage/hat.js';
import { createSonar } from './stage/sonar.js';
import { createDust, createBursts } from './stage/particles.js';
import { createGhosts } from './stage/ghosts.js';
import { createRig, FLY_S } from './stage/rig.js';
import { createPost, LEVELS } from './stage/post.js';
import { Hud } from './hud.js';

// ---- the start-up timeline, in seconds
const SLOT = (HAT.PULSE_ON + HAT.PULSE_GAP) / 1000;      // one sensor's turn, as long as the hat's own start-up pulse
// the camera arrives close to the hat at 1.9 s and M1 buzzes; M2 to M8 follow, one every 0.3 s;
// then the camera pulls back and the HUD draws in, one callout after another
const BOOT = { first: 1.9, slot: SLOT, on: HAT.PULSE_ON / 1000 };
BOOT.hud = 5.0;                                          // when the camera is nearly back: the callouts land where they stay
export const BOOT_FIRST = BOOT.first;                    // when M1 buzzes: the virtual hat starts its pulse then too
export const BOOT_TOTAL = Math.max(FLY_S, BOOT.hud + 7 * 0.05 + 0.5);

const DUST_COUNT = 1600;
const SLOW_MS = 22;           // frames slower than this on average (under about 45 a second) lower the quality one level
// how far out the view must show, and where the callouts sit: in orbit the 1.5 m ring fits and the beams
// run on past the edges (a closer, larger hat); the top-down radar shows the whole 2 m
const FIT_R = { orbit: R_VIS + 165, top: R_VIS + 214 };
const CALL_R = { orbit: R_VIS + 176, top: R_VIS + 226 };
const RING_ANGLE = { orbit: 202.5, top: 202.5, wearer: -27 };   // where the ring distances are written
const ALERT_ANGLE = { orbit: 157.5, top: 157.5, wearer: 27 };

const MOTOR_COL = { test: lin('#c8ab93').multiplyScalar(3.2), near: lin('#f2b33d').multiplyScalar(2.4), danger: lin('#ff5a47').multiplyScalar(3.4) };
const LED_COL = { clear: lin('#dfe6ea').multiplyScalar(1.1), far: lin('#dfe6ea').multiplyScalar(1.3), near: lin('#f2b33d').multiplyScalar(2.6), danger: lin('#ff5a47').multiplyScalar(3.2), fault: lin('#3a3a3a') };
const LED_TEST = lin('#c8ab93').multiplyScalar(4.5);
const LED_OFF = lin('#2a2a2a');

// host: the box the HUD lives in (inside the hero's left column); canvas: the 3D picture's own canvas,
// full width behind the hero (made here when none is given)
export function createScene(host, model, { onPick, onHover, reduced, onFail, getObstacles, focusEl, canvas: glCanvas }) {
  const mobile = matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 600;

  const renderer = new WebGLRenderer({ canvas: glCanvas, antialias: false, alpha: false, stencil: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: false });
  // a shader this GPU will not compile: hand over to the flat picture (fallback.js)
  let failed = false;
  renderer.debug.onShaderError = (gl, program) => {
    if (failed) return;
    failed = true;
    console.warn('Smart Hat: a shader did not compile; drawing the flat view.', gl.getProgramInfoLog(program));
    setTimeout(() => onFail && onFail(), 0);
  };
  renderer.setClearColor(BG, 1);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;      // filtered; shadow.radius below softens its edge
  renderer.shadowMap.autoUpdate = false;        // the hat does not move: its shadow is drawn once
  const canvas = renderer.domElement;
  canvas.style.touchAction = 'pan-y';
  if (!glCanvas) {
    canvas.className = 'stage__canvas';
    canvas.setAttribute('aria-hidden', 'true');
    host.prepend(canvas);
  }

  const scene = new Scene();
  scene.background = lin(BG);
  const camera = new PerspectiveCamera(32, 1, 4, 6000);

  // ---- light: a soft room for reflections, a warm key that casts the shadow, a bronze rim behind, a cool fill
  const pmrem = new PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.6;
  pmrem.dispose();
  const key = new DirectionalLight(lin('#fff3e6'), 2.8);
  key.position.set(-150, 300, 170);
  key.castShadow = true;
  key.shadow.mapSize.set(mobile ? 512 : 1024, mobile ? 512 : 1024);
  Object.assign(key.shadow.camera, { left: -85, right: 85, top: 85, bottom: -85, near: 50, far: 800 });
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.6;
  key.shadow.radius = 5;
  scene.add(key, key.target);
  const rim = new DirectionalLight(lin('#e0b996'), 2.6);
  rim.position.set(-210, 150, -200);      // opposite the orbit camera: a warm edge round the crown
  scene.add(rim);
  scene.add(new HemisphereLight(lin('#9fb1c4'), lin('#111111'), 0.3));

  // ---- the parts
  const mirror = new Mirror();
  const floor = createFloor(mirror);
  scene.add(floor.mesh);
  const shadowCatcher = new Mesh(new PlaneGeometry(420, 420).rotateX(-Math.PI / 2), new ShadowMaterial({ opacity: 0.6, color: new Color(0, 0, 0) }));
  shadowCatcher.position.y = 0.06;
  shadowCatcher.receiveShadow = true;
  shadowCatcher.renderOrder = 1;
  scene.add(shadowCatcher);
  const hat = createHat();
  scene.add(hat.group);
  const sonar = createSonar(R_VIS, HAT.MAX_RANGE);
  scene.add(sonar.group);
  const dust = createDust(DUST_COUNT, R_VIS);
  scene.add(dust.points);
  const bursts = createBursts();
  scene.add(bursts.group);
  const ghosts = createGhosts(R_VIS);
  scene.add(ghosts.group);

  const hud = new Hud(host, { onPick: (i) => onPick(i), onHover: (i) => setHover(i, true) });
  const post = createPost(renderer, scene, camera);
  const rig = createRig(camera, canvas, { reduced, onTap: (x, y) => { const s = sectorAt(x, y); if (s >= 0) onPick(s); } });

  // ---- quality
  let level = mobile ? 1 : LEVELS.length - 1;
  let W = 0, H = 0;
  function applyLevel() {
    const L = LEVELS[level];
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, L.dpr));
    mirror.scale = L.mirror || 0.25;
    mirror.on = L.mirror > 0;
    floor.uniforms.uMirrorOn.value = mirror.on ? 1 : 0;
    dust.setCount(Math.round(DUST_COUNT * L.dust * (mobile ? 0.6 : 1)));
    post.setLevel(L, mobile);
    if (W) sizeBuffers();
  }
  function sizeBuffers() {
    renderer.setSize(W, H, false);
    post.setSize(W, H);
    const pr = renderer.getPixelRatio();
    mirror.setSize(W * pr, H * pr);
    floor.resize(W * pr, H * pr);
    dust.uniforms.uScale.value = (H * pr) / (2 * Math.tan(MathUtils.degToRad(camera.fov) / 2));
  }

  // ---- layout: the hat sits in the middle of the focus area (left of the panel, under the title)
  const focus = { x: 0, y: 0, w: 1, h: 1 };
  const probe = new Vector3();
  function fitInside(view) {
    // room kept round the ring for the callouts: they are smaller on a narrow stage, and mostly hidden on a phone
    const mx = hud.compact ? 44 : hud.small ? 92 : 124;
    const my = hud.compact ? 30 : hud.small ? 40 : 54;
    const L = focus.x + mx, R = focus.x + focus.w - mx, T = focus.y + my, B = focus.y + focus.h - my;
    const inside = () => {
      for (let k = 0; k < 48; k++) {
        const t = (k / 48) * Math.PI * 2;
        probe.set(Math.cos(t) * FIT_R[view], 0, Math.sin(t) * FIT_R[view]).project(camera);
        const x = (probe.x * 0.5 + 0.5) * W, y = (-probe.y * 0.5 + 0.5) * H;
        if (x < L || x > R || y < T || y > B) return false;
      }
      probe.set(0, 50, 0).project(camera);
      return (-probe.y * 0.5 + 0.5) * H > T;
    };
    let lo = 200, hi = 6000;
    for (let it = 0; it < 22; it++) {
      const d = (lo + hi) / 2;
      if (rig.measure(view, d, inside)) hi = d; else lo = d;
    }
    return hi;
  }
  // the hat's centre on the screen (the view offset) and the two fit distances. When only the focus box
  // changes (a help message, or the demo's line on a phone, under the buttons) they ease to the new
  // values in about half a second instead of jumping
  const off = { x: 0, y: 0, gx: 0, gy: 0 };
  const fitNow = { orbit: 0, top: 0 }, fitGoal = { orbit: 0, top: 0 };
  let easing = false;
  function applyOffset(x, y) { camera.setViewOffset(W, H, x, y, W, H); camera.updateProjectionMatrix(); }
  function setFits(f) { rig.setFit('orbit', f.orbit); rig.setFit('top', f.top); }
  let layoutKey = '';
  function resize() {
    // read once per resize (never in the frame loop): the canvas, the HUD's box and the focus area, all
    // measured from the canvas's top left corner (the picture's own pixels)
    const cr = canvas.getBoundingClientRect(), hr = host.getBoundingClientRect();
    const w = Math.max(1, Math.round(cr.width)), h = Math.max(1, Math.round(cr.height));
    const fr = focusEl && focusEl.offsetParent !== null ? focusEl.getBoundingClientRect() : null;
    const key = [w, h, hr.left - cr.left, hr.top - cr.top, hr.width, hr.height, fr ? fr.top - cr.top : 0, fr ? fr.height : 0].map(Math.round).join(',');
    if (key === layoutKey) return;
    layoutKey = key;
    const sized = w !== W || h !== H;
    W = w; H = h;
    if (fr) {
      focus.x = fr.left - cr.left; focus.y = fr.top - cr.top; focus.w = fr.width; focus.h = fr.height;
    } else { focus.x = 0; focus.y = 0; focus.w = W; focus.h = H; }
    camera.aspect = W / H;
    off.gx = W / 2 - (focus.x + focus.w / 2); off.gy = H / 2 - (focus.y + focus.h / 2);
    applyOffset(off.gx, off.gy);          // the fits are measured with the new centre
    if (sized) sizeBuffers();
    hud.setSize(hr.width, hr.height, focus.w, hr.left - cr.left, hr.top - cr.top);
    fitGoal.orbit = fitInside('orbit'); fitGoal.top = fitInside('top');
    if (sized || !fitNow.orbit || reduced()) {
      off.x = off.gx; off.y = off.gy;
      fitNow.orbit = fitGoal.orbit; fitNow.top = fitGoal.top;
      easing = false;
    } else {
      applyOffset(off.x, off.y);
      easing = true;
    }
    setFits(fitNow);
    dirty = true;
  }
  const ro = new ResizeObserver(() => resize());
  ro.observe(canvas);
  ro.observe(host);
  if (focusEl) ro.observe(focusEl);     // a help message under the buttons makes the box shorter: the hat fits again

  // ---- picking and hover: the sector under the pointer
  const ray = new Raycaster();
  const ground = new Plane(new Vector3(0, 1, 0), 0);
  const hit = new Vector3();
  const ndc = new Vector2();
  function sectorAt(clientX, clientY) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    if (!ray.ray.intersectPlane(ground, hit)) return -1;
    const rad = Math.hypot(hit.x, hit.z);
    if (rad < 12 || rad > R_VIS + 215) return -1;
    let a = Math.atan2(hit.x, -hit.z);
    if (a < 0) a += Math.PI * 2;
    return Math.round(a / (Math.PI / 4)) % 8;
  }
  let hover = -1;
  const hoverAmt = new Array(8).fill(0);
  function setHover(i, fromHud = false) {
    if (i === hover) return;
    hover = i;
    floor.uniforms.uHover.value = i;
    if (!fromHud) onHover(i);
    dirty = true;
  }
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || rig.moving) return;
    const s = sectorAt(e.clientX, e.clientY);
    canvas.style.cursor = s >= 0 ? 'pointer' : 'grab';
    setHover(s);
  });
  canvas.addEventListener('pointerleave', () => setHover(-1));

  // ---- the start-up
  let bootStart = -1e9;
  let bootFreeze = null;
  function boot(now, freezeAt = null) {
    bootStart = now;
    bootFreeze = freezeAt;
    if (reduced() || now < performance.now() - BOOT_TOTAL * 1000) rig.setView('orbit', true);
    else rig.flyIn(now, freezeAt == null ? null : freezeAt * BOOT_TOTAL);
    dirty = true;
  }
  const bootT = (now) => (bootFreeze != null ? bootFreeze * BOOT_TOTAL : (now - bootStart) / 1000);

  // ---- per frame
  const proj = new Vector3();
  const camSpace = new Vector3();
  function toScreen(x, y, z, out) {
    proj.set(x, y, z).project(camera);
    out[0] = (proj.x * 0.5 + 0.5) * W;
    out[1] = (-proj.y * 0.5 + 0.5) * H;
    out[2] = proj.z < 1 ? 1 : 0;
    return out;
  }
  const C = [0, 0, 0], A = [0, 0, 0], Bp = [0, 0, 0], E = [0, 0, 0];
  const motorClock = new Array(8).fill(9);
  const tmpCol = new Color();

  let last = performance.now();
  let raf = 0;
  let running = true;
  let dirty = true;
  let stageTime = 0;       // the beams' own clock; it stops while still
  let lastSig = '';
  let sel = -1;
  // frame-time watch for the quality steps
  let ftSum = 0, ftN = 0, ftHold = 3;

  function frame(now) {
    if (failed) return;
    raf = requestAnimationFrame(frame);
    const rawDt = (now - last) / 1000;
    const dt = Math.min(0.05, rawDt);
    last = now;
    const still = model.still;
    model.step(now, dt, stageTime);
    if (!still) stageTime += dt;
    const bt = bootT(now);
    const booting = bt < BOOT_TOTAL + 0.2;
    const alert = model.alertCm();

    if (easing) {
      off.x = approach(off.x, off.gx, 7, rawDt); off.y = approach(off.y, off.gy, 7, rawDt);
      fitNow.orbit = approach(fitNow.orbit, fitGoal.orbit, 7, rawDt); fitNow.top = approach(fitNow.top, fitGoal.top, 7, rawDt);
      if (Math.abs(off.y - off.gy) < 0.3 && Math.abs(off.x - off.gx) < 0.3 && Math.abs(fitNow.orbit - fitGoal.orbit) < 0.5 && Math.abs(fitNow.top - fitGoal.top) < 0.5) {
        off.x = off.gx; off.y = off.gy; fitNow.orbit = fitGoal.orbit; fitNow.top = fitGoal.top; easing = false;
      }
      applyOffset(off.x, off.y);
      setFits(fitNow);
      dirty = true;
    }
    rig.update(now, dt);
    hat.setInside(rig.insideAmount());
    post.focus(rig.view);

    // the floor
    const fu = floor.uniforms;
    fu.uAlert.value = alert;
    fu.uTime.value = stageTime;
    fu.uAlertKick.value = Math.min(99, fu.uAlertKick.value + (still ? 99 : dt));
    fu.uReveal.value = bt < BOOT_TOTAL ? 40 + 900 * easeOutCubic((bt - 0.15) / 2.0) : 1e5;   // the floor appears from the hat outwards
    fu.uSel.value = sel;

    // beams, LEDs, motors
    const sig = [];
    for (let i = 0; i < 8; i++) {
      const b = model.beams[i];
      const slotStart = BOOT.first + i * BOOT.slot;
      const slotEnd = slotStart + BOOT.on;
      const reveal = bt >= BOOT_TOTAL ? 1 : clamp01((bt - slotStart) / 0.55);
      b.reveal = reveal;
      const inSlot = bt >= slotStart && bt < slotEnd + 0.05 && bt < BOOT_TOTAL;
      const pingT = (bt - slotStart) / 1.1;
      const pinging = pingT >= 0 && pingT < 1 && bt < BOOT_TOTAL;
      hoverAmt[i] = still ? (hover === i ? 1 : sel === i ? 0.5 : 0) : approach(hoverAmt[i], hover === i ? 1 : sel === i ? 0.5 : 0, 10, dt);
      sonar.updateBeam(i, b, {
        time: stageTime, still, reveal, hover: hoverAmt[i],
        ping: pinging ? 6 + 214 * easeOutCubic(pingT) : -40, pingA: pinging ? (1 - pingT) * (1 - pingT) : 0,
      });
      // the dust follows its beam
      const du = dust.uniforms;
      du.uLen.value[i] = b.len.x; du.uHalf.value[i] = b.half.x; du.uNo.value[i] = b.noEcho.x; du.uRev.value[i] = reveal;
      du.uI.value[i] = b.zone === 'fault' ? 0.15 : b.zone === 'danger' ? 1.6 : b.zone === 'near' ? 1.3 : 0.9;
      du.uCol.value[i].copy(sonar.beams[i].u.uCol.value);

      // the sensor's LED: its state; in its start-up turn a bright flash
      const M = hat.modules[i];
      M.ledMat.color.copy(inSlot ? LED_TEST : reveal < 0.02 ? LED_OFF : (LED_COL[b.zone] || LED_COL.clear));

      // the motor
      const m = model.motors[i];
      let lv = m.level, kind = m.kind;
      if (inSlot) { lv = 1; kind = 'test'; }
      else if (bt < slotStart) lv = 0;          // a motor is silent until its sensor has woken
      const H_ = hat.motors[i];
      const col = MOTOR_COL[kind] || MOTOR_COL.near;
      H_.haloMat.color.copy(col);
      H_.haloMat.opacity = Math.min(1, lv * 1.1);
      H_.glow.material.color.copy(col);
      H_.glow.material.opacity = Math.min(1, lv * 0.85);
      const gs = 7 + (kind === 'test' ? 24 : 18) * lv;
      H_.glow.scale.set(gs, gs, 1);
      const shake = still ? 0 : lv * 0.32;
      H_.disc.position.set((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake, 0.45);
      // rings across the floor, more often the stronger it buzzes
      if (!still && lv > 0.05) {
        motorClock[i] += dt;
        const every = 0.62 - 0.36 * lv;
        if (motorClock[i] >= every) {
          motorClock[i] = 0;
          tmpCol.copy(col);
          if (kind === 'test') { bursts.emit(i, tmpCol, lv, 0, 58); bursts.emit(i, tmpCol, lv * 0.7, 0.14, 40); }
          else bursts.emit(i, tmpCol, lv);
        }
      } else motorClock[i] = 9;
      sig.push(b.len.x.toFixed(1), b.zone, lv.toFixed(2), reveal.toFixed(2));
    }
    const du = dust.uniforms;
    du.uTime.value = stageTime;
    du.uStill.value = still ? 1 : 0;
    bursts.update(dt, still);
    ghosts.update(getObstacles ? getObstacles() : null, still ? 0 : dt);

    // the HUD
    placeHud(bt, alert, still, dt);

    // draw: always while anything moves; when still (paused, reduced motion) only when something changed
    const s = sig.join('|') + `|${alert}|${hover}|${sel}|${rig.view}|${W}x${H}`;
    const needs = !still || dirty || rig.moving || booting || s !== lastSig;
    lastSig = s;
    dirty = false;
    if (!needs) return;
    mirror.update(renderer, scene, camera, [floor.mesh, shadowCatcher, dust.points]);
    post.render(still ? 0 : dt);

    // the quality watch: average frame time once the opening is over
    if (!booting && !still && rawDt < 0.25) {
      if (ftHold > 0) ftHold -= rawDt;
      else {
        ftSum += rawDt * 1000; ftN++;
        if (ftN >= 90) {
          if (ftSum / ftN > SLOW_MS && level > 0) { level--; applyLevel(); ftHold = 2; }
          ftSum = 0; ftN = 0;
        }
      }
    }
  }

  function placeHud(bt, alert, still, dt) {
    const view = rig.view;
    const wearer = view === 'wearer';
    toScreen(0, 0, 0, C);
    const viewMat = camera.matrixWorldInverse;
    for (let i = 0; i < 8; i++) {
      const b = model.beams[i];
      const [dx, dz] = dirOf(i);
      const len = Math.min(b.len.x, HAT.MAX_RANGE);
      let behind = false;
      if (wearer) {
        // in the wearer's view the label sits over the end of the beam
        const tipR = R_VIS + Math.min(len, HAT.MAX_RANGE) + 8;
        camSpace.set(dx * tipR, SENSOR_Y, dz * tipR).applyMatrix4(viewMat);
        toScreen(dx * tipR, SENSOR_Y, dz * tipR, A);
        behind = camSpace.z > -20 || A[0] < -40 || A[0] > W + 40;
        if (behind) {
          // behind the wearer: along the bottom edge, left or right by its direction
          const rel = Math.atan2(Math.sin((i * Math.PI) / 4 - rig_yaw()), Math.cos((i * Math.PI) / 4 - rig_yaw()));
          A[0] = W / 2 + (rel / Math.PI) * (W / 2 - 80); A[1] = H - 30;
        }
        Bp[0] = A[0]; Bp[1] = A[1] - 26;
        E[0] = A[0]; E[1] = A[1];
      } else {
        toScreen(dx * (HAT_R + 4), SENSOR_Y, dz * (HAT_R + 4), A);
        toScreen(dx * CALL_R[view], 0, dz * CALL_R[view], Bp);
        toScreen(dx * (R_VIS + len), 0.4, dz * (R_VIS + len), E);
      }
      let ux = Bp[0] - C[0], uy = Bp[1] - C[1];
      const l = Math.hypot(ux, uy) || 1;
      ux /= l; uy /= l;
      if (wearer) { ux = 0; uy = -1; }
      const reveal = bt >= BOOT_TOTAL ? 1 : clamp01((bt - (BOOT.hud + i * 0.05)) / 0.5);
      hud.callout(i, {
        ax: A[0], ay: A[1], bx: Bp[0], by: Bp[1], ex: E[0], ey: E[1], vis: !behind, behind,
        ux, uy, zone: b.zone, dist: b.dist, ok: b.ok, reveal, sel: sel === i, hover: hover === i, still, dt,
      });
    }
    // the ring distances and the alert distance
    const show = bt >= BOOT.hud + 0.4;
    const ra = MathUtils.degToRad(RING_ANGLE[view] + (wearer ? MathUtils.radToDeg(rig_yaw()) : 0));
    for (let k = 1; k <= 4; k++) {
      const r = R_VIS + 50 * k;
      toScreen(Math.sin(ra) * r, 0, -Math.cos(ra) * r, A);
      const nearAlert = Math.abs(alert - 50 * k) < 15;
      hud.chip('r' + k, A[0], A[1], `${50 * k} cm`, 'is-ring', show && A[2] === 1 && !nearAlert && !hud.small);
    }
    const aa = MathUtils.degToRad(ALERT_ANGLE[view] + (wearer ? MathUtils.radToDeg(rig_yaw()) : 0));
    toScreen(Math.sin(aa) * (R_VIS + alert), 0, -Math.cos(aa) * (R_VIS + alert), A);
    hud.chip('alert', A[0], A[1], `Alert ${Math.round(alert)} cm`, 'is-alert', show && A[2] === 1);
  }
  // the wearer's head turn, read from the camera (the rig owns it)
  const fwd = new Vector3();
  function rig_yaw() { camera.getWorldDirection(fwd); return Math.atan2(fwd.x, -fwd.z); }

  function select(i) { sel = i == null ? -1 : i; dirty = true; }
  function setView(v) { rig.setView(v); dirty = true; }
  function kickAlert() { floor.uniforms.uAlertKick.value = 0; dirty = true; }

  function setRunning(on) {
    if (on === running) return;
    running = on;
    if (on) { last = performance.now(); raf = requestAnimationFrame(frame); } else cancelAnimationFrame(raf);
  }
  // drawn only while the stage is on screen and the tab is shown (the workshop further down draws too)
  let onScreen = true;
  const onVis = () => { if (!failed) setRunning(!document.hidden && onScreen); };
  document.addEventListener('visibilitychange', onVis);
  const io = new IntersectionObserver((list) => { onScreen = list[list.length - 1].isIntersecting; onVis(); });   // the last change is the latest
  io.observe(canvas);

  // #debug in the address: the parts on window.__hat, for checking in the browser's console
  if (/[#&]debug\b/.test(location.hash)) window.__hat = { renderer, scene, camera, post, rig, mirror, floor, hat, sonar, model, hud };

  applyLevel();
  resize();
  renderer.shadowMap.needsUpdate = true;
  raf = requestAnimationFrame(frame);

  function dispose() {
    running = false;
    cancelAnimationFrame(raf);
    document.removeEventListener('visibilitychange', onVis);
    io.disconnect();
    ro.disconnect();
    post.dispose();
    mirror.dispose();
    renderer.dispose();
    if (glCanvas) renderer.forceContextLoss(); else canvas.remove();
    hud.dispose();
  }

  return {
    boot, select, setView, kickAlert, resize, dispose,
    hover: (i) => setHover(i, true),
    resetView: () => rig.resetUser(),
    get view() { return rig.view; },
    kind: 'webgl', BOOT_TOTAL,
  };
}

export { PULSE_TOTAL_MS };
