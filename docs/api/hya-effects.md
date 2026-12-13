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

Ordinary HYA timelines advance their particles with the same local time and playback speed, including
first-frame prewarm, pause, seek and loop reset. Continuous updates use 1/60-second substeps, at most
120 per update and two million capacity-times-steps across the composition. Larger gaps use fewer,
coarser steps while preserving elapsed time; their trajectories are approximate. Explicit seeks and
initial prewarm use at most 3600 steps under the same work bound. Independent Engine and state-machine
particles retain their existing simulation policy. Rotation and depth ranges must fit Float32 storage;
the near-plane margin is checked after rounding depth to that precision.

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
After target resize, call each system's `resize()` before the next render. Size-dependent Gaussian
resources prepare asynchronously; while `stats.pending` is true, the system skips recording effects.
`ready` describes initial preparation; observe `stats.pending`/`stats.failed` after subsequent resizes.
Destroy the scene/systems before the target. `stats` also reports effect count and recorded applications.
The low-level reusable `ImageEffectPass` is exported from Engine's `postprocess` domain.
For native 2D compositions use an encoded `rgba8unorm` target; convert once if subsequently sampled
by a linear 3D renderer. A host guaranteeing static input can set `staticInput: true` to reuse the
prefix before moving displacement (the target also needs COPY_DST). Call `invalidate()` after source content changes; resize also
invalidates it. A cached prefix becomes reusable only after its producer frame is submitted. Cancelled
frames never publish cache contents; external encoders without submission callbacks do not cache.
`stats.cachedFrames` counts reuse, while `stats.draws` counts actual effect applications.
External encoders use `pass.record(context, source, destination)` with submission/cancellation callbacks;
changed uniforms and owned textures remain alive until their recorded frame completes or is cancelled.

For audio, inject an owned `AnimationAudioResources`, unlock from a user gesture, and apply a zero-delta
animation update when pausing so stream clips stop even if no further animation frames are scheduled.
Permanent stream decode/format errors increment the failed-resource count once and stop automatic
play attempts. Autoplay denial and interrupted play requests remain recoverable.
