// "The two programs" section: the hat's Arduino sketch (smart_hat_8way.ino) and the MATLAB program
// (smart_hat_matlab.m) in one editor window: a tab for each, an outline of the program's sections (click one
// to jump to it; the one on screen is marked as the code scrolls), line numbers and colours, a Copy button,
// and two downloads: the Arduino folder (a .zip with arduino_secrets.h made from the form) and the MATLAB
// file (with the Hat IP from the panel at the top already written in).
//
// Both programs are put into the page when it is built (build.mjs reads arduino/smart_hat_8way/ and matlab/),
// so the page always shows the files on disk. The real arduino_secrets.h is never read or put in the page.
// The hotspot name and password typed here go only into the downloaded file: nothing is sent anywhere.

import { makeZip } from './zip.js';

/* global __SKETCH_INO__, __MATLAB_M__ */
export const SKETCH = typeof __SKETCH_INO__ === 'string' ? __SKETCH_INO__ : '';
export const MATLAB = typeof __MATLAB_M__ === 'string' ? __MATLAB_M__ : '';
const FOLDER = 'smart_hat_8way';   // the Arduino IDE wants a sketch inside a folder of the same name

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// ---------------------------------------------------------------- colours for the code
// C++ (Arduino): each match is, in this order, a comment, a string, a #-line (up to its comment), a number, a word
const C_WORDS = new Set(('if else for while do switch case default break continue return const static volatile '
  + 'unsigned signed long int short char bool void float double uint8_t uint16_t uint32_t int8_t int16_t int32_t '
  + 'size_t true false struct enum class sizeof nullptr HIGH LOW INPUT OUTPUT').split(' '));
const C_TOKEN = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*')|(^[ \t]*#(?:[^\n/]|\/(?!\/))*)|(\b0x[0-9a-fA-F]+\b|\b\d+(?:\.\d+)?[uUlLfF]*\b)|([A-Za-z_]\w*)/gm;
// MATLAB: a comment (% to the end of the line), a string ("..." always; '...' only where a value starts, since
// after a name or a bracket ' means "transpose"), a number, a word
const M_WORDS = new Set(('function end if elseif else for while break continue return try catch switch case '
  + 'otherwise true false').split(' '));
const M_TOKEN = /(%[^\n]*)|("(?:[^"\n]|"")*"|(?<![\w)\]}'.])'(?:[^'\n]|'')*')|(\b\d+(?:\.\d+)?(?:e-?\d+)?\b)|([A-Za-z_]\w*)/gm;

function highlight(src, token, words) {
  let out = '', last = 0, m;
  token.lastIndex = 0;
  while ((m = token.exec(src))) {
    const t = m[0];
    const k = token === C_TOKEN
      ? (m[1] ? 'c' : m[2] ? 's' : m[3] ? 'p' : m[4] ? 'n' : words.has(t) ? 'k' : '')
      : (m[1] ? (t.startsWith('%%') ? 'h' : 'c') : m[2] ? 's' : m[3] ? 'n' : words.has(t) ? 'k' : '');
    out += esc(src.slice(last, m.index)) + (k ? `<span class="tk-${k}">${esc(t)}</span>` : esc(t));
    last = token.lastIndex;
  }
  // each [ and ] gets a span of its own (drawn a little dimmer). The kit's guard (kit/system.js) marks any
  // piece of text with "[...]" in it as a forgotten placeholder such as "[Your name]"; in code that is an
  // array or a list (dist[i], [30 50 100]), and with the brackets in their own spans no piece of text holds both
  return (out + esc(src.slice(last))).replace(/[[\]]/g, '<span class="tk-b">$&</span>');
}

// the coloured code cut into lines, one <span class="ln"> each (styles.css draws the line numbers and lets a
// long line wrap under itself). A colour span that runs over the end of a line (a /* ... */ comment over
// several lines) is closed at the end of that line and opened again on the next.
function toLines(html) {
  const out = [];
  const open = [];
  for (const line of html.split('\n')) {
    let s = open.map((c) => `<span class="${c}">`).join('') + line;
    for (const m of line.matchAll(/<span class="([^"]+)">|<\/span>/g)) {
      if (m[1]) open.push(m[1]); else open.pop();
    }
    s += '</span>'.repeat(open.length);
    out.push(`<span class="ln">${s}</span>`);
  }
  return out.join('');
}

