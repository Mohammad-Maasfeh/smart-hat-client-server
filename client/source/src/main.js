// The page: it draws the hat, fills the panel and the status strip, and talks
// to the real hat (live) or to the virtual one (simulation).

import '../kit/system.js';
import '../kit/motion/motion.js';
import { SENSORS, HAT, zoneOf } from './hat-model.js';
import { SimWorld, VirtualHat, DEMO_LINES, DEMO_LENGTH_S } from './sim.js';
import { LiveHat, cleanAddress, LIVE } from './live.js';
import { findHat } from './find.js';
import { BeamModel } from './beams.js';
import { createScene, BOOT_TOTAL, BOOT_FIRST } from './scene.js';
import { createFlat } from './fallback.js';
import './flow.js';              // "How this page talks to the hat": the questions and answers, drawn as they happen
import './team.js';              // "Five engineers, one hat": the 3D workshop
import './code.js';              // "The two programs": the Arduino and MATLAB code, to read, copy and download
import './future.js';            // "Future plan": the hat with our webcam (3D, built when it comes near) and the plan
import './pcb.js';               // "PCB design (concept)": the shield in 3D (fetched when it comes near), its schematic and files

const $ = (sel, root = document) => root.querySelector(sel);
// the sections under the hero listen for these (document events): 'hat:state' every answer (real or made up),
// 'hat:ask' every command sent, 'hat:link' a change of link, 'hat:latency' the time of the last real answer
const tell = (name, detail) => document.dispatchEvent(new CustomEvent(`hat:${name}`, { detail }));
const IP_KEY = 'smart-hat-ip';             // the address last typed in the box (it fills the box next time)
const WORKED_KEY = 'smart-hat-ip-worked';  // the last address where the hat answered (the search asks it first)
const HISTORY_S = 10;          // the sparkline shows the last 10 s
const SIM_TICK_MS = 40;        // the virtual hat is run every 40 ms (it reads one sensor every 20 ms inside)
const ZONE_WORD = { clear: 'Clear', far: 'Far', near: 'Near', danger: 'Danger', fault: 'No answer' };

// ---------------------------------------------------------------- options in the address (#boot=0.5, #sensor=3, #demo=13&hold, #view=top)
const hash = new URLSearchParams(location.hash.slice(1));
const opt = {
  boot: hash.has('boot') ? Math.max(0, Math.min(1, parseFloat(hash.get('boot')) || 0)) : null,
  sensor: hash.has('sensor') ? Math.max(1, Math.min(8, parseInt(hash.get('sensor'), 10) || 1)) - 1 : null,
  demo: hash.has('demo') ? Math.max(0, Math.min(DEMO_LENGTH_S - 0.1, parseFloat(hash.get('demo')) || 0)) : null,
  hold: hash.has('hold'),
  view: ['orbit', 'top', 'wearer'].includes(hash.get('view')) ? hash.get('view') : null,
};

const reducedQ = window.matchMedia('(prefers-reduced-motion: reduce)');
const reduced = () => reducedQ.matches;

// ---------------------------------------------------------------- the parts
const model = new BeamModel();
const world = new SimWorld();
const vhat = new VirtualHat(world);
let mode = 'sim';               // 'sim' or 'live'
let linkState = 'sim';          // sim | connecting | live | reconnecting
let state = null;               // the latest answer, in the page's shape
let selected = null;            // the sensor whose detail is open
const history = SENSORS.map(() => []);
let pausedAnim = false;

// #boot=0.5 freezes the page half way through its start-up (for screenshots)
const frozenNow = opt.boot != null ? performance.now() + opt.boot * BOOT_TOTAL * 1000 : null;
const clock = () => frozenNow ?? performance.now();

