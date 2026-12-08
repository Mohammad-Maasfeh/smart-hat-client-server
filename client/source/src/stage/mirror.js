// The floor's reflection: the scene drawn again from a camera mirrored in the
// floor (y = 0), into a small picture the floor shader reads, softly blurred.
// The same method as three's Reflector, kept apart from the floor so the stage
// can turn it off or draw it smaller on a slow device.

import { WebGLRenderTarget, HalfFloatType, PerspectiveCamera, Matrix4, Vector3, Vector4, Plane, LinearFilter } from 'three';

const N = new Vector3(0, 1, 0);       // the floor's normal
const P0 = new Vector3(0, 0, 0);      // a point on the floor
const CLIP_BIAS = 0.5;                // keeps the floor's own surface out of its reflection

export class Mirror {
  constructor() {
    this.target = new WebGLRenderTarget(2, 2, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: true });
    this.cam = new PerspectiveCamera();
    this.matrix = new Matrix4();      // world position -> the reflection picture's coordinates
    this.scale = 0.5;                 // size of the reflection picture against the screen
    this.on = true;
    this._v = new Vector3(); this._t = new Vector3(); this._l = new Vector3(); this._cw = new Vector3();
    this._rot = new Matrix4(); this._plane = new Plane(); this._clip = new Vector4(); this._q = new Vector4();
  }

  setSize(w, h) {
    this.target.setSize(Math.max(2, Math.round(w * this.scale)), Math.max(2, Math.round(h * this.scale)));
  }

  // hide: the things that must not appear in their own reflection (the floor itself)
  update(renderer, scene, camera, hide) {
    if (!this.on) return;
    const cw = this._cw.setFromMatrixPosition(camera.matrixWorld);
    if (cw.y <= 0.5) return;                       // a camera under the floor sees no reflection
    const view = this._v.subVectors(P0, cw).reflect(N).negate().add(P0);
    this._rot.extractRotation(camera.matrixWorld);
    const look = this._l.set(0, 0, -1).applyMatrix4(this._rot).add(cw);
    const target = this._t.subVectors(P0, look).reflect(N).negate().add(P0);
    const c = this.cam;
    c.position.copy(view);
    c.up.set(0, 1, 0).applyMatrix4(this._rot).reflect(N);
    c.lookAt(target);
    c.far = camera.far;
    c.updateMatrixWorld();
    c.projectionMatrix.copy(camera.projectionMatrix);

    this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.matrix.multiply(c.projectionMatrix).multiply(c.matrixWorldInverse);

    // an oblique near plane on the floor: nothing under the floor gets into the picture
    this._plane.setFromNormalAndCoplanarPoint(N, P0).applyMatrix4(c.matrixWorldInverse);
    const clip = this._clip.set(this._plane.normal.x, this._plane.normal.y, this._plane.normal.z, this._plane.constant);
    const e = c.projectionMatrix.elements;
    const q = this._q.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    clip.multiplyScalar(2 / clip.dot(q));
    e[2] = clip.x; e[6] = clip.y; e[10] = clip.z + 1 - CLIP_BIAS; e[14] = clip.w;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();

    const was = renderer.getRenderTarget();
    const shadowAuto = renderer.shadowMap.autoUpdate;
    renderer.shadowMap.autoUpdate = false;
    for (const o of hide) o.visible = false;
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, c);
    for (const o of hide) o.visible = true;
    renderer.setRenderTarget(was);
    renderer.shadowMap.autoUpdate = shadowAuto;
  }

  dispose() { this.target.dispose(); }
}
