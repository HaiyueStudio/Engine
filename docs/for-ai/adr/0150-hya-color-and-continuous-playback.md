# 0150 · HYA color fidelity and continuous playback

Status: Accepted (development branch, 2026-12-13).

Native 2D sprite/particle textures contain encoded color. Hosts composing these renderers into an
offscreen target use `rgba8unorm` and perform the encoded-to-linear conversion once when sampling
into a linear 3D renderer. An sRGB render attachment would encode those pixels a second time.
Disable photographic tone mapping for image puzzles whose purpose is to preserve authored colors.

Particle flipbooks optionally interpolate adjacent frames with `blend: true`. Lifetime sequences
advance once over each particle's lifetime; fixed random frames remain unchanged. Next UV and blend
weight occupy the existing 64-byte instance padding, so stride and particle allocations stay fixed.
Typed reflection, vertex visibility and generated shader contracts change together.

Image-effect Gaussian stages accept integer `downsample` 1–8 (default 4). Bloom optionally selects
`response: 'multiply'` and `saturation` 0–2 (default 0). The default normalized extraction preserves
existing documents. Multiplicative extraction averages four source samples and multiplies color by
the energy above threshold; saturation interpolates away from luminance. The 48-byte uniform ABI
and all fifteen other postprocess shader code hashes remain unchanged; see the new chained
[shader contract](../../../shader-language/hya-color-performance-contract.json).

`HyaImageEffectsSystem.staticInput` is an explicit host promise: visuals before the first moving
displacement remain static. Cache only that prefix, retain all later stages, and call `invalidate()`
after asynchronous source replacement. Resize, cancellation and device recovery invalidate it.
Owned textures and image leases still retire after recorded submissions or cancellation. Counters
expose cache reuse separately from actual effect applications; no per-frame GPU readback is added.

Hosts use an unclamped monotonic playback clock. Continuous slow frames advance emitters normally;
explicit seeks and loop rewinds rebuild deterministic state. Stream audio seeks on actual transport
changes, with a one-second, rate-limited drift guard during continuous playback. Renderer jitter must
not repeatedly restart the decoder. Pause, visibility, rejection and destruction retain existing rules.

Games stores immutable large media and small progress references in separate Engine save envelopes.
The new media commits before its reference, and old media retires only after the new progress commits.
Legacy full puzzle saves migrate on their next save. Missing media blocks overwrites until explicit
reset. Portable puzzle HYA exports remain self-contained. This storage policy belongs to Games.