const els = {
  ip: $('#hat-ip'), connect: $('#connect'), connectLabel: $('#connect .btn__label'),
  dot: $('#link-dot'), word: $('#link-word'), latency: $('#latency'), loop: $('#hat-loop'), pausedChip: $('#paused-chip'),
  stage: $('#stage'), stagePause: $('#stage-pause'),
  alert: $('#alert'), alertOut: $('#alert-out'), pause: $('#pause'),
  listWrap: $('#sensors'), list: $('#sensor-list'), detail: $('#detail'),
  dTitle: $('#d-title'), dNum: $('#d-num'), dUnit: $('#d-unit'), dState: $('#d-state'), dMotorBar: $('#d-motor-bar'), dMotorPct: $('#d-motor-pct'),
  dMotorName: $('#d-motor-name'), dSpark: $('#d-spark'), dWiring: $('#d-wiring'), dTest: $('#d-test'), dTestLabel: $('#d-test .btn__label'), dBack: $('#d-back'),
  testAll: $('#test-all'), demo: $('#demo'), demoLabel: $('#demo .btn__label'), demoLine: $('#demo-line'), demoBar: $('#demo-bar'),
  help: $('#help'), live: $('#live-region'), ipStatus: $('#ip-status'), ipSteps: $('#ip-steps'),
  find: $('#find'), findLine: $('#find-line'),
  views: $('.views'), viewThumb: $('.views__thumb'), viewBtns: [...document.querySelectorAll('.views__btn')], focus: $('#stage-focus'), stageGl: $('#stage-gl'),
};

// ---------------------------------------------------------------- the stage (3D, or flat when WebGL is missing)
let stage;
const stageOpts = {
  onPick: (i) => openDetail(i),
  // a beam or callout under the pointer lights its row in the panel
  onHover: (i) => rows.forEach((r, k) => r.b.classList.toggle('is-hover', k === i)),
  reduced,
  // in simulation the stage draws the things the virtual hat sees (the wall, a person, a chair)
  getObstacles: () => (mode === 'sim' ? world.objects(clock()) : null),
  focusEl: els.focus,
  canvas: els.stageGl,         // the 3D picture's canvas, the hero's background layer
  // a GPU that rejects a shader: drop the 3D picture and draw the flat one instead
  onFail: () => {
    if (stage && stage.kind === 'flat') return;
    try { stage?.dispose(); } catch { /* already gone */ }
    els.stageGl.hidden = true;
    stage = createFlat(els.stage, model, stageOpts);
    if (selected != null) stage.select(selected);
    els.stage.dataset.view = stage.kind;
    els.views.hidden = true;
  },
};
try {
  stage = createScene(els.stage, model, stageOpts);
} catch (err) {
  console.warn('WebGL is not available, drawing the flat view', err);
  els.stageGl.hidden = true;
  stage = createFlat(els.stage, model, stageOpts);
}
els.stage.dataset.view = stage.kind;
els.views.hidden = stage.kind !== 'webgl';

// ---------------------------------------------------------------- the three camera views (buttons, and the keys 1, 2, 3)
function placeThumb() {
  const b = els.viewBtns.find((x) => x.getAttribute('aria-pressed') === 'true');
  if (!b) return;
  els.viewThumb.style.setProperty('--tx', `${b.offsetLeft}px`);
  els.viewThumb.style.setProperty('--tw', `${b.offsetWidth}px`);
}
function setView(v) {
  if (!stage.setView) return;
  stage.setView(v);
  for (const b of els.viewBtns) b.setAttribute('aria-pressed', String(b.dataset.view === v));
  placeThumb();
}
for (const b of els.viewBtns) b.addEventListener('click', () => setView(b.dataset.view));
new ResizeObserver(placeThumb).observe(els.views);
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, textarea, select')) return;
  const v = { 1: 'orbit', 2: 'top', 3: 'wearer' }[e.key];
  if (v) setView(v);
});

function setStill() {
  model.still = reduced() || pausedAnim;
  els.stagePause.setAttribute('aria-pressed', String(pausedAnim));
  els.stagePause.setAttribute('aria-label', pausedAnim ? 'Play the stage animation' : 'Pause the stage animation');
  els.stagePause.hidden = reduced();
}
reducedQ.addEventListener?.('change', setStill);
els.stagePause.addEventListener('click', () => { pausedAnim = !pausedAnim; setStill(); });
setStill();

