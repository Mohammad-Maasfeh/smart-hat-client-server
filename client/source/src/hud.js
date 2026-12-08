// The HUD over the 3D scene: for each sensor a thin leader line from the sensor
// out past the 2 m ring to a label with its distance (a counter that rolls to the
// new value) and its state in words, a small mark where its echo is, and the
// ring and alert labels. Live HTML over the canvas, so the words stay sharp.
// The stage gives every position each frame; nothing here reads the layout.

import { approach } from './stage/shared.js';

const SVG = 'http://www.w3.org/2000/svg';
const ZONE_WORD = { clear: 'Clear', far: 'Far', near: 'Near', danger: 'Danger', fault: 'No answer' };
const NAMES = ['Front', 'Front right', 'Right', 'Back right', 'Back', 'Back left', 'Left', 'Front left'];
const TAIL = 14;           // px: the leader's short level end, before the label

export class Hud {
  constructor(host, { onPick, onHover }) {
    this.el = document.createElement('div');
    this.el.className = 'hud';
    this.el.setAttribute('aria-hidden', 'true');
    this.svg = document.createElementNS(SVG, 'svg');
    this.svg.setAttribute('class', 'hud__lines');
    this.el.append(this.svg);
    host.append(this.el);
    this.W = 0; this.H = 0;
    this.ox = 0; this.oy = 0;     // where this box's top left corner is in the 3D picture's pixels
    this.small = false;
    this.items = Array.from({ length: 8 }, (_, i) => {
      const path = document.createElementNS(SVG, 'path');
      path.setAttribute('class', 'hud__lead');
      path.setAttribute('pathLength', '1');
      const mark = document.createElementNS(SVG, 'circle');
      mark.setAttribute('class', 'hud__mark');
      mark.setAttribute('r', '3.5');
      this.svg.append(path, mark);
      const c = document.createElement('div');
      c.className = 'callout';
      c.innerHTML = `<span class="callout__head"><span class="callout__id">S${i + 1}</span><span class="callout__name">${NAMES[i]}</span><span class="callout__hstate">Clear</span></span>`
        + `<span class="callout__read"><span class="callout__num">--</span><span class="callout__unit">cm</span>`
        + `<span class="callout__state"><i class="callout__dot"></i><span class="callout__word">Clear</span></span></span>`;
      c.addEventListener('click', () => onPick(i));
      c.addEventListener('pointerenter', () => onHover(i));
      c.addEventListener('pointerleave', () => onHover(-1));
      this.el.append(c);
      return {
        c, path, mark, num: c.querySelector('.callout__num'), unit: c.querySelector('.callout__unit'), word: c.querySelector('.callout__word'),
        hword: c.querySelector('.callout__hstate'),
        v: null, shown: '', zone: '', cls: '', pcls: '', x: NaN, y: NaN, d: '', mx: NaN, my: NaN, op: -1, dash: -1, markOn: null, mcls: '', flashT: 0,
      };
    });
    this.chips = new Map();
  }

  // W, H: this box's size; fw: the width of the area the hat is centred in. Under 700 px the callouts are
  // small; under 520 px (a phone) only the sensors that need attention keep one (the panel lists all eight).
  // ox, oy: this box's corner in the 3D picture's pixels (the stage gives every position in those)
  setSize(W, H, fw = W, ox = 0, oy = 0) {
    this.W = W; this.H = H;
    this.ox = ox; this.oy = oy;
    this.svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    this.small = fw < 700;
    this.compact = fw < 520;
    this.el.classList.toggle('is-small', this.small);
  }

