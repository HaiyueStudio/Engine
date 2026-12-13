# HYA image effects and particle dynamics

Current HYA v3 supports `particle2d.dynamics` with `version: 1`. Declare
`org.haiyue.particle-dynamics@1` in both extension lists. Scalars use seconds/radians/local units.
Curves have 0 and 1 endpoints and at most 32 strictly increasing keys: age/value pairs or age/RGBA groups.
They multiply birth values. Depth projects local position and size by distance/(distance+z).
Atlas frames follow each particle's age; random-frame chooses one frame at birth. Set flipbook
`blend: true` to interpolate neighboring atlas frames; the default remains discrete frames.
`initialDirectionNoise: {amplitude, frequency, phase: [min,max], seed}` varies the direction only at
birth, preserving speed; amplitude is signed radians (±2π), frequency is 0–100 cycles/second and phase
is a bounded time offset. The separate `turbulence` descriptor remains continuous acceleration.

Declare `org.haiyue.image-effects@1` in both lists and put `{version:1,content:[],composition:[]}`
under that key in document extensions. Ordered stages allow `local-contrast`, `displacement` and `bloom`.
Displacement uses two scrolling normal samples and an optional red-channel mask. Referenced images
must declare `colorSpace: 'linear'`. Radius/sigma are reduced-resolution texels for Gaussian effects.
Gaussian stages accept integer `downsample` 1–8 (default 4). Bloom accepts `saturation` 0–2 (default 0)
and `response: 'normalized' | 'multiply'` (default normalized); multiply preserves bright source energy
without normalizing by peak channel brightness.
Strength ranges: displacement 0–0.25 UV, contrast/bloom 0–8. At most eight effects per stage.

```ts
import { Animation2DExtensionRegistry, HyaImageEffectsSystem } from '@haiyue/extensions/animation';
const registry = new Animation2DExtensionRegistry();
HyaImageEffectsSystem.register(registry);
// Pass registry as Animation2DComponent.runtimeExtensions.
// Install the two systems on a canvas dedicated to this animation:
for (const stage of ['content', 'composition'] as const) {
  const effects = new HyaImageEffectsSystem(rtt, animation, {
    stage, target: () => rtt.colorTexture, assetManager: engine.assetManager,
  });
  await effects.ready;
  scene.addSystem(effects);
}
```

Default render priorities are 5/20 around particle priority 10. The base animation renderer runs first.
The target must support COPY_SRC, TEXTURE_BINDING and RENDER_ATTACHMENT and have one sample.
After target resize, call each system's `resize()` before the next render. Destroy the scene/systems
before the target. `stats` reports pending/failed preparation, effect count and recorded applications.
The low-level reusable `ImageEffectPass` is exported from Engine's `postprocess` domain.
For native 2D compositions use an encoded `rgba8unorm` target; convert once if subsequently sampled
by a linear 3D renderer. A host guaranteeing static input can set `staticInput: true` to reuse the
prefix before moving displacement (the target also needs COPY_DST). Call `invalidate()` after source content changes; resize also
invalidates it. `stats.cachedFrames` counts reuse, while `stats.draws` counts actual effect applications.
External encoders use `pass.record(context, source, destination)` with submission/cancellation callbacks;
changed uniforms and owned textures remain alive until their recorded frame completes or is cancelled.

For audio, inject an owned `AnimationAudioResources`, unlock from a user gesture, and apply a zero-delta
animation update when pausing so stream clips stop even if no further animation frames are scheduled.