// ---------------------------------------------------------------- the sensor list
const rows = SENSORS.map((s, i) => {
  const li = document.createElement('li');
  li.innerHTML = `<button class="srow" type="button" data-i="${i}" aria-label="S${s.n}, ${s.name}">
      <span class="srow__name"><span class="srow__id">S${s.n}</span>${s.name}</span>
      <span class="srow__dist"><span class="srow__num">--</span><span class="srow__zone"><i class="zdot" aria-hidden="true"></i><span class="srow__word">Clear</span></span></span>
      <span class="srow__motor"><span class="mbar" aria-hidden="true"><span class="mbar__fill"></span></span><span class="srow__pct">0%</span></span>
    </button>`;
  els.list.append(li);
  const b = li.firstElementChild;
  b.addEventListener('click', () => openDetail(i));
  // pointing at a row lights its beam on the stage
  b.addEventListener('pointerenter', () => stage.hover?.(i));
  b.addEventListener('pointerleave', () => stage.hover?.(-1));
  return { b, num: b.querySelector('.srow__num'), word: b.querySelector('.srow__word'), fill: b.querySelector('.mbar__fill'), pct: b.querySelector('.srow__pct') };
});

function distText(cm, ok) {
  if (!ok) return 'err';
  return cm == null ? '--' : `${cm} cm`;
}

function renderList() {
  if (!state) return;
  const alert = model.alertCm();
  for (let i = 0; i < 8; i++) {
    const r = rows[i];
    const zone = zoneOf(state.dist[i], alert, state.ok[i]);
    r.b.dataset.zone = zone;
    r.num.textContent = distText(state.dist[i], state.ok[i]);
    r.word.textContent = ZONE_WORD[zone];
    const pct = state.strength[i];
    r.fill.style.transform = `scaleX(${pct / 100})`;
    r.b.dataset.motor = state.motor[i] === 2 ? 'test' : pct > 0 ? 'on' : 'off';
    r.pct.textContent = `${pct}%`;
    r.b.setAttribute('aria-label', `S${i + 1}, ${SENSORS[i].name}: ${state.dist[i] == null ? 'nothing within 2 m' : state.dist[i] + ' cm'}, ${ZONE_WORD[zone].toLowerCase()}, motor M${i + 1} at ${pct}%`);
  }
}

// ---------------------------------------------------------------- the detail of one sensor
function openDetail(i) {
  selected = i;
  stage.select(i);
  const s = SENSORS[i];
  els.dTitle.textContent = `S${s.n}, ${s.name}`;
  els.dMotorName.textContent = `Motor M${s.n}`;
  els.dWiring.textContent = `Trig ${s.trig}, Echo ${s.echo}. PCA9685 CH${i}, ULN2803 IN${s.n}.`;
  els.dTestLabel.textContent = `Test motor M${s.n}`;
  els.listWrap.hidden = true;
  els.detail.hidden = false;
  renderDetail();
  els.dBack.focus({ preventScroll: true });
}
function closeDetail() {
  const i = selected;
  selected = null;
  stage.select(null);
  els.detail.hidden = true;
  els.listWrap.hidden = false;
  if (i != null) rows[i].b.focus({ preventScroll: true });
}
els.dBack.addEventListener('click', closeDetail);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && selected != null) closeDetail(); });

function renderDetail() {
  if (selected == null || !state) return;
  const i = selected;
  const alert = model.alertCm();
  const cm = state.dist[i];
  const zone = zoneOf(cm, alert, state.ok[i]);
  els.detail.dataset.zone = zone;
  els.dNum.textContent = !state.ok[i] ? 'err' : cm == null ? '--' : String(cm);
  els.dUnit.textContent = cm == null || !state.ok[i] ? '' : 'cm';
  els.dState.textContent = zone === 'fault' ? 'No answer from this sensor. Check its four wires.'
    : zone === 'clear' ? 'Nothing within 2 m.'
    : zone === 'far' ? `Beyond the ${alert} cm alert distance. The motor is still.`
    : zone === 'near' ? `Inside the ${alert} cm alert distance.`
    : `Close: under ${Math.max(HAT.FULL_CM, Math.round(alert / 2))} cm.`;
  const pct = state.strength[i];
  els.dMotorBar.style.transform = `scaleX(${pct / 100})`;
  els.dMotorPct.textContent = state.motor[i] === 2 ? '100%, test' : `${pct}%`;
  drawSpark(i, alert);
}

