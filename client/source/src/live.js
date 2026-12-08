// The link to the real hat: the page asks GET /data again and again and
// sends the commands. The hat answers JSON with "Access-Control-Allow-Origin: *",
// so a page opened from file:// may read it.

import { readHatJson, HAT } from './hat-model.js';

const ASK_TIMEOUT_MS = 1500;   // a hat that does not answer in 1.5 s counts as one failure
const GAP_AFTER_ANSWER_MS = 160; // wait this long after an answer before asking again (about 5 answers a second)
const RETRY_MS = 1000;         // after a failure, try again in 1 s
const FAILS_FOR_HELP = 3;      // after 3 failures in a row, show the help line
const SETTINGS_WAIT_MS = 150;  // the slider sends its value 150 ms after the last move

// "192.168.43.17", "http://192.168.43.17/", "hat.local:80" -> "http://192.168.43.17"
export function cleanAddress(text) {
  let t = String(text || '').trim();
  if (!t) return '';
  if (!/^https?:\/\//i.test(t)) t = 'http://' + t;
  try {
    const u = new URL(t);
    return `${u.protocol}//${u.host}`;
  } catch {
    return '';
  }
}

export class LiveHat {
  constructor({ onState, onStatus }) {
    this.onState = onState;     // (state, rawJson) for every answer
    this.onStatus = onStatus;   // ({ link, latency, fails, error })
    this.base = '';
    this.running = false;
    this.fails = 0;
    this.latency = null;
    this.timer = 0;
    this.settingsTimer = 0;
    this.link = 'off';
  }

  start(base) {
    this.stop();
    this.base = base;
    this.running = true;
    this.fails = 0;
    this.latency = null;
    this.setLink('connecting');
    this.ask();
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer);
    clearTimeout(this.settingsTimer);
    this.setLink('off');
  }

  setLink(link, error) {
    this.link = link;
    this.onStatus({ link, latency: this.latency, fails: this.fails, error });
  }

  async get(path) {
    const t0 = performance.now();
    const res = await fetch(this.base + path, {
      cache: 'no-store',
      mode: 'cors',
      // No targetAddressSpace option here: it is for https pages, and Chrome blocks the request when
      // the hat's address is not in the space it names. A page opened from a file does not need it.
      signal: AbortSignal.timeout ? AbortSignal.timeout(ASK_TIMEOUT_MS) : undefined,
    });
    if (!res.ok) throw new Error(`The hat answered ${res.status}`);
    const json = await res.json();
    const ms = performance.now() - t0;
    // smooth the latency so the number does not jump every answer
    this.latency = this.latency == null ? ms : this.latency * 0.8 + ms * 0.2;
    return json;
  }

  async ask() {
    if (!this.running) return;
    const base = this.base;
    try {
      const json = await this.get('/data');
      if (!this.running || base !== this.base) return;
      this.fails = 0;
      this.onState(readHatJson(json), json);
      this.setLink('live');
      this.timer = setTimeout(() => this.ask(), GAP_AFTER_ANSWER_MS);
    } catch (err) {
      if (!this.running || base !== this.base) return;
      this.fails++;
      this.setLink(this.fails === 1 && this.link === 'connecting' ? 'connecting' : 'reconnecting', err);
      this.timer = setTimeout(() => this.ask(), RETRY_MS);
    }
  }

  // A command answers with the full state, so the page updates at once.
  async send(path) {
    if (!this.running) return null;
    try {
      const json = await this.get(path);
      const state = readHatJson(json);
      this.onState(state, json);
      return state;
    } catch {
      return null;
    }
  }

  test(n) { return this.send(`/test?m=${n}`); }
  testAll() { return this.send('/test?m=all'); }
  pause(on) { return this.send(`/pause?on=${on ? 1 : 0}`); }
  setAlert(cm) {
    clearTimeout(this.settingsTimer);
    const v = Math.max(HAT.ALERT_MIN, Math.min(HAT.ALERT_MAX, Math.round(cm)));
    this.settingsTimer = setTimeout(() => this.send(`/settings?alert=${v}`), SETTINGS_WAIT_MS);
  }
}

export const LIVE = { FAILS_FOR_HELP };
