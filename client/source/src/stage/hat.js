// The hat, built like a product render: a matte shell with sewn panels and a
// short brim, a fabric band, eight HC-SR04 modules (two aluminium transducers,
// a crystal, four pins, a status LED) and eight coin vibration motors under
// them. Physically based materials, lit by the stage's environment and lights.

import {
  Group, Mesh, LatheGeometry, CylinderGeometry, BoxGeometry, SphereGeometry, TorusGeometry, BufferGeometry,
  Float32BufferAttribute, Vector2, Vector3, MeshPhysicalMaterial, MeshStandardMaterial, MeshBasicMaterial, Line, LineBasicMaterial,
  Sprite, SpriteMaterial, CanvasTexture, AdditiveBlending, DoubleSide, SRGBColorSpace,
} from 'three';
import { HAT_R, BAND_H, SENSOR_Y, MOTOR_Y, CROWN_H, lin, dirOf } from './shared.js';

// a faint light along the hat's outline, as a rim light gives a product shot (added to the standard material)
function withRim(mat, hex, strength) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uRim = { value: lin(hex).multiplyScalar(strength) };
    sh.fragmentShader = sh.fragmentShader
      .replace('void main() {', 'uniform vec3 uRim;\nvoid main() {')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
  {
    float rimF = pow(1.0 - clamp(dot(normal, geometryViewDir), 0.0, 1.0), 3.0);
    totalEmissiveRadiance += uRim * rimF;
  }`);
  };
  mat.customProgramCacheKey = () => 'smart-hat-rim';
  return mat;
}

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.22, 'rgba(255,255,255,0.42)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

// the crown's outline, from the top of the band to the button
function crownProfile(steps) {
  const pts = [];
  for (let k = 0; k <= steps; k++) {
    const a = (k / steps) * (Math.PI / 2);
    const r = (HAT_R - 0.5) * Math.pow(Math.cos(a), 0.78);
    const y = BAND_H + CROWN_H * Math.pow(Math.sin(a), 1.15);
    pts.push(new Vector2(Math.max(r, 0.01), y));
  }
  return pts;
}

// the brim: a curved peak over the forehead, 124 degrees wide, drooping a little
function brimGeometry() {
  const SPAN = (62 * Math.PI) / 180;
  const NA = 40, NR = 8;
  const pos = [];
  const idx = [];
  for (let i = 0; i <= NA; i++) {
    const phi = -SPAN + (2 * SPAN * i) / NA;
    const reach = 23 * Math.pow(Math.cos((phi / SPAN) * (Math.PI / 2)), 0.55);
    for (let j = 0; j <= NR; j++) {
      const u = j / NR;
      const r = HAT_R - 0.6 + u * reach;
      const y = BAND_H - 0.8 - 4.2 * Math.pow(u, 1.6);
      pos.push(Math.sin(phi) * r, y, -Math.cos(phi) * r);
    }
  }
  for (let i = 0; i < NA; i++) {
    for (let j = 0; j < NR; j++) {
      const a = i * (NR + 1) + j, b = a + NR + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return { g, edge: Array.from({ length: NA + 1 }, (_, i) => { const b = i * (NR + 1) + NR; return new Vector3(pos[b * 3], pos[b * 3 + 1], pos[b * 3 + 2]); }) };
}

export function createHat() {
  const hat = new Group();
  hat.name = 'hat';
  const casters = [];

  // ---- the shell (crown) and its sewn panels
  const shellMat = withRim(new MeshPhysicalMaterial({
    color: lin('#36383c'), roughness: 0.66, metalness: 0, sheen: 0.45, sheenRoughness: 0.8, sheenColor: lin('#6c7079'),
    clearcoat: 0.08, clearcoatRoughness: 0.55, envMapIntensity: 1.1,
  }), '#d2a982', 0.2);
  const shell = new Mesh(new LatheGeometry(crownProfile(48), 160), shellMat);
  hat.add(shell);
  casters.push(shell);
  const seamMat = new LineBasicMaterial({ color: lin('#0b0b0c'), transparent: true, opacity: 0.75 });
  const prof = crownProfile(48);
  for (let k = 0; k < 8; k++) {
    const a = ((k + 0.5) * Math.PI) / 4;            // halfway between two sensors
    const pts = prof.map((p) => new Vector3(Math.sin(a) * p.x * 1.003, p.y + 0.05, -Math.cos(a) * p.x * 1.003));
    hat.add(new Line(new BufferGeometry().setFromPoints(pts), seamMat));
  }
  const button = new Mesh(new SphereGeometry(2.6, 24, 12), shellMat);
  button.scale.set(1, 0.42, 1);
  button.position.y = BAND_H + CROWN_H + 0.2;
  hat.add(button);

  // ---- the brim
  const brimMat = withRim(new MeshPhysicalMaterial({
    color: lin('#2c2d31'), roughness: 0.66, sheen: 0.4, sheenRoughness: 0.8, sheenColor: lin('#646770'), side: DoubleSide, envMapIntensity: 1.1,
  }), '#d2a982', 0.16);
  const { g: brimGeo, edge } = brimGeometry();
  const brim = new Mesh(brimGeo, brimMat);
  hat.add(brim);
  casters.push(brim);
  hat.add(new Line(new BufferGeometry().setFromPoints(edge), new LineBasicMaterial({ color: lin('#4a4c52') })));

  // ---- the band, with piping top and bottom
  const bandMat = withRim(new MeshPhysicalMaterial({
    color: lin('#1b1c1e'), roughness: 0.88, sheen: 0.5, sheenRoughness: 0.9, sheenColor: lin('#4c4e55'), envMapIntensity: 0.8,
  }), '#c9a27e', 0.06);
  const band = new Mesh(new CylinderGeometry(HAT_R - 0.4, HAT_R, BAND_H, 160, 1, true), bandMat);
  band.position.y = BAND_H / 2;
  hat.add(band);
  casters.push(band);
  const pipeMat = new MeshStandardMaterial({ color: lin('#3b3c41'), roughness: 0.5, metalness: 0.1 });
  for (const [r, y] of [[HAT_R - 0.35, BAND_H], [HAT_R + 0.05, 0.45]]) {
    const pipe = new Mesh(new TorusGeometry(r, 0.42, 8, 160).rotateX(Math.PI / 2), pipeMat);
    pipe.position.y = y;
    hat.add(pipe);
  }

  // ---- the eight HC-SR04 modules: drawn about 3.3 times their real 45 x 20 mm
  const boardMat = new MeshPhysicalMaterial({ color: lin('#17212c'), roughness: 0.42, clearcoat: 0.45, clearcoatRoughness: 0.35, envMapIntensity: 1 });
  const canMat = new MeshStandardMaterial({ color: lin('#cfd3d7'), roughness: 0.3, metalness: 1, envMapIntensity: 1.2 });
  const grilleMat = new MeshStandardMaterial({ color: lin('#0e0f10'), roughness: 0.95 });
  const xtalMat = new MeshStandardMaterial({ color: lin('#d9dcdf'), roughness: 0.22, metalness: 1, envMapIntensity: 1.2 });
  const pinMat = new MeshStandardMaterial({ color: lin('#c9a45c'), roughness: 0.35, metalness: 1 });
  const boardGeo = new BoxGeometry(13.6, 6.4, 1.0);
  const canGeo = new CylinderGeometry(2.45, 2.45, 2.6, 32).rotateX(Math.PI / 2);
  const lipGeo = new TorusGeometry(2.3, 0.18, 6, 32);
  const grilleGeo = new CylinderGeometry(2.1, 2.1, 0.12, 32).rotateX(Math.PI / 2);
  const xtalGeo = new BoxGeometry(2.4, 1.0, 0.9);
  const pinGeo = new BoxGeometry(0.34, 1.7, 0.34);
  const ledGeo = new SphereGeometry(0.62, 14, 10);
  const modules = [];
  for (let i = 0; i < 8; i++) {
    const [dx, dz] = dirOf(i);
    const g = new Group();
    g.position.set(dx * (HAT_R + 0.55), SENSOR_Y, dz * (HAT_R + 0.55));
    g.lookAt(dx * 400, SENSOR_Y, dz * 400);
    const board = new Mesh(boardGeo, boardMat);
    g.add(board);
    casters.push(board);
    for (const x of [-3.6, 3.6]) {
      const can = new Mesh(canGeo, canMat);
      can.position.set(x, -0.2, 1.8);
      g.add(can);
      const lip = new Mesh(lipGeo, canMat);
      lip.position.set(x, -0.2, 3.1);
      g.add(lip);
      const grille = new Mesh(grilleGeo, grilleMat);
      grille.position.set(x, -0.2, 3.12);
      g.add(grille);
    }
    const xtal = new Mesh(xtalGeo, xtalMat);
    xtal.position.set(0, 2.1, 0.95);
    g.add(xtal);
    for (const x of [-1.9, -0.63, 0.63, 1.9]) {
      const pin = new Mesh(pinGeo, pinMat);
      pin.position.set(x, -3.9, -0.1);
      g.add(pin);
    }
    const ledMat = new MeshBasicMaterial({ color: lin('#3a3a3a'), toneMapped: false });
    const led = new Mesh(ledGeo, ledMat);
    led.position.set(0, -2.3, 0.8);
    g.add(led);
    hat.add(g);
    modules.push({ g, led, ledMat });
  }

  // ---- the eight coin motors, under the sensors, each with a ring that lights while it buzzes
  const glowTex = glowTexture();
  const motorMat = new MeshStandardMaterial({ color: lin('#b9bdc2'), roughness: 0.36, metalness: 1, envMapIntensity: 1.1 });
  const motorGeo = new CylinderGeometry(2.3, 2.3, 0.9, 32).rotateX(Math.PI / 2);
  const haloGeo = new TorusGeometry(3.25, 0.26, 8, 48);
  const motors = [];
  for (let i = 0; i < 8; i++) {
    const [dx, dz] = dirOf(i);
    const g = new Group();
    const base = new Vector3(dx * (HAT_R + 0.5), MOTOR_Y, dz * (HAT_R + 0.5));
    g.position.copy(base);
    g.lookAt(dx * 400, MOTOR_Y, dz * 400);
    const disc = new Mesh(motorGeo, motorMat);
    disc.position.z = 0.45;
    g.add(disc);
    const haloMat = new MeshBasicMaterial({ color: lin('#a08672'), transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false, toneMapped: false });
    const halo = new Mesh(haloGeo, haloMat);
    halo.position.z = 0.5;
    halo.renderOrder = 8;
    g.add(halo);
    hat.add(g);
    const glow = new Sprite(new SpriteMaterial({ map: glowTex, color: lin('#a08672'), blending: AdditiveBlending, transparent: true, depthWrite: false, opacity: 0, toneMapped: false }));
    glow.position.set(dx * (HAT_R + 3), MOTOR_Y, dz * (HAT_R + 3));
    glow.renderOrder = 9;
    hat.add(glow);
    motors.push({ g, disc, base, halo, haloMat, glow });
  }

  for (const c of casters) c.castShadow = true;

  // the wearer's view puts the camera inside the crown: the crown fades away, the band and brim stay
  let inside = 0;
  function setInside(k) {
    if (Math.abs(k - inside) < 1e-3) return;
    inside = k;
    const fade = k > 0.001;
    shellMat.transparent = fade;
    shellMat.opacity = 1 - k;
    shellMat.depthWrite = k < 0.5;
    shell.visible = button.visible = k < 0.999;
    seamMat.opacity = 0.75 * (1 - k);
    const outside = k < 0.5;
    for (const m of modules) m.g.visible = outside;
    for (const m of motors) { m.g.visible = outside; m.glow.visible = outside; }
  }

  return { group: hat, modules, motors, setInside, casters };
}