function drawSpark(i, alert) {
  const svg = els.dSpark;
  const W = 300, H = 88, now = clock();
  const pts = history[i];
  const x = (t) => W - ((now - t) / (HISTORY_S * 1000)) * W;
  const y = (cm) => H - 4 - (Math.min(cm, HAT.MAX_RANGE) / HAT.MAX_RANGE) * (H - 8);
  let d = '';
  let pen = false;
  for (const p of pts) {
    if (p.cm == null) { pen = false; continue; }
    d += `${pen ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.cm).toFixed(1)}`;
    pen = true;
  }
  svg.querySelector('.spark__line').setAttribute('d', d || 'M0 0');
  const ay = y(alert).toFixed(1);
  const al = svg.querySelector('.spark__alert');
  al.setAttribute('y1', ay); al.setAttribute('y2', ay);
}

// ---------------------------------------------------------------- one answer from the hat (real or virtual)

function applyState(s, json) {
  state = s;
  model.setState(s);
  const t = clock();
  for (let i = 0; i < 8; i++) {
    const h = history[i];
    h.push({ t, cm: s.ok[i] ? s.dist[i] : null });
    while (h.length && t - h[0].t > HISTORY_S * 1000 + 300) h.shift();
  }
  if (!alertDragging) {
    els.alert.value = String(s.alert);
    els.alertOut.textContent = `${s.alert} cm`;
    fillRange();
  }
  els.pause.setAttribute('aria-checked', String(s.paused));
  els.pausedChip.hidden = !s.paused;
  els.loop.textContent = `Hat loop ${s.loop} ms`;
  renderList();
  renderDetail();
  tell('state', { s, json, mode, base: mode === 'live' ? live.base : null });
}

function hatJson(s) {
  return {
    dist_cm: s.dist.map((v) => (v == null ? null : v)),
    sensor_ok: s.ok.map((v) => (v ? 1 : 0)),
    motor: s.motor,
    strength: s.strength,
    alert_cm: s.alert,
    paused: s.paused ? 1 : 0,
    uptime_s: s.uptime,
    loop_ms: s.loop,
  };
}


// ---------------------------------------------------------------- simulation
let demoOn = false;
function simTick() {
  if (mode !== 'sim') return;
  const now = clock();
  const c = world.clock(now);
  if (c.ended) endDemo();
  if (demoOn) {
    const t = Math.min(DEMO_LENGTH_S, c.t);
    els.demoBar.style.transform = `scaleX(${t / DEMO_LENGTH_S})`;
    let line = DEMO_LINES[0][1];
    for (const [at, text] of DEMO_LINES) if (t >= at) line = text;
    if (els.demoLine.textContent !== line) els.demoLine.textContent = line;
  }
  // reduced motion: the simulated scene holds still (one reading); the demo still plays when asked for
  if (reduced() && !demoOn && state) return;
  if (vhat.advance(now) || !state) {
    const s = vhat.snapshot(now);
    applyState(s, hatJson(s));
  }
}
setInterval(simTick, SIM_TICK_MS);

function startDemo(at = 0) {
  if (mode !== 'sim') return;
  demoOn = true;
  const now = clock();
  world.startDemo(now, at);
  if (opt.hold) world.hold = at;
  if (at < 2.4) { vhat.startReplay(now - at * 1000); model.pulseAll(now - at * 1000); }
  els.demo.setAttribute('aria-pressed', 'true');
  els.demoLabel.textContent = 'Stop the demo';
  els.demoLine.hidden = false;
  els.demoBar.parentElement.hidden = false;
}
function endDemo() {
  demoOn = false;
  world.stopDemo();
  world.hold = reduced() ? 17 : null;
  els.demo.setAttribute('aria-pressed', 'false');
  els.demoLabel.textContent = 'Play the 30 s demo';
  els.demoLine.hidden = true;
  els.demoBar.parentElement.hidden = true;
}
els.demo.addEventListener('click', () => (demoOn ? endDemo() : startDemo(0)));

