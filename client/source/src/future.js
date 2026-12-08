// "Future plan": what the team plans next. Nothing in this section talks to the hat or changes it.
//
// The first screen holds a 3D model of the whole hat with our webcam (future-scene.js) and a short story of what
// our vision app does today on a laptop. That scene is heavy (a WebGL picture), so its code runs only when the
// section comes within about one screen of view: before that, nothing of it is built or drawn.
//
// The second screen is the plan in three steps (today, next, later), drawn here as three small pictures that
// share one clock: in each, a dot carries what the vision app saw ("stairs going down") to the hat, and the hat
// answers with its motors. It moves only while it is on screen; it has its own pause button; with reduced motion,
// or on a phone (where the pictures are small), each picture holds its busiest moment, still.

const SVGNS = 'http://www.w3.org/2000/svg';
const CYCLE_S = 3.6;               // one round of the plan's pictures (the kit's loops take 2.5 to 4 s)
const RIPPLE_S = 0.3;              // each step starts this much after the one before it
const EVENT = 'stairs going down'; // the event the vision app sends, as it says it

const SCENES = [
  { title: 'Stairs going down', say: 'stairs going down' },
  { title: 'A chair ahead', say: 'chair ahead' },
  { title: 'A corridor', say: 'corridor' },
];

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const ease = (x) => { x = clamp(x, 0, 1); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
// 1 between a and b, with soft edges k seconds long
const pulse = (t, a, b, k = 0.12) => clamp(Math.min((t - a) / k, (b - t) / k), 0, 1);

function el(tag, attrs, parent) {
  const e = document.createElementNS(SVGNS, tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.append(e);
  return e;
}
function text(str, attrs, parent) { const t = el('text', attrs, parent); t.textContent = str; return t; }

// ---------------------------------------------------------------- the plan's pictures
// Every picture has the same parts in the same places, so the eye sees only what changes from step to step:
// the laptop (top right) with the webcam on its screen, the hat seen from above (bottom left, its front up), and
// the link between them. The hat's eight outer dots are the sensors (S1 at the top), the inner ones the motors.
const HAT = { x: 92, y: 196 };
const LINK_D = 'M210 98 H116 Q92 98 92 122 V140';      // laptop to hat (next)
const INSIDE_D = 'M92 132 V194';                       // webcam, Raspberry Pi, Arduino (later)

function drawHat(svg, step) {
  const g = el('g', {}, svg);
  el('circle', { class: 'pp-brim', cx: HAT.x, cy: HAT.y, r: 55 }, g);
  el('circle', { class: 'pp-crown', cx: HAT.x, cy: HAT.y, r: 37 }, g);
  const ring = el('circle', { class: 'pp-ring', cx: HAT.x, cy: HAT.y, r: 30 }, g);
  const sensors = [], motors = [];
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4, sx = Math.sin(a), sy = -Math.cos(a);
    sensors.push(el('circle', { class: 'pp-s', cx: (HAT.x + sx * 57).toFixed(1), cy: (HAT.y + sy * 57).toFixed(1), r: 7 }, g));
    motors.push(el('circle', { class: 'pp-m', cx: (HAT.x + sx * 29).toFixed(1), cy: (HAT.y + sy * 29).toFixed(1), r: 3.6 }, g));
  }
  if (step === 'later') {
    // on the hat: the webcam at the front, the Raspberry Pi 5 and the Arduino on the crown
    el('rect', { class: 'pp-cam', x: HAT.x - 13, y: 128, width: 26, height: 9, rx: 3 }, g);
    el('rect', { class: 'pp-pi', x: HAT.x - 19, y: 160, width: 38, height: 19, rx: 3 }, g);
    text('Pi 5', { class: 'pp-chip', x: HAT.x, y: 173 }, g);
    el('rect', { class: 'pp-uno', x: HAT.x - 19, y: 189, width: 38, height: 19, rx: 3 }, g);
    text('UNO', { class: 'pp-chip', x: HAT.x, y: 202 }, g);
  } else {
    text('front', { class: 'pp-front', x: HAT.x, y: HAT.y - 12 }, g);
  }
  text('The hat', { class: 'pp-name', x: HAT.x, y: 272 }, svg);
  text(step === 'later' ? 'Pi 5 + Arduino' : 'Arduino server', { class: 'pp-sub', x: HAT.x, y: 288 }, svg);
  return { sensors, motors, ring };
}

function drawLaptop(svg, step) {
  const g = el('g', { class: step === 'later' ? 'pp-gone' : '' }, svg);
  el('rect', { class: 'pp-screen', x: 212, y: 22, width: 116, height: 72, rx: 6 }, g);
  el('path', { class: 'pp-base', d: 'M204 94 H336 L330 102 H210 Z' }, g);
  el('rect', { class: 'pp-cam', x: 258, y: 13, width: 24, height: 8, rx: 3 }, g);
  // the webcam's picture: stairs going down, and the box the vision app puts round them
  el('rect', { class: 'pp-view', x: 218, y: 28, width: 104, height: 60, rx: 2 }, g);
  el('path', { class: 'pp-stair', d: 'M226 50 H250 V58 H266 V66 H282 V74 H298 V82 H314' }, g);
  const hit = el('rect', { class: 'pp-hit', x: 245, y: 45, width: 74, height: 40, rx: 2 }, g);
  // the voice: two arcs beside the screen
  const wave = el('path', { class: 'pp-wave', d: 'M204 50 a12 12 0 0 1 0 -18 M196 56 a22 22 0 0 1 0 -30' }, g);
  if (step === 'later') {
    el('path', { class: 'pp-cut', d: 'M214 100 L326 16' }, svg);
    text('No laptop', { class: 'pp-name', x: 270, y: 124 }, svg);
    text('not needed', { class: 'pp-sub', x: 270, y: 140 }, svg);
  } else {
    text('Vision app', { class: 'pp-name', x: 270, y: 124 }, svg);
    text('laptop + webcam', { class: 'pp-sub', x: 270, y: 140 }, svg);
  }
  return { hit, wave };
}

function drawDot(svg) {
  const g = el('g', { class: 'pp-dot', opacity: 0 }, svg);
  el('circle', { r: 6 }, g);
  const t = text(EVENT, { x: 0, y: -14 }, g);
  return { g, t };
}

function buildPlan(root) {
  const pics = {};
  for (const svg of root.querySelectorAll('.plan__pic')) {
    const step = svg.dataset.pic;
    const p = { step, svg };
    if (step !== 'later') {
      p.link = el('path', { class: step === 'today' ? 'pp-link is-off' : 'pp-link', d: LINK_D }, svg);
      // today: the link is not there yet (two short strokes cut it)
      if (step === 'today') el('path', { class: 'pp-cut', d: 'M158 90 L150 106 M168 90 L160 106' }, svg);
    } else {
      p.link = el('path', { class: 'pp-link', d: INSIDE_D, opacity: 0 }, svg);
    }
    Object.assign(p, drawLaptop(svg, step), drawHat(svg, step));
    if (step !== 'today') p.dot = drawDot(svg);
    // later: the dot runs down inside the hat, over the boards, so what it carries is written once, above the
    // webcam, while it runs
    if (step === 'later') {
      p.dot.t.remove();
      p.say = el('g', { class: 'pp-dot', opacity: 0 }, svg);
      text(EVENT, { x: HAT.x, y: 116 }, p.say);
    }
    p.len = p.link.getTotalLength ? p.link.getTotalLength() : 0;
    pics[step] = p;
  }
  return pics;
}

// one picture at time t (seconds into its own cycle)
const FRONT = [7, 0, 1];   // the three front motors, M8, M1 and M2: the "stairs" pattern buzzes them twice
function paint(p, t) {
  const on = (list, idx, yes) => idx.forEach((i) => list[i].classList.toggle('is-on', yes));
  if (p.step === 'today') {
    // each part does its own job: S1 sees something and M1 buzzes; the laptop boxes the stairs and speaks
    on(p.sensors, [0], pulse(t, 0.15, 1.1) > 0.5);
    on(p.motors, [0], pulse(t, 0.35, 1.2) > 0.5);
    p.ring.style.opacity = String(0.8 * pulse(t, 0.35, 1.2));
    p.hit.style.opacity = String(pulse(t, 0.5, 2.2, 0.15));
    p.wave.style.opacity = String(pulse(t, 1.0, 2.4, 0.2));
    return;
  }
  // next and later: the vision app sees the stairs, the event travels to the hat, the hat answers
  const send0 = p.step === 'next' ? 0.55 : 0.35, send1 = p.step === 'next' ? 1.55 : 1.05;
  p.hit.style.opacity = String(p.step === 'next' ? pulse(t, 0.0, 1.7, 0.12) : 0);
  p.wave.style.opacity = String(p.step === 'next' ? pulse(t, 0.3, 1.6, 0.2) : 0);
  const k = (t - send0) / (send1 - send0);
  if (k > 0 && k < 1.15 && p.len) {
    const pt = p.link.getPointAtLength(ease(Math.min(k, 1)) * p.len);
    p.dot.g.setAttribute('transform', `translate(${pt.x.toFixed(1)} ${pt.y.toFixed(1)})`);
    p.dot.g.setAttribute('opacity', String(clamp((1.15 - k) / 0.15, 0, 1)));
  } else {
    p.dot.g.setAttribute('opacity', 0);
  }
  if (p.say) p.say.setAttribute('opacity', String(pulse(t, send0 - 0.1, send1 + 0.35, 0.15)));
  if (p.step === 'later') p.link.setAttribute('opacity', String(0.9 * pulse(t, send0 - 0.15, send1 + 0.2, 0.15)));
  const a = send1 + 0.05;
  const buzz = pulse(t, a, a + 0.3, 0.05) > 0.5 || pulse(t, a + 0.5, a + 0.8, 0.05) > 0.5;
  on(p.motors, FRONT, buzz);
  p.ring.style.opacity = String(0.8 * Math.max(pulse(t, a, a + 0.3, 0.05), pulse(t, a + 0.5, a + 0.8, 0.05)));
}

// the busiest moment of each picture, held when nothing moves
const STILL = { today: 0.9, next: 1.05, later: 1.9 };

function initPlan() {
  const root = document.querySelector('[data-plan]');
  if (!root) return;
  const pics = buildPlan(root);
  const pauseBtn = root.querySelector('.plan__pause');
  const reducedQ = matchMedia('(prefers-reduced-motion: reduce)');
  const phoneQ = matchMedia('(max-width: 639px)');
  let paused = false, onScreen = false, raf = 0, clock = 0, last = 0;
  const moves = () => !paused && !reducedQ.matches && !phoneQ.matches;

  function still() { for (const p of Object.values(pics)) paint(p, STILL[p.step]); }
  function frame(now) {
    const dt = clamp((now - last) / 1000, 0, 0.05);
    last = now;
    clock += dt;
    let i = 0;
    for (const p of Object.values(pics)) {
      const t = (((clock - i * RIPPLE_S) % CYCLE_S) + CYCLE_S) % CYCLE_S;
      paint(p, t);
      i++;
    }
    raf = onScreen && moves() ? requestAnimationFrame(frame) : 0;
  }
  function wake() {
    if (raf || !onScreen) return;
    if (!moves()) { still(); return; }
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }
  function stop() { cancelAnimationFrame(raf); raf = 0; }
  function sync() {
    pauseBtn.hidden = reducedQ.matches || phoneQ.matches;
    pauseBtn.setAttribute('aria-pressed', String(paused));
    pauseBtn.setAttribute('aria-label', paused ? 'Play the plan’s animation' : 'Pause the plan’s animation');
    if (!moves()) { stop(); still(); } else wake();
  }
  // a new round starts from its first beat when the pointer comes onto the pictures
  root.querySelector('.plan__steps').addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch' && moves()) clock = 0; });
  pauseBtn.addEventListener('click', () => { paused = !paused; sync(); });
  reducedQ.addEventListener?.('change', sync);
  phoneQ.addEventListener?.('change', sync);
  new IntersectionObserver((list) => {
    onScreen = list[list.length - 1].isIntersecting;
    if (onScreen) wake(); else stop();
  }).observe(root);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); else wake(); });
  still();
  sync();
}

