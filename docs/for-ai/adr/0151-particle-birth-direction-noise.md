# 0151 · Coherent particle direction at birth

Status: Accepted (development branch, 2026-12-13).

Velocity initializers and continuous force operators have different semantics. Lowering both into
per-frame acceleration changes trajectories, adds energy and spreads particles far from their emitter.
Keep existing `turbulence` acceleration unchanged. Add optional `initialDirectionNoise` to the existing
version-1 dynamics descriptor: signed amplitude in radians (±2π), frequency in cycles/second (0–100),
a bounded ordered phase time range (±10000 seconds), and a safe-integer seed.

At emission, sample the seeded smooth field at `(birthTime + phase) * frequency`; add the scaled result
to the sampled direction. Preserve the sampled speed. No new per-particle storage, renderer attribute,
shader variant, per-frame sampling or public export is introduced. HYA's screen-y-down adapter reflects
the signed amplitude along with the existing angle conversion. Deterministic seek/prewarm remains valid.
Spec's untrusted validator and schema reject invalid descriptors before runtime allocation.

The Workshop converter maps turbulent velocity initialization to this capability. It retains forward
direction, angular spread, phase range, speed range and time scale rather than inventing a broad random
cone plus continuous acceleration. This preserves source lifecycle semantics; the noise function and
spherical emitter distribution remain approximate and the conversion report says so explicitly.

Source behavior references: [initializer documentation](https://docs.wallpaperengine.io/en/scene/particles/component/initializer.html),
[operator documentation](https://docs.wallpaperengine.io/en/scene/particles/component/operator.html).
Browser motion attribution uses the real source image/normal/mask with particle overlays disabled:
clouds and tree branches must move in both the native canvas and puzzle atlas, unmasked rocks and the
effect-free image must remain fixed. Resource counts, transport continuity and package limits still apply.