// ---------------------------------------------------------------- live
const live = new LiveHat({
  onState: (s, json) => {
    if (mode !== 'live') {
      mode = 'live';
      if (demoOn) endDemo();
      document.documentElement.dataset.link = 'live';
    }
    applyState(s, json);
  },
  onStatus: ({ link, latency, fails, error }) => {
    if (link === 'off') return;
    setLink(link);
    els.latency.textContent = latency == null ? 'Latency --' : `Latency ${Math.round(latency)} ms`;
    tell('latency', { latency });
    if (fails >= LIVE.FAILS_FOR_HELP) {
      els.help.hidden = false;
      els.help.textContent = `No answer from ${live.base.replace('http://', '')} after ${fails} tries. Put this laptop or phone on the same hotspot as the hat, check the address on the Serial Monitor or the hat's LED matrix, and allow local network access if the browser asks.`;
    } else if (link === 'live') {
      els.help.hidden = true;
    }
    if (error && fails === 1) console.warn('Smart Hat:', error.message || error);
  },
});

// what the form's status line says when the link changes (a screen reader reads it out once)
const LINK_SAID = {
  sim: 'Simulation: not connected to a hat.',
  connecting: 'Connecting to the hat.',
  live: 'Live: reading the hat.',
  reconnecting: 'No answer from the hat. Trying again every second.',
};

function setLink(link) {
  const changed = link !== linkState;
  linkState = link;
  document.documentElement.dataset.link = link;
  els.dot.dataset.state = link;
  els.word.textContent = { sim: 'Simulation', connecting: 'Connecting', live: 'Live', reconnecting: 'Reconnecting' }[link];
  els.latency.hidden = link === 'sim';
  els.stage.classList.toggle('is-stale', link === 'reconnecting' && mode === 'live');
  els.stageGl.classList.toggle('is-stale', link === 'reconnecting' && mode === 'live');
  els.demo.hidden = link !== 'sim';
  // the three Wi-Fi steps under the address: shown until the hat answers, hidden while it is live
  els.ipSteps.hidden = link === 'live';
  // the hat answers about five times a second; only a change of link is written, so it is read out once
  if (changed) els.ipStatus.textContent = LINK_SAID[link];
  if (changed) tell('link', { link, base: link === 'sim' ? null : live.base });
  // the hat answered: remember where, so the next search asks that address first
  if (changed && link === 'live') {
    try { localStorage.setItem(WORKED_KEY, new URL(live.base).host); } catch { /* private mode, or no storage */ }
  }
}

// Opened from a https address (the hosted demo on GitHub Pages): the browser blocks a https page from asking
// the hat's plain http address, so the page stays in simulation and says how to see the hat live.
// Opened from the file on a laptop (file://) or from http, nothing changes.
const hosted = location.protocol === 'https:';
if (hosted) {
  $('#hosted-note').hidden = false;
  els.ip.disabled = true;
  els.connect.disabled = true;
  els.find.disabled = true;
}

// ---------------------------------------------------------------- finding the hat by itself (find.js)
// On opening, and with the "Find the hat" button: ask the 13 addresses an iPhone hotspot gives, at the same
// time; the one that answers like the hat goes into the box and the page connects. The box still works by hand.
let finding = null;        // the search running now (its AbortController), or null
const NOT_FOUND = 'Hat not found. Check the hotspot (Maximize Compatibility) and that the hat is on, or type the IP.';
const NO_NETWORK = 'This laptop is not on a network yet. Join the hotspot, and the page looks for the hat by itself.';

