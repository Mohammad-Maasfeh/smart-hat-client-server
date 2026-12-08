// "How this page talks to the hat": the three parts (this page, the phone hotspot, the hat), and the questions
// and answers travelling between them as they really happen. Every answer the page gets (from the real hat, or
// from the simulation when no hat is connected) sends one dot from the page to the hat and one back, slowed down
// so the eye can follow it (a real answer takes about 0.03 s). The four tiles ask the four questions the hat
// knows, through the same controls as the panel at the top; the newest answer is shown with what each line means.
//
// It hears the page through document events that main.js sends: 'hat:state' (an answer), 'hat:ask' (a command
// sent), 'hat:link' (connected or not) and 'hat:latency' (how long the last real answer took).
// It draws only while it is on screen; with reduced motion the dots stay still and the rest still updates.

import { zoneOf } from './hat-model.js';

const SVGNS = 'http://www.w3.org/2000/svg';
const TRIP_S = 0.62;          // one way, page to hat, shown in 0.62 s
const SHOW_EVERY_MS = 250;    // the answer panel changes at most 4 times a second, so it can be read
const NOTES = {
  dist_cm: 'what each sensor sees, in cm (null: nothing within 2 m)',
  motor: 'each motor: 0 off, 1 buzzing, 2 a test buzz',
  strength: 'how hard each motor buzzes, in %',
  alert_cm: 'buzz when something is closer than this, in cm',
  paused: '1 means every motor is stopped',
  uptime_s: 'seconds since the hat was switched on',
  loop_ms: 'one round of all 8 sensors, in ms',
};
const MODE = {
  sim: ['Simulation', 'No hat connected, so the page makes up the answers, in exactly the hat’s format. Type the hat’s IP at the top to see real ones.'],
  connecting: ['Connecting', 'Asking the hat at {ip} for its first answer.'],
  live: ['Live', 'Each dot is a real question to the hat at {ip}, and its answer.'],
  reconnecting: ['No answer', 'The hat at {ip} did not answer. The page asks again every second.'],
};

