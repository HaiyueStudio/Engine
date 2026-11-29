# Procedural raster material v1 — additive capability review

This adds `org.haiyue.procedural-raster@1` to the existing optional animation capability. Engine root, render ABI, generated shaders and package subpaths stay unchanged. Animation-spec exports the versioned identifier and immutable descriptor type. Binary storage uses the existing source-neutral extension payload; legacy HYA decoding is preserved.

The descriptor contains a WASM32 algorithm, finite Float64 parameters, logical size, position and clock rate. It contains no image sequence, effect identifier, importer dispatch or JavaScript source. Each instance owns a Worker and memory. The closed host imports are pure math and abort. Binary validation caps memory at 16 MiB and function tables at 4096; schema caps raster pixels, module bytes, parameters and aggregate owners. Unresponsive programs are terminated by a host deadline. One in-flight job and one coalesced desired time bound queues; destroyed owners ignore late results and terminate workers.

The existing animation visual/render path uploads a single reusable RGBA output texture when its revision changes, preserves straight-alpha nearest sampling, transforms, opacity and ordering, and releases the texture through the existing submit-safe entity cleanup. Frames are computed from absolute fixed-step time, enabling deterministic seek/replay and isolated instances.

Focused tests cover parser/codec budgets, an independently generated time-varying WASM sample, import/memory rejection, latest-wins seeking, isolation, late results, deadlines and disposal. Weather ports are external authoring-side data; neither animation-spec nor extensions depends on Gallery, UI or pixelfx.

After building the workspaces, `node extensions/test/procedural-raster-native-gate.mjs` checks the public animation entry with a real browser Worker and WebGPU: exact upload/pixel bytes at initial time, seek and replay, one reusable texture, and Worker/texture disposal. It captures live frames before destroying the engine context.

Deployment requires Worker support and a CSP allowing the packaged Blob Worker. No main-thread execution fallback is provided. CPU time, output upload bytes and first-frame initialization remain measurable costs; this capability does not claim GPU shader execution.

The new foundation descriptor and component are classified under the existing core-visuals ownership census. This does not promote any frozen 0.2.2 corpus, script/custom-WGSL qualification, or release claim. The supported entry proven here is the local 0.2.4 Animation2D player.
