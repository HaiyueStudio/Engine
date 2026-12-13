# HYA effects API review

The existing particle emitter and postprocess domain gain a complete reusable effects slice. Seven
Spec root symbols describe and validate two required capabilities. Engine components adds only
`ParticleDynamics2DOptions`; postprocess adds `ImageEffectPass` and `ImageEffectPassOptions`.
Extensions animation adds `HyaImageEffectsSystem` and its options. No public subpath or foundation
root export is added. Exact admission increases reviewed counts by 7/1/2/2; absolute reserves stay fixed.

The existing v3 binary codec transports descriptors without a new container version. The particle
GPU stream is 64 bytes with generated shader reflection. Scratch allocation is quarter resolution for
Gaussian stages and one shared composition snapshot per system, independent of puzzle piece count.
No performance, package byte or resource limits are raised. Source-specific parsing stays in the
Games offline converter; source shaders are never evaluated or embedded.

Consumer isolation keeps the new shader artifact separate from the existing postprocess artifact.
Spec shares strict descriptor primitives and preserves the pure state-channel registry annotation,
so a parser-only consumer can discard that unused registry. Existing gzip ceilings remain 14,000
bytes for FXAA and 27,000 for the Spec root consumer. Final installed-package measurements are
13,532/26,506 bytes. Deterministic tarballs, real install, browser/Node/TypeScript consumers, exports,
CLI and provenance checks pass in `artifacts/hya-effects-package/public-packages.json`.

Final repository regression: Shader 183, Engine 1,597, Spec 167, Extensions 1,264, catalog 7 and
audition 1 tests pass (3,219 total). Root typecheck/build, generated shader verification, API, docs,
foundation boundaries and renderer preparation checks pass. Studio-wide responsibility checks
cannot run in this checkout because the sibling Editor repository is absent.

Evidence is recorded by the particle dynamics, image-effects format, image-effect pass, extension
ownership tests and Games native-HYA browser case. See [ADR 0149](../../docs/for-ai/adr/0149-hya-image-effects-particle-dynamics.md).
