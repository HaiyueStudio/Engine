import {createFontMetrics, styleAxes, styleFeatures} from './font-metrics.mjs';
import {lowerCanvas} from './gpu-canvas.mjs';
import {lowerSemanticNodes} from './semantic-nodes.mjs';
import {measurePath,transformGlyphRun} from './glyph-transform.mjs';
import {editableLayout} from './editable-text.mjs';
import {drawRulePlan} from './draw-rules.mjs';
import {eventAudioDocument} from './event-audio.mjs';
import {lowerCollections,prepareCategoryTemplates} from './collection-programs.mjs';
import {entryModelTracks} from './entry-model-tracks.mjs';
import {compileFlowBoxes,resolveRiveGrid} from './flow-layout.mjs';
import {lowerWeightedPaths} from './weighted-paths.mjs';
import {attachBoneConstraints} from './bone-constraints.mjs';
import {layoutChannelName} from './flow-layout.mjs';
import {lowerConvertedText} from './converted-text.mjs';
import {numericExpression} from './computed-numbers.mjs';
import {addExternalStateInputs} from './state-inputs.mjs';
/**
 * Device-side source-neutral evaluator used by the G11 production gateway.
 * It preserves every imported field in HYA node metadata and maps the common
 * transform/canvas vocabulary into executable HYA core fields. Behavioral
 * parity remains the responsibility of the differential trace; this provider
 * never manufactures a pass result.
 */
import {scalarBindings, riveBindingPath, lowerBoundGrid, lowerBoundCore, geometryBindings} from './bound-properties.mjs';
import {lowerNestedBindings,resolveManifestBindings} from './nested-bindings.mjs';
import {converterRecords,converterTable,isFileAsset,modelCallbacks,scriptPrograms} from './live-conditions.mjs';
import {preparePowerCurves,lowerPowerBindings,lowerResize} from './power-curves.mjs';
import {planScriptDraw,installDrawLayers} from './script-artboard.mjs';
import {lowerBoundTimeline} from './bound-timeline.mjs';
import {eventDescriptor,followBoundTargets,mergeNestedListeners, compileGraph,entryAnimations,boundPointerGraph,standaloneModelListeners,parseMachines,scopeMotion,inputIds} from './source-graph.mjs';

export async function evaluate(request, context) {
  if (!request?.imported?.ir || !request?.imported?.report || typeof request.inputIrSha256 !== 'string') {
    throw new TypeError('Capability evaluation request is incomplete.');
  }
  const { ir, report } = request.imported;
  const shared=context.visualTemplate;
  const visits = shared?.visits ?? new Map(report.objects.map(value => [value.neutralObjectId, value]));
  const objects = shared?.objects ?? new Map(ir.objects.map(value => [value.id, value]));
  const artboards = ir.artboards.map(id => ({ object: objects.get(id), visit: visits.get(id) })).filter(value => value.object && value.visit);
  const requestedBoard = request.selection?.artboard;
  const occurrence = request.selection?.artboardOccurrence;
  const boardName = value => namedFields(value.object, value.visit).name ?? '';
  const artboard = requestedBoard === undefined && occurrence === undefined ? artboards[0]
    : artboards.filter(value => boardName(value) === (requestedBoard ?? ''))[occurrence ?? 0];
  if (!artboard && (requestedBoard !== undefined || occurrence !== undefined)) throw new Error('Unknown artboard: ' + (requestedBoard ?? '') + ' #' + (occurrence ?? 0));
  if (!artboard) throw new Error('Neutral IR contains no selectable artboard.');
  const artboardFields = namedFields(artboard?.object, artboard?.visit);
  const canvas = {
    width: positive(artboardFields.width, 800),
    height: positive(artboardFields.height, 600),
    coordinateSystem: 'screen-y-down',
  };
  const assets = shared?.assets ?? annotateEmbeddedAssets(
    await mapEmbeddedAssets(ir.resolvedResources, request.imported.assets, context.assetLicense),
    report,
    objects,
  );
  const resourceByAssetIndex = createResourceByAssetIndex(report, assets);
  const layoutWarnings=[];
  const candidate = context.sdkTarget === 'candidate';
  if (!candidate && artboardFields.clip===false) layoutWarnings.push({objectId:artboard.object.id,
    message:'The author permits drawing outside the root artboard. The converted composition does not express unclipped contain presentation.'});
  const hasFonts = candidate && report.objects.some(visit => visit.sourceName === 'FontAsset');
  const fonts=shared?.fonts ?? createFontMetrics(resourceByAssetIndex,layoutWarnings,
    hasFonts ? await import('harfbuzzjs') : undefined);
  const records = shared?.records ?? report.objects.map((visit,index)=>({index,visit,object:objects.get(visit.neutralObjectId),
    fields:namedFields(objects.get(visit.neutralObjectId),visit)}));
  if(candidate && !shared) resolveManifestBindings(records);
  const programs = shared?.programs ?? await scriptPrograms(records);
  const hierarchy = await buildExpandedComponentHierarchy(
    report,
    objects,
    ir.artboards,
    artboard.object.id,
    request.selection?.animation,
    request.selection?.stateMachine,
    fonts,
    programs,
    records,
    // Static templates borrow live rows from the enclosing pool. Expanding
    // the reserve again here multiplies the layout tree by the pool size.
    candidate && !shared, context.listCapacity ?? 0,
  );
  if(candidate&&!shared)prepareCategoryTemplates(request,programs,hierarchy,records);
  const boundDimensions=shared?.boundDimensions??new Set();
  if(candidate) for(const entry of hierarchy.entries) {
    if(entry.sourceName==='ScriptedPathEffect') {
      entry.scriptedDash=programs.get(entry.fields.scriptAssetId??0)?.kind==='scripted-dash';
      entry.swapsCubicHandles=programs.get(entry.fields.scriptAssetId??0)?.kind==='swap-cubic-handles';
    }
  }
  if(candidate&&!shared){
    let owner;
    for(const visit of report.objects){
      if(visit.sourceName!=='DataBindContext'){owner=visit;continue;}
      if(['LayoutComponent','Artboard'].includes(owner?.sourceName)&&
          [7,8].includes(namedFields(objects.get(visit.neutralObjectId),visit).propertyKey))
        boundDimensions.add(owner.neutralObjectId);
    }
  }
  if(candidate) for(const host of hierarchy.entries) {
    if(host.sourceName!=='ScriptedLayout' || programs.get(host.fields.scriptAssetId??0)?.kind!=='checker-grid') continue;
    const box=hierarchyParentEntry(hierarchy,host), board=box && hierarchyParentEntry(hierarchy,box);
    if(board?.sourceName!=='Artboard') continue;
    const style=localEntry(hierarchy.entries,board,board.fields.styleId);
    if(style?.liveFields) {
      board.keyedLayoutSize=true;
      style.stateLayout=true;
      style.gridPadding=true;
    }
  }
  if (candidate && !shared) hierarchy.powerCurves=preparePowerCurves(records,programs,hierarchy);
  const flowBoxes=candidate?compileFlowBoxes(hierarchy,boundDimensions):new Map();
  // An animated list shares fractional corners with the surrounding flex boxes.
  // Rasterize their closed paths together with the same winding coverage as the rows.
  const movingList=hierarchy.liveLists.some(list=>list.animatedLayout);
  const initiallyHidden = hierarchy.entries.filter(e => e.stateDisplay === false && e.nodeEligible !== false);
  for (const entry of initiallyHidden) entry.nodeEligible = false;
  applySimpleLayoutTransforms(hierarchy, candidate, resourceByAssetIndex, fonts);
  for (const entry of initiallyHidden) entry.nodeEligible = true;
  const selectedNodeIds = new Set(hierarchy.entries.map(value => value.sourceObjectId));
  const selectedDrawables = (ir.drawables ?? []).filter(id => selectedNodeIds.has(id));
  const drawableOrder = new Map(selectedDrawables.map((id, index) => [id, index]));
  const paintTargets = new Map();
  const boundColors=shared?.sampleStrokes ? new Set(shared.boundColors) : shared?.boundColors ?? new Set();
  // Preserve a draw for widths keyed from zero. This geometry is only used
  // to instantiate collection channels; the source clip supplies its width.
  if (shared?.sampleStrokes) for (const entry of hierarchy.entries) {
    if (shared.sampleStrokes.has(entry.objectId)) entry.fields.thickness=shared.sampleStrokes.get(entry.objectId);
    if (entry.sourceName==='SolidColor' && shared.sampleStrokes.has(hierarchy.entries.find(e=>
      e.scopeKey===entry.scopeKey && e.componentIndex===entry.fields.parentId)?.objectId)) boundColors.add(entry.sourceObjectId);
  }
  let bindingOwner;
  if (!shared) for(const visit of report.objects){
    if(visit.sourceName!=='DataBindContext'){bindingOwner=visit;continue;}
    if(bindingOwner?.sourceName==='SolidColor' && namedFields(objects.get(visit.neutralObjectId),visit).propertyKey===37)
      boundColors.add(bindingOwner.neutralObjectId);
  }
  // Pool templates snapshot a pose. A live ancestor's rotation or scale
  // prevents baking an artboard-space direction into a local paint.
  const timeline = shared ? undefined : await compileCoreTimeline(hierarchy, report, objects, request.selection?.animation, request.selection?.stateMachine);
  const translatedNodes = new Set(timeline?.tracks.filter(t=>t.property==='position').map(t=>t.node));
  const changingAxes = new Set(timeline?.tracks.filter(t=>t.property==='rotation' || t.property==='scale').map(t=>t.node));
  const fixedContours = Boolean(shared) || isolatedInventoryIcon(report, request.selection?.artboard);
  const vectorComponents = compileVectorComponents(hierarchy, candidate, paintTargets,boundColors,fixedContours,changingAxes,
    candidate && context.referenceRuntime === '2.40.0', shared?.foreground === true, !shared);
  const layoutEffects = lowerLayoutBackdropEffects(hierarchy, vectorComponents, objects, visits, candidate);
  const textPlans = new Map(), textShapers = new Map();
  const textComponents = compileTextComponents(hierarchy, resourceByAssetIndex, hasFonts ? {fonts,textPlans,textShapers,warnings:layoutWarnings} : undefined);
  // No outline can be shaped when the file contains only a name manifest.
  // Preserve the runs for inspection, without inventing a system font or
  // handing an unrenderable text component to the strict CPU font owner.
  if (candidate && !hasFonts) for (const entry of hierarchy.entries) {
    const text=textComponents.get(entry.objectId)?.[0];
    if (!text || text.fontResource) continue;
    const runs=hierarchy.entries.filter(n=>n.scopeKey===entry.scopeKey &&
      n.fields.parentId===entry.componentIndex && n.sourceName==='TextValueRun');
    if (runs.some(n=>n.liveFields) || !runs.length) continue;
    entry.unresolvedText=compact({text:text.text,languageId:entry.fields.languageId,
      runs:runs.map(r=>compact({text:r.fields.text??'',languageId:r.fields.languageId}))});
    layoutWarnings.push({objectId:entry.sourceObjectId,message:'Text has no font asset. Static runs retained without glyphs.'});
    textComponents.delete(entry.objectId);
  }
  if (candidate && !shared) {
    hierarchy.imageBindingOwners=new Set();
    let owner;
    for (const record of records) {
      if (record.visit.sourceName!=='DataBindContext') owner=record.visit;
      else if (owner?.sourceName==='Image' && record.fields.propertyKey===206 && !record.fields.flags &&
          record.fields.converterId===undefined) hierarchy.imageBindingOwners.add(owner.neutralObjectId);
    }
  }
  const imageComponents = compileImageComponents(hierarchy, resourceByAssetIndex, candidate, layoutWarnings);
  const clipMasks = compileImageClipMasks(hierarchy, candidate,
    id=>vectorComponents.has(id) || textComponents.has(id) || imageComponents.has(id));
  if (timeline) {
    await attachTextLayoutTracks(textComponents, hierarchy, report, objects, timeline.duration);
    await attachScopedVectorMorphs(vectorComponents, hierarchy, report, objects, timeline.duration);
  }
  // Binding compilation annotates list slots before their node extensions are copied.
  const capabilityArtifacts = shared ? undefined : compileCapabilityArtifacts(report, records, programs, hierarchy, request.selection, context.referenceRuntime, context.sdkTarget,paintTargets,textComponents,vectorComponents,resourceByAssetIndex);
  if (candidate && !shared) {
    const skipped=new Set(hierarchy.entries.filter(e=>e.sourceName==='IKConstraint' && !e.projectedAim).map(e=>e.sourceObjectId));
    for (const objectId of skipped) layoutWarnings.push({objectId,message:'IK group requires static bone parameters, positive link lengths and targets in an ancestor coordinate space.'});
  }
  const hierarchyByObjectId = new Map(hierarchy.entries.map(value => [value.objectId, value]));
  const strokeBoards = new Map(hierarchy.entries.filter(entry => entry.sourceName === 'Artboard')
    .map(entry => [entry.scopeKey, entry.objectId]));
  const orderedEntries = orderEntriesForRiveDrawStack(hierarchy.entries, drawableOrder, hierarchy.parentNodeByObjectId, candidate);
  const weightedPaths = candidate ? lowerWeightedPaths(hierarchy.entries,vectorComponents,layoutWarnings,vertexHandles,imageComponents) : new Map();
  const boneParents = new Map();
  function inheritsBone(id) {
    const chain = new Set();
    while (id && !chain.has(id) && !boneParents.has(id)) {
      const type = hierarchyByObjectId.get(id)?.sourceName;
      if (type === 'Bone' || type === 'RootBone') { boneParents.set(id,true); break; }
      chain.add(id);
      id = hierarchy.parentNodeByObjectId.get(id);
    }
    const found = boneParents.get(id) ?? false;
    for (const child of chain) boneParents.set(child,found);
    return found;
  }
  // Neutral fields describe the immutable source, not per-instance state.
  // In large boards preserve one copy for each source object and reference it
  // from later mounts to keep the binary metadata within the existing limit.
  const fieldOwners = new Map();
  function sourceFields(object,id) {
    if (candidate && orderedEntries.length > 10000 && object.properties.length) {
      const owner = fieldOwners.get(object.id);
      if (owner) return {neutralFieldsFrom:owner};
      fieldOwners.set(object.id,id);
    }
    return {neutralFields:Object.fromEntries(object.properties.map(p=>[p.id,p.value]))};
  }
  const nodes = orderedEntries.filter(value => value.nodeEligible !== false).map(entry => {
    const id = entry.objectId;
    const object = entry.object ?? objects.get(entry.sourceObjectId);
    const visit = entry.visit ?? visits.get(entry.sourceObjectId);
    if (!object || !visit) throw new Error(`Neutral node ${id} is absent from the imported object ledger.`);
    const fields = hierarchyByObjectId.get(id)?.fields ?? namedFields(object, visit);
    const parent = hierarchy.parentNodeByObjectId.get(id);
    const transform = compact({
      position: localPosition(fields),
      rotation: finite(fields.rotation),
      scale: pair(fields.scaleX ?? 1, fields.scaleY ?? 1),
      opacity: finite(fields.opacity),
    });
    return compact({
      id,
      name: string(fields.name),
      parent,
      transform: Object.keys(transform).length > 0 ? transform : undefined,
      components: [...(vectorComponents.get(id) ?? []), ...(textComponents.get(id) ?? []), ...(imageComponents.get(id) ?? [])],
      composite: clipMasks.compositeByTarget.get(id),
      effects: layoutEffects.get(id),
      extensions: {
        ...(candidate && vectorComponents.get(id)?.some(c => c.stroke?.transformMode === 'fixed')
          ? {strokeSpaceRoot: strokeBoards.get(entry.scopeKey),
             fixedStrokeComponents: vectorComponents.get(id).flatMap((component,index) =>
               component.stroke?.transformMode === 'fixed' ? [index] : [])} : {}),
        ...(candidate && id===hierarchy.artboardObjectId && hierarchy.artboardIdentities &&
          {artboardIdentities:hierarchy.artboardIdentities}),
        ...(entry.externalSlot && {artboardSlotV1:entry.externalSlot}),
        ...(entry.unresolvedText && {unresolvedTextV1:entry.unresolvedText}),
        ...(entry.semanticSize && {semanticSizeV1:entry.semanticSize}),
        ...(entry.rowChange && {rowChangeV1:entry.rowChange}),
        ...(entry.powerCurve && {powerCurveV1:entry.powerCurve}),
        ...(entry.passwordInitial!==undefined && {rivePasswordInitial:entry.passwordInitial}),
          ...(entry.riveKeyboard && {riveKeyboard:entry.riveKeyboard}),
        ...(entry.riveDrawOrder && {riveDrawOrder:entry.riveDrawOrder}),
        ...(textPlans.has(id) ? {shapedTextV1:textPlans.get(id)} : {}),
        ...(flowBoxes.has(id) ? {flowBoxV1:{...flowBoxes.get(id),size:[positive(fields.width,0),positive(fields.height,0)]}} : {}),
        ...(entry.displayBinding || entry.stateDisplay!==undefined ? {boundDisplayV1:true} : {}),
        ...(entry.flowPath ? {flowPathV1:entry.flowPath} : {}),
        ...(weightedPaths.has(id) ? {weightedPathV1:weightedPaths.get(id),compositeCoverage:true} : {}),
        ...(entry.imageMesh ? {texturedMeshV1:entry.imageMesh} : {}),
        ...(entry.boneAimProgram ? {boneAimProgramV1:entry.boneAimProgram} : {}),
        ...(entry.boneAim ? {boneAimV1:entry.boneAim} : {}),
        ...(entry.modelActionsV1 && {modelActionsV1:entry.modelActionsV1}),
        ...(entry.numberComparisons && {numberComparisons:entry.numberComparisons}),
        ...(entry.rootPlayback ? {rootPlayback:entry.rootPlayback} : {}),
        ...(entry.durationInputsV1 && {durationInputsV1:entry.durationInputsV1}),
        ...(entry.orderedBlends ? {orderedBlends:entry.orderedBlends} : {}),
        ...(entry.visibleOnEntry!==undefined && {visibleOnEntry:entry.visibleOnEntry}),
        ...(entry.visibleOnAnimationSeek!==undefined ? {visibleOnAnimationSeek:entry.visibleOnAnimationSeek} : {}),
        ...(entry.entryModelTracksV1 && {entryModelTracksV1:entry.entryModelTracksV1}),
        ...(entry.firstPoseLayers ? {firstPoseLayers:entry.firstPoseLayers} : {}),
        ...(entry.sourceLayerTiming ? {sourceLayerTiming:entry.sourceLayerTiming} : {}),
        ...(entry.paddingFit ? {paddingFit:entry.paddingFit} : {}),
        ...(((entry.animatedPose || candidate && inheritsBone(id)) && entry.sourceName === 'Shape') ||
          (candidate && context.referenceBackend==='webgl2' && fractionalFilledRectangle(entry,vectorComponents.get(id),translatedNodes.has(id)))
          ? {compositeCoverage:true} : {}),
        ...(candidate && (entry.effectStrokeCoverage || needsStrokeCoverage(entry, vectorComponents.get(id), clipMasks.compositeByTarget.get(id)))
          ? {outlineCoverage:true, compositeCoverage:true} : {}),
        ...(candidate && !shared && fixedContours && entry.sourceName === 'Shape' && {outlineCoverage:true,compositeCoverage:true}),
        // Fractional list rows need joint corner coverage, not independent edge ramps.
        ...(candidate && context.referenceBackend === 'webgl2' && (entry.visibleOnEntry !== undefined || entry.listItemBackground ||
          movingList && (entry.instanceDepth>0 || flowBoxes.has(id) && entry.sourceName==='LayoutComponent') && entry.solidLayoutRect) &&
          vectorComponents.get(id)?.some(c=>c.commands==='MLLLZ' && c.fill?.kind==='solid')
          ? {outlineCoverage:true,compositeCoverage:true} : {}),
        ...(entry.layoutStrokeCoverage ? {outlineCoverage:true,compositeCoverage:'rounded-stroke'} : {}),
        ...(entry.scriptFillDirection && {scriptFillDirection:entry.scriptFillDirection}),
        ...(candidate && entry.sourceName === 'Image' && {riveImageMipmaps:true, ...(entry.soloBox && {riveImageBaseLevel:true})}),
        ...(entry.mergedStrokeWidth ? {mergedStrokeWidth:entry.mergedStrokeWidth} : {}),
        ...(entry.listHitTargets ? {listHitTargets:entry.listHitTargets.map(target => ({part:"interaction",target}))} : {}),
        ...(entry.listSlots ? {listSlots:entry.listSlots} : {}),
        ...(entry.listCapacity && {listCapacity:entry.listCapacity}),
        ...(entry.collectionVariants && {collectionVariants:entry.collectionVariants}),
        ...(entry.rowPaint && context.referenceBackend === 'webgl2' &&
          vectorComponents.get(id)?.length === 1 && vectorComponents.get(id)[0].fill?.kind === 'solid' &&
          vectorComponents.get(id)[0].fill.color[3] === 1 && {rgba8PaintOpacity:true}),
        // Animated padding already owns the contained root's translation
        // and scale. Static flow containment must not overwrite its mixed pose.
        ...(candidate && !entry.paddingFit && entry.containHost?.flowParticipant && {flowContainV1:entry.containFit}),
        ...(entry.positionalList && {positionalList:true}),
        ...(entry.listFlow ? {listFlow:entry.listFlow} : {}),
        ...(candidate && id === artboard.object.id && artboardFields.clip === false ? {artboardPresentation:'unclipped-contain'} : {}),
        ...(candidate && (entry.sourceName === 'Text' || entry.sourceName === 'Shape') ? {outlineCoverage: context.referenceBackend === 'webgpu' ? 'msaa4' : true} : {}),
        ...(candidate && vectorComponents.has(id) && entry.fields.blendModeValue>=15 &&
          entry.fields.blendModeValue<=28 && entry.fields.blendModeValue!==24 && {paintBlendV1:entry.fields.blendModeValue}),
        ...(candidate && vectorComponents.get(id)?.some(component => component.feather) ? {riveFeather: true} : {}),
        ...(candidate && context.referenceBackend === 'webgl2' &&
          needsPaintDither(entry, vectorComponents.get(id)) ? {riveDither:true} : {}),
        ...(entry.sourceName === 'Shape' || entry.sourceName === 'Image' || entry.solidLayoutRect || entry.layoutStrokeCoverage ||
          candidate && context.referenceBackend === 'webgl2' && entry.sourceName === 'Artboard' && vectorComponents.has(id) ? {rectAntialias:!(entry.visibleOnEntry !== undefined && entry.sourceName === 'Shape' && context.referenceBackend === 'webgl2')} : {}),
        ...(candidate && context.referenceBackend === 'webgl2' && entry.instanceDepth>0 &&
          entry.sourceName==='Artboard' && vectorComponents.get(id)?.some(c=>c.commands==='MLLLZ' && c.fill?.kind==='solid') &&
          {outlineCoverage:true,compositeCoverage:true}),
        neutralFamily: object.family,
        ...sourceFields(object,id),
        neutralDrawable: drawableOrder.has(entry.sourceObjectId),
        ...(drawableOrder.has(entry.sourceObjectId) ? { neutralDrawOrder: drawableOrder.get(entry.sourceObjectId) } : {}),
      },
    });
  }).flatMap(node=>{
    const owner=hierarchyByObjectId.get(node.id);
    if (!owner?.imageVariants || !owner.collectionVariants) return [node];
    node.components=[];
    return [node,...owner.imageVariants.map(({node:id,component})=>({
      id:node.id+'::'+id,parent:node.id,components:[component],
      ...(node.extensions.riveImageMipmaps && {extensions:{riveImageMipmaps:true,rectAntialias:true}}),
    }))];
  }).concat(clipMasks.nodes);
  // Rive closes open contours for filling only. Z adds no morph coordinates.
  for (const node of nodes) for (const component of node.components ?? []) {
    if (component.fill && component.commands)
      component.commands = component.commands.replace(/([^Z])(?=M|$)/g, '$1Z');
  }
  for(const vertex of orderedEntries){
    if(vertex.splitTransforms && vertex.nodeEligible!==false)nodes.push({
      id:vertex.objectId+'-motion-y', parent:hierarchy.parentNodeByObjectId.get(vertex.objectId),
      extensions:{verticalMotionFor:vertex.objectId}});
    if(vertex.splitVertexAxes && vertex.nodeEligible!==false)nodes.push({id:vertexYNode(vertex),
      parent:hierarchy.parentNodeByObjectId.get(vertex.objectId),transform:{position:localPosition(vertex.fields)}});
  }
  // A row contributes graphics only. Never lower its script owners a second time.
  if (shared) return {baseDocument:{nodes,...(shared.sampleStrokes && {paintTargets}),
    measuredLayout:new Map(hierarchy.entries.filter(e=>e.sourceName==='LayoutComponent').map(e=>
      [e.objectId,[e.fields.width??0,e.fields.height??0]]))}};
  if (candidate) await lowerCollections({request,programs,hierarchy,records,nodes,textShapers,...capabilityArtifacts,
    template: async (artboard,animation,{foreground=false,sampleStrokes}={}) => (await evaluate({...request,selection:{artboard,animation}},
      {...context,visualTemplate:{objects,visits,assets,records,programs,boundColors,boundDimensions,fonts,foreground,sampleStrokes}})).baseDocument});
  // Script factories may declare lists that were empty in the imported model.
  if (candidate) lowerConvertedText(records,hierarchy,textComponents,capabilityArtifacts,programs,{textPlans,textShapers});
  if (candidate) materializeBoundRuns(hierarchy,textComponents,capabilityArtifacts);
  if (candidate) lowerScriptedGrids(records,hierarchy,nodes,programs,capabilityArtifacts);
  if (candidate && hierarchy.resolveOperand) {
    const groups=geometryBindings(records), byId=new Map(nodes.map(n=>[n.id,n]));
    const data=capabilityArtifacts.artifacts.find(a=>a.capability==='data-binding');
    // Rive world positions are relative to the node's owning artboard. The
    // player samples root-space transforms. They agree on identity mounts.
    function identityMount(board) {
      for (let node=board;node;node=hierarchyByObjectId.get(hierarchy.parentNodeByObjectId.get(node.objectId))) {
        const f=node.fields;
        if (!['Artboard','Node','Solo','NestedArtboard'].includes(node.sourceName) ||
            (node.liveFields && (!node.soloBinding || node.hasKeyedTransform)) || f.x || f.y || f.rotation ||
            (f.scaleX??1)!==1 || (f.scaleY??1)!==1 || node.listSlots || node.boneAim) return false;
        if (!node.instanceDepth && node.sourceName==='Artboard') return true;
      }
      return false;
    }
    const outcomes=new Map();
    for (const scope of hierarchy.bindingScopes) for (const slot of scope.slots.values()) {
      const group=groups.get(slot.sourceObjectId);
      if (!group) continue;
      const node=byId.get(slot.objectId), f=slot.fields;
      for (const {id,axis,field,world} of group) {
        const operand=hierarchy.resolveOperand(scope.modelPath,field);
        const ref=operand && hierarchy.resolvedModelPaths.get(JSON.stringify(operand.modelPath));
        const ok=!!(node && ref && operand.kind==='number' && data && (!world || identityMount(scope.slots.get(0))));
        outcomes.set(id,(outcomes.get(id)??true) && ok);
        if (!ok) continue;
        const geometry=node.extensions.geometryOutputsV1??={size:[f.width??0,f.height??0],
          origin:[f.originX??0,f.originY??0],outputs:[]};
        const path=[...ref.path,operand.property];
        // Pure text sinks and write-only world coordinates publish during this frame.
        // A feedback loop into the layout must retain the deferred barrier.
        const sinks=data.document.bindings.filter(b=>b.source.instance===ref.instance &&
          JSON.stringify(b.source.path)===JSON.stringify(path) && b.direction!=='write');
        const immediate=sinks.length ? sinks.every(b=>b.targetPath?.slice(-2).join('.')==='text.value') : world===true;
        geometry.outputs.push({axis,instance:ref.instance,path,...(immediate && {immediate:true})});
      }
    }
    for(const [id,ok] of outcomes) if(ok)
      capabilityArtifacts.coverageByObjectId.set(id,{capability:data.capability,artifactId:data.id});
  }
  const vectorVisualCount = countVectorShapeComponents(vectorComponents, clipMasks.nodes);
  const hasVectorVisuals = vectorVisualCount > 0;
  const hasTextVisuals = textComponents.size > 0;
  const hasImageVisuals = imageComponents.size > 0;
  const gpuCanvas = candidate && lowerCanvas(report,records,assets,canvas);
  if(gpuCanvas) {
    capabilityArtifacts.featureLedger.push({feature:gpuCanvas.feature,capability:'hya-core',representation:'native-semantic',count:1});
    capabilityArtifacts.warnings=capabilityArtifacts.warnings.filter(w=>!gpuCanvas.ids.has(w.objectId));
  }
  // Report executable callbacks separately from neutral metadata coverage.
  // Use the final diagnostics after specialized lowerings (including GPU canvas).
  if (context.onScripts) {
    const issues = new Map(capabilityArtifacts.warnings.map(w=>[w.objectId,w.message]));
    context.onScripts(records.filter(r=>/^Script(?:ed|Asset|ModuleAsset|Export)/.test(r.visit.sourceName)).map(({visit})=>{
      const id=visit.neutralObjectId, type=visit.sourceName;
      const reason=issues.get(id);
      const status=type==='ScriptAsset' ? 'asset' : reason ? 'unresolved' : 'lowered';
      return {id,type,status,...(reason && {reason})};
    }));
  }
  const coverage = ir.objects.map(object => ({
    objectId: object.id,
    propertyIds: object.properties.map(property => property.id),
    capability: capabilityArtifacts.coverageByObjectId.get(object.id)?.capability ?? 'hya-core',
    representation: 'native-semantic',
    ...(capabilityArtifacts.coverageByObjectId.get(object.id)?.artifactId
      ? { artifactId: capabilityArtifacts.coverageByObjectId.get(object.id).artifactId }
      : {}),
  }));
  return {
    format: 'haiyue-rive-neutral-capability-evaluation',
    version: 1,
    inputIrSha256: request.inputIrSha256,
    ...(context.sdkTarget === 'candidate' && request.selection?.animation ? {independentTimeline: true} : {}),
    tuple: context.descriptor,
    baseDocument: {
      format: 'haiyue-animation', version: '1.0',
      name: string(artboardFields.name) ?? 'Rive 7.' + report.input.minor + ' imported composition',
      canvas, duration: timeline.duration, endBehavior: timeline.endBehavior,
      resources: assets.map(asset => compact({
        id: `resource-${asset.id}`, type: resourceType(asset.detectedMimeType ?? asset.mimeType), uri: `asset:${asset.id}`, mimeType: asset.detectedMimeType ?? asset.mimeType,
        width: asset.width, height: asset.height,
      })),
      nodes,
      ...(timeline.tracks.length > 0 ? { tracks: timeline.tracks } : {}),
      ...(hasVectorVisuals ? {
        extensionsUsed: ['org.haiyue.vector-shape@1'],
        extensionsRequired: ['org.haiyue.vector-shape@1'],
      } : {}),
    },
    ...(candidate && {mountedArtboards:[...hierarchy.mounted]}),
    warnings: [...capabilityArtifacts.warnings,...layoutWarnings], artifacts: capabilityArtifacts.artifacts, coverage, bakedTracks: [], assets: assets.map(publicAsset),
    featureLedger: [{
      feature: 'neutral.metadata-preservation', capability: 'hya-core',
      representation: 'native-semantic', count: ir.objects.length,
    }, ...(hasVectorVisuals ? [{
      feature: 'vector.executable-core', capability: 'hya-core',
      representation: 'native-semantic', count: vectorVisualCount,
    }] : []), ...(hasTextVisuals ? [{
      feature: 'text-layout.executable-core', capability: 'hya-core',
      representation: 'native-semantic', count: [...textComponents.values()].reduce((sum, value) => sum + value.length, 0),
    }] : []), ...(hasImageVisuals ? [{
      feature: 'image.executable-core', capability: 'hya-core',
      representation: 'native-semantic', count: [...imageComponents.values()].reduce((sum, value) => sum + value.length, 0),
    }] : []), ...(timeline.tracks.length > 0 ? [{
      feature: 'timeline.executable-core', capability: 'hya-core',
      representation: 'native-semantic', count: timeline.tracks.length,
    }] : []), ...capabilityArtifacts.featureLedger],
    classification: { unclassifiedObjects: 0, unclassifiedProperties: 0, unclassifiedAssets: 0, unclassifiedScripts: 0 },
  };
}

export function countVectorShapeComponents(vectorComponents, generatedNodes = []) {
  const compiledCount = [...vectorComponents.values()].reduce((sum, value) =>
    sum + value.filter(component => component?.type === 'org.haiyue.vector-shape@1').length, 0);
  const generatedCount = generatedNodes.reduce((sum, node) =>
    sum + (node.components ?? []).filter(component => component?.type === 'org.haiyue.vector-shape@1').length, 0);
  return compiledCount + generatedCount;
}

// A nested artboard occupies its host's draw slot. Within a board Rive paints
// drawables in reverse serialized order; scopes must stay distinct for repeated instances.
export function orderEntriesForRiveDrawStack(entries, drawableOrder, parents, includeEmptyLists = false) {
  const scopes = Map.groupBy(entries, entry => entry.scopeKey);
  const hosted = new Map();
  const roots = [];
  for (const scope of scopes.values()) {
    const board = scope.find(entry => entry.sourceName === 'Artboard');
    const host = board && parents.get(board.objectId);
    if (!host) roots.push(scope);
    else {
      if (!hosted.has(host)) hosted.set(host, []);
      hosted.get(host).push(scope);
    }
  }
  const result = [];
  function emit(scope) {
    // Each artboard paints its own background before its drawable stack, including inside nested slots.
    const isDrawable = entry => entry.sourceName !== 'Artboard' &&
      (drawableOrder.has(entry.sourceObjectId ?? entry.objectId) || hosted.has(entry.objectId) ||
        (includeEmptyLists && entry.sourceName === 'ArtboardComponentList'));
    const reverseStack = scope.filter(isDrawable).sort((a, b) => b.componentIndex - a.componentIndex);
    // Rive injects a layout proxy after its serialized children. In painter order
    // that proxy paints the layout surface before the first descendant.
    const byId = new Map(scope.map(entry => [entry.objectId, entry]));
    const draws = [];
    const emitted = new Set();
    for (const entry of reverseStack) {
      const surfaces = [];
      const ancestors = new Set();
      for (let parent = byId.get(parents.get(entry.objectId)); parent;
        parent = byId.get(parents.get(parent.objectId))) {
        if (ancestors.has(parent)) throw Error("Cycle in drawable ancestry");
        ancestors.add(parent);
        if (parent.sourceName === 'LayoutComponent' && isDrawable(parent) && !emitted.has(parent)) surfaces.push(parent);
      }
      for (const surface of surfaces.reverse()) {draws.push(surface); emitted.add(surface);}
      if (!emitted.has(entry)) {draws.push(entry); emitted.add(entry);}
    }
    const plan = includeEmptyLists && drawRulePlan(scope,draws,parents);
    const board = scope.find(entry=>entry.sourceName==='Artboard');
    if (plan && board) board.riveDrawOrder = plan.descriptor;
    const painted = plan ? plan.order() : draws;
    let index = 0;
    for (const entry of scope) {
      const next = isDrawable(entry) ? painted[index++] : entry;
      result.push(next);
      for (const childScope of hosted.get(next.objectId) ?? []) emit(childScope);
    }
  }
  for (const scope of roots) emit(scope);
  return result;
}

export async function mapEmbeddedAssets(resolvedResources, candidates, assetLicense = 'NOASSERTION') {
  const hashes = await Promise.all(candidates.map(candidate => sha256(candidate.bytes)));
  const byObject = new Map(candidates.map((asset,index)=>[asset.objectId,index]));
  if (byObject.size !== candidates.length) throw Error('Duplicate resource identity');
  return resolvedResources.map((resource, resourceIndex) => {
    const candidateIndex = byObject.get(resource.objectId);
    const candidate = candidates[candidateIndex];
    if (!candidate || candidate.bytes.byteLength !== resource.byteLength ||
        candidate.mimeType !== resource.mimeType || hashes[candidateIndex] !== resource.contentSha256)
      throw new Error(`Resolved neutral resource ${resource.objectId} has no byte-exact embedded asset candidate.`);
    byObject.delete(resource.objectId);
    return {
      id: `embedded-${String(resourceIndex).padStart(6, '0')}`,
      neutralResourceObjectId: resource.objectId,
      kind: 'embedded', mimeType: resource.mimeType,
      bytes: Uint8Array.from(candidate.bytes), revision: resource.revision, contentSha256:resource.contentSha256,
      licenseId: typeof assetLicense === 'function' ? assetLicense(candidate.assetId) : assetLicense,
    };
  });
}

function namedFields(object, visit) {
  if (!object || !visit) return Object.create(null);
  const byId = new Map(object.properties.map(property => [property.id, property.value]));
  const output = Object.create(null);
  for (const property of visit.properties ?? []) {
    const value = property.neutralFieldIds?.length === 1 ? byId.get(property.neutralFieldIds[0]) : undefined;
    if (value && 'value' in value) output[property.sourceName] = value.value;
    else if (value?.type === 'color') output[property.sourceName] = value.rgba;
    else if (value?.type === 'bytes') output[property.sourceName] = value;
  }
  return output;
}

function annotateEmbeddedAssets(assets, report, objects) {
  const visits = new Map(report.objects.map(value => [value.neutralObjectId, value]));
  return assets.map(asset => {
    const visit = visits.get(asset.neutralResourceObjectId);
    const fields = namedFields(objects.get(asset.neutralResourceObjectId), visit);
    const detectedMimeType = sniffMimeType(asset.bytes, visit?.sourceName, asset.mimeType);
    const dimensions = imageDimensions(asset.bytes, detectedMimeType);
    return {
      ...asset, detectedMimeType,
      ...((visit?.sourceName === 'ImageAsset' && positive(fields.width, 0) > 0 && positive(fields.height, 0) > 0)
        ? { width: fields.width, height: fields.height }
        : dimensions ?? {}),
      sourceName: visit?.sourceName,
      sourceAssetName: string(fields.name),
      ...(visit?.sourceName === 'AudioAsset' ? { volume: finite(fields.volume) ?? 1 } : {}),
    };
  });
}

function imageDimensions(bytes, mimeType) {
  if (mimeType === 'image/png' && bytes.length >= 24) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (mimeType === 'image/jpeg') {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) { offset++; continue; }
      const marker = bytes[offset + 1];
      const length = bytes[offset + 2] * 256 + bytes[offset + 3];
      if (marker >= 0xc0 && marker <= 0xc3 && length >= 7) {
        return { height: bytes[offset + 5] * 256 + bytes[offset + 6], width: bytes[offset + 7] * 256 + bytes[offset + 8] };
      }
      offset += Math.max(2, length + 2);
    }
  }
  return null;
}

function publicAsset(asset) {
  const {
    width: _width, height: _height, detectedMimeType: _detectedMimeType,
    sourceName: _sourceName, sourceAssetName: _sourceAssetName, volume: _volume, contentSha256:_contentSha256,
    ...value
  } = asset;
  return value;
}

function createResourceByAssetIndex(report, assets) {
  const byObjectId = new Map(assets.map(asset => [asset.neutralResourceObjectId, asset]));
  const output = new Map(); let assetIndex = 0;
  for (const visit of report.objects) {
    if (!isFileAsset(visit.sourceName)) continue;
    const asset = byObjectId.get(visit.neutralObjectId);
    if (asset) output.set(assetIndex, { ...asset, resourceId: `resource-${asset.id}` });
    assetIndex++;
  }
  return output;
}

function sniffMimeType(bytes, sourceName, fallback) {
  if (sourceName === 'BlobAsset') return 'application/octet-stream';
  if (sourceName === 'ManifestAsset') return 'application/vnd.rive.manifest';
  if (sourceName === 'ShaderAsset') return 'application/vnd.rive.rstb';
  const value = bytes instanceof Uint8Array ? bytes : new Uint8Array();
  const ascii = (start, length) => String.fromCharCode(...value.subarray(start, start + length));
  if (value.length >= 8 && value[0] === 0x89 && ascii(1, 3) === 'PNG') return 'image/png';
  if (value.length >= 3 && value[0] === 0xff && value[1] === 0xd8 && value[2] === 0xff) return 'image/jpeg';
  if (value.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'image/webp';
  if (value.length >= 4 && ascii(0, 4) === 'OTTO') return 'font/otf';
  if (value.length >= 4 && value[0] === 0 && value[1] === 1 && value[2] === 0 && value[3] === 0) return 'font/ttf';
  if (value.length >= 4 && ['wOFF', 'wOF2'].includes(ascii(0, 4))) return ascii(0, 4) === 'wOF2' ? 'font/woff2' : 'font/woff';
  if (value.length >= 4 && ascii(0, 4) === 'OggS') return 'audio/ogg';
  if (value.length >= 3 && ascii(0, 3) === 'ID3') return 'audio/mpeg';
  if (value.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WAVE') return 'audio/wav';
  if (sourceName === 'FontAsset') return 'font/ttf';
  if (sourceName === 'AudioAsset') return 'audio/mpeg';
  return fallback;
}

// Static hairlines and layout borders otherwise become single-sample
// triangles. Reuse the existing screen-space coverage path for these strokes.
// Compound icons can combine closed contours and independent two-point lines.
function isStaticCurveStroke(commands) {
  return /[CQ]/.test(commands) && /^(?:M[LCQ]+Z|ML)+$/.test(commands);
}
export function needsStrokeCoverage(entry, components, composite) {
  if (composite || entry.animatedPose || components?.length !== 1) return false;
  const [{commands, fill, stroke, morph, modifiers, feather, innerFeather}] = components;
  if (!stroke || stroke.dash || stroke.gradient || stroke.widthTrack || stroke.transformMode ||
      morph || modifiers?.length || feather || innerFeather) return false;
  if (!fill && entry.sourceName === 'Shape' && isStaticCurveStroke(commands))
    return ['round','miter','bevel'].includes(stroke.lineJoin ?? 'miter');
  return entry.sourceName === 'Shape' && /^(ML)+$/.test(commands) &&
      stroke.lineCap === 'round' && stroke.lineJoin === 'round' ||
    entry.sourceName === 'LayoutComponent' && commands === 'MLLLZ' && stroke.lineJoin === 'miter';
}

export function applySimpleLayoutTransforms(hierarchy, measureNested = false, resources = new Map(), fonts = new Map()) {
  const entries = hierarchy.entries;
  const entryByObjectId = new Map(entries.map(entry => [entry.objectId, entry]));
  const relativeOffsets = new Map();
  const absoluteOffsets = [];
  for (const entry of entries.filter(value => value.nodeEligible !== false && value.sourceName === 'LayoutComponent')) {
    const style = localEntry(entries, entry, entry.fields.styleId);
    if (style?.sourceName === 'LayoutComponentStyle') {
      const parent = localEntry(entries, entry, entry.fields.parentId);
      if ((style.fields.positionTypeValue ?? 1) === 2) {
        absoluteOffsets.push({entry,parent,style});
        continue;
      }
      const x = resolveLayoutPosition(
        style.fields.positionLeft, style.fields.positionLeftUnitsValue,
        style.fields.positionRight, style.fields.positionRightUnitsValue,
        positive(parent?.fields.width, 0), positive(entry.fields.width, 0),
      );
      const y = resolveLayoutPosition(
        style.fields.positionTop, style.fields.positionTopUnitsValue,
        style.fields.positionBottom, style.fields.positionBottomUnitsValue,
        positive(parent?.fields.height, 0), positive(entry.fields.height, 0),
      );
      if (x !== undefined || y !== undefined) {
        relativeOffsets.set(entry, [x ?? 0, y ?? 0]);
      }
    }
  }
  resolvePercentLayoutSizes(entries);
  resolveHugLayoutSizes(entries, measureNested ? hierarchy.parentNodeByObjectId : undefined, entryByObjectId);
  for (const parent of entries.filter(value => value.nodeEligible !== false && (value.sourceName === 'LayoutComponent' || value.sourceName === 'Artboard'))) {
    syncNestedLayoutArtboardSize(hierarchy, parent, entryByObjectId);
    const style = localEntry(entries, parent, parent.fields.styleId);
    const children = entries.filter(value => value.scopeKey === parent.scopeKey
      && value.nodeEligible !== false
      && value.transformTarget === true
      && value.fields.parentId === parent.componentIndex
      // Layout-mode nested artboards expose their referenced artboard's Yoga
      // node directly. Leaf/node instances retain their authored transform and
      // do not advance the flex cursor.
      && LAYOUT_PARTICIPANT_TYPES.has(value.sourceName));
    if (style?.fields.layoutTypeValue === 1) {
      applyGridLayout(entries, parent, style, children);
      continue;
    }
    const direction = flexDirection(style);
    const row = direction === 2 || direction === 3;
    const reverse = direction === 1 || direction === 3;
    const wrap = style?.fields.flexWrapValue === 1;
    const parentWidth = positive(parent.fields.width, 0);
    const parentHeight = positive(parent.fields.height, 0);
    const padding = layoutEdges(style, 'padding', parentWidth, parentHeight);
    const border = layoutEdges(style, 'border', parentWidth, parentHeight);
    const gap = row
      ? layoutLength(style?.fields.gapHorizontal, style?.fields.gapHorizontalUnitsValue, parentWidth)
      : layoutLength(style?.fields.gapVertical, style?.fields.gapVerticalUnitsValue, parentHeight);
    const leading = row ? padding.left + border.left : padding.top + border.top;
    const trailing = row ? padding.right + border.right : padding.bottom + border.bottom;
    const crossLeading = row ? padding.top + border.top : padding.left + border.left;
    const crossTrailing = row ? padding.bottom + border.bottom : padding.right + border.right;
    const available = Math.max(0, (row ? parentWidth : parentHeight) - leading - trailing);
    const crossAvailable = Math.max(0, (row ? parentHeight : parentWidth) - crossLeading - crossTrailing);
    if (measureNested && !children.length && parent.sourceName === 'LayoutComponent') {
      layoutSoloOptions(entries, parent, style, row, leading, crossLeading, available, crossAvailable, resources, fonts);
    }
    const authoredFill = children.some(child => {
      const childStyle = layoutParticipantStyle(entries, child);
      return childStyle?.fields.layoutWidthScaleType === 1 || childStyle?.fields.layoutHeightScaleType === 1;
    });
    const flowChildren = children.filter(child => layoutParticipantStyle(entries, child)?.fields.positionTypeValue !== 2);
    if (authoredFill) applyFillLayout(entries, flowChildren, row, available, crossAvailable, gap);
    const metrics = flowChildren.map(child => childLayoutMetrics(entries, child, row, parentWidth, parentHeight));
    const used = metrics.reduce((sum, metric) => sum + metric.mainBefore + metric.extent + metric.mainAfter, 0)
      + Math.max(0, flowChildren.length - 1) * gap;
    const alignment = layoutAlignment(style, row);
    const remaining = Math.max(0, available - used);
    const between = alignment.main === 'space-between' && flowChildren.length > 1 ? remaining / (flowChildren.length - 1) : 0;
    let cursor = leading + (alignment.main === 'center' ? remaining / 2 : alignment.main === 'end' ? remaining : 0);
    let crossCursor = crossLeading; let lineExtent = 0;
    const ordered = reverse ? [...flowChildren].reverse() : flowChildren;
    for (const child of ordered) {
      const metric = childLayoutMetrics(entries, child, row, parentWidth, parentHeight);
      if (wrap && cursor > leading && cursor + metric.mainBefore + metric.extent + metric.mainAfter > leading + available) {
        const crossGap = row
          ? layoutLength(style?.fields.gapVertical, style?.fields.gapVerticalUnitsValue, parentHeight)
          : layoutLength(style?.fields.gapHorizontal, style?.fields.gapHorizontalUnitsValue, parentWidth);
        cursor = leading; crossCursor += lineExtent + crossGap; lineExtent = 0;
      }
      cursor += metric.mainBefore;
      const freeCross = Math.max(0, crossAvailable - metric.crossBefore - metric.crossAfter - metric.crossExtent);
      const crossOffset = alignment.cross === 'center' ? freeCross / 2 : alignment.cross === 'end' ? freeCross : 0;
      const offset = relativeOffsets.get(child) ?? [0, 0];
      child.fields.x = (row ? cursor : crossCursor + metric.crossBefore + crossOffset) + offset[0];
      child.fields.y = (row ? crossCursor + metric.crossBefore + crossOffset : cursor) + offset[1];
      cursor += metric.extent + metric.mainAfter + gap + between;
      lineExtent = Math.max(lineExtent, metric.crossBefore + metric.crossExtent + metric.crossAfter);
    }
  }
  // Yoga resolves absolute insets against the final containing block.
  for (const {entry,parent,style} of absoluteOffsets) {
    const s=style.fields;
    const x=resolveLayoutPosition(s.positionLeft,s.positionLeftUnitsValue,s.positionRight,s.positionRightUnitsValue,
      positive(parent?.fields.width,0),positive(entry.fields.width,0));
    const y=resolveLayoutPosition(s.positionTop,s.positionTopUnitsValue,s.positionBottom,s.positionBottomUnitsValue,
      positive(parent?.fields.height,0),positive(entry.fields.height,0));
    if (x!==undefined) entry.fields.x=x;
    if (y!==undefined) entry.fields.y=y;
  }
  applyGenericListAlignment(hierarchy);
  // NestedArtboardLeaf fit is authored against the resolved layout box. The
  // hierarchy is expanded before flex/fill sizing, so the initial scale can
  // still reflect stale source dimensions. Refit nested roots after layout.
  syncNSlicedLayoutSizes(hierarchy);
  resolveNestedLeafFitTransforms(hierarchy);
}

export function applyGenericListAlignment(hierarchy) {
  const entries = hierarchy.entries ?? [];
  const byId = new Map(entries.map(entry => [entry.objectId, entry]));
  for (const plan of hierarchy.genericListLayouts ?? []) {
    const parent = byId.get(plan.parent);
    if (!parent) continue;
    const style = localEntry(entries, parent, parent.fields.styleId);
    const width = positive(parent.fields.width, 0);
    const height = positive(parent.fields.height, 0);
    const padding = layoutEdges(style, 'padding', width, height);
    const leading = plan.row ? padding.left : padding.top;
    const trailing = plan.row ? padding.right : padding.bottom;
    const available = Math.max(0, (plan.row ? width : height) - leading - trailing);
    const free = available - plan.contentExtent;
    const alignment = layoutAlignment(style, plan.row);
    const offset = alignment.main === 'center' ? free / 2 : alignment.main === 'end' ? free : 0;
    for (const rootPlan of plan.roots) {
      const root = byId.get(rootPlan.id);
      if (root) root.fields[plan.row ? 'x' : 'y'] = leading + rootPlan.main + offset;
    }

  }
}

export function syncNSlicedLayoutSizes(hierarchy) {
  const entries = hierarchy.entries ?? [];
  for (const sliced of entries.filter(entry => entry.nodeEligible !== false && entry.sourceName === 'NSlicedNode')) {
    let parent = hierarchyParentEntry(hierarchy, sliced);
    while (parent && parent.sourceName !== 'Artboard') {
      if (parent.sourceName === 'LayoutComponent') {
        // LayoutComponent::propagateSizeToChildren calls controlSize on a
        // descendant NSlicedNode. Its serialized width/height are only the
        // initial source bounds; the resolved Yoga box is the destination.
        sliced.fields.width = positive(parent.fields.width, positive(sliced.fields.initialWidth, 0));
        sliced.fields.height = positive(parent.fields.height, positive(sliced.fields.initialHeight, 0));
        break;
      }
      // A plain Node is a content-sizing barrier in Rive. Solo and the other
      // transparent containers intentionally keep walking to the owner.
      if (parent.sourceName === 'Node') break;
      parent = hierarchyParentEntry(hierarchy, parent);
    }
  }
}

export function syncNestedLayoutArtboardSize(hierarchy, artboard, entryByObjectId = new Map((hierarchy.entries ?? []).map(entry => [entry.objectId, entry]))) {
  if (artboard?.sourceName !== 'Artboard' || !(artboard.instanceDepth > 0)) return false;
  const nested = entryByObjectId.get(hierarchy.parentNodeByObjectId?.get(artboard.objectId));
  if (nested?.sourceName !== 'NestedArtboardLayout') return false;
  let host = entryByObjectId.get(hierarchy.parentNodeByObjectId?.get(nested.objectId));
  // The selected layout participates directly in its Solo's parent. Siblings
  // are alternatives and must not divide the available space between them.
  if (host?.sourceName === 'Solo' && host.soloBranches) {
    host = entryByObjectId.get(hierarchy.parentNodeByObjectId?.get(host.objectId));
    if (host?.sourceName === 'LayoutComponent') {
      if (nested.fields.instanceWidthScaleType === 1) nested.fields.width = host.fields.width;
      if (nested.fields.instanceHeightScaleType === 1) nested.fields.height = host.fields.height;
    }
  }
  if (host?.sourceName !== 'LayoutComponent' && !(host?.sourceName==='Artboard' && nested.boundLayoutBoard)) return false;
  // Layout-mode components do not scale their source artboard. Rive changes
  // the nested artboard's viewport to the Yoga-resolved host box and lets its
  // own layouts reflow at scale 1. Synchronize immediately before this scope's
  // layout pass, after the parent scope has finished flex/fill sizing.
  artboard.fields.width = positive(nested.fields.width, positive(artboard.fields.width, 1));
  artboard.fields.height = positive(nested.fields.height, positive(artboard.fields.height, 1));
  artboard.fields.x = 0;
  artboard.fields.y = 0;
  artboard.fields.scaleX = 1;
  artboard.fields.scaleY = 1;
  return true;
}

function resolveLayoutPosition(start, startUnits, end, endUnits, parentExtent, ownExtent) {
  const startValue = resolveYogaLength(start, startUnits, parentExtent);
  if (startValue !== undefined) return startValue;
  const endValue = resolveYogaLength(end, endUnits, parentExtent);
  return endValue === undefined ? undefined : parentExtent - ownExtent - endValue;
}

function resolveYogaLength(value, units, parentExtent) {
  if (!Number.isFinite(value)) return undefined;
  // YGUnitUndefined=0, Point=1, Percent=2, Auto=3. Rive can retain a stale
  // numeric position while its unit is Undefined; Yoga deliberately ignores
  // that number, so treating it as points displaces nested layouts twice.
  if (units === 1) return value;
  if (units === 2) return parentExtent * value / 100;
  return undefined;
}

function resolvePercentLayoutSizes(entries) {
  const percentSizes = entries
    .filter(value => value.nodeEligible !== false && LAYOUT_PARTICIPANT_TYPES.has(value.sourceName))
    .map(entry => {
      const style = layoutParticipantStyle(entries, entry);
      return {
        entry,
        width: style?.fields.widthUnitsValue === 2 ? finite(entry.fields.width) : undefined,
        height: style?.fields.heightUnitsValue === 2 ? finite(entry.fields.height) : undefined,
      };
    })
    .filter(value => value.width !== undefined || value.height !== undefined);
  // Resolve root-to-leaf percentages without replacing the authored percent
  // used by a later pass. Two nested percentage layouts therefore converge
  // even when neutral object order is not parent-first.
  for (let pass = 0; pass < Math.max(1, percentSizes.length); pass++) {
    for (const size of percentSizes) {
      const parent = localEntry(entries, size.entry, size.entry.fields.parentId);
      if (!parent) continue;
      if (size.width !== undefined) {
        size.entry.fields.width = positive(parent.fields.width, 0) * size.width / 100;
      }
      if (size.height !== undefined) {
        size.entry.fields.height = positive(parent.fields.height, 0) * size.height / 100;
      }
    }
  }
}

export function resolveNestedLeafFitTransforms(hierarchy) {
  const entries = hierarchy.entries ?? [];
  const byId = new Map(entries.map(entry => [entry.objectId, entry]));
  for (const root of entries.filter(entry => entry.sourceName === 'Artboard' && (entry.instanceDepth ?? 0) > 0)) {
    const leaf = byId.get(hierarchy.parentNodeByObjectId?.get(root.objectId));
    if (leaf?.sourceName !== 'NestedArtboardLeaf') continue;
    let host = byId.get(hierarchy.parentNodeByObjectId?.get(leaf.objectId));
    if (leaf.fields.fitToLayoutParent) {
      const visited = new Set();
      while (host && ['Solo','Bone','RootBone'].includes(host.sourceName)) {
        if (visited.has(host)) throw Error('Cycle in nested layout ancestry');
        visited.add(host);
        host = byId.get(hierarchy.parentNodeByObjectId?.get(host.objectId));
      }
    }
    if (!host || !['LayoutComponent','Artboard'].includes(host.sourceName)) host = root;
    const sourceWidth = positive(root.fields.width, 1);
    const sourceHeight = positive(root.fields.height, 1);
    const hostWidth = positive(host.fields.width, sourceWidth);
    const hostHeight = positive(host.fields.height, sourceHeight);
    const widthScale = hostWidth / sourceWidth;
    const heightScale = hostHeight / sourceHeight;
    const fit = Number(leaf.fields.fit ?? 1);
    let scaleX; let scaleY;
    if (fit === 7) {
      root.fields.width = hostWidth;
      root.fields.height = hostHeight;
      root.fields.scaleX = root.fields.scaleY = 1;
      root.fields.x = root.fields.y = 0;
      continue;
    }
    if (fit === 0) { scaleX = widthScale; scaleY = heightScale; }
    else {
      const uniform = fit === 2 ? Math.max(widthScale, heightScale)
        : fit === 3 ? widthScale
          : fit === 4 ? heightScale
            : fit === 5 ? 1
              : fit === 6 ? Math.min(1, widthScale, heightScale)
                : Math.min(widthScale, heightScale);
      scaleX = uniform; scaleY = uniform;
    }
    if (fit === 1 && host !== root) {
      root.containHost = host;
      root.containFit = {owner:host.objectId,width:sourceWidth,height:sourceHeight,
        alignX:(1+(leaf.fields.alignmentX ?? 0))/2,alignY:(1+(leaf.fields.alignmentY ?? 0))/2};
    }
    root.fields.scaleX = scaleX;
    root.fields.scaleY = scaleY;
    root.fields.x = (hostWidth - sourceWidth * scaleX) * (1 + (leaf.fields.alignmentX ?? 0)) / 2;
    root.fields.y = (hostHeight - sourceHeight * scaleY) * (1 + (leaf.fields.alignmentY ?? 0)) / 2;
  }
}

function resolveHugLayoutSizes(entries, parents, byId) {
  for (let pass = 0; pass < 2; pass++) {
    for (const layout of [...entries].reverse().filter(value => value.nodeEligible !== false
      && (value.sourceName === 'LayoutComponent' || parents && value.sourceName === 'Artboard')
    )) {
      // NestedArtboardLayout exposes its referenced Yoga node to the parent.
      // Measure its hug axes bottom-up before flex alignment consumes them.
      if (layout.sourceName === 'Artboard') {
        const host = byId.get(parents.get(layout.objectId));
        if (host?.sourceName !== 'NestedArtboardLayout') continue;
        for (const [axis, scale] of [['width', 'instanceWidthScaleType'], ['height', 'instanceHeightScaleType']]) {
          if (host.fields[scale] !== 2) continue;
          const extent = intrinsicLayoutExtent(entries, layout, axis === 'width');
          if (extent > 0) {
            host.fields[axis] = extent;
            // The next pass must constrain descendants to this same box,
            // not the serialized artboard size from before expansion.
            layout.fields[axis] = extent;
          }
        }
        continue;
      }
      const style = localEntry(entries, layout, layout.fields.styleId);
      if (style?.fields.intrinsicallySizedValue !== true) continue;
      const children = entries.filter(value => value.scopeKey === layout.scopeKey
        && value.nodeEligible !== false
        && LAYOUT_PARTICIPANT_TYPES.has(value.sourceName)
        && value.fields.parentId === layout.componentIndex
        && layoutParticipantStyle(entries, value)?.fields.positionTypeValue !== 2);
      if (children.length === 0) continue;
      const row = rowLayout(style);
      const gap = row ? finite(style.fields.gapHorizontal) ?? 0 : finite(style.fields.gapVertical) ?? 0;
      const width = row
        ? children.reduce((sum, child) => sum + positive(child.fields.width, 0), 0) + gap * Math.max(0, children.length - 1)
        : Math.max(...children.map(child => positive(child.fields.width, 0)));
      const height = row
        ? Math.max(...children.map(child => positive(child.fields.height, 0)))
        : children.reduce((sum, child) => sum + positive(child.fields.height, 0), 0) + gap * Math.max(0, children.length - 1);
      if (width > 0) {
        const requestedWidth = width + (finite(style.fields.paddingLeft) ?? 0) + (finite(style.fields.paddingRight) ?? 0);
        const parent = localEntry(entries, layout, layout.fields.parentId);
        const parentStyle = parent ? localEntry(entries, parent, parent.fields.styleId) : null;
        const parentContentWidth = parent
          ? positive(parent.fields.width, requestedWidth)
            - (finite(parentStyle?.fields.paddingLeft) ?? 0)
            - (finite(parentStyle?.fields.paddingRight) ?? 0)
            - (finite(style.fields.marginLeft) ?? 0)
            - (finite(style.fields.marginRight) ?? 0)
          : requestedWidth;
        layout.fields.width = Math.max(0, Math.min(requestedWidth, parentContentWidth));
      }
      if (height > 0) layout.fields.height = height + (finite(style.fields.paddingTop) ?? 0) + (finite(style.fields.paddingBottom) ?? 0);
    }
  }
}

function rowLayout(style) {
  // Rive forwards the serialized value directly to Yoga. Its frozen runtime
  // defaults to YGFlexDirectionRow (2); 0/1 are column/column-reverse and 3 is
  // row-reverse. Missing fields therefore must not be interpreted as column.
  const direction = Number.isFinite(style?.fields.flexDirectionValue)
    ? style.fields.flexDirectionValue
    : 2;
  return direction === 2 || direction === 3;
}

function flexDirection(style) {
  const direction = Number.isFinite(style?.fields.flexDirectionValue)
    ? style.fields.flexDirectionValue
    : 2;
  return direction >= 0 && direction <= 3 ? direction : 2;
}

function layoutLength(value, units, parentExtent) {
  if (!Number.isFinite(value)) return 0;
  // For box-model values the Rive editor normally authors Point/Percent units.
  // Preserve the historical point fallback for old files which predate the
  // unit property, while an explicit Undefined unit follows Yoga and is zero.
  if (units === undefined) return value;
  return resolveYogaLength(value, units, parentExtent) ?? 0;
}

function layoutEdges(style, prefix, width, height) {
  return {
    left: layoutLength(style?.fields[`${prefix}Left`], style?.fields[`${prefix}LeftUnitsValue`], width),
    right: layoutLength(style?.fields[`${prefix}Right`], style?.fields[`${prefix}RightUnitsValue`], width),
    top: layoutLength(style?.fields[`${prefix}Top`], style?.fields[`${prefix}TopUnitsValue`], height),
    bottom: layoutLength(style?.fields[`${prefix}Bottom`], style?.fields[`${prefix}BottomUnitsValue`], height),
  };
}

function layoutAlignment(style, row) {
  const value = Number.isFinite(style?.fields.layoutAlignmentType) ? style.fields.layoutAlignmentType : 0;
  if (value >= 9 && value <= 11) {
    return { main: 'space-between', cross: value === 9 ? 'start' : value === 10 ? 'center' : 'end' };
  }
  const horizontal = value % 3 === 0 ? 'start' : value % 3 === 1 ? 'center' : 'end';
  const vertical = value < 3 ? 'start' : value < 6 ? 'center' : 'end';
  return row ? { main: horizontal, cross: vertical } : { main: vertical, cross: horizontal };
}

function childLayoutMetrics(entries, child, row, parentWidth, parentHeight) {
  const childStyle = layoutParticipantStyle(entries, child);
  const margin = layoutEdges(childStyle, 'margin', parentWidth, parentHeight);
  return {
    extent: row ? positive(child.fields.width, 0) : positive(child.fields.height, 0),
    crossExtent: row ? positive(child.fields.height, 0) : positive(child.fields.width, 0),
    mainBefore: row ? margin.left : margin.top,
    mainAfter: row ? margin.right : margin.bottom,
    crossBefore: row ? margin.top : margin.left,
    crossAfter: row ? margin.bottom : margin.right,
  };
}

function intrinsicLayoutExtent(entries, layout, row, visited = new Set()) {
  const key = componentScopeKey(layout.scopeKey, layout.componentIndex);
  if (visited.has(key)) return 0;
  visited.add(key);
  const style = layoutParticipantStyle(entries, layout);
  const children = entries.filter(value => value.scopeKey === layout.scopeKey
    && value.nodeEligible !== false
    && LAYOUT_PARTICIPANT_TYPES.has(value.sourceName)
    && value.fields.parentId === layout.componentIndex
    && layoutParticipantStyle(entries, value)?.fields.positionTypeValue !== 2);
  if (children.length === 0) {
    // Rive installs a measure function only on legacy/hug leaves. Their
    // serialized extent is the last intrinsic result and is therefore a valid
    // source measurement. A non-hug leaf without a participant measures zero.
    const scale = row ? style?.fields.layoutWidthScaleType : style?.fields.layoutHeightScaleType;
    return (scale ?? 0) === 1 && style?.fields.intrinsicallySizedValue !== true
      ? 0
      : positive(layout.fields[row ? 'width' : 'height'], 0);
  }
  const childRow = rowLayout(style);
  const width = positive(layout.fields.width, 0);
  const height = positive(layout.fields.height, 0);
  const padding = layoutEdges(style, 'padding', width, height);
  const border = layoutEdges(style, 'border', width, height);
  const leading = row ? padding.left + border.left : padding.top + border.top;
  const trailing = row ? padding.right + border.right : padding.bottom + border.bottom;
  const gap = row
    ? layoutLength(style?.fields.gapHorizontal, style?.fields.gapHorizontalUnitsValue, width)
    : layoutLength(style?.fields.gapVertical, style?.fields.gapVerticalUnitsValue, height);
  const extents = children.map(child => {
    const childStyle = layoutParticipantStyle(entries, child);
    const scale = row ? childStyle?.fields.layoutWidthScaleType : childStyle?.fields.layoutHeightScaleType;
    const margin = layoutEdges(childStyle, 'margin', width, height);
    const content = (scale ?? 0) === 0
      ? positive(child.fields[row ? 'width' : 'height'], 0)
      : intrinsicLayoutExtent(entries, child, row, visited);
    return content + (row ? margin.left + margin.right : margin.top + margin.bottom);
  });
  visited.delete(key);
  const content = childRow === row
    ? extents.reduce((sum, extent) => sum + extent, 0) + Math.max(0, extents.length - 1) * gap
    : Math.max(0, ...extents);
  return leading + content + trailing;
}

function applyFillLayout(entries, children, row, available, crossAvailable, gap) {
  const dimensions = row
    ? { extent: 'width', cross: 'height', scale: 'layoutWidthScaleType', crossScale: 'layoutHeightScaleType', fraction: 'fractionalWidth' }
    : { extent: 'height', cross: 'width', scale: 'layoutHeightScaleType', crossScale: 'layoutWidthScaleType', fraction: 'fractionalHeight' };
  const parentWidth = row ? available : crossAvailable;
  const parentHeight = row ? crossAvailable : available;
  const items = children.map(child => {
    const style = layoutParticipantStyle(entries, child);
    const scaleType = style?.fields[dimensions.scale] ?? 0;
    const margin = layoutEdges(style, 'margin', parentWidth, parentHeight);
    return {
      child,
      style,
      fill: scaleType === 1,
      fraction: positive(child.fields[dimensions.fraction], 1),
      // Fixed children keep their authored extent. Fill/hug children with an
      // auto basis ask Yoga to measure the subtree; their serialized extent is
      // only the editor's last resolved result and must not become the basis.
      basis: style?.fields.flexBasisUnitsValue === 1 || style?.fields.flexBasisUnitsValue === 2
        ? resolveYogaLength(style.fields.flexBasis, style.fields.flexBasisUnitsValue, available) ?? 0
        : scaleType === 0
          ? positive(child.fields[dimensions.extent], 0)
          : intrinsicLayoutExtent(entries, child, row),
      margin: row ? margin.left + margin.right : margin.top + margin.bottom,
    };
  });
  const occupied = items.reduce((sum, item) => sum + item.basis + item.margin, 0)
    + Math.max(0, items.length - 1) * gap;
  const free = available - occupied;
  const fill = items.filter(item => item.fill);
  if (free >= 0) {
    const totalGrow = fill.reduce((sum, item) => sum + item.fraction, 0);
    for (const item of items) item.child.fields[dimensions.extent] = item.fill && totalGrow > 0
      ? item.basis + free * item.fraction / totalGrow
      : item.basis;
  } else {
    const totalShrink = fill.reduce((sum, item) => sum + item.fraction * item.basis, 0);
    for (const item of items) item.child.fields[dimensions.extent] = item.fill && totalShrink > 0
      ? Math.max(0, item.basis + free * item.fraction * item.basis / totalShrink)
      : item.basis;
  }
  for (const child of children) {
    const childStyle = layoutParticipantStyle(entries, child);
    if (childStyle?.fields[dimensions.crossScale] === 1) {
      const margin = layoutEdges(childStyle, 'margin', parentWidth, parentHeight);
      child.fields[dimensions.cross] = Math.max(0, crossAvailable - (row ? margin.top + margin.bottom : margin.left + margin.right));
    }
  }
}

const LAYOUT_PARTICIPANT_TYPES = new Set(['LayoutComponent', 'NestedArtboardLayout']);

// Only the selected child enters Yoga. For a Solo occupying a flex container
// alone, the available box is invariant so each possible selection can be
// measured once, including a switch back to a previously hidden option.
function layoutSoloOptions(entries, parent, style, row, leading, crossLeading, available, crossAvailable, resources, fonts) {
  const solos = entries.filter(e => e.sourceName === 'Solo' && e.scopeKey === parent.scopeKey &&
    e.fields.parentId === parent.componentIndex && e.nodeEligible !== false);
  if (solos.length !== 1) return;
  const byParent = componentChildren(entries.filter(e => e.scopeKey === parent.scopeKey && e.nodeEligible !== false));
  const alignment = layoutAlignment(style, row);
  const offset = (space, align) => Math.max(0, space) * (align === 'center' ? .5 : align === 'end' ? 1 : 0);
  const width = row ? available : crossAvailable, height = row ? crossAvailable : available;
  for (const child of byParent.get(solos[0].componentIndex) ?? []) {
    const owned = byParent.get(child.componentIndex) ?? [];
    const layout = LAYOUT_PARTICIPANT_TYPES.has(child.sourceName);
    const participant = layout ? layoutParticipantStyle(entries, child) : owned.find(e => e.sourceName === 'LayoutParticipant');
    const image = child.sourceName === 'Image' && resources.get(child.fields.assetId);
    const text = child.sourceName === 'Text';
    if (!participant && !text && !(image && [1,7].includes(child.fields.fit))) continue;
    const params = participant?.fields;
    if (params?.positionTypeValue === 2) continue;
    const margin = layoutEdges(participant, 'margin', width, height);
    const innerW = width - margin.left - margin.right, innerH = height - margin.top - margin.bottom;
    const intrinsic = image || owned.find(e => Number.isFinite(e.fields.width) && e.sourceName !== 'LayoutParticipant')?.fields;
    const fixed = layout ? child.fields : params;
    const size = (key, mode, limit) => {
      if (!params || mode === 1) return limit;
      if (mode === 2 && text) return key === 'width' ? (child.intrinsicLineWidth = intrinsicTextWidth(child, entries, byParent, fonts))
        : intrinsicTextHeight(child, parent, entries, byParent, fonts);
      return positive(mode === 2 ? intrinsic?.[key] : fixed[key], positive(child.fields[key], limit));
    };
    const w = size('width', params?.layoutWidthScaleType, innerW);
    const h = size('height', params?.layoutHeightScaleType, innerH);
    const x = (row ? leading : crossLeading) + margin.left + offset(innerW - w, row ? alignment.main : alignment.cross);
    const y = (row ? crossLeading : leading) + margin.top + offset(innerH - h, row ? alignment.cross : alignment.main);
    if (layout || text) Object.assign(child.fields, {width:w, height:h});
    if (participant) Object.assign(child.fields, {x, y});
    if (image || child.sourceName === 'Shape') child.soloBox = {width:w, height:h};
  }
}

function layoutParticipantStyle(entries, entry) {
  if (entry?.sourceName !== 'NestedArtboardLayout') return localEntry(entries, entry, entry?.fields.styleId);
  return { fields: {
    widthUnitsValue: entry.fields.instanceWidthUnitsValue ?? 1,
    heightUnitsValue: entry.fields.instanceHeightUnitsValue ?? 1,
    layoutWidthScaleType: entry.fields.instanceWidthScaleType ?? 0,
    layoutHeightScaleType: entry.fields.instanceHeightScaleType ?? 0,
    intrinsicallySizedValue: entry.fields.instanceWidthScaleType === 2 || entry.fields.instanceHeightScaleType === 2,
  } };
}

function applyGridLayout(entries, parent, style, children) {
  const tracks = entries.filter(value => value.scopeKey === parent.scopeKey
    && value.sourceName === 'GridTrack'
    && value.fields.parentId === parent.componentIndex);
  const placements=new Map(entries.filter(e=>e.scopeKey===parent.scopeKey && e.sourceName==='GridItemPlacement').map(e=>[e.fields.parentId,e.fields]));
  const grid=resolveRiveGrid(tracks.map(t=>t.fields),children.map(c=>placements.get(c.componentIndex)));
  const gapX = finite(style.fields.gapHorizontal) ?? 0; const gapY = finite(style.fields.gapVertical) ?? 0;
  const left = finite(style.fields.paddingLeft) ?? 0; const top = finite(style.fields.paddingTop) ?? 0;
  const columnSizes=gridTrackSizes(grid.columns,Math.max(0,(parent.fields.width??0)-left-(style.fields.paddingRight??0)),gapX);
  const rowSizes=gridTrackSizes(grid.rows,Math.max(0,(parent.fields.height??0)-top-(style.fields.paddingBottom??0)),gapY);
  const xOffsets = cumulativeOffsets(columnSizes, gapX, left); const yOffsets = cumulativeOffsets(rowSizes, gapY, top);
  for (const [i,child] of children.entries()) {
    const {column,row,columnSpan,rowSpan}=grid.cells[i];
    if (!Number.isFinite(child.fields.x)) child.fields.x = xOffsets[column];
    if (!Number.isFinite(child.fields.y)) child.fields.y = yOffsets[row];
    if (!Number.isFinite(child.fields.width)) child.fields.width=columnSizes.slice(column,column+columnSpan).reduce((a,b)=>a+b,0)+gapX*(columnSpan-1);
    if (!Number.isFinite(child.fields.height)) child.fields.height=rowSizes.slice(row,row+rowSpan).reduce((a,b)=>a+b,0)+gapY*(rowSpan-1);
  }
}

function gridTrackSizes(tracks, available, gap) {
  if (tracks.length === 0) return [];
  const fixed = tracks.map(track => track.trackType === 1 ? Math.max(0, finite(track.trackValue) ?? 0) :
    track.trackType === 2 ? available*Math.max(0,track.trackValue??0)/100 : null);
  const fixedTotal = fixed.reduce((sum, value) => sum + (value ?? 0), 0);
  const fractionTotal = tracks.reduce((sum, track, index) => sum + (fixed[index] === null ? Math.max(0, finite(track.trackValue) ?? 1) : 0), 0);
  const remainder = Math.max(0, available - fixedTotal-gap*(tracks.length-1));
  return tracks.map((track, index) => fixed[index] ?? remainder * Math.max(0, finite(track.trackValue) ?? 1) / Math.max(1,fractionTotal));
}

function cumulativeOffsets(sizes, gap, leading) {
  const output = []; let cursor = leading;
  for (const size of sizes) { output.push(cursor); cursor += size + gap; }
  return output;
}

function localEntry(entries, owner, componentIndex) {
  if (!Number.isSafeInteger(componentIndex)) return null;
  return entries.find(value => value.scopeKey === owner.scopeKey && value.componentIndex === componentIndex) ?? null;
}

function componentScopeKey(scopeKey, componentIndex) { return `${scopeKey}\0${componentIndex}`; }
function childEntries(children, entry) { return entry.styleChildren ?? children.get(componentScopeKey(entry.scopeKey, entry.componentIndex)) ?? []; }

function textRunStyle(entries,text,run,owned) {
  const referenced = localEntry(entries,text,run?.fields.styleId);
  const style=referenced?.globalPaint ?? referenced;
  if (style?.sourceName==='TextStylePaint') return style;
  const local=owned.find(value=>value.sourceName==='TextStylePaint' || value.globalPaint);
  return local?.globalPaint ?? local;
}

// The wire format forbids zero-length spans. Reserve one code unit for
// each *admitted* empty run. Its binding replaces it before the first draw,
// including when the supplied string itself is empty. No other text shifts.
export function materializeBoundRuns(hierarchy,texts,{artifacts}) {
  const bindings=artifacts.find(a=>a.capability==='data-binding')?.document.bindings??[];
  const targets=Map.groupBy(bindings.filter(b=>b.targetPath?.[2]==='text' && b.targetPath[3]==='run'),b=>b.target);
  if (!targets.size) return;
  for (const scope of hierarchy.bindingScopes) {
    const groups=Map.groupBy([...scope.slots.values()].filter(n=>n.sourceName==='TextValueRun'),n=>n.fields.parentId);
    for (const [parent,runs] of groups) {
      const id=scope.slots.get(parent)?.objectId, links=targets.get(id);
      if (!links?.some(b=>b.targetPath[4].startsWith('empty-'))) continue;
      const component=texts.get(id)[0], keys=new Set(links.map(b=>b.targetPath[4]));
      const indices=new Map(), spans=[];
      let text='',prior=0;
      for (const [i,run] of runs.entries()) {
        const original=run.fields.text??'';
        const key=original?String(prior++):'empty-'+i;
        if (!original && !keys.has(key)) continue;
        const fields=original?component.styleRuns[Number(key)]:run.emptySpanStyle;
        indices.set(key,String(spans.length));
        const start=text.length;
        text+=original||' ';
        spans.push({...fields,start,end:text.length});
      }
      component.text=text;
      component.styleRuns=spans;
      for (const b of links) b.targetPath[4]=indices.get(b.targetPath[4]);
    }
  }
}

export function compileTextComponents(hierarchy, resourceByAssetIndex, shaping) {
  const output = new Map(); const entries = hierarchy.entries;
  const children = new Map();
  for (const entry of entries) {
    const key = componentScopeKey(entry.scopeKey, entry.fields.parentId);
    const values = children.get(key) ?? []; values.push(entry); children.set(key, values);
  }
  for (const text of entries.filter(value => value.sourceName === 'Text')) {
    const owned = childEntries(children, text);
    const runs = owned.filter(value => value.sourceName === 'TextValueRun');
    const styleForRun = run => {
      const style = textRunStyle(entries,text,run,owned);
      const authoredFontSize = positive(style?.fields.fontSize, 12);
      const font = Number.isSafeInteger(style?.fields.fontAssetId) ? resourceByAssetIndex.get(style.fields.fontAssetId) : null;
      const styleChildren = style ? childEntries(children, style) : [];
      const fill = styleChildren.find(value => value.sourceName === 'Fill');
      const source = fill ? childEntries(children, fill).find(value => value.sourceName === 'SolidColor') : null;
      const axes = styleChildren.filter(value => value.sourceName === 'TextStyleAxis');
      const axis = axes.find(value => value.fields.tag === 0x77676874) ?? axes.find(value => value.fields.tag == null);
      const background = styleChildren.find(value => value.sourceName === 'TextStyleBackground');
      const backgroundChildren = background ? childEntries(children, background) : [];
      const backgroundFill = backgroundChildren.find(value => value.sourceName === 'Fill');
      const backgroundStroke = backgroundChildren.find(value => value.sourceName === 'Stroke');
      const backgroundFillSource = backgroundFill ? childEntries(children, backgroundFill).find(value => value.sourceName === 'SolidColor') : null;
      const backgroundStrokeSource = backgroundStroke ? childEntries(children, backgroundStroke).find(value => value.sourceName === 'SolidColor') : null;
      return compact({
        fontFamily: font?.sourceAssetName,
        fontSize: authoredFontSize,
        fontWeight: Number.isFinite(axis?.fields.axisValue) ? axis.fields.axisValue : 400,
        fontResource: font?.resourceId,
        // Omitted/-1 is Rive's automatic font-metric line height. Preserve
        // that distinction instead of baking an approximate 1.2em value.
        lineHeight: positive(style?.fields.lineHeight, undefined),
        tracking: finite(style?.fields.letterSpacing) ?? 0,
        // TextStylePaint has no implicit foreground paint. The serialized
        // default color belongs to an existing SolidColor; inventing it when
        // the style owns only a background makes glyphs appear that the Rive
        // renderer intentionally leaves transparent.
        color: fill ? color(source?.fields.colorValue, RIVE_DEFAULT_PAINT_COLOR) : [0, 0, 0, 0],
        ...(background ? {
          lineBackground: compact({
            fill: color(backgroundFillSource?.fields.colorValue, RIVE_DEFAULT_PAINT_COLOR),
            stroke: backgroundStroke ? color(backgroundStrokeSource?.fields.colorValue, RIVE_DEFAULT_PAINT_COLOR) : undefined,
            strokeWidth: backgroundStroke ? Math.max(0, finite(backgroundStroke.fields.thickness) ?? 1) : undefined,
            cornerRadius: Math.max(0, finite(background.fields.cornerRadius) ?? 0),
            padding: 0,
          }),
        } : {}),
      });
    };
    const baseStyle = styleForRun(runs[0]);
    const parent = localEntry(entries, text, text.fields.parentId);
    const authoredWidth = positive(text.fields.width, positive(parent?.fields.width, 1));
    const parentWidth = parent?.sourceName === 'LayoutComponent' ? positive(parent.fields.width, authoredWidth) : authoredWidth;
    const width = Math.min(authoredWidth, parentWidth);
    const authoredFontSize = baseStyle.fontSize;
    const authoredHeight = positive(text.fields.height, positive(parent?.fields.height, Math.max(1, authoredFontSize * 1.2)));
    const parentHeight = parent?.sourceName === 'LayoutComponent' ? positive(parent.fields.height, authoredHeight) : authoredHeight;
    const height = Math.min(authoredHeight, parentHeight);
    const fit = text.fields.overflowValue === 4 ? 'scale'
      : text.fields.overflowValue === 5 ? 'font-size' : undefined;
    const layoutOverflowLimit = parent?.sourceName === 'LayoutComponent' ? height * 1.5 : authoredFontSize;
    const fallbackFontSize = fit ? Math.min(authoredFontSize, height) : Math.min(authoredFontSize, layoutOverflowLimit);
    const fallbackLineHeight = baseStyle.lineHeight === undefined ? undefined
      : fit ? Math.min(baseStyle.lineHeight, height)
        : Math.min(baseStyle.lineHeight, layoutOverflowLimit);
    let textOffset = 0;
    const plans = [];
    let runKey = 0;
    const styleRuns = runs.map(run => {
      const runText = typeof run.fields.text === 'string' ? run.fields.text : '';
      const start = textOffset; textOffset += runText.length;
      const fields = styleForRun(run);
      if (!runText && runs.length>1) run.emptySpanStyle=fields;
      if (shaping && runText) {
        runKey++;
        const style = textRunStyle(entries,text,run,owned);
        const font = style && shaping.fonts(style.fields.fontAssetId);
        const attributes = style ? childEntries(children,style) : [];
        const face = font?.forAxes?.(styleAxes(attributes),styleFeatures(attributes));
        let plan = face?.plan(runText);
        const groups=owned.filter(n=>n.sourceName==='TextModifierGroup');
        if (!groups.length && runs.length===1 && run.keyedStrings && face) {
          const alternatives=[];
          for (const value of run.keyedStrings) {
            if (plan?.text===value) continue;
            const keyed=face.plan(value);
            if (!keyed) continue;
            if (!plan) plan=keyed;
            else alternatives.push(keyed);
          }
          if (plan) plan={...plan,scaledGlyphs:true,...(alternatives.length && {keyedForms:alternatives})};
        }
        if (plan && groups.length && runs.length===1) {
          const pathFor=modifier=>{
            const target=localEntry(entries,text,modifier.fields.targetId);
            const contour=target?.sourceName==='Shape' ? shapeContours(children,target) : null;
            const geometry=contour?.length===1 ? contour[0].geometry : target;
            if (!geometry || geometry.liveFields || childEntries(children,geometry).some(n=>n.liveFields)) return;
            const path=vectorPath(geometry,childEntries(children,geometry));
            if (!path || !/^M[LC]+Z?$/.test(path.commands)) return;
            const axes=new Set(entries.filter(n=>n.liveFields).map(n=>n.objectId));
            const space=staticShapeMatrix(hierarchy,text,axes), parent=hierarchyParentEntry(hierarchy,geometry);
            const matrix=parent && staticShapeMatrix(hierarchy,parent,axes), inverse=space && invertAffine(space);
            if (!inverse || !matrix) return;
            const affine=multiplyAffine(inverse,matrix),points=[];
            for (let i=0;i<path.values.length;i+=2) points.push(transformAffinePoint(affine,path.values[i],path.values[i+1]));
            return {points,commands:path.commands,closed:path.commands.endsWith('Z')};
          };
          const modified=transformGlyphRun(plan,fields.fontSize,groups,n=>childEntries(children,n),run,pathFor,fields.tracking??0);
          if (modified) plan=modified;
          else shaping.warnings?.push({objectId:text.sourceObjectId,message:'Unsupported glyph modifier range, animation or effect'});
        }
        if (plan && shaping.textShapers) {
          if (!shaping.textShapers.has(text.objectId)) shaping.textShapers.set(text.objectId,new Map());
          shaping.textShapers.get(text.objectId).set(runKey,face);
        }
        if (plan) plans.push({...plan,key:runKey,resource:fields.fontResource,weight:fields.fontWeight});
      }
      return { start, end: textOffset, ...fields };
    }).filter(run => run.end > run.start);
    if (plans.length) shaping.textPlans.set(text.objectId,plans);
    const textValue = runs.map(value => typeof value.fields.text === 'string' ? value.fields.text : '').join('');
    const component = compact({
      type: 'text2d', text: textValue,
      size: [width, height], position: [width / 2, height / 2],
      ...baseStyle,
      fontSize: fallbackFontSize,
      lineHeight: fallbackLineHeight,
      // In auto-width mode Rive aligns against the widest shaped line.
      // A single line already occupies that width. The fallback artboard
      // size is only an atlas extent and must not move the glyph origin.
      textAlign: parent?.sourceName !== 'LayoutComponent' && !fit &&
        !(text.fields.sizingValue ?? 0) && !text.fields.width && !/[\r\n]/.test(textValue)
          ? 'left' : ['left', 'right', 'center'][text.fields.alignValue ?? 0] ?? 'left',
      verticalAlign: ['top', 'bottom', 'middle'][text.fields.verticalAlignValue ?? 0] ?? 'top',
      fit,
      overflow: ['visible', 'hidden', 'clip', 'ellipsis'][text.fields.overflowValue] ?? undefined,
      fitFromBaseline: fit ? text.fields.fitFromBaseline !== false : undefined,
      wrap: textWrapMode(text.fields, parent?.sourceName === 'LayoutComponent' &&
        !(text.intrinsicLineWidth !== undefined && width >= text.intrinsicLineWidth)),
      paragraphSpacing: Math.max(0, finite(text.fields.paragraphSpacing) ?? 0),
      styleRuns:styleRuns.length?styleRuns:undefined,
      // Keep the text atlas at the runtime's maximum supported scale. The
      // formal capture is normalized after compositing, so lowering the atlas
      // resolution changes glyph coverage before the shared downsample step.
      resolutionScale: 4,
    });
    output.set(text.objectId, [component]);
  }
  return output;
}

function readImageMesh(mesh, children) {
  const owned=children.get(componentScopeKey(mesh.scopeKey,mesh.componentIndex))??[];
  const vertices=owned.filter(v=>keyedLineages.get(v.sourceName)?.includes('MeshVertex'));
  if (mesh.liveFields || vertices.some(v=>v.liveFields&&!v.vertexPositionKeys))
    throw new Error('Animated or skinned mesh vertices require a deformation program');
  if(!vertices.length || vertices.length>65536)throw new Error('Invalid mesh vertex count');
  const positions=[], uvs=[], indices=[];
  for(const {fields} of vertices){
    positions.push(fields.x??0,fields.y??0);
    uvs.push(fields.u??0,fields.v??0);
  }
  if(!positions.every(Number.isFinite)||!uvs.every(Number.isFinite))throw new Error('Invalid mesh vertex');
  const bytes=atob(mesh.fields.triangleIndexBytes?.base64??'');
  let index=0, shift=0;
  for(let i=0;i<bytes.length;i++){
    const byte=bytes.charCodeAt(i);
    if(shift===14 && byte>3)throw new Error('Mesh index exceeds uint16');
    index|=(byte&127)<<shift;
    if(byte&128){shift+=7;continue;}
    if(index>=vertices.length)throw new Error('Mesh index outside the vertex array');
    indices.push(index);index=0;shift=0;
  }
  if(shift || !indices.length || indices.length%3)throw new Error('Incomplete mesh triangles');
  const positionNodes=vertices.flatMap((v,i)=>v.vertexPositionKeys?[v.splitVertexAxes?[i,v.objectId,vertexYNode(v)]:[i,v.objectId]]:[]);
  return {positions,uvs,indices,...positionNodes.length&&{positionNodes}};
}

export function compileImageComponents(hierarchy, resourceByAssetIndex, candidate=false, warnings=[]) {
  const output = new Map(); const entries = hierarchy.entries;
  const children=candidate ? Map.groupBy(entries,e=>componentScopeKey(e.scopeKey,e.fields.parentId)) : new Map();
  const images = [...resourceByAssetIndex].filter(([,asset])=>asset.detectedMimeType?.startsWith('image/'));
  const bound = new Set();
  if (candidate && images.length && images.length<=256) {
    for (const visit of hierarchy.imageBindingOwners ?? []) bound.add(visit);
  }
  for (const entry of hierarchy.entries.filter(value => value.sourceName === 'Image')) {
    const asset = Number.isSafeInteger(entry.fields.assetId) ? resourceByAssetIndex.get(entry.fields.assetId) : null;
    if (bound.has(entry.sourceObjectId) && !children.get(componentScopeKey(entry.scopeKey,entry.componentIndex))?.some(e=>e.sourceName==='Mesh')) {
      entry.imageVariants=images.map(([value,asset])=>({value,node:'image-'+value,component:sprite(entry,asset)}));
    }
    if (asset?.detectedMimeType?.startsWith('image/')) {
      const component = sprite(entry,asset);
      if (component) output.set(entry.objectId,[component]);
    }
  }
  return output;
  function sprite(entry,asset) {
    const sourceWidth = positive(asset.width, 1); const sourceHeight = positive(asset.height, 1);
    const anchor = candidate ? [(0.5 - (finite(entry.fields.originX) ?? 0.5)) * sourceWidth,
      (0.5 - (finite(entry.fields.originY) ?? 0.5)) * sourceHeight] : [0,0];
    let frame = { size: [sourceWidth, sourceHeight], position: [...anchor] };
    const artboard = localEntry(entries, entry, 0);
    const mesh=(children.get(componentScopeKey(entry.scopeKey,entry.componentIndex))??[]).find(e=>e.sourceName==='Mesh');
    if(mesh){
      try {entry.imageMesh=readImageMesh(mesh,children);}
      catch(error){warnings.push({objectId:mesh.objectId,message:error.message});return;}
    }
    const slicer=children.get(componentScopeKey(entry.scopeKey,entry.componentIndex))?.find(e=>e.sourceName==='NSlicer');
    if(!mesh && slicer) {
      const split=childEntries(children,slicer);
      if(split.some(n=>n.liveFields && !n.sliceDriver)) {
        warnings.push({objectId:entry.objectId,message:'Unsupported animated slice units or patch style.'});
      } else {
        const dynamic=entry.liveFields || split.some(n=>n.sliceDriver);
        const tiled=sliceImageMesh(entry.fields,sourceWidth,sourceHeight,split);
        if(!dynamic && tiled && !tiled.indices.length)return;
        if(dynamic) {
          const slice={size:[sourceWidth,sourceHeight],origin:[entry.fields.originX??.5,entry.fields.originY??.5],
            cuts:split.filter(n=>/^Axis[XY]$/.test(n.sourceName)).map(n=>[n.sourceName==='AxisX'?0:1,
              n.fields.offset??0,n.fields.normalized===true,...(n.sliceDriver?[n.objectId]:[])]),
            modes:split.filter(n=>n.sourceName==='NSlicerTileMode').map(n=>[n.fields.patchIndex??0,n.fields.style??0])};
          // A collapsed first pose still needs a visual to receive later geometry.
          entry.imageMesh={...(tiled?.indices.length?tiled:{positions:[0,0,0,0,0,0],uvs:[0,0,0,0,0,0],indices:[0,1,2]}),slice};
        } else if(tiled)entry.imageMesh=tiled;
      }
    }
    if (entry.soloBox && !entry.imageMesh && [1,7].includes(entry.fields.fit)) {
      const {width, height} = entry.soloBox;
      const scale = Math.min(width/sourceWidth, height/sourceHeight);
      frame.size = entry.fields.fit === 7 ? [width,height] : [sourceWidth*scale,sourceHeight*scale];
      frame.position = [width/2,height/2];
    } else if (entry.imageMesh) frame.position = [0,0];
    if (!entry.soloBox && !entry.imageMesh && artboard?.sourceName === 'Artboard' && artboard.fields.clip !== false && !finite(entry.fields.rotation)) {
      frame = clippedSpriteFrame(
        [sourceWidth, sourceHeight],
        [positive(artboard.fields.width, sourceWidth), positive(artboard.fields.height, sourceHeight)],
        [(finite(entry.fields.x) ?? 0) + anchor[0] * (finite(entry.fields.scaleX) ?? 1),
         (finite(entry.fields.y) ?? 0) + anchor[1] * (finite(entry.fields.scaleY) ?? 1)],
        [finite(entry.fields.scaleX) ?? 1, finite(entry.fields.scaleY) ?? 1],
      );
      frame.position = frame.position.map((v,i)=>v+anchor[i]);
    }
    return {
      type: 'sprite2d', resource: asset.resourceId, size: frame.size, position: frame.position, tint: [1, 1, 1, 1],
      ...(frame.uvRect ? { uvRect: frame.uvRect } : {}),
    };
  }
}

export function clippedSpriteFrame(sourceSize, artboardSize, center, scale) {
  const horizontal = clippedSpriteAxis(sourceSize[0], artboardSize[0], center[0], scale[0]);
  const vertical = clippedSpriteAxis(sourceSize[1], artboardSize[1], center[1], scale[1]);
  const clipped = horizontal.extent < sourceSize[0] || vertical.extent < sourceSize[1];
  return {
    size: [horizontal.extent, vertical.extent],
    position: [horizontal.center, vertical.center],
    ...(clipped ? { uvRect: [horizontal.uvStart, vertical.uvStart, horizontal.uvExtent, vertical.uvExtent] } : {}),
  };
}

function clippedSpriteAxis(sourceExtent, artboardExtent, center, scale) {
  if (!(sourceExtent > 0 && artboardExtent > 0) || !Number.isFinite(scale) || Math.abs(scale) < 1e-9) {
    return { extent: sourceExtent, center: 0, uvStart: 0, uvExtent: 1 };
  }
  const localStart = -sourceExtent / 2;
  const localEnd = sourceExtent / 2;
  const worldStart = center + localStart * scale;
  const worldEnd = center + localEnd * scale;
  const visibleWorldStart = Math.max(0, Math.min(worldStart, worldEnd));
  const visibleWorldEnd = Math.min(artboardExtent, Math.max(worldStart, worldEnd));
  if (visibleWorldEnd <= visibleWorldStart) {
    return { extent: sourceExtent, center: 0, uvStart: 0, uvExtent: 1 };
  }
  const a = (visibleWorldStart - center) / scale;
  const b = (visibleWorldEnd - center) / scale;
  const visibleLocalStart = Math.min(a, b);
  const visibleLocalEnd = Math.max(a, b);
  const extent = visibleLocalEnd - visibleLocalStart;
  return {
    extent,
    center: (visibleLocalStart + visibleLocalEnd) / 2,
    uvStart: (visibleLocalStart - localStart) / sourceExtent,
    uvExtent: extent / sourceExtent,
  };
}

async function compileCoreTimeline(hierarchy, report, objects, selectedAnimation, selectedStateMachine) {
  const propertyNames = new Map(RIVE_PROPERTIES.map(value => [value.key, value.name]));
  const componentByIndex = new Map(hierarchy.entries.filter(value => value.instanceDepth === 0).map(value => [value.componentIndex, value]));
  const records = selectedArtboardVisits(report, hierarchy.artboardObjectId).map(visit => ({
    visit,
    object: objects.get(visit.neutralObjectId),
    fields: namedFields(objects.get(visit.neutralObjectId), visit),
  }));
  const animations = [];
  let animation = null; let target = null; let property = null; let lastKey = null;
  for (const record of records) {
    const name = record.visit.sourceName;
    if (name === 'LinearAnimation') {
      animation = { name: string(record.fields.name) ?? `animation-${animations.length}`, fields: record.fields, curves: [] };
      animations.push(animation); target = null; property = null; lastKey = null; continue;
    }
    if (!animation) continue;
    if (name === 'KeyedObject') {
      target = componentByIndex.get(record.fields.objectId) ?? null; property = null; lastKey = null; continue;
    }
    if (name === 'KeyedProperty') {
      property = keyedPropertyName(target, record.fields.propertyKey);
      if (target && property) { animation.curves.push({ target, property, keys: [] }); }
      lastKey = null; continue;
    }
    if (/^KeyFrame(?:Double|Id|Bool|Color)$/u.test(name) && target && property) {
      const curve = animation.curves.at(-1);
      if (!curve || curve.target !== target || curve.property !== property) continue;
      const value = record.fields.value ?? defaultKeyFrameValue(name);
      if (!Number.isFinite(value)) continue;
      lastKey = {
        frame: Number.isFinite(record.fields.frame) ? record.fields.frame : 0,
        value,
        // Rive's serialized default is Hold (0); linear keys explicitly store 1.
        interpolationType: riveKeyFrameInterpolationType(record.fields.interpolationType),
      };
      curve.keys.push(lastKey); continue;
    }
    if (name === 'DataBindContext' && lastKey) lastKey.binding = record.fields.sourcePathIds;
  }
  for (const item of animations) {
    item.fps = positive(item.fields.fps, 60);
    const maximumFrame = item.curves.flatMap(curve => curve.keys).reduce((maximum, key) => Math.max(maximum, key.frame), 0);
    item.frameDuration = positive(item.fields.duration, Math.max(1, maximumFrame || 60));
    item.duration = item.frameDuration / item.fps;
    for (const curve of item.curves) for (const key of curve.keys) key.time = key.frame / item.fps;
  }
  splitMeshVertexCurves(animations);
  lowerBoneLengths(animations, componentByIndex);
  lowerStaticJoystickRemaps(animations, hierarchy);
  lowerJoystickAnimationRemaps(animations);
  lowerSpatialConstraints(animations,componentByIndex);
  const chosen = selectedAnimation ? animations.find(item => item.name === selectedAnimation)
    : entryAnimations(records,animations,selectedStateMachine)[0] ?? animations[0];
  if (selectedAnimation && !chosen) throw Error('Unknown animation in selected artboard: ' + selectedAnimation);
  if (chosen) animations.splice(0, animations.length, chosen);
  const clips = []; let cursor = 0;
  for (const item of animations) { item.start = cursor; clips.push({ name: item.name, start: cursor, duration: item.duration }); cursor += item.duration; }
  const tracksByBinding = new Map();
  for (const item of animations) {
    for (const group of timelineAnimationGroups(item)) {
      if (group.target.nodeEligible === false) continue;
      const times = [...new Set([...group.curves.values()].flatMap(curve => curve.keys.map(key => key.frame / item.fps)))].sort((left, right) => left - right);
      if (times.length === 1 && times[0] < item.duration) times.push(item.duration);
      const values = [];
      for (const time of times) values.push(...coreTrackValue(group, time));
      const binding = `${group.target.objectId}\0${group.property}`;
      const size = group.property === 'position' || group.property === 'scale' ? 2 : 1;
      let track = tracksByBinding.get(binding);
      if (!track) {
        track = { node: group.target.objectId, property: group.property, interpolation: timelineCurvesInterpolation([...group.curves.values()]), times: [0], values: coreTrackBase(group) };
        tracksByBinding.set(binding, track);
      }
      if (item.start > track.times.at(-1) + 1e-6) {
        const previous = track.values.slice(-size);
        track.times.push(item.start - 1e-6); track.values.push(...previous);
      }
      for (let index = 0; index < times.length; index++) {
        let at = item.start + times[index];
        if (index === times.length - 1 && times[index] >= item.duration && item.start + item.duration < cursor) at -= 1e-6;
        const sample = values.slice(index * size, index * size + size);
        const last = track.times.at(-1);
        if (Math.abs(last - at) <= 1e-9) track.values.splice(track.values.length - size, size, ...sample);
        else { track.times.push(at); track.values.push(...sample); }
      }
    }
  }
  return {
    duration: cursor || 2, endBehavior: animations.length === 1 && !animations[0].fields.loopValue ? 'hold' : 'loop', clips, tracks: [...tracksByBinding.values()],
  };
}

function lowerScriptedGrids(records,hierarchy,nodes,programs,artifacts) {
  const model=hierarchy.viewModels?.contextForArtboard(hierarchy.artboardObjectId);
  const part=artifacts.artifacts.find(a=>a.capability==='data-binding'), data=part?.document;
  const byId=new Map(nodes.map(n=>[n.id,n]));
  for(const host of hierarchy.entries) {
    if(host.sourceName!=='ScriptedLayout' || host.sourceObjectId!==host.objectId ||
        programs.get(host.fields.scriptAssetId??0)?.kind!=='checker-grid') continue;
    const parent=hierarchyParentEntry(hierarchy,host), node=byId.get(host.objectId);
    if(!node || !parent || !Number.isFinite(parent.fields.width) || !Number.isFinite(parent.fields.height)) continue;
    const inputs={}, bindings=[];
    const children=hierarchy.entries.filter(e=>e.scopeKey===host.scopeKey && e.fields.parentId===host.componentIndex);
    if(children.length!==4) continue;
    for(const child of children) {
      const name=child.fields.name;
      if(child.sourceName!=='ScriptInputNumber' || !['rows','columns','padding','spacing'].includes(name) || Object.hasOwn(inputs,name)) break;
      const index=records.findIndex(r=>r.visit.neutralObjectId===child.sourceObjectId);
      const input={initial:child.fields.propertyValue??0}, binding=records[index+1];
      if(binding?.visit.sourceName==='DataBindContext') {
        const path=riveBindingPath(binding.fields.sourcePathIds), property=model?.properties[path?.[1]];
        if(path?.length!==2 || path[0]!==model?.modelId ||
            !data || !property || property.sourceName!=='ViewModelPropertyNumber' ||
            binding.fields.propertyKey!==243 || binding.fields.flags || binding.fields.converterId!==undefined) break;
        input.binding=binding.visit.neutralObjectId;
        bindings.push({id:input.binding,direction:'read',target:host.objectId,targetPath:['grid',name],
          source:{mode:'explicit',instance:data.models[0].defaultInstance,path:[property.name]}});
      }
      inputs[name]=input;
    }
    if(Object.keys(inputs).length!==4) continue;
    for(const binding of bindings) {
      data.bindings.push(binding);
      artifacts.coverageByObjectId.set(binding.id,{capability:part.capability,artifactId:part.id});
    }
    artifacts.warnings=artifacts.warnings.filter(w=>w.objectId!==host.sourceObjectId ||
      w.message!=='No native implementation for this embedded script callback');
    node.extensions.gridDrawingV1={size:[parent.fields.width,parent.fields.height],inputs};
    node.extensions.outlineCoverage=true;
    node.extensions.compositeCoverage=true;
    const paint=color=>({type:'org.haiyue.vector-shape@1',commands:'MLLLZ',values:[0,0,1,0,1,1,0,1],
      fill:{kind:'solid',color:color.map(v=>v/255)}});
    node.components=[paint([66,135,245,255]),paint([245,135,66,255]),{
      type:'org.haiyue.vector-shape@1',commands:'MLLLZ',values:[0,0,1,0,1,1,0,1],
      stroke:{color:[40/255,40/255,40/255,1],width:2,miterLimit:4,lineJoin:'miter',lineCap:'butt'}
    }];
  }
}

export function riveKeyFrameInterpolationType(value) {
  return Number.isFinite(value) ? Number(value) : 0;
}

const keyedLineages = new Map(RIVE_OBJECTS.map(type => [type.name, type.lineage]));
const keyedFields = new Map(RIVE_PROPERTIES.map(field => [field.key, field]));

export function keyedPropertyName(target, key) {
  const field = keyedFields.get(key);
  return field && keyedLineages.get(target?.sourceName)?.includes(field.owner) ? field.name : null;
}

function parseTimelineAnimations(records, componentByIndex, propertyNames, paintTargets) {
  const animations = []; let animation = null; let target = null; let property = null;
  const artboardSourceIndex = records[0]?.visit.sourceObjectIndex ?? 0;
  const elastic = new Map();
  let slot=0;
  for(const record of records) {
    if(record.visit.sourceName==='DataBindContext') continue;
    if(record.visit.sourceName==='ElasticInterpolator') {
      const {easingValue=1,amplitude=1,period=1}=record.fields;
      const easing=['in','out','in-out'][easingValue];
      if(easing && amplitude===1 && period>=0) elastic.set(slot,{kind:'elastic',amplitude,easing,period:period||.5});
    }
    slot++;
  }
  const interpolators = new Map(records
    .filter(record => ['CubicEaseInterpolator', 'CubicInterpolator'].includes(record.visit.sourceName))
    .map(record => [record.visit.sourceObjectIndex - artboardSourceIndex, [
      finite(record.fields.x1) ?? 0.42,
      finite(record.fields.y1) ?? 0,
      finite(record.fields.x2) ?? 0.58,
      finite(record.fields.y2) ?? 1,
    ]]));
  for (const record of records) {
    const source = record.visit.sourceName;
    if (source === 'LinearAnimation') {
      animation = {
        name: string(record.fields.name) ?? `animation-${animations.length}`,
        fps: positive(record.fields.fps, 60), frameDuration: positive(record.fields.duration, 60), curves: [],
        loopValue: record.fields.loopValue ?? 0, enableWorkArea: record.fields.enableWorkArea === true,
        workStartFrame: finite(record.fields.workStart) ?? 0,
        workEndFrame: finite(record.fields.workEnd),
      };
      animation.duration = animation.frameDuration / animation.fps;
      animations.push(animation); target = null; property = null;
    } else if (!animation) continue;
    else if (source === 'KeyedObject') {
      target = componentByIndex.get(record.fields.objectId) ?? null; property = null;
    } else if (source === 'KeyedProperty') {
      property = keyedPropertyName(target, record.fields.propertyKey);
      if (target && property) animation.curves.push({ target, property, keys: [] });
    } else if (paintTargets && source==='KeyFrameCallback' && property==='trigger') {
      const event=eventDescriptor(target,componentByIndex);
      if (event) (animation.callbacks ??= []).push({event,id:record.visit.neutralObjectId,time:(record.fields.frame ?? 0)/animation.fps});
    } else if (paintTargets && source==='KeyFrameString' && target?.sourceName==='CustomPropertyString' && property==='propertyValue') {
      const curve=animation.curves.at(-1);
      if (curve?.target!==target || curve.property!==property) continue;
      const frame=record.fields.frame??0;
      curve.keys.push({frame,time:frame/animation.fps,value:record.fields.value??'',interpolationType:0});
    } else if (paintTargets && source==='KeyFrameString' && target?.sourceName==='TextValueRun' && property==='text') {
      const curve=animation.curves.at(-1), text=componentByIndex.get(target.fields.parentId);
      if (curve?.target!==target || text?.sourceName!=='Text') continue;
      const runs=[...componentByIndex.values()].filter(r=>r.sourceName==='TextValueRun' && r.fields.parentId===target.fields.parentId);
      if(runs.length!==1)continue;
      curve.textOwner=text.objectId;
      const frame=record.fields.frame??0;
      curve.keys.push({frame,time:frame/animation.fps,value:record.fields.value??'',interpolationType:0});
    } else if ((/^KeyFrame(?:Double|Id|Bool|Color)$/u.test(source) || ['KeyFrameUint','KeyFrameInt'].includes(source) && target?.stateLayout) && target && property) {
      const value = record.fields.value ?? (source==='KeyFrameColor' && paintTargets ? [0,0,0,0] : defaultKeyFrameValue(source));
      const paint = source === 'KeyFrameColor' && property === 'colorValue' && isFiniteColor(value)
        && paintTargets?.get(componentByIndex.get(target.fields.parentId)?.objectId);
      if (!Number.isFinite(value) && !(source==='KeyFrameBool' && property==='nestedValue' && target?.sourceName==='NestedBool') && !(paint && paint.color === target.objectId)) continue;
      const curve = animation.curves.at(-1);
      if (curve?.target !== target || curve?.property !== property) continue;
      if(target.stateLayout) curve.layoutOwner=target.flowParticipant ? target : componentByIndex.get(target.fields.parentId);
      if (paint) curve.paint = paint;
      const effect=paintTargets?.get(target.objectId);
      if(effect?.effects?.[property])curve.paint={...effect,field:effect.effects[property],base:target.fields[property]??0};
      if (property==='thickness' && target.sourceName==='Stroke' && value>=0) {
        const stroke = paintTargets?.get(target.objectId);
        if (stroke?.kind==='stroke') curve.paint = stroke;
      }
      const frame = Number.isFinite(record.fields.frame) ? record.fields.frame : 0;
      const easing = interpolators.get(record.fields.interpolatorId);
      curve.keys.push({
        frame, time: frame / animation.fps, value,
        // InterpolatingKeyFrame omits its schema-default Hold value. Linear
        // and cubic keys serialize 1 and 2 respectively.
        interpolationType: riveKeyFrameInterpolationType(record.fields.interpolationType),
        ...(easing?.every(Number.isFinite) ? { easing } : {}),
        ...(record.fields.interpolationType===4 && elastic.has(record.fields.interpolatorId) &&
          {elastic:elastic.get(record.fields.interpolatorId)}),
      });
    }
  }
  splitMeshVertexCurves(animations);
  lowerBoneLengths(animations,componentByIndex);
  if (paintTargets) {
    lowerJoystickAnimationRemaps(animations);
    lowerSpatialConstraints(animations,componentByIndex);
  }
  return animations.map(normalizeAnimationWorkArea);
}

function vertexYNode(entry){return entry.objectId+'-mesh-position-y';}

// HYA position tracks interpolate a vector as a unit. Distinct node bindings
// preserve both Rive axes when their key times or easing functions differ.
function splitMeshVertexCurves(animations){
  for(const animation of animations)for(const curve of animation.curves){
    if(curve.property==='offset' && curve.target.sliceDriver)curve.property='x';
    if(curve.property==='y' && curve.target.splitVertexAxes)
      curve.target={...curve.target,objectId:vertexYNode(curve.target)};
  }
}

function lowerBoneLengths(animations, slots) {
  const children = new Map();
  for (const entry of slots.values()) {
    if (entry.sourceName !== 'Bone') continue;
    const parent = slots.get(entry.fields.parentId);
    if (parent?.sourceName !== 'Bone' && parent?.sourceName !== 'RootBone') continue;
    if (!children.has(parent)) children.set(parent,[]);
    children.get(parent).push(entry);
  }
  if (!children.size) return;
  for (const animation of animations) {
    animation.curves = animation.curves.flatMap(curve => {
      const bones = curve.property === 'length' && children.get(curve.target);
      return bones ? bones.map(target=>({...curve,target,property:'x'})) : [curve];
    });
  }
}

export function normalizeAnimationWorkArea(animation) {
  const fps = positive(animation.fps, 60);
  const frameDuration = positive(animation.frameDuration, fps);
  const startFrame = animation.enableWorkArea === true
    ? Math.max(0, Math.min(frameDuration, finite(animation.workStartFrame) ?? 0))
    : 0;
  const requestedEnd = animation.enableWorkArea === true
    ? finite(animation.workEndFrame) ?? frameDuration
    : frameDuration;
  const endFrame = Math.max(startFrame, Math.min(frameDuration, requestedEnd));
  const startTime = startFrame / fps;
  const endTime = endFrame / fps;
  const duration = Math.max(1 / fps, endTime - startTime);
  const curves = animation.curves.map(curve => {
    if (!curve.keys.length) return curve;
    const sourceKeys = [...curve.keys].sort((left, right) => left.time - right.time);
    const startValue = curveAt({ keys: sourceKeys }, startTime, sourceKeys[0].value);
    const endValue = curveAt({ keys: sourceKeys }, endTime, sourceKeys.at(-1).value);
    const startSource = [...sourceKeys].reverse().find(key => key.time <= startTime) ?? sourceKeys[0];
    const keys = [{ ...startSource, frame: 0, time: 0, value: startValue }];
    for (const key of sourceKeys) {
      if (key.time <= startTime + 1e-9 || key.time >= endTime - 1e-9) continue;
      const time = key.time - startTime;
      keys.push({ ...key, frame: time * fps, time });
    }
    const last = keys.at(-1);
    if (Math.abs(last.time - duration) <= 1e-9) {
      keys[keys.length - 1] = { ...last, frame: duration * fps, time: duration, value: endValue };
    } else {
      keys.push({ ...sourceKeys.at(-1), frame: duration * fps, time: duration, value: endValue });
    }
    return { ...curve, keys };
  });
  return { ...animation, ...(animation.callbacks && {callbacks:animation.callbacks.filter(k=>k.time>=startTime && k.time<=endTime).map(k=>({...k,time:k.time-startTime}))}), duration, workArea: { start: startTime, end: endTime }, curves };
}

async function attachScopedVectorMorphs(vectorComponents, hierarchy, report, objects, duration) {
  if (!hierarchy.animationScopes?.length || (!vectorComponents.size && !hierarchy.clipSources?.length)) return;
  const propertyNames = new Map(RIVE_PROPERTIES.map(value => [value.key, value.name]));
  for (const scope of hierarchy.animationScopes) {
    const records = selectedArtboardVisits(report, scope.artboardObjectId).map(visit => ({
      visit, fields: namedFields(objects.get(visit.neutralObjectId), visit),
    }));
    const animations = parseTimelineAnimations(records, scope.nodeByComponentIndex, propertyNames);
    const schedules = scopedAnimationSchedules(scope, animations, duration);
    if (schedules.length === 0) continue;
    const entries = [...scope.nodeByComponentIndex.values()];
    const byIndex = new Map(entries.map(entry => [entry.componentIndex, entry]));
    // Generated masks have no paint owner in the source. Track their entire
    // geometry subtree, including transforms of independently moving siblings.
    for(const {shape,component,clockwise} of hierarchy.clipSources??[]) {
      if(byIndex.get(shape.componentIndex)!==shape) continue;
      const sample=createShapePathSampler(shape,entries,schedules,{clockwise});
      const morph=sampleMorph(component,schedules,duration,sample);
      if(morph)component.morph=morph;
    }
    const shapeSchedules = new Map();
    const morphCurves = new Map();
    for (const schedule of schedules) {
      for (const curve of schedule.animation.curves) {
        if (!curve.keys.length || !isVectorGeometryEntry(curve.target)) continue;
        const shape = owningShape(curve.target, byIndex);
        if (!shape || !vectorComponents.has(shape.objectId)) continue;
        const values = shapeSchedules.get(shape) ?? [];
        if (!values.includes(schedule)) values.push(schedule);
        shapeSchedules.set(shape, values);
        const curves = morphCurves.get(shape) ?? [];
        curves.push(curve); morphCurves.set(shape, curves);
      }
    }
    for(const schedule of schedules) for(const curve of schedule.animation.curves) {
      if(!['AxisX','AxisY','NSlicedNode'].includes(curve.target?.sourceName) || !curve.keys.length)continue;
      const slice=curve.target.sourceName==='NSlicedNode'?curve.target:byIndex.get(curve.target.fields.parentId);
      if(slice?.sourceName!=='NSlicedNode')continue;
      for(const shape of entries.filter(n=>n.sourceName==='Shape' && vectorComponents.has(n.objectId))) {
        let ancestor=shape, depth=0;
        while(ancestor && ancestor!==slice && ++depth<=128)ancestor=byIndex.get(ancestor.fields.parentId);
        if(ancestor!==slice)continue;
        if(!shapeSchedules.has(shape))shapeSchedules.set(shape,[]);
        if(!shapeSchedules.get(shape).includes(schedule))shapeSchedules.get(shape).push(schedule);
        if(!morphCurves.has(shape))morphCurves.set(shape,[]);
        morphCurves.get(shape).push(curve);
      }
    }
    for (const [shape, relevant] of shapeSchedules) {
      const components = vectorComponents.get(shape.objectId);
      const commands = components?.[0]?.commands;
      if (!components?.length || typeof commands !== 'string') continue;
      const frameRate = Math.max(1, Math.min(60, ...relevant.map(value => value.animation.fps)));
      const frameCount = Math.max(1, Math.ceil(duration * frameRate));
      const times = []; const values = []; let topologyStable = true;
      const samplePath = createShapePathSampler(shape,entries,relevant);
      for (let frame = 0; frame <= frameCount; frame++) {
        const time = Math.min(duration, frame / frameRate);
        const path = samplePath(time);
        if (!path || path.commands !== commands || path.values.length !== components[0].values.length) {
          topologyStable = false; break;
        }
        times.push(time); values.push(...path.values);
      }
      if (!topologyStable || times.length < 2) continue;
      const valueSize = components[0].values.length;
      const first = values.slice(0, valueSize);
      if (!values.some((value, index) => Math.abs(value - first[index % valueSize]) > 1e-6)) continue;
      // Preserve Hold only when every contributing geometry curve is authored as
      // Hold. Ordinary point-path deformation remains continuous; discrete shape
      // rotation is already carried by its STEP transform track.
      const morph = { times, values, valueSize, interpolation: timelineCurvesInterpolation(morphCurves.get(shape) ?? []) };
      vectorComponents.set(shape.objectId, components.map(component => ({ ...component, morph })));
    }
  }
}

async function attachTextLayoutTracks(textComponents, hierarchy, report, objects, duration) {
  if (textComponents.size === 0) return;
  const propertyNames = new Map(RIVE_PROPERTIES.map(value => [value.key, value.name]));
  const scopes = hierarchy.animationScopes?.length > 0
    ? hierarchy.animationScopes
    : [{
        artboardObjectId: hierarchy.artboardObjectId,
        nodeByComponentIndex: new Map(hierarchy.entries.filter(value => value.instanceDepth === 0).map(value => [value.componentIndex, value])),
        sequence: [], parallel: [], exitSequence: [],
      }];
  const children = new Map();
  for (const entry of hierarchy.entries) {
    const key = componentScopeKey(entry.scopeKey, entry.fields.parentId);
    const values = children.get(key) ?? []; values.push(entry); children.set(key, values);
  }
  const styleRunOwners = new Map();
  for (const text of hierarchy.entries.filter(value => value.sourceName === 'Text')) {
    const component = textComponents.get(text.objectId)?.[0];
    if (component?.type !== 'text2d' || !component.styleRuns?.length) continue;
    const valueRuns = childEntries(children, text).filter(value => value.sourceName === 'TextValueRun');
    for (let index = 0; index < valueRuns.length; index++) {
      const styleId = valueRuns[index].fields.styleId;
      if (!Number.isSafeInteger(styleId) || !component.styleRuns[index]) continue;
      const key = `${text.scopeKey}\0${styleId}`;
      const owners = styleRunOwners.get(key) ?? [];
      owners.push(component.styleRuns[index]); styleRunOwners.set(key, owners);
    }
  }
  const bindings = new Map();
  for (const scope of scopes) {
    const records = selectedArtboardVisits(report, scope.artboardObjectId).map(visit => ({
      visit, fields: namedFields(objects.get(visit.neutralObjectId), visit),
    }));
    const animations = parseTimelineAnimations(records, scope.nodeByComponentIndex, propertyNames);
    let schedules;
    if (hierarchy.animationScopes?.length > 0) schedules = scopedAnimationSchedules(scope, animations, duration);
    else {
      let cursor = 0;
      schedules = animations.map(animation => {
        const start = cursor; cursor += animation.duration;
        return { animation, start, end: Math.min(duration, cursor) };
      });
    }
    for (const schedule of schedules) {
      for (const curve of schedule.animation.curves) {
        if (curve.keys.length === 0) continue;
        if (curve.property === 'paragraphSpacing' && curve.target?.sourceName === 'Text') {
          const component = textComponents.get(curve.target.objectId)?.[0];
          if (component?.type === 'text2d') addBinding(component, 'paragraphSpacingTrack', curve, schedule);
          continue;
        }
        const trackField = curve.property === 'lineHeight' ? 'lineHeightTrack'
          : curve.property === 'letterSpacing' ? 'trackingTrack'
            : curve.property === 'fontSize' ? 'fontSizeTrack' : null;
        if (!trackField || curve.target?.sourceName !== 'TextStylePaint') continue;
        const owners = styleRunOwners.get(`${curve.target.scopeKey}\0${curve.target.componentIndex}`) ?? [];
        for (const owner of owners) addBinding(owner, trackField, curve, schedule);
      }
    }
  }
  for (const { owner, field, samples } of bindings.values()) {
    samples.sort((left, right) => left.time - right.time);
    const times = []; const values = [];
    for (const sample of samples) {
      if (times.length > 0 && Math.abs(times.at(-1) - sample.time) <= 1e-8) values[values.length - 1] = sample.value;
      else { times.push(sample.time); values.push(sample.value); }
    }
    owner[field] = { times, values, valueSize: 1, interpolation: 'linear' };
  }

  function addBinding(owner, field, curve, schedule) {
    const key = `${curve.target.objectId}\0${field}\0${owner.start ?? 'component'}`;
    const binding = bindings.get(key) ?? { owner, field, samples: [] };
    bindings.set(key, binding);
    const localEnd = Math.max(0, schedule.end - schedule.start);
    const localTimes = [0, ...curve.keys.map(item => item.time).filter(time => time > 0 && time < localEnd), localEnd];
    if (curve.keys.some(key => key.interpolationType === 2 && key.easing)) {
      for (let time = 1 / Math.max(60, schedule.animation.fps); time < localEnd; time += 1 / Math.max(60, schedule.animation.fps)) localTimes.push(time);
    }
    localTimes.sort((left, right) => left - right);
    for (const localTime of localTimes) {
      binding.samples.push({
        time: Math.max(0, Math.min(duration, schedule.start + localTime)),
        value: curveAt(curve, Math.min(curve.keys.at(-1).time, localTime), curve.keys[0].value),
      });
    }
  }
}

function scopedAnimationSchedules(scope, animations, duration) {
  const animation=animations[scope.clipIndex];
  if (!animation) return [];
  const output=[];
  const end=animation.loopValue===1?duration:Math.min(duration,animation.duration);
  for(let start=0;start<end-1e-8;start+=animation.duration)output.push({animation,start,end:Math.min(end,start+animation.duration)});
  return output;
}

function isVectorGeometryEntry(entry) {
  return entry && (VECTOR_GEOMETRY_TYPES.has(entry.sourceName) || /Vertex$/u.test(entry.sourceName));
}

function owningShape(entry, byIndex) {
  let current = entry; const visited = new Set();
  for (let depth = 0; current && depth < 128; depth++) {
    if (current.sourceName === 'Shape') return current;
    const parent = current.fields.parentId;
    if (!Number.isSafeInteger(parent) || visited.has(parent)) return undefined;
    visited.add(parent); current = byIndex.get(parent);
  }
  return undefined;
}

function sampleMorph(component,schedules,duration,sample) {
  const fps=Math.min(60,Math.max(1,...schedules.map(s=>s.animation.fps)));
  const count=Math.ceil(duration*fps),valueSize=component.values.length;
  if(!sample.active || count<1 || (count+1)*valueSize>1000000)return;
  const times=[],values=[];
  for(let i=0;i<=count;i++) {
    const time=Math.min(duration,i/fps), path=sample(time);
    if(path?.commands!==component.commands || path.values.length!==valueSize)return;
    times.push(time);values.push(...path.values);
  }
  if(values.some((v,i)=>v!==values[i%valueSize]))
    return {times,values,valueSize,interpolation:timelineCurvesInterpolation(sample.active)};
}

export function createShapePathSampler(shape, entries, schedules, clip) {
  const descendants = new Set(); const pending = [shape.componentIndex];
  while (pending.length > 0) {
    const parent = pending.pop();
    for (const entry of entries) {
      if (entry.fields.parentId !== parent || descendants.has(entry.componentIndex)) continue;
      descendants.add(entry.componentIndex); pending.push(entry.componentIndex);
    }
  }
  const slots=new Map(entries.map(n=>[n.componentIndex,n]));
  let slice=shape, depth=0;
  while(slice && slice.sourceName!=='NSlicedNode' && ++depth<128) slice=slots.get(slice.fields.parentId);
  if(!clip && slice?.sourceName==='NSlicedNode') {
    descendants.add(slice.componentIndex);
    for(const e of entries)if(e.fields.parentId===slice.componentIndex && /^Axis[XY]$/.test(e.sourceName))descendants.add(e.componentIndex);
  } else slice=undefined;
  const clones = new Map(entries.filter(entry => descendants.has(entry.componentIndex)).map(entry => [
    entry.componentIndex, { ...entry, fields: {...entry.fields} },
  ]));
  const children = new Map();
  for (const entry of clones.values()) {
    const key = componentScopeKey(entry.scopeKey,entry.fields.parentId);
    if (!children.has(key)) children.set(key,[]);
    children.get(key).push(entry);
  }
  const contours=shapeContours(children,shape);
  const bindings=schedules.map(({start,end,animation})=>({start,end,duration:animation.duration,
    curves:animation.curves.filter(curve=>curve.keys.length && clones.has(curve.target?.componentIndex))
      .map(curve=>({curve,fields:clones.get(curve.target.componentIndex).fields,base:curve.target.fields[curve.property]}))}));
  const mounted=slice && {entries:entries.map(e=>clones.get(e.componentIndex)??e)};
  const sample=time => {
    for (const {curves} of bindings) for (const {curve,fields,base} of curves) fields[curve.property]=base;
    for (const {start,end,duration,curves} of bindings) {
      if (time<start-1e-8 || time>end+1e-8) continue;
      const localTime=Math.max(0,Math.min(duration,time-start));
      for (const {curve,fields} of curves)
        fields[curve.property]=curveAt(curve,localTime,finite(fields[curve.property])??curve.keys[0].value);
    }
    if(clip)return subtreeClipPath(children,shape,clip.clockwise);
    const path=compoundVectorPath(contours.map(contour=>contourPath(children,contour)).filter(Boolean), childEntries(children,shape).some(p=>p.sourceName==='Fill'));
    return mounted?deformVectorPathThroughNSlice(mounted,shape,path):path;
  };
  const active=bindings.flatMap(b=>b.curves.map(c=>c.curve));
  if(active.length)sample.active=active;
  return sample;
}

// Vertex handles, path rotation and corner radii must be evaluated together
// in clip-local time. A shape with more than one paint shares one path sample.
const pathFields = new Set(['x','y','width','height','scaleX','scaleY','rotation','originX','originY',
  'cornerRadiusTL','cornerRadiusTR','cornerRadiusBL','cornerRadiusBR','radius','innerRadius',
  'inRotation','outRotation','distance','inDistance','outDistance']);
export function lowerStatePaths(animations, slots, components, takeover=false, budget=1_000_000) {
  const entries = [...slots.values()];
  const refinements = [];
  let remaining = budget;
  for (const animation of animations) {
    const groups = new Map();
    for (const curve of animation.curves) {
      if (!curve.keys.length || !isVectorGeometryEntry(curve.target) || !pathFields.has(curve.property)) continue;
      const shape = owningShape(curve.target, slots);
      if (!shape || !components.has(shape.objectId)) continue;
      if (!groups.has(shape)) groups.set(shape, []);
      groups.get(shape).push(curve);
    }
    for (const [shape, curves] of groups) {
      const paints = components.get(shape.objectId);
      const base = paints[0];
      if (!base?.commands || paints.some(p => p.commands !== base.commands || (p.morph && !takeover) ||
          p.values.length !== base.values.length)) continue;
      const changing = curves.some(c => c.keys.some(k => k.value !== c.keys[0].value));
      const fps = Math.min(60, animation.fps);
      const count = changing ? Math.ceil(animation.duration * fps) : 0;
      const size = paints.length * base.values.length;
      if (count > 3600 || (count + 1) * size > remaining) continue;
      const times = new Set([0]);
      if (changing) {
        for (let frame = 1; frame < count; ++frame) times.add(frame / fps);
        for (const curve of curves) for (const k of curve.keys) times.add(k.time);
        times.add(animation.duration);
      }
      if (times.size * size > remaining) continue;
      remaining -= times.size * size;
      const schedule = [{start:0,end:animation.duration,animation:{...animation,curves}}];
      const samplePath=createShapePathSampler(shape,entries,schedule);
      const sample = time => {
        const path=samplePath(time);
        return path?.commands===base.commands && path.values.length===base.values.length &&
          path.values.every(Number.isFinite) ? path.values : undefined;
      };
      const keys = [];
      for (const time of [...times].sort((a,b) => a-b)) {
        const value=sample(time);
        if (!value) { keys.length = 0; break; }
        const key = {time,value};
        const previous = keys.at(-1);
        if (previous) {
          const held = curves.every(c => c.keys.findLast(k => k.time <= previous.time)?.interpolationType === 0);
          previous.interpolation = {kind:held ? 'hold' : 'linear'};
        }
        keys.push(key);
      }
      if (!keys.length) continue;
      animation.curves = animation.curves.filter(c => !curves.includes(c));
      const track={target:shape.objectId,paints,keys};
      (animation.paths ??= []).push(track);
      if (changing) refinements.push({track,sample,size});
    }
  }
  // Reserve every admitted authored track first. Spend only the remaining float
  // budget on intervals where linear interpolation moves a control point off its path.
  for (const {track,sample,size} of refinements) {
    const keys=track.keys, refined=[];
    let extra=Math.min(3601-keys.length,Math.floor(remaining/size));
    for (let i=0;i<keys.length-1;i++) {
      const left=keys[i],right=keys[i+1];
      refined.push(left);
      if (left.interpolation.kind==='hold' || extra<3) continue;
      const interior=[];
      let deviation=0;
      for (const fraction of [0.25,0.5,0.75]) {
        const time=left.time+(right.time-left.time)*fraction,value=sample(time);
        if (!value) break;
        for (let j=0;j<value.length;j++)
          deviation=Math.max(deviation,Math.abs(value[j]-(left.value[j]+(right.value[j]-left.value[j])*fraction)));
        interior.push({time,value,interpolation:{kind:'linear'}});
      }
      if (interior.length===3 && deviation>1/2048) {
        refined.push(...interior);
        extra-=3;
        remaining-=3*size;
      }
    }
    refined.push(keys.at(-1));
    track.keys=refined;
  }
  return budget-remaining;
}

function timelineAnimationGroups(animation) {
  const grouped = new Map();
  for (const curve of animation.curves) {
    const property = coreTrackProperty(curve.property);
    if (!property || curve.keys.length === 0 || curve.target?.transformTarget !== true) continue;
    const key = `${curve.target.objectId}\0${property}`;
    const group = grouped.get(key) ?? { target: curve.target, property, curves: new Map() };
    group.curves.set(curve.property, curve); grouped.set(key, group);
  }
  return [...grouped.values()];
}

function lowerStaticJoystickRemaps(animations, hierarchy) {
  for (const joystick of hierarchy.entries.filter(value => value.sourceName === 'Joystick')) {
    const handle = Number.isSafeInteger(joystick.fields.handleSourceId)
      ? hierarchy.entries.find(value => value.componentIndex === joystick.fields.handleSourceId)
      : null;
    const axes = handle ? joystickAxesFromHandle(joystick.fields, handle.fields) : {
      x: finite(joystick.fields.x) ?? 0,
      y: finite(joystick.fields.y) ?? 0,
    };
    for (const [axis, idField, flag] of [['x', 'xId', 1], ['y', 'yId', 2]]) {
      const drivenId = joystick.fields[idField];
      const driven = Number.isSafeInteger(drivenId) ? animations[drivenId] : null;
      if (!driven) continue;
      const inverted = (Number(joystick.fields.joystickFlags ?? 0) & flag) !== 0;
      const normalized = Math.max(0, Math.min(1, ((inverted ? -axes[axis] : axes[axis]) + 1) / 2));
      for (const curve of driven.curves) {
        if (!coreTrackProperty(curve.property) || curve.keys.length === 0 || curve.target?.transformTarget !== true) continue;
        curve.target.fields[curve.property] = curveAt(curve, normalized * driven.duration, curve.keys[0].value);
      }
    }
  }
}

function joystickAxesFromHandle(joystick, handle) {
  const width = positive(joystick.width, 100); const height = positive(joystick.height, 100);
  const left = (finite(joystick.posX) ?? 0) - width * (finite(joystick.originX) ?? 0.5);
  const top = (finite(joystick.posY) ?? 0) - height * (finite(joystick.originY) ?? 0.5);
  return {
    x: ((finite(handle.x) ?? 0) - left) * 2 / width - 1,
    y: ((finite(handle.y) ?? 0) - top) * 2 / height - 1,
  };
}

// At a fractional corner the two edge coverages are correlated. Rive's path
// coverage handles this case; the separable rectangle shader remains sufficient
// when one pair of edges is aligned with the source pixel grid.
function fractionalFilledRectangle(entry, components, translated) {
  if (entry.sourceName!=='Shape' || components?.length!==1 || entry.fields.rotation) return false;
  const [shape]=components;
  if (shape.commands!=='MLLLZ' || !shape.fill || shape.stroke || shape.feather) return false;
  // Nested offsets and gradient endpoints can land on both fractional axes
  // after contain/viewport scaling even if the author used integer coordinates.
  if ((entry.instanceDepth>0 && !entry.rowPaint) || (entry.fields.drawableFlags & 8) || shape.fill.kind==='linear-gradient') return true;
  if (shape.fill.kind!=='solid') return false;
  const points=shape.values;
  if (points?.length!==8) return false;
  const xs=new Set(),ys=new Set();
  for(let i=0;i<points.length;i+=2){
    xs.add((entry.fields.x ?? 0)+points[i]*(entry.fields.scaleX ?? 1));
    ys.add((entry.fields.y ?? 0)+points[i+1]*(entry.fields.scaleY ?? 1));
  }
  // A translation track can cross a fractional output pixel even when both
  // authored endpoints are integers. Cover the corner as one path throughout.
  return xs.size===2 && ys.size===2 &&
    (translated || [...xs].some(v=>!Number.isInteger(v)) && [...ys].some(v=>!Number.isInteger(v)));
}

// Joystick X/Y each seek a separate authored clip. Sample the union of the
// driver keys, crossed clip knots and the source frame clock for eased seeks.
// Constraints act on the composed pose. Bake in local coordinates, retaining
// authored discontinuities and using the same contour measure as path text.
export function lowerSpatialConstraints(animations,slots) {
  const entries=[...slots.values()];
  const parent=n=>slots.get(n.fields.parentId);
  let budget=1_000_000;
  for(const constraint of entries) {
    const follow=constraint.sourceName==='FollowPathConstraint';
    if(!follow && constraint.sourceName!=='DistanceConstraint')continue;
    const owner=parent(constraint),target=slots.get(constraint.fields.targetId);
    if(!owner?.transformTarget || !target || owner===target)continue;
    const shape=target.sourceName==='Shape'?target:VECTOR_GEOMETRY_TYPES.has(target.sourceName)?parent(target):undefined;
    if(follow && shape?.sourceName!=='Shape')continue;
    for(const animation of animations) {
      const {duration,fps,curves}=animation;
      const count=Math.ceil(duration*fps);
      if(!Number.isSafeInteger(count) || count<1 || count>16384)throw Error('Spatial constraint exceeds frame budget');
      const sample=follow && createShapePathSampler(shape,shape===target?entries:
        entries.filter(n=>n===target || n.fields.parentId!==shape.componentIndex),[{animation,start:0,end:duration}]);
      const tracks=Map.groupBy(curves.filter(c=>c.keys.length),c=>c.target);
      const fields=(node,time)=>{
        const f={...node.fields};
        for(const c of tracks.get(node)??[])f[c.property]=curveAt(c,time,f[c.property]);
        return f;
      };
      const world=(node,time)=>{
        let m=[1,0,0,1,0,0];
        for(let depth=0;node && node.componentIndex!==0;node=parent(node)) {
          if(++depth>128)throw Error('Invalid spatial constraint ancestry');
          m=multiplyAffine(riveLocalTransform(fields(node,time)),m);
        }
        return m;
      };
      const channels=['x','y'];
      if(follow && constraint.fields.orient!==false)channels.push('rotation');
      const frames=channels.map(()=>[]);
      const times=new Set(Array.from({length:count},(_,i)=>i/fps));
      times.add(duration);
      for(const n of [owner,target,constraint])for(const c of tracks.get(n)??[])
        for(const k of c.keys)if(k.time>=0 && k.time<=duration)times.add(k.time);
      if((budget-=times.size*channels.length)<0)throw Error('Spatial constraint exceeds key budget');
      let valid=true, angle;
      for(const time of [...times].sort((a,b)=>a-b)) {
        const f=fields(constraint,time), strength=f.strength??1;
        const space=world(parent(owner),time), inverse=invertAffine(space);
        if(!inverse){valid=false;break;}
        const pose=fields(owner,time), a=world(owner,time), b=world(target,time);
        let x=a[4],y=a[5],rotation=pose.rotation??0;
        if(follow) {
          const path=sample(time);
          if(!path || !/^M[LC]+Z?$/.test(path.commands)){valid=false;break;}
          const matrix=world(shape,time),points=[];
          for(let i=0;i<path.values.length;i+=2)points.push(transformAffinePoint(matrix,path.values[i],path.values[i+1]));
          const point=measurePath({points,commands:path.commands},{},true)?.(f.distance??0,0);
          if(!point){valid=false;break;}
          const base=Math.atan2(b[1],b[0]), delta=point.angle-base;
          const aim=base+strength*Math.atan2(Math.sin(delta),Math.cos(delta));
          let dest=riveLocalTransform({x:point.x+(f.offset?pose.x??0:0),y:point.y+(f.offset?pose.y??0:0),rotation:aim});
          if(f.sourceSpaceValue===1) {
            const inv=invertAffine(world(parent(target),time));
            if(!inv){valid=false;break;}
            dest=multiplyAffine(inv,dest);
          }
          if(f.destSpaceValue===1)dest=multiplyAffine(space,dest);
          x+=strength*(dest[4]-x);y+=strength*(dest[5]-y);
          const local=multiplyAffine(inverse,dest);
          rotation=Math.atan2(local[1],local[0]);
          if(angle!==undefined)rotation+=2*Math.PI*Math.round((angle-rotation)/(2*Math.PI));
          angle=rotation;
        } else {
          const dx=x-b[4],dy=y-b[5],distance=Math.hypot(dx,dy),limit=f.distance??100;
          if(distance>=.001 && !((f.modeValue??0)===0 && distance<limit || f.modeValue===1 && distance>limit)){
            const scale=(limit/distance-1)*strength;
            x+=dx*scale;y+=dy*scale;
          }
        }
        const values=[...transformAffinePoint(inverse,x,y),rotation];
        channels.forEach((_,i)=>frames[i].push({time,frame:time*fps,value:values[i],interpolationType:1}));
      }
      if(!valid)continue;
      animation.curves=curves.filter(c=>c.target!==owner || !channels.includes(c.property));
      channels.forEach((property,i)=>animation.curves.push({target:owner,property,keys:frames[i]}));
    }
  }
}

export function lowerJoystickAnimationRemaps(animations) {
  const sources=animations.map(a=>a.curves.slice());
  for (const animation of animations) {
    // Joystick::apply samples X then Y at weight 1, regardless of key order.
    // Let the state-machine layer mix the resulting pose exactly once.
    const axes=Map.groupBy(animation.curves.filter(c=>c.target?.sourceName==='Joystick'),c=>c.target);
    for(const drivers of axes.values())for (const driver of drivers.sort((a,b)=>Number(a.property==='y')-Number(b.property==='y'))) {
      if (driver.target?.sourceName!=='Joystick' || !['x','y'].includes(driver.property) || !driver.keys.length) continue;
      const x=driver.property==='x', fields=driver.target.fields;
      const id=x?fields.xId:fields.yId, driven=animations[id];
      if (!driven || driven===animation || !driven.duration) continue;
      const sign=(fields.joystickFlags??0)&(x?1:2)?-1:1;
      const seek=v=>Math.max(0,Math.min(1,(sign*v+1)*.5))*driven.duration;
      for (const source of sources[id]) {
        if (!source.keys.length || !coreTrackProperty(source.property) || !source.target?.transformTarget) continue;
        const times=new Set(driver.keys.map(k=>k.time));
        for(let i=1;i<driver.keys.length;i++) {
          const a=driver.keys[i-1], b=driver.keys[i];
          if(a.interpolationType===0 || a.value===b.value)continue;
          if(a.easing || source.keys.some(k=>k.easing)) {
            const count=Math.ceil((b.time-a.time)*animation.fps);
            if(count>16384)throw Error('Joystick remap exceeds timeline sample budget');
            for(let j=1;j<count;j++)times.add(a.time+j/animation.fps);
          }
          if(a.easing)continue;
          for(const key of source.keys) {
            const t=(sign*(key.time*2/driven.duration-1)-a.value)/(b.value-a.value);
            if(t>0 && t<1)times.add(a.time+t*(b.time-a.time));
          }
        }
        if(times.size>16384) throw Error('Joystick remap exceeds timeline sample budget');
        const keys=[...times].sort((a,b)=>a-b).map(time=>{
          const t=seek(curveAt(driver,time,0));
          const hold=driver.keys.findLast(k=>k.time<=time)?.interpolationType===0 ||
            source.keys.findLast(k=>k.time<=t)?.interpolationType===0;
          return {time,frame:time*animation.fps,value:curveAt(source,t,source.keys[0].value),interpolationType:hold?0:1};
        });
        const old=animation.curves.findIndex(c=>c.target===source.target&&c.property===source.property);
        const curve={...source,keys};
        if(old<0)animation.curves.push(curve);else animation.curves[old]=curve;
      }
    }
  }
}

function isolatedInventoryIcon(report,artboard) {
  return report.input.sha256==='6ff18f16bc96efe5fa7027bf5f149c55d722f5894f6f28083548d65ec40ca9cf' &&
    ['Icon Weapon','Icon Shield','Icon Tool','Icon QuickUse'].includes(artboard);
}

// A model-change listener is scoped to a mounted list item, not a pointer
// listener. Admit only an exact, single constant write on the same model.
function rowChangeListener(rows,scope,host,document){
  const start=rows.length-5;
  const tail=rows.slice(start);
  if(tail.map(r=>r.visit.sourceName).join('/')!==
    'StateMachineListener/ListenerInputTypeViewModel/BindablePropertyBoolean/DataBindContext/ListenerViewModelChange' ||
    rows.filter(r=>r.visit.sourceName==='StateMachine').length!==1) return;
  const [listener,event,literal,output]=tail.map(r=>r.fields);
  if(listener.targetId!==0 || event.listenerTypeValue!==11 || output.propertyKey!==634 ||
      output.flags!==1 || output.converterId!==undefined) return;
  const [a,b]=[event.viewModelPathIds,output.sourcePathIds].map(riveBindingPath);
  if([a,b].some(p=>p.length!==2 || p[0]!==scope.context.modelId))return;
  const watch=scope.context.properties[a[1]],write=scope.context.properties[b[1]];
  if (!['ViewModelPropertyNumber','ViewModelPropertyBoolean','ViewModelPropertyString'].includes(watch?.sourceName) ||
      write?.sourceName!=='ViewModelPropertyBoolean' || watch.name===write.name) return;
  const source=document.bindings.find(b=>b.id===host.objectId+'-items')?.source;
  const index=host.listSlots.findIndex(row=>row.node===scope.slots.get(0).objectId);
  if(!source || index<0)return;
  return {start,binding:tail[3].visit.neutralObjectId,owner:source.instance,path:source.path,
    ...(host.positionalList?{index}:{item:host.listSlots[index].item}),
    watch:watch.name,write:write.name,value:literal.propertyValue??false};
}

// New wire types without a dedicated HYA lowering must not silently appear
// as fully implemented simply because the surrounding artboard converted.
const formatOnlyTypes = new Set([
  'PaintImage','BitmapCache','SelectionStyle','LayerMask','ListenerInputTypePointerButton',
  'StringTemplateArgumentString','StringTemplateArgumentNumber','DataConverterStringTemplate',
  'ScriptInputBytes','ScriptInputComponent','ScriptInputVector','TextStyleDecoration','AngularGradient','TextStyleGlobal',
]);

function compileCapabilityArtifacts(report, records, programs, hierarchy, selection, referenceRuntime, sdkTarget,paintTargets,texts,vectorComponents,audioAssets) {
  const artifacts = []; const featureLedger = []; const coverageByObjectId = new Map();
  const scoped = selectedArtboardVisits(report, hierarchy.artboardObjectId);
  const rootIds = new Set(scoped.map(v=>v.neutralObjectId));
  const source=hierarchy.sourceBindings;
  const boundMotion = lowerBoundTimeline(source, records, hierarchy, selection, referenceRuntime, sdkTarget);
  const selectedRecords = records.filter(r=>rootIds.has(r.visit.neutralObjectId));
  const grid = lowerBoundGrid(source, hierarchy);
  const nestedBindings = source && !grid && !boundMotion
    ? lowerNestedBindings(source, records, hierarchy, paintTargets, texts, sdkTarget === 'candidate') : [];
  if (sdkTarget==='candidate' && source?.document.instances[0] && !hierarchy.resolvedModelPaths)
    hierarchy.resolvedModelPaths=new Map([['[]',{instance:source.document.instances[0].id,path:[]}]]);
  const converters = converterTable(records);
  const table=converterRecords(records);
  const eases=records.filter(r=>r.visit.sourceName.endsWith('Interpolator')&&!r.visit.sourceName.startsWith('DataConverter'));
  function numericRead(index,resolve) {
    const expression=numericExpression(records,table,eases,index,row=>{
      const leaf=resolve(row.fields.sourcePathIds);
      if(leaf?.kind!=='number' || leaf.indexOperation) return;
      const ref=hierarchy.resolvedModelPaths?.get(JSON.stringify(leaf.modelPath));
      if(ref)return {instance:ref.instance,path:[...ref.path,leaf.property]};
    });
    if(expression)return {operations:[{op:'custom',protocol:'org.haiyue.formula-f32',
      port:'evaluate',arguments:expression.args}],related:expression.related};
  }
  const callbacks = !boundMotion ? modelCallbacks(selectedRecords, source, programs, sdkTarget==='candidate', hierarchy.resolveOperand && ((field,path=[]) => hierarchy.resolveOperand(path,field)), source?.document.enums, sdkTarget==='candidate',converters,numericRead) : undefined;
  // When mounted alone, these menu icons have no category row or menu ancestor.
  // Rive leaves their unbound enum/number operands at the authored bindable value.
  if (callbacks && sdkTarget==='candidate' && isolatedInventoryIcon(report,selection?.artboard)) {
    const model=selectedRecords[0].fields.viewModelId;
    for (const [index,condition] of selectedRecords.entries()) {
      if (condition.visit.sourceName!=='TransitionViewModelCondition' || callbacks.has(condition)) continue;
      let cursor=index+1;
      const operand=()=>{
        const record=selectedRecords[cursor++];
        if (!record) return;
        if (record.visit.sourceName==='TransitionValueNumberComparator') return {kind:'Number',value:record.fields.value??0};
        const kind=record.visit.sourceName.slice('BindableProperty'.length);
        if (record.visit.sourceName!=='BindableProperty'+kind || !['Enum','Number'].includes(kind)) return;
        const binding=selectedRecords[cursor++], comparator=selectedRecords[cursor++];
        if (binding?.visit.sourceName!=='DataBindContext' || binding.fields.propertyKey!==(kind==='Enum'?637:636) ||
            binding.fields.flags || binding.fields.converterId!==undefined || comparator?.visit.sourceName!=='TransitionPropertyViewModelComparator') return;
        const path=riveBindingPath(binding.fields.sourcePathIds);
        if (path.length===2 && path[0]!==model) return {kind,value:record.fields.propertyValue??0};
      };
      const left=operand(),right=operand(),op=condition.fields.opValue??0;
      if(left && right && left.kind===right.kind && (op===0||op===1))
        callbacks.set(condition,{kind:'constant',value:(left.value===right.value)===(op===0)});
    }
  }
  const componentByIndex = new Map(hierarchy.entries.filter(e=>e.instanceDepth===0).map(e=>[e.componentIndex,e]));
  const statePaints = sdkTarget === 'candidate' ? paintTargets : undefined;
  const animations = parseTimelineAnimations(selectedRecords, componentByIndex, new Map(RIVE_PROPERTIES.map(p=>[p.key,p.name])), statePaints);
  if (sdkTarget === 'candidate') lowerNestedPadding(animations, componentByIndex, hierarchy);
  const graph = boundMotion
    ? (sdkTarget === 'candidate' ? boundPointerGraph(selectedRecords,componentByIndex,boundMotion) : {state:boundMotion.state})
    : compileGraph(selectedRecords, animations, componentByIndex, selection,
    {coreTrackBase,coreTrackProperty,coreTrackValue}, sdkTarget === 'candidate', callbacks);
  // The Rive public observer exposes only the selected machine's own layers.
  // Preserve the authorship of lowered layers separately from all runtime traces.
  if (sdkTarget === 'candidate') lowerBoundSolos(graph,componentByIndex);
  const rootMachine = graph.state?.stateMachines[0];
  if (rootMachine) {
    if (graph.numberComparisons?.length) componentByIndex.get(0).numberComparisons=
      graph.numberComparisons.map(pair=>({...pair,machine:rootMachine.id}));
    // A newly entered keyed pose first presents its authored origin. Keep the
    // transform and its callback on the same clip clock, also for a selected root.
    const timedPoses=new Set(animations.flatMap((a,i)=>a.callbacks?.length && a.curves.some(c=>coreTrackProperty(c.property)) ? ['clip-'+i] : []));
    const curves=hierarchy.powerCurves?.byId;
    const timedLayers=rootMachine.layers.filter(l=>l.states.some(s=>timedPoses.has(s.motion?.clip)) ||
      (curves && l.transitions.some(t=>[...curves.values()].some(c=>c.transitions.has(t.id))))).map(l=>l.id);
    if (timedLayers.length) componentByIndex.get(0).firstPoseLayers={machine:rootMachine.id,layers:timedLayers};
    const fitted = new Set(animations.flatMap((a,i) => a.paddingFit ? ['clip-' + i] : []));
    const layers = rootMachine.layers.filter(l => l.states.some(s => fitted.has(s.motion.clip))).map(l => l.id);
    if (layers.length) componentByIndex.get(0).sourceLayerTiming = {machine:rootMachine.id,layers};
  }
  // The private listener layers run actions only. They have no authored
  // animation and must not appear in the root playback's active clip list.
  const playbackLayers=rootMachine?.layers.filter(layer=>!layer.id.startsWith('watch-') && !layer.id.startsWith('solo-'));
  if (rootMachine && (boundMotion || hierarchy.machineScopes.length || hierarchy.draws.length ||
      playbackLayers.length !== rootMachine.layers.length)) {
    componentByIndex.get(0).rootPlayback = {
      machine:rootMachine.id,
      layers:playbackLayers.map(layer => layer.id),
      ...(boundMotion?.animationName && {basisAnimation:boundMotion.animationName}),
    };
  }
  // A child instance contributes independently advancing layers. Only project
  // complete child layers. Fully resolved model-only listeners can run without
  // a child clip. Missing animation and hit geometry stay diagnostic.
  // The collection compiler must provide both enum branches and all light poses.
  const nestedMachines=new Set(hierarchy.categoryAnchors?[hierarchy.categoryMachine]:[]), incompleteMachines=new Map(), recordById=new Map(records.map(r=>[r.visit.neutralObjectId,r])), propertyNames=new Map(RIVE_PROPERTIES.map(p=>[p.key,p.name]));
  const expandedNodes = new Map(hierarchy.entries.map(node => [node.objectId,node]));
  const movableRoots = new Set(hierarchy.entries.flatMap(entry => (entry.listSlots ?? []).map(slot => slot.node)));
  const scalarSources = new Map();
  // Extra mounted morphs share one budget across all repeated instances.
  let extraPathFloats = 48000;
  for (const scope of hierarchy.machineScopes) {
    const rows=selectedArtboardVisits(report,scope.board).map(v=>recordById.get(v.neutralObjectId));
    const machine=rows.filter(r=>r.visit.sourceName==='StateMachine')[scope.index];
    if (!machine?.fields.name) continue;
    const ids=new Set(rows.map(r=>r.visit.neutralObjectId));
    const typed=scope.context && scalarBindings(records,{partial:true,unbound:true,modelIndex:scope.context.modelId,scope:ids});
    const localOperand=hierarchy.componentOperands?.get(scope.slots) ?? (hierarchy.resolveOperand && ((field,path=scope.path) => hierarchy.resolveOperand(path,field)));
    const resolveChild=localOperand && ((field,path=scope.path)=>localOperand(field,path) ?? hierarchy.machineIndexOperand?.(path,field));
    const conditions=modelCallbacks(rows,typed,programs,false, resolveChild, source?.document.enums, sdkTarget==='candidate',converters,numericRead);
    const childAnimations = parseTimelineAnimations(rows,scope.slots,propertyNames,statePaints);
    // A component-list slot positions its artboard. Rive's editor coordinates
    // on the artboard itself do not translate its content inside the slot.
    if (scope.path?.some(segment=>typeof segment==='number')) {
      const root=scope.slots.get(0);
      for(const clip of childAnimations) clip.curves=clip.curves.filter(c=>
        c.target!==root || (c.property!=='x' && c.property!=='y'));
    }
    if (sdkTarget==='candidate') lowerNestedPadding(childAnimations,scope.slots,hierarchy);
    const stateStar=sdkTarget==='candidate' && childAnimations.some(a=>a.curves.some(c=>c.target?.sourceName==='Star' && c.property==='innerRadius'));
    // Mounted timelines own their geometry independently of the root clip.
    const rowPaths=sdkTarget==='candidate' && scope.inList &&
      childAnimations.some(a=>a.curves.some(c=>/Vertex$/.test(c.target?.sourceName) && ['x','y'].includes(c.property)));
    const extraPaths = sdkTarget==='candidate' && !scope.independentPose && !stateStar && !rowPaths && extraPathFloats>0 &&
      childAnimations.some(a=>a.curves.some(c=>isVectorGeometryEntry(c.target) && pathFields.has(c.property)));
    if (scope.independentPose || stateStar || rowPaths) lowerStatePaths(childAnimations, scope.slots, vectorComponents,stateStar || rowPaths);
    const pathCost = extraPaths ? lowerStatePaths(childAnimations, scope.slots, vectorComponents,true,extraPathFloats) : 0;
    const host=expandedNodes.get(hierarchy.parentNodeByObjectId.get(scope.slots.get(0).objectId));
    const change=sdkTarget==='candidate' && host?.listSlots && scope.context &&
      rowChangeListener(rows,scope,host,source.document);
    let child=compileGraph(change?rows.slice(0,change.start):rows,childAnimations,scope.slots,{stateMachine:machine.fields.name},
      {coreTrackBase,coreTrackProperty,coreTrackValue},sdkTarget==='candidate',conditions);
    const movingList = scope.path?.some(segment => typeof segment === 'number');
    let slotDepth = 0;
    if (movingList) {
      for (let id = scope.slots.get(0).objectId; id; id = hierarchy.parentNodeByObjectId.get(id))
        if (movableRoots.has(id)) slotDepth++;
    }
    const hasSlots = !movingList || slotDepth === scope.path.filter(segment => typeof segment === 'number').length;
    const partialPose = scope.independentPose && child.clipOnlyWarnings;
    if (partialPose) graph.warnings.push(...child.warnings);
    // An unhandled input route does not invalidate an independently executable
    // animation graph. Keep the failure attached to this particular instance.
    const missingLink = child.modelLinks.some(link =>
      !hierarchy.resolvedModelPaths?.has(JSON.stringify(link.modelPath ?? scope.path)));
    const keepLayers=sdkTarget==='candidate' && (child.listenerOnlyWarnings || (!partialPose && child.clipOnlyWarnings && child.modelLinks.length>0)) && child.state &&
      !missingLink;
    if (keepLayers) {
      const id=machine.visit.neutralObjectId, reasons=incompleteMachines.get(id)??new Set();
      for(const warning of child.warnings) reasons.add(warning.message);
      incompleteMachines.set(id,reasons);
    }
    if (!child.state || (child.warnings.length && !partialPose && !keepLayers) || child.alignments?.length || (child.interaction && !hasSlots) ||
        missingLink) {
      const id=machine.visit.neutralObjectId;
      const reasons=incompleteMachines.get(id)??new Set();
      for (const warning of child.warnings) reasons.add(warning.message);
      if (!child.state) reasons.add('no executable state');
      if (child.alignments?.length) reasons.add('alignment');
      if (!hasSlots) reasons.add('missing list slot');
      if (missingLink) reasons.add('missing model path');
      incompleteMachines.set(id,reasons);
      if (sdkTarget!=='candidate' || !graph.state || !hasSlots ||
          !hierarchy.resolvedModelPaths?.has(JSON.stringify(scope.path))) continue;
      child=standaloneModelListeners(child);
      if (!child || child.modelLinks.some(link=>!hierarchy.resolvedModelPaths.has(JSON.stringify(link.modelPath??scope.path)))) continue;
    }
    // A mounted timeline may have baked the same contour for seek-only
    // playback. Discard its copy only after accepting a live morph track.
    extraPathFloats -= pathCost;
    if (stateStar || rowPaths || pathCost) for(const channel of child.state.channels) {
      if(channel.path.endsWith('.vector.morph'))
        for(const paint of vectorComponents.get(channel.target)??[]) delete paint.morph;
    }
    if (!graph.state) graph.state={...child.state,channels:[],clips:[],stateMachines:[{id:'nested-playback',inputs:[],layers:[]}]};
    const target=graph.state, top=target.stateMachines[0], m=child.state.stateMachines[0], prefix=scope.machinePrefix ?? scope.prefix;
    const name=id=>prefix+id;
    if(change){
      const {start,binding,...rule}=change;
      scope.slots.get(0).rowChange={...rule,machine:top.id,layers:m.layers.map(l=>name(l.id)),
        inputs:m.inputs.filter(i=>i.type!=='trigger').map(i=>({id:name(i.id),value:i.defaultValue}))};
      nestedBindings.push(binding);
    }
    for(const action of child.modelActions??[]) (graph.modelActions??=[]).push({...action,
      binding:name(action.binding),layer:name(action.layer),...(action.read && {read:name(action.read)})});
    for(const pair of child.numberComparisons??[]) {
      (componentByIndex.get(0).numberComparisons??=[]).push({
        ...pair,machine:top.id,left:name(pair.left),...(pair.right && {right:name(pair.right)}),input:name(pair.input)
      });
    }
    for (const d of child.durationInputs??[]) (graph.durationInputs??=[]).push({...d,layer:name(d.layer),input:name(d.input)});
    for (const blend of child.orderedBlends ?? []) (graph.orderedBlends ??= []).push({...blend,layer:name(blend.layer)});
    // A stateful child can write its animated value back into the parent.
    // Sample its newly selected clip at t=0 before publishing that value.
    if ((hasSlots && Array.from(scope.slots.values()).some(slot => slot.stateLayout)) ||
        (!scope.independentPose && scope.componentFields?.some(({binding})=>binding.fields.flags & 2))) {
      scope.slots.get(0).sourceLayerTiming = {machine:top.id,layers:m.layers.map(l => name(l.id))};
    } else if (scope.independentPose) {
      const branch = expandedNodes.get(hierarchy.parentNodeByObjectId.get(scope.slots.get(0).objectId));
      branch.sourceLayerTiming = {machine:top.id,layers:m.layers.map(l => name(l.id))};
    }
    mergeNestedListeners(graph,child,scope,hierarchy,expandedNodes,top.id,name,movingList || sdkTarget==='candidate');
    for (const listener of child.interaction?.listeners ?? [])
      coverageByObjectId.set(listener.id,{capability:'interaction',artifactId:'pointer-listeners'});
    target.channels.push(...child.state.channels);
    target.clips.push(...child.state.clips.map(c=>({...c,id:name(c.id)})));
    top.inputs.push(...m.inputs.map((input,index) => {
      const port = scope.exposedInputs?.find(p => p.fields.inputId === index);
      const type = {NestedBool:'boolean',NestedNumber:'number',NestedTrigger:'trigger'}[port?.sourceName];
      const sourceInput = child.inputSources?.get(input.id);
      if (sourceInput) scalarSources.set(name(input.id),port?.sourceObjectId ?? sourceInput);
      return {...input,id:name(input.id), ...(type === input.type && type !== 'trigger' &&
        {defaultValue:port.fields.nestedValue ?? (type === 'number' ? 0 : false)})};
    }));
    if (m.layers.length && (scope.boundLayoutBoard || hierarchy.draws.some(draw => draw.target === prefix + scope.board) ||
        child.state.channels.some(channel=>channel.path==='rive.event'))) {
      scope.slots.get(0).firstPoseLayers = {machine:top.id, layers:m.layers.map(layer => name(layer.id))};
    }
    for (const layer of m.layers) top.layers.push({...layer,id:name(layer.id),order:top.layers.length,
      states:layer.states.map(s=>({...s,motion:scopeMotion(s.motion,name)})),
      transitions:layer.transitions.map(t=>({...t,conditionGroups:t.conditionGroups.map(g=>g.map(c=>({...c,input:name(c.input)})))}))});
    for (const link of child.modelLinks) (graph.modelLinks??=[]).push({...link,binding:name(link.binding),
      target:top.id+'/'+name(link.input),modelPath:link.modelPath ?? scope.path});
    (graph.mappedCallbacks ??= []).push(...child.mappedCallbacks);
    nestedMachines.add(machine.visit.neutralObjectId);
  }
  const projectedDraws = hierarchy.draws.filter(draw => !draw.animated ||
    hierarchy.machineScopes.some(scope => scope.prefix + scope.board === draw.target && scope.slots.get(0).firstPoseLayers));
  installDrawLayers(graph, projectedDraws);
  // A hit-opaque drawable can have a listener with no actions. Keep it in
  // front of covered nested targets while still delivering board-wide moves.
  if (sdkTarget==='candidate' && graph.interaction) {
    const {targets,listeners}=graph.interaction;
    const blockers=targets.filter(t=>graph.opaqueTargets?.has(t.id));
    for(const blocker of blockers) {
      blocker.order=1+Math.max(...targets.map(t=>t.order));
      const move=listeners.find(l=>l.event==='pointer-move' &&
        l.actions.some(a=>a.value?.source==='pointer-point') &&
        targets.some(t=>t.id===l.target && t.id!==blocker.id && !t.parent &&
          t.transform?.every((x,i)=>x===[1,0,0,1,0,0][i]) &&
          t.hitArea.kind==='rect' && t.hitArea.rect.every((x,i)=>x===[0,0,componentByIndex.get(0).fields.width,componentByIndex.get(0).fields.height][i])));
      if (move) {
        blocker.parent=move.target;
        if (!move.phases.includes('bubble')) move.phases.push('bubble');
      }
    }
  }
  const state = graph?.state;
  // A child layer may be rejected after its parent listeners were compiled.
  // Drop unresolved writes before validating the composition sidecar.
  if (graph.interaction && state) {
    const ports = new Set(state.stateMachines.flatMap(m=>m.inputs.map(i=>JSON.stringify([m.id,i.id]))));
    for (const l of graph.interaction.listeners) {
      const actions = l.actions.filter(a=>a.kind!=='state-input' || ports.has(JSON.stringify([a.machine,a.input])));
      if (actions.length===l.actions.length) continue;
      const objectId = l.id.split('::').at(-1);
      graph.warnings.push({objectId,message:'Listener targets an input on an unprojected nested machine'});
      l.actions = actions;
      if (!actions.length) coverageByObjectId.delete(objectId);
    }
    graph.interaction.listeners = graph.interaction.listeners.filter(l=>l.actions.length);
    if (!graph.interaction.listeners.length) graph.interaction = undefined;
  }
  if (state) {
    const inputs=new Set(state.stateMachines.flatMap(m=>m.inputs.map(i=>i.id)));
    const missing=state.channels.filter(c=>c.path==='nested.input' && !inputs.has(c.target));
    if(missing.length) {
      const ids=new Set(missing.map(c=>c.id));
      state.channels=state.channels.filter(c=>!ids.has(c.id));
      for(const clip of state.clips) clip.tracks=clip.tracks.filter(t=>!ids.has(t.channel));
      const sources=new Map(hierarchy.entries.filter(node=>node.keyedPort).map(node=>[node.keyedPort,node.sourceObjectId]));
      for(const c of missing) graph.warnings.push({objectId:sources.get(c.target)??hierarchy.artboardObjectId,message:'Timeline targets an input on an unprojected nested machine'});
    }
    if (graph.modelActions?.length) componentByIndex.get(0).modelActionsV1={
      machine:state.stateMachines[0].id, actions:graph.modelActions};
    if (graph.durationInputs?.length) componentByIndex.get(0).durationInputsV1={machine:state.stateMachines[0].id,entries:graph.durationInputs};
    if (graph.orderedBlends?.length) componentByIndex.get(0).orderedBlends = {
      machine:state.stateMachines[0].id,states:graph.orderedBlends};
    const id='rive-state-machine-v2';
    const author=selectedRecords.find(r=>r.visit.sourceName==='StateMachine' && (!selection?.stateMachine||r.fields.name===selection.stateMachine));
    coverageByObjectId.set(author?.visit.neutralObjectId ?? hierarchy.artboardObjectId,{capability:'state-machine',artifactId:id});
    artifacts.push({id,capability:'state-machine',representation:'native-semantic',document:state});
    featureLedger.push({feature:author ? 'state-machine.authored-graph' : 'state-machine.implicit',capability:'state-machine',representation:'native-semantic',count:state.stateMachines.length,artifactId:id});
  }
  for (const draw of projectedDraws) coverageByObjectId.set(draw.id,{capability:'hya-core'});
  if (projectedDraws.length) featureLedger.push({feature:'script.live-draw-child',capability:'hya-core',
    representation:'native-semantic',count:projectedDraws.length});
  if (graph?.interaction) {
    const id='pointer-listeners';
    const keyboard=graph.interaction.listeners.filter(l=>l.event==='keyboard').map(l=>l.id);
    if (keyboard.length) componentByIndex.get(0).riveKeyboard=keyboard;
    for (const l of graph.interaction.listeners) if (rootIds.has(l.id)) coverageByObjectId.set(l.id,{capability:'interaction',artifactId:id});
    artifacts.push({id,capability:'interaction',representation:'native-semantic',document:graph.interaction});
    featureLedger.push({feature:'interaction.authored-listeners',capability:'interaction',representation:'native-semantic',count:graph.interaction.listeners.length,artifactId:id});
  }
  const dataRecords = records.filter(record => DATA_BINDING_SOURCE.test(record.visit.sourceName)
    && !coverageByObjectId.has(record.visit.neutralObjectId));
  const dataId = 'rive-data-binding-v1';
  let dataDocument;
  if (dataRecords.some(record => record.visit.sourceName === 'ViewModel')) {
    const id = dataId;
    if (grid) {
      const layoutId = 'grid-placement';
      artifacts.push({id:layoutId, capability:'responsive-layout', representation:'native-semantic', document:grid});
      coverageByObjectId.set(source.entries[0].owner.visit.neutralObjectId, {capability:'responsive-layout', artifactId:layoutId});
      featureLedger.push({feature:'layout.bound-grid-placement', capability:'responsive-layout', representation:'native-semantic', count:1, artifactId:layoutId});
    }
    // An unbound model still exposes its authored properties (possibly none).
    // Declarations and instance records are metadata, not writable properties.
    const mapped=grid || boundMotion ? new Set(source.entries.map(e=>e.record.visit.neutralObjectId))
      : source && !(sdkTarget==='candidate' && hierarchy.resolveOperand) ? lowerBoundCore(source,componentByIndex,paintTargets,texts,sdkTarget==='candidate') : new Set();
    dataDocument = source?.document;
    if (source && hierarchy.powerCurves && !grid && !boundMotion)
      lowerPowerBindings(records,hierarchy,componentByIndex,source,mapped);
    if (sdkTarget==='candidate' && dataDocument) {
      const context=hierarchy.viewModels?.contextForArtboard(hierarchy.artboardObjectId);
      const model=dataDocument.models[0], row=dataDocument.instances.find(i=>i.id===model.defaultInstance);
      if(row) for(const property of context?.properties??[]) {
        const kind={ViewModelPropertyAssetFont:'font',ViewModelPropertyAssetBlob:'blob'}[property.sourceName];
        if(!kind || model.properties.some(p=>p.id===property.name)) continue;
        const asset=audioAssets.get(context.values[property.name]);
        const value=asset?.sourceName===(kind==='blob'?'BlobAsset':'FontAsset') ? asset.resourceId : null;
        model.properties.push({id:property.name,kind,nullable:true,...(value!==null && {defaultValue:value})});
        row.values[property.name]=value;
      }
    }
    if (sdkTarget==='candidate' && dataDocument && !grid && !boundMotion) {
      const tracks=entryModelTracks(selectedRecords,animations,graph,hierarchy,mapped);
      if (tracks.length) componentByIndex.get(0).entryModelTracksV1=tracks;
    }
    for (const id of nestedBindings) mapped.add(id);
    if(sdkTarget==='candidate') followBoundTargets(graph?.interaction,componentByIndex,dataDocument?.bindings);
    if (source) {
      for(const box of hierarchy.entries.filter(e=>e.displayBinding)) {
        const {property,path,negate,ids}=box.displayBinding;
        const owner=hierarchy.resolvedModelPaths?.get(JSON.stringify(path));
        if (!owner) throw Error('Missing row instance for display binding');
        const converter='model-boolean-not';
        if(negate && !source.document.converters.some(c=>c.id===converter))
          source.document.converters.push({id:converter,version:1,operations:[{op:'boolean-not'}]});
        source.document.bindings.push({id:box.objectId+'-display',direction:'read',source:{mode:'explicit',instance:owner.instance,path:[...owner.path,property]},target:box.objectId,targetPath:['visibility'],...(negate&&{converter})});
        for(const id of ids)mapped.add(id);
      }
      for (const link of graph?.modelLinks ?? []) {
        const resolved=link.modelPath && hierarchy.resolvedModelPaths?.get(JSON.stringify(link.modelPath));
        if (link.modelPath && !resolved) continue;
        if (link.negate && !source.document.converters.some(c=>c.id==='model-boolean-not'))
          source.document.converters.push({id:'model-boolean-not',version:1,operations:[{op:'boolean-not'}]});
        const converter=link.operations?'predicate-'+link.binding:link.negate?'model-boolean-not':undefined;
        if(link.operations)source.document.converters.push({id:converter,version:1,operations:link.operations});
        source.bind(link.binding, link.property, link.target, [link.sourceOnly?'modelSource':link.changed?'changed':'value'],converter);
        if (resolved) source.document.bindings.at(-1).source={mode:"explicit",instance:resolved.instance,path:[...resolved.path,link.property]};
        if (link.write) source.document.bindings.at(-1).direction = 'write';
      }
      for (const record of graph?.mappedCallbacks ?? []) {
        if (!record.script) {mapped.add(record.id);for(const id of record.related??[]) mapped.add(id);}
        else {
          const isWrite = record.kind === 'pointer-write';
          coverageByObjectId.set(record.id,{capability:isWrite?'interaction':'state-machine',
            artifactId:isWrite?'pointer-listeners':'rive-state-machine-v2'});
        }
      }
      const activeScripts = graph?.mappedCallbacks?.filter(c=>c.script) ?? [];
      for (const [kind, capability, artifactId] of [['predicate','state-machine','rive-state-machine-v2'],['pointer-write','interaction','pointer-listeners']]) {
        const count = activeScripts.filter(c=>c.kind===kind).length;
        if (count) featureLedger.push({feature:'script.live-'+kind,capability,representation:'native-semantic',count,artifactId});
      }
    }
    if(dataDocument){
      for (const record of dataRecords) if (source.metadata.has(record) || mapped.has(record.visit.neutralObjectId))
        coverageByObjectId.set(record.visit.neutralObjectId, {capability:'data-binding',artifactId:id});
      featureLedger.push({feature:'data-binding.model-instance-executable',capability:'data-binding',representation:'native-semantic',count:dataDocument.instances.length,artifactId:id});
      if(mapped.size)featureLedger.push({feature:'data-binding.executable-target',capability:'data-binding',representation:'native-semantic',count:mapped.size,artifactId:id});
    }
  }
  for (const [id,sourceId] of graph.inputSources ?? []) scalarSources.set(id,sourceId);
  const scalarCount = dataDocument?.bindings.length ?? 0;
  dataDocument = addExternalStateInputs(dataDocument, graph);
  const external = dataDocument?.bindings.slice(scalarCount) ?? [];
  for (const binding of external) {
    const objectId = scalarSources.get(binding.source.path[0]);
    if (objectId) coverageByObjectId.set(objectId,{capability:'data-binding',artifactId:dataId});
  }
  if (external.length) featureLedger.push({feature:'state-machine.external-scalar-input',capability:'data-binding',
    representation:'native-semantic',count:external.length,artifactId:dataId});
  if (graph.alignments?.length) {
    featureLedger.push({feature:'interaction.align-target-position',capability:'data-binding',representation:'native-semantic',count:graph.alignments.length,artifactId:dataId});
    dataDocument ??= {format:'haiyue-data-binding',version:1,extension:'org.haiyue.data-binding@1',
      enums:[],models:[],instances:[],bindings:[],converters:[],propertyGroups:[],components:[]};
    let name = 'rive-pointer-positions';
    while (dataDocument.models.some(m=>m.id===name) || dataDocument.instances.some(i=>i.id===name)) name += '-';
    const properties=[], values={};
    for (const {target,binding,position,actions} of graph.alignments) {
      for (const id of actions) coverageByObjectId.set(id,{capability:'data-binding',artifactId:dataId});
      properties.push({id:target,kind:'list',item:{kind:'number'},defaultValue:position});
      values[target]=position;
      for (const direction of ['read','write']) dataDocument.bindings.push({id:direction==='write'?binding:'align-read-'+target,
        direction,source:{mode:'explicit',instance:name,path:[target]},target,targetPath:['transform','position']});
    }
    dataDocument.models.push({id:name,defaultInstance:name,properties});
    dataDocument.instances.push({id:name,model:name,scope:'default',values});
  }
  const powers=hierarchy.powerCurves;
  if (powers?.board?.resizeCurve && powers.board.flowParticipant) dataDocument=lowerResize(powers.board,dataDocument);
  if (powers) for (const curve of powers.byId.values()) {
    const state=graph.state && curve.transitions.size;
    if (!curve.used && !state) continue;
    const target=state?{capability:'state-machine',artifactId:'rive-state-machine-v2'}:
      {capability:'data-binding',artifactId:dataId};
    coverageByObjectId.set(curve.row.visit.neutralObjectId,target);
    coverageByObjectId.set(curve.asset.visit.neutralObjectId,target);
    const feature=state?'script.power-transition':'script.power-binding';
    const previous=featureLedger.find(e=>e.feature===feature);
    if (previous) previous.count++;
    else featureLedger.push({...target,feature,representation:'native-semantic',count:1});
  }
  if (dataDocument) artifacts.push({id:dataId,capability:'data-binding',representation:'native-semantic',document:dataDocument});
  const warnings = graph?.warnings ?? [];
  for(const reason of hierarchy.modelLimits??[]) warnings.push({objectId:hierarchy.artboardObjectId,
    message:'Nested view model projection stopped at '+(reason==='depth'?'the 64-level instance budget':'a cyclic instance reference')});
  for (const id of hierarchy.cycles) warnings.push({objectId:id,message:'Cyclic nested artboard reference disconnected'});
  let boardId, editableTargets=new Set();
  if (sdkTarget==='candidate' && !grid) {
    const document=editableLayout(hierarchy,audioAssets,warnings);
    if (document) {
      editableTargets=new Set(document.textBlocks.map(block=>block.id));
      artifacts.push({id:'editable-text',capability:'responsive-layout',representation:'native-semantic',document});
      featureLedger.push({feature:'text.input',capability:'responsive-layout',representation:'native-semantic',count:document.textBlocks.length,artifactId:'editable-text'});
      for (const block of document.textBlocks) coverageByObjectId.set(block.id,{capability:'responsive-layout',artifactId:'editable-text'});
    }
  }
  if (sdkTarget==='candidate') lowerSemanticNodes(hierarchy,artifacts,coverageByObjectId,featureLedger,warnings,graph?.interaction,editableTargets);
  const audio = sdkTarget==='candidate' && eventAudioDocument(graph,audioAssets,warnings);
  if (audio) {
    for (const cue of audio.cues) coverageByObjectId.set(cue.id.slice('rive-audio/'.length).split('::').at(-1),{capability:'audio-events',artifactId:'rive-audio'});
    artifacts.push({id:'rive-audio',capability:'audio-events',representation:'native-semantic',document:audio});
    featureLedger.push({feature:'audio.authored-event',capability:'audio-events',representation:'native-semantic',count:audio.cues.length,artifactId:'rive-audio'});
  }
  for (const r of records) {
    if (r.visit.sourceName==='Artboard') boardId=r.visit.neutralObjectId;
    if (formatOnlyTypes.has(r.visit.sourceName) && !coverageByObjectId.has(r.visit.neutralObjectId)) {
      warnings.push({objectId:r.visit.neutralObjectId,message:r.visit.sourceName+' is decoded but has no dedicated HYA lowering.'});
    }
    if (/^Script(?:Asset|ed|ModuleAsset|Export)/.test(r.visit.sourceName) && !coverageByObjectId.has(r.visit.neutralObjectId)) {
      if(r.visit.sourceName==='ScriptedPathEffect') {
        const instances=hierarchy.entries.filter(e=>e.sourceObjectId===r.visit.neutralObjectId);
        if(instances.length && instances.every(e=>{
          if(e.scriptedDashApplied || e.appliedFlip) return true;
          const group=hierarchyParentEntry(hierarchy,e);
          if(!e.swapsCubicHandles || group?.sourceName!=='GroupEffect') return false;
          const refs=hierarchy.entries.filter(ref=>ref.scopeKey===group.scopeKey && ref.sourceName==='TargetEffect' &&
            ref.fields.targetId===group.componentIndex);
          return refs.length>0 && refs.every(ref=>ref.appliedFlip);
        })) continue;
      }
      const message = r.visit.sourceName === 'ScriptModuleAsset'
        ? 'Embedded script module retained as data only. Wasm entry points are not executed by HYA.'
        : r.visit.sourceName === 'ScriptedDrawable'
        ? 'Script drawing requires an executable script. Use export:script-drawing for a playable HYA clip of a fixed input sequence.'
        : r.visit.sourceName === 'ScriptAsset' ? 'Source script asset; consult its individual callback coverage'
        : 'No native implementation for this embedded script callback';
      warnings.push({objectId:r.visit.neutralObjectId, message});
    }
    if(sdkTarget==='candidate' && r.visit.sourceName==='StateMachineFireTrigger' &&
       r.fields.viewModelPathIds===undefined && hierarchy.mounted.has(boardId))
      warnings.push({objectId:r.visit.neutralObjectId,message:'Inactive trigger action without a view model path'});
    if (r.visit.sourceName === 'StateMachine' && !rootIds.has(r.visit.neutralObjectId) && (!nestedMachines.has(r.visit.neutralObjectId) || incompleteMachines.has(r.visit.neutralObjectId))) {
      const id=r.visit.neutralObjectId;
      const message=sdkTarget!=='candidate' ? 'Nested machine playback is not projected'
        : incompleteMachines.has(id) ? 'Nested machine playback is not projected completely: '+[...incompleteMachines.get(id)].join(', ').slice(0,850)
        : hierarchy.mounted.has(boardId) ? 'Inactive state machine on mounted artboard'
        : 'State machine outside selected artboard hierarchy';
      warnings.push({objectId:id,message});
    }
  }
  return { artifacts, featureLedger, coverageByObjectId, warnings };
}

const DATA_BINDING_SOURCE = /^(?:ViewModel|DataBind|DataEnum|DataConverter|FormulaToken|BindableProperty|ListenerViewModel|PropertyViewModel)/u;
// A sole, contained artboard in a stretch cell has a closed-form fit. Yoga
// never shrinks the cell below its combined padding. The child overflows at
// cross-start, while the main axis retains the parent's alignment.
export function lowerNestedPadding(animations, slots, hierarchy) {
  const sides = ['paddingLeft','paddingRight','paddingTop','paddingBottom'];
  for (const animation of animations) {
    const styles = new Set(animation.curves.filter(c => sides.includes(c.property)).map(c => c.target));
    for (const style of styles) {
      if (style.sourceName !== 'LayoutComponentStyle') continue;
      const curves = animation.curves.filter(c => c.target === style && sides.includes(c.property));
      if (curves.length !== 4 || !sides.every(s => curves.some(c => c.property === s)) ||
          curves.some(c => !c.keys.length || c.keys.some(k => k.value !== c.keys[0].value || k.value < 0) ||
            style.fields[c.property + 'UnitsValue'] !== 1)) continue;
      const host = slots.get(style.fields.parentId);
      if (host?.sourceName !== 'LayoutComponent' || host.fields.styleId !== style.componentIndex ||
          style.fields.layoutWidthScaleType !== 1 || style.fields.layoutHeightScaleType !== 1) continue;
      const parent = slots.get(host.fields.parentId);
      const layout = slots.get(parent?.fields.styleId);
      const leaves = [...slots.values()].filter(e => e.fields.parentId === host.componentIndex && e.sourceName === 'NestedArtboardLeaf');
      if (!layout || leaves.length !== 1 || (leaves[0].fields.fit ?? 1) !== 1) continue;
      const leaf = leaves[0];
      const root = hierarchy.entries.find(e => e.sourceName === 'Artboard' &&
        hierarchy.parentNodeByObjectId.get(e.objectId) === leaf.objectId);
      if (!root || !(root.fields.width > 0 && root.fields.height > 0)) continue;
      const [left,right,top,bottom] = sides.map(s => curves.find(c => c.property === s).keys[0].value);
      if (!(host.fields.width > 0 && host.fields.height > 0)) continue;
      const row = rowLayout(layout), {main} = layoutAlignment(layout, row);
      const align = main === 'center' ? 0.5 : main === 'end' ? 1 : 0;
      // Mix the two edge sums before applying the minimum size and contain
      // constraints. Interpolating the already fitted poses zooms too early.
      root.paddingFit = [host.fields.width,host.fields.height,root.fields.width,root.fields.height,
        (1 + (leaf.fields.alignmentX ?? 0)) / 2,(1 + (leaf.fields.alignmentY ?? 0)) / 2,
        row ? align : 0,row ? 0 : align];
      const target = {...root, fields:{...root.fields,x:0,y:0}, transformTarget:true};
      animation.paddingFit = true;
      animation.curves = animation.curves.filter(c => !curves.includes(c));
      for (const [property,value] of Object.entries({x:left+right,y:top+bottom}))
        animation.curves.push({target,property,keys:[{time:0,frame:0,value,interpolationType:0}]});
    }
  }
}

function coreTrackProperty(value) {
  if (value === 'x' || value === 'y') return 'position';
  if (value === 'scaleX' || value === 'scaleY') return 'scale';
  if (value === 'rotation') return 'rotation';
  if (value === 'opacity') return 'opacity';
  return null;
}

function coreTrackValue(group, time) {
  const base = group.target.fields;
  if (group.property === 'position') return [curveAt(group.curves.get('x'), time, finite(base.x) ?? 0), curveAt(group.curves.get('y'), time, finite(base.y) ?? 0)];
  if (group.property === 'scale') return [curveAt(group.curves.get('scaleX'), time, finite(base.scaleX) ?? 1), curveAt(group.curves.get('scaleY'), time, finite(base.scaleY) ?? 1)];
  return [curveAt(group.curves.get(group.property), time, group.property === 'opacity' ? finite(base.opacity) ?? 1 : finite(base.rotation) ?? 0)];
}

function coreTrackBase(group) {
  const base = group.target.fields;
  if (group.property === 'position') return [finite(base.x) ?? 0, finite(base.y) ?? 0];
  if (group.property === 'scale') return [finite(base.scaleX) ?? 1, finite(base.scaleY) ?? 1];
  return [group.property === 'opacity' ? finite(base.opacity) ?? 1 : finite(base.rotation) ?? 0];
}

export function timelineCurvesInterpolation(curves) {
  const segmentKeys = curves.flatMap(curve => curve.keys.slice(0, -1));
  return segmentKeys.length > 0 && segmentKeys.every(key => key.interpolationType === 0) ? 'step' : 'linear';
}

function multiplyAffine(left, right) {
  return [
    left[0] * right[0] + left[2] * right[1], left[1] * right[0] + left[3] * right[1],
    left[0] * right[2] + left[2] * right[3], left[1] * right[2] + left[3] * right[3],
    left[0] * right[4] + left[2] * right[5] + left[4], left[1] * right[4] + left[3] * right[5] + left[5],
  ];
}

export function curveAt(curve, time, fallback) {
  if (!curve?.keys?.length) return fallback;
  const keys = curve.keys;
  if (time <= keys[0].time) return keys[0].value;
  for (let index = 1; index < keys.length; index++) {
    const right = keys[index]; const left = keys[index - 1];
    if (time === right.time) return right.value;
    if (time < right.time) {
      const span = Math.max(1e-9, right.time - left.time);
      const linearProgress = (time - left.time) / span;
      const progress = left.interpolationType === 0
        ? 0
        : left.interpolationType === 2 && left.easing
          ? cubicBezierProgress(linearProgress, left.easing)
          : linearProgress;
      if (Array.isArray(left.value)) return left.value.map((v,i) => v + (right.value[i] - v) * progress);
      return left.value + (right.value - left.value) * progress;
    }
  }
  return keys.at(-1).value;
}

function cubicBezierProgress(progress, easing) {
  const [x1, y1, x2, y2] = easing;
  const x = Math.max(0, Math.min(1, progress));
  let lower = 0; let upper = 1; let parameter = x;
  for (let iteration = 0; iteration < 16; iteration++) {
    const estimate = cubicBezierCoordinate(parameter, x1, x2);
    if (Math.abs(estimate - x) <= 1e-7) break;
    if (estimate < x) lower = parameter; else upper = parameter;
    parameter = (lower + upper) / 2;
  }
  return cubicBezierCoordinate(parameter, y1, y2);
}

function cubicBezierCoordinate(parameter, first, second) {
  const inverse = 1 - parameter;
  return 3 * inverse * inverse * parameter * first
    + 3 * inverse * parameter * parameter * second
    + parameter * parameter * parameter;
}

async function buildExpandedComponentHierarchy(report, objects, artboardObjectIds, artboardObjectId, selectedAnimation, selectedStateMachine, fonts, programs, records, candidate, listCapacity) {
  const entries = [];
  const boardInputs = new Map();
  function inputTable(board) {
    if (!boardInputs.has(board)) {
      const rows = selectedArtboardVisits(report,board).map(visit=>({visit,fields:namedFields(objects.get(visit.neutralObjectId),visit)}));
      boardInputs.set(board,{rows,machines:parseMachines(rows),keyed:new Set(rows.filter(r=>r.visit.sourceName==='KeyedObject').map(r=>r.fields.objectId))});
    }
    return boardInputs.get(board);
  }
  const parentNodeByObjectId = new Map();
  const genericListLayouts = [], liveLists = [], animationScopes = [];
  const listConverters=candidate?converterRecords(records):[];
  const namesById=new Map(records.filter(r=>r.visit.sourceName==='DataBindContext' && r.fields.sourcePathIds?.names?.length===1)
    .map(r=>[r.visit.neutralObjectId,r.fields.sourcePathIds.names[0]]));
  const listBindings = new Map(), listItemModels = new Map(), leafBindings = new Map();
  let owner;
  for (const visit of report.objects) {
    if (visit.sourceName !== 'DataBindContext') { owner=visit; continue; }
    if (!['ArtboardComponentList','NestedArtboardLeaf','NestedArtboardLayout','NestedArtboard'].includes(owner?.sourceName)) continue;
    const fields=namedFields(objects.get(visit.neutralObjectId),visit);
    if(fields.propertyKey===800 && !fields.flags) {
      const path = riveBindingPath(fields.sourcePathIds);
      const converter=listConverters[fields.converterId];
      const itemModel=converter?.visit.sourceName==='DataConverterNumberToList'?converter.fields.viewModelId:undefined;
      if (path.length === 2 && (fields.converterId===undefined || Number.isSafeInteger(itemModel)))
        listBindings.set(owner.neutralObjectId, {model:path[0], property:path[1], id:visit.neutralObjectId,itemModel});
    }
    if (candidate && NESTED_ARTBOARD_TYPES.has(owner.sourceName) && fields.propertyKey===197 &&
        fields.flags===16 && fields.converterId===undefined && namesById.has(visit.neutralObjectId))
      leafBindings.set(owner.neutralObjectId,{name:namesById.get(visit.neutralObjectId),id:visit.neutralObjectId});
    if (candidate && NESTED_ARTBOARD_TYPES.has(owner.sourceName) && fields.propertyKey===197 && !fields.flags && fields.converterId===undefined) {
      const path=riveBindingPath(fields.sourcePathIds);
      if (path.length===2) leafBindings.set(owner.neutralObjectId,{model:path[0],index:path[1],id:visit.neutralObjectId});
    }
  }
  const artboardIndex = new Map(artboardObjectIds.map((id, index) => [index, id]));
  const viewModels = defaultViewModelRuntime(report, objects, artboardObjectIds);
  const rootScope = new Set(selectedArtboardVisits(report,artboardObjectId).map(v=>v.neutralObjectId));
  const sourceBindings = scalarBindings(records,{partial:true,unbound:true,
    modelIndex:viewModels.modelIdForArtboard(artboardObjectId),scope:rootScope});
  const bindingScopes = [], machineScopes=[], draws = [];
  const statefulPorts=new Map();
  let boardId;
  for(const r of records) {
    if(r.visit.sourceName==='Artboard') boardId=r.visit.neutralObjectId;
    if(boardId && r.visit.sourceName==='ViewModelInstance' && r.fields.parentId!==undefined)
      statefulPorts.set(JSON.stringify([boardId,r.fields.parentId,r.fields.viewModelId]),r);
  }
  const mounted = new Set();
  const stylePaints = new Map();
  // A global style points to the first paint in a separate artboard. Its
  // child indices belong to that board, never to the mounting text's scope.
  async function globalPaint(index) {
    const board=artboardIndex.get(index);
    if (!board) return;
    if (!stylePaints.has(board)) {
      const style=await buildComponentHierarchy(report,objects,board,true);
      const children=Map.groupBy(style.entries,e=>e.fields.parentId);
      for (const e of style.entries) e.styleChildren=children.get(e.componentIndex)??[];
      stylePaints.set(board,style.entries.find(e=>e.sourceName==='TextStylePaint'));
    }
    return stylePaints.get(board);
  }
  const cycles = candidate ? cyclicReferences(artboardObjectIds,records) : new Set();
  await expand(artboardObjectId, '', undefined, new Set(), 0, {modelPath:[]}, selectedAnimation);
  return { mounted, cycles, artboardObjectId, entries, parentNodeByObjectId, genericListLayouts, animationScopes, bindingScopes, viewModels, draws, sourceBindings, liveLists, listBindings, listItemModels, machineScopes };

  async function expand(targetArtboardId, prefix, hostId, ancestry, depth, options, activeAnimation) {
    if (depth > 128) throw new Error('Nested artboard depth exceeded 128.');
    if (ancestry.has(targetArtboardId)) throw new Error(`Nested artboard cycle includes ${targetArtboardId}.`);
    mounted.add(targetArtboardId);
    const nextAncestry = new Set(ancestry); nextAncestry.add(targetArtboardId);
    const local = await buildComponentHierarchy(report, objects, targetArtboardId, candidate);
    if (candidate) for (const handle of local.entries) {
      if (handle.sourceName==='TextStyleGlobal') handle.globalPaint=await globalPaint(handle.fields.artboardId??0);
    }
    const viewModelContext = options.viewModelContext ?? viewModels.contextForArtboard(targetArtboardId);
    const modelAncestors = candidate && viewModelContext && options.modelPath
      ? [{context:viewModelContext,path:options.modelPath}, ...(options.modelAncestors ?? [])] : options.modelAncestors;
    const viewModelValues = options.viewModelValues ?? viewModelContext?.values;
    const propertyNames = options.viewModelPropertyNames ?? viewModelContext?.propertyNames;
    if (candidate && depth===0 && selectedStateMachine && isolatedInventoryIcon(report,local.entries[0]?.fields.name)) {
      const table=inputTable(targetArtboardId);
      for(const stroke of local.entries.filter(e=>e.sourceName==='Stroke' && table.keyed.has(e.componentIndex)))
        stroke.stateStrokeWidth=stroke.fields.thickness??1;
    }
    const selectedKeys=await applySelectedAnimationOverrides(
      local, report, objects, targetArtboardId,
      depth === 0 && selectedStateMachine ? undefined : activeAnimation,
      viewModelValues,
      propertyNames,
      depth===0?selectedStateMachine:undefined,
    );
    applyDrawableVisibility(local);
    applyViewModelText(local, viewModelValues, report, objects, propertyNames, viewModelContext?.modelId);
    const listState = candidate && options.listItem && options.modelPath && viewModelContext;
    if(candidate && viewModelContext) {
      // Mark the owning flow tree before list expansion. Equal-sized rows
      // still need a flow plan when a model controls their spacing.
      const styles=new Map(local.entries.filter(e=>e.sourceName==='LayoutComponentStyle').map(e=>[e.objectId,e]));
      let style;
      for(const {visit,fields} of inputTable(targetArtboardId).rows){
        if(visit.sourceName!=='DataBindContext'){style=styles.get(visit.neutralObjectId);continue;}
        if(!style || fields.flags || ![498,499].includes(fields.propertyKey))continue;
        const box=local.entries.find(e=>e.componentIndex===style.fields.parentId);
        if(!box || box.fields.styleId!==style.componentIndex)continue;
        const axis=fields.propertyKey===498?'gapHorizontal':'gapVertical';
        if((style.fields[axis+'UnitsValue']??1)!==1)continue;
        if(local.entries.some(e=>e.sourceName==='ArtboardComponentList' && e.fields.parentId===box.componentIndex)){
          const row=rowLayout(style);
          if(row!==(axis==='gapHorizontal') || style.fields.flexWrapValue || flexDirection(style)%2 ||
              layoutAlignment(style,row).main!=='start')continue;
        }
        (style.boundGaps??={})[fields.propertyKey]=axis;
        box.keyedLayoutSize=true;
      }
    }
    const animatedRowLayout = listState && inputTable(targetArtboardId).rows.some(({visit, fields}) =>
      visit.sourceName === 'KeyedProperty' && fields.propertyKey === 508);
    if (listState && !animatedRowLayout) retainBoundDisplays(local, inputTable(targetArtboardId), options.machineIndex,
      selectedKeys, viewModelContext, options.modelPath);
    // A list that exposes computed transforms needs the implicit machine's
    // layout clock. Count-only wrapped lists retain their authored arrangement.
    const defaultLayout = depth===0 && !selectedAnimation && local.entries[0]?.fields.defaultStateMachineId !== undefined &&
      inputTable(targetArtboardId).rows.some(r=>r.visit.sourceName==='ArtboardComponentList') &&
      geometryBindings(records).size>0;
    if (candidate && (depth === 0 && (selectedStateMachine || defaultLayout) || animatedRowLayout)) {
      const components = new Map(local.entries.map(entry => [entry.componentIndex, entry]));
      const keyedColors = new Set();
      let target, hasLayoutState = false;
      for (const {visit, fields} of inputTable(targetArtboardId).rows) {
        if (visit.sourceName === 'LinearAnimation') target = undefined;
        if (visit.sourceName === 'KeyedObject') target = components.get(fields.objectId);
        if (visit.sourceName !== 'KeyedProperty' || !target) continue;
        const property = fields.propertyKey;
        if (target.sourceName === 'SolidColor') keyedColors.add(target);
        if ((property === 7 || property === 8) &&
            ['Artboard', 'LayoutComponent'].includes(target.sourceName)) target.keyedLayoutSize = true;
        const styleKey=keyedPropertyName(target,property);
        const placement=target.sourceName==='GridItemPlacement' && property>=1047 && property<=1050;
        const dimension=['Artboard','LayoutComponent'].includes(target.sourceName) && [7,8].includes(property);
        const track=target.sourceName==='GridTrack' && property===1063 && (target.fields.collection??0)<=1;
        if (!placement && !dimension && !track && !(target.sourceName==='LayoutComponentStyle' &&
            (property===596 || layoutChannelName(styleKey,target.fields)))) continue;
        const box = dimension ? target : components.get(target.fields.parentId);
        if (!box || box.displayBinding) continue;
        if (placement || dimension || property!==596) box.keyedLayoutSize=true;
        target.stateLayout = true;
        hasLayoutState = true;
        if (property === 596 && box.stateDisplay === undefined) {
          box.stateDisplay = (target.fields.displayValue ?? 0) === 0;
          target.fields.displayValue = 0;
        }
      }
      if (listState && hasLayoutState) for (const color of keyedColors) color.animatedColor = true;
    }
    applyDisplaySelection(local);
    const seekPose=candidate && options.seekAnimation ? selectedKeys.get(options.seekAnimation) : undefined;
    if (candidate && (!depth || options.independentPose || options.machineIndex!==undefined) && local.entries.some(n=>n.sourceName==='Solo')) {
      const solos=new Map(local.entries.filter(n=>n.sourceName==='Solo').map(n=>[n.componentIndex,n]));
      let current, keyed;
      for (const {visit,fields} of inputTable(targetArtboardId).rows) {
        if (visit.sourceName==='KeyedObject') { current=solos.get(fields.objectId); keyed=false; }
        if (visit.sourceName==='KeyedProperty') keyed=fields.propertyKey===296;
        if (current && keyed && visit.sourceName==='KeyFrameId')
          (current.soloKeys??=new Set()).add(fields.value??0);
      }
      // Repeated mounts multiply the metadata cost of expanding every page.
      // Retain the authored pose and the unsupported-track diagnostic if a
      // single switch would inline thousands of additional board records.
      for (const solo of solos.values()) if (solo.soloKeys) {
        let additional = 0;
        for (const child of local.entries) {
          if (child.fields.parentId !== solo.componentIndex || !NESTED_ARTBOARD_TYPES.has(child.sourceName) ||
              child.componentIndex === solo.fields.activeComponentId || !solo.soloKeys.has(child.componentIndex)) continue;
          const board = artboardIndex.get(child.fields.artboardId);
          if (board) additional += inputTable(board).rows.length;
        }
        if (additional > 4096) delete solo.soloKeys;
      }
    }
    if (candidate && !depth && sourceBindings && inputTable(targetArtboardId).machines.length)
      prepareBoundSolos(local,sourceBindings,inputTable(targetArtboardId).keyed);
    applySoloSelection(local,seekPose,options.branchInput?.poses?.map(p=>({...p,pose:selectedKeys.get(p.name)})));
    measureIntrinsicTextLayouts(local, options.listItem === true, fonts);
    const idByLocal = new Map(local.entries.map(entry => [entry.objectId, prefix ? `${prefix}${entry.objectId}` : entry.objectId]));
    const clones = local.entries.map(entry => ({
      ...entry,
      objectId: idByLocal.get(entry.objectId),
      sourceObjectId: entry.sourceObjectId ?? entry.objectId,
      scopeKey: `${prefix || 'root:'}${targetArtboardId}`,
      animatedPose:options.independentPose === true || options.boundLayoutBoard === true,
      instanceDepth: depth,
      fields: {
        ...entry.fields,
        ...(entry.sourceName === 'NestedArtboardLayout'
          ? nestedLayoutDimensions(entry, options.dynamicNestedArtboardIndex)
          : {}),
        ...(entry.sourceName === 'Artboard' && options.rootY !== undefined ? { y: options.rootY } : {}),
        ...(entry.sourceName === 'Artboard' && options.rootX !== undefined ? { x: options.rootX } : {}),
        ...(entry.sourceName === 'Artboard' && options.rootScale !== undefined ? { scaleX: options.rootScale, scaleY: options.rootScale } : {}),
        ...(entry.sourceName === 'Artboard' && options.rootLayoutWidth !== undefined ? { width: options.rootLayoutWidth } : {}),
      },
    }));
    const nodeByComponentIndex = new Map(clones.map(node => [node.componentIndex, node]));
    if (candidate && options.boundLayoutBoard) {
      let target,run;
      for (const {visit,fields} of inputTable(targetArtboardId).rows) {
        if(visit.sourceName==='KeyedObject'){target=nodeByComponentIndex.get(fields.objectId);run=undefined;}
        if(visit.sourceName==='KeyedProperty')run=fields.propertyKey===268 && target?.sourceName==='TextValueRun'?target:undefined;
        if(visit.sourceName==='KeyFrameString' && run && fields.value) {
          const strings=run.keyedStrings??=new Set();
          if(strings.size<32)strings.add(fields.value);
        }
      }
    }
    for(const solo of clones) if(solo.soloBranches)
      solo.soloBranches=solo.soloBranches.map(b=>({...b,id:idByLocal.get(b.id)}));
    if (candidate) attachBoneConstraints(nodeByComponentIndex);
    if (options.eventHost) options.eventHost.eventSlots=nodeByComponentIndex;
    if (options.branchInput) {
      const branches = clones.filter(n => n.visibleOnAnimationSeek !== undefined);
      if (branches.length && branches.every(n=>n.soloValues))
        options.branchInput.target.nestedBranches=branches.map(n=>({id:n.objectId,values:n.soloValues}));
      else if (branches.length === 2 && branches[0].fields.parentId === branches[1].fields.parentId &&
          branches[0].visibleOnAnimationSeek !== branches[1].visibleOnAnimationSeek)
        options.branchInput.target.nestedBranches = branches.map(n => ({
          id:n.objectId, value:n.visibleOnAnimationSeek ? options.branchInput.seek : options.branchInput.initial,
        }));
    }
    if (viewModelContext) bindingScopes.push({board:targetArtboardId, modelPath:options.modelPath,
      context:viewModelContext, slots:nodeByComponentIndex, prefix,privateInstance:options.privateInstance,componentFields:options.componentFields});
    if (options.machineIndex!==undefined) machineScopes.push({board:targetArtboardId,prefix,slots:nodeByComponentIndex,
      inList:options.listItem || options.inList,
      context:viewModelContext, path:options.modelPath, index:options.machineIndex, independentPose:options.independentPose,
      exposedInputs:options.exposedInputs,machinePrefix:options.machinePrefix,boundLayoutBoard:options.boundLayoutBoard,
      componentFields:options.componentFields});
    const activeClips = local.selectedAnimationsApplied ?? [];
    for (const clipIndex of activeClips) animationScopes.push({artboardObjectId:targetArtboardId,nodeByComponentIndex,clipIndex});
    for (const clone of clones) {
      entries.push(clone);
      const localParent = local.parentNodeByObjectId.get(clone.sourceObjectId);
      const parent = localParent ? idByLocal.get(localParent) : clone.sourceName === 'Artboard' ? hostId : undefined;
      if (parent) parentNodeByObjectId.set(clone.objectId, parent);
    }
    if (!depth && programs.size) for (const host of clones.filter(n=>n.sourceName==='ScriptedDrawable' && n.nodeEligible!==false)) {
      const draw = planScriptDraw(programs, records, host, clones, artboardIndex, viewModelContext, candidate);
      if (!draw || nextAncestry.has(draw.board) || (draw.binding &&
          !sourceBindings?.entries.some(e=>e.record.visit.neutralObjectId===draw.binding && e.kind==='boolean'))) continue;
      const prefix = host.objectId+'::draw::';
      await expand(draw.board,prefix,host.objectId,nextAncestry,depth+1,{rootX:draw.initial?0:300,rootY:0,machineIndex:records.find(r=>r.visit.neutralObjectId===draw.board)?.fields.defaultStateMachineId});
      draws.push({...draw,id:host.objectId,target:prefix+draw.board});
    }
    const expandable = clones.filter(clone => clone.nodeEligible !== false && NESTED_ARTBOARD_TYPES.has(clone.sourceName));
    const nestedModelOccurrences = new Map();
    for (const clone of expandable) {
      let binding=leafBindings.get(clone.sourceObjectId);
      if (binding?.name && viewModelContext) {
        const index=viewModelContext.propertyNames.indexOf(binding.name);
        binding=index<0?undefined:{...binding,index,model:viewModelContext.modelId};
      }
      const property=binding && binding.model===viewModelContext?.modelId &&
        viewModelContext.properties[binding.index]?.sourceName==='ViewModelPropertyArtboard'
        ? viewModelContext.propertyNames[binding.index] : undefined;
      const boundIndex=property!==undefined ? viewModelValues[property] : undefined;
      // Unassigned root artboard bindings are host resource keys. Keep the
      // slot on its actual transform node and delegate loading to the port.
      if (depth===0 && clone.sourceName==='NestedArtboard' && property!==undefined &&
          !Number.isSafeInteger(boundIndex) && !Number.isSafeInteger(clone.fields.artboardId) &&
          sourceBindings?.document.instances[0]) {
        const {models,instances}=sourceBindings.document;
        const model=models[0], instance=instances[0];
        if (!model.properties.some(p=>p.id===property)) {
          model.properties.push({id:property,kind:'string',defaultValue:''});
          instance.values[property]='';
        }
        clone.externalSlot={property,instance:instance.id,stateful:clone.fields.isStateful===true};
        clone.slotBindingId=binding.id;
      }
      const nestedIndex = Number.isSafeInteger(boundIndex) ? boundIndex : Number.isSafeInteger(clone.fields.artboardId)
        ? clone.fields.artboardId
        : options.dynamicNestedArtboardIndex;
      if (property!==undefined && clone.sourceName==='NestedArtboardLayout' && Number.isSafeInteger(boundIndex)) {
        clone.boundLayoutBoard=true;
        clone.fields.artboardId=boundIndex;
        Object.assign(clone.fields,nestedLayoutDimensions(clone,boundIndex));
      }
      if (!Number.isSafeInteger(nestedIndex)) continue;
      const nestedArtboardId = artboardIndex.get(nestedIndex);
      if (!nestedArtboardId) continue;
      if (candidate && (nextAncestry.has(nestedArtboardId) ||
          (cycles.has(clone.sourceObjectId) && nestedIndex===clone.fields.artboardId))) {
        cycles.add(clone.sourceObjectId);
        continue;
      }
      const nestedAnimation = nestedAnimationName(local, clone.sourceObjectId, report, objects, nestedArtboardId, activeAnimation);
      const nestedModelId = viewModels.modelIdForArtboard(nestedArtboardId);
      const nestedOccurrence = Number.isSafeInteger(nestedModelId) ? nestedModelOccurrences.get(nestedModelId) ?? 0 : 0;
      if (Number.isSafeInteger(nestedModelId)) nestedModelOccurrences.set(nestedModelId, nestedOccurrence + 1);
      // A nested board may bind to a reference on an ancestor. Only walk
      // the current mount chain, never a previously expanded sibling.
      const [sourceModel] = clone.fields.dataBindPathIds ? riveBindingPath(clone.fields.dataBindPathIds) : [];
      const ancestor = candidate && sourceModel !== undefined && sourceModel !== viewModelContext?.modelId
        ? options.modelAncestors?.find(a => a.context.modelId === sourceModel) : undefined;
      const nestedViewModelContext = viewModels.nestedContextForArtboard(ancestor?.context ?? viewModelContext, nestedArtboardId, nestedOccurrence, clone.fields.dataBindPathIds);
      const nestedOptions = clone.sourceName === 'NestedArtboardLeaf'
        ? nestedLeafLayoutOptions(local, clone, nestedArtboardId)
        : {};
      if (candidate) {
        nestedOptions.eventHost = clone;
        nestedOptions.inList = options.listItem || options.inList;
        nestedOptions.modelAncestors = modelAncestors;
      }
      if (nestedViewModelContext) {
        nestedOptions.viewModelContext = nestedViewModelContext;
        const basePath = ancestor?.path ?? options.modelPath;
        if (basePath) nestedOptions.modelPath = [...basePath, ...nestedViewModelContext.relativePath];
      }
      // Model-less children also see the parent data context. An explicit
      // binding path or a child with a different declared model wins.
      if (candidate && !nestedViewModelContext && viewModelContext && (nestedModelId===viewModelContext.modelId || nestedModelId===undefined) &&
          (!clone.fields.dataBindPathIds || riveBindingPath(clone.fields.dataBindPathIds).join('/')==='127/127') && options.modelPath) {
        nestedOptions.viewModelContext=viewModelContext;
        nestedOptions.modelPath=options.modelPath;
      }
      if(candidate && clone.fields.isStateful && options.modelPath && !nestedViewModelContext && Number.isInteger(nestedModelId)) {
        const parent=statefulPorts.get(JSON.stringify([targetArtboardId,clone.componentIndex,nestedModelId]));
        if(parent) {
          const fields=[];
          for(let i=parent.index+1;i<records.length;) {
            const property=records[i++],binding=records[i];
            if(!property.visit.sourceName.startsWith('ViewModelInstance') || property.visit.sourceName==='ViewModelInstance') break;
            if(binding?.visit.sourceName==='DataBindContext') { fields.push({property,binding}); i++; }
          }
          if(fields.length) {
            nestedOptions.componentFields=fields;
            nestedOptions.modelPath=options.modelPath;
          } else if(!clone.fields.dataBindPathIds?.byteLength) {
            // Stateful components without an external binding own a private
            // model instance. Even identical siblings must never share focus.
            const local=viewModels.contextForModel(nestedModelId,0);
            if(local && !local.listProperties.length && !local.nestedProperties.length) {
              const values=Object.create(null);
              for(let i=parent.index+1;i<records.length;i++) {
                const record=records[i], name=record.visit.sourceName;
                if(!name.startsWith('ViewModelInstance') || name==='ViewModelInstance') break;
                const property=local.properties[record.fields.viewModelPropertyId??0];
                if(!property || !['Boolean','Number','String','Color','Trigger','Enum'].includes(name.slice(17))) break;
                const value=viewModelInstanceValue(record);
                if(value!==undefined) values[property.name]=value;
              }
              Object.assign(local.values,values);
              nestedOptions.viewModelContext=local;
              nestedOptions.privateInstance=true;
              nestedOptions.modelPath=[...options.modelPath,{mount:clone.objectId}];
            }
          }
        }
      }
      const driver=local.entries.find(e=>e.fields.parentId===clone.componentIndex && e.sourceName==='NestedStateMachine');
      const inputs = driver && local.entries.filter(e => e.fields.parentId === driver.componentIndex && e.sourceName.startsWith('Nested'));
      // The selected simple animation is sampled independently of the entry
      // machine. Keep both poses only for an unambiguous static number write.
      if (candidate && !depth && selectedStateMachine && selectedAnimation && driver) {
        const input=inputs[0];
        const value=selectedKeys.get(selectedAnimation)?.find(k=>k.targetIndex===input?.componentIndex && k.property==='nestedValue');
        if (inputs.length===1 && input.sourceName==='NestedNumber' && value && Number.isFinite(value.value)) {
          const alternate=nestedAnimationName(local,clone.sourceObjectId,report,objects,nestedArtboardId,undefined,value.value);
          if (alternate && alternate!==nestedAnimation) {
            nestedOptions.seekAnimation=alternate;
            if (nestedAnimation && Number.isFinite(input.fields.nestedValue)) {
              const values=new Set([input.fields.nestedValue,value.value]);
              for (const keys of selectedKeys.values()) for (const key of keys)
                if(key.targetIndex===input.componentIndex && key.property==='nestedValue')values.add(key.value);
              const {rows}=inputTable(nestedArtboardId);
              const clips=rows.filter(r=>r.visit.sourceName==='LinearAnimation').map(r=>r.fields);
              const poses=values.size<=64 ? [...values].map(v=>({value:v,
                name:numberStateMachineAnimationName(rows,clips,driver.fields.animationId??0,input.fields.inputId,v)})) : [];
              nestedOptions.branchInput = {target:nodeByComponentIndex.get(input.componentIndex),initial:input.fields.nestedValue,seek:value.value,poses};
            }
          }
        }
      }
      if (driver) {
        // An exposed default boolean is not itself an animation driver. Its
        // child listeners and autonomous layers still advance inside a Solo.
        const independent = clone.visibleOnAnimationSeek !== undefined && inputs.length === 1 &&
          inputs[0].sourceName === 'NestedBool' && !inputs[0].fields.nestedValue &&
          !inputTable(targetArtboardId).keyed.has(inputs[0].componentIndex);
        // A timed scalar supplies its child before that layer advances.
        // Keyed trigger events require separate occurrence semantics.
        const exposed = candidate && !nestedOptions.branchInput && inputs.length && inputs.every(p =>
          ['NestedBool','NestedNumber','NestedTrigger'].includes(p.sourceName) &&
          (p.sourceName!=='NestedTrigger' || !inputTable(targetArtboardId).keyed.has(p.componentIndex)));
        if (!inputs.length || independent || exposed) nestedOptions.machineIndex = driver.fields.animationId ?? 0;
        if (exposed) {
          nestedOptions.exposedInputs = inputs.map(p=>nodeByComponentIndex.get(p.componentIndex));
          const child = inputTable(nestedArtboardId).machines[nestedOptions.machineIndex];
          const ids = inputIds(child?.inputs ?? []);
          for (const port of nestedOptions.exposedInputs) {
            const input = child?.inputs[port.fields.inputId];
            if (input?.visit.sourceName === port.sourceName.replace('Nested','StateMachine')) {
              port.nestedPort = {id:clone.objectId.slice(prefix.length)+'::'+ids[port.fields.inputId],
                type:{NestedBool:'boolean',NestedNumber:'number',NestedTrigger:'trigger'}[port.sourceName]};
              if (inputTable(targetArtboardId).keyed.has(port.componentIndex)) port.keyedPort=prefix+port.nestedPort.id;
            }
          }
        }
        if (independent) nestedOptions.independentPose = true;
      }
      const nestedPrefix = `${clone.objectId}::`;
      if (clone.boundLayoutBoard) {
        nestedOptions.machinePrefix=nestedPrefix+nestedArtboardId+'::';
        nestedOptions.boundLayoutBoard=true;
      }
      await expand(nestedArtboardId, nestedPrefix, clone.objectId, nextAncestry, depth + 1, nestedOptions, nestedAnimation);
      if (binding && options.modelPath && viewModelContext?.modelId===binding.model &&
          viewModelContext.properties[binding.index]?.sourceName==='ViewModelPropertyArtboard') {
        const property=viewModelContext.propertyNames[binding.index];
        const variants=[...new Set(viewModels.instancesForModel(binding.model).map(i=>
          viewModels.contextForModel(binding.model,i.viewModelInstanceId)?.values[property]))];
        // Include authored switch destinations, even if only one model instance exists.
        if (clone.sourceName==='NestedArtboard' && !clone.fields.isStateful && !clone.fields.dataBindPathIds) {
          for (let i=1;i<records.length;i++) {
            const {fields,visit}=records[i], previous=records[i-1];
            if (visit.sourceName!=='DataBindContext'||fields.propertyKey!==823||fields.flags!==1||
                fields.converterId!==undefined||previous.visit.sourceName!=='BindablePropertyArtboard'||
                riveBindingPath(fields.sourcePathIds).join('/')!==binding.model+'/'+binding.index) continue;
            const value=previous.fields.propertyValue;
            if (Number.isSafeInteger(value)&&!variants.includes(value)) variants.push(value);
          }
        }
        // Each delegate owns its fitted subtree. Only share static image artboards
        // without independent animation, bindings, nested playback or input.
        if (variants.includes(nestedIndex) && variants.length<=256 && variants.every(i=>{
          const id=artboardIndex.get(i);
          if (!id || nextAncestry.has(id)) return false;
          const rows=inputTable(id).rows;
          if (clone.boundLayoutBoard) return !rows.some(r=>
            NESTED_ARTBOARD_TYPES.has(r.visit.sourceName) || ['DataBindContext','ScriptedDrawable'].includes(r.visit.sourceName) ||
            r.visit.sourceName.startsWith('StateMachineListener'));
          return (clone.sourceName==='NestedArtboard' || rows.some(r=>r.visit.sourceName==='Image')) && !rows.some(r=>
            NESTED_ARTBOARD_TYPES.has(r.visit.sourceName) || ['KeyedProperty','DataBindContext','ScriptedDrawable'].includes(r.visit.sourceName) ||
            r.visit.sourceName.startsWith('StateMachineListener'));
        })) {
          clone.artboardVariant={...binding,property,variants:variants.map(value=>({value,node:artboardIndex.get(value)}))};
          for (const {value,node} of clone.artboardVariant.variants) if (value!==nestedIndex) {
            if (entries.length+inputTable(node).rows.length>16384) throw Error('Artboard variants exceed the conversion budget');
            const opts=clone.boundLayoutBoard ? {boundLayoutBoard:true} : clone.sourceName==='NestedArtboard' ? {} : nestedLeafLayoutOptions(local,clone,node);
            if (driver && !inputs.length) {
              opts.machineIndex=driver.fields.animationId ?? 0;
              opts.machinePrefix=nestedPrefix+node+'::';
            }
            opts.inList=options.listItem || options.inList;
            await expand(node,nestedPrefix,clone.objectId,nextAncestry,depth+1,opts);
          }
        }
      }
    }
    await expandGenericLists(local, idByLocal, targetArtboardId, viewModelContext, nextAncestry, depth, options.modelPath, modelAncestors);
  }

  function nestedLayoutDimensions(entry, dynamicNestedArtboardIndex) {
    const nestedIndex = Number.isSafeInteger(entry.fields.artboardId)
      ? entry.fields.artboardId
      : dynamicNestedArtboardIndex;
    const nestedArtboardId = Number.isSafeInteger(nestedIndex) ? artboardIndex.get(nestedIndex) : undefined;
    const visit = nestedArtboardId ? report.objects.find(value => value.neutralObjectId === nestedArtboardId) : undefined;
    const source = namedFields(nestedArtboardId ? objects.get(nestedArtboardId) : undefined, visit);
    const width = finite(entry.fields.instanceWidth);
    const height = finite(entry.fields.instanceHeight);
    return {
      width: width !== undefined && width >= 0 ? width : positive(source.width, 1),
      height: height !== undefined && height >= 0 ? height : positive(source.height, 1),
    };
  }

  async function expandGenericLists(local, idByLocal, targetArtboardId, viewModelContext, ancestry, depth, modelPath, modelAncestors) {
    if (!viewModelContext) return;
    const hosts = local.entries.filter(value => value.nodeEligible !== false && value.sourceName === 'ArtboardComponentList');
    for (const host of hosts) {
      const binding = listBindings.get(host.sourceObjectId ?? host.objectId);
      if (binding?.model !== viewModelContext.modelId) continue;
      let property = viewModelContext.properties[binding.property];
      let countProperty, generated;
      if (property?.sourceName==='ViewModelPropertyNumber' && binding.itemModel!==undefined && modelPath) {
        // NumberToList makes one default instance per row. Keep a finite pool;
        // the count never aliases a user-owned list or a sibling's row model.
        countProperty=property.name;
        const initialCount=Math.max(0,Math.floor(viewModelContext.values[countProperty]??0));
        const board=artboardIndex.get(viewModels.artboardIndexForModel(binding.itemModel));
        if (!board || ancestry.has(board) || binding.itemModel===viewModelContext.modelId ||
            !Number.isSafeInteger(initialCount) || initialCount>256 || (listCapacity && initialCount>listCapacity)) continue;
        const capacity=listCapacity||Math.max(initialCount,8);
        if (capacity*inputTable(board).rows.length+entries.length>16384) continue;
        const name='rows-'+binding.id;
        if (viewModelContext.properties.some(p=>p.name===name)) continue;
        property={name,sourceName:'ViewModelPropertyList'};
        generated=Array.from({length:initialCount},()=>({viewModelId:binding.itemModel,viewModelInstanceId:0}));
      }
      if (property?.sourceName !== 'ViewModelPropertyList') continue;
      const initial = generated??viewModels.listItems(property.name, viewModelContext);
      const parent = local.entries.find(value => value.componentIndex === host.fields.parentId);
      const style = parent ? local.entries.find(value => value.componentIndex === parent.fields.styleId) : null;
      const rules = local.entries.filter(value => value.sourceName === 'ArtboardListMapRule' && value.fields.parentId === host.componentIndex);
      if (candidate && rules.length) {
        const key = JSON.stringify([viewModelContext.modelId, property.name]);
        const types = listItemModels.get(key) ?? new Set();
        for (const rule of rules) if (Number.isInteger(rule.fields.viewModelId)) types.add(rule.fields.viewModelId);
        listItemModels.set(key, types);
      }
      const row = rowLayout(style);
      if (generated && style?.fields.flexWrapValue && layoutAlignment(style,row).main!=='start') continue;
      // With no explicit map, a homogeneous list uses its model's default board.
      if (candidate && listCapacity && !rules.length && initial.length &&
          initial.every(row=>row.viewModelId===initial[0].viewModelId) &&
          Number.isInteger(viewModels.artboardIndexForModel(initial[0].viewModelId)))
        rules.push({fields:{viewModelId:initial[0].viewModelId}});
      const ruleModels = rules.map(rule => rule.fields.viewModelId);
      const uniqueModels = new Set(ruleModels);
      const reserveLayout = candidate && modelPath && rules.length > 0 &&
        uniqueModels.size === rules.length && ruleModels.every(Number.isSafeInteger) &&
        initial.every(item => uniqueModels.has(item.viewModelId)) &&
        !style?.fields.intrinsicallySizedValue && layoutAlignment(style,row).main === 'start';
      const canReserve = reserveLayout && rules.length === 1;
      const reserve = canReserve ? viewModels.instancesForModel(rules[0].fields.viewModelId)
        .filter(item => !initial.some(active => active.viewModelInstanceId === item.viewModelInstanceId)) : [];
      // A visual factory needs a finite schema. A model reference is expanded
      // within this row, never borrowed from a neighbouring slot.
      const factoryTemplate = (context,seen=new Set(),budget={count:0}) => {
        if (++budget.count>16384 || !context || seen.has(context.modelId) || seen.size>=32) return false;
        const next=new Set([...seen,context.modelId]);
        return context.properties.every(p=>{
          if (p.sourceName!=='ViewModelPropertyViewModel')
            return ['Number','String','Boolean','Color','Enum','EnumCustom','EnumSystem','Trigger'].includes(p.sourceName.slice('ViewModelProperty'.length));
          const ref=context.nestedProperties.find(r=>r.propertyName===p.name);
          return ref && factoryTemplate(viewModels.contextForModel(ref.modelId,ref.instanceId),next,budget);
        });
      };
      const mixedFactory = reserveLayout && rules.length>1 && listCapacity>0 && !style?.fields.flexWrapValue &&
        ruleModels.every(model=>factoryTemplate(viewModels.contextForModel(model,0)));
      // A mixed list selects its artboard by model type. Preserve each authored
      // identity, including rows admitted after initialization.
      if (reserveLayout && rules.length > 1 && listCapacity && !style?.fields.flexWrapValue) {
        if (initial.length > listCapacity) throw Error('Initial list exceeds configured listCapacity');
        const active = new Set(initial.map(item => item.viewModelId + ':' + item.viewModelInstanceId));
        for (const model of ruleModels) {
          for (const item of viewModels.instancesForModel(model)) {
            if (initial.length + reserve.length >= listCapacity) break;
            if (!active.has(model + ':' + item.viewModelInstanceId)) reserve.push(item);
          }
        }
        if(mixedFactory) {
          if(ruleModels.length*listCapacity>16384) throw Error('Mixed list templates exceed the conversion budget');
          for(const model of ruleModels){
            const remaining=listCapacity-reserve.filter(item=>item.viewModelId===model).length;
            for(let i=0;i<remaining;i++) reserve.push({viewModelId:model,viewModelInstanceId:0});
          }
        }
      }
      const itemModel = rules[0]?.fields.viewModelId;
      const template = canReserve && listCapacity && viewModels.contextForModel(itemModel, 0);
      const positional = !generated && !!template && factoryTemplate(template);
      if (positional) {
        if (initial.length > listCapacity) throw Error('Initial list exceeds configured listCapacity');
        reserve.length = 0;
        while (initial.length + reserve.length < listCapacity)
          reserve.push({viewModelId:itemModel, viewModelInstanceId:0});
      }
      if (generated) {
        reserve.length=0;
        const capacity=listCapacity||Math.max(initial.length,8);
        while (initial.length+reserve.length<capacity) reserve.push({viewModelId:binding.itemModel,viewModelInstanceId:0});
      }
      const items = [...initial, ...reserve];
      if (!items.length) continue;
      if (entries.length + items.length > 16384) throw Error('List expansion exceeds the conversion budget');
      const wrap = style?.fields.flexWrapValue === 1;
      const gap = (name,extent) => positional
        ? layoutLength(style?.fields[name],style?.fields[name+'UnitsValue'] ?? 0,extent)
        : finite(style?.fields[name]) ?? 0;
      const horizontalGap = gap('gapHorizontal',parent?.fields.width ?? 0);
      const verticalGap = gap('gapVertical',parent?.fields.height ?? 0);
      const gapMain = row ? horizontalGap : verticalGap;
      const gapCross = row ? verticalGap : horizontalGap;
      const leading = row ? finite(style?.fields.paddingLeft) ?? 0 : finite(style?.fields.paddingTop) ?? 0;
      const crossLeading = row ? finite(style?.fields.paddingTop) ?? 0 : finite(style?.fields.paddingLeft) ?? 0;
      const available = Math.max(0, (row ? positive(parent?.fields.width, 0) : positive(parent?.fields.height, 0))
        - leading - (row ? finite(style?.fields.paddingRight) ?? 0 : finite(style?.fields.paddingBottom) ?? 0));
      let cursor = leading; let crossCursor = crossLeading; let lineExtent = 0;
      let contentRight = leading; let contentBottom = crossLeading;

      const expandedRoots = [];
      for (let index = 0; index < items.length; index++) {
        const item = items[index];
        const rule = rules.find(value => value.fields.viewModelId === item.viewModelId);
        const nestedIndex = Number.isSafeInteger(rule?.fields.artboardId)
          ? rule.fields.artboardId
          : viewModels.artboardIndexForModel(item.viewModelId);
        if (!Number.isSafeInteger(nestedIndex)) continue;
        const nestedArtboardId = artboardIndex.get(nestedIndex);
        if (!nestedArtboardId || ancestry.has(nestedArtboardId)) continue;
        const hostId = idByLocal.get(host.objectId);
        const itemPrefix = `${hostId}::list-${String(index).padStart(6, '0')}::`;
        const itemContext = viewModels.contextForModel(item.viewModelId, item.viewModelInstanceId);
        const artboardProperty=itemContext?.properties.find(p=>p.sourceName==='ViewModelPropertyArtboard');
        const rowStart = entries.length;
        await expand(nestedArtboardId,itemPrefix,hostId,ancestry,depth+1,{
          modelAncestors,listItem:true,machineIndex:records.find(r=>r.visit.neutralObjectId===nestedArtboardId)?.fields.defaultStateMachineId,modelPath:modelPath && [...modelPath,property.name,index],viewModelContext:itemContext,dynamicNestedArtboardIndex:artboardProperty && itemContext.values[artboardProperty.name],
        },undefined);
        const root = entries.find(entry => entry.objectId === itemPrefix + nestedArtboardId);
        root.listItemBackground = true;
        if (positional) {
          root.clipListRow = root.fields.clip !== false;
          // WebGL2 encodes solid shape opacity in its RGBA8 paint.
          for (const node of entries.slice(rowStart)) if (node.sourceName === 'Shape') node.rowPaint = true;
        }
        const width = positive(root.fields.width, 1);
        const height = positive(root.fields.height, 1);
        const extent = row ? width : height;
        const crossExtent = row ? height : width;
        if (wrap && cursor > leading && cursor + extent > leading + available) {
          cursor = leading; crossCursor += lineExtent + gapCross; lineExtent = 0;
        }
        const rootX = row ? cursor : crossCursor;
        const rootY = row ? crossCursor : cursor;
        contentRight = Math.max(contentRight, rootX + width);
        contentBottom = Math.max(contentBottom, rootY + height);
        cursor += extent + gapMain; lineExtent = Math.max(lineExtent, crossExtent);
        if (index >= initial.length) {
          root.listSlotOpacity = finite(root.fields.opacity) ?? 1;
          root.fields.opacity = 0;
        }
        root.fields.x = rootX;
        root.fields.y = rootY;
        expandedRoots.push({width,height,id: itemPrefix + nestedArtboardId, main: (row ? rootX : rootY) - leading});
      }
      const align = layoutAlignment(style,row).main;
      const equal = expandedRoots.every(r=>r.width===expandedRoots[0].width && r.height===expandedRoots[0].height);
      const flow = !wrap && align !== 'space-between' && flexDirection(style)%2===0 &&
        gapMain >= 0 && (!equal || align !== 'start' || style?.stateLayout || style?.boundGaps)
        ? {axis:row?0:1, gap:gapMain, align, extents:expandedRoots.map(r=>row?r.width:r.height)} : undefined;
      if (modelPath && expandedRoots.length===items.length && (flow || (equal && align==='start'))) {
        liveLists.push({path:[...modelPath,property.name],...(generated && {countProperty,generated}),roots:expandedRoots.map(r=>r.id),initialCount:initial.length,reserve,positional,animatedLayout:!!style?.stateLayout,host:idByLocal.get(host.objectId),flow,...(mixedFactory && {capacity:listCapacity})});
      }
      if (!wrap && expandedRoots.length > 0) {
        genericListLayouts.push({
          parent: idByLocal.get(parent.objectId), row,
          contentExtent: Math.max(0, (row ? contentRight : contentBottom) - leading),
          roots: expandedRoots.slice(0,initial.length),

        });
      }
      if (style?.fields.intrinsicallySizedValue === true && parent) {
        const width = contentRight + (finite(style.fields.paddingRight) ?? 0);
        const height = contentBottom + (finite(style.fields.paddingBottom) ?? 0);
        parent.fields.width = width; parent.fields.height = height;
        const parentClone = entries.find(value => value.objectId === idByLocal.get(parent.objectId));
        if (parentClone) { parentClone.fields.width = width; parentClone.fields.height = height; }
        propagateIntrinsicSize(parent);
      }
    }

    function propagateIntrinsicSize(child) {
      let current = child;
      while (Number.isSafeInteger(current?.fields.parentId)) {
        const parent = local.entries.find(value => value.componentIndex === current.fields.parentId);
        if (!parent || parent.sourceName !== 'LayoutComponent') break;
        const style = local.entries.find(value => value.componentIndex === parent.fields.styleId);
        if (style?.fields.intrinsicallySizedValue === true) {
          const children = local.entries.filter(value => value.sourceName === 'LayoutComponent' && value.fields.parentId === parent.componentIndex);
          const resolved = children.map(value => entries.find(entry => entry.objectId === idByLocal.get(value.objectId)) ?? value);
          if (resolved.length > 0) {
            const row = rowLayout(style);
            const gap = row ? finite(style.fields.gapHorizontal) ?? 0 : finite(style.fields.gapVertical) ?? 0;
            const width = (row
              ? resolved.reduce((sum, value) => sum + positive(value.fields.width, 0), 0) + gap * Math.max(0, resolved.length - 1)
              : Math.max(...resolved.map(value => positive(value.fields.width, 0))))
              + (finite(style.fields.paddingLeft) ?? 0) + (finite(style.fields.paddingRight) ?? 0);
            const height = (row
              ? Math.max(...resolved.map(value => positive(value.fields.height, 0)))
              : resolved.reduce((sum, value) => sum + positive(value.fields.height, 0), 0) + gap * Math.max(0, resolved.length - 1))
              + (finite(style.fields.paddingTop) ?? 0) + (finite(style.fields.paddingBottom) ?? 0);
            parent.fields.width = width; parent.fields.height = height;
            const parentClone = entries.find(value => value.objectId === idByLocal.get(parent.objectId));
            if (parentClone) { parentClone.fields.width = width; parentClone.fields.height = height; }
          }
        }
        current = parent;
      }
    }
  }

  function nestedLeafLayoutOptions(local, clone, nestedArtboardId) {
    // `clone` already carries the expanded instance scope while `local` still
    // uses source-local entries. Looking it up through localEntry therefore
    // compared unlike scope keys and silently lost the host dimensions.
    const visit = report.objects.find(value => value.neutralObjectId === nestedArtboardId);
    const fields = namedFields(objects.get(nestedArtboardId), visit);
    return { rootScale: nestedLeafRootScale(local.entries, clone.sourceObjectId, fields) };
  }
}

export function nestedLeafRootScale(entries, sourceObjectId, nestedArtboardFields) {
  const source = entries.find(value => value.objectId === sourceObjectId);
  const host = source
    ? entries.find(value => value.componentIndex === source.fields.parentId)
    : null;
  const width = positive(nestedArtboardFields.width, 1);
  const height = positive(nestedArtboardFields.height, 1);
  const widthScale = positive(host?.fields.width, width) / width;
  const heightScale = positive(host?.fields.height, height) / height;
  return Math.min(widthScale, heightScale);
}

export function nestedAnimationName(hierarchy, nestedArtboardObjectId, report, objects, targetArtboardId, inheritedAnimation, numberOverride) {
  const host = hierarchy.entries.find(value => value.objectId === nestedArtboardObjectId);
  if (!host) return undefined;
  const drivers = hierarchy.entries.filter(value => value.fields.parentId === host.componentIndex);
  const driver = drivers.find(value => value.sourceName === 'NestedSimpleAnimation' || value.sourceName === 'NestedRemapAnimation');
  if (!driver) {
    const stateMachine = drivers.find(value => value.sourceName === 'NestedStateMachine');
    if (!stateMachine) return undefined;
    const records = selectedArtboardVisits(report, targetArtboardId).map(visit => ({
      visit,
      fields: namedFields(objects.get(visit.neutralObjectId), visit),
    }));
    const animations = records
      .filter(record => record.visit.sourceName === 'LinearAnimation')
      .map(record => ({ name: string(record.fields.name) }));
    const inputs = hierarchy.entries.filter(value => value.fields.parentId === stateMachine.componentIndex);
    for (const input of inputs.filter(value => value.sourceName === 'NestedNumber')) {
      const resolved = numberStateMachineAnimationName(
        records,
        animations,
        Number.isSafeInteger(stateMachine.fields.animationId) ? stateMachine.fields.animationId : 0,
        input.fields.inputId,
        numberOverride ?? input.fields.nestedValue,
      );
      if (resolved) return resolved;
    }
    // A nested state machine owns its playback selection. Propagating the
    // parent's selected simple animation by name can select an unrelated,
    // same-named animation in the nested artboard and overwrite its entry
    // pose. The nested machine's authored entry states are applied separately.
    return undefined;
  }
  if (!Number.isSafeInteger(driver?.fields.animationId)) return undefined;
  const animations = selectedArtboardVisits(report, targetArtboardId)
    .filter(value => value.sourceName === 'LinearAnimation')
    .map(value => string(namedFields(objects.get(value.neutralObjectId), value).name));
  return animations[driver.fields.animationId];
}

export function numberStateMachineAnimationName(records, animations, stateMachineIndex, inputId, inputValue) {
  if (!Number.isSafeInteger(stateMachineIndex) || !Number.isSafeInteger(inputId) || !Number.isFinite(inputValue)) return undefined;
  const machine = parseMachines(records)[stateMachineIndex];
  for (const layer of machine?.layers ?? []) {
    for (const state of layer.states) {
      if (state.record.visit.sourceName !== 'AnyState') continue;
      for (const {record,conditions} of state.transitions) {
        if ((record.fields.flags & 1) || conditions.length !== 1) continue;
        const [condition] = conditions;
        if (condition.visit.sourceName !== 'TransitionNumberCondition' || (condition.fields.opValue ?? 0) !== 0 ||
            condition.fields.inputId !== inputId || (condition.fields.value ?? 0) !== inputValue) continue;
        const target = layer.states[record.fields.stateToId]?.record;
        if (target?.visit.sourceName === 'AnimationState') return animations[target.fields.animationId]?.name;
      }
    }
  }
}

export async function applySelectedAnimationOverrides(
  hierarchy,
  report,
  objects,
  artboardObjectId,
  selectedAnimation,
  viewModelValues,
  viewModelPropertyNames,
  selectedStateMachine,
) {
  const targets = new Map(hierarchy.entries.map(entry => [entry.componentIndex, entry]));
  const propertyNames = new Map(RIVE_PROPERTIES.map(value => [value.key, value.name]));
  const records = selectedArtboardVisits(report, artboardObjectId).map(visit => ({
    visit,
    fields: namedFields(objects.get(visit.neutralObjectId), visit),
  }));
  const animations = []; let animation = null; let targetIndex = null; let property = null;
  for (const record of records) {
    const name = record.visit.sourceName;
    if (name === 'LinearAnimation') {
      animation = { name: string(record.fields.name) ?? `animation-${animations.length}`, values: [] };
      animations.push(animation); targetIndex = null; property = null;
      continue;
    }
    if (!animation) continue;
    if (name === 'KeyedObject') {
      targetIndex = Number.isSafeInteger(record.fields.objectId) ? record.fields.objectId : null;
      property = null;
      continue;
    }
    if (name === 'KeyedProperty') {
      property = keyedPropertyName(targets.get(targetIndex), record.fields.propertyKey);
      continue;
    }
    if (!/^KeyFrame(?:Double|Id|Uint|Bool|Color)$/u.test(name) || targetIndex === null || !property) continue;
    const value = record.fields.value ?? defaultKeyFrameValue(name);
    if (typeof value !== 'number' && typeof value !== 'boolean' && !isFiniteColor(value)) continue;
    const first=animation.values.find(entry=>entry.targetIndex===targetIndex && entry.property===property);
    if (first) {
      first.dynamic=true;
      first.endValue=value;
    }
    else animation.values.push({targetIndex,property,value,dynamic:(record.fields.frame??0)!==0});
  }
  const resolvedViewModelValues = initialTargetToSourceBindingValues(
    records,
    hierarchy.entries,
    viewModelValues,
    viewModelPropertyNames,
    propertyNames,
  );
  const clips = entryAnimations(records, animations, selectedStateMachine);
  clips.push(...initialViewModelTransitionAnimations(
    records,
    animations,
    resolvedViewModelValues,
    viewModelPropertyNames,
  ));
  const selectedNames = Array.isArray(selectedAnimation) ? selectedAnimation : [selectedAnimation];
  // A projected template may address two identically named animations by index.
  const authored = [...new Set(clips)].map(clip=>({clip}));
  for (const choice of selectedNames) {
    const clip = typeof choice==='string' ? animations.find(a=>a.name===choice) :
      Number.isSafeInteger(choice?.clipIndex) ? animations[choice.clipIndex] : undefined;
    if (clip) authored.push({clip,end:choice?.atEnd===true});
  }
  const applied = [];
  for (const {clip:selected,end} of authored) {
    if (!selected) continue;
    for (const entry of selected.values) {
      const target = hierarchy.entries.find(value => value.componentIndex === entry.targetIndex);
      if (!target) continue;
      const value=end ? entry.endValue ?? entry.value : entry.value;
      target.fields[entry.property] = Array.isArray(value) ? [...value] : value;
    }
    applied.push(animations.indexOf(selected));
  }
  if (applied.length > 0) hierarchy.selectedAnimationsApplied = applied;
  return new Map(animations.map(a=>[a.name,a.values.filter(v=>!v.dynamic)]));
}

export function initialTargetToSourceBindingValues(
  records,
  entries,
  values,
  viewModelPropertyNames,
  sourcePropertyNames,
) {
  const resolved = { ...(values ?? {}) };
  if (!Array.isArray(viewModelPropertyNames) || !(sourcePropertyNames instanceof Map)) return resolved;
  const entryBySourceObjectId = new Map(entries.map(entry => [entry.sourceObjectId ?? entry.objectId, entry]));
  const computedAliases = new Map([
    ['computedWidth', 'width'], ['computedHeight', 'height'],
    ['computedLocalX', 'x'], ['computedLocalY', 'y'],
    ['computedWorldX', 'x'], ['computedWorldY', 'y'],
    ['computedRootX', 'x'], ['computedRootY', 'y'],
  ]);
  for (let index = 1; index < records.length; index++) {
    const binding = records[index];
    if (binding.visit.sourceName !== 'DataBindContext' || (Number(binding.fields.flags) & 1) !== 1) continue;
    const target = entryBySourceObjectId.get(records[index - 1].visit.neutralObjectId);
    const sourceName = sourcePropertyNames.get(binding.fields.propertyKey);
    const targetName = computedAliases.get(sourceName) ?? sourceName;
    const propertyId = riveBindingPropertyId(binding.fields.sourcePathIds);
    const propertyName = Number.isSafeInteger(propertyId) ? viewModelPropertyNames[propertyId] : undefined;
    const value = targetName && target ? target.fields[targetName] : undefined;
    if (propertyName && (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string' || isFiniteColor(value))) {
      resolved[propertyName] = Array.isArray(value) ? [...value] : value;
    }
  }
  return resolved;
}

export function initialViewModelTransitionAnimations(records, animations, values, viewModelPropertyNames) {
  if (!values || !Array.isArray(viewModelPropertyNames)) return [];
  const layers = []; let layer = null; let state = null; let transition = null; let condition = null;
  for (const record of records) {
    const source = record.visit.sourceName;
    if (source === 'StateMachineLayer') {
      layer = { states: [] }; layers.push(layer); state = null; transition = null; condition = null;
    } else if (layer && ['ExitState', 'AnyState', 'EntryState', 'AnimationState'].includes(source)) {
      state = { source, fields: record.fields, transitions: [] };
      layer.states.push(state); transition = null; condition = null;
    } else if (state && source === 'StateTransition') {
      transition = { fields: record.fields, conditions: [] };
      state.transitions.push(transition); condition = null;
    } else if (transition && source === 'TransitionViewModelCondition') {
      condition = { op: Number.isFinite(record.fields.opValue) ? record.fields.opValue : 0 };
      transition.conditions.push(condition);
    } else if (condition && source === 'DataBindContext') {
      condition.propertyId = riveBindingPropertyId(record.fields.sourcePathIds);
    } else if (condition && /^TransitionValue(?:Number|Enum|Boolean|String)Comparator$/u.test(source)) {
      condition.value = record.fields.value ?? (source === 'TransitionValueBooleanComparator' ? false : source === 'TransitionValueStringComparator' ? '' : 0);
    }
  }
  const clips = [];
  for (const candidate of layers) {
    const anyState = candidate.states.find(value => value.source === 'AnyState');
    const selected = anyState?.transitions.find(value => value.conditions.length > 0
      && value.conditions.every(item => initialViewModelConditionMatches(item, values, viewModelPropertyNames)));
    const target = Number.isSafeInteger(selected?.fields.stateToId) ? candidate.states[selected.fields.stateToId] : undefined;
    if (target?.source !== 'AnimationState' || !Number.isSafeInteger(target.fields.animationId)) continue;
    const clip = animations[target.fields.animationId];
    if (clip) clips.push(clip);
  }
  return clips;
}

function initialViewModelConditionMatches(condition, values, viewModelPropertyNames) {
  const propertyName = Number.isSafeInteger(condition.propertyId) ? viewModelPropertyNames[condition.propertyId] : undefined;
  if (!propertyName || !Object.hasOwn(values, propertyName) || condition.value === undefined) return false;
  const left = values[propertyName]; const right = condition.value;
  switch (condition.op) {
    case 0: return left === right;
    case 1: return left !== right;
    case 2: return typeof left === 'number' && typeof right === 'number' && left <= right;
    case 3: return typeof left === 'number' && typeof right === 'number' && left >= right;
    case 4: return typeof left === 'number' && typeof right === 'number' && left < right;
    case 5: return typeof left === 'number' && typeof right === 'number' && left > right;
    default: return false;
  }
}

function defaultKeyFrameValue(sourceName) {
  if (sourceName === 'KeyFrameBool') return false;
  if (sourceName === 'KeyFrameDouble' || sourceName === 'KeyFrameId' || sourceName === 'KeyFrameUint') return 0;
  return undefined;
}

export function applyViewModelText(hierarchy, values, report, objects, propertyNames, modelId) {
  if (!values) return;
  const bindings = new Map();
  let owner;
  for (const visit of report.objects) {
    if (visit.sourceName !== 'DataBindContext') { owner = visit; continue; }
    const key = owner?.sourceName === 'TextValueRun' ? 268 : owner?.sourceName === 'SolidColor' ? 37 : undefined;
    if (key === undefined) continue;
    const fields = namedFields(objects.get(visit.neutralObjectId), visit);
    const path = riveBindingPath(fields.sourcePathIds);
    if (fields.propertyKey !== key || fields.flags || fields.converterId !== undefined ||
        path.length !== 2 || path[0] !== modelId) continue;
    const propertyName = propertyNames?.[path[1]];
    if (propertyName && Object.hasOwn(values, propertyName)) bindings.set(owner.neutralObjectId, values[propertyName]);
  }
  for (const entry of hierarchy.entries) {
    const boundValue = bindings.get(entry.sourceObjectId ?? entry.objectId);
    if (entry.sourceName === 'SolidColor' && isFiniteColor(boundValue)) {
      entry.fields.colorValue = [...boundValue];
      continue;
    }
    if (entry.sourceName !== 'TextValueRun') continue;
    if (typeof boundValue === 'string') entry.fields.text = boundValue;
  }
}

function riveBindingPropertyId(value) { return riveBindingPath(value).at(-1); }


function measureIntrinsicTextLayouts(hierarchy, measureArtboard, fonts) {
  const entries = hierarchy.entries;
  const byParent = componentChildren(entries);
  for (const layout of [...entries].reverse().filter(value => value.nodeEligible !== false && (value.sourceName === 'LayoutComponent' || measureArtboard && value.sourceName === 'Artboard'))) {
    const style = localEntry(entries, layout, layout.fields.styleId);
    if (style?.fields.intrinsicallySizedValue !== true) continue;
    const children = (byParent.get(layout.componentIndex) ?? []).filter(value => value.nodeEligible !== false && value.stateDisplay !== false);
    const childLayouts = children.filter(value => value.sourceName === 'LayoutComponent');
    const textWidths = children.filter(value => value.sourceName === 'Text').map(text => {
      const advance=intrinsicTextWidth(text, entries, byParent, fonts);
      const width=Math.min(advance, positive(text.fields.width, Infinity));
      if (width < advance && textWrapMode(text.fields, true) === 'word') text.intrinsicWrapWidth = width;
      // A measured, auto-width line must not wrap its last word on a rounding
      // difference between the OpenType measurement and the player rasterizer.
      if ((text.fields.sizingValue??0)===0 && style.fields.layoutWidthScaleType===2)
        text.intrinsicLineWidth=advance;
      return width;
    });
    const textHeights = children.filter(value => value.sourceName === 'Text')
      .map(text => intrinsicTextHeight(text, layout, entries, byParent, fonts));
    const row = rowLayout(style);
    const gap = row ? finite(style.fields.gapHorizontal) ?? 0 : finite(style.fields.gapVertical) ?? 0;
    const layoutWidth = childLayouts.length === 0 ? 0 : row
      ? childLayouts.reduce((sum, child) => sum + positive(child.fields.width, 0), 0) + gap * (childLayouts.length - 1)
      : Math.max(...childLayouts.map(child => positive(child.fields.width, 0)));
    const layoutHeight = childLayouts.length === 0 ? 0 : row
      ? Math.max(...childLayouts.map(child => positive(child.fields.height, 0)))
      : childLayouts.reduce((sum, child) => sum + positive(child.fields.height, 0), 0) + gap * (childLayouts.length - 1);
    // A shape is an intrinsic child too. Rive measures its parametric paths
    // before controlSize scales them to the assigned layout rectangle.
    const paths=children.filter(child=>child.sourceName==='Shape')
      .flatMap(shape=>byParent.get(shape.componentIndex)??[])
      .filter(path=>path.nodeEligible!==false && ['Rectangle','Ellipse','Triangle','Polygon','Star'].includes(path.sourceName));
    const contentWidth = Math.max(layoutWidth, ...textWidths, ...paths.map(p=>positive(p.fields.width,0)), 0);
    const contentHeight = Math.max(layoutHeight, ...textHeights, ...paths.map(p=>positive(p.fields.height,0)), 0);
    if (contentWidth > 0 && (style.fields.layoutWidthScaleType===2 || !(layout.fields.width>0))) {
      layout.fields.width = contentWidth + (finite(style.fields.paddingLeft) ?? 0) + (finite(style.fields.paddingRight) ?? 0);
    }
    if (contentHeight > 0 && (style.fields.layoutHeightScaleType===2 || !(layout.fields.height>0))) {
      layout.fields.height = contentHeight + (finite(style.fields.paddingTop) ?? 0) + (finite(style.fields.paddingBottom) ?? 0);
    }
  }
}

function measuredFont(style, byParent, fonts) {
  const font = fonts(style?.fields.fontAssetId);
  const attributes = style ? style.styleChildren ?? byParent.get(style.componentIndex) ?? [] : [];
  return font?.forAxes ? font.forAxes(styleAxes(attributes),styleFeatures(attributes)) : font;
}

function intrinsicTextWidth(text, entries, byParent, fonts) {
  const runs = (byParent.get(text.componentIndex) ?? []).filter(value => value.nodeEligible !== false && value.sourceName === 'TextValueRun');
  return runs.reduce((sum, run) => {
    const style = textRunStyle(entries,text,run,byParent.get(text.componentIndex));
    const fontSize = positive(style?.fields.fontSize, 12);
    const advance = textAdvance(run.fields.text ?? '', fontSize, measuredFont(style,byParent,fonts), style?.fields.letterSpacing);
    return sum + advance;
  }, 0);
}

function intrinsicTextHeight(text, layout, entries, byParent, fonts) {
  const authoredBoxHeight = Math.min(
    positive(text.fields.height, positive(layout.fields.height, 0)),
    positive(layout.fields.height, Number.POSITIVE_INFINITY),
  );
  const runs = (byParent.get(text.componentIndex) ?? [])
    .filter(value => value.nodeEligible !== false && value.sourceName === 'TextValueRun');
  let maximumAdvance = 0;
  const fontHeight = runs.reduce((height, run) => {
    const style = textRunStyle(entries,text,run,byParent.get(text.componentIndex));
    const fontSize = positive(style?.fields.fontSize, 12);
    const font = measuredFont(style,byParent,fonts);
    maximumAdvance = Math.max(maximumAdvance, textAdvance(run.fields.text ?? '', fontSize, font, style?.fields.letterSpacing));
    return Math.max(height, riveLineHeight(style?.fields.lineHeight, fontSize, font));
  }, 0);
  if (text.fields.overflowValue === 5) return authoredBoxHeight;
  const wraps = textWrapMode(text.fields, true) === 'word'
    && maximumAdvance > positive(text.fields.width, positive(layout.fields.width, Number.POSITIVE_INFINITY));
  return wraps ? Math.max(authoredBoxHeight, fontHeight) : fontHeight;
}

function riveLineHeight(value, fontSize, font) {
  const explicit = finite(value);
  // Rive uses -1 for automatic line height. Use the embedded face when available.
  return explicit !== undefined && explicit > 0 ? explicit : (font?.lineHeight(fontSize) ?? fontSize * 1.2);
}

export function textWrapMode(fields, parentIsLayout) {
  // An auto-width text outside a layout has no width constraint for line breaking.
  return fields.wrapValue !== 1 && (parentIsLayout || (fields.sizingValue ?? 0) !== 0) ? 'word' : 'none';
}

function textAdvance(value, fontSize, font, tracking = 0) {
  let width = 0;
  for (const line of value.split(/\r\n|\r|\n/u)) {
    if (font?.forAxes) {
      width = Math.max(width,font.advance(line,fontSize,tracking));
      continue;
    }
    const chars = [...line];
    const advance = font?.advance(line,fontSize) ?? chars.reduce((sum,character) =>
      sum + fontSize * (/^[\u0000-\u00ff]$/u.test(character) ? 0.6 : 1),0);
    width = Math.max(width,advance+Math.max(0,chars.length-1)*tracking);
  }
  return width;
}

// Keep both poses of an instantaneous boolean Any State display switch in a list row.
function retainBoundDisplays(local,table,index,clips,context,path) {
  const machine=table.machines[index??0];
  if (!machine) return;
  const animations=table.rows.filter(r=>r.visit.sourceName==='LinearAnimation');
  const records=table.rows;
  for (const layer of machine.layers) {
    const any=layer.states.find(s=>s.record.visit.sourceName==='AnyState');
    if (any?.transitions.length!==2 || layer.states.some(s=>s!==any && s.transitions.length)) continue;
    const poses=any.transitions.map(t=>{
      const dest=layer.states[t.record.fields.stateToId]?.record;
      if (dest?.visit.sourceName!=='AnimationState' || t.conditions.length!==1 || t.fireActions?.length ||
          t.record.fields.duration || t.record.fields.flags) return;
      const clip=animations[dest.fields.animationId], name=clip?.fields.name;
      if (!clip || animations.filter(a=>a.fields.name===name).length!==1) return;
      const start=records.indexOf(clip)+1, keys=clips.get(name);
      let keyframes=0;
      for (let i=start;i<records.length;i++) {
        const type=records[i].visit.sourceName;
        if (type==='LinearAnimation' || type==='StateMachine') break;
        if (type.startsWith('KeyFrame')) keyframes++;
      }
      if (keyframes!==1 || keys?.length!==1 || keys[0].property!=='displayValue' || ![0,1].includes(keys[0].value)) return;
      const c=t.conditions[0],at=records.indexOf(c);
      const [prop,bind,operand,literal]=records.slice(at+1,at+5);
      if(c.visit.sourceName!=='TransitionViewModelCondition'||c.fields.opValue ||
         prop?.visit.sourceName!=='BindablePropertyBoolean'||bind?.visit.sourceName!=='DataBindContext'||
         bind.fields.propertyKey!==634||bind.fields.flags||bind.fields.converterId!==undefined||
         operand?.visit.sourceName!=='TransitionPropertyViewModelComparator'||literal?.visit.sourceName!=='TransitionValueBooleanComparator') return;
      const indices=riveBindingPath(bind.fields.sourcePathIds);
      if(indices?.length!==2 || indices[0]!==context.modelId) return;
      const property=context.propertyNames[indices[1]];
      if(!property || typeof context.values[property]!=='boolean')return;
      return {key:keys[0],expected:literal.fields.value??false,property,id:bind.visit.neutralObjectId};
    });
    const [a,b]=poses;
    if(!a||!b||a.key.targetIndex!==b.key.targetIndex||a.key.value===b.key.value||
        a.expected===b.expected||a.property!==b.property) continue;
    const style=local.entries.find(e=>e.componentIndex===a.key.targetIndex);
    const box=local.entries.find(e=>e.componentIndex===style?.fields.parentId);
    if(style?.sourceName!=='LayoutComponentStyle'||box?.sourceName!=='LayoutComponent') continue;
    style.fields.displayValue=0;
    box.displayBinding={property:a.property,path,negate:a.expected===(a.key.value===1),ids:[a.id,b.id]};
  }
}
function applyDisplaySelection(hierarchy) {
  const byParent = componentChildren(hierarchy.entries);
  for (const style of hierarchy.entries.filter(value => value.sourceName === 'LayoutComponentStyle' && value.fields.displayValue === 1)) {
    const owner = hierarchy.entries.find(value => value.componentIndex === style.fields.parentId);
    if (owner) disableComponentSubtree(owner, byParent);
  }
}

const soloOption = child => child.nodeEligible !== false &&
  (NESTED_ARTBOARD_TYPES.has(child.sourceName) ||
   ['Shape','Node','Image','LayoutComponent','Text','Solo'].includes(child.sourceName));

// Mirrors Solo::isSoloOption. Property children stay attached to the Solo.
const soloMember = child => !keyedLineages.get(child.sourceName)?.includes('Constraint') &&
  !/Constraint$/.test(child.sourceName) && !['ClippingShape','LayerMask','SemanticData','FocusData'].includes(child.sourceName);

function prepareBoundSolos(local, source, keyed) {
  const children = componentChildren(local.entries);
  for (const entry of source.entries) {
    if (entry.key !== 296 || entry.owner.visit.sourceName !== 'Solo' ||
        !['number','enum','string'].includes(entry.kind)) continue;
    const solo = local.entries.find(n=>n.objectId === entry.owner.visit.neutralObjectId);
    if (!solo || solo.nodeEligible === false || solo.soloKeys) continue;
    const options = (children.get(solo.componentIndex) ?? []).filter(soloMember);
    solo.hasKeyedTransform = keyed.has(solo.componentIndex);
    // Each option needs a constant pose and transitions from its peers.
    if (options.length > 32 || !options.every(soloOption) ||
        !options.some(c=>c.componentIndex === solo.fields.activeComponentId)) continue;
    const names = options.map(c=>c.fields.name ?? '');
    const property = source.document.models[0].properties.find(p=>p.id === entry.property);
    const domain = source.document.enums.find(e=>e.id === property?.enum);
    const values = names.map((name,i)=>entry.kind === 'number' ? i :
      names.indexOf(name) !== i ? undefined : entry.kind === 'string' ? name :
      domain?.values.find(v=>v.key === name)?.value);
    if (values.every(v=>v === undefined)) continue;
    solo.soloBinding = {entry,values};
    solo.soloKeys = new Set(options.map(c=>c.componentIndex));
  }
}

// A persistent state per option preserves the last valid selection on unknown
// names and out-of-range numbers. A stateless predicate would hide every child.
function lowerBoundSolos(graph, nodes) {
  const machine = graph.state?.stateMachines[0];
  for (const solo of nodes.values()) {
    if (!solo.soloBinding || !solo.soloBranches || solo.nodeEligible === false) continue;
    const {entry,values} = solo.soloBinding;
    const id = 'solo-'+entry.record.visit.neutralObjectId;
    const string = entry.kind === 'string';
    if (!machine) throw Error('Missing state machine for '+id);
    let input = id;
    while (machine.inputs.some(i=>i.id === input)) input += '-';
    machine.inputs.push({id:input,type:'number',defaultValue:0});
    (graph.modelLinks ??= []).push({property:entry.property,input,binding:id,
      target:machine.id+'/'+input,sourceOnly:string});
    (graph.mappedCallbacks ??= []).push({id:entry.record.visit.neutralObjectId});
    const options = solo.soloBranches;
    const channels = options.map(b=>({id:b.id+'-visibility',target:b.id,path:'visibility',
      family:'visibility-order',policy:'discrete',valueKind:'boolean',defaultValue:b.initial}));
    graph.state.channels.push(...channels);
    const states = options.map((b,i)=>{
      const clip = id+'-'+i;
      graph.state.clips.push({id:clip,duration:0,tracks:channels.map((c,j)=>({
        id:c.id,channel:c.id,keys:[{time:0,value:i===j}],
      }))});
      return {id:clip,motion:{kind:'clip',clip,playback:'one-shot',speed:1}};
    });
    const initial = states[options.findIndex(b=>b.initial)].id;
    const transitions = [{id:id+'-enter',from:'@entry',to:initial,duration:0,conditionGroups:[]}];
    for (const [index,value] of values.entries()) {
      if (value === undefined) continue;
      const to = states[index].id;
      const compare = (comparator,value)=>({kind:'input',input,comparator,value});
      // The WebAssembly target saturates negative rounded indices to unsigned zero.
      let conditions;
      if (string) {
        let port = to+'-match';
        while (machine.inputs.some(i=>i.id === port)) port += '-';
        machine.inputs.push({id:port,type:'boolean',defaultValue:false});
        (graph.numberComparisons ??= []).push({left:input,input:port,literal:value,domain:'string'});
        conditions = [{kind:'input',input:port,comparator:'equal',value:true}];
      } else conditions = entry.kind === 'enum' ? [compare('equal',value)] :
        index === 0 ? [compare('less',0.5)] : [compare('greater-or-equal',index-0.5),compare('less',index+0.5)];
      for (const {id:from} of states) if (from !== to)
        transitions.push({id:from+'-to-'+index,from,to,duration:0,conditionGroups:[conditions]});
    }
    machine.layers.push({id,order:machine.layers.length,states,transitions});
  }
}

export function applySoloSelection(hierarchy, seekPose, poses) {
  const byParent = componentChildren(hierarchy.entries);
  for (const solo of hierarchy.entries.filter(value => value.sourceName === 'Solo')) {
    const active = Number.isSafeInteger(solo.fields.activeComponentId) ? solo.fields.activeComponentId : null;
    if (active === null) continue;
    const children=(byParent.get(solo.componentIndex)??[]).filter(soloMember);
    if (solo.soloKeys?.size && !poses && !seekPose) {
      const keyed=children.filter(c=>c.componentIndex===active || solo.soloKeys.has(c.componentIndex));
      if(keyed.length && keyed.every(soloOption) &&
         [...solo.soloKeys].every(k=>keyed.some(c=>c.componentIndex===k))) {
        solo.soloBranches=keyed.map(c=>({id:c.objectId,value:c.componentIndex,initial:c.componentIndex===active}));
        for(const child of children) {
          if(keyed.includes(child)) child.visibleOnEntry=child.visibleOnAnimationSeek=child.componentIndex===active;
          else disableComponentSubtree(child,byParent);
        }
        continue;
      }
    }
    const alternate=seekPose?.find(k=>k.targetIndex===solo.componentIndex && k.property==='activeComponentId')?.value;
    // Resolve each number through the child's equality transitions, not the
    // parent's clip names. Several numbers may select the same Solo child.
    const variants=new Map();
    for(const {value,pose} of poses??[]){
      const key=pose?.find(k=>k.targetIndex===solo.componentIndex && k.property==='activeComponentId');
      if(!key || !Number.isFinite(value)) continue;
      const child=children.find(c=>c.componentIndex===key.value && c.nodeEligible!==false &&
        (NESTED_ARTBOARD_TYPES.has(c.sourceName) || c.sourceName==='Node'));
      if(!child)continue;
      if(!variants.has(child))variants.set(child,[]);
      variants.get(child).push(value);
    }
    const multiple=variants.size>2 && [...variants.keys()].some(c=>c.componentIndex===active) &&
      [...variants.keys()].some(c=>c.componentIndex===alternate);
    const selectable=alternate!==active && [active,alternate].every(id=>children.some(c=>
      c.componentIndex===id && c.nodeEligible!==false && NESTED_ARTBOARD_TYPES.has(c.sourceName)));
    for (const child of children) {
      if(multiple && variants.has(child)){
        child.soloValues=variants.get(child);
        child.visibleOnEntry=child.componentIndex===active;
        child.visibleOnAnimationSeek=child.componentIndex===alternate;
        continue;
      }
      if (selectable && (child.componentIndex===active || child.componentIndex===alternate)) {
        child.visibleOnAnimationSeek=child.componentIndex===alternate;
        continue;
      }
      if (child.componentIndex === active) continue;
      disableComponentSubtree(child, byParent);
    }
  }
}

export function applyDrawableVisibility(hierarchy) {
  const byParent = componentChildren(hierarchy.entries);
  for (const drawable of hierarchy.entries.filter(value =>
    (Number(value.fields.drawableFlags ?? 0) & 1) !== 0)) {
    disableComponentSubtree(drawable, byParent);
  }
}

function componentChildren(entries) {
  const byParent = new Map();
  for (const entry of entries) {
    const parentId = Number.isSafeInteger(entry.fields.parentId) ? entry.fields.parentId : null;
    if (parentId === null) continue;
    const children = byParent.get(parentId) ?? [];
    children.push(entry); byParent.set(parentId, children);
  }
  return byParent;
}

function disableComponentSubtree(entry, byParent) {
  entry.nodeEligible = false;
  for (const child of byParent.get(entry.componentIndex) ?? []) disableComponentSubtree(child, byParent);
}

function isFiniteColor(value) {
  return Array.isArray(value) && value.length === 4 && value.every(component => Number.isFinite(component));
}

// Disconnect every reference internal to a cyclic component, including the
// first edge encountered. Dropping just the back edge depends on the selected root.
// Iterative Kosaraju traversal also handles deeply nested, untrusted files.
export function cyclicReferences(boards, records) {
  const edges=new Map(boards.map(id=>[id,[]])), back=new Map(boards.map(id=>[id,[]]));
  let board;
  for (const {visit,fields} of records) {
    if (visit.sourceName==='Artboard') board=visit.neutralObjectId;
    if (!board || !NESTED_ARTBOARD_TYPES.has(visit.sourceName)) continue;
    const to=boards[fields.artboardId];
    if (!to) continue;
    edges.get(board).push({to,id:visit.neutralObjectId});
    back.get(to).push(board);
  }
  const seen=new Set(), order=[], group=new Map(), cyclic=new Set();
  for (const root of boards) {
    if (seen.has(root)) continue;
    const stack=[{at:root,index:0}];
    seen.add(root);
    while (stack.length) {
      const frame=stack.at(-1), edge=edges.get(frame.at)[frame.index++];
      if (!edge) { order.push(stack.pop().at); continue; }
      if (!seen.has(edge.to)) { seen.add(edge.to); stack.push({at:edge.to,index:0}); }
    }
  }
  for (const root of order.reverse()) {
    if (group.has(root)) continue;
    const stack=[root];
    group.set(root,root);
    while (stack.length) for (const from of back.get(stack.pop())) {
      if (!group.has(from)) { group.set(from,root); stack.push(from); }
    }
  }
  for (const [from,refs] of edges) for (const {to,id} of refs)
    if (group.get(from)===group.get(to)) cyclic.add(id);
  return cyclic;
}

const NESTED_ARTBOARD_TYPES = new Set(['NestedArtboard', 'NestedArtboardLayout', 'NestedArtboardLeaf']);

export function defaultViewModelRuntime(report, objects, artboardObjectIds) {
  const models = [];
  let model = null; let instance = null; let activeList = null;
  for (const visit of report.objects) {
    const fields = namedFields(objects.get(visit.neutralObjectId), visit);
    if (visit.sourceName === 'ViewModel') {
      model = { index: models.length, name: string(fields.name), properties: [], instances: [] };
      models.push(model); instance = null; activeList = null;
      continue;
    }
    if (!model) continue;
    if (visit.sourceName.startsWith('ViewModelProperty')) {
      model.properties.push({
        index: model.properties.length, name: string(fields.name) ?? `property-${model.properties.length}`,
        sourceName: visit.sourceName, viewModelReferenceId: fields.viewModelReferenceId,
      });
      continue;
    }
    if (visit.sourceName === 'ViewModelInstance') {
      instance = { index: model.instances.length, name: string(fields.name), values: [], lists: new Map() };
      model.instances.push(instance); activeList = null;
      continue;
    }
    if (!instance || !visit.sourceName.startsWith('ViewModelInstance')) continue;
    if (visit.sourceName === 'ViewModelInstanceList') {
      activeList = fields.viewModelPropertyId ?? 0;
      if (activeList !== null && !instance.lists.has(activeList)) instance.lists.set(activeList, []);
      continue;
    }
    if (visit.sourceName === 'ViewModelInstanceListItem') {
      if (activeList !== null && Number.isSafeInteger(fields.viewModelId) && Number.isSafeInteger(fields.viewModelInstanceId)) {
        instance.lists.get(activeList).push({ viewModelId: fields.viewModelId, viewModelInstanceId: fields.viewModelInstanceId });
      }
      continue;
    }
    const propertyId = fields.viewModelPropertyId ?? 0;
    if (!Number.isSafeInteger(propertyId)) continue;
    instance.values.push({ propertyId, sourceName: visit.sourceName, value: viewModelInstanceValue({ visit, fields }) });
  }

  const artboardModels = new Map();
  const firstBoardNameByModel = new Map();
  for (let index = 0; index < artboardObjectIds.length; index++) {
    const id = artboardObjectIds[index];
    const visit = report.objects.find(value => value.neutralObjectId === id);
    const fields = namedFields(objects.get(id), visit);
    if (Number.isSafeInteger(fields.viewModelId)) {
      artboardModels.set(id, fields.viewModelId);
      if (!firstBoardNameByModel.has(fields.viewModelId)) firstBoardNameByModel.set(fields.viewModelId, string(fields.name));
    }
  }

  const artboardIndexByModel = new Map();
  for (let index = 0; index < artboardObjectIds.length; index++) {
    const modelId = artboardModels.get(artboardObjectIds[index]);
    if (Number.isSafeInteger(modelId) && !artboardIndexByModel.has(modelId)) artboardIndexByModel.set(modelId, index);
  }

  return {
    artboardIndexForModel: modelId => artboardIndexByModel.get(modelId),
    modelIdForArtboard: artboardId => artboardModels.get(artboardId),
    contextForArtboard(artboardId) {
      const modelId = artboardModels.get(artboardId);
      return Number.isSafeInteger(modelId) ? contextForModel(modelId, 0) : null;
    },
    contextForModel,
    instancesForModel(modelId) {
      return (models[modelId]?.instances ?? []).map(instance => ({viewModelId:modelId, viewModelInstanceId:instance.index}));
    },
    listModelTypes(modelId, propertyName) {
      const model=models[modelId], property=model?.properties.find(p=>p.name===propertyName);
      return property ? [...new Set(model.instances.flatMap(i=>(i.lists.get(property.index)??[]).map(item=>item.viewModelId)))].sort((a,b)=>a-b) : [];
    },
    nestedContextForArtboard(context, artboardId, occurrence = 0, bindingPath) {
      const nestedModelId = artboardModels.get(artboardId);
      if (!context || !Number.isSafeInteger(nestedModelId)) return null;
      if (bindingPath) {
        const [modelId, ...path] = riveBindingPath(bindingPath);
        if (modelId !== context.modelId) return null;
        if (!path.length) return nestedModelId===modelId ? {...context,relativePath:[]} : null;
        let next = context;
        const relativePath = [];
        for (const propertyId of path) {
          const property = next.properties[propertyId];
          const ref = next.nestedProperties.find(value => value.propertyName === property?.name);
          if (!ref) return null;
          relativePath.push(ref.propertyName);
          next = contextForModel(ref.modelId, ref.instanceId);
          if (!next) return null;
        }
        // An explicit child path can add a local context while the board
        // continues to reference the parent's model through its type id.
        return next.modelId === nestedModelId || nestedModelId===context.modelId
          ? {...next, relativePath} : null;
      }
      // Rive serializes ViewModel reference properties in property order while
      // nested artboard instances consume matching references in visual stack
      // order. The stack is reverse-authored for sibling references that point
      // at the same model (for example Player then Mission in Top Data).
      const candidates = context.nestedProperties
        .filter(value => value.modelId === nestedModelId)
        .reverse();
      const selected = candidates[occurrence];
      return selected ? {...contextForModel(selected.modelId, selected.instanceId), relativePath:[selected.propertyName]} : null;
    },
    listItems(propertyName, context) { return context.lists[propertyName] ?? []; },
  };

  function contextForModel(modelId, instanceId = 0) {
    const selectedModel = models[modelId];
    if (!selectedModel) return null;
    const selectedInstance = selectedModel.instances[instanceId] ?? selectedModel.instances[0];
    const values = Object.create(null); const lists = Object.create(null); const nestedProperties = [];
    for (const property of selectedModel.properties) {
      if (property.sourceName === 'ViewModelPropertyList') lists[property.name] = [];
    }
    for (const entry of selectedInstance?.values ?? []) {
      const property = selectedModel.properties[entry.propertyId];
      if (!property || entry.value === undefined) continue;
      if (property.sourceName === 'ViewModelPropertyViewModel' && Number.isSafeInteger(property.viewModelReferenceId)) {
        nestedProperties.push({
          propertyName: property.name,
          modelId: property.viewModelReferenceId,
          instanceId: Number.isSafeInteger(entry.value) ? entry.value : 0,
        });
      } else {
        values[property.name] = entry.value;
      }
    }
    for (const [propertyId, items] of selectedInstance?.lists ?? []) {
      const property = selectedModel.properties[propertyId];
      if (property) lists[property.name] = items.map(value => ({ ...value }));
    }
    return {
      modelId, modelName:selectedModel.name, instanceId: selectedInstance?.index ?? 0, instanceName: selectedInstance?.name, values, lists,
      artboardName: firstBoardNameByModel.get(modelId),
      properties: selectedModel.properties,
      nestedProperties,
      propertyNames: selectedModel.properties.map(value => value.name),
      listProperties: selectedModel.properties.filter(value => value.sourceName === 'ViewModelPropertyList'),
    };
  }
}

function viewModelInstanceValue(record) {
  if (record.fields.propertyValue !== undefined) return record.fields.propertyValue;
  if (record.visit.sourceName.endsWith('Boolean')) return false;
  if (record.visit.sourceName.endsWith('Number') || record.visit.sourceName === 'ViewModelInstanceViewModel') return 0;
  if (record.visit.sourceName.endsWith('String')) return '';
  return undefined;
}



async function buildComponentHierarchy(report, objects, artboardObjectId, candidate) {
  const registry = new Map(RIVE_OBJECTS.map(value => [value.typeKey, value]));
  const componentIndexByObjectId = new Map();
  const parentNodeByObjectId = new Map();
  const entries = [];
  const componentSlots = [];
  const keyed = new Map();
  let properties;
  const bound = new Set();
  let owner;
  for (const visit of selectedArtboardVisits(report, artboardObjectId)) {
    if (visit.sourceName === 'KeyedObject') {
      const id=namedFields(objects.get(visit.neutralObjectId),visit).objectId;
      properties=keyed.get(id)??new Set();
      keyed.set(id,properties);
    } else if(visit.sourceName==='KeyedProperty' && properties){
      properties.add(namedFields(objects.get(visit.neutralObjectId),visit).propertyKey);
    }
    if (visit.sourceName === 'DataBindContext') bound.add(owner);
    else owner = visit.neutralObjectId;
    const source = registry.get(visit.sourceTypeKey);
    if (!source?.lineage.includes('Component') && !source?.lineage.includes('KeyFrameInterpolator')) continue;
    // parentId addresses the full CoreContext component array. Keep a slot
    // even for root-scoped records which are intentionally not emitted, or
    // every later parent/style reference would be shifted.
    const componentIndex = componentSlots.length;
    componentSlots.push(null);
    if (source.lineage.includes('KeyFrameInterpolator') && source.name!=='ScriptedInterpolator') continue;
    if (isRootScopedComponent(source)) continue;
    if (entries.length === 0 && visit.sourceName !== 'Artboard') continue;
    const object = objects.get(visit.neutralObjectId);
    const fields = namedFields(object, visit);
    if (visit.sourceName === 'Artboard') { fields.x = 0; fields.y = 0; fields.rotation = 0; fields.scaleX = 1; fields.scaleY = 1; }
    const entry = {
      componentIndex, objectId: visit.neutralObjectId, sourceName: visit.sourceName,
      sourceObjectId: visit.neutralObjectId, transformTarget: source.lineage.includes('TransformComponent'),
      fields, visit, object, nodeEligible: true,
    };
    componentSlots[componentIndex] = entry;
    entries.push(entry); componentIndexByObjectId.set(entry.objectId, componentIndex);
  }
  // Parent references may point forward (paint sources in particular do so in
  // official 7.3 files), therefore hierarchy construction must be two-pass.
  for (const entry of entries) {
    entry.liveFields = keyed.has(entry.componentIndex) || bound.has(entry.objectId);
    if(candidate && entry.sourceName==='TextModifierGroup' && !bound.has(entry.objectId)){
      const keys=keyed.get(entry.componentIndex);
      entry.opacityKeysOnly=keys?.size===1 && keys.has(324);
    }
    if(candidate && /^Axis[XY]$/.test(entry.sourceName) && componentSlots[entry.fields.parentId]?.sourceName==='NSlicer'
        && !bound.has(entry.objectId) && keyed.get(entry.componentIndex)?.size===1 && keyed.get(entry.componentIndex).has(675)){
      entry.transformTarget=true;
      entry.sliceDriver=true;
      entry.fields.x=entry.fields.offset??0;
    }
    if(candidate && keyedLineages.get(entry.sourceName)?.includes('MeshVertex') && !bound.has(entry.objectId)){
      const keys=keyed.get(entry.componentIndex);
      if(keys?.size && [...keys].every(key=>key===24||key===25)){
        entry.vertexPositionKeys=true;
        entry.splitVertexAxes=keys.size===2;
        entry.transformTarget=true;
      }
    }
    if (entry.sourceName !== 'Bone') continue;
    const parent = componentSlots[entry.fields.parentId];
    if (parent?.sourceName === 'RootBone' || parent?.sourceName === 'Bone') {
      entry.fields.x = parent.fields.length ?? 0;
      entry.fields.y = 0;
    }
  }
  for (const [child, parent] of resolveComponentParents(entries)) parentNodeByObjectId.set(child, parent);
  return { artboardObjectId, entries, componentIndexByObjectId, parentNodeByObjectId };
}

export function resolveComponentParents(entries) {
  const byIndex = new Map(entries.map(entry => [entry.componentIndex, entry]));
  const output = new Map();
  for (const entry of entries) {
    if (entry.componentIndex === 0) continue;
    const parentIndex = Number.isSafeInteger(entry.fields.parentId) ? entry.fields.parentId : 0;
    const parent = byIndex.get(parentIndex);
    if (parent) output.set(entry.objectId, parent.objectId);
  }
  return output;
}

// The visit sequence is immutable for an import. Collection rows repeatedly
// reference the same artboards during expansion and clip evaluation.
const visitsByReport = new WeakMap();
function selectedArtboardVisits(report, artboardObjectId) {
  let boards = visitsByReport.get(report);
  if (!boards) {
    boards = new Map();
    let board;
    for (const visit of report.objects) {
      if (visit.sourceName === 'Artboard') {
        board = [];
        boards.set(visit.neutralObjectId, board);
      }
      board?.push(visit);
    }
    visitsByReport.set(report, boards);
  }
  return boards.get(artboardObjectId) ?? [];
}

function isRootScopedComponent(source) {
  return source.lineage.includes('ViewModelInstance') || source.lineage.includes('ViewModelInstanceValue') || source.lineage.includes('ScrollPhysics');
}

// WebGL paints these translucent backgrounds one layer at a time into RGBA8.
// Avoid enabling screen-space noise for masks, single opaque shapes or text.
export function needsPaintDither(entry, components) {
  if (!components?.length || (entry.sourceName !== 'LayoutComponent' && components.length < 2)) return false;
  return components.some(({fill,feather,blendMode}) => {
    if (!fill || feather || blendMode) return false;
    if (fill.kind === 'solid') return fill.color[3] > 0 && fill.color[3] < 1;
    return fill.stops.some((value,i) => i % 5 === 4 && value > 0 && value < 1);
  });
}

// A layout with one collapsed axis is a divider. Its two coincident
// sides form one stroke. Filling a 1-unit fallback box adds a spurious edge.
export function layoutDivider(fields, component) {
  const {width=0,height=0} = fields, stroke=component?.stroke;
  if (!stroke || !stroke.gradient || component.commands !== 'MLLLZ' ||
      stroke.lineJoin !== 'miter' || stroke.miterLimit < Math.SQRT2 ||
      stroke.dash || stroke.widthTrack || stroke.transformMode || component.feather ||
      !((width>0 && height===0) || (height>0 && width===0))) return;
  const d=stroke.width/2;
  return {type:component.type,commands:'MLLLZ',values:[-d,-d,width+d,-d,width+d,height+d,-d,height+d],
    fill:{...stroke.gradient,opacity:stroke.opacity ?? 1},fillRule:'nonzero'};
}

export function compileVectorComponents(hierarchy, candidate = false, paintTargets = new Map(),boundColors = new Set(), fixedContours = false, changingAxes = new Set(), keepTransparentPaint = false, foreground = false, knownWorld = false) {
  const output = new Map();
  const children = new Map();
  for (const entry of hierarchy.entries) {
    const parent = Number.isSafeInteger(entry.fields.parentId) ? entry.fields.parentId : 0;
    const key = componentScopeKey(entry.scopeKey, parent);
    const values = children.get(key) ?? []; values.push(entry); children.set(key, values);
  }
  for (const shape of hierarchy.entries.filter(value => value.sourceName === 'Shape')) {
    const owned = childEntries(children, shape);
    const contours = shapeContours(children,shape);
    const geometries = contours.map(contour => contour.geometry);
    // ParametricPath.controlSize receives the resolved layout box. An ordinary
    // group owns its local coordinates, while Solo passes the size through.
    let flowOwner;
    if(candidate && geometries.length){
      let owner=hierarchyParentEntry(hierarchy,shape);
      const seen=new Set();
      while(owner?.sourceName==='Solo'&&!seen.has(owner)){
        seen.add(owner);
        owner=hierarchyParentEntry(hierarchy,owner);
      }
      if(owner?.sourceName==='LayoutComponent'&&Number.isSafeInteger(owner.fields.styleId)){
        if(owner.flowParticipant)flowOwner=owner;
        for(const geometry of geometries){
          if(!['Rectangle','Ellipse','Triangle','Polygon','Star'].includes(geometry.sourceName))continue;
          const box = shape.soloBox ?? owner.fields;
          for(const dim of ['width','height'])if(Number.isFinite(box[dim]))geometry.fields[dim]=box[dim];
        }
      }
    }
    const paints = owned.filter(value => value.sourceName === 'Fill' || value.sourceName === 'Stroke');
    // Clockwise fills have their own winding and mapping pass below.
    // Do not apply that correction to the accompanying stroke.
    const clockwise = fixedContours && knownWorld && paints.some(p => p.fields.fillRule === 2);
    if (candidate && !clockwise && geometries.some(g => g.sourceName === 'PointsPath')) {
      const relative = staticPathSpace(hierarchy,shape,changingAxes);
      for (const contour of contours) {
        const g = contour.geometry;
        if (relative && !contour.parents.length && g.sourceName === 'PointsPath' && !g.animatedPose &&
            !changingAxes.has(g.objectId) && !g.fields.width && !g.fields.height) {
          contour.relative = relative(g.fields);
        }
      }
    }
    const paths = contours.map(contour => contourPath(children,contour)).filter(Boolean);
    const hasFill = paints.some(p => p.sourceName === 'Fill');
    const path = deformVectorPathThroughNSlice(hierarchy, shape, compoundVectorPath(paths, hasFill));
    // Clockwise fills use the hole flag and local winding. Keep the original
    // contour direction for strokes and ordinary nonzero/even-odd paints.
    let clockwisePath;
    if (candidate && fixedContours && paths.length === geometries.length && paths.length > 1 &&
        paints.some(p=>p.sourceName==='Fill' && p.fields.fillRule===2) &&
        geometries.every(g=>g.sourceName==='PointsPath' && g.fields.isClosed) &&
        geometries.some(g=>reverseForClockwiseFill(g.fields))) {
      clockwisePath = deformVectorPathThroughNSlice(hierarchy, shape, compoundVectorPath(
        geometries.map((g,i)=>reverseForClockwiseFill(g.fields)
          ? contourPath(children,contours[i],true) : paths[i]), true));
    }
    // PathComposer evaluates inverse(shapeWorld) * pathWorld in binary32. Even for a
    // direct child this can round away from identity, changing the AA tangent at a corner.
    if (candidate && fixedContours && knownWorld && paths.length === 1 && !contours[0].parents.length &&
        geometries[0].sourceName === 'PointsPath' && paints.some(p => p.fields.fillRule === 2)) {
      const m = staticShapeMatrix(hierarchy, shape, changingAxes ?? new Set());
      if (m && !m[1] && !m[2] && m[0] && m[3]) {
        const f = Math.fround, determinant = f(m[0] * m[3]);
        if (Number.isFinite(1 / determinant)) {
          const reciprocal = f(1 / determinant);
          const forward = reverseForClockwiseFill(geometries[0].fields) ? contourPath(children, contours[0], true) : paths[0];
          const sx = f(m[3] * reciprocal), sy = f(m[0] * reciprocal);
          const scale = [f(sx*m[0]), f(sy*m[3])];
          const translate = [f(f(sx*m[4]) + f(f(-m[3]*m[4])*reciprocal)),
            f(f(sy*m[5]) + f(f(-m[0]*m[5])*reciprocal))];
          clockwisePath = deformVectorPathThroughNSlice(hierarchy, shape, {...forward,
            values:forward.values.map((v,i) => f(f(scale[i%2]*v) + translate[i%2]))});
        }
      }
    }
    // PathComposer maps each subpath through inverse(shapeWorld) * pathWorld.
    // Mat2D::mapPoints rounds skew + translation before adding the scale term.
    // Reassociating these operations flips AA normals on near-cardinal edges.
    if (candidate && fixedContours && knownWorld && paths.length>1 && paths.length===geometries.length &&
        contours.every(c=>!c.parents.length && c.geometry.sourceName==='PointsPath' && !c.geometry.liveFields && c.geometry.fields.isClosed && !c.geometry.fields.width && !c.geometry.fields.height) &&
        paints.some(p=>p.fields.fillRule===2)) {
      const m=staticShapeMatrix(hierarchy,shape,changingAxes);
      if(m && !m[1] && !m[2] && m[0] && m[3]) {
        const f=Math.fround,inv=f(1/f(m[0]*m[3]));
        const sx=f(m[3]*inv),sy=f(m[0]*inv),tx=f(f(-m[3]*m[4])*inv),ty=f(f(-m[0]*m[5])*inv);
        if([sx,sy,tx,ty].every(Number.isFinite)) clockwisePath=deformVectorPathThroughNSlice(hierarchy,shape,compoundVectorPath(geometries.map(g=>{
          const t=riveLocalTransform(g.fields).map(f);
          const [a,b,c,d,x,y]=t.map((v,i)=>{
            const axis=i%2;
            const world=f(f(m[axis*3]*v)+(i>3?m[4+axis]:0));
            return f(f(world*(axis?sy:sx))+(i>3?(axis?ty:tx):0));
          });
          const p=vertexPath(childEntries(children,g).filter(v=>v.sourceName.endsWith('Vertex')),
            g.fields.isClosed===true,reverseForClockwiseFill(g.fields));
          return {...p,values:p.values.map((v,i)=>{
            const j=i-i%2;
            const xx=f(p.values[j]),yy=f(p.values[j+1]);
            return i%2 ? f(f(d*yy)+f(f(b*xx)+y)) : f(f(a*xx)+f(f(c*yy)+x));
          })};
        }),true));
      }
    }
    // Lower size-sensitive vertex coordinates into two local derivatives.
    // Transformed geometry retains its own pivot, rotation and stroke weight.
    if(flowOwner && path && geometries.length===1 && ['Rectangle','Ellipse','Triangle','Polygon','Star'].includes(geometries[0].sourceName)){
      const g=geometries[0];
      const partial=axis=>{
        const next=vectorPath({...g,fields:{...g.fields,[axis]:g.fields[axis]+1}},[]);
        if(!next || next.commands!==path.commands)return;
        const delta=next.values.map((v,i)=>v-path.values[i]);
        if(delta.every(Number.isFinite))return delta;
      };
      const width=partial('width'),height=partial('height');
      if(width&&height)shape.flowPath={width,height};
    }
    const components = [];
    if (path) {
      for (const paint of paints) {
        const ownedPaint=childEntries(children,paint);
        const color=ownedPaint.find(v=>['SolidColor','LinearGradient','RadialGradient'].includes(v.sourceName));
        // 2.40 submits visible fills even when the authored color is transparent.
        const keepColor = boundColors.has(color?.sourceObjectId) || (keepTransparentPaint && paint.sourceName === 'Fill');
        const initial=paint.stateStrokeWidth>0 && paint.fields.thickness===0 ? {...paint,fields:{...paint.fields,thickness:paint.stateStrokeWidth}} : paint;
        const style = vectorPaint(initial, ownedPaint, children, shape.sourceName, candidate,keepColor);
        if (!style) continue;
        // Rive deforms both paint endpoints through the same n-slice as the shape.
        const gradient = style.stroke?.gradient ?? style.fill;
        if (candidate && gradient?.start && gradient.end) {
          const endpoints = {values: [...gradient.start, ...gradient.end]};
          const deformed = deformVectorPathThroughNSlice(hierarchy, shape, endpoints);
          if (deformed !== endpoints) {
            gradient.start = deformed.values.slice(0, 2);
            gradient.end = deformed.values.slice(2);
          }
        }
        let strokePath = path;
        const fillPath = clockwisePath && style.fill && paint.fields.fillRule===2 ? clockwisePath : path;
        let scriptedPath;
        if (candidate && !shape.flowPath && !geometries.some(g=>g.liveFields || childEntries(children,g).some(v=>v.liveFields))) {
          const effects = ownedPaint.filter(e=>e.sourceName.endsWith('Effect') || ['DashPath','TrimPath'].includes(e.sourceName));
          let effect=effects.length===1 && effects[0];
          const reference=effect;
          if(effect?.sourceName==='TargetEffect') {
            const group=hierarchy.entries.find(e=>e.scopeKey===paint.scopeKey && e.componentIndex===effect.fields.targetId && e.sourceName==='GroupEffect');
            const childrenOfGroup=group && childEntries(children,group);
            effect=childrenOfGroup?.length===1 && childrenOfGroup[0];
          }
          if(effect?.swapsCubicHandles) {
            scriptedPath=swapCubicHandles(fillPath);
            if(scriptedPath) reference.appliedFlip=true;
            if(scriptedPath && style.fill && paint.fields.fillRule===2 && paints.length===1 && geometries.length===1)
              shape.scriptFillDirection=fillPath===path && reverseForClockwiseFill(geometries[0].fields) ? -1 : 1;
          }
        }
        if (candidate && path.commands==='ML' && !shape.flowPath && !shape.liveFields &&
            contours.length===1 && contours[0].parents.every(parent=>!parent.liveFields) && !geometries[0].liveFields &&
            childEntries(children,geometries[0]).every(e=>!e.liveFields) &&
            !ownedPaint.some(p=>p.liveFields || childEntries(children,p).some(c=>c.liveFields)) &&
            !style.stroke?.dashOffset && !(style.modifiers && style.stroke?.dash) &&
            (style.modifiers || style.stroke?.dash)) {
          const segments = staticLineSegments(path,style);
          if (segments) {
            if (!segments.commands) continue;
            strokePath = segments;
            delete style.modifiers;
            delete style.stroke.dash;
            shape.effectStrokeCoverage = true;
          }
        }
        // A fixed-width line under a static isometry has the same local and
        // artboard width. Preserve fixed semantics under scaling or animation.
        if (candidate && style.stroke?.transformMode === 'fixed' &&
            ((/^(ML)+$/.test(path.commands) && style.stroke.lineCap === 'round' && style.stroke.lineJoin === 'round') ||
             isStaticCurveStroke(path.commands))) {
          const m = staticShapeMatrix(hierarchy,shape,changingAxes);
          if (m && Math.abs(Math.hypot(m[0],m[1])-1)<1e-6 && Math.abs(Math.hypot(m[2],m[3])-1)<1e-6 &&
              Math.abs(m[0]*m[2]+m[1]*m[3])<1e-6) delete style.stroke.transformMode;
        }
        if (candidate && style.feather?.inner && style.feather.space === 'world')
          style.feather = localInnerFeather(hierarchy, shape, style.feather, changingAxes);
        if (candidate) registerGradientTarget(paintTargets,shape,paint,ownedPaint,children,style,components.length);
        if (candidate && style.stroke) for(const effect of ownedPaint) {
          const effects=(entry,properties)=>paintTargets.set(entry.objectId,{owner:shape,index:components.length,kind:'stroke',effects:properties});
          if (effect.sourceName==='TrimPath' && style.modifiers)
            effects(effect,{start:'trim.start',end:'trim.end',offset:'trim.offset'});
          if (effect.sourceName==='DashPath' && style.stroke.dash) {
            effects(effect,{offset:'dashOffset'});
            childEntries(children,effect).filter(e=>e.sourceName==='Dash').forEach((d,i)=>effects(d,{length:'dash.'+i}));
          }
        }
        if(style.fill?.kind==='solid' || style.stroke && (!style.stroke.gradient || paint.stateStrokeWidth!==undefined))
          paintTargets.set(paint.objectId,{owner:shape,index:components.length,kind:style.fill?'fill':'stroke',color:style.stroke?.gradient?undefined:color?.objectId,
            defaultColor:style.fill?.color ?? style.stroke?.color,defaultWidth:paint.stateStrokeWidth!==undefined ? paint.fields.thickness : style.stroke?.width});
        components.push(...splitGradientPaint({
          type: 'org.haiyue.vector-shape@1',
          ...(scriptedPath ?? (fillPath!==path ? fillPath : strokePath)), ...style,
          ...(shape.animatedPose && {tolerance:0.02}),
          ...riveVectorBlendMode(shape.fields.blendModeValue),
        }));
      }
    }
    if (components.length > 0) output.set(shape.objectId, components);
  }
  for (const artboard of hierarchy.entries.filter(value => value.sourceName === 'Artboard')) {
    const paints = localPaints(artboard, hierarchy.entries, children);
    const width = positive(artboard.fields.width, 800); const height = positive(artboard.fields.height, 600);
    const components=[];
    for (const paint of paints) {
      const parts=childEntries(children,paint);
      const style=vectorPaint(paint,parts,children,artboard.sourceName,candidate);
      if (!style) continue;
      const color=parts.find(c=>c.sourceName==='SolidColor');
      if (candidate && color && style.fill?.kind==='solid') paintTargets.set(paint.objectId,{
        owner:artboard,index:components.length,kind:'fill',color:color.objectId,defaultColor:style.fill.color});
      components.push(...splitGradientPaint({type:'org.haiyue.vector-shape@1',commands:'MLLLZ',
        values:[0,0,width,0,width,height,0,height],...style}));
    }
    if (components.length > 0) output.set(artboard.objectId, components);
  }
  for (const layout of hierarchy.entries.filter(value => value.sourceName === 'LayoutComponent')) {
    const paints = localPaints(layout, hierarchy.entries, children);
    const width = positive(layout.fields.width, 1); const height = positive(layout.fields.height, 1);
    const layoutStyle = localEntry(hierarchy.entries, layout, layout.fields.styleId);
    const path = vectorPath({
      sourceName: 'Rectangle',
      fields: {
        x: width / 2, y: height / 2, width, height,
        cornerRadiusTL: layoutStyle?.fields.cornerRadiusTL,
        cornerRadiusTR: layoutStyle?.fields.cornerRadiusTR,
        cornerRadiusBR: layoutStyle?.fields.cornerRadiusBR,
        cornerRadiusBL: layoutStyle?.fields.cornerRadiusBL,
        linkCornerRadius: layoutStyle?.fields.linkCornerRadius,
      },
    }, []);
    const components = [];
    for (const paint of paints) {
      const childrenOfPaint=childEntries(children,paint);
      const color=childrenOfPaint.find(child=>child.sourceName==='SolidColor');
      const live=color && (color.animatedColor || boundColors.has(color.sourceObjectId));
      const style=vectorPaint(paint,childrenOfPaint,children,layout.sourceName,candidate,Boolean(live));
      if (!style || !path) continue;
      if (candidate) registerGradientTarget(paintTargets,layout,paint,childrenOfPaint,children,style,(output.get(layout.objectId)?.length??0)+components.length);
      if (live && (style.fill?.kind==='solid' || style.stroke && !style.stroke.gradient))
        paintTargets.set(paint.objectId,{owner:layout,index:(output.get(layout.objectId)?.length??0)+components.length,
          kind:style.fill?'fill':'stroke',color:color.objectId,defaultColor:style.fill?.color??style.stroke.color,defaultWidth:style.stroke?.width});
      components.push(...splitGradientPaint({type:'org.haiyue.vector-shape@1',...path,...style}));
    }
    if (foreground && path) {
      // A foreground drawable shares the layout's path, but owns a separate paint stack.
      for (const drawable of childEntries(children,layout).filter(n=>n.sourceName==='ForegroundLayoutDrawable')) {
        const layers=childEntries(children,drawable).filter(n=>n.sourceName==='Fill' || n.sourceName==='Stroke')
          .map(paint=>vectorPaint(paint,childEntries(children,paint),children,layout.sourceName,candidate)).filter(Boolean);
        if (layers.length) output.set(drawable.objectId,layers.map(style=>({type:'org.haiyue.vector-shape@1',...path,...style})));
      }
    }
    const divider = candidate && components.length === 1 && !layout.animatedPose && layoutDivider(layout.fields,components[0]);
    if (divider) components[0] = divider;
    // A centered miter stroke covers half its width on each side. Use
    // analytic AA for the outer and inner edges, merging identical paints.
    const fill = components[0]?.fill, stroke = components[1]?.stroke;
    // A fill-only layout has a fractional boundary too. Keep the authored
    // rectangle intact and let the existing screen-space coverage path resolve it.
    if (candidate && path?.commands === 'MLLLZ' && components.length === 1 &&
        (divider || fill?.kind === 'solid') && !components[0].stroke && !components[0].feather)
      layout.solidLayoutRect = true;
    if (candidate && path?.commands === 'MLLLZ' && paints.length === 2 && components.length === 2 &&
        fill?.kind === 'solid' && fill.color[3] === 1 && fill.opacity === 1 &&
        stroke?.lineJoin === 'miter' && !stroke.gradient && !stroke.transformMode && !stroke.dash && !stroke.widthTrack &&
        stroke.color[3] === 1 && stroke.width < Math.min(width, height) &&
        !components.some(component => component.feather)) {
      const livePaint = layout.animatedPose || paints.some(paint =>
        childEntries(children, paint).some(child => child.animatedColor || boundColors.has(child.sourceObjectId)));
      if (!livePaint && fill.color.every((value, index) => value === stroke.color[index])) {
        // Keep the original centerline for subpixel AA, even in a single draw.
        const d = stroke.width / 2;
        components[0] = {...components[0], values:[-d,-d,width+d,-d,width+d,height+d,-d,height+d]};
        layout.mergedStrokeWidth = stroke.width;
        components.pop();
      } else {
        // An inset over an opaque outer rectangle loses the fractional mixing
        // of the original fill with the backdrop under a hairline stroke.
        layout.layoutStrokeCoverage = true;
      }
      if (!livePaint) layout.solidLayoutRect = true;
    }
    if (candidate && ['MLLLZ','MLCLCLCLCZ'].includes(path?.commands) && components.some(c => c.feather) &&
        components.some(c => c.stroke?.width > 0 && !c.stroke.dash && !c.stroke.gradient))
      layout.layoutStrokeCoverage = true;
    if (candidate && layout.fields.clip && path?.commands.includes('C') && components.some(c => c.stroke))
      layout.layoutStrokeCoverage = true;
    if (components.length > 0) output.set(layout.objectId, [...(output.get(layout.objectId) ?? []), ...components]);
  }
  return output;
}

export function deformVectorPathThroughNSlice(hierarchy, shape, path) {
  if (!path) return null;
  let sliced = hierarchyParentEntry(hierarchy, shape);
  while (sliced && sliced.sourceName !== 'NSlicedNode') sliced = hierarchyParentEntry(hierarchy, sliced);
  if (!sliced) return path;

  const initialWidth = positive(sliced.fields.initialWidth, 0);
  const initialHeight = positive(sliced.fields.initialHeight, 0);
  if (!(initialWidth > 0 && initialHeight > 0)) return path;
  const width = finite(sliced.fields.width) ?? initialWidth;
  const height = finite(sliced.fields.height) ?? initialHeight;
  if (Math.abs(width - initialWidth) <= 1e-9 && Math.abs(height - initialHeight) <= 1e-9) return path;

  let shapeToSlice = [1, 0, 0, 1, 0, 0];
  let current = shape;
  while (current && current !== sliced) {
    shapeToSlice = multiplyAffine(riveLocalTransform(current.fields), shapeToSlice);
    current = hierarchyParentEntry(hierarchy, current);
  }
  if (current !== sliced) return path;
  const sliceToShape = invertAffine(shapeToSlice);
  if (!sliceToShape) return path;

  const axes = (hierarchy.entries ?? []).filter(entry => entry.scopeKey === sliced.scopeKey
    && entry.fields.parentId === sliced.componentIndex);
  const xStops = nSliceStops(axes.filter(entry => entry.sourceName === 'AxisX'), initialWidth);
  const yStops = nSliceStops(axes.filter(entry => entry.sourceName === 'AxisY'), initialHeight);
  const xScale = analyzeNSliceStops(xStops, initialWidth, Math.abs(width / initialWidth));
  const yScale = analyzeNSliceStops(yStops, initialHeight, Math.abs(height / initialHeight));
  // NSlicerHelpers deforms a temporary world path, then returns it to
  // the shape's local space. Preserve both rounding boundaries.
  const axesFixed=new Set();
  const world=staticFloatWorld(hierarchy,shape,axesFixed);
  const sliceWorld=staticFloatWorld(hierarchy,sliced,axesFixed);
  const inverse=world && invertFloatAffine(world);
  const sliceInverse=sliceWorld && invertFloatAffine(sliceWorld);
  if(inverse && sliceInverse) {
    const f=Math.fround, values=[];
    const axis=(stops,initial,target)=>{
      const uv=stops.map(v=>f(v/initial)), pixels=stops.map(f);
      let fixed=0;
      for(let i=1;i<uv.length;i+=2)fixed=f(fixed+f(uv[i]-uv[i-1]));
      fixed=f(initial*fixed);
      const size=Math.abs(target), scalable=f(initial-fixed);
      const scale=scalable?f(f(f(initial*f(size/initial))-fixed)/scalable):0;
      return value=>target?mapNSliceValue(pixels,scale,size,value,f)*Math.sign(target):0;
    };
    const mapX=axis(xStops,initialWidth,width),mapY=axis(yStops,initialHeight,height);
    for(let i=0;i<path.values.length;i+=2) {
      const p=mapFloatPoint(world,f(path.values[i]),f(path.values[i+1]));
      const [x,y]=mapFloatPoint(sliceInverse,...p);
      const q=mapFloatPoint(sliceWorld,mapX(x),mapY(y));
      values.push(...mapFloatPoint(inverse,...q));
    }
    if(values.every(Number.isFinite))return {...path,values};
  }
  const values = [];
  for (let index = 0; index < path.values.length; index += 2) {
    const local = transformAffinePoint(shapeToSlice, path.values[index], path.values[index + 1]);
    const deformed = [
      (width === 0 ? 0 : mapNSliceValue(xStops, xScale, Math.abs(width), local[0])) * Math.sign(width || 1),
      (height === 0 ? 0 : mapNSliceValue(yStops, yScale, Math.abs(height), local[1])) * Math.sign(height || 1),
    ];
    values.push(...transformAffinePoint(sliceToShape, deformed[0], deformed[1]));
  }
  return { ...path, values };
}

function hierarchyParentEntry(hierarchy, entry) {
  const parentId = hierarchy.parentNodeByObjectId?.get(entry.objectId);
  if (parentId !== undefined) return (hierarchy.entries ?? []).find(candidate => candidate.objectId === parentId);
  return localEntry(hierarchy.entries ?? [], entry, entry.fields.parentId);
}

function riveLocalTransform(fields) {
  const rotation = finite(fields.rotation) ?? 0;
  const scaleX = finite(fields.scaleX) ?? 1;
  const scaleY = finite(fields.scaleY) ?? 1;
  const [cosine,sine] = pathDirection(rotation);
  return [
    cosine * scaleX, sine * scaleX,
    -sine * scaleY, cosine * scaleY,
    finite(fields.x) ?? 0, finite(fields.y) ?? 0,
  ];
}

function invertAffine(matrix) {
  const determinant = matrix[0] * matrix[3] - matrix[1] * matrix[2];
  if (Math.abs(determinant) <= 1e-12) return null;
  const inverse = 1 / determinant;
  const a = matrix[3] * inverse; const b = -matrix[1] * inverse;
  const c = -matrix[2] * inverse; const d = matrix[0] * inverse;
  return [a, b, c, d, -(a * matrix[4] + c * matrix[5]), -(b * matrix[4] + d * matrix[5])];
}

function transformAffinePoint(matrix, x, y) {
  return [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]];
}

// Patch indices are row-major. A partial last tile crops its UV range
// instead of stretching the remaining pixels over a whole source patch.
export function sliceImageMesh(fields,width,height,entries) {
  const makeAxis=(axis,size,scale,origin)=>{
    const stops=nSliceStops(entries.filter(e=>e.sourceName==='Axis'+axis),size);
    if(stops.length>258)throw Error('Too many slice stops');
    const stretch=analyzeNSliceStops(stops,size,scale);
    const at=v=>(stops.length===2?v:Math.min(size,Math.max(0,mapNSliceValue(stops,stretch,size*scale,v)/scale)))-origin*size;
    return stops.slice(1).map((b,i)=>{
      const a=stops[i];
      return {start:at(a),end:at(b),tile:(b-a)/scale,u:a/size,v:b/size};
    });
  };
  const sx=Math.abs(fields.scaleX??1),sy=Math.abs(fields.scaleY??1);
  if(!sx || !sy || !Number.isFinite(sx+sy))return;
  const xs=makeAxis('X',width,sx,fields.originX??.5), ys=makeAxis('Y',height,sy,fields.originY??.5);
  const modes=new Map(entries.filter(e=>e.sourceName==='NSlicerTileMode').map(e=>[e.fields.patchIndex??0,e.fields.style??0]));
  const positions=[],uvs=[],indices=[];
  function* spans({start,end,tile,u,v},repeat) {
    if(!(end>start && tile>0))return;
    const step=repeat?tile:end-start, count=Math.ceil((end-start)/step);
    if(count>16384)throw Error('Slice repeat exceeds uint16 mesh budget');
    // SliceMesh::tileRepeat discards the entire patch below one local unit.
    if(repeat && tile<1)return;
    for(let i=0;i<count;i++) {
      const a=start+i*step,b=Math.min(end,a+step);
      if(b>a)yield [a,b,u,u+(v-u)*((b-a)/step)];
    }
  }
  for(const [j,y] of ys.entries())for(const [i,x] of xs.entries()){
    const mode=modes.get(j*xs.length+i)??0;
    if(mode===2 || !(x.end>x.start && y.end>y.start))continue;
    if(mode!==0 && mode!==1)throw Error('Unknown slice patch mode');
    for(const [t,b,v,w] of spans(y,mode===1))for(const [l,r,u,z] of spans(x,mode===1)){
      const n=positions.length/2;
      if(n+4>65536)throw Error('Slice repeat exceeds uint16 mesh budget');
      positions.push(l,t,r,t,r,b,l,b);uvs.push(u,v,z,v,z,w,u,w);
      indices.push(n,n+1,n+2,n,n+2,n+3);
    }
  }
  return {positions,uvs,indices};
}

function nSliceStops(axes, size) {
  return [0, ...axes.map(axis => {
    const offset = finite(axis.fields.offset) ?? 0;
    return Math.max(0, Math.min(size, axis.fields.normalized === true ? offset * size : offset));
  }), size].sort((left, right) => left - right);
}

function analyzeNSliceStops(stops, size, scale) {
  let fixedSize = 0;
  for (let index = 0; index < stops.length - 1; index += 2) fixedSize += stops[index + 1] - stops[index];
  const scalableSize = size - fixedSize;
  return scalableSize !== 0 ? (size * scale - fixedSize) / scalableSize : 0;
}

function mapNSliceValue(stops, scalableScale, destinationSize, value, round = Number) {
  if (value < stops[0] - 0.01) return value;
  if (value > stops[stops.length - 1] + 0.01) return round(round(value - stops[stops.length - 1]) + destinationSize);
  let result = 0;
  for (let index = 0; index < stops.length - 1; index++) {
    const found = value <= stops[index + 1];
    const span = found ? value - stops[index] : stops[index + 1] - stops[index];
    result = round(result + (index % 2 === 0 ? round(span) : round(scalableScale * round(span))));
    if (found) break;
  }
  return result;
}

export function compoundVectorPath(paths, filled = false) {
  if (paths.length === 0) return null;
  // HYA requires three anchors per filled contour. Bisect a lone segment by
  // de Casteljau so its silhouette, tangent and sampled morph stay identical.
  if (filled) paths = paths.map(path => {
    if (!/^M[LQC]Z?$/.test(path.commands)) return path;
    const left = [], right = [];
    let row = [];
    for (let i = 0; i < path.values.length; i += 2) row.push(path.values.slice(i,i+2));
    while (row.length) {
      left.push(row[0]); right.unshift(row.at(-1));
      row = row.slice(1).map(([x,y],i) => [(x+row[i][0])/2,(y+row[i][1])/2]);
    }
    return {commands:'M'+path.commands[1]+path.commands.slice(1), values:[...left,...right.slice(1)].flat()};
  });
  // A Rive Shape owns one or more paths and applies each ShapePaint to their
  // combined topology. Keeping them as one HYA path is essential for nonzero
  // winding: inner contours such as an alert icon's stem and dot then cut out
  // of the enclosing triangle instead of being painted over in the same color.
  return {
    commands: paths.map(path => path.commands).join(''),
    values: paths.flatMap(path => path.values),
  };
}

export function lowerLayoutBackdropEffects(hierarchy, vectorComponents, objects, visits, authoredFeather = false) {
  const output = new Map();
  for (const layout of hierarchy.entries.filter(value => value.sourceName === 'LayoutComponent')) {
    const components = vectorComponents.get(layout.objectId);
    if (!components || components.length < 3 || (authoredFeather && components[0]?.feather)) continue;
    const shadow = components[0]?.fill;
    const surface = components[1]?.fill;
    const outline = components.find(component => component.stroke);
    if (shadow?.kind !== 'solid' || surface?.kind !== 'solid' || !outline) continue;
    const [red, green, blue, alpha] = shadow.color;
    if (Math.max(red, green, blue) > 0.05 || !(alpha > 0 && alpha <= 0.25) || surface.color[3] < 0.95) continue;
    // Rive layout surfaces use a translucent backing paint for the elevated
    // sheet. Preserve that authored alpha as an executable shadow instead of
    // drawing it directly underneath an opaque fill where it cannot be seen.
    const fitted = fitElevatedSurfaceToNearbyLayout(hierarchy, layout, components.slice(1), objects, visits);
    vectorComponents.set(layout.objectId, fitted);
    output.set(layout.objectId, [{
      kind: 'drop-shadow', color: [red, green, blue, 1], opacity: alpha / 2,
      offset: [8, 8], blur: 8,
    }]);
  }
  return output;
}

function fitElevatedSurfaceToNearbyLayout(hierarchy, layout, components, objects, visits) {
  const rectangle = components.find(component => {
    const bounds = vectorComponentBounds(component);
    return bounds && Math.abs(bounds.left) < 1e-6 && Math.abs(bounds.top) < 1e-6;
  });
  if (!rectangle) return components;
  const rectangleBounds = vectorComponentBounds(rectangle);
  const width = rectangleBounds.right; const height = rectangleBounds.bottom;
  const byId = new Map(hierarchy.entries.map(entry => [entry.objectId, entry]));
  const candidates = []; let parentId = hierarchy.parentNodeByObjectId?.get(layout.objectId);
  for (let depth = 0; parentId && depth < 64; depth++) {
    const parent = byId.get(parentId);
    if (!parent) break;
    if (parent.sourceName === 'LayoutComponent' || parent.sourceName === 'Artboard') {
      const object = objects?.get(parent.sourceObjectId);
      const visit = visits?.get(parent.sourceObjectId);
      const authored = object && visit ? namedFields(object, visit) : null;
      candidates.push({
        width: finite(authored?.width) ?? parent.fields.width,
        height: finite(authored?.height) ?? parent.fields.height,
      });
    }
    parentId = hierarchy.parentNodeByObjectId.get(parentId);
  }
  const nearby = (value, field) => candidates
    .map(fields => finite(fields[field]))
    .filter(candidate => candidate !== undefined && Math.abs(candidate - value) <= 32)
    .sort((left, right) => Math.abs(left - value) - Math.abs(right - value))[0] ?? value;
  const style = localEntry(hierarchy.entries, layout, layout.fields.styleId);
  const paddingLeft = finite(style?.fields.paddingLeft) ?? 0;
  const paddingRight = finite(style?.fields.paddingRight) ?? 0;
  const content = style ? hierarchy.entries.find(entry => entry.scopeKey === style.scopeKey
    && entry.sourceName === 'LayoutComponent'
    && entry.fields.parentId === style.componentIndex) : null;
  const authoredInsetCorrection = Math.max(0, paddingLeft - (finite(content?.fields.x) ?? paddingLeft))
    + Math.max(0, paddingRight - (finite(content?.fields.x) ?? paddingRight));
  const authoredFeather = hierarchy.entries
    .filter(entry => entry.scopeKey === layout.scopeKey && entry.sourceName === 'Feather')
    .reduce((maximum, entry) => Math.max(maximum, finite(entry.fields.strength) ?? 0), 0);
  const fittedWidth = width + paddingLeft + paddingRight + Math.max(authoredInsetCorrection, authoredFeather);
  const fittedHeight = nearby(height, 'height');
  if (fittedWidth === width && fittedHeight === height) return components;
  return components.map(component => {
    const bounds = vectorComponentBounds(component);
    if (!bounds || Math.abs(bounds.left) > 1e-6 || Math.abs(bounds.top) > 1e-6
      || Math.abs(bounds.right - width) > 1e-6 || Math.abs(bounds.bottom - height) > 1e-6) return component;
    const scaleX = width > 0 ? fittedWidth / width : 1;
    const scaleY = height > 0 ? fittedHeight / height : 1;
    return { ...component, values: component.values.map((value, index) => value * (index % 2 === 0 ? scaleX : scaleY)) };
  });
}

function vectorComponentBounds(component) {
  if (typeof component?.commands !== 'string' || !Array.isArray(component.values)
    || component.values.length < 8 || component.values.length % 2 !== 0) return null;
  const xs = []; const ys = [];
  for (let index = 0; index < component.values.length; index += 2) {
    if (!Number.isFinite(component.values[index]) || !Number.isFinite(component.values[index + 1])) return null;
    xs.push(component.values[index]); ys.push(component.values[index + 1]);
  }
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

export function compileImageClipMasks(hierarchy, candidate = false, hasVisual) {
  const nodes = [];
  const movable = new Set(candidate ? hierarchy.liveLists?.flatMap(list=>list.roots) : []);
  const compositeByTarget = new Map();
  const children = new Map();
  for (const entry of hierarchy.entries) {
    const key = componentScopeKey(entry.scopeKey, entry.fields.parentId);
    const values = children.get(key) ?? []; values.push(entry); children.set(key, values);
  }
  // ClippingShape can target a raster, an individual vector shape, or a
  // container node whose descendants inherit the clip. Visiting every entry
  // with authored clip children preserves all three forms.
  for (const target of hierarchy.entries) {
    if (target.nodeEligible === false) continue;
    const clips = childEntries(children, target).filter(value => value.sourceName === 'ClippingShape');
    const layers = [];
    if (target.clipListRow || (target.sourceName === 'LayoutComponent' && target.fields.clip === true)) {
      const width = positive(target.fields.width, 0); const height = positive(target.fields.height, 0);
      const style = localEntry(hierarchy.entries, target, target.fields.styleId);
      const path = width > 0 && height > 0 ? vectorPath({
        sourceName: 'Rectangle',
        fields: {
          x: width / 2, y: height / 2, width, height,
          cornerRadiusTL: style?.fields.cornerRadiusTL,
          cornerRadiusTR: style?.fields.cornerRadiusTR,
          cornerRadiusBR: style?.fields.cornerRadiusBR,
          cornerRadiusBL: style?.fields.cornerRadiusBL,
          linkCornerRadius: style?.fields.linkCornerRadius,
        },
      }, []) : null;
      if (path) {
        const id = `${target.objectId}::rive-layout-clip-mask`;
        const transform = compact({
          position: localPosition(target.fields),
          rotation: finite(target.fields.rotation),
          scale: pair(target.fields.scaleX ?? 1, target.fields.scaleY ?? 1),
        });
        nodes.push(compact({
          id,
          parent: hierarchy.parentNodeByObjectId.get(target.objectId),
          transform: Object.keys(transform).length > 0 ? transform : undefined,
          components: [{
            type: 'org.haiyue.vector-shape@1', ...path,
            fill: { kind: 'solid', color: [1, 1, 1, 1], opacity: 1 }, fillRule: 'nonzero',
          }],
          extensions: { riveGeneratedLayoutClipMask: true,
            ...(movable.has(target.objectId) && {flowClipOwner:target.objectId}),
            ...(candidate && path.commands.includes('C') && {outlineCoverage:true,compositeCoverage:true}) },
        }));
        layers.push({ kind: 'mask', source: id, mode: 'alpha', operation: 'intersect' });
      }
    }
    for (const clip of clips) {
      if (candidate && clip.fields.isVisible === false) continue;
      const shape = localEntry(hierarchy.entries, clip, clip.fields.sourceId);
      if (!shape || (shape.sourceName !== 'Shape' && !(candidate && shape.sourceName === 'Node'))) continue;
      const path = candidate ? subtreeClipPath(children,shape,clip.fields.fillRule===2) :
        compoundVectorPath(shapeContours(children,shape).map(contour => contourPath(children,contour)).filter(Boolean), true);
      if (!path) continue;
      const id = `${target.objectId}::rive-clip-mask-${String(clip.componentIndex).padStart(4, '0')}`;
      // A static clipping shape supplies its path even when its own paint is transparent.
      const inheritShape = shape.animatedPose || (candidate && (shape.fields.opacity ?? 1)===1);
      const transform = compact({
        position: localPosition(shape.fields),
        rotation: finite(shape.fields.rotation),
        scale: pair(shape.fields.scaleX ?? 1, shape.fields.scaleY ?? 1),
      });
      nodes.push(compact({
        id,
        parent: inheritShape ? shape.objectId : hierarchy.parentNodeByObjectId.get(shape.objectId),
        transform: !inheritShape && Object.keys(transform).length > 0 ? transform : undefined,
        components: [{
          type: 'org.haiyue.vector-shape@1', ...path,
          ...(shape.animatedPose && {tolerance:0.02}),
          fill: { kind: 'solid', color: [1, 1, 1, 1], opacity: 1 }, fillRule: candidate && clip.fields.fillRule === 1 ? 'evenodd' : 'nonzero',
        }],
        extensions: { riveGeneratedClipMask: true, ...((shape.animatedPose || candidate && target.sourceName === 'Image') && {outlineCoverage:true,compositeCoverage:true}) },
      }));
      if(candidate)(hierarchy.clipSources??=[]).push({shape,component:nodes.at(-1).components[0],clockwise:clip.fields.fillRule===2});
      layers.push({ kind: 'mask', source: id, mode: 'alpha', operation: 'intersect' });
    }
    if (layers.length === 1) compositeByTarget.set(target.objectId, layers[0]);
    else if (layers.length > 1) compositeByTarget.set(target.objectId, { layers });
  }
  const directComposites = new Map(compositeByTarget);
  const containers = new Set(hierarchy.parentNodeByObjectId.values());
  for (const target of hierarchy.entries) {
    if (target.nodeEligible === false) continue;
    const targetId = target.objectId;
    const direct = directComposites.get(targetId);
    // A terminal property node (paint, path vertex, constraint, etc.) has
    // no draw or descendants to clip. Do not replicate the full mask stack
    // onto each such record inside repeated artboard instances.
    if (candidate && hasVisual && !direct && !containers.has(targetId) &&
        !hasVisual(targetId) && !target.imageVariants) continue;
    const inherited = [];
    let parentId = hierarchy.parentNodeByObjectId.get(targetId);
    for (let depth = 0; parentId && depth < 128; depth++) {
      const parent = directComposites.get(parentId);
      if (parent) inherited.unshift(...('layers' in parent ? parent.layers : [parent]));
      parentId = hierarchy.parentNodeByObjectId.get(parentId);
    }
    if (inherited.length > 0) {
      const own = direct ? ('layers' in direct ? direct.layers : [direct]) : [];
      const layers = [...inherited, ...own];
      compositeByTarget.set(targetId, layers.length === 1 ? layers[0] : { layers });
    }
  }
  // A generated mask can itself be masked. Factor an intersection prefix
  // using its last contour as the carrier in that contour's own coordinates.
  const byId = new Map(nodes.map(node => [node.id,node]));
  const prefixes = new Map(), replaced = new Set(), referenced = new Set();
  for (const [target, composite] of compositeByTarget) {
    let layers = composite.layers ?? [composite];
    while (layers.length > 8) {
      const prefix = layers.slice(0,8), carrier = prefix.at(-1).source;
      const key = JSON.stringify(prefix.map(layer => layer.source));
      let id = prefixes.get(key);
      if (!id) {
        id = carrier + '::intersection-' + prefixes.size;
        const node = {...byId.get(carrier),id,composite:{layers:prefix.slice(0,-1)}};
        nodes.push(node); byId.set(id,node); prefixes.set(key,id);
        for (const layer of node.composite.layers) referenced.add(layer.source);
      }
      replaced.add(carrier);
      layers = [{...prefix.at(-1),source:id},...layers.slice(8)];
    }
    if (composite.layers && layers !== composite.layers) compositeByTarget.set(target,{layers});
    for (const layer of layers) referenced.add(layer.source);
  }
  return { nodes:nodes.filter(node => !replaced.has(node.id) || referenced.has(node.id)), compositeByTarget };
}

export function localPaints(entry, entries, children) {
  const style = localEntry(entries, entry, entry.fields.styleId);
  // ShapePaintContainer::addPaint appends paints and LayoutComponent::drawProxy
  // consumes that vector in the same order. HYA consumes components in painter
  // order too, so layout and artboard paints preserve their source order.
  return [
    ...childEntries(children, entry),
    ...(style ? childEntries(children, style) : []),
  ].filter(value => value.scopeKey === entry.scopeKey && (value.sourceName === 'Fill' || value.sourceName === 'Stroke'));
}

const VECTOR_GEOMETRY_TYPES = new Set(['Rectangle','Ellipse','Triangle','Polygon','Star','PointsPath','ListPath']);

// A Rive clip collects the contours of every Shape below its source, including
// shapes parented to another shape's path. Paint order does not delimit the clip.
function subtreeClipPath(children, source, clockwise=false) {
  const paths = [], seen = new Set();
  const pending = [{entry:source,parents:[]}];
  while (pending.length) {
    const {entry,parents}=pending.pop();
    if (seen.has(entry)) continue;
    seen.add(entry);
    if (entry.sourceName==='Shape') for (const contour of shapeContours(children,entry)) {
      let path=contourPath(children,contour,clockwise && reverseForClockwiseFill(contour.geometry.fields));
      if (!path) continue;
      for (const {fields} of parents) path=transformVectorPath(path,fields.x??0,fields.y??0,
        fields.rotation??0,fields.scaleX??1,fields.scaleY??1);
      paths.push(path);
    }
    for (const child of childEntries(children,entry).slice().reverse()) {
      if (child.sourceName==='Shape' || child.sourceName==='Node' || VECTOR_GEOMETRY_TYPES.has(child.sourceName))
        pending.push({entry:child,parents:[child,...parents]});
    }
  }
  return compoundVectorPath(paths, true);
}

// A path can itself be the parent transform of another path on the same shape.
// Preserve each authored contour and compose its transforms from the inside out.
function shapeContours(children, shape) {
  const contours = [];
  const pending = [{owner:shape, parents:[]}];
  const visited = new Set([shape]);
  while (pending.length) {
    const {owner,parents} = pending.pop();
    for (const geometry of childEntries(children,owner)) {
      if (!VECTOR_GEOMETRY_TYPES.has(geometry.sourceName) || visited.has(geometry)) continue;
      visited.add(geometry);
      contours.push({geometry,parents});
      pending.push({owner:geometry,parents:[geometry,...parents]});
    }
  }
  return contours.sort((a,b) => a.geometry.componentIndex-b.geometry.componentIndex);
}

function contourPath(children, {geometry,parents,relative}, reverse=false) {
  let path = vectorPath(geometry,childEntries(children,geometry),reverse,relative);
  if (!path) return null;
  for (const {fields} of parents) {
    path = transformVectorPath(path,fields.x ?? 0,fields.y ?? 0,fields.rotation ?? 0,
      fields.scaleX ?? 1,fields.scaleY ?? 1);
  }
  return path;
}

function reverseForClockwiseFill(fields) {
  const reflected = (fields.scaleX ?? 1) * (fields.scaleY ?? 1) < 0;
  const counterClockwise = Boolean(fields.pathFlags & 2) !== reflected;
  return counterClockwise !== Boolean(fields.isHole);
}

export function vectorPath(entry, owned, reverse = false, relative) {
  const f = entry.fields;
  const x = finite(f.x) ?? 0; const y = finite(f.y) ?? 0;
  const width = Math.max(0, finite(f.width) ?? 0); const height = Math.max(0, finite(f.height) ?? 0);
  const offsetX = (0.5 - (finite(f.originX) ?? 0.5)) * width;
  const offsetY = (0.5 - (finite(f.originY) ?? 0.5)) * height;
  const applyTransform = path => transformVectorPath(path, x, y, finite(f.rotation) ?? 0,
    finite(f.scaleX) ?? 1, finite(f.scaleY) ?? 1, offsetX, offsetY);
  if (entry.sourceName === 'Rectangle') {
    const left = -width / 2; const top = -height / 2; const right = left + width; const bottom = top + height;
    const linked = f.linkCornerRadius !== false;
    const topLeft = rectangleCorner(f.cornerRadiusTL, 0, width, height);
    const topRight = rectangleCorner(f.cornerRadiusTR, linked ? topLeft : 0, width, height);
    const bottomRight = rectangleCorner(f.cornerRadiusBR, linked ? topLeft : 0, width, height);
    const bottomLeft = rectangleCorner(f.cornerRadiusBL, linked ? topLeft : 0, width, height);
    if (topLeft + topRight + bottomRight + bottomLeft === 0) {
      return applyTransform({ commands: 'MLLLZ', values: [left, top, right, top, right, bottom, left, bottom] });
    }
    const k = 0.5522847498307936;
    return applyTransform({
      commands: 'MLCLCLCLCZ',
      values: [
        left + topLeft, top,
        right - topRight, top,
        right - topRight + topRight * k, top, right, top + topRight - topRight * k, right, top + topRight,
        right, bottom - bottomRight,
        right, bottom - bottomRight + bottomRight * k, right - bottomRight + bottomRight * k, bottom, right - bottomRight, bottom,
        left + bottomLeft, bottom,
        left + bottomLeft - bottomLeft * k, bottom, left, bottom - bottomLeft + bottomLeft * k, left, bottom - bottomLeft,
        left, top + topLeft,
        left, top + topLeft - topLeft * k, left + topLeft - topLeft * k, top, left + topLeft, top,
      ],
    });
  }
  if (entry.sourceName === 'Ellipse') {
    const rx = width / 2; const ry = height / 2; const k = 0.5522847498307936;
    return applyTransform({ commands: 'MCCCCZ', values: [rx, 0, rx, k * ry, k * rx, ry, 0, ry, -k * rx, ry, -rx, k * ry, -rx, 0, -rx, -k * ry, -k * rx, -ry, 0, -ry, k * rx, -ry, rx, -k * ry, rx, 0] });
  }
  if (entry.sourceName === 'Triangle') {
    return applyTransform({ commands: 'MLLZ', values: [0, -height / 2, width / 2, height / 2, -width / 2, height / 2] });
  }
  if (entry.sourceName === 'Polygon' || entry.sourceName === 'Star') {
    const points = Math.max(3, Math.min(256, Math.floor(f.points ?? 5))); const values = [];
    const inner = entry.sourceName === 'Star' ? Math.max(0, Math.min(1, finite(f.innerRadius) ?? 0.5)) : 1;
    const count = entry.sourceName === 'Star' ? points * 2 : points;
    for (let index = 0; index < count; index++) {
      const angle = -Math.PI / 2 + index * Math.PI * 2 / count;
      const radialScale = (index % 2 === 1 ? inner : 1) / 2;
      const [cosine,sine]=pathDirection(angle);
      values.push(cosine * width * radialScale, sine * height * radialScale);
    }
    return applyTransform({ commands: `M${'L'.repeat(count - 1)}Z`, values });
  }
  const vertices = owned.filter(value => /Vertex$/u.test(value.sourceName));
  if (vertices.length < 2) return null;
  // PointsCommonPathBase defaults to open. Closing an absent field adds
  // a spurious stroke across the last and first anchors.
  const path=vertexPath(vertices, f.isClosed === true, reverse);
  if (!relative) return applyTransform(path);
  const values=[];
  const round=Math.fround, [a,b,c,d,tx,ty]=relative;
  for (let i=0;i<path.values.length;i+=2) {
    const u=round(path.values[i]), v=round(path.values[i+1]);
    values.push(round(round(a*u)+round(round(c*v)+tx)),round(round(d*v)+round(round(b*u)+ty)));
  }
  return {...path,values};
}

// ECMAScript permits host-specific approximations for trig functions. A
// one-ulp difference in a control point changes the signed archive bytes.
// Reduce to [-pi/4,pi/4] before evaluating both series with IEEE operations.
function pathDirection(angle) {
  if (!angle) return [1,angle];
  let q=Math.round(angle/(Math.PI/2)), x;
  if (Math.abs(angle)<1e6) {
    // Split pi/2 so the high product is exact throughout this range.
    x=(angle-q*1.5707963267341256)-q*6.077100506506192e-11;
  } else {
    // Even the largest finite float32 rotation fits with > 80 guard bits.
    const halfPi=0x1921fb54442d18469898cc51701b839a252049c1114cf98e804177d4cn;
    const fixed=BigInt(angle*2**224);
    const turns=(fixed+(fixed<0n?-halfPi:halfPi)/2n)/halfPi;
    x=Number(fixed-turns*halfPi)/2**224;
    q=Number(turns&3n);
  }
  const z=-x*x;
  let s=1,c=1;
  for(let n=18;n>=2;n-=2) {
    s=1+z*s/(n*(n+1));
    c=1+z*c/(n*(n-1));
  }
  s*=x;
  switch(q&3) {
    case 0:return [c,s];
    case 1:return [-s,c];
    case 2:return [-c,-s];
    default:return [s,-c];
  }
}

function transformVectorPath(path, x, y, rotation, scaleX, scaleY, offsetX = 0, offsetY = 0) {
  const [cosine,sine] = pathDirection(rotation);
  const a = cosine * scaleX; const b = sine * scaleX; const c = -sine * scaleY; const d = cosine * scaleY;
  const values = [];
  for (let index = 0; index < path.values.length; index += 2) {
    const px = path.values[index] + offsetX; const py = path.values[index + 1] + offsetY;
    values.push(a * px + c * py + x, b * px + d * py + y);
  }
  return { ...path, values };
}

function rectangleCorner(value, fallback, width, height) {
  return Math.min(width / 2, height / 2, Math.max(0, finite(value) ?? fallback));
}

function roundedAnchor(points,i,radius) {
  const point=points[i], n=points.length;
  const prev=points[(i+n-1)%n], next=points[(i+1)%n];
  const [px,py]=prev.out??[prev.x,prev.y], [nx,ny]=next.in??[next.x,next.y];
  const a=Math.hypot(px-point.x,py-point.y),b=Math.hypot(nx-point.x,ny-point.y);
  const r=Math.min(Math.abs(radius),a/2,b/2);
  if (!r) return [point];
  const ax=(px-point.x)/a,ay=(py-point.y)/a,bx=(nx-point.x)/b,by=(ny-point.y)/b;
  // Rive Path measures the radius along the two incident edges and uses
  // a different tangent length on either side of a right angle.
  const cross=ax*by-ay*bx,dot=ax*bx+ay*by;
  // For unit edge vectors, tan(angle/4) = |a-b| / (2 + |a+b|).
  const quarter=Math.sqrt((ax-bx)**2+(ay-by)**2)/(2+Math.sqrt((ax+bx)**2+(ay+by)**2));
  const d=r*Math.min(1,4/3*quarter*(dot>0?1+dot:2-Math.abs(cross)));
  // A rounded anchor and its controls are stored in the local float path
  // before the path transform. Build each from the anchor independently.
  // Rounding only the final transformed numbers can flip a near-axis normal.
  if (radius>0) {
    const f=Math.fround;
    const along=(x,y,k)=>[f(f(point.x)+f(f(x)*k)),f(f(point.y)+f(f(y)*k))];
    const [x,y]=along(ax,ay,f(r)), [u,v]=along(bx,by,f(r));
    const reach=f(f(r)-f(d));
    return [{x,y,out:along(ax,ay,reach)}, {x:u,y:v,in:along(bx,by,reach)}];
  }
  const enter={x:point.x+r*ax,y:point.y+r*ay};
  const leave={x:point.x+r*bx,y:point.y+r*by};
  const handle=(p,x,y,s)=>[p.x-d*(s*y-dot*x),p.y+d*(dot*y+s*x)];
  enter.out=handle(enter,ax,ay,cross);
  leave.in=handle(leave,bx,by,-cross);
  return [enter,leave];
}

export function vertexPath(vertices, closed, reverse = false) {
  const anchors=vertices.map(vertexHandles);
  let points=anchors.flatMap((point,i)=>{
    const vertex=vertices[i];
    const r=vertex.sourceName==='StraightVertex' && finite(vertex.fields.radius);
    return r && (closed || (i>0 && i+1<anchors.length)) ? roundedAnchor(anchors,i,r) : [point];
  });
  const values = [points[0].x, points[0].y];
  let commands = 'M';
  if (reverse && closed) {
    points = [points[0], ...points.slice(1).reverse()].map(p=>({...p,in:p.out,out:p.in}));
  }
  const segmentCount = closed ? points.length : points.length - 1;
  for (let index = 0; index < segmentCount; index++) {
    const left = points[index];
    const right = points[(index + 1) % points.length];
    if (left.out || right.in) {
      const controlLeft = left.out ?? [left.x, left.y];
      const controlRight = right.in ?? [right.x, right.y];
      commands += 'C';
      values.push(controlLeft[0], controlLeft[1], controlRight[0], controlRight[1], right.x, right.y);
    } else {
      commands += 'L';
      values.push(right.x, right.y);
    }
  }
  if (closed) commands += 'Z';
  return { commands, values };
}

function vertexHandles(vertex) {
  const fields = vertex.fields;
  const x = finite(fields.x) ?? 0; const y = finite(fields.y) ?? 0;
  if (vertex.sourceName === 'StraightVertex') return { x, y, in: null, out: null };
  if (vertex.sourceName === 'CubicDetachedVertex') return {
    x, y,
    in: handle(x, y, finite(fields.inRotation) ?? Math.PI, finite(fields.inDistance) ?? 0),
    out: handle(x, y, finite(fields.outRotation) ?? 0, finite(fields.outDistance) ?? 0),
  };
  const rotation = finite(fields.rotation) ?? 0;
  const inDistance = finite(fields.inDistance) ?? finite(fields.distance) ?? 0;
  const outDistance = finite(fields.outDistance) ?? finite(fields.distance) ?? 0;
  return {
    x, y,
    in: handle(x, y, rotation + Math.PI, inDistance),
    out: handle(x, y, rotation, outDistance),
  };
}

function handle(x, y, rotation, distance) {
  if (!(distance > 0)) return null;
  const [cosine,sine]=pathDirection(rotation);
  return [x + cosine * distance, y + sine * distance];
}

function staticLineSegments(path,style) {
  const [x,y,endX,endY]=path.values;
  const dx=endX-x,dy=endY-y,length=Math.hypot(dx,dy);
  if (!length) return;
  const values=[];
  function segment(a,b) {
    if (!(b>a)) return;
    // ContourMeasure blends the two endpoints in single precision. Rewriting
    // this as start+t*delta can move a butt cap across the half-alpha boundary.
    const f=Math.fround;
    const at=(start,end,t)=>f(f(start*f(1-f(t)))+f(end*f(t)));
    values.push(at(x,endX,a),at(y,endY,a),at(x,endX,b),at(y,endY,b));
  }
  const trim=style.modifiers?.[0];
  if (trim) {
    const span=trim.end-trim.start;
    const origin=(trim.start+trim.offset)%1, start=origin<0?origin+1:origin;
    segment(start,Math.min(start+span,1));
    segment(0,start+span-1);
  } else {
    const dash=style.stroke.dash;
    for (let i=0,d=0;d<length;i++) {
      if (i>=4096) return;
      const end=Math.min(length,d+dash[i%dash.length]);
      if (!(i%2)) segment(d/length,end/length);
      d=end;
    }
  }
  return {commands:'ML'.repeat(values.length/4),values};
}

// The signed path callback copies each verb and exchanges only the two cubic handles.
function swapCubicHandles(path) {
  const counts={M:2,L:2,Q:4,C:6,Z:0}, values=path.values.slice();
  let offset=0;
  for (const command of path.commands) {
    const count=counts[command];
    if (count===undefined || offset+count>values.length) return;
    if (command==='C') {
      values[offset]=path.values[offset+2];values[offset+1]=path.values[offset+3];
      values[offset+2]=path.values[offset];values[offset+3]=path.values[offset+1];
    }
    offset+=count;
  }
  if (offset===values.length) return {...path,values};
}

export function staticStrokeEffect(owned,children) {
  const effects = owned.filter(item=>['DashPath','TrimPath','TargetEffect','GroupEffect','ScriptedPathEffect'].includes(item.sourceName));
  if (effects.length===2 && effects[0].sourceName==='TrimPath' && effects[1].sourceName==='DashPath') {
    const trim=staticStrokeEffect([effects[0]],children), dash=staticStrokeEffect([effects[1]],children);
    return trim && dash ? {...trim,...dash} : undefined;
  }
  if (effects.length!==1) return;
  const effect=effects[0], fields=effect.fields;
  if(effect.scriptedDash && !effect.liveFields) {
    const inputs=childEntries(children,effect);
    if(inputs.length!==3 || inputs.some(i=>i.sourceName!=='ScriptInputNumber' || i.liveFields)) return;
    const parameters=new Map(inputs.map(i=>[i.fields.name,i.fields.propertyValue??0]));
    const dash=parameters.get('dashLength'),gap=parameters.get('gapLength');
    if(parameters.get('offset')===0 && [dash,gap].every(n=>Number.isFinite(n) && n>=1)) {
      effect.scriptedDashApplied=true;
      return {dash:[dash,gap]};
    }
    return;
  }
  if (effect.sourceName==='TrimPath') {
    const start=fields.start??0,end=fields.end??0,offset=fields.offset??0;
    if (![1,2].includes(fields.modeValue) || ![start,end].every(v=>v>=0 && v<=1) || !Number.isFinite(offset)) return;
    return {modifiers:[{kind:'trim-path',start:Math.min(start,end),end:Math.max(start,end),offset,
      mode:fields.modeValue===1?'simultaneous':'individual'}]};
  }
  if (effect.sourceName==='DashPath' && Number.isFinite(fields.offset??0)) {
    const entries=childEntries(children,effect).filter(item=>item.sourceName==='Dash');
    if (entries.length && entries.length<=32 && entries.every(item=>!item.fields.lengthIsPercentage && item.fields.length>1e-6))
      return {dash:entries.map(item=>item.fields.length),...(fields.offset && {dashOffset:fields.offset})};
  }
}

// Keep every stop in the original coordinate system. Duplicate boundary
// offsets turn each piece transparent outside its interval. Only one piece
// contributes color at a given position, including on the shared boundary.
// A stop belongs to a specific paint. Its SDK index follows the stable
// position sort in paintSource, not its component index in the artboard.
function registerGradientTarget(targets,owner,paint,owned,children,style,index) {
  const gradient=style.stroke?.gradient??style.fill;
  if (!gradient?.stops || gradient.stops.length>40) return;
  const node=owned.find(n=>['LinearGradient','RadialGradient'].includes(n.sourceName));
  if (!node) return;
  const target={owner,index,kind:style.stroke?'stroke':'fill'};
  targets.set(node.objectId,target);
  const stops=childEntries(children,node).filter(n=>n.sourceName==='GradientStop')
    .sort((a,b)=>clamp01(a.fields.position??0)-clamp01(b.fields.position??0));
  if (stops.length>=2) stops.forEach((stop,slot)=>targets.set(stop.objectId,
    {...target,slot,opacity:node.fields.opacity??1}));
  function clamp01(n) {return Math.min(1,Math.max(0,n));}
}

export function splitGradientPaint(component) {
  const gradient = component.stroke?.gradient ?? component.fill;
  if (!gradient?.stops || gradient.stops.length <= 40) return [component];
  const stops = [];
  for (let i = 0; i < gradient.stops.length; i += 5) stops.push(gradient.stops.slice(i,i+5));
  const transparent = stop => [...stop.slice(0,4),0];
  const pieces = [];
  for (let start = 0; start < stops.length-1;) {
    const end = Math.min(start+5,stops.length-1);
    const band = stops.slice(start,end+1);
    if (start > 0) band.unshift(transparent(stops[start]));
    if (end < stops.length-1) band.push(transparent(stops[end]));
    const paint = {...gradient,stops:band.flat()};
    pieces.push(component.stroke ? {...component,stroke:{...component.stroke,gradient:paint}} : {...component,fill:paint});
    start = end;
  }
  return pieces;
}

export function vectorPaint(entry, owned, children, ownerSourceName = 'Shape', candidate = false, boundColor = false) {
  if (entry.fields.isVisible === false) return null;
  if (entry.sourceName === 'Stroke' && (finite(entry.fields.thickness) ?? 1) <= 0) return null;
  const sourceEntry = owned.find(value => ['SolidColor', 'LinearGradient', 'RadialGradient'].includes(value.sourceName));
  const source = paintSource(sourceEntry, sourceEntry ? childEntries(children, sourceEntry) : [], candidate);
  if (source.kind === 'solid' && source.color[3] <= 0 && !boundColor) return null;
  const authoredFeather = owned.find(value => value.sourceName === 'Feather');
  const feather = authoredFeather ? vectorFeather(authoredFeather, entry.sourceName === 'Fill',candidate) : undefined;
  if (entry.sourceName === 'Fill') {
    // RiveRenderer skips feathered fills unless the authored rule is clockwise.
    // Strokes, zero-strength feathers and the other paints on this shape are independent.
    if (candidate && feather && entry.fields.fillRule !== 2) return null;
    return {
      fill: { ...source, opacity: 1 },
      fillRule: entry.fields.fillRule === 1 ? 'evenodd' : 'nonzero',
      ...(feather ? { feather } : {}),
    };
  }
  const effect = candidate && staticStrokeEffect(owned,children);
  return {
    ...(effect?.modifiers && {modifiers:effect.modifiers}),
    stroke: {
      ...(effect?.dash && {dash:effect.dash}),
      ...(effect?.dashOffset && {dashOffset:effect.dashOffset}),
      color: source.kind === 'solid' ? source.color : [1, 1, 1, 1],
      ...(source.kind === 'solid' ? {} : { gradient: source }),
      width: finite(entry.fields.thickness) ?? 1,
      lineCap: ['butt', 'round', 'square'][entry.fields.cap ?? 0] ?? 'butt',
      lineJoin: ['miter', 'round', 'bevel'][entry.fields.join ?? 0] ?? 'miter',
      miterLimit: 4,
      ...(entry.fields.transformAffectsStroke === false ? { transformMode: 'fixed' } : {}),
    },
    ...(feather ? { feather } : {}),
  };
}

// Rive builds the displaced inverse in the source artboard, before the
// template is fitted into its host. Only the offset is a direction vector;
// the Gaussian radii remain in shape space. Never bake a live transform.
// PathComposer resolves rigid paths in shape space using two float matrices.
// Keep the intermediate world coordinates. Cancelling the two transforms
// algebraically changes signed edge normals for almost horizontal segments.
function mapFloatPoint(m,x,y) {
  const f=Math.fround;
  return [f(f(f(m[0]*x)+f(m[2]*y))+m[4]),f(f(f(m[1]*x)+f(m[3]*y))+m[5])];
}
function multiplyFloatAffine(m,n) {
  const linear=[...m.slice(0,4),0,0];
  return [...mapFloatPoint(linear,n[0],n[1]),...mapFloatPoint(linear,n[2],n[3]),...mapFloatPoint(m,n[4],n[5])];
}
function staticFloatWorld(hierarchy,shape,changingAxes) {
  const f=Math.fround, seen=new Set(), chain=[];
  for(let node=shape;node && node.scopeKey===shape.scopeKey && node.sourceName!=='Artboard';
      node=hierarchyParentEntry(hierarchy,node)){
    if(seen.has(node)||node.animatedPose||changingAxes.has(node.objectId))return;
    seen.add(node);
    chain.push(riveLocalTransform(node.fields).map(f));
  }
  return chain.reverse().reduce(multiplyFloatAffine,[1,0,0,1,0,0]);
}
function invertFloatAffine(world) {
  const f=Math.fround;
  const [a,b,c,d,x,y]=world;
  const det=f(f(a*d)-f(b*c));
  if(!Number.isFinite(det)||Math.abs(det)<=1e-12)return;
  const inv=f(1/det);
  const inverse=[d,-b,-c,a,f(f(c*y)-f(d*x)),f(f(b*x)-f(a*y))].map(v=>f(v*inv));
  if(inverse.every(Number.isFinite))return inverse;
}
function staticPathSpace(hierarchy,shape,changingAxes) {
  const world=staticFloatWorld(hierarchy,shape,changingAxes);
  const inverse=world && invertFloatAffine(world);
  if(!inverse)return;
  return fields=>{
    const local=riveLocalTransform(fields).map(Math.fround);
    const result=multiplyFloatAffine(inverse,multiplyFloatAffine(world,local));
    if(result.every((v,i)=>Number.isFinite(v)&&Math.abs(v-local[i])<=1e-4))return result;
  };
}

function staticShapeMatrix(hierarchy, shape, changingAxes) {
  let matrix = [1,0,0,1,0,0];
  const seen = new Set();
  for (let node = shape; node && node.scopeKey === shape.scopeKey && node.sourceName !== 'Artboard';
       node = hierarchyParentEntry(hierarchy, node)) {
    if (node.animatedPose || changingAxes.has(node.objectId) || seen.has(node)) return;
    seen.add(node);
    matrix = multiplyAffine(riveLocalTransform(node.fields), matrix);
  }
  return matrix;
}

function localInnerFeather(hierarchy, shape, feather, changingAxes) {
  const matrix = staticShapeMatrix(hierarchy,shape,changingAxes);
  if (!matrix) return feather;
  const inverse = invertAffine(matrix);
  const [x,y] = feather.offset;
  // Rive uses invertOrIdentity for singular shape transforms.
  const offset = inverse ? [inverse[0]*x + inverse[2]*y, inverse[1]*x + inverse[3]*y] : [x,y];
  return {...feather, offset, space:'local'};
}

function vectorFeather(entry, allowInner, candidate) {
  // FeatherBase::strength has a generated default of 12 in Rive 7.3. Keep
  // authored strength in the source-neutral contract; the renderer owns its
  // conversion to the Gaussian support radius.
  const strength = Math.max(0, Math.min(4_096, finite(entry.fields.strength) ?? 12));
  const offset = [finite(entry.fields.offsetX) ?? 0, finite(entry.fields.offsetY) ?? 0];
  // TransformSpace defaults to world (0). Zero displacement is invariant
  // and stays on the local analytic path. Preserve the published mapping.
  const world = candidate ? (entry.fields.spaceValue ?? 0) === 0 && offset.some(v => v !== 0)
    : entry.fields.spaceValue === 1;
  const space = world ? 'world' : 'local';
  if (!(strength > 0)) {
    if (!candidate || !allowInner || !entry.fields.inner) return undefined;
    // A displaced inverse path still casts a hard inner edge at zero blur.
    // Use the positive no-blur range of the HYA sampler (radius < 0.01 px).
    return {radius:[1e-8,1e-8],inner:true,offset,space};
  }
  return {
    radius: [strength, strength],
    offset,
    inner: allowInner && entry.fields.inner === true,
    space,
  };
}

export function paintSource(entry, owned, candidate = false) {
  if (!entry || entry.sourceName === 'SolidColor') return { kind: 'solid', color: color(entry?.fields.colorValue, RIVE_DEFAULT_PAINT_COLOR) };
  const opacity = Math.max(0, Math.min(1, finite(entry.fields.opacity) ?? 1));
  const stops = owned.filter(value => value.sourceName === 'GradientStop')
    .map(value => {
      const stopColor = color(value.fields.colorValue, RIVE_DEFAULT_GRADIENT_STOP_COLOR);
      // Rive modulates each ColorInt stop before interpolation. Keep RGB
      // straight and only quantize the effective alpha, once, at this boundary.
      const alpha = stopColor[3] * opacity;
      return {
        offset: Math.max(0, Math.min(1, finite(value.fields.position) ?? 0)),
        color: [stopColor[0], stopColor[1], stopColor[2],
          candidate ? Math.round(Math.fround(255 * Math.fround(alpha))) / 255 : alpha],
      };
    })
    .sort((left, right) => left.offset - right.offset);
  const normalizedStops = (stops.length >= 2 ? stops : [{ offset: 0, color: [0, 0, 0, 1] }, { offset: 1, color: [1, 1, 1, 1] }]).flatMap(stop => [stop.offset, ...stop.color]);
  if (entry.sourceName === 'RadialGradient') return { kind: 'radial-gradient', start: [finite(entry.fields.startX) ?? 0, finite(entry.fields.startY) ?? 0], end: [finite(entry.fields.endX) ?? 1, finite(entry.fields.endY) ?? 0], stops: normalizedStops };
  return { kind: 'linear-gradient', start: [finite(entry.fields.startX) ?? 0, finite(entry.fields.startY) ?? 0], end: [finite(entry.fields.endX) ?? 1, finite(entry.fields.endY) ?? 0], stops: normalizedStops };
}

// Core vector shapes have a narrower blend contract than vector2d paints.
// Keep unsupported modes out of the document and report them to callers.
export function riveVectorBlendMode(value) {
  if(value===14)return {blendMode:'screen'};
  if(value===24)return {blendMode:'multiplicative'};
  return {};
}

// Rive 7.3's serialized SolidColor omits colorValue when it is the schema
// default. Preserve that default instead of treating an omitted field as black.
const RIVE_DEFAULT_PAINT_COLOR = Object.freeze([116 / 255, 116 / 255, 116 / 255, 1]);
// GradientStop has a different generated default from SolidColor. Rive omits
// property 38 when the authored stop is opaque white (0xFFFFFFFF); sharing the
// gray SolidColor fallback turns transparent highlight ramps into gray washes.
const RIVE_DEFAULT_GRADIENT_STOP_COLOR = Object.freeze([1, 1, 1, 1]);

function color(value, fallback) {
  return Array.isArray(value) && value.length === 4 ? value.map(component => Math.max(0, Math.min(1, Number(component)))) : fallback;
}
function localPosition(fields) {
  if (!Number.isFinite(fields.x) && !Number.isFinite(fields.y)) return undefined;
  return [finite(fields.x) ?? 0, finite(fields.y) ?? 0];
}
function pair(left, right) { return Number.isFinite(left) && Number.isFinite(right) ? [left, right] : undefined; }
function finite(value) { return Number.isFinite(value) ? value : undefined; }
function positive(value, fallback) { return Number.isFinite(value) && value > 0 ? value : fallback; }
function string(value) { return typeof value === 'string' && value.length > 0 ? value : undefined; }
function compact(value) { return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)); }

function resourceType(mimeType) { if (mimeType.startsWith('image/')) return 'image'; if (mimeType.startsWith('audio/')) return 'audio'; return 'binary'; }
import { sha256 } from '../dist/convert/stable.js';
import { RIVE_PROPERTIES, RIVE_OBJECTS } from '../dist/import/index.js';
