# Deliver HYA media and a shared library

The [animation playground](../../examples/animation-spec/main.ts) in the [examples manifest](../../examples/manifest.json) exports a standalone v3 animation and a HYAP library. HYA v3 is the only supported container; regenerate older assets from their authoring source.

```ts
import {encodeAnimationBinary,encodeHyaResourcePack,decodeHyaResourcePack,parseAnimation} from '@haiyue/animation-spec';
const bytes = encodeAnimationBinary(document);
const library = encodeHyaResourcePack([{id: 'skills/fire', data: bytes}]);
const standalone = decodeHyaResourcePack(library).read('skills/fire');
const animation = parseAnimation(standalone);
```

Give images/audio stable logical IDs. Identical embedded bytes share storage regardless of ID. Libraries share blobs across entries; extracted HYA remains self-contained. Encoding preserves media codecs, image dimensions, timing and render algorithms.

For repeated short sounds, create one `AnimationAudioResources` from `@haiyue/extensions/animation`, pass it to each `Animation2DSystem`; omitted playback profiles default to `buffer`. Call `await resources.unlock()` from a click handler. Dispose the owner after the scenes using it. Long music should use `playbackProfile: 'stream'`; referenced network URIs permit streaming without embedding whole tracks. Supplied owners/contexts remain caller-owned. A system disposes its own default owner.

Validate untrusted inputs before players. The codec checks container bounds/hashes; applications must separately enforce allowed media, pixel/decode budgets and URL policy. A digest is an identity and corruption check, not an authorization signature. See [API limits](../api/hya-resources.md).
