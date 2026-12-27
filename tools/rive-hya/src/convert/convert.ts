import type { ConvertRiveToHyaInput, ConvertRiveToHyaOptions, RiveConversionDiagnostic, RiveConversionLimits, RiveConversionProgress, RiveConversionReport, RiveConversionResult } from './types.js';
import { RIVE_OBJECTS } from '../import/registry.js';
import type { RiveObjectVisit } from '../import/types.js';
import { parseHyaDataBinding } from '@haiyue/animation-spec/hya-production';
import { RIVE_CONVERSION_HARD_LIMITS } from './types.js';
import { adaptRiveNeutralEvaluation } from './adapter.js';
import { sampleBakedTracks } from './adaptive-sampler.js';
import { compileRiveNeutralPlan } from './compiler.js';
import { assembleRivePackage, prepareRiveAssets } from './package.js';
import { asConversionError, conversionFail, throwIfAborted } from './diagnostics.js';
import { sha256, stableJsonBytes } from './stable.js';

export async function convertRiveToHya(input: ConvertRiveToHyaInput, options: ConvertRiveToHyaOptions = {}): Promise<RiveConversionResult> {
  const signal = options.signal ?? new AbortController().signal;
  const limits = resolveLimits(options.limits);
  const mode = options.mode ?? 'strict';
  if (mode !== 'normal' && mode !== 'strict') conversionFail('E_RIVE_CONVERT_FORMAT', 'Conversion mode must be normal or strict.', '$.options.mode');
  const progress = (phase: RiveConversionProgress['phase'], completed: number, total: number): void => {
    throwIfAborted(signal);
    try { options.onProgress?.(Object.freeze({ phase, completed, total })); }
    catch (error) { conversionFail('E_RIVE_CONVERT_INTERNAL', 'Progress callback failed.', '$.options.onProgress', undefined, error); }
  };
  let sinkStarted = false;
  try {
    throwIfAborted(signal);
    progress('adapting', 0, 1);
    const neutralIrSha256 = await sha256(input.imported.irBytes);
    throwIfAborted(signal);
    const adapted = adaptRiveNeutralEvaluation(input, neutralIrSha256, limits, options.approvedExternalOrigins ?? []);
    progress('adapting', 1, 1);

    progress('sampling', 0, adapted.evaluation.bakedTracks.length);
    const bakedTracks = await sampleBakedTracks(adapted.evaluation.bakedTracks, options.evaluator, limits, signal);
    progress('sampling', adapted.evaluation.bakedTracks.length, adapted.evaluation.bakedTracks.length);

    const preparedAssets = await prepareRiveAssets(adapted, signal);
    throwIfAborted(signal);
    progress('compiling', 0, 1);
    const compiled = compileRiveNeutralPlan(adapted, bakedTracks, preparedAssets);
    progress('compiling', 1, 1);

    progress('packaging', 0, 1);
    const inputIdentity = Object.freeze({ rivSha256: input.imported.report.input.sha256, neutralIrSha256 });
    const visits = new Map(input.imported.report.objects.map(v => [v.neutralObjectId, v]));
    const diagnostics: RiveConversionDiagnostic[] = [...compiled.diagnostics, ...unmappedBindings(input)];
    for (const warning of adapted.evaluation.warnings ?? []) {
      const visit = visits.get(warning.objectId)!;
      diagnostics.push({severity:'warning', code:'E_RIVE_CONVERT_UNSUPPORTED', path: '$.objects[' + visit.sourceObjectIndex + ']',
        source:{objectIndex:visit.sourceObjectIndex, objectTypeKey:visit.sourceTypeKey}, message:warning.message});
    }
    const files = [...compiled.files];
    if (input.liveSource) {
      const {artboard,stateMachine,bytes} = input.liveSource;
      const source = Uint8Array.from(bytes);
      if (!artboard || !stateMachine || await sha256(source) !== inputIdentity.rivSha256 ||
          preparedAssets.entries.some(entry=>entry.kind==='external')) {
        conversionFail('E_RIVE_CONVERT_ASSET_INTEGRITY', 'Expected the original self-contained live source.', '$.liveSource');
      }
      files.push({path:'runtime/source.riv',mediaType:'application/octet-stream',bytes:source},
        {path:'runtime/selection.json',mediaType:'application/json',bytes:stableJsonBytes({artboard,stateMachine})});
    }
    const assembled = await assembleRivePackage(files, preparedAssets, adapted, inputIdentity, limits, signal, diagnostics);
    const packageSha256 = await sha256(assembled.packageBytes), hyaSha256 = await sha256(compiled.hyaBytes);
    throwIfAborted(signal);
    const report: RiveConversionReport = Object.freeze({
      schema: 'haiyue-rive-hya-conversion-report', version: 1, mode, tuple: adapted.evaluation.tuple, input: inputIdentity,
      output: Object.freeze({ packageSha256, byteLength: assembled.packageBytes.byteLength, hyaSha256 }),
      featureLedger: adapted.featureLedger,
      coverage: Object.freeze({ objects: adapted.objectCount, properties: adapted.propertyCount, uncoveredObjects: 0, uncoveredProperties: 0 }),
      classification: adapted.evaluation.classification,
      diagnostics: Object.freeze(diagnostics),
    });
    const reportBytes = stableJsonBytes(report);
    progress('packaging', 1, 1);

    progress('complete', 1, 1);
    if (options.sink) {
      sinkStarted = true;
      try {
        await options.sink.stage('animation.hyapkg', assembled.packageBytes, signal); throwIfAborted(signal);
        await options.sink.stage('manifest.json', assembled.manifestBytes, signal); throwIfAborted(signal);
        await options.sink.stage('conversion-report.json', reportBytes, signal); throwIfAborted(signal);
        await options.sink.commit(signal);
        sinkStarted = false;
      } catch (error) {
        if (asConversionError(error, '$.options.sink').code === 'E_RIVE_CONVERT_ABORTED') throw error;
        conversionFail('E_RIVE_CONVERT_ATOMIC_COMMIT', 'Atomic conversion output failed before commit completed.', '$.options.sink', undefined, error);
      }
    }
    return Object.freeze({
      hyaBytes: compiled.hyaBytes,
      packageBytes: assembled.packageBytes,
      manifest: assembled.manifest,
      manifestBytes: assembled.manifestBytes,
      report,
      reportBytes,
    });
  } catch (error) {
    if (sinkStarted && options.sink) {
      try { await options.sink.abort(error); }
      catch (abortError) { throw asConversionError(abortError, '$.options.sink.abort'); }
    }
    throw asConversionError(error, '$.convertRiveToHya');
  }
}

