// What every beam and motor should look like at this moment, from the hat's
// latest answer. Both pictures (3D and the flat fallback) draw from this.
// Values move toward their targets on critically damped springs: they settle
// without overshoot, so a beam never bounces past the real distance.

import { HAT, zoneOf, inPulseSlot, PULSE_TOTAL_MS } from './hat-model.js';

export const R_VIS = 52;          // the sensors sit 52 units from the centre of the 3D hat (1 unit = 1 cm of distance)
export const COLOURS = {
  calm: '#dfe6ea',                // far or clear: cool mist
  near: '#f2b33d',                // inside the alert distance: amber
  danger: '#ff5a47',              // inside half of it: red-orange
  fault: '#6f6f6f',               // sensor not answering
  accent: '#a08672',              // the page's one accent: tests, selection, the alert ring
};
const HALF_DEG = { clear: 15, far: 15, near: 11, danger: 8, fault: 15 };
const deg = (d) => (d * Math.PI) / 180;

// one critically damped spring step
function spring(s, target, k, dt) {
  const c = 2 * Math.sqrt(k);
  const a = k * (target - s.x) - c * s.v;
  s.v += a * dt;
  s.x += s.v * dt;
}

export class BeamModel {
  constructor() {
    this.state = null;
    this.still = false;        // reduced motion or the pause button: nothing breathes or travels
    this.beams = Array.from({ length: 8 }, (_, i) => ({
      len: { x: HAT.MAX_RANGE, v: 0 },
      half: { x: deg(15), v: 0 },
      noEcho: { x: 1, v: 0 },
      ripple: { x: 0, v: 0 },
      col: [0.87, 0.9, 0.92],
      phase: 0,
      rate: 1,
      breathPhase: i * 0.77,
      zone: 'clear',
      dist: null,
      ok: true,
      echo: 0,
      reveal: 1,
    }));
    this.motors = Array.from({ length: 8 }, () => ({ level: 0, kind: 'off', ringClock: 0 }));
    this.testStart = Array(8).fill(-1e9);
    this.pulseStart = -1e9;
    this.alert = HAT.ALERT_DEFAULT;
    this.alertPreview = null;  // the slider's value while it is dragged
  }

  setState(s) {
    this.state = s;
    if (this.alertPreview == null) this.alert = s.alert;
  }

  testMotor(i, now) { this.testStart[i] = now; }
  pulseAll(now) { this.pulseStart = now; }

  alertCm() { return this.alertPreview ?? this.alert; }

  // now: ms (performance.now), dt: s
  step(now, dt, time) {
    const s = this.state;
    const alert = this.alertCm();
    for (let i = 0; i < 8; i++) {
      const b = this.beams[i];
      const dist = s ? s.dist[i] : null;
      const ok = s ? s.ok[i] : true;
      const zone = zoneOf(dist, alert, ok);
      b.zone = zone; b.dist = dist; b.ok = ok;
      const tLen = dist == null ? HAT.MAX_RANGE : Math.min(dist, HAT.MAX_RANGE);
      const tHalf = deg(HALF_DEG[zone]);
      const tNo = dist == null ? 1 : 0;
      const tRip = zone === 'near' || zone === 'danger' ? 1 : 0;
      if (this.still) {
        b.len.x = tLen; b.half.x = tHalf; b.noEcho.x = tNo; b.ripple.x = tRip;
        b.len.v = b.half.v = b.noEcho.v = b.ripple.v = 0;
      } else {
        spring(b.len, tLen, 90, dt);
        spring(b.half, tHalf, 60, dt);
        spring(b.noEcho, tNo, 40, dt);
        spring(b.ripple, tRip, 30, dt);
      }
      // the echo travels back faster the closer the object: one ripple every 0.9 s at the
      // alert edge, every 0.28 s at 20 cm
      const span = Math.max(1, alert - HAT.FULL_CM);
      const k = dist == null ? 1 : Math.max(0, Math.min(1, (dist - HAT.FULL_CM) / span));
      const period = 0.28 + (0.9 - 0.28) * k;
      b.rate = 1 / period;
      if (!this.still) b.phase = (b.phase + dt * b.rate) % 1;
      const hex = COLOURS[zone === 'clear' || zone === 'far' ? 'calm' : zone];
      const target = hexRgb(hex);
      const mix = this.still ? 1 : Math.min(1, dt * 6);
      for (let c = 0; c < 3; c++) b.col[c] += (target[c] - b.col[c]) * mix;
      b.echo = dist == null ? 0 : zone === 'danger' ? 1 : zone === 'near' ? 0.85 : 0.6;
      // breathing: a slow 4.6 s swell while nothing is close
      b.breath = this.still || tRip ? 1 : 0.82 + 0.18 * Math.sin(time * ((2 * Math.PI) / 4.6) + b.breathPhase);

      // the motor under this sensor
      const m = this.motors[i];
      const tested = now - this.testStart[i] < HAT.TEST_MS || inPulseSlot(i, now - this.pulseStart);
      let level = 0;
      let kind = 'off';
      if (tested) { level = 1; kind = 'test'; }
      else if (s && s.motor[i] === 2) { level = 1; kind = 'test'; }
      else if (s && s.motor[i] === 1 && s.strength[i] > 0) { level = s.strength[i] / 100; kind = zone === 'danger' ? 'danger' : 'near'; }
      m.kind = kind;
      m.level = this.still ? level : m.level + (level - m.level) * Math.min(1, dt * 14);
    }
  }

  pulseRunning(now) { return now - this.pulseStart < PULSE_TOTAL_MS; }
}

export function hexRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

export const sensorDir = (i) => {
  const a = deg(i * 45);
  return [Math.sin(a), -Math.cos(a)]; // x, z (front is -z)
};
