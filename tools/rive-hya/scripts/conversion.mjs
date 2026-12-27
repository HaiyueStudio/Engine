import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { convertRivBytesToHya } from '../dist/convert/index.js';
import { RIVE_IMPORT_HARD_LIMITS } from '../dist/import/index.js';
import { evaluate } from './evaluate.mjs';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const descriptor = Object.freeze({
  adapterId: 'haiyue-rive-sdk-adapter',
  adapterRevisionSha256: sha256(await readFile(new URL(import.meta.url))),
  evaluatorId: 'g10-production-capability-provider',
  evaluatorRevisionSha256: sha256(JSON.stringify(await Promise.all(['./evaluate.mjs','./entry-model-tracks.mjs','./draw-rules.mjs','./editable-text.mjs','./glyph-transform.mjs','./collection-programs.mjs','./collection-state.mjs','./collection-hover.mjs','./bone-constraints.mjs','./weighted-paths.mjs','./converted-text.mjs','./integer-formula.mjs','./computed-numbers.mjs','./flow-layout.mjs','./semantic-nodes.mjs','./bound-properties.mjs','./nested-bindings.mjs','../consumer/rive-assets.mjs','./live-conditions.mjs','./script-artboard.mjs','./bound-timeline.mjs','./source-graph.mjs','./event-audio.mjs','./state-inputs.mjs','./font-metrics.mjs','./power-curves.mjs','./gpu-canvas.mjs','../dist/import/generated/registry-76.js','../dist/import/registry.js','../dist/import/read-riv.js','../dist/import/import-frozen-riv.js','../dist/import/generated/frozen-registry.js','../package-lock.json'].map(async name => [name, sha256(await readFile(new URL(name, import.meta.url)))])))),
  optionsRevision: 'rive7.6-sdk0.3.0-composition-3',
});

export async function readRiv(path) {
  const info = await stat(path);
  if (!info.isFile() || info.size > RIVE_IMPORT_HARD_LIMITS.rivBytes) throw new Error('Invalid Rive input file or size.');
  return readFile(path);
}

export function convert(bytes, selection, assetLicense = 'NOASSERTION', referenceRuntime, sdkTarget = '0.3.0', referenceBackend = 'webgl2', includeLiveSource = false, listCapacity = 0, importer, onScripts) {
  if (!['0.3.0', 'candidate'].includes(sdkTarget)) throw Error('Unsupported SDK target ' + sdkTarget);
  if (referenceRuntime !== undefined && !['2.40.0', '2.57.1'].includes(referenceRuntime))
    throw Error('Unsupported reference runtime ' + referenceRuntime);
  if (!['webgl2','webgpu'].includes(referenceBackend) || (referenceBackend === 'webgpu' && (sdkTarget !== 'candidate' || referenceRuntime === '2.40.0')))
    throw Error('WebGPU coverage requires the candidate SDK and the 2.57.1 reference.');
  if (!Number.isSafeInteger(listCapacity) || listCapacity < 0 || listCapacity > 256 || (listCapacity && sdkTarget !== 'candidate')) throw Error('listCapacity requires a candidate target and 0–256 slots');
  const target = referenceRuntime || sdkTarget !== '0.3.0'
    ? { ...descriptor, optionsRevision: descriptor.optionsRevision + '-' + referenceBackend + '-' + (referenceRuntime ?? '2.57.1') + '-sdk-' + sdkTarget + (listCapacity ? '-rows-' + listCapacity : '') }
    : descriptor;
  return convertRivBytesToHya(bytes, {
    selection, includeLiveSource, importer,
    capabilityEvaluator: { descriptor: target, evaluate: request => evaluate(request, { descriptor: target, assetLicense, referenceRuntime, sdkTarget, referenceBackend, listCapacity, onScripts }) },
  });
}

export function headerVersion(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint16(4, true);
}