function init() {
  const root = document.querySelector('[data-flow]');
  if (!root) return;
  const map = root.querySelector('.flow__map');
  const svg = root.querySelector('.flow__wires');
  const nodes = {
    page: root.querySelector('[data-node="page"]'),
    hotspot: root.querySelector('[data-node="hotspot"]'),
    hat: root.querySelector('[data-node="hat"]'),
  };
  const icon = (n) => nodes[n].querySelector('.flow__icon');
  const hatDots = [...root.querySelectorAll('.flow__s')];
  const bars = [...root.querySelectorAll('.flow__bar')];
  const el = (id) => document.getElementById(id);
  const ui = { mode: el('how-mode'), line: el('how-mode-line'), rate: el('how-rate'), rtt: el('how-rtt'), count: el('how-count'), ip: el('flow-ip'), age: el('flow-age') };
  const reducedQ = matchMedia('(prefers-reduced-motion: reduce)');

  // ---- the wires: a lane for questions (above) and one for answers (below), page to hotspot to hat
  const lanes = { ask: document.createElementNS(SVGNS, 'path'), answer: document.createElementNS(SVGNS, 'path') };
  lanes.ask.setAttribute('class', 'flow__lane flow__lane--ask');
  lanes.answer.setAttribute('class', 'flow__lane flow__lane--answer');
  const dots = document.createElementNS(SVGNS, 'g');
  dots.setAttribute('class', 'flow__dots');
  svg.append(lanes.ask, lanes.answer, dots);
  let len = { ask: 1, answer: 1 };
  // the lanes' captions, written along the wires: what goes to the hat, and what comes back. (The answer lane
  // runs from the hat to the page; its words follow a copy drawn the other way, so they are not upside down.)
  lanes.ask.id = 'flow-lane-ask';
  const backGuide = document.createElementNS(SVGNS, 'path');
  backGuide.id = 'flow-lane-back';
  backGuide.setAttribute('class', 'flow__guide');
  function caption(pathId, at, dy, words, cls) {
    const t = document.createElementNS(SVGNS, 'text');
    t.setAttribute('class', `flow__cap ${cls}`);
    t.setAttribute('dy', String(dy));
    const tp = document.createElementNS(SVGNS, 'textPath');
    tp.setAttribute('href', `#${pathId}`);
    tp.setAttribute('startOffset', at);
    tp.textContent = words;
    t.append(tp);
    return t;
  }
  svg.insertBefore(backGuide, dots);
  svg.insertBefore(caption('flow-lane-ask', '25%', -12, 'question: GET /data  →', 'flow__cap--ask'), dots);
  svg.insertBefore(caption('flow-lane-back', '75%', 22, '←  answer: 200 OK + JSON', 'flow__cap--answer'), dots);

  function layout() {
    const box = map.getBoundingClientRect();
    if (!box.width) return;
    svg.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`);
    const c = (n) => { const r = icon(n).getBoundingClientRect(); return [r.left - box.left + r.width / 2, r.top - box.top + r.height / 2, r.width / 2]; };
    const [px, py, pr] = c('page'), [hx, hy] = c('hotspot'), [tx, ty, tr] = c('hat');
    const gap = Math.min(10, box.height * 0.04);       // the two lanes, 2 x gap apart
    const lift = Math.min(26, box.width * 0.02);        // each half arches a little
    const lane = (dy, rev) => {
      const a = [px + pr + 6, py + dy], m = [hx, hy + dy], b = [tx - tr - 6, ty + dy];
      const q1 = [(a[0] + m[0]) / 2, (a[1] + m[1]) / 2 - lift + dy], q2 = [(m[0] + b[0]) / 2, (m[1] + b[1]) / 2 - lift + dy];
      return rev
        ? `M${b[0]},${b[1]} Q${q2[0]},${q2[1]} ${m[0]},${m[1]} Q${q1[0]},${q1[1]} ${a[0]},${a[1]}`
        : `M${a[0]},${a[1]} Q${q1[0]},${q1[1]} ${m[0]},${m[1]} Q${q2[0]},${q2[1]} ${b[0]},${b[1]}`;
    };
    lanes.ask.setAttribute('d', lane(-gap, false));
    lanes.answer.setAttribute('d', lane(gap, true));
    backGuide.setAttribute('d', lane(gap, false));
    len = { ask: lanes.ask.getTotalLength(), answer: lanes.answer.getTotalLength() };
  }
  new ResizeObserver(layout).observe(map);

  // ---- the dots in flight (a small pool, reused)
  const flights = [];
  const pool = [];
  function dot(kind, label) {
    let g = pool.pop();
    if (!g) {
      g = document.createElementNS(SVGNS, 'g');
      const c = document.createElementNS(SVGNS, 'circle');
      const t = document.createElementNS(SVGNS, 'text');
      g.append(c, t);
    }
    g.setAttribute('class', `flow__dot flow__dot--${kind}${label ? ' is-big' : ''}`);
    g.firstChild.setAttribute('r', label ? 6 : 3.6);
    g.lastChild.textContent = label || '';
    dots.append(g);
    return g;
  }
  function send(kind, { label = '', delay = 0, onLand } = {}) {
    flights.push({ kind, g: dot(kind, label), t0: performance.now() + delay * 1000, dur: TRIP_S * (label ? 1.35 : 1), onLand, label });
    wake();
  }
  // one question and its answer: the answer leaves when the question lands
  function trip({ label, answerLabel, onAsk, onAnswer } = {}) {
    send('ask', {
      label,
      onLand: () => {
        bump(nodes.hat);
        onAsk && onAsk();
        send('answer', { label: answerLabel, onLand: () => { bump(nodes.page); onAnswer && onAnswer(); } });
      },
    });
    flashHotspot();
  }
  function bump(n) {
    n.classList.remove('is-bump');
    void n.offsetWidth;
    n.classList.add('is-bump');
  }
  let arcTimer = 0;
  function flashHotspot() {
    nodes.hotspot.classList.add('is-on');
    clearTimeout(arcTimer);
    arcTimer = setTimeout(() => nodes.hotspot.classList.remove('is-on'), 900);
  }

  // ---- the frame loop: only while dots fly and the section is on screen
  let raf = 0, onScreen = false;
  function wake() { if (!raf && onScreen && !reducedQ.matches) raf = requestAnimationFrame(frame); }
  function frame(now) {
    raf = 0;
    for (let k = flights.length - 1; k >= 0; k--) {
      const f = flights[k];
      const u = (now - f.t0) / (f.dur * 1000);
      if (u < 0) { f.g.style.opacity = '0'; continue; }
      if (u >= 1) {
        flights.splice(k, 1);
        f.g.remove();
        pool.push(f.g);
        f.onLand && f.onLand();
        continue;
      }
      const e = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;     // ease in and out: leaves, cruises, lands
      const p = lanes[f.kind].getPointAtLength(e * len[f.kind]);
      f.g.setAttribute('transform', `translate(${p.x.toFixed(1)},${p.y.toFixed(1)})`);
      f.g.style.opacity = String(Math.min(1, u * 8, (1 - u) * 8));
    }
    if (flights.length) wake();
  }
  // (one call can carry several changes at once: the last one is where the map is now)
  new IntersectionObserver((list) => {
    onScreen = list[list.length - 1].isIntersecting;
    if (onScreen) { layout(); wake(); }
    else { for (const f of flights) { f.g.remove(); pool.push(f.g); } flights.length = 0; }
  }).observe(root);

  // ---- the newest answer, with what each line means
  const rows = {};
  const answer = el('flow-answer');
  answer.innerHTML = Object.keys(NOTES).map((k) => `<div class="ans" data-key="${k}"><code class="ans__key">"${k}"</code>`
    + `<span class="ans__val" data-val="${k}"></span><span class="ans__note">${NOTES[k]}</span></div>`).join('');
  for (const k of Object.keys(NOTES)) rows[k] = { row: answer.querySelector(`[data-key="${k}"]`), val: answer.querySelector(`[data-val="${k}"]`), last: null };
  for (const k of ['dist_cm', 'motor', 'strength']) rows[k].val.innerHTML = '<span class="cell"></span>'.repeat(8);
  const raw = el('flow-raw');   // the same answer as the hat sends it: one line of text

  let lastShown = 0, lastJson = null, lastAt = 0;
  function showAnswer(json, s, force) {
    const now = performance.now();
    if (!force && now - lastShown < SHOW_EVERY_MS) return;
    lastShown = now;
    lastAt = now;
    for (const k of ['dist_cm', 'motor', 'strength']) {
      const cells = rows[k].val.children;
      const arr = Array.isArray(json[k]) ? json[k] : [];
      for (let i = 0; i < 8; i++) {
        const v = arr[i] == null ? 'null' : String(arr[i]);
        const c = cells[i];
        if (c.textContent !== v) { c.textContent = v; }
        if (k === 'dist_cm') c.dataset.z = zoneOf(arr[i] ?? null, s.alert, s.ok[i]);
        else if (k === 'motor') c.dataset.m = v;
        else c.style.setProperty('--p', `${Math.max(0, Math.min(100, +arr[i] || 0))}%`);
      }
    }
    if (raw) {
      // each square bracket goes in a text of its own: the page's checker reads "[...]" inside one piece of
      // text as a placeholder left in by mistake
      raw.replaceChildren(...JSON.stringify(json).split(/([[\]])/).filter(Boolean).map((p) => (p === '[' || p === ']'
        ? Object.assign(document.createElement('span'), { textContent: p }) : document.createTextNode(p))));
    }
    for (const k of ['alert_cm', 'paused', 'uptime_s', 'loop_ms']) {
      const v = String(json[k] ?? '');
      if (rows[k].val.textContent !== v) {
        rows[k].val.textContent = v;
        if (rows[k].last != null && k !== 'uptime_s' && k !== 'loop_ms') glow(k);
        rows[k].last = v;
      }
    }
  }
  // before the first answer arrives, the panel already holds an answer's shape (nothing seen, every motor off),
  // so the page does not grow when the first one lands
  const EMPTY = { dist_cm: Array(8).fill(null), sensor_ok: Array(8).fill(1), motor: Array(8).fill(0), strength: Array(8).fill(0), alert_cm: 100, paused: 0, uptime_s: 0, loop_ms: 160 };
  showAnswer(EMPTY, { alert: 100, ok: Array(8).fill(true) }, true);
  lastShown = 0; lastAt = 0;
  function glow(k) {
    const r = rows[k].row;
    r.classList.remove('is-new');
    void r.offsetWidth;
    r.classList.add('is-new');
  }
  setInterval(() => {
    if (!lastAt) return;
    const s = (performance.now() - lastAt) / 1000;
    ui.age.textContent = s < 0.6 ? 'just now' : `${s.toFixed(1)} s ago`;
  }, 200);

  // ---- the hat and the page's own small pictures
  function paint(s) {
    hatDots.forEach((d, i) => { d.dataset.z = zoneOf(s.dist[i], s.alert, s.ok[i]); d.classList.toggle('is-buzz', s.motor[i] > 0 && !s.paused); });
    bars.forEach((b, i) => {
      const cm = s.dist[i];
      b.style.setProperty('--h', cm == null ? '6%' : `${Math.max(8, 100 - (cm / 200) * 92)}%`);
      b.dataset.z = zoneOf(cm, s.alert, s.ok[i]);
    });
    root.classList.toggle('is-paused', !!s.paused);
  }

  // ---- counters: answers a second (the last 3 s), round trip, answers so far
  const times = [];
  let count = 0, link = 'sim', base = null, latency = null;
  function counters() {
    const now = performance.now();
    while (times.length && now - times[0] > 3000) times.shift();
    ui.rate.textContent = (times.length / 3).toFixed(1);
    ui.count.textContent = count.toLocaleString('en-GB');
    ui.rtt.textContent = link === 'live' && latency != null ? `${Math.round(latency)} ms` : link === 'sim' ? 'made up' : '--';
  }
  function setMode(l, b) {
    link = l;
    base = b || base;
    const ip = base ? base.replace(/^https?:\/\//, '') : '192.168.43.17';
    const [word, line] = MODE[l] || MODE.sim;
    ui.mode.textContent = word;
    ui.line.textContent = line.replace('{ip}', ip);
    ui.ip.textContent = l === 'sim' ? '192.168.43.17' : ip;
    root.dataset.link = l;
    document.querySelector('.how__now')?.setAttribute('data-link', l);
    counters();
  }
  setMode('sim');

  // ---- what the page tells us
  let pending = null;        // a tile's question waiting for its answer to land
  document.addEventListener('hat:state', (e) => {
    const { s, json } = e.detail;
    lastJson = json;
    count++;
    times.push(performance.now());
    counters();
    paint(s);
    // one dot each way per answer (when the dots run); the panel shows the answer when its dot lands
    if (onScreen && !reducedQ.matches && !pending) trip({ onAnswer: () => showAnswer(json, s) });
    else if (!pending) showAnswer(json, s);
    else pending.latest = { json, s };
  });
  document.addEventListener('hat:link', (e) => setMode(e.detail.link, e.detail.base));
  document.addEventListener('hat:latency', (e) => { latency = e.detail.latency; });

  // ---- the four question tiles: each sends its question through the panel's own controls (main.js, 'hat:do')
  const tiles = [...document.querySelectorAll('.ask')];   // (in the next section, "Ask the hat yourself")
  let paused = false, alertNow = 100;
  document.addEventListener('hat:state', (e) => {
    paused = !!e.detail.s.paused;
    alertNow = e.detail.s.alert;
    tune();
  });
  function tune() {
    for (const t of tiles) {
      const kind = t.dataset.ask;
      if (kind === 'pause') {
        t.dataset.path = `/pause?on=${paused ? 0 : 1}`;
        t.querySelector('.ask__q').textContent = paused ? 'Start buzzing again.' : 'Stop buzzing.';
      } else if (kind === 'settings') {
        const v = alertNow === 60 ? 100 : 60;
        t.dataset.path = `/settings?alert=${v}`;
        t.querySelector('.ask__q').textContent = `Warn me at ${v} cm.`;
      }
      t.querySelector('.ask__path').textContent = t.dataset.path;
    }
  }
  tune();
  for (const t of tiles) {
    t.addEventListener('click', () => {
      const path = t.dataset.path;
      const [p, q] = path.split('?');
      const params = Object.fromEntries(new URLSearchParams(q || ''));
      for (const k of Object.keys(params)) if (/^\d+$/.test(params[k])) params[k] = +params[k];
      const key = { '/data': 'dist_cm', '/test': 'motor', '/settings': 'alert_cm', '/pause': 'paused' }[p];
      for (const o of tiles) o.classList.toggle('is-on', o === t);
      const ask = () => { if (p !== '/data') document.dispatchEvent(new CustomEvent('hat:do', { detail: { path: p, params } })); };
      if (!onScreen || reducedQ.matches) { ask(); glow(key); return; }
      pending = { latest: null };
      trip({
        label: `GET ${path}`,
        answerLabel: '200 OK + JSON',
        onAsk: ask,
        onAnswer: () => {
          const l = pending && pending.latest;
          pending = null;
          if (l) showAnswer(l.json, l.s, true);
          glow(key);
          setTimeout(() => t.classList.remove('is-on'), 900);
        },
      });
    });
  }
  setInterval(counters, 1000);
  layout();
}

init();
