// Simulation: a virtual hat that runs the same rules as smart_hat_8way.ino,
// reading a small 2D world through each sensor's 30 degree cone.
// World: x to the wearer's right, y forward, in cm, the head at (0, 0).

import { SENSORS, HAT, strengthFor, inPulseSlot, PULSE_TOTAL_MS } from './hat-model.js';

const HAT_RADIUS_CM = 14;        // the sensors sit 14 cm from the centre of the head
const RAY_OFFSETS = [-12, -6, 0, 6, 12].map((d) => (d * Math.PI) / 180);
const MAX_INCIDENCE = (52 * Math.PI) / 180; // a wall hit more slanted than this sends no echo back

const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const lerp = (a, b, t) => a + (b - a) * t;
const seg = (t, t0, t1) => ease((t - t0) / (t1 - t0));

function gaussian() {
  return (Math.random() + Math.random() + Math.random() - 1.5) * 1.4;
}

// ---------------------------------------------------------------------------
// The world: what is around the wearer at time t (seconds).
// ---------------------------------------------------------------------------
function ambientObjects(t) {
  const objs = [];
  // A wall straight ahead, slowly getting closer, then the wearer turns away.
  const w = t % 36;
  if (w < 27) {
    let y;
    if (w < 22) y = lerp(300, 59, seg(w, 0, 22));
    else if (w < 25) y = 59;
    else y = lerp(59, 420, seg(w, 25, 27));
    objs.push({ kind: 'wall', y });
  }
  // A person walking past on the left, from behind to in front.
  const p = (t + 7) % 13;
  if (p < 4.4) objs.push({ kind: 'circle', x: -112, y: lerp(-275, 275, p / 4.4), r: 20 });
  // A chair behind, to the right.
  objs.push({ kind: 'circle', x: 70, y: -70, r: 20 });
  return objs;
}

export const DEMO_LENGTH_S = 30;

export const DEMO_LINES = [
  [0.0, 'The hat starts: M1 to M8 buzz once, in order.'],
  [2.6, 'All clear: no echo within 2 m on any of the 8 sensors.'],
  [6.0, 'A wall ahead, 2.5 m away. S1, at the forehead, sees it first.'],
  [9.6, 'The wall is inside 100 cm: M1 buzzes, stronger as it gets closer.'],
  [12.4, 'About 40 cm: danger. S2 and S8 catch the wall at an angle.'],
  [15.0, 'The wearer turns away and the front clears.'],
  [16.2, 'Someone walks past on the left: S6, then S7, then S8.'],
  [21.6, 'The wearer steps back toward a chair: S4 and motor M4.'],
  [24.8, '20 cm from the chair: M4 at full strength.'],
  [27.2, 'Clear again. Every motor is silent.'],
];

function demoObjects(t) {
  const objs = [];
  if (t >= 6 && t < 17) {
    let y;
    if (t < 13) y = lerp(270, 54, seg(t, 6, 13));
    else if (t < 15) y = 54;
    else y = lerp(54, 420, seg(t, 15, 17));
    objs.push({ kind: 'wall', y });
  }
  if (t >= 16.2 && t < 21.6) {
    objs.push({ kind: 'circle', x: -104, y: lerp(-270, 270, (t - 16.2) / 5.4), r: 20 });
  }
  if (t >= 21.4 && t < 28.5) {
    // the chair sits at the back right; its distance from the head shrinks, then grows
    let d;
    if (t < 25) d = lerp(175, 52, seg(t, 21.4, 25));
    else if (t < 27) d = 52;
    else d = lerp(52, 300, seg(t, 27, 28.5));
    const a = (135 * Math.PI) / 180;
    objs.push({ kind: 'circle', x: Math.sin(a) * d, y: Math.cos(a) * d, r: 18 });
  }
  return objs;
}