// the line under the address: what the search is doing (state: looking, found or missing; '' hides it)
function sayFind(text, state = '') {
  els.findLine.textContent = text;
  els.findLine.dataset.state = state;
  els.findLine.hidden = !text;
}
// call a running search off (someone typed an address, or connected by hand); its line goes away
function stopFinding() {
  if (!finding) return;
  finding.abort();
  finding = null;
  sayFind('');
}
async function findAndConnect() {
  if (hosted) return;      // (the hosted page cannot reach the hat: see above)
  finding?.abort();        // pressed again while searching: start over
  const ctl = new AbortController();
  finding = ctl;
  let first = '';
  try { first = localStorage.getItem(WORKED_KEY) || ''; } catch { /* private mode, or no storage */ }
  sayFind('Looking for the hat…', 'looking');
  const ip = await findHat({ first, signal: ctl.signal });
  if (finding !== ctl) return;   // called off, or a newer search started: this answer is not wanted
  finding = null;
  if (!ip) { sayFind(NOT_FOUND, 'missing'); return; }
  sayFind(`Found the hat at ${ip}`, 'found');
  els.ip.value = ip;
  connect();
}
els.find.addEventListener('click', () => findAndConnect());
// typing an address takes over from the search
els.ip.addEventListener('input', () => stopFinding());

function connect() {
  if (hosted) return;      // (the hosted page cannot reach the hat: see above)
  const base = cleanAddress(els.ip.value);
  if (!base) {
    els.ip.setAttribute('aria-invalid', 'true');
    els.help.hidden = false;
    els.help.textContent = 'Write the hat’s address as four numbers with dots, as the Serial Monitor shows it, for example 172.20.10.2.';
    els.ip.focus();
    return;
  }
  stopFinding();           // connecting by hand ends a search that is still running
  if (els.findLine.dataset.state === 'missing') sayFind('');   // and "Hat not found" no longer applies
  els.ip.removeAttribute('aria-invalid');
  try { localStorage.setItem(IP_KEY, els.ip.value.trim()); } catch { /* private mode */ }
  els.help.hidden = true;
  live.start(base);
  els.connectLabel.textContent = 'Disconnect from the hat';
  els.connect.dataset.on = '1';
}
function disconnect() {
  live.stop();
  stopFinding();           // a search still running would connect again
  sayFind('');             // "Found the hat at ..." is old news once the page lets go of the hat
  mode = 'sim';
  els.connectLabel.textContent = 'Connect to the hat';
  els.connect.dataset.on = '';
  els.help.hidden = true;
  setLink('sim');
  vhat.alert = model.alertCm();
}
els.connect.addEventListener('click', (e) => {
  e.preventDefault();
  if (els.connect.dataset.on === '1') disconnect(); else connect();
});
$('#ip-form').addEventListener('submit', (e) => { e.preventDefault(); if (els.connect.dataset.on !== '1') connect(); });
try { const saved = localStorage.getItem(IP_KEY); if (saved) els.ip.value = saved; } catch { /* private mode */ }
// opened on a laptop (from the file, or http): look for the hat at once; the github.io page stays a simulation.
// With the Wi-Fi off there is nobody to ask, and each of the 13 questions would only leave an error in the
// browser's console: the page says so, and looks for the hat as soon as the laptop joins a network.
if (!hosted) {
  if (navigator.onLine) findAndConnect();
  else {
    sayFind(NO_NETWORK, 'missing');
    window.addEventListener('online', () => { if (els.connect.dataset.on !== '1') findAndConnect(); }, { once: true });
  }
}
$('#footer-connect').addEventListener('click', (e) => {
  e.preventDefault();
  window.scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' });
  if (els.connect.dataset.on !== '1' && cleanAddress(els.ip.value)) connect();
  else els.ip.focus({ preventScroll: true });
});

// ---------------------------------------------------------------- commands (sent to whichever hat is on)
function command(path, params) {
  const now = clock();
  tell('ask', { path, params, mode });
  if (mode === 'live') {
    if (path === '/test') return params.m === 'all' ? live.testAll() : live.test(params.m);
    if (path === '/pause') return live.pause(params.on);
    if (path === '/settings') return live.setAlert(params.alert);
  } else {
    const s = vhat.command(path, params, now);
    applyState(s, hatJson(s));
  }
  return null;
}

