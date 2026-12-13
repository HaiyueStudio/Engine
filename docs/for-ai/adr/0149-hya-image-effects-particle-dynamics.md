# 0149 · HYA image effects and particle dynamics

Status: Accepted (development branch, 2026-12-13).

HYA v3 keeps its current container and uses two required, versioned, source-neutral capabilities:
`org.haiyue.particle-dynamics@1` and `org.haiyue.image-effects@1`. A host without a capability rejects
the document rather than silently dropping its appearance. No source GLSL or executable scripts enter HYA.

Particle dynamics extend the existing deterministic SoA emitter: age curves, birth color, rotation,
angular velocity, drag, seeded smooth noise, atlas playback, prewarm, velocity stretch and bounded
camera-facing depth. Existing eight-float CPU snapshots remain; the GPU instance ABI becomes 64 bytes,
with UV rectangle and separate height. CPU packing, Shader IR family reflection and generated output move together.

Image effects describe ordered content and composition stages. Hosts explicitly install both systems
around existing particle overlays on one isolated, single-sampled copyable target. Engine owns displacement,
local contrast and bloom. Extensions own HYA interpretation, image leases and capability registration.
Normal/mask inputs are linear data. Contrast/bloom reuse quarter-resolution Gaussian blur; extraction and
combine use distinct uniform buffers. Resource counts remain bounded by eight effects per stage.

Preparation is synchronous and asynchronous compilation uses PipelineWarmupPlan. Loads are abortable;
late leases are released. Texture/buffer retirement waits for submitted work. Audio reuses existing stream
clips and shared audio ownership; hosts propagate pause/visibility changes immediately.

Public admission: seven Spec root symbols, one Engine components type, two Engine postprocess symbols,
two Extensions animation symbols. Existing Engine/Extensions roots, subpaths, reserves, byte and performance
limits remain. See [API review](../../../review/api/hya-effects-review.md) and
[API usage](../../api/hya-effects.md). Native effects reconstruct source semantics; matching a foreign
noise generator, emission distribution, color pipeline or bloom kernel bit for bit is not promised.
