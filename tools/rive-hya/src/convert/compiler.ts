import { AnimationExtensionRegistry, encodeAnimationBinary, parseAnimation } from '@haiyue/animation-spec';
import type { AnimationDocument, AnimationResource, AnimationTrack } from '@haiyue/animation-spec';
import { parseResponsiveLayoutDocument, parseHyaStateMachineV2, parseHyaDataBinding, parseHyaInteraction,
  parseHyaSemantics, parseHyaAudioEvents, encodeHyaComposition } from '@haiyue/animation-spec/hya-production';
import type { AdaptedRiveConversion } from './adapter.js';
import type { RiveConversionDiagnostic, RiveNeutralCapability } from './types.js';
import type { PreparedRiveAssets } from './package.js';
import { conversionFail } from './diagnostics.js';
import { canonicalClone, compareUtf8, stableJsonBytes } from './stable.js';

export interface CompiledRiveFile { readonly path: string; readonly mediaType: string; readonly bytes: Uint8Array; }
export interface CompiledRiveConversion { readonly hyaBytes: Uint8Array; readonly files: readonly CompiledRiveFile[]; readonly diagnostics: readonly RiveConversionDiagnostic[]; }

const CAPABILITY_EXTENSION: Readonly<Partial<Record<RiveNeutralCapability, string>>> = Object.freeze({
  'deformable-rig': 'org.haiyue.deformable-mesh-2d@2',
  'responsive-layout': 'org.haiyue.layout-2d@1',
  'state-machine': 'org.haiyue.animation-state-machine@2',
  'data-binding': 'org.haiyue.data-binding@1',
  interaction: 'org.haiyue.interaction@1',
  semantics: 'org.haiyue.semantics@1',
  'audio-events': 'org.haiyue.audio-events@1',
  'sandbox-script': 'org.haiyue.sandboxed-animation-script@1',
});

const CORE_EXTENSION_IDS = new Set([
  'org.haiyue.vector-shape@1',
  'org.haiyue.vector-stroke@1',
  'org.haiyue.vector-path-morph@1',
]);

export function compileRiveNeutralPlan(adapted: AdaptedRiveConversion, bakedTracks: readonly AnimationTrack[], preparedAssets: PreparedRiveAssets): CompiledRiveConversion {
  const base = canonicalClone(adapted.evaluation.baseDocument, '$.evaluation.baseDocument');
  const artifactFiles: CompiledRiveFile[] = [];
  const extensionDocuments: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  const capabilitySeen = new Set<RiveNeutralCapability>();
  for (let index = 0; index < adapted.artifacts.length; index++) {
    const artifact = adapted.artifacts[index]!;
    const path = `$.evaluation.artifacts[${index}].document`;
    validateCapabilityDocument(artifact.capability, artifact.document, path);
    const extension = CAPABILITY_EXTENSION[artifact.capability];
    if (extension) {
      if (capabilitySeen.has(artifact.capability)) conversionFail('E_RIVE_CONVERT_FORMAT', 'Only one document is allowed for this versioned HYA capability.', path);
      capabilitySeen.add(artifact.capability);
      extensionDocuments[extension] = canonicalClone(artifact.document, path);
    }
    artifactFiles.push(Object.freeze({
      path: `sidecars/${artifact.capability}/${artifact.id}.json`,
      mediaType: capabilityMediaType(artifact.capability),
      bytes: stableJsonBytes(artifact.document),
    }));
  }

  const used = new Set(base.extensionsUsed ?? []);
  const required = new Set(base.extensionsRequired ?? []);
  const baseExtensions = { ...(base.extensions ?? {}) };
  for (const id of [...used, ...required]) {
    if (!CORE_EXTENSION_IDS.has(id)) conversionFail('E_RIVE_CONVERT_UNSUPPORTED', `Base HYA declares an extension not owned by the neutral core: ${id}.`, '$.evaluation.baseDocument.extensionsUsed');
  }
  for (const [id, document] of Object.entries(extensionDocuments)) { used.add(id); required.add(id); baseExtensions[id] = document; }
  const resources = rewriteAssetResources(base.resources ?? [], preparedAssets);
  const tracks = [...(base.tracks ?? []), ...bakedTracks];
  rejectDuplicateTracks(tracks);
  const document: AnimationDocument = {
    ...base,
    resources,
    tracks,
    extensionsUsed: [...used].sort(compareUtf8),
    extensionsRequired: [...required].sort(compareUtf8),
    extensions: baseExtensions,
  };
  const registry = createConverterExtensionRegistry(extensionDocuments);
  try {
    parseAnimation(document, { extensions: registry });
    const encoded = encodeAnimationBinary(document, { extensions: registry });
    parseAnimation(encoded, { extensions: registry });
    const hyaBytes = new Uint8Array(encoded);
    let composition: CompiledRiveFile | undefined;
    const diagnostics: RiveConversionDiagnostic[] = [];
    try {
      composition = compileComposition(base, resources, tracks, extensionDocuments, adapted.evaluation.independentTimeline === true);
    } catch (error) {
      // The optional public-player envelope has its own admission limits; preserve a valid standalone core.
      if (!(error instanceof Error) || !('code' in error) || !String(error.code).startsWith('E_HYA_COMPOSITION_')) throw error;
      diagnostics.push({severity: 'warning', code: 'E_RIVE_CONVERT_UNSUPPORTED', path: '$.composition', message: String(error.code) + ': ' + error.message});
    }
    return Object.freeze({
      hyaBytes, diagnostics,
      files: Object.freeze([
        Object.freeze({ path: 'animation.hya', mediaType: 'application/vnd.haiyue.animation', bytes: hyaBytes }),
        ...(composition ? [composition] : []),
        ...artifactFiles.sort((left, right) => compareUtf8(left.path, right.path)),
      ]),
    });
  } catch (error) {
    conversionFail('E_RIVE_CONVERT_FORMAT', `Compiled HYA failed its binary round-trip: ${error instanceof Error ? error.message : String(error)}`, '$.evaluation.baseDocument', undefined, error);
  }
}

