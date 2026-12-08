// The flat picture, for a browser that cannot draw WebGL: the same hat, beams,
// rings and motors, straight from above on a 2D canvas.

import { HAT } from './hat-model.js';
import { R_VIS, COLOURS, sensorDir, hexRgb } from './beams.js';
import { LabelLayer, outward } from './labels.js';

const rgba = (rgb, a) => `rgba(${Math.round(rgb[0] * 255)},${Math.round(rgb[1] * 255)},${Math.round(rgb[2] * 255)},${a})`;
const ACC = hexRgb(COLOURS.accent);
const INK = [0.95, 0.95, 0.95];

export function createFlat(host, model, { onPick, onHover, focusEl }) {
  const canvas = document.createElement('canvas');
  canvas.className = 'stage__canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', 'The Smart Hat seen from above, with a sonar beam for each of its eight sensors.');
  host.prepend(canvas);
  host.classList.add('is-flat');
  const labels = new LabelLayer(host);
  const g = canvas.getContext('2d');
  let W = 0, H = 0, S = 1, CX = 0, CY = 0;
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

  function resize() {
    W = host.clientWidth; H = host.clientHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    labels.setSize(W, H);
    // centred in the focus box (left of the panel, between the title and the buttons), as the 3D view is
    let fx = 0, fy = 0, fw = W, fh = H;
    if (focusEl && focusEl.offsetParent !== null) {
      const hr = host.getBoundingClientRect(), fr = focusEl.getBoundingClientRect();
      fx = fr.left - hr.left; fy = fr.top - hr.top; fw = fr.width; fh = fr.height;
    }
    S = Math.max(0.2, (Math.min(fw, fh) / 2 - 24) / (R_VIS + 225));
    CX = fx + fw / 2; CY = fy + fh / 2;
  }
  const ro = new ResizeObserver(resize);
  ro.observe(host);
  if (focusEl) ro.observe(focusEl);
  resize();

  const P = (x, z) => [CX + x * S, CY + z * S];
  let sel = -1, hover = -1;
  function sectorAt(e) {
    const r = canvas.getBoundingClientRect();
    const x = (e.clientX - r.left - CX) / S, z = (e.clientY - r.top - CY) / S;
    const rad = Math.hypot(x, z);
    if (rad < 10 || rad > R_VIS + 215) return -1;
    let a = Math.atan2(x, -z);
    if (a < 0) a += Math.PI * 2;
    return Math.round(a / (Math.PI / 4)) % 8;
  }
  canvas.addEventListener('click', (e) => { const s = sectorAt(e); if (s >= 0) onPick(s); });
  canvas.addEventListener('pointermove', (e) => { const s = sectorAt(e); if (s !== hover) { hover = s; canvas.style.cursor = s >= 0 ? 'pointer' : 'default'; onHover(s); } });

  let last = performance.now();
  const t0 = last;
  function frame(now) {
    requestAnimationFrame(frame);
    if (document.hidden) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    model.step(now, dt, (now - t0) / 1000);
    const alert = model.alertCm();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#111111';
    g.fillRect(0, 0, W, H);
    // rings every 50 cm
    g.lineWidth = 1;
    for (let k = 1; k <= 4; k++) {
      g.strokeStyle = rgba(INK, 0.14);
      g.beginPath(); g.arc(CX, CY, (R_VIS + 50 * k) * S, 0, Math.PI * 2); g.stroke();
    }
    // the chosen sector
    if (sel >= 0) {
      const a = sel * (Math.PI / 4) - Math.PI / 2;
      g.fillStyle = rgba(ACC, 0.08);
      g.beginPath(); g.arc(CX, CY, (R_VIS + 205) * S, a - Math.PI / 8, a + Math.PI / 8); g.arc(CX, CY, R_VIS * S, a + Math.PI / 8, a - Math.PI / 8, true); g.fill();
    }
    // beams
    for (let i = 0; i < 8; i++) {
      const b = model.beams[i];
      const [dx, dz] = sensorDir(i);
      const [sx, sy] = P(dx * R_VIS, dz * R_VIS);
      const a = i * (Math.PI / 4) - Math.PI / 2;
      const L = b.len.x * S;
      const grad = g.createRadialGradient(sx, sy, 0, sx, sy, Math.max(1, L));
      const alpha = (b.zone === 'fault' ? 0.06 : 0.2) * b.breath;
      grad.addColorStop(0, rgba(b.col, 0.02));
      grad.addColorStop(1, rgba(b.col, b.noEcho.x > 0.5 ? 0 : alpha));
      g.fillStyle = grad;
      g.beginPath(); g.moveTo(sx, sy); g.arc(sx, sy, L, a - b.half.x, a + b.half.x); g.closePath(); g.fill();
      if (b.dist != null) {
        g.strokeStyle = rgba(b.col, 0.9 * b.echo);
        g.lineWidth = 2;
        g.beginPath(); g.arc(sx, sy, L, a - b.half.x, a + b.half.x); g.stroke();
      }
      const reach = R_VIS + Math.min(b.len.x, HAT.MAX_RANGE) + 15;
      const [lx, ly] = P(dx * reach, dz * reach);
      const n = i + 1;
      const text = !b.ok ? `S${n} no answer` : b.dist == null ? `S${n} clear` : `S${n} ${b.dist} cm`;
      labels.put('s' + i, lx, ly, text, `is-${b.zone}${sel === i ? ' is-sel' : ''}`, ...outward(lx, ly, CX, CY));
    }
    // the alert ring
    g.strokeStyle = rgba(ACC, 0.95);
    g.lineWidth = 1.5;
    g.beginPath(); g.arc(CX, CY, (R_VIS + alert) * S, 0, Math.PI * 2); g.stroke();
    // the hat and its motors
    g.fillStyle = '#1f2123';
    g.strokeStyle = rgba(INK, 0.35);
    g.lineWidth = 1;
    g.beginPath(); g.arc(CX, CY, (R_VIS - 5) * S, 0, Math.PI * 2); g.fill(); g.stroke();
    for (let i = 0; i < 8; i++) {
      const m = model.motors[i];
      const [dx, dz] = sensorDir(i);
      const [mx, my] = P(dx * (R_VIS - 15), dz * (R_VIS - 15));
      const c = m.kind === 'test' ? ACC : m.kind === 'danger' ? hexRgb(COLOURS.danger) : hexRgb(COLOURS.near);
      g.fillStyle = m.level > 0.02 ? rgba(c, 0.35 + 0.65 * m.level) : '#3a3a3a';
      g.beginPath(); g.arc(mx, my, Math.max(2.5, 4 * S * 1.2), 0, Math.PI * 2); g.fill();
    }
    for (let k = 1; k <= 4; k++) {
      const r = R_VIS + 50 * k;
      const ra = (202.5 * Math.PI) / 180;
      const [x, y] = P(Math.sin(ra) * r, -Math.cos(ra) * r);
      // a ring within 15 cm of the alert ring is named by the alert label already (and would touch it)
      if (Math.abs(alert - 50 * k) < 15 || labels.small) labels.hide('r' + k); else labels.put('r' + k, x, y, `${50 * k} cm`, 'is-ring');
    }
    const aa = (157.5 * Math.PI) / 180;
    const [ax, ay] = P(Math.sin(aa) * (R_VIS + alert), -Math.cos(aa) * (R_VIS + alert));
    labels.put('alert', ax, ay, `Alert ${Math.round(alert)} cm`, 'is-alert');
  }
  requestAnimationFrame(frame);

  return {
    boot() {},
    select(i) { sel = i == null ? -1 : i; },
    resetView() {},
    resize,
    kind: 'flat',
    BOOT_TOTAL: 0,
  };
}