els.dTest.addEventListener('click', () => {
  if (selected == null) return;
  // the button buzzes for the half second the motor does; a phone buzzes too
  els.dTest.classList.remove('is-buzz');
  void els.dTest.offsetWidth;
  els.dTest.classList.add('is-buzz');
  if (!reduced() && navigator.userActivation?.isActive) navigator.vibrate?.(HAT.TEST_MS);
  model.testMotor(selected, clock());
  command('/test', { m: selected + 1 });
  announce(`Motor M${selected + 1} buzzes for half a second.`);
});
els.testAll.addEventListener('click', () => {
  model.pulseAll(clock());
  command('/test', { m: 'all' });
  announce('Motors M1 to M8 buzz in order, as at start-up.');
});
els.pause.addEventListener('click', () => {
  const on = els.pause.getAttribute('aria-checked') !== 'true';
  els.pause.setAttribute('aria-checked', String(on));
  command('/pause', { on: on ? 1 : 0 });
  announce(on ? 'Vibration paused. The sensors keep measuring.' : 'Vibration on.');
});

let alertDragging = false;
let alertIdle = 0;
// the accent part of the slider's track, up to the thumb
function fillRange() {
  const r = els.alert;
  const pct = ((+r.value - +r.min) / (+r.max - +r.min)) * 100;
  r.style.setProperty('--fill', `${pct}%`);
}
els.alert.addEventListener('input', () => {
  const v = +els.alert.value;
  alertDragging = true;
  model.alertPreview = v;
  stage.kickAlert?.();          // the alert ring on the floor sends out a ripple
  els.alertOut.textContent = `${v} cm`;
  fillRange();
  command('/settings', { alert: v });
  renderList();
  renderDetail();
  clearTimeout(alertIdle);
  // when the drag ends, the stage keeps the new value (not the one from before the drag) until the hat's next answer
  alertIdle = setTimeout(() => { alertDragging = false; model.alert = v; model.alertPreview = null; }, 700);
});

// the explainer's question tiles (flow.js) press the same controls as the panel, so both stay in step
document.addEventListener('hat:do', (e) => {
  const { path, params } = e.detail;
  if (path === '/test' && params.m === 'all') els.testAll.click();
  else if (path === '/test') {
    model.testMotor(params.m - 1, clock());
    command('/test', { m: params.m });
    announce(`Motor M${params.m} buzzes for half a second.`);
  } else if (path === '/pause') {
    if ((els.pause.getAttribute('aria-checked') === 'true') !== !!params.on) els.pause.click();
  } else if (path === '/settings') {
    els.alert.value = String(params.alert);
    els.alert.dispatchEvent(new Event('input'));
  }
});

function announce(text) {
  if (!text) return;
  els.live.textContent = '';
  setTimeout(() => { els.live.textContent = text; }, 30);
}

// ---------------------------------------------------------------- start
setLink('sim');
const t0 = performance.now();
if (opt.demo != null) {
  stage.boot(t0 - BOOT_TOTAL * 1000 - 100);
  startDemo(opt.demo);
} else if (reduced() && opt.boot == null) {
  // reduced motion: the finished picture at once, and a still scene: a wall about 75 cm ahead, a chair behind right
  stage.boot(t0 - BOOT_TOTAL * 1000 - 100);
  world.hold = 17;
} else {
  stage.boot(t0, opt.boot);
  // the virtual hat runs its start-up pulse with the picture, as the real one does at power-up
  // (it starts when the camera has landed and the first sensor wakes: BOOT_FIRST seconds in)
  vhat.startReplay((frozenNow != null ? frozenNow - opt.boot * BOOT_TOTAL * 1000 : t0) + BOOT_FIRST * 1000);
}
if (opt.view) setView(opt.view);
placeThumb();
if (opt.sensor != null) openDetail(opt.sensor);
if (frozenNow != null) world.hold = 0.5;