/** The public player owns each capability once. The v3 payload remains independently readable. */
function compileComposition(base: AnimationDocument, resources: readonly AnimationResource[], tracks: readonly AnimationTrack[], documents: Record<string, unknown>, independentTimeline: boolean): CompiledRiveFile {
  // Composition negotiation enforces these required capabilities before the production core executor runs.
  const core = { ...base, extensionsRequired: [], resources, tracks: [...tracks] };
  const parts: Array<{ id: string; extension: string; required: boolean; requires: string[]; dependencies: string[]; document: unknown }> = [
    { id: 'core', extension: 'org.haiyue.animation-core@1', required: true, requires: [...(base.extensionsRequired ?? [])], dependencies: [], document: core },
  ];
  const targets: Array<{id: string; part: string; kind: string; address: string[]}> = [];
  const boundNodes = new Set<string>();
  const nodeIds = new Set(core.nodes.map(node => node.id));
  const dataDocument = documents['org.haiyue.data-binding@1'];
  const targetIds = new Set(dataDocument ? parseHyaDataBinding(dataDocument).bindings.map(binding => binding.target) : []);
  const dataDependencies = new Set<string>();
  const addressTarget = (part: string, kind: string, address: string[]) => {
    const id = address.join('/');
    if (targetIds.has(id)) {
      targets.push({id, part, kind, address});
      dataDependencies.add(part);
    }
  };
  for (const [capability, extension] of Object.entries(CAPABILITY_EXTENSION)) {
    const document = extension && documents[extension];
    if (!extension || !document) continue;
    if (capability === 'state-machine') {
      const state = parseHyaStateMachineV2(document);
      // An interactive artboard lives until its owner is disposed. SDK 0.3.0 samples
      // core nodes against absolute composition time, independently of the clip clocks.
      core.duration = Number.MAX_SAFE_INTEGER;
      if (!independentTimeline) {
        const owned = new Set(state.channels.map(c => c.target + '/' + c.path));
        core.tracks = core.tracks.filter(t => !owned.has(t.node + '/' + (t.property === 'opacity' ? 'opacity' : 'transform.' + t.property)));
      }
      for (const channel of state.channels) {
        if (nodeIds.has(channel.target)) boundNodes.add(channel.target);
      }
      for (const machine of state.stateMachines) for (const input of machine.inputs) addressTarget(capability, 'state-input', [machine.id, input.id]);
    } else if (capability === 'semantics') {
      for (const node of parseHyaSemantics(document).nodes) if (nodeIds.has(node.target)) boundNodes.add(node.target);
    } else if (capability === 'audio-events') {
      for (const cue of parseHyaAudioEvents(document).cues) targets.push({id:cue.id,part:capability,kind:'audio-cue',address:[cue.id]});
    } else if (capability === 'responsive-layout') {
      for (const board of parseResponsiveLayoutDocument(document).artboards) for (const node of board.nodes) addressTarget(capability, 'layout-node', [board.id, node.id]);
    }
    const dependencies = ['core'];
    if (capability === 'semantics' && parseHyaSemantics(document).nodes.some(node => node.target.startsWith('rive-semantic/'))) {
      dependencies.push('interaction');
    }
    if (capability === 'interaction') {
      const interaction = parseHyaInteraction(document);
      for (const id of new Set(interaction.listeners.filter(l=>l.event==='semantic-action').map(l=>l.target))) {
        targets.push({id:'rive-semantic/'+id,part:capability,kind:'interaction-target',address:[id]});
      }
      for (const target of interaction.targets) if (target.id.startsWith('rive-event/'))
        targets.push({id:target.id,part:capability,kind:'interaction-target',address:[target.id]});
      const actions = interaction.listeners.flatMap(l => l.actions);
      if (actions.some(a => a.kind === 'state-input')) dependencies.push('state-machine');
      if (actions.some(a => a.kind === 'data-set' || a.kind === 'data-trigger')) dependencies.push('data-binding');
    }
    parts.push({ id: capability, extension, required: true, requires: [], dependencies, document });
  }
  for (const id of targetIds) if (nodeIds.has(id)) { boundNodes.add(id); dataDependencies.add('core'); }
  const data = parts.find(part => part.id === 'data-binding');
  if (data) data.dependencies.push(...[...dataDependencies].filter(id => !data.dependencies.includes(id)));
  for (const id of [...boundNodes].sort(compareUtf8)) targets.push({id, part: 'core', kind: 'animation-node', address: [id]});
  return {path: 'composition.json', mediaType: 'application/vnd.haiyue.composition+json',
    bytes: encodeHyaComposition({format: 'haiyue-composition', version: 1, parts, targets})};
}

