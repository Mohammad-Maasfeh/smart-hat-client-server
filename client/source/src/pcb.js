// "PCB design (concept)": the shield we plan for the hat, after the "Future plan". It is a design concept, not
// yet manufactured or tested, and the section says so. Nothing here talks to the hat.
//
// The 3D board is a 1.5 MB file, so nothing of it is loaded or built until the section comes within about a
// screen of the view (pcb-scene.js runs only then). Until it is ready, and wherever it cannot run (some computers
// have no WebGL), a picture of the board stands in its place.
//
// The board's file comes in one of two ways:
//   - on the published page it is fetched (web/board.glb.gz);
//   - opened from the disk (file://) a browser refuses to fetch a file, but it still runs a plain script. So the
//     same bytes also sit, as text, in web/board.glb.js, and the page adds a <script src> for it.
// Both files are made by pcb/scripts/web_assets.py. Neither way needs the internet or a server on the laptop.

// where the files are: on the published page in pcb/ beside it (the Pages workflow copies them there); in the
// repository, opening client/index.html from the disk, in ../pcb/exports/
const FROM_DISK = location.protocol === 'file:';
const BASE = FROM_DISK ? '../pcb/exports/' : 'pcb/';
const MODEL = 'web/board.glb.gz';
const MODEL_SCRIPT = 'web/board.glb.js';
const SIZE = FROM_DISK ? '' : ' (1.5 MB)';   // the download's size; from the disk nothing is downloaded
// the line under the 3D board once it is ready: how to turn, zoom and reset it (by touch or with a mouse)
const HOW = matchMedia('(pointer: coarse)').matches
  ? 'Drag to turn the board, pinch to zoom, double-tap to reset.'
  : 'Drag to turn the board, scroll to zoom, double-click to reset.';
const READY = `${HOW} Sensor plugs S1 to S8 and motor plugs M1 to M8 run round the edge in hat order; the UNO R4 plugs in underneath.`;

// the board's file as bytes, fetched (the published page)
async function fetchModel() {
  const res = await fetch(BASE + MODEL);
  if (!res.ok) throw new Error(`${MODEL}: HTTP ${res.status}`);
  return res.arrayBuffer();
}
// the same bytes from the script (opened from the disk): the script puts them in window.SMART_HAT_BOARD as base64
// text, and atob turns that back into bytes
function scriptModel() {
  return new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = BASE + MODEL_SCRIPT;
    s.onload = () => {
      s.remove();
      const text = window.SMART_HAT_BOARD;
      delete window.SMART_HAT_BOARD;        // 1.9 MB of text, not needed again
      if (text) ok(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer);
      else fail(new Error(`${MODEL_SCRIPT}: no board in it`));
    };
    s.onerror = () => fail(Object.assign(new Error(`${MODEL_SCRIPT}: not found`), { missing: true }));
    document.head.append(s);
  });
}

const section = document.getElementById('pcb');
if (section) init();

function init() {
  for (const a of section.querySelectorAll('[data-pcb-href]')) a.href = BASE + a.dataset.pcbHref;
  for (const img of section.querySelectorAll('[data-pcb-src]')) img.src = BASE + img.dataset.pcbSrc;

  const stage = section.querySelector('.pcb__stage');
  const canvas = section.querySelector('.pcb__gl');
  const bar = section.querySelector('.pcb__bar');
  const ctl = section.querySelector('.pcbv');
  const thumb = section.querySelector('.pcbv__thumb');
  const btns = [...section.querySelectorAll('.pcbv__btn')];
  const reducedQ = matchMedia('(prefers-reduced-motion: reduce)');
  const say = (t) => { bar.textContent = t; };
  // the picture stays, with a line on why
  const still = (why, err) => {
    if (err) console.warn('Smart Hat: the 3D board cannot be shown here; showing its picture.', err);
    section.classList.add('is-still');
    say(why);
  };

  if (!('DecompressionStream' in window)) { still('A picture of the board: this browser cannot unpack the 3D file.'); return; }
  say(`The 3D board${SIZE} loads when you scroll here.`);

  // the view buttons: one control, its thumb slides to the chosen view (as the hat's views at the top)
  function placeThumb() {
    const b = btns.find((x) => x.getAttribute('aria-pressed') === 'true');
    if (!b) return;
    thumb.style.setProperty('--tx', `${b.offsetLeft}px`);
    thumb.style.setProperty('--tw', `${b.offsetWidth}px`);
  }

  let started = false;
  const near = new IntersectionObserver((list) => {
    if (started || !list[list.length - 1].isIntersecting) return;
    started = true;
    near.disconnect();
    say(`Loading the 3D board${SIZE}…`);
    // a double-click on the board goes back to the first view: its button is then the pressed one
    const press = (b) => { for (const x of btns) x.setAttribute('aria-pressed', String(x === b)); placeThumb(); };
    const onReset = () => press(btns.find((x) => x.dataset.pcbView === 'iso'));
    import('./pcb-scene.js')
      .then((m) => m.createPcbScene({ stage, canvas, load: FROM_DISK ? scriptModel : fetchModel, reducedQ, onReset }))
      .then((scene) => {
        if (!scene) { still('A picture of the board: this computer cannot draw 3D (no WebGL).'); return; }
        section.classList.add('is-3d');
        ctl.hidden = false;
        placeThumb();
        new ResizeObserver(placeThumb).observe(ctl);
        for (const b of btns) {
          b.addEventListener('click', () => {
            press(b);
            scene.setView(b.dataset.pcbView);
          });
        }
        say(READY);
      })
      .catch((err) => still(err.missing
        ? 'The 3D board was not found: keep the pcb folder beside the client folder.'   // (index.html was copied alone)
        : 'A picture of the board: the 3D view could not start here.', err));
  }, { rootMargin: '100% 0px' });
  near.observe(section);
}