// ---------------------------------------------------------------- the outline: the program's own section titles
// "THE WI-FI SERVER  (only built when ...)" becomes "The Wi-Fi server"
const KEEP = { 'wi-fi': 'Wi-Fi', matlab: 'MATLAB', led: 'LED', ip: 'IP', api: 'API', json: 'JSON', usb: 'USB', hat: 'hat', "hat's": "hat's" };
function title(raw) {
  const t = raw.replace(/\s{2,}\(.*$/, '').replace(/\s*\(.*\)\s*$/, '').trim().toLowerCase();
  // a word keeps its spelling with a colon or comma after it too ("WI-FI:" becomes "Wi-Fi:")
  const words = t.split(/\s+/).map((w) => { const [, word, mark] = /^(.*?)([:,;.]*)$/.exec(w); return (KEEP[word] || word) + mark; });
  const s = words.join(' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function outlineOf(text, kind) {
  const items = [];
  text.replace(/\n$/, '').split('\n').forEach((line, i) => {
    let m;
    if (kind === 'ino') {
      if (i === 0) items.push({ line: 0, num: '', name: 'What the hat does' });
      else if ((m = /^\/\/ (\d+)\. (.+?)\s*$/.exec(line))) items.push({ line: i, num: m[1], name: title(m[2]) });
      else if ((m = /^\/\/ --- (.+?) -{3,}\s*$/.exec(line))) items.push({ line: i, num: '', name: m[1].replace(/\s*\(.*$/, '').trim(), sub: true });
    } else if ((m = /^%% (.+?)\s*$/.exec(line))) {
      const n = /^(\d+)\. (.+)$/.exec(m[1]);
      if (n) items.push({ line: i, num: n[1], name: title(n[2]) });
      else items.push({ line: i, num: '', name: 'What this program does' });
    }
  });
  return items;
}

// ---------------------------------------------------------------- the two files
const FILES = {
  ino: {
    text: SKETCH, name: `${FOLDER}.ino`, kind: 'C++ for Arduino', token: C_TOKEN, words: C_WORDS,
  },
  m: {
    text: MATLAB, name: 'smart_hat_matlab.m', kind: 'MATLAB', token: M_TOKEN, words: M_WORDS,
  },
};
for (const f of Object.values(FILES)) {
  f.shown = f.text.replace(/\n$/, '');           // the file ends with a newline: no empty last line
  f.lines = f.shown.split('\n').length;
  f.outline = outlineOf(f.text, f === FILES.ino ? 'ino' : 'm');
  f.html = null;                                 // coloured on first use
}

// ---------------------------------------------------------------- arduino_secrets.h, made from the form
// (a backslash or a quote in a name or password is written the way C needs it inside "...")
const cString = (s) => String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
export function secretsText(name, pass) {
  return [
    '// arduino_secrets.h - the phone hotspot the hat joins (made by the Smart Hat page).',
    '// The hotspot must be 2.4 GHz: the UNO R4 WiFi cannot join a 5 GHz network.',
    '// This file holds the password: keep it out of copies you share.',
    `#define SECRET_SSID "${name ? cString(name) : 'CHANGE_ME'}"`,
    `#define SECRET_PASS "${pass ? cString(pass) : 'CHANGE_ME'}"`,
    '',
  ].join('\n');
}

// the MATLAB file with the hat's address from the panel's Hat IP field (if one is typed and looks right)
export function matlabWithIp(ip) {
  const host = String(ip || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  if (!/^[\w.-]+(:\d{1,5})?$/.test(host)) return { text: MATLAB, set: false };
  return { text: MATLAB.replace(/^(HAT_IP\s*=\s*)'[^']*'/m, (_, a) => `${a}'${host}'`), set: true };
}

function save(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: fileName });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // older browsers, or no clipboard permission: copy through a hidden text box
    const t = Object.assign(document.createElement('textarea'), { value: text });
    t.setAttribute('readonly', '');
    t.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.append(t);
    t.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* not allowed */ }
    t.remove();
    return ok;
  }
}

// ---------------------------------------------------------------- the section
function init() {
  const code = document.getElementById('code-text');
  if (!code) return;
  const body = document.getElementById('code-panel');
  const lineBar = document.getElementById('code-lines');   // the status line under the code
  const outline = document.getElementById('code-outline');
  const meta = document.getElementById('code-meta');
  const tabs = [...document.querySelectorAll('.code__tab')];
  const status = document.getElementById('sketch-status');
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  let current = null;
  let marks = [];          // the outline's buttons with the line each one starts at

  function show(key) {
    if (current === key) return;
    current = key;
    const f = FILES[key];
    if (!f.html) f.html = toLines(highlight(f.shown, f.token, f.words));
    code.innerHTML = f.html;
    code.dataset.file = key;
    meta.textContent = `${f.lines} lines, ${f.kind}`;
    for (const t of tabs) {
      const on = t.dataset.file === key;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      if (on) body.setAttribute('aria-labelledby', t.id);
    }
    outline.innerHTML = f.outline.map((o, k) => `<li${o.sub ? ' class="is-sub"' : ''}><button type="button" data-k="${k}">`
      + `${o.num ? `<span class="code__num">${o.num}</span>` : ''}<span>${esc(o.name)}</span></button></li>`).join('');
    const lines = code.children;
    marks = f.outline.map((o, k) => ({ btn: outline.querySelector(`[data-k="${k}"]`), el: lines[o.line] }));
    body.scrollTop = 0;
    spy();
    fitAll();
  }

  // No line may be cut through the middle by the bottom edge of a scroll box while it is at rest; what does not
  // fit scrolls into view. Measured again when the window changes size and once the fonts have loaded.
  // Where a row sits, from the top of its box, in exact (sub-pixel) numbers.
  const topIn = (box, el) => el.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientTop + box.scrollTop;

  // The list of sections: the box ends where the first row that does not fit begins, so that row is hidden
  // whole (the box's bottom padding would otherwise show its top half).
  function fitList(box, rows) {
    box.style.height = '';
    box.style.bottom = '';
    if (!box.clientHeight || box.scrollHeight <= box.clientHeight + 1) return;
    const room = box.clientHeight - (parseFloat(getComputedStyle(box).paddingBottom) || 0);
    for (const r of rows) {
      const t = topIn(box, r);
      if (t + r.getBoundingClientRect().height > room) {
        box.style.bottom = 'auto';
        box.style.height = `${Math.floor(t)}px`;
        return;
      }
    }
  }

  // The code: its box ends under the last whole program line that fits (a long line that wraps onto several
  // screen lines counts as one), and the status line under it takes whatever room is left, so no line is
  // ever shown in part while the code is at rest.
  function fitCode() {
    body.style.height = '';
    body.style.bottom = '';
    lineBar.style.top = '';
    lineBar.style.height = '';
    if (!body.clientHeight || body.scrollHeight <= body.clientHeight + 1) return;
    const room = body.clientHeight;
    let end = 0;
    for (const r of code.children) {
      const b = topIn(body, r) + r.getBoundingClientRect().height;
      if (b > room + 0.01) break;
      end = b;
    }
    if (!end) return;
    body.style.bottom = 'auto';
    body.style.height = `${end}px`;
    lineBar.style.top = `${end}px`;
    lineBar.style.height = 'auto';
  }

  // the status line: which program lines are on screen now, of how many
  function where() {
    const rows = code.children, top = body.scrollTop, bottom = top + body.clientHeight;
    let a = 0, b = 0;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i], end = r.offsetTop + r.offsetHeight;
      if (!a && end > top + 1) a = i + 1;
      if (end <= bottom + 1) b = i + 1;
      else if (a) break;
    }
    lineBar.textContent = rows.length ? `Lines ${a || 1} to ${Math.max(a, b)} of ${rows.length}` : '';
  }
  function fitAll() {
    fitList(outline.parentElement, outline.children);
    fitCode();
    where();
  }
  new ResizeObserver(() => fitAll()).observe(body.parentElement);
  document.fonts?.ready.then(fitAll);
  document.fonts?.addEventListener?.('loadingdone', fitAll);   // a font that starts loading later changes the line wraps too

  // the outline: a click scrolls the code to that section; scrolling marks the section on screen
  outline.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-k]');
    if (!b) return;
    const m = marks[+b.dataset.k];
    body.scrollTo({ top: m.el.offsetTop - 8, behavior: reduced() ? 'auto' : 'smooth' });
  });
  let spyQueued = false;
  function spy() {
    spyQueued = false;
    where();
    const y = body.scrollTop + 24;
    let on = 0;
    marks.forEach((m, k) => { if (m.el.offsetTop <= y) on = k; });
    marks.forEach((m, k) => { if (k === on) m.btn.setAttribute('aria-current', 'true'); else m.btn.removeAttribute('aria-current'); });
    // the outline keeps the marked section in its own view
    const ob = marks[on]?.btn?.parentElement;
    const box = outline.parentElement;
    if (ob && (ob.offsetTop < box.scrollTop || ob.offsetTop + ob.offsetHeight > box.scrollTop + box.clientHeight)) {
      box.scrollTop = ob.offsetTop - box.clientHeight / 2;
    }
  }
  body.addEventListener('scroll', () => { if (!spyQueued) { spyQueued = true; requestAnimationFrame(spy); } }, { passive: true });

  // the tabs: a click, or the arrow keys when a tab has focus (the usual tab list keys)
  for (const t of tabs) t.addEventListener('click', () => show(t.dataset.file));
  document.querySelector('.code__tabs').addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const i = tabs.indexOf(document.activeElement);
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    tabs[next].focus();
    show(tabs[next].dataset.file);
  });

  // copy: the button says it worked (or not) for 2 s; a screen reader hears it through the status line
  const copyBtn = document.getElementById('code-copy');
  const copyLabel = copyBtn.querySelector('.btn__label');
  let copyTimer = 0;
  copyBtn.addEventListener('click', async () => {
    const f = FILES[current];
    const ok = await copyText(f.text);
    copyLabel.textContent = ok ? 'Copied' : 'Select the code and press Ctrl+C';
    status.textContent = ok ? `${f.name} is copied.` : 'The browser blocked copying.';
    clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { copyLabel.textContent = 'Copy the code'; }, 2000);
  });

  // download the Arduino folder: one .zip with the folder the Arduino IDE expects
  document.getElementById('sketch-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const name = document.getElementById('hs-name').value.trim();
    const pass = document.getElementById('hs-pass').value;
    save(makeZip([
      { name: `${FOLDER}/${FOLDER}.ino`, text: SKETCH },
      { name: `${FOLDER}/arduino_secrets.h`, text: secretsText(name, pass) },
    ]), `${FOLDER}.zip`);
    status.textContent = name && pass
      ? `${FOLDER}.zip is downloading, with the hotspot set. Unzip it and open ${FOLDER}.ino.`
      : `${FOLDER}.zip is downloading. Set the hotspot in arduino_secrets.h before you upload.`;
  });

  // download the MATLAB file, with the Hat IP from the panel when one is typed there
  document.getElementById('dl-matlab').addEventListener('click', () => {
    const { text, set } = matlabWithIp(document.getElementById('hat-ip')?.value);
    save(new Blob([text], { type: 'text/plain;charset=utf-8' }), FILES.m.name);
    // it starts on the USB cable; HAT_IP is only used with CONNECTION = "wifi"
    status.textContent = set
      ? `${FILES.m.name} is downloading. Press Run for the USB cable; for Wi-Fi, set CONNECTION = "wifi" (HAT_IP is set).`
      : `${FILES.m.name} is downloading. Press Run for the USB cable; for Wi-Fi, set CONNECTION = "wifi" and HAT_IP.`;
  });

  show('ino');
}

init();