function validateCapabilityDocument(capability: RiveNeutralCapability, document: unknown, path: string): void {
  if (capability === 'vector-visual' || capability === 'deformable-rig' || capability === 'sandbox-script') {
    conversionFail('E_RIVE_CONVERT_UNSUPPORTED', 'The installed SDK has no public validator for this sidecar: ' + capability, path);
  }
  try {
    switch (capability) {
      case 'responsive-layout': parseResponsiveLayoutDocument(document); return;
      case 'state-machine': parseHyaStateMachineV2(document); return;
      case 'data-binding': parseHyaDataBinding(document); return;
      case 'interaction': parseHyaInteraction(document); return;
      case 'semantics': parseHyaSemantics(document); return;
      case 'audio-events': parseHyaAudioEvents(document); return;
    }
  } catch (error) {
    conversionFail('E_RIVE_CONVERT_FORMAT', `${capability} artifact violates its frozen contract: ${error instanceof Error ? error.message : String(error)}`, path, undefined, error);
  }
}

function createConverterExtensionRegistry(documents: Readonly<Record<string, unknown>>): AnimationExtensionRegistry {
  const registry = new AnimationExtensionRegistry();
  for (const id of CORE_EXTENSION_IDS) registry.register({ id });
  for (const id of Object.keys(documents)) registry.register({
    id,
    validateDocument(data, context) {
      const capability = (Object.entries(CAPABILITY_EXTENSION).find(([, extension]) => extension === id)?.[0]) as RiveNeutralCapability | undefined;
      if (capability === undefined) return context.fail('Converter extension dispatch is missing.');
      try { validateCapabilityDocument(capability, data, context.path); }
      catch (error) { context.fail(error instanceof Error ? error.message : String(error)); }
    },
  });
  return registry;
}

function rewriteAssetResources(resources: readonly AnimationResource[], prepared: PreparedRiveAssets): readonly AnimationResource[] {
  const referenced = new Set<string>();
  const result = resources.map((resource, index) => {
    if (!resource.uri.startsWith('asset:')) return Object.freeze({ ...resource });
    const id = resource.uri.slice('asset:'.length);
    const asset = prepared.byId.get(id);
    if (!asset) conversionFail('E_RIVE_CONVERT_ASSET_MISSING', `HYA resource references missing asset "${id}".`, `$.evaluation.baseDocument.resources[${index}].uri`);
    referenced.add(id);
    return Object.freeze({ ...resource, uri: asset.path ?? asset.uri!, integrity: `sha256-${asset.sha256}`, mimeType: resource.mimeType ?? asset.mimeType });
  });
  for (const id of prepared.byId.keys()) if (!referenced.has(id)) conversionFail('E_RIVE_CONVERT_ASSET_MISSING', `Declared converter asset "${id}" is not referenced by the HYA document.`, '$.evaluation.assets');
  return Object.freeze(result);
}

function rejectDuplicateTracks(tracks: readonly AnimationTrack[]): void {
  const seen = new Set<string>();
  tracks.forEach((track, index) => {
    const key = `${track.node}\0${track.property}`;
    if (seen.has(key)) conversionFail('E_RIVE_CONVERT_FORMAT', 'HYA contains duplicate tracks for one node/property pair.', `$.tracks[${index}]`);
    seen.add(key);
  });
}

function capabilityMediaType(capability: RiveNeutralCapability): string { return `application/vnd.haiyue.${capability}+json`; }
