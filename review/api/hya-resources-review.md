# HYA resource API review

## Problem and decision

Embedded media/WASM were Base64 in compact JSON. Use HYA v3 exclusively and HYAP v1 with shared raw pools. Remove v1/v2 codec paths, the version selector and pack auto-upgrade. No new subpaths, dependencies or Engine foundation exports.

Spec additions are pack encode/decode/probe, source/integrity normalization and portable identity/byte helpers, with corresponding descriptors/pack types. Extensions animation admits the shared audio owner, options and buffer lease type. Existing system options/audio components gain optional owner/playback selection. Built declarations are authoritative.

## Ownership and limits

Libraries own a defensive snapshot; reads yield independent HYA. Parsed URI/module strings remain, so no zero-copy decoded-media claim. Audio reuses WebAudioBackend with encoded/decoded/job/voice limits, LRU released buffers and late-producer cancellation. Injected owners/contexts are borrowed. Embedded data cannot partially download; long referenced tracks use explicit media mode. Layout/audio retain their specific validators.

## Validation

Focused tests: animation-spec/test/resource-container.test.mjs; extensions/test/animation-resource-url-cache.test.mjs; extensions/test/animation-shared-audio.test.mjs. Root checks and Gallery real-browser evidence must pass before completion. API admission includes these symbols and the removal of `AnimationEncodeOptions`. [ADR 0146](../../docs/for-ai/adr/0146-hya-current-format-only.md), [API](../../docs/api/hya-resources.md).

API admission: 17 Spec root additions and 3 animation entry additions. Existing absolute growth reserves remain exactly 12 and 5 symbols, respectively; split per-entry groups prevent percentage rounding from silently adding reserve. Other entries and all byte/performance/resource limits are unchanged.

Current local evidence (2026-11-29): root typecheck, the complete root test command and root build passed. Tests include Shader 183, Engine 1,554, Spec 163, Extensions 1,232, catalog 7 and game-audio audition 1; all have zero failures. The build produced 116 fresh examples. API, documentation, 329 budget-policy tests and workspace boundaries passed. Earlier failed attempts remain identified in the [Gallery acceptance](../../../HYA-Gallery/docs/resources-acceptance.json).

Gallery's 442 tests preserve the source comparisons. All 85 current HYA files, the ZIP and HYAP are byte-identical to the pre-cleanup v3 baseline. The complete 28-scenario browser run is retained; a final dependency rebuild differs only in the missing-audio-owner Error constructor spelling, whitespace and generated chunk references, verified by AST comparison. Final all-85 rendering/import/export, independent game, media and Live Server checks are required for shipped-build qualification; their results are recorded in the linked acceptance. No reference animation frames enter production.

Two clean local repacks match exactly: Spec 178,487 packed / 687,608 unpacked bytes (limits 190,000 / 750,000), Extensions 647,107 / 2,457,659 (limits 655,000 / 3,000,000). The existing allowlist excludes development maps. All byte limits and the absolute API reserves remain fixed. No software was published.
