# ADR 0146: Current HYA format only

Status: accepted for local development, 2026-11-29. Supersedes the compatibility decisions in [ADR 0145](0145-hya-binary-resource-pools.md). No package release is implied.

## Decision

HYA has no deployed game compatibility requirement. At the user's explicit request, remove old container readers/writers instead of carrying compatibility code. HYA v3 is the sole read/write container. Reject majors 1/2 and unknown versions with the existing structured binary error. Keep the magic, indexed metadata, Float32 pool and SHA-256 raw pools unchanged. HYAP v1 is an independent current library format; it accepts only current HYA entries and never upgrades old containers.

Remove AnimationEncodeOptions/containerVersion and Gallery's old-byte matching fallback. Public encoding accepts AnimationParseOptions. Regenerate shipped examples from authoring scripts. Preserve historical evidence and reference media outside production. Source adapters and separately versioned sidecars keep their own contracts.

Omitted audio playback profiles normalize to buffer. AnimationAudioClip receives a resource descriptor and requires its shared resource owner for buffered playback; HTML media is selected only by explicit stream. Hosted resource descriptors use key without a slot alias.

## Validation

Current binary round trips, corruption/version rejection, deterministic blob deduplication, shared-pack extraction, default buffered and explicit stream playback, API surface checks, regenerated samples and Gallery browser/game tests cover this policy. See [API review](../../../review/api/hya-resources-review.md) and [guide](../../engine-guide/hya-resources.md).
