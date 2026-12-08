// Words on the stage (distances, ring sizes, the alert ring): live HTML text
// placed over the picture, so they stay sharp and a screen reader can skip them.

export class LabelLayer {
  constructor(host) {
    this.el = document.createElement('div');
    this.el.className = 'stage__labels';
    this.el.setAttribute('aria-hidden', 'true');
    host.append(this.el);
    this.items = new Map();
    this.W = 0;
    this.H = 0;
    this.small = false;
  }

  // the stage's size, given by its owner on every resize (never read here, so a frame forces no layout)
  setSize(W, H) {
    this.W = W; this.H = H;
    // a stage under 340px wide (a 320px phone) has smaller labels, and its owner leaves out the ring labels
    const small = W > 0 && W < SMALL_W;
    if (small !== this.small) {
      this.small = small;
      this.el.classList.toggle('is-small', small);
      for (const it of this.items.values()) it.text = null; // measure every label again at the new size
    }
  }

  // key: a stable name; x, y: px in the stage; text; cls: extra class names.
  // ax, ay (-1 to 1): which side of the point the label sits on. 0, 0 centres it on the point;
  // -1, 0 puts it wholly to the left; 0, -1 wholly above (see outward() below).
  put(key, x, y, text, cls = '', ax = 0, ay = 0) {
    let it = this.items.get(key);
    if (!it) {
      // a chip (the dark box) round the words, so they read as part of the picture
      const span = document.createElement('span');
      span.className = 'stage__label';
      const words = document.createElement('span');
      span.append(words);
      this.el.append(span);
      it = { span, words, x: NaN, y: NaN, text: null, cls: null, shown: true, w: 0 };
      this.items.set(key, it);
    }
    // a label's width from its length: 13px JetBrains Mono is 7.8px a character, plus 12px of padding
    // (small: 11px is 6.6px a character, plus 10px)
    if (it.text !== text) {
      it.words.textContent = text; it.text = text;
      it.w = this.small ? text.length * 6.6 + 10 : text.length * 7.8 + 12;
    }
    // move the label's centre to the side it sits on (half its width, half its height)
    x += ax * it.w / 2;
    y += ay * (this.small ? CHIP_H_SMALL : CHIP_H) / 2;
    // keep the whole label inside the stage
    const half = it.w / 2 + 4;
    const { W, H } = this;
    if (W > 2 * half) x = Math.min(W - half, Math.max(half, x));
    y = Math.min(H - 14, Math.max(14, y));
    if (it.cls !== cls) { it.span.className = 'stage__label ' + cls; it.cls = cls; }
    if (!(Math.abs(it.x - x) <= 0.25 && Math.abs(it.y - y) <= 0.25)) { // NaN at first: always placed
      it.span.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
      it.x = x; it.y = y;
    }
    if (!it.shown) { it.span.hidden = false; it.shown = true; }
  }

  hide(key) {
    const it = this.items.get(key);
    if (it && it.shown) { it.span.hidden = true; it.shown = false; }
  }
}

// A label's chip is 19px tall: 13px text and 3px of padding above and below (small: 11px and 2px, 15px).
const CHIP_H = 19;
const CHIP_H_SMALL = 15;
const SMALL_W = 340;

// The side a distance label sits on: away from the hat's centre (cx, cy), so a label left of the
// hat grows to the left and the front one grows upwards. When an object is close, the labels of
// neighbouring sensors are close together near the hat; this keeps them from covering each other.
export function outward(x, y, cx, cy) {
  const vx = x - cx, vy = y - cy;
  const m = Math.max(Math.abs(vx), Math.abs(vy));
  return m < 1 ? [0, 0] : [vx / m, vy / m];
}