  // one sensor; o: { ax, ay (the sensor), bx, by (the end past the ring), ex, ey (the echo), vis, behind,
  // ux, uy (the way out from the hat's centre on screen), zone, dist, ok, reveal, sel, hover, still, dt }
  callout(i, o) {
    const it = this.items[i];
    // from the picture's pixels to this box's
    o = { ...o, ax: o.ax - this.ox, ay: o.ay - this.oy, bx: o.bx - this.ox, by: o.by - this.oy, ex: o.ex - this.ox, ey: o.ey - this.oy };
    // the counter: rolls to the new distance; no echo shows "200+" (nothing within the 2 m range)
    let text, unit = 'cm';
    if (!o.ok) { text = '--'; it.v = null; }
    else if (o.dist == null) { text = '200+'; it.v = null; }
    else {
      if (it.v == null) it.v = 200;
      // a change of a few cm (the sensor's own jitter) shows at once, so the label and the panel agree; a step
      // of a moving obstacle (up to 25 cm) settles in about 0.1 s; a big jump (something new in the beam) rolls
      const gap = Math.abs(it.v - o.dist);
      if (o.still || gap <= 3) it.v = o.dist;
      else it.v = approach(it.v, o.dist, gap > 25 ? 10 : 30, o.dt);
      text = String(Math.round(it.v));
    }
    if (text !== it.shown) { it.num.textContent = text; it.shown = text; }
    if (unit !== it.unit.textContent) it.unit.textContent = unit;
    if (o.zone !== it.zone) {
      // a sensor that turns dangerous flashes once
      if (o.zone === 'danger' && it.zone && it.zone !== 'danger' && !o.still) it.flashT = 0.6;
      it.zone = o.zone;
      it.word.textContent = ZONE_WORD[o.zone] || '';
      it.hword.textContent = ZONE_WORD[o.zone] || '';
    }
    it.flashT = Math.max(0, it.flashT - o.dt);
    const cls = `callout is-${o.zone}${o.sel ? ' is-sel' : ''}${o.hover ? ' is-hover' : ''}${o.behind ? ' is-behind' : ''}${it.flashT > 0 ? ' is-flash' : ''}`;
    if (cls !== it.cls) { it.c.className = cls; it.cls = cls; }
    // the leader line takes the state's colour; the accent while it is pointed at or open
    const pcls = `hud__lead is-${o.sel || o.hover ? 'hot' : o.zone}`;
    if (pcls !== it.pcls) { it.path.setAttribute('class', pcls); it.pcls = pcls; }

    // compact (a phone): a calm sensor's callout steps aside unless it is pointed at or open
    const calm = o.zone === 'clear' || o.zone === 'far';
    const shown = o.vis && !(this.compact && calm && !o.sel && !o.hover);
    it.showK = o.still ? (shown ? 1 : 0) : approach(it.showK ?? (shown ? 1 : 0), shown ? 1 : 0, 9, o.dt);
    const op = Math.round(o.reveal * it.showK * 100) / 100;
    it.c.style.pointerEvents = op > 0.5 ? '' : 'none';
    if (op !== it.op) { it.c.style.opacity = String(op); it.path.style.opacity = String(op); it.mark.style.opacity = String(op); it.op = op; }
    if (op <= 0) return;

    // the label's side: right of the hat it grows right, left of it left, near the axis it is centred
    const side = Math.abs(o.ux) < 0.34 ? 0 : Math.sign(o.ux);
    const tx = o.bx + side * TAIL;
    const ty = o.by;
    const d = o.behind ? '' : `M${o.ax.toFixed(1)} ${o.ay.toFixed(1)}L${o.bx.toFixed(1)} ${o.by.toFixed(1)}L${tx.toFixed(1)} ${ty.toFixed(1)}`;
    if (d !== it.d) { it.path.setAttribute('d', d); it.d = d; }
    const dash = Math.round(o.reveal * 100) / 100;
    if (dash !== it.dash) { it.path.style.strokeDashoffset = String(1 - dash); it.dash = dash; }

    // the label box, kept inside the stage (its size is estimated, never measured)
    const w = this.small ? 84 : 148, h = this.small ? 36 : 42;   // the sizes styles.css gives .callout
    let x, y;
    if (side > 0) x = tx + 6;
    else if (side < 0) x = tx - 6 - w;
    else x = tx - w / 2;
    if (side === 0) y = o.uy < 0 ? ty - h - 6 : ty + 6;
    else y = ty - h / 2;
    // kept inside this box, which is the page's content column: a label may touch its edge, never cross it
    x = Math.min(this.W - w, Math.max(0, x));
    y = Math.min(this.H - h - 6, Math.max(6, y));
    if (!(Math.abs(x - it.x) <= 0.25 && Math.abs(y - it.y) <= 0.25)) {
      it.c.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      it.x = x; it.y = y;
    }
    // the echo mark: where the sound came back from
    const markOn = o.dist != null && o.ok && !o.behind;
    if (markOn !== it.markOn) { it.mark.style.display = markOn ? '' : 'none'; it.markOn = markOn; }
    if (markOn && !(Math.abs(o.ex - it.mx) <= 0.25 && Math.abs(o.ey - it.my) <= 0.25)) {
      it.mark.setAttribute('cx', o.ex.toFixed(1)); it.mark.setAttribute('cy', o.ey.toFixed(1));
      it.mx = o.ex; it.my = o.ey;
    }
    const mcls = `hud__mark is-${o.zone}`;
    if (mcls !== it.mcls) { it.mark.setAttribute('class', mcls); it.mcls = mcls; }
  }

  // a small chip (the ring distances, the alert distance)
  chip(key, x, y, text, cls, show) {
    x -= this.ox; y -= this.oy;
    let c = this.chips.get(key);
    if (!c) {
      const el = document.createElement('span');
      el.className = 'hud__chip';
      // the words in their own span inside the small card, as in a callout
      const t = document.createElement('span');
      el.append(t);
      this.el.append(el);
      c = { el, t, x: NaN, y: NaN, text: '', cls: '', show: true };
      this.chips.set(key, c);
    }
    if (show !== c.show) { c.el.hidden = !show; c.show = show; }
    if (!show) return;
    if (text !== c.text) { c.t.textContent = text; c.text = text; }
    if (cls !== c.cls) { c.el.className = 'hud__chip ' + cls; c.cls = cls; }
    const w = text.length * 7 + 12;
    x = Math.min(this.W - w / 2, Math.max(w / 2, x));
    y = Math.min(this.H - 12, Math.max(12, y));
    if (!(Math.abs(x - c.x) <= 0.25 && Math.abs(y - c.y) <= 0.25)) {
      c.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
      c.x = x; c.y = y;
    }
  }

  setOpacity(k) { this.el.style.opacity = String(k); }
  dispose() { this.el.remove(); }
}
