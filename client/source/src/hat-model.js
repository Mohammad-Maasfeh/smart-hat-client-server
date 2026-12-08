// The hat's own numbers and rules, the same as in smart_hat_8way.ino, so the
// simulation behaves like the real hat and the page reads the real hat right.

export const SENSORS = [
  { n: 1, name: 'Front',       angle: 0,   trig: 'D2',  echo: 'D3'  },
  { n: 2, name: 'Front right', angle: 45,  trig: 'D4',  echo: 'D5'  },
  { n: 3, name: 'Right',       angle: 90,  trig: 'D6',  echo: 'D7'  },
  { n: 4, name: 'Back right',  angle: 135, trig: 'D8',  echo: 'D9'  },
  { n: 5, name: 'Back',        angle: 180, trig: 'D10', echo: 'D11' },
  { n: 6, name: 'Back left',   angle: 225, trig: 'D13', echo: 'D12' },
  { n: 7, name: 'Left',        angle: 270, trig: 'A0',  echo: 'A1'  },
  { n: 8, name: 'Front left',  angle: 315, trig: 'A2',  echo: 'A3'  },
];

export const HAT = {
  ALERT_DEFAULT: 100,   // cm
  ALERT_MIN: 30,
  ALERT_MAX: 200,
  FULL_CM: 20,          // full strength at 20 cm or closer
  MIN_PCT: 30,          // weakest buzz, at the edge of the alert distance
  MAX_RANGE: 200,       // the hat measures up to 2 m
  SENSOR_GAP_MS: 20,    // one sensor every 20 ms
  MISSES_BEFORE_CLEAR: 3,
  PULSE_ON: 200,        // start-up pulse: 200 ms on
  PULSE_GAP: 100,       //                 100 ms off
  TEST_MS: 500,         // a test buzz
  PAUSE_NEEDS_PAGE_MS: 10000,
};

export const PULSE_TOTAL_MS = 8 * (HAT.PULSE_ON + HAT.PULSE_GAP); // 2400 ms

// Strength in percent for a distance (null = nothing within range).
export function strengthFor(cm, alert) {
  if (cm == null || cm > alert) return 0;
  if (cm <= HAT.FULL_CM) return 100;
  const span = alert - HAT.FULL_CM;
  const closer = alert - cm;
  return Math.floor(HAT.MIN_PCT + (100 - HAT.MIN_PCT) * closer / span);
}

// Danger starts at half the alert distance (and always at 20 cm).
export function dangerCm(alert) {
  return Math.max(HAT.FULL_CM, Math.round(alert / 2));
}

// 'fault' (sensor not answering), 'clear' (no echo), 'far' (beyond the alert
// distance), 'near' (inside it) or 'danger'.
export function zoneOf(cm, alert, ok = true) {
  if (!ok) return 'fault';
  if (cm == null) return 'clear';
  if (cm > alert) return 'far';
  if (cm <= dangerCm(alert)) return 'danger';
  return 'near';
}

// Is motor i inside its slot of the start-up pulse, `elapsed` ms after it began?
export function inPulseSlot(i, elapsed) {
  const start = i * (HAT.PULSE_ON + HAT.PULSE_GAP);
  return elapsed >= start && elapsed - start < HAT.PULSE_ON;
}

// The JSON the hat sends, turned into the page's own shape.
export function readHatJson(j) {
  const arr = (a, f) => (Array.isArray(a) && a.length === 8 ? a.map(f) : Array(8).fill(f(undefined)));
  return {
    dist: arr(j.dist_cm, (v) => (typeof v === 'number' && v > 0 ? v : null)),
    ok: arr(j.sensor_ok, (v) => v !== 0),
    motor: arr(j.motor, (v) => (v | 0)),
    strength: arr(j.strength, (v) => Math.max(0, Math.min(100, v | 0))),
    alert: typeof j.alert_cm === 'number' ? j.alert_cm : HAT.ALERT_DEFAULT,
    paused: !!j.paused,
    uptime: j.uptime_s | 0,
    loop: j.loop_ms | 0,
  };
}
