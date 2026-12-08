// After the picture is drawn: depth of field focused on the hat, bloom on the
// bright parts only (live beams, motors, LEDs), tone mapping, a soft vignette
// and a very fine film grain. One merged pass, from the "postprocessing" library
// (bundled in the page). Four quality levels: the stage steps down a level when
// frames take too long, so a slow laptop or a phone stays smooth.

import { EffectComposer, RenderPass, EffectPass, BloomEffect, DepthOfFieldEffect, VignetteEffect, NoiseEffect, ToneMappingEffect, ToneMappingMode, BlendFunction } from 'postprocessing';
import { HalfFloatType, Vector3 } from 'three';

// each level: pixel ratio (at most the screen's), MSAA samples, depth of field, reflection size, share of the dust
export const LEVELS = [
  { dpr: 0.85, msaa: 0, dof: false, mirror: 0, dust: 0.35 },
  { dpr: 1, msaa: 0, dof: false, mirror: 0.33, dust: 0.6 },
  { dpr: 1.25, msaa: 2, dof: true, mirror: 0.4, dust: 0.85 },
  { dpr: 1.5, msaa: 4, dof: true, mirror: 0.5, dust: 1 },
];

export function createPost(renderer, scene, camera) {
  const composer = new EffectComposer(renderer, { frameBufferType: HalfFloatType, multisampling: 4 });
  composer.addPass(new RenderPass(scene, camera));

  // bloom: only what is brighter than 0.8 glows (calm beams and the hat stay under it)
  const bloom = new BloomEffect({ mipmapBlur: true, luminanceThreshold: 0.8, luminanceSmoothing: 0.2, intensity: 1.1, radius: 0.7, levels: 7 });
  // depth of field: sharp round the hat, the far rings a touch soft
  const dof = new DepthOfFieldEffect(camera, { focusDistance: 900, focusRange: 340, bokehScale: 1.5, resolutionScale: 0.5 });
  dof.target = new Vector3(0, 12, 0);
  const tone = new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL }); // keeps the page's #111111 exactly, so canvas and page meet
  const vignette = new VignetteEffect({ offset: 0.34, darkness: 0.5 });
  const grain = new NoiseEffect({ premultiply: true, blendFunction: BlendFunction.SCREEN });
  grain.blendMode.opacity.value = 0.05;

  let pass = null;
  let dofOn = null;
  function build(withDof) {
    if (withDof === dofOn) return;
    dofOn = withDof;
    if (pass) { composer.removePass(pass); pass.dispose(); }
    pass = withDof ? new EffectPass(camera, dof, bloom, tone, vignette, grain) : new EffectPass(camera, bloom, tone, vignette, grain);
    composer.addPass(pass);
  }
  build(true);

  // the views ask for different focus: the wearer looks far ahead, the radar is flat
  let lastView = '';
  function focus(view) {
    if (view === lastView) return;
    lastView = view;
    if (view === 'top') { dof.target.set(0, 12, 0); dof.bokehScale = 0.4; dof.cocMaterial.focusRange = 900; }
    else if (view === 'wearer') { dof.target.set(0, 4, -150); dof.bokehScale = 1.2; dof.cocMaterial.focusRange = 260; }
    else { dof.target.set(0, 12, 0); dof.bokehScale = 1.5; dof.cocMaterial.focusRange = 340; }
  }

  return {
    composer, bloom, dof,
    setLevel(L, mobile) {
      build(L.dof && !mobile);
      composer.multisampling = mobile ? 0 : L.msaa;
    },
    focus,
    setSize(w, h) { composer.setSize(w, h, false); },
    render(dt) { composer.render(dt); },
    dispose() { composer.dispose(); },
  };
}