// ---------------------------------------------------------------- the 3D hat: its controls, and its lazy start
function initScene() {
  const section = document.getElementById('future');
  if (!section) return;
  const stageEl = section.querySelector('.future__stage');
  const canvas = document.getElementById('future-gl');
  const ui = {
    step: document.getElementById('future-step'),
    title: document.getElementById('future-title'),
    dots: [...section.querySelectorAll('.future__dot')],
    play: document.getElementById('future-play'),
    say: document.getElementById('future-say'),
    sayBox: section.querySelector('.future__say'),
  };
  const playLabel = ui.play.querySelector('.btn__label');
  const reducedQ = matchMedia('(prefers-reduced-motion: reduce)');
  let playing = !reducedQ.matches;
  let scene = null;              // the 3D scene, once it is built
  let want = 0;                  // the scene asked for before the 3D picture was ready

  function sceneText(k) {
    ui.step.textContent = `Scene ${k + 1} of ${SCENES.length}`;
    ui.title.textContent = SCENES[k].title;
    ui.say.textContent = `“${SCENES[k].say}”`;
    ui.dots.forEach((d, i) => { if (i === k) d.setAttribute('aria-current', 'step'); else d.removeAttribute('aria-current'); });
  }
  function setPlaying(on) {
    playing = on;
    ui.play.setAttribute('aria-pressed', String(!on));
    playLabel.textContent = on ? 'Pause the scene' : 'Play the scene';
    scene?.setPlaying(on);
  }
  ui.dots.forEach((d, k) => d.addEventListener('click', () => {
    want = k;
    sceneText(k);
    if (scene) scene.jump(k); else if (section.classList.contains('is-flat')) ui.sayBox.classList.add('is-on');
  }));
  ui.play.addEventListener('click', () => setPlaying(!playing));
  reducedQ.addEventListener?.('change', () => setPlaying(!reducedQ.matches));
  // #future=2 in the address holds scene 2 still, as the screenshots do (like the page's #boot= and #view=)
  const asked = parseInt(new URLSearchParams(location.hash.slice(1)).get('future'), 10);
  if (asked >= 1 && asked <= SCENES.length) { want = asked - 1; playing = false; }
  setPlaying(playing);
  sceneText(want);

  function flat(err) {
    console.warn('Smart Hat: the 3D hat cannot be drawn here; showing the flat drawing.', err || '');
    section.classList.add('is-flat');
    ui.sayBox.classList.add('is-on');
  }

  // built once, when the section is within about a screen of the view (the import runs future-scene.js only then)
  let started = false;
  const near = new IntersectionObserver((list) => {
    if (started || !list[list.length - 1].isIntersecting) return;
    started = true;
    near.disconnect();
    import('./future-scene.js')
      .then((m) => {
        scene = m.createFutureScene({
          section, stageEl, canvas, reducedQ, start: want, playing,
          onScene: (k) => sceneText(k),
          onFail: flat,
        });
        if (!scene) return;
        scene.setPlaying(playing);
      })
      .catch(flat);
  }, { rootMargin: '100% 0px' });
  near.observe(section);
}

initScene();
initPlan();