export class SimWorld {
  constructor() {
    this.start = performance.now();
    this.demoStart = null;   // page time when the demo started
    this.hold = null;        // frozen world time, for a still
  }
  startDemo(now, at = 0) {
    this.demoStart = now - at * 1000;
  }
  stopDemo() {
    this.demoStart = null;
  }
  // { demo: bool, t: seconds }
  clock(now) {
    if (this.demoStart != null) {
      const t = this.hold ?? (now - this.demoStart) / 1000;
      if (t >= DEMO_LENGTH_S && this.hold == null) {
        this.demoStart = null;
        return { demo: false, t: (now - this.start) / 1000, ended: true };
      }
      return { demo: true, t };
    }
    return { demo: false, t: this.hold ?? (now - this.start) / 1000 };
  }
  objects(now) {
    const c = this.clock(now);
    return c.demo ? demoObjects(c.t) : ambientObjects(c.t);
  }
  // Distance in cm that sensor i would measure now, or null for no echo.
  measure(i, now) {
    const a = (SENSORS[i].angle * Math.PI) / 180;
    const ox = Math.sin(a) * HAT_RADIUS_CM;
    const oy = Math.cos(a) * HAT_RADIUS_CM;
    let best = Infinity;
    for (const obj of this.objects(now)) {
      for (const off of RAY_OFFSETS) {
        const ux = Math.sin(a + off);
        const uy = Math.cos(a + off);
        let t = Infinity;
        if (obj.kind === 'wall') {
          if (uy > 0.05 && Math.acos(uy) < MAX_INCIDENCE) t = (obj.y - oy) / uy;
        } else {
          const cx = obj.x - ox;
          const cy = obj.y - oy;
          const b = cx * ux + cy * uy;
          const h = cx * cx + cy * cy - b * b;
          if (b > 0 && h < obj.r * obj.r) t = b - Math.sqrt(obj.r * obj.r - h);
        }
        if (t > 0 && t < best) best = t;
      }
    }
    if (!(best <= HAT.MAX_RANGE)) return null;
    if (this.hold == null && Math.random() < 0.025) return null; // a lost echo now and then, as in real life (never in a held still)
    return Math.max(2, Math.round(best + gaussian()));
  }
}

// ---------------------------------------------------------------------------
// The virtual hat: the same loop as the sketch, one sensor every 20 ms.
// ---------------------------------------------------------------------------
export class VirtualHat {
  constructor(world) {
    this.world = world;
    this.alert = HAT.ALERT_DEFAULT;
    this.paused = false;
    this.dist = Array(8).fill(null);
    this.miss = Array(8).fill(HAT.MISSES_BEFORE_CLEAR);
    this.testStart = Array(8).fill(-1e9);
    this.replayStart = -1e9;
    this.next = 0;
    this.lastTrig = null;
    this.sweepStart = 0;
    this.loop = 160;
    this.born = performance.now();
    this.gap = HAT.SENSOR_GAP_MS;
  }

  readSensor(i, now) {
    const cm = this.world.measure(i, now);
    if (cm != null && cm >= 2) {
      this.dist[i] = cm;
      this.miss[i] = 0;
    } else {
      this.miss[i] = Math.min(255, this.miss[i] + 1);
      if (this.miss[i] >= HAT.MISSES_BEFORE_CLEAR) this.dist[i] = null;
    }
  }

  // Run the hat up to `now`. Returns true when a full round of 8 finished.
  advance(now) {
    if (this.lastTrig == null) {
      this.lastTrig = now;
      this.sweepStart = now;
      for (let i = 0; i < 8; i++) this.readSensor(i, now);
      return true;
    }
    let swept = false;
    let guard = 0;
    while (now - this.lastTrig >= this.gap && guard++ < 64) {
      this.lastTrig += this.gap;
      this.readSensor(this.next, this.lastTrig);
      this.next = (this.next + 1) % 8;
      if (this.next === 0) {
        this.loop = Math.round(this.lastTrig - this.sweepStart);
        this.sweepStart = this.lastTrig;
        swept = true;
      }
      // the real loop is sometimes a little late (the network got a turn)
      this.gap = HAT.SENSOR_GAP_MS + (Math.random() < 0.12 ? Math.random() * 5 : 0);
    }
    if (guard >= 64) this.lastTrig = now; // the tab was asleep: catch up at once
    return swept;
  }

  testActive(i, now) {
    return now - this.testStart[i] < HAT.TEST_MS || inPulseSlot(i, now - this.replayStart);
  }

  snapshot(now) {
    const motor = [];
    const strength = [];
    for (let i = 0; i < 8; i++) {
      if (this.testActive(i, now)) { motor.push(2); strength.push(100); }
      else if (this.paused) { motor.push(0); strength.push(0); }
      else {
        const s = strengthFor(this.dist[i], this.alert);
        motor.push(s > 0 ? 1 : 0);
        strength.push(s);
      }
    }
    return {
      dist: this.dist.slice(),
      ok: Array(8).fill(true),
      motor,
      strength,
      alert: this.alert,
      paused: this.paused,
      uptime: Math.floor((now - this.born) / 1000),
      loop: this.loop,
    };
  }

  // The same commands the real hat answers.
  command(path, params, now) {
    if (path === '/test') {
      if (params.m === 'all') this.replayStart = now;
      else this.testStart[(params.m | 0) - 1] = now;
    } else if (path === '/settings') {
      this.alert = Math.max(HAT.ALERT_MIN, Math.min(HAT.ALERT_MAX, params.alert | 0));
    } else if (path === '/pause') {
      this.paused = params.on === '1' || params.on === 1 || params.on === true;
    }
    return this.snapshot(now);
  }

  startReplay(now) {
    this.replayStart = now;
  }
}

export { PULSE_TOTAL_MS };
