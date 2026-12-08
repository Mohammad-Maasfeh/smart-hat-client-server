// Sizes, colours and small helpers shared by the parts of the 3D stage.
// 1 world unit = 1 cm of distance. The hat itself is drawn about 3.3 times its
// real size (a 14 cm head radius becomes 46), so the sensors and motors read.

import { Color, SRGBColorSpace } from 'three';

export const HAT_R = 46;        // radius of the band that carries the sensors and motors
export const BAND_H = 15;       // height of that band
export const SENSOR_Y = 10;     // height of the eight sensors, and of their beams
export const MOTOR_Y = 3.4;     // height of the eight vibration motors, under the sensors
export const CROWN_H = 31;      // the crown rises 31 above the band

export const BG = '#111111';    // the page's ground: the canvas clears to it, so the two meet without a seam

// a colour from the page's hex, in three's linear working space
export const lin = (hex) => new Color(hex);
// [r, g, b] in sRGB (0 to 1) into a three colour
export const fromSrgb = (rgb, out) => out.setRGB(rgb[0], rgb[1], rgb[2], SRGBColorSpace);

export const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const easeOutCubic = (x) => 1 - Math.pow(1 - clamp01(x), 3);
export const easeOutQuint = (x) => 1 - Math.pow(1 - clamp01(x), 5);
export const easeInOutCubic = (x) => { x = clamp01(x); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };
// a frame-rate independent step toward a target: k is how fast (about 1/k seconds to settle)
export const approach = (v, target, k, dt) => v + (target - v) * (1 - Math.exp(-k * dt));

// the sensor's direction on the floor: x right, z toward the back (the front is -z)
export const dirOf = (i) => { const a = (i * Math.PI) / 4; return [Math.sin(a), -Math.cos(a)]; };

// value noise in 3D, for the mist inside the beams (GLSL; no reserved words as names)
export const NOISE_GLSL = /* glsl */`
float sq(float x) { return x * x; }
float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}
float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a0 = hash13(i);
  float a1 = hash13(i + vec3(1.0, 0.0, 0.0));
  float a2 = hash13(i + vec3(0.0, 1.0, 0.0));
  float a3 = hash13(i + vec3(1.0, 1.0, 0.0));
  float b0 = hash13(i + vec3(0.0, 0.0, 1.0));
  float b1 = hash13(i + vec3(1.0, 0.0, 1.0));
  float b2 = hash13(i + vec3(0.0, 1.0, 1.0));
  float b3 = hash13(i + vec3(1.0, 1.0, 1.0));
  return mix(mix(mix(a0, a1, f.x), mix(a2, a3, f.x), f.y), mix(mix(b0, b1, f.x), mix(b2, b3, f.x), f.y), f.z);
}
`;