const converterNames = new Set<string>(RIVE_OBJECTS.filter(o => o.lineage.includes('DataConverter')).map(o => o.name));

function unmappedBindings({ imported, evaluation }: ConvertRiveToHyaInput): RiveConversionDiagnostic[] {
  const mapped = new Set(evaluation.artifacts
    .filter(a => a.capability === 'data-binding' && parseHyaDataBinding(a.document).bindings.length > 0)
    .map(a => a.id));
  const covered = new Set(evaluation.coverage.filter(c => c.artifactId && mapped.has(c.artifactId)).map(c => c.objectId));
  const objects = new Map(imported.ir.objects.map(obj => [obj.id, obj]));
  const diagnostics: RiveConversionDiagnostic[] = [];
  const mounted = evaluation.mountedArtboards && new Set(evaluation.mountedArtboards);
  const converters = imported.report.objects.filter(o => converterNames.has(o.sourceName));
  function numberField(visit: RiveObjectVisit, name: string): number | undefined {
    const field = visit.properties.find(p => p.sourceName === name)?.neutralFieldIds[0];
    const key = objects.get(visit.neutralObjectId)?.properties.find(p => p.id === field)?.value;
    return key && 'value' in key && typeof key.value === 'number' ? key.value : undefined;
  }
  let inactiveAction = false;
  let board: string | undefined;
  let owner: RiveObjectVisit | undefined;
  for (const visit of imported.report.objects) {
    if (visit.sourceName === 'Artboard') board = visit.neutralObjectId;
    if (visit.sourceName !== 'DataBindContext') {
      owner = visit;
      if (!mounted || (board && !mounted.has(board))) { inactiveAction = false; continue; }
      if (inactiveAction && visit.sourceName.startsWith('BindableProperty')) continue;
      inactiveAction = false;
      if (['StateMachineListenerSingle','ListenerInputTypeEvent'].includes(visit.sourceName) &&
          numberField(visit,'listenerTypeValue') === 5 && !visit.properties.some(p => p.sourceName === 'eventId' && p.neutralFieldIds.length)) {
        // A grouped listener may have another, working input. Only a single
        // listener makes the following bound action unreachable.
        inactiveAction = visit.sourceName === 'StateMachineListenerSingle';
        diagnostics.push({severity:'warning',code:'E_RIVE_CONVERT_UNSUPPORTED',
          path: `$.objects[${visit.sourceObjectIndex}]`,
          source:{objectIndex:visit.sourceObjectIndex,objectTypeKey:visit.sourceTypeKey},
          message:`Inactive event input ${visit.neutralObjectId} has no eventId. No name-based fallback.`});
      }
      continue;
    }
    if (covered.has(visit.neutralObjectId)) continue;
    const propertyKey = numberField(visit,'propertyKey');
    // A bare numeric converter writes only numeric fields in the reference
    // runtime. A group ending in ToString is a different, executable binding.
    const numericText = mounted && owner?.sourceName === 'TextValueRun' && propertyKey === 268 &&
      !numberField(visit,'flags') && converters[numberField(visit,'converterId') ?? -1]?.sourceName === 'DataConverterFormula';
    diagnostics.push({
      severity: 'warning', code: 'E_RIVE_CONVERT_UNSUPPORTED', path: `$.objects[${visit.sourceObjectIndex}]`,
      source: { objectIndex: owner?.sourceObjectIndex, objectTypeKey: owner?.sourceTypeKey, propertyKey },
      message: mounted && board && !mounted.has(board)
        ? `Inactive binding ${visit.neutralObjectId} outside selected artboard hierarchy.`
        : inactiveAction && owner?.sourceName.startsWith('BindableProperty')
        ? `Inactive event action ${visit.neutralObjectId} has no source eventId.`
        : numericText
        ? `Inactive numeric formula ${visit.neutralObjectId} targets text without a string converter. The authored text is retained.`
        : `Binding ${visit.neutralObjectId} to ${owner?.sourceName} ${owner?.neutralObjectId}, property ${propertyKey ?? 'unknown'}, has no executable HYA mapping for this source topology.`,
    });
  }
  return diagnostics;
}

function resolveLimits(overrides: Partial<RiveConversionLimits> | undefined): RiveConversionLimits {
  const result = { ...RIVE_CONVERSION_HARD_LIMITS };
  if (!overrides) return Object.freeze(result);
  for (const key of Object.keys(overrides)) if (!(key in result)) conversionFail('E_RIVE_CONVERT_FORMAT', `Unknown conversion limit "${key}".`, `$.options.limits.${key}`);
  for (const key of Object.keys(result) as (keyof RiveConversionLimits)[]) {
    const value = overrides[key];
    if (value === undefined) continue;
    if (!Number.isSafeInteger(value) || value < 0 || value > RIVE_CONVERSION_HARD_LIMITS[key]) {
      conversionFail('E_RIVE_CONVERT_LIMIT', `${key} override must be an integer in [0, ${RIVE_CONVERSION_HARD_LIMITS[key]}].`, `$.options.limits.${key}`);
    }
    result[key] = value;
  }
  return Object.freeze(result);
}
