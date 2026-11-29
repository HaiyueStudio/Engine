# ADR 0145: Versioned binary resource pools and shared libraries

Status: accepted for local development, 2026-11-29; no published package change implied.

## Decision

Preserve HYA v1/v2 readers and default v2 encoding. Offer explicit v3 with indexed metadata, Float32 pool and a bounded contiguous SHA-256-addressed raw pool. Deduplicate recognized embedded media and procedural modules without changing render recipes. HYAP v1 uses the envelope for logical entries sharing physical blobs; extraction yields validated standalone v3 HYA.

Keep source-neutral descriptors and portable hashing in animation-spec. Normalize legacy URI/integrity, layout and audio identities at adapter boundaries while preserving their existing schema validators. Buffered audio reuses WebAudioBackend with shared leased buffers; long audio uses HTML media. Undefined profiles preserve current behavior. Engine foundation acquires no Spec/Extensions dependency.

Validate header/ranges/counts/checksums/references before materialization. Preserve parsed string fields; this does not eliminate all runtime Base64 allocations. Cache final response URL together with HYA bytes so relative resources survive parsed-cache eviction. Older cache data lacking URL safely refetches.

## Evidence

Codec corruption, independent hash/Base64 golden, legacy byte equivalence, pack extraction, redirect and shared-audio lifecycle tests accompany this change. See [API review](../../../review/api/hya-resources-review.md) and [guide](../../engine-guide/hya-resources.md). Gallery browser evidence verifies static artwork/audio composition and native effects independently; reference frames never enter delivered HYA.
