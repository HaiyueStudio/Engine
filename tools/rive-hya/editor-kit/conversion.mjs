import descriptor from './descriptor.mjs';
import {scriptDelivery} from './script-policy.mjs';
import { readFrozenRiv } from './dist/import/read-riv.js';
import { collectAssetCandidates } from './dist/import/import-frozen-riv.js';
import { FROZEN_REGISTRY_IDENTITY, RIVE_IMPORT_HARD_LIMITS } from './dist/import/index.js';
import { sha256 } from './dist/convert/stable.js';
import { convertRivBytesToHya } from './dist/convert/pipeline.js';
import { evaluate } from './scripts/evaluate.mjs';

export const importLimits = RIVE_IMPORT_HARD_LIMITS;
export async function inspectRive(bytes) {
  if (bytes.byteLength > RIVE_IMPORT_HARD_LIMITS.rivBytes) throw Error('Rive file exceeds the import size limit.');
  const context = { profile:'full-fidelity', goal:'g02-riv-import-neutral-ir', tupleId:FROZEN_REGISTRY_IDENTITY.compatibilityTupleId, inputSha256:await sha256(bytes) };
  const parsed = readFrozenRiv(bytes, RIVE_IMPORT_HARD_LIMITS, context);
  const boards = [];
  let board;
  for (const object of parsed.objects) {
    const name = object.properties.findLast(p => p.source.name === 'name')?.stringValue;
    if (object.source.name === 'Artboard') {
      board = {name:name ?? '', animations:[], stateMachines:[]};
      boards.push(board);
    } else if (name && board) {
      if (object.source.name === 'LinearAnimation') board.animations.push(name);
      if (object.source.name === 'StateMachine') board.stateMachines.push(name);
    }
  }
  // The Rive runtime supplies this default when no state machine was serialized.
  for (const board of boards) if (!board.stateMachines.length) board.stateMachines.push('Auto Generated State Machine');
  const resources = collectAssetCandidates(parsed, RIVE_IMPORT_HARD_LIMITS, context).map(({request, embedded}) =>
    ({ id:request.assetId, name:request.name, embedded:!!embedded }));
  return { boards, resources, sha256:context.inputSha256 };
}

export async function convertRive(bytes, selection, attachments = [], options = {}) {
  const sdkTarget = options.sdkTarget ?? '0.3.0';
  if (!['0.3.0','candidate'].includes(sdkTarget)) throw Error('Unsupported SDK target ' + sdkTarget);
  const listCapacity = options.listCapacity ?? 0;
  if (!Number.isSafeInteger(listCapacity) || listCapacity < 0 || listCapacity > 256 || (listCapacity && sdkTarget !== 'candidate')) throw Error('listCapacity requires a candidate target and 0–256 slots');
  const target = sdkTarget === 'candidate'
    ? {...descriptor,optionsRevision:descriptor.optionsRevision+'-webgl2-2.57.1-sdk-candidate'+(listCapacity ? '-rows-'+listCapacity : '')} : descriptor;
  const catalog = await inspectRive(bytes);
  const occurrence = selection.artboardOccurrence ?? 0;
  const name = selection.artboard ?? (selection.artboardOccurrence === undefined ? catalog.boards[0]?.name : '');
  const board = catalog.boards.filter(item => item.name === name)[occurrence];
  if (!Number.isSafeInteger(occurrence) || occurrence < 0 || !board ||
      (selection.animation && !board.animations.includes(selection.animation)) ||
      (selection.stateMachine && !board.stateMachines.includes(selection.stateMachine))) throw Error('The selected Rive source target is missing or ambiguous.');
  const files = new Map(attachments.map(f => [f.id, f]));
  const assetManifest = [];
  for (const r of catalog.resources.filter(r => !r.embedded)) {
    const file = files.get(r.id);
    if (!file || !file.licenseId?.trim()) throw Error('Missing local resource or license: ' + r.name + ' (#' + r.id + ')');
    if (file.bytes.byteLength > RIVE_IMPORT_HARD_LIMITS.oneAssetBytes) throw Error('Resource exceeds byte budget: ' + r.name);
    const digest = await sha256(file.bytes);
    assetManifest.push({assetId:r.id, revision:digest, sha256:digest, byteLength:file.bytes.byteLength, mimeType:file.mimeType, licenseId:file.licenseId, allowedUse:'local editor conversion'});
  }
  if (options.includeLiveSource && catalog.resources.some(r=>!r.embedded))
    throw Error('Live playback requires embedded resources.');
  let scripts;
  const result = await convertRivBytesToHya(bytes, {selection,includeLiveSource:options.includeLiveSource,
    importer:{assetManifest, allowedHostedOrigins:['https://public.rive.app'], assetResolver:{resolve:({assetId})=>files.get(assetId)}},
    capabilityEvaluator:{descriptor:target,evaluate:request=>evaluate(request,{descriptor:target,sdkTarget,listCapacity,onScripts:rows=>{scripts=rows;},
      ...(sdkTarget==='candidate' && {referenceRuntime:'2.57.1',referenceBackend:'webgl2'}),
      assetLicense:id=>files.get(id)?.licenseId ?? 'NOASSERTION'})}});
  if (!result.manifest.composition && !options.includeLiveSource) throw Error('The source produced no playable HYA composition. ' + result.report.diagnostics.map(d=>d.message).join(' '));
  const delivery=scriptDelivery(scripts,options);
  options.onScriptDelivery?.(delivery);
  return result.packageBytes;
}
