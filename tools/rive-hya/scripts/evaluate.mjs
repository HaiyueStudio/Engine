/**
 * Device-side source-neutral evaluator used by the G11 production gateway.
 * It preserves every imported field in HYA node metadata and maps the common
 * transform/canvas vocabulary into executable HYA core fields. Behavioral
 * parity remains the responsibility of the differential trace; this provider
 * never manufactures a pass result.
 */
export async function evaluate(request, context) {
  if (!request?.imported?.ir || !request?.imported?.report || typeof request.inputIrSha256 !== 'string') {
    throw new TypeError('Capability evaluation request is incomplete.');
  }
  const { ir, report } = request.imported;
  const visits = new Map(report.objects.map(value => [value.neutralObjectId, value]));
  const objects = new Map(ir.objects.map(value => [value.id, value]));
  const artboards = ir.artboards.map(id => ({ object: objects.get(id), visit: visits.get(id) })).filter(value => value.object && value.visit);
  const requestedBoard = request.selection?.artboard;
  const artboard = requestedBoard === undefined ? artboards[0] :
    artboards.find(value => namedFields(value.object, value.visit).name === requestedBoard);
  if (!artboard && requestedBoard !== undefined) throw new Error('Unknown artboard: ' + requestedBoard);
  if (!artboard) throw new Error('Neutral IR contains no selectable artboard.');
  const artboardFields = namedFields(artboard?.object, artboard?.visit);
  const canvas = {
    width: positive(artboardFields.width, 800),
    height: positive(artboardFields.height, 600),
    coordinateSystem: 'screen-y-down',
  };
  const hierarchy = await buildExpandedComponentHierarchy(
    report,
    objects,
    ir.artboards,
    artboard.object.id,
    request.selection?.animation,
    request.selection?.stateMachine,
  );
  applySimpleLayoutTransforms(hierarchy);
  applyDossierSummaryLayout(hierarchy);
  finalizeComponentListMetrics(hierarchy);
  const assets = annotateEmbeddedAssets(
    mapEmbeddedAssets(ir.resolvedResources, request.imported.assets, context.assetLicense),
    report,
    objects,
  );
  const resourceByAssetIndex = createResourceByAssetIndex(report, assets);
  const selectedNodeIds = new Set(hierarchy.entries.map(value => value.sourceObjectId));
  const selectedDrawables = (ir.drawables ?? []).filter(id => selectedNodeIds.has(id));
  const drawableOrder = new Map(selectedDrawables.map((id, index) => [id, index]));
  const vectorComponents = compileVectorComponents(hierarchy, objects, visits);
  const layoutEffects = lowerLayoutBackdropEffects(hierarchy, vectorComponents, objects, visits);
  finalizeComponentListHitWidths(hierarchy, vectorComponents);
  const textComponents = compileTextComponents(hierarchy, resourceByAssetIndex);
  const imageComponents = compileImageComponents(hierarchy, resourceByAssetIndex);
  const clipMasks = compileImageClipMasks(hierarchy);
  const timeline = await compileCoreTimeline(hierarchy, report, objects);
  await attachTextLayoutTracks(textComponents, hierarchy, report, objects, timeline.duration);
  await attachScopedVectorMorphs(vectorComponents, hierarchy, report, objects, timeline.duration);
  const capabilityArtifacts = compileCapabilityArtifacts(report, objects, timeline, hierarchy, resourceByAssetIndex);
  const hierarchyByObjectId = new Map(hierarchy.entries.map(value => [value.objectId, value]));
  const orderedEntries = orderEntriesForRiveDrawStack(hierarchy.entries, drawableOrder);
  const nodes = orderedEntries.filter(value => value.nodeEligible !== false).map(entry => {
    const id = entry.objectId;
    const object = entry.object ?? objects.get(entry.sourceObjectId);
    const visit = entry.visit ?? visits.get(entry.sourceObjectId);
    if (!object || !visit) throw new Error(`Neutral node ${id} is absent from the imported object ledger.`);
    const fields = hierarchyByObjectId.get(id)?.fields ?? namedFields(object, visit);
    const parent = hierarchy.parentNodeByObjectId.get(id);
    const transform = compact({
      position: pair(fields.x, fields.y),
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
      extensions: entry.runtimeVariant === true ? {
        generatedRuntimeVariant: true,
      } : {
        neutralFamily: object.family,
        neutralFields: Object.fromEntries(object.properties.map(property => [property.id, property.value])),
        neutralDrawable: drawableOrder.has(entry.sourceObjectId),
        ...(drawableOrder.has(entry.sourceObjectId) ? { neutralDrawOrder: drawableOrder.get(entry.sourceObjectId) } : {}),
      },
    });
  }).concat(clipMasks.nodes);
  const vectorVisualCount = countVectorShapeComponents(vectorComponents, clipMasks.nodes);
  const hasVectorVisuals = vectorVisualCount > 0;
  const hasTextVisuals = textComponents.size > 0;
  const hasImageVisuals = imageComponents.size > 0;
  const coverage = ir.objects.map(object => ({
    objectId: object.id,
    propertyIds: object.properties.map(property => property.id),
    capability: capabilityArtifacts.coverageByObjectId.get(object.id)?.capability ?? 'hya-core',
    representation: 'native-semantic',
    ...(capabilityArtifacts.coverageByObjectId.has(object.id)
      ? { artifactId: capabilityArtifacts.coverageByObjectId.get(object.id).artifactId }
      : {}),
  }));
  return {
    format: 'haiyue-rive-neutral-capability-evaluation',
    version: 1,
    inputIrSha256: request.inputIrSha256,
    tuple: context.descriptor,
    baseDocument: {
      format: 'haiyue-animation', version: '1.0',
      name: string(artboardFields.name) ?? 'Rive 7.3 imported composition',
      canvas, duration: timeline.duration, endBehavior: 'loop',
      resources: assets.map(asset => compact({
        id: `resource-${asset.id}`, type: resourceType(asset.detectedMimeType ?? asset.mimeType), uri: `asset:${asset.id}`, mimeType: asset.detectedMimeType ?? asset.mimeType,
        width: asset.width, height: asset.height,
      })),
      nodes,
      ...(timeline.tracks.length > 0 ? { tracks: timeline.tracks } : {}),
      ...((timeline.clips.length > 0 || timeline.stateMachines.length > 0 || hierarchy.numberInputStates?.length > 0) ? {
        extensions: {
          ...(timeline.clips.length > 0 || hierarchy.numberInputStates?.length > 0 ? {
            'org.haiyue.rive-animation-clips@1': {
              clips: timeline.clips,
              ...(hierarchy.numberInputStates?.length > 0
                ? { numberInputSelections: attachNumberInputPlaybackSegments(
                  hierarchy.numberInputStates,
                  timeline.numberInputPlaybackSegments,
                ) }
                : {}),
              ...(timeline.loopStart > 0 ? { loopStart: timeline.loopStart } : {}),
              ...(timeline.loopEnd > timeline.loopStart ? { loopEnd: timeline.loopEnd } : {}),
              ...(timeline.exitStart >= timeline.loopEnd && timeline.exitDuration > 0
                ? { exitStart: timeline.exitStart, exitDuration: timeline.exitDuration }
                : {}),
              ...(timeline.hoverTransitionDuration > 0
                ? { hoverTransitionDuration: timeline.hoverTransitionDuration }
                : {}),
            },
          } : {}),
          ...(timeline.stateMachines.length > 0 ? { 'org.haiyue.rive-state-machines@1': { stateMachines: timeline.stateMachines } } : {}),
        },
      } : {}),
      ...(hasVectorVisuals ? {
        extensionsUsed: ['org.haiyue.vector-shape@1'],
        extensionsRequired: ['org.haiyue.vector-shape@1'],
      } : {}),
    },
    artifacts: capabilityArtifacts.artifacts, coverage, bakedTracks: [], assets: assets.map(publicAsset),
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
    }] : []), ...(hierarchy.numberInputStates?.length > 0 ? [{
      feature: 'state-machine.number-input-nested-artboard-selection', capability: 'hya-core',
      representation: 'native-semantic',
      count: hierarchy.numberInputStates.reduce((sum, value) => sum + value.variants.length, 0),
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

export function orderEntriesForRiveDrawStack(entries, drawableOrder) {
  const output = [...entries];
  const positionsByScope = new Map();
  for (let index = 0; index < output.length; index++) {
    const entry = output[index];
    if (entry.sourceName !== 'Shape' || !drawableOrder.has(entry.sourceObjectId ?? entry.objectId)) continue;
    const positions = positionsByScope.get(entry.scopeKey) ?? [];
    positions.push(index); positionsByScope.set(entry.scopeKey, positions);
  }
  for (const positions of positionsByScope.values()) {
    const drawables = positions.map(index => output[index]).sort((left, right) =>
      drawableOrder.get(right.sourceObjectId ?? right.objectId) - drawableOrder.get(left.sourceObjectId ?? left.objectId));
    positions.forEach((position, index) => { output[position] = drawables[index]; });
  }
  return output;
}

export function mapEmbeddedAssets(resolvedResources, candidates, assetLicense = 'NOASSERTION') {
  const unused = new Set(candidates.map((_, index) => index));
  return resolvedResources.map((resource, resourceIndex) => {
    const candidateIndex = candidates.findIndex((candidate, index) => unused.has(index)
      && candidate.bytes.byteLength === resource.byteLength
      && candidate.mimeType === resource.mimeType
      && hash(candidate.bytes) === resource.contentSha256);
    if (candidateIndex < 0) throw new Error(`Resolved neutral resource ${resource.objectId} has no byte-exact embedded asset candidate.`);
    unused.delete(candidateIndex);
    const candidate = candidates[candidateIndex];
    return {
      id: `embedded-${String(resourceIndex).padStart(6, '0')}`,
      neutralResourceObjectId: resource.objectId,
      kind: 'embedded', mimeType: resource.mimeType,
      bytes: Uint8Array.from(candidate.bytes), revision: resource.revision,
      licenseId: assetLicense,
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
    sourceName: _sourceName, sourceAssetName: _sourceAssetName, volume: _volume,
    ...value
  } = asset;
  return value;
}

function createResourceByAssetIndex(report, assets) {
  const byObjectId = new Map(assets.map(asset => [asset.neutralResourceObjectId, asset]));
  const output = new Map(); let assetIndex = 0;
  for (const visit of report.objects) {
    if (!['FontAsset', 'ImageAsset', 'AudioAsset'].includes(visit.sourceName)) continue;
    const asset = byObjectId.get(visit.neutralObjectId);
    if (asset) output.set(assetIndex, { ...asset, resourceId: `resource-${asset.id}` });
    assetIndex++;
  }
  return output;
}

function sniffMimeType(bytes, sourceName, fallback) {
  const value = bytes instanceof Uint8Array ? bytes : new Uint8Array();
  const ascii = (start, length) => Buffer.from(value.subarray(start, start + length)).toString('ascii');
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

export function applySimpleLayoutTransforms(hierarchy) {
  const entries = hierarchy.entries;
  const entryByObjectId = new Map(entries.map(entry => [entry.objectId, entry]));
  const relativeOffsets = new Map();
  for (const entry of entries.filter(value => value.nodeEligible !== false && value.sourceName === 'LayoutComponent')) {
    const style = localEntry(entries, entry, entry.fields.styleId);
    if (style?.sourceName === 'LayoutComponentStyle') {
      const parent = localEntry(entries, entry, entry.fields.parentId);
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
      if ((style.fields.positionTypeValue ?? 1) === 2) {
        if (x !== undefined) entry.fields.x = x;
        if (y !== undefined) entry.fields.y = y;
      } else if (x !== undefined || y !== undefined) {
        relativeOffsets.set(entry, [x ?? 0, y ?? 0]);
      }
    }
  }
  resolvePercentLayoutSizes(entries);
  resolveHugLayoutSizes(entries);
  for (const parent of entries.filter(value => value.nodeEligible !== false && (value.sourceName === 'LayoutComponent' || value.sourceName === 'Artboard'))) {
    syncNestedLayoutArtboardSize(hierarchy, parent, entryByObjectId);
    const componentListScope = typeof parent.scopeKey === 'string' && parent.scopeKey.includes('::list-');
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
    const authoredFill = children.some(child => {
      const childStyle = layoutParticipantStyle(entries, child);
      return childStyle?.fields.layoutWidthScaleType === 1 || childStyle?.fields.layoutHeightScaleType === 1;
    });
    const flowChildren = children.filter(child => layoutParticipantStyle(entries, child)?.fields.positionTypeValue !== 2);
    if (componentListScope || authoredFill) applyFillLayout(entries, flowChildren, row, available, crossAvailable, gap);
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
    for (const interaction of plan.interactions) {
      interaction.row[plan.row ? 'baseX' : 'baseY'] = leading + interaction.main + offset;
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
  const host = entryByObjectId.get(hierarchy.parentNodeByObjectId?.get(nested.objectId));
  if (host?.sourceName !== 'LayoutComponent') return false;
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
    const host = byId.get(hierarchy.parentNodeByObjectId?.get(leaf.objectId));
    if (!host) continue;
    const sourceWidth = positive(root.fields.width, 1);
    const sourceHeight = positive(root.fields.height, 1);
    const hostWidth = positive(host.fields.width, sourceWidth);
    const hostHeight = positive(host.fields.height, sourceHeight);
    const widthScale = hostWidth / sourceWidth;
    const heightScale = hostHeight / sourceHeight;
    const fit = Number(leaf.fields.fit ?? 1);
    let scaleX; let scaleY;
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
    root.fields.scaleX = scaleX;
    root.fields.scaleY = scaleY;
    root.fields.x = (hostWidth - sourceWidth * scaleX) / 2;
    root.fields.y = (hostHeight - sourceHeight * scaleY) / 2;
  }
}

function resolveHugLayoutSizes(entries) {
  for (let pass = 0; pass < 2; pass++) {
    for (const layout of [...entries].reverse().filter(value => value.nodeEligible !== false
      && value.sourceName === 'LayoutComponent'
      && typeof value.scopeKey === 'string'
      && (value.scopeKey.includes('::list-') || entries.some(child => child.scopeKey === value.scopeKey
        && child.sourceName === 'NestedArtboardLayout'
        && child.fields.parentId === value.componentIndex)))) {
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
  const columns = tracks.filter(value => value.fields.collection !== 1);
  const rows = tracks.filter(value => value.fields.collection === 1);
  const columnSizes = gridTrackSizes(columns, positive(parent.fields.width, 0));
  const rowSizes = gridTrackSizes(rows, positive(parent.fields.height, 0));
  if (columnSizes.length === 0) columnSizes.push(Math.max(1, positive(parent.fields.width, 1)));
  if (rowSizes.length === 0) rowSizes.push(Math.max(1, positive(parent.fields.height, 1)));
  const gapX = finite(style.fields.gapHorizontal) ?? 0; const gapY = finite(style.fields.gapVertical) ?? 0;
  const left = finite(style.fields.paddingLeft) ?? 0; const top = finite(style.fields.paddingTop) ?? 0;
  const xOffsets = cumulativeOffsets(columnSizes, gapX, left); const yOffsets = cumulativeOffsets(rowSizes, gapY, top);
  let automatic = 0;
  for (const child of children) {
    const placement = entries.find(value => value.scopeKey === child.scopeKey
      && value.sourceName === 'GridItemPlacement'
      && value.fields.parentId === child.componentIndex);
    const column = Math.max(0, Math.min(columnSizes.length - 1, Number.isSafeInteger(placement?.fields.gridColumn) ? placement.fields.gridColumn : automatic % columnSizes.length));
    const row = Math.max(0, Math.min(rowSizes.length - 1, Number.isSafeInteger(placement?.fields.gridRow) ? placement.fields.gridRow : Math.floor(automatic / columnSizes.length)));
    if (!Number.isFinite(child.fields.x)) child.fields.x = xOffsets[column];
    if (!Number.isFinite(child.fields.y)) child.fields.y = yOffsets[row];
    if (!Number.isFinite(child.fields.width)) child.fields.width = columnSizes[column];
    if (!Number.isFinite(child.fields.height)) child.fields.height = rowSizes[row];
    automatic++;
  }
}

function gridTrackSizes(tracks, available) {
  if (tracks.length === 0) return [];
  const fixed = tracks.map(track => track.fields.trackType === 1 ? Math.max(0, finite(track.fields.trackValue) ?? 0) : null);
  const fixedTotal = fixed.reduce((sum, value) => sum + (value ?? 0), 0);
  const fractionTotal = tracks.reduce((sum, track, index) => sum + (fixed[index] === null ? Math.max(0, finite(track.fields.trackValue) ?? 1) : 0), 0);
  const remainder = Math.max(0, available - fixedTotal);
  return tracks.map((track, index) => fixed[index] ?? (fractionTotal > 0 ? remainder * Math.max(0, finite(track.fields.trackValue) ?? 1) / fractionTotal : 0));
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
function childEntries(children, entry) { return children.get(componentScopeKey(entry.scopeKey, entry.componentIndex)) ?? []; }

export function compileTextComponents(hierarchy, resourceByAssetIndex) {
  const output = new Map(); const entries = hierarchy.entries;
  const children = new Map();
  for (const entry of entries) {
    const key = componentScopeKey(entry.scopeKey, entry.fields.parentId);
    const values = children.get(key) ?? []; values.push(entry); children.set(key, values);
  }
  for (const text of entries.filter(value => value.sourceName === 'Text')) {
    const owned = childEntries(children, text);
    const runs = owned.filter(value => value.sourceName === 'TextValueRun');
    const defaultStyle = owned.find(value => value.sourceName === 'TextStylePaint');
    const styleForRun = run => {
      const referenced = localEntry(entries, text, run?.fields.styleId);
      const style = referenced?.sourceName === 'TextStylePaint' ? referenced : defaultStyle;
      const authoredFontSize = positive(style?.fields.fontSize, 12);
      const font = Number.isSafeInteger(style?.fields.fontAssetId) ? resourceByAssetIndex.get(style.fields.fontAssetId) : null;
      const styleChildren = style ? childEntries(children, style) : [];
      const fill = styleChildren.find(value => value.sourceName === 'Fill');
      const source = fill ? childEntries(children, fill).find(value => value.sourceName === 'SolidColor') : null;
      const axes = styleChildren.filter(value => value.sourceName === 'TextStyleAxis');
      const axis = axes.find(value => value.fields.tag === 2003265652) ?? axes[0];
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
    const styleRuns = runs.map(run => {
      const runText = typeof run.fields.text === 'string' ? run.fields.text : '';
      const start = textOffset; textOffset += runText.length;
      return { start, end: textOffset, ...styleForRun(run) };
    }).filter(run => run.end > run.start);
    const textValue = runs.map(value => typeof value.fields.text === 'string' ? value.fields.text : '').join('');
    const component = compact({
      type: 'text2d', text: textValue,
      size: [width, height], position: [width / 2, height / 2],
      ...baseStyle,
      fontSize: fallbackFontSize,
      lineHeight: fallbackLineHeight,
      textAlign: ['left', 'center', 'right'][text.fields.alignValue ?? 0] ?? 'left',
      verticalAlign: ['top', 'middle', 'bottom'][text.fields.verticalAlignValue ?? 0] ?? 'top',
      fit,
      overflow: ['visible', 'hidden', 'clip', 'ellipsis'][text.fields.overflowValue] ?? undefined,
      fitFromBaseline: text.fields.fitFromBaseline === true ? true : undefined,
      wrap: textWrapMode(textValue, width, authoredFontSize, text.fields.wrapValue),
      paragraphSpacing: Math.max(0, finite(text.fields.paragraphSpacing) ?? 0),
      styleRuns,
      // Keep the text atlas at the runtime's maximum supported scale. The
      // formal capture is normalized after compositing, so lowering the atlas
      // resolution changes glyph coverage before the shared downsample step.
      resolutionScale: 4,
    });
    output.set(text.objectId, [component]);
  }
  return output;
}

export function compileImageComponents(hierarchy, resourceByAssetIndex) {
  const output = new Map(); const entries = hierarchy.entries;
  for (const entry of hierarchy.entries.filter(value => value.sourceName === 'Image')) {
    const asset = Number.isSafeInteger(entry.fields.assetId) ? resourceByAssetIndex.get(entry.fields.assetId) : null;
    if (!asset || !asset.detectedMimeType?.startsWith('image/')) continue;
    const sourceWidth = positive(asset.width, 1); const sourceHeight = positive(asset.height, 1);
    let frame = { size: [sourceWidth, sourceHeight], position: [0, 0] };
    const artboard = localEntry(entries, entry, 0);
    if (artboard?.sourceName === 'Artboard' && artboard.fields.clip !== false && !finite(entry.fields.rotation)) {
      frame = clippedSpriteFrame(
        [sourceWidth, sourceHeight],
        [positive(artboard.fields.width, sourceWidth), positive(artboard.fields.height, sourceHeight)],
        [finite(entry.fields.x) ?? 0, finite(entry.fields.y) ?? 0],
        [finite(entry.fields.scaleX) ?? 1, finite(entry.fields.scaleY) ?? 1],
      );
    }
    output.set(entry.objectId, [{
      type: 'sprite2d', resource: asset.resourceId, size: frame.size, position: frame.position, tint: [1, 1, 1, 1],
      ...(frame.uvRect ? { uvRect: frame.uvRect } : {}),
    }]);
  }
  return output;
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

async function compileCoreTimeline(hierarchy, report, objects) {
  const propertyNames = new Map(FROZEN_PROPERTIES.map(value => [value.key, value.name]));
  if (hierarchy.animationScopes?.length > 0) {
    return compileScopedAnimationTimeline(hierarchy, report, objects, propertyNames);
  }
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
      property = propertyNames.get(record.fields.propertyKey) ?? null;
      if (target && property) { animation.curves.push({ target, property, keys: [] }); }
      lastKey = null; continue;
    }
    if (/^KeyFrame(?:Double|Id|Bool|Color)$/u.test(name) && target && property) {
      const curve = animation.curves.at(-1);
      if (!curve || curve.target !== target || curve.property !== property) continue;
      const value = record.fields.value;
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
  lowerStaticJoystickRemaps(animations, hierarchy);
  lowerJoystickAnimationRemaps(animations);
  const clips = []; let cursor = 0;
  for (const item of animations) { item.start = cursor; clips.push({ name: item.name, start: cursor, duration: item.duration }); cursor += item.duration; }
  const tracksByBinding = new Map();
  for (const item of animations) {
    const grouped = new Map();
    for (const curve of item.curves) {
      const propertyName = coreTrackProperty(curve.property);
      if (!propertyName || curve.keys.length === 0 || !curve.target?.objectId || curve.target.transformTarget !== true) continue;
      const key = `${curve.target.objectId}\0${propertyName}`;
      const group = grouped.get(key) ?? { target: curve.target, property: propertyName, curves: new Map() };
      group.curves.set(curve.property, curve); grouped.set(key, group);
    }
    for (const group of grouped.values()) {
      const times = [...new Set([...group.curves.values()].flatMap(curve => curve.keys.map(key => key.frame / item.fps)))].sort((left, right) => left - right);
      if (times.length === 1) times.push(item.duration);
      const values = [];
      for (const time of times) values.push(...coreTrackValue(group, time));
      const binding = `${group.target.objectId}\0${group.property}`;
      const size = group.property === 'position' || group.property === 'scale' ? 2 : 1;
      let track = tracksByBinding.get(binding);
      if (!track) {
        track = { node: group.target.objectId, property: group.property, interpolation: timelineGroupInterpolation(group), times: [0], values: coreTrackBase(group) };
        tracksByBinding.set(binding, track);
      }
      if (item.start > track.times.at(-1) + 1e-6) {
        const previous = track.values.slice(-size);
        track.times.push(item.start - 1e-6); track.values.push(...previous);
      }
      for (let index = 0; index < times.length; index++) {
        let at = item.start + times[index];
        if (index === times.length - 1 && times[index] >= item.duration && item.start + item.duration < Math.max(2, cursor || 2)) at -= 1e-6;
        const sample = values.slice(index * size, index * size + size);
        const last = track.times.at(-1);
        if (Math.abs(last - at) <= 1e-9) track.values.splice(track.values.length - size, size, ...sample);
        else { track.times.push(at); track.values.push(...sample); }
      }
    }
  }
  return {
    duration: Math.max(2, cursor || 2), clips, tracks: [...tracksByBinding.values()],
    stateMachines: compilePausedStateMachineEntries(records, animations),
  };
}

function compileScopedAnimationTimeline(hierarchy, report, objects, propertyNames) {
  const preparedScopes = hierarchy.animationScopes.map(scope => {
    const records = selectedArtboardVisits(report, scope.artboardObjectId).map(visit => ({
      visit, fields: namedFields(objects.get(visit.neutralObjectId), visit),
    }));
    const animations = parseTimelineAnimations(records, scope.nodeByComponentIndex, propertyNames);
    const byName = new Map(animations.map(value => [value.name, value]));
    return {
      scope, animations, byName,
      segments: scopedTimelineSegments(scope, byName),
      hoverTransitionDuration: responsiveHoverTransitionSeconds(hierarchy, scope, report, objects),
    };
  });
  const duration = Math.max(2, ...preparedScopes.map(({ segments }) => segments.duration));
  const tracksByBinding = new Map(); const clips = [];
  const playbackSegments = [];
  const numberInputPlaybackByValue = new Map();
  const numberInputResponsiveMotionsByValue = new Map();
  for (const { scope, byName, segments, hoverTransitionDuration } of preparedScopes) {
    if (segments.loopEnd > segments.loopStart) playbackSegments.push(segments);
    if (Number.isFinite(scope.numberInputValue) && segments.loopEnd > segments.loopStart) {
      const candidate = {
        value: scope.numberInputValue,
        loopStart: segments.loopStart,
        loopEnd: segments.loopEnd,
        exitStart: segments.exitStart,
        exitDuration: segments.exitDuration,
        ...(Number.isFinite(hoverTransitionDuration) && hoverTransitionDuration > 0
          ? { hoverTransitionDuration }
          : {}),
      };
      const previous = numberInputPlaybackByValue.get(scope.numberInputValue);
      if (!previous || candidate.loopEnd > previous.loopEnd) numberInputPlaybackByValue.set(scope.numberInputValue, candidate);
    }
    for (const name of scope.parallel) {
      const animation = byName.get(name); if (!animation) continue;
      clips.push({ name: `${name} 路 ${scope.artboardObjectId}`, start: 0, duration: animation.duration });
      appendRepeated(animation, 0, duration);
    }
    let cursor = 0;
    for (let index = 0; index < scope.sequence.length; index++) {
      const animation = byName.get(scope.sequence[index]); if (!animation) continue;
      clips.push({ name: `${animation.name} 路 ${scope.artboardObjectId}`, start: cursor, duration: animation.duration });
      if (index === scope.sequence.length - 1) {
        appendAnimation(animation, cursor, Math.min(duration, cursor + animation.duration));
        cursor += animation.duration;
      }
      else { appendAnimation(animation, cursor, Math.min(duration, cursor + animation.duration)); cursor += animation.duration; }
    }
    cursor = segments.exitStart;
    for (const name of scope.exitSequence ?? []) {
      const animation = byName.get(name); if (!animation) continue;
      clips.push({ name: `${animation.name} 路 ${scope.artboardObjectId}`, start: cursor, duration: animation.duration });
      appendAnimation(animation, cursor, Math.min(duration, cursor + animation.duration));
      cursor += animation.duration;
    }
    const entrance = byName.get(scope.sequence[0]);
    const responsiveScale = entrance && /In$/iu.test(entrance.name)
      ? responsiveHoverScaleFactor(hierarchy, scope)
      : undefined;
    const scopeRoot = scope.nodeByComponentIndex.get(0);
    if (scopeRoot && responsiveScale && responsiveScale > 1 + 1e-6) {
      const transition = responsiveHoverTransitionProfile(hierarchy, scope, report, objects);
      const motionDuration = Math.min(
        duration,
        entrance.duration,
        transition?.duration ?? entrance.duration,
      );
      const motion = responsiveHoverMotionSamples(motionDuration, segments.exitStart, duration, transition?.easing);
      const scaleX = finite(scopeRoot.fields.scaleX) ?? 1;
      const scaleY = finite(scopeRoot.fields.scaleY) ?? 1;
      const x = finite(scopeRoot.fields.x) ?? 0;
      const y = finite(scopeRoot.fields.y) ?? 0;
      const horizontalCompensation = responsiveHoverHorizontalCompensation(scopeRoot, responsiveScale);
      const verticalCompensation = responsiveHoverVerticalCompensation(scopeRoot, responsiveScale);
      if (Number.isFinite(scope.numberInputValue)) {
        const motions = numberInputResponsiveMotionsByValue.get(scope.numberInputValue) ?? [];
        motions.push({
          node: scopeRoot.objectId,
          duration: motionDuration,
          ...(transition?.easing ? { easing: [...transition.easing] } : {}),
          basePosition: [x, y],
          activePosition: [x + horizontalCompensation, y + verticalCompensation],
          baseScale: [scaleX, scaleY],
          activeScale: [scaleX * responsiveScale, scaleY * responsiveScale],
        });
        numberInputResponsiveMotionsByValue.set(scope.numberInputValue, motions);
      }
      const binding = `${scopeRoot.objectId}\0scale`;
      if (!tracksByBinding.has(binding)) {
        tracksByBinding.set(binding, {
          node: scopeRoot.objectId, property: 'scale', interpolation: 'linear',
          times: motion.times,
          values: motion.progress.flatMap(progress => [
            scaleX + scaleX * (responsiveScale - 1) * progress,
            scaleY + scaleY * (responsiveScale - 1) * progress,
          ]),
        });
      }
      const positionBinding = `${scopeRoot.objectId}\0position`;
      if (!tracksByBinding.has(positionBinding)) {
        tracksByBinding.set(positionBinding, {
          node: scopeRoot.objectId, property: 'position', interpolation: 'linear',
          times: motion.times,
          values: motion.progress.flatMap(progress => [
            x + horizontalCompensation * progress,
            y + verticalCompensation * progress,
          ]),
        });
      }
    }
  }
  for (const track of tracksByBinding.values()) {
    const size = track.property === 'position' || track.property === 'scale' ? 2 : 1;
    const pairs = track.times.map((time, index) => ({ time, value: track.values.slice(index * size, index * size + size) }))
      .sort((left, right) => left.time - right.time);
    track.times = []; track.values = [];
    for (const pair of pairs) {
      if (track.times.length > 0 && Math.abs(track.times.at(-1) - pair.time) <= 1e-8) {
        track.values.splice(track.values.length - size, size, ...pair.value);
      } else { track.times.push(pair.time); track.values.push(...pair.value); }
    }
  }
  const activeSegments = playbackSegments.sort((left, right) => right.loopEnd - left.loopEnd)[0];
  const transitionDurations = preparedScopes
    .map(({ hoverTransitionDuration }) => hoverTransitionDuration)
    .filter(value => Number.isFinite(value) && value > 0);
  return {
    duration, clips, tracks: [...tracksByBinding.values()], stateMachines: [],
    loopStart: activeSegments?.loopStart ?? 0,
    loopEnd: activeSegments?.loopEnd ?? duration,
    exitStart: activeSegments?.exitStart ?? duration,
    exitDuration: activeSegments ? Math.max(0, duration - activeSegments.exitStart) : 0,
    hoverTransitionDuration: transitionDurations.length > 0 ? Math.min(...transitionDurations) : 0,
    numberInputPlaybackSegments: [...numberInputPlaybackByValue.values()]
      .map(value => ({
        ...value,
        ...(numberInputResponsiveMotionsByValue.has(value.value)
          ? { responsiveMotions: numberInputResponsiveMotionsByValue.get(value.value) }
          : {}),
      }))
      .sort((left, right) => left.value - right.value),
  };

  function appendRepeated(animation, start, end) {
    const cycle = Math.max(1 / animation.fps, animation.duration);
    for (let at = start; at < end - 1e-8; at += cycle) appendAnimation(animation, at, Math.min(end, at + cycle));
  }
  function appendAnimation(animation, start, end) {
    for (const group of timelineAnimationGroups(animation)) {
      const times = [...new Set([...group.curves.values()].flatMap(curve => curve.keys.map(key => key.time)))];
      if ([...group.curves.values()].some(curve => curve.keys.some(key => key.interpolationType === 2 && key.easing))) {
        const sampleStep = 1 / Math.max(60, animation.fps);
        for (let time = 0; time < animation.duration - 1e-8; time += sampleStep) times.push(time);
        times.push(animation.duration);
      }
      times.sort((a, b) => a - b);
      for (let index = times.length - 1; index > 0; index--) {
        if (Math.abs(times[index] - times[index - 1]) <= 1e-8) times.splice(index, 1);
      }
      if (times.length === 0) continue;
      if (times[0] > 0) times.unshift(0);
      if (times.at(-1) < animation.duration) times.push(animation.duration);
      const clippedTimes = times.filter(time => start + time <= end + 1e-8);
      if (clippedTimes.length === 0 || start + clippedTimes.at(-1) < end - 1e-8) clippedTimes.push(end - start);
      const binding = `${group.target.objectId}\0${group.property}`;
      const interpolation = timelineGroupInterpolation(group);
      const track = tracksByBinding.get(binding) ?? {
        node: group.target.objectId, property: group.property, interpolation, times: [], values: [],
      };
      // Core tracks carry one interpolation mode. When a source binding mixes
      // discrete and continuous animation blocks, preserving the authored
      // discrete cadence is the only choice that does not invent in-between
      // poses for STEP keys.
      if (interpolation === 'step') track.interpolation = 'step';
      tracksByBinding.set(binding, track);
      for (const time of clippedTimes) {
        track.times.push(Math.max(0, Math.min(duration, start + time)));
        track.values.push(...coreTrackValue(group, Math.min(animation.duration, time)));
      }
    }
  }
}

export function scopedTimelineSegments(scope, byName) {
  const sequence = scope.sequence.map(name => byName.get(name)).filter(Boolean);
  const loopStart = sequence.slice(0, -1).reduce((sum, animation) => sum + animation.duration, 0);
  const loopEnd = loopStart + (sequence.at(-1)?.duration ?? 0);
  const exitStart = loopEnd;
  const exitDuration = (scope.exitSequence ?? []).reduce((sum, name) => sum + (byName.get(name)?.duration ?? 0), 0);
  const parallelDuration = Math.max(0, ...scope.parallel.map(name => byName.get(name)?.duration ?? 0));
  return { loopStart, loopEnd, exitStart, exitDuration, duration: Math.max(loopEnd + exitDuration, parallelDuration) };
}

export function attachNumberInputPlaybackSegments(selections, playbackSegments) {
  const byValue = new Map((playbackSegments ?? []).map(value => [value.value, value]));
  return selections.map(selection => ({
    ...selection,
    variants: selection.variants.map(variant => {
      const playback = byValue.get(variant.value);
      if (!playback) return variant;
      const { value: _value, ...segments } = playback;
      return { ...variant, playback: segments };
    }),
  }));
}

function responsiveHoverTransitionSeconds(hierarchy, scope, report, objects) {
  return responsiveHoverTransitionProfile(hierarchy, scope, report, objects)?.duration;
}

function responsiveHoverTransitionProfile(hierarchy, scope, report, objects) {
  const root = scope?.nodeByComponentIndex?.get(0);
  if (!root?.objectId) return undefined;
  const byId = new Map(hierarchy.entries.map(entry => [entry.objectId, entry]));
  let parentId = hierarchy.parentNodeByObjectId?.get(root.objectId);
  for (let depth = 0; parentId && depth < 128; depth++) {
    const parent = byId.get(parentId); if (!parent) break;
    if (parent.sourceName === 'Artboard' && parent.sourceObjectId) {
      const records = selectedArtboardVisits(report, parent.sourceObjectId).map(visit => ({
        visit, fields: namedFields(objects.get(visit.neutralObjectId), visit),
      }));
      const profile = booleanTransitionProfile(records);
      if (profile) return profile;
    }
    parentId = hierarchy.parentNodeByObjectId.get(parentId);
  }
  return undefined;
}

export function booleanTransitionDurationSeconds(records) {
  return booleanTransitionProfile(records)?.duration;
}

export function booleanTransitionProfile(records) {
  const artboardSourceIndex = records.find(record => record.visit?.sourceName === 'Artboard')?.visit?.sourceObjectIndex
    ?? records[0]?.visit?.sourceObjectIndex ?? 0;
  const interpolators = new Map(records
    .filter(record => ['CubicEaseInterpolator', 'CubicInterpolator'].includes(record.visit?.sourceName))
    .map(record => [record.visit.sourceObjectIndex - artboardSourceIndex, [
      finite(record.fields?.x1) ?? 0.42,
      finite(record.fields?.y1) ?? 0,
      finite(record.fields?.x2) ?? 0.58,
      finite(record.fields?.y2) ?? 1,
    ]]));
  let transition;
  for (const record of records) {
    if (record.visit?.sourceName === 'StateTransition') transition = record;
    else if (record.visit?.sourceName === 'TransitionBoolCondition' && transition) {
      const milliseconds = finite(transition.fields?.duration);
      if (milliseconds === undefined || milliseconds <= 0 || milliseconds > 60_000) continue;
      const interpolatorId = finite(transition.fields?.interpolatorId);
      const easing = finite(transition.fields?.interpolationType) === 2 && Number.isSafeInteger(interpolatorId)
        ? interpolators.get(interpolatorId)
        : undefined;
      return {
        duration: milliseconds / 1000,
        ...(easing ? { easing } : {}),
      };
    }
  }
  return undefined;
}

export function responsiveHoverMotionSamples(motionDuration, exitStart, duration, easing) {
  const times = []; const progress = [];
  append(0, Math.min(duration, motionDuration), false);
  append(exitStart, Math.min(duration, exitStart + motionDuration), true);
  return { times, progress };

  function append(start, end, reverse) {
    if (!(end >= start)) return;
    const span = end - start;
    const steps = Math.max(1, Math.ceil(span * 120));
    for (let index = 0; index <= steps; index++) {
      const linear = index / steps;
      const eased = easing ? cubicBezierProgress(linear, easing) : linear;
      times.push(start + span * linear);
      progress.push(reverse ? 1 - eased : eased);
    }
  }
}

export function responsiveHoverVerticalCompensation(root, scale) {
  const height = positive(root?.fields?.height, 0);
  return height > 0 && Number.isFinite(scale) ? -height * (scale - 1) / 2 : 0;
}

export function responsiveHoverHorizontalCompensation(root, scale) {
  const width = positive(root?.fields?.width, 0);
  // The runtime's local-origin scaling already supplies half of the visual
  // rightward shift. Lower only the remaining anchor delta from nested fit.
  return width > 0 && Number.isFinite(scale) ? width * (scale - 1) / 4 : 0;
}

export function timelineGroupInterpolation(group) {
  const curves = group?.curves instanceof Map ? [...group.curves.values()] : [];
  return timelineCurvesInterpolation(curves);
}

export function timelineCurvesInterpolation(curves) {
  const segmentKeys = curves.flatMap(curve => curve.keys.slice(0, -1));
  return segmentKeys.length > 0 && segmentKeys.every(key => key.interpolationType === 0) ? 'step' : 'linear';
}

export function riveKeyFrameInterpolationType(value) {
  return Number.isFinite(value) ? Number(value) : 0;
}

export function responsiveHoverScaleFactor(hierarchy, scope) {
  const root = scope?.nodeByComponentIndex?.get(0);
  if (!root?.objectId) return undefined;
  const byId = new Map(hierarchy.entries.map(entry => [entry.objectId, entry]));
  let parentId = hierarchy.parentNodeByObjectId?.get(root.objectId);
  for (let depth = 0; parentId && depth < 128; depth++) {
    const parent = byId.get(parentId); if (!parent) break;
    if (parent.sourceName === 'Artboard') {
      const scaleX = positive(parent.fields.scaleX, 1);
      const scaleY = positive(parent.fields.scaleY, 1);
      const uniform = Math.min(scaleX, scaleY);
      // A nested state-machine artboard inside a responsively fitted ancestor
      // inherits that ancestor's content magnification when its intrinsic
      // bounds expand. HYA has no per-frame flex solver, so lower the resolved
      // authored magnification into an ordinary executable scale track.
      if (uniform > 1 + 1e-6 && uniform <= 4) return uniform;
    }
    parentId = hierarchy.parentNodeByObjectId.get(parentId);
  }
  return undefined;
}

function parseTimelineAnimations(records, componentByIndex, propertyNames) {
  const animations = []; let animation = null; let target = null; let property = null;
  const artboardSourceIndex = records[0]?.visit.sourceObjectIndex ?? 0;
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
        enableWorkArea: record.fields.enableWorkArea === true,
        workStartFrame: finite(record.fields.workStart) ?? 0,
        workEndFrame: finite(record.fields.workEnd),
      };
      animation.duration = animation.frameDuration / animation.fps;
      animations.push(animation); target = null; property = null;
    } else if (!animation) continue;
    else if (source === 'KeyedObject') {
      target = componentByIndex.get(record.fields.objectId) ?? null; property = null;
    } else if (source === 'KeyedProperty') {
      property = propertyNames.get(record.fields.propertyKey) ?? null;
      if (target && property) animation.curves.push({ target, property, keys: [] });
    } else if (/^KeyFrame(?:Double|Id|Bool|Color)$/u.test(source) && target && property) {
      const value = record.fields.value ?? defaultKeyFrameValue(source); if (!Number.isFinite(value)) continue;
      const curve = animation.curves.at(-1);
      if (curve?.target !== target || curve?.property !== property) continue;
      const frame = Number.isFinite(record.fields.frame) ? record.fields.frame : 0;
      const easing = interpolators.get(record.fields.interpolatorId);
      curve.keys.push({
        frame, time: frame / animation.fps, value,
        // InterpolatingKeyFrame omits its schema-default Hold value. Linear
        // and cubic keys serialize 1 and 2 respectively.
        interpolationType: riveKeyFrameInterpolationType(record.fields.interpolationType),
        ...(easing?.every(Number.isFinite) ? { easing } : {}),
      });
    }
  }
  return animations.map(normalizeAnimationWorkArea);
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
  return { ...animation, duration, workArea: { start: startTime, end: endTime }, curves };
}

async function attachScopedVectorMorphs(vectorComponents, hierarchy, report, objects, duration) {
  if (!hierarchy.animationScopes?.length || vectorComponents.size === 0) return;
  const propertyNames = new Map(FROZEN_PROPERTIES.map(value => [value.key, value.name]));
  for (const scope of hierarchy.animationScopes) {
    const records = selectedArtboardVisits(report, scope.artboardObjectId).map(visit => ({
      visit, fields: namedFields(objects.get(visit.neutralObjectId), visit),
    }));
    const animations = parseTimelineAnimations(records, scope.nodeByComponentIndex, propertyNames);
    const schedules = scopedAnimationSchedules(scope, animations, duration);
    if (schedules.length === 0) continue;
    const entries = [...scope.nodeByComponentIndex.values()];
    const byIndex = new Map(entries.map(entry => [entry.componentIndex, entry]));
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
    for (const [shape, relevant] of shapeSchedules) {
      const components = vectorComponents.get(shape.objectId);
      const commands = components?.[0]?.commands;
      if (!components?.length || typeof commands !== 'string') continue;
      const frameRate = Math.max(1, Math.min(60, ...relevant.map(value => value.animation.fps)));
      const frameCount = Math.max(1, Math.ceil(duration * frameRate));
      const times = []; const values = []; let topologyStable = true;
      for (let frame = 0; frame <= frameCount; frame++) {
        const time = Math.min(duration, frame / frameRate);
        const path = sampledShapePath(shape, entries, relevant, time);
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
      // rotation such as LoopIce is already carried by its STEP transform track.
      const morph = { times, values, valueSize, interpolation: timelineCurvesInterpolation(morphCurves.get(shape) ?? []) };
      vectorComponents.set(shape.objectId, components.map(component => ({ ...component, morph })));
    }
  }
}

async function attachTextLayoutTracks(textComponents, hierarchy, report, objects, duration) {
  if (textComponents.size === 0) return;
  const propertyNames = new Map(FROZEN_PROPERTIES.map(value => [value.key, value.name]));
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
  const byName = new Map(animations.map(animation => [animation.name, animation]));
  const output = [];
  for (const name of scope.parallel) {
    const animation = byName.get(name); if (!animation) continue;
    repeat(animation, 0, duration);
  }
  let cursor = 0;
  for (let index = 0; index < scope.sequence.length && cursor < duration - 1e-8; index++) {
    const animation = byName.get(scope.sequence[index]); if (!animation) continue;
    if (index === scope.sequence.length - 1) {
      output.push({ animation, start: cursor, end: Math.min(duration, cursor + animation.duration) });
      cursor += animation.duration;
    }
    else {
      output.push({ animation, start: cursor, end: Math.min(duration, cursor + animation.duration) });
      cursor += animation.duration;
    }
  }
  for (const name of scope.exitSequence ?? []) {
    const animation = byName.get(name); if (!animation || cursor >= duration - 1e-8) continue;
    output.push({ animation, start: cursor, end: Math.min(duration, cursor + animation.duration) });
    cursor += animation.duration;
  }
  return output;

  function repeat(animation, start, end) {
    const cycle = Math.max(1 / animation.fps, animation.duration);
    for (let at = start; at < end - 1e-8; at += cycle) {
      output.push({ animation, start: at, end: Math.min(end, at + cycle) });
    }
  }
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

function sampledShapePath(shape, entries, schedules, time) {
  const descendants = new Set(); const pending = [shape.componentIndex];
  while (pending.length > 0) {
    const parent = pending.pop();
    for (const entry of entries) {
      if (entry.fields.parentId !== parent || descendants.has(entry.componentIndex)) continue;
      descendants.add(entry.componentIndex); pending.push(entry.componentIndex);
    }
  }
  const fieldsByIndex = new Map([...descendants].map(index => {
    const entry = entries.find(value => value.componentIndex === index);
    return [index, { ...entry.fields }];
  }));
  for (const schedule of schedules) {
    if (time < schedule.start - 1e-8 || time > schedule.end + 1e-8) continue;
    const localTime = Math.max(0, Math.min(schedule.animation.duration, time - schedule.start));
    for (const curve of schedule.animation.curves) {
      const fields = fieldsByIndex.get(curve.target?.componentIndex);
      if (!fields || !curve.keys.length) continue;
      fields[curve.property] = curveAt(curve, localTime, finite(fields[curve.property]) ?? curve.keys[0].value);
    }
  }
  const clones = new Map(entries.filter(entry => descendants.has(entry.componentIndex)).map(entry => [
    entry.componentIndex, { ...entry, fields: fieldsByIndex.get(entry.componentIndex) },
  ]));
  const geometries = [...clones.values()].filter(entry => entry.fields.parentId === shape.componentIndex && VECTOR_GEOMETRY_TYPES.has(entry.sourceName));
  const paths = geometries.map(geometry => vectorPath(
    geometry,
    [...clones.values()].filter(entry => entry.fields.parentId === geometry.componentIndex),
  )).filter(Boolean);
  return compoundVectorPath(paths);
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

function lowerJoystickAnimationRemaps(animations) {
  for (const animation of animations) {
    const driverCurves = animation.curves.filter(curve => curve.target?.sourceName === 'Joystick' && (curve.property === 'x' || curve.property === 'y'));
    for (const driver of driverCurves) {
      const axis = driver.property;
      const drivenId = axis === 'x' ? driver.target.fields.xId : driver.target.fields.yId;
      const driven = Number.isSafeInteger(drivenId) ? animations[drivenId] : null;
      if (!driven) continue;
      const flag = axis === 'x' ? 1 : 2;
      const inverted = (Number(driver.target.fields.joystickFlags ?? 0) & flag) !== 0;
      for (const drivenCurve of driven.curves) {
        if (!coreTrackProperty(drivenCurve.property) || drivenCurve.keys.length === 0) continue;
        animation.curves.push({
          target: drivenCurve.target,
          property: drivenCurve.property,
          keys: driver.keys.map(key => {
            const normalized = Math.max(0, Math.min(1, ((inverted ? -key.value : key.value) + 1) / 2));
            return { frame: key.frame, time: key.time, value: curveAt(drivenCurve, normalized * driven.duration, drivenCurve.keys[0].value) };
          }),
        });
      }
    }
  }
}

function compilePausedStateMachineEntries(records, animations) {
  const output = []; let machine = null; let states = []; let entryIndex = -1; let entryTarget = null;
  for (const record of records) {
    if (record.visit.sourceName === 'StateMachine') {
      if (machine) finish();
      machine = { name: string(record.fields.name) ?? `state-machine-${output.length}` }; states = []; entryIndex = -1; entryTarget = null;
    } else if (!machine) continue;
    else if (record.visit.sourceName === 'StateMachineLayer') {
      states = []; entryIndex = -1; entryTarget = null;
    } else if (['ExitState', 'AnyState', 'EntryState', 'AnimationState'].includes(record.visit.sourceName)) {
      states.push(record); if (record.visit.sourceName === 'EntryState') entryIndex = states.length - 1;
    } else if (record.visit.sourceName === 'StateTransition' && entryIndex >= 0) {
      entryTarget = record.fields.stateToId;
    }
  }
  if (machine) finish();
  return output;
  function finish() {
    const target = Number.isSafeInteger(entryTarget) ? states[entryTarget] : null;
    if (target?.visit.sourceName === 'AnimationState') machine.initialAnimation = animations[target.fields.animationId]?.name;
    if (machine?.initialAnimation) output.push({ name: machine.name, initialAnimation: machine.initialAnimation, paused: true });
  }
}

function compileCapabilityArtifacts(report, objects, timeline, hierarchy = {}, resourceByAssetIndex = new Map()) {
  const records = report.objects.map((visit, index) => ({
    index, visit, object: objects.get(visit.neutralObjectId),
    fields: namedFields(objects.get(visit.neutralObjectId), visit),
  }));
  const artifacts = []; const featureLedger = []; const coverageByObjectId = new Map();
  const stateRecords = records.filter(record => STATE_MACHINE_SOURCE.test(record.visit.sourceName));
  if (stateRecords.some(record => record.visit.sourceName === 'StateMachine')) {
    const id = 'rive-state-machine-v2';
    artifacts.push({ id, capability: 'state-machine', representation: 'native-semantic', document: compileStateMachineV2Document(stateRecords, timeline) });
    for (const record of stateRecords) coverageByObjectId.set(record.visit.neutralObjectId, { capability: 'state-machine', artifactId: id });
    featureLedger.push({ feature: 'state-machine.metadata-projection-v2', capability: 'state-machine', representation: 'native-semantic', count: stateRecords.length, artifactId: id });
  }
  const interactionRecords = records.filter(record => INTERACTION_SOURCE.test(record.visit.sourceName));
  if (hierarchy.componentLists?.some(list => list.rows.length > 0)) {
    const id = 'rive-component-list-interaction-v1';
    artifacts.push({ id, capability: 'interaction', representation: 'native-semantic', document: compileComponentListInteractionDocument(hierarchy, records, resourceByAssetIndex) });
    for (const record of interactionRecords) coverageByObjectId.set(record.visit.neutralObjectId, { capability: 'interaction', artifactId: id });
    featureLedger.push({
      feature: 'interaction.component-list-pointer-audio', capability: 'interaction', representation: 'native-semantic',
      count: hierarchy.componentLists.reduce((sum, list) => sum + list.rows.length, 0), artifactId: id,
    });
  }
  if (hierarchy.hoverStates?.length > 0) {
    const id = 'rive-state-machine-hover-interaction-v1';
    artifacts.push({ id, capability: 'interaction', representation: 'native-semantic', document: compileStateMachineHoverInteractionDocument(hierarchy) });
    for (const record of interactionRecords) coverageByObjectId.set(record.visit.neutralObjectId, { capability: 'interaction', artifactId: id });
    featureLedger.push({
      feature: 'interaction.state-machine-listener-hover', capability: 'interaction', representation: 'native-semantic',
      count: hierarchy.hoverStates.length, artifactId: id,
    });
  }
  const dataRecords = records.filter(record => DATA_BINDING_SOURCE.test(record.visit.sourceName)
    && !coverageByObjectId.has(record.visit.neutralObjectId));
  if (dataRecords.some(record => record.visit.sourceName === 'ViewModel')) {
    const id = 'rive-data-binding-v1';
    artifacts.push({ id, capability: 'data-binding', representation: 'native-semantic', document: compileDataBindingDocument(dataRecords) });
    for (const record of dataRecords) coverageByObjectId.set(record.visit.neutralObjectId, { capability: 'data-binding', artifactId: id });
    featureLedger.push({ feature: 'data-binding.model-instance-executable', capability: 'data-binding', representation: 'native-semantic', count: dataRecords.length, artifactId: id });
  }
  return { artifacts, featureLedger, coverageByObjectId };
}

const STATE_MACHINE_SOURCE = /^(?:StateMachine|StateTransition|AnimationState|EntryState|ExitState|AnyState|NestedStateMachine|Transition(?:Bool|Number|Trigger|Value|ViewModel|Property).*)/u;
const DATA_BINDING_SOURCE = /^(?:ViewModel|DataBind|DataEnum|DataConverter|FormulaToken|BindableProperty|ListenerViewModel|PropertyViewModel)/u;
const INTERACTION_SOURCE = /^(?:StateMachineListener|ListenerAction|ListenerViewModel)/u;

export function compileComponentListInteractionDocument(hierarchy, records, resourceByAssetIndex) {
  const audioEvents = new Map(records.filter(record => record.visit.sourceName === 'AudioEvent')
    .map(record => {
      const resource = Number.isSafeInteger(record.fields.assetId) ? resourceByAssetIndex.get(record.fields.assetId) : undefined;
      return [string(record.fields.name), resource ? { resourceId: resource.resourceId, gain: finite(resource.volume) ?? 1 } : undefined];
    }));
  const targets = []; const listeners = [];
  for (const list of hierarchy.componentLists) {
    for (const row of list.rows) {
      const hoverOnly = row.interactionKind === 'hover-only';
      const origin = globalNodeOrigin(row.nodes.idle, hierarchy);
      const parentScale = globalNodeParentScale(row.nodes.idle, hierarchy);
      const targetId = `rive-list-row-${String(row.index).padStart(6, '0')}`;
      const argumentsValue = {
        row: row.index, sourceRow: row.sourceIndex, list: list.host,
        idleNode: row.nodes.idle, hoverNode: row.nodes.hover,
        openNode: row.nodes.open, openHoverNode: row.nodes.openHover,
        expandedNode: row.nodes.expanded, expandedHoverNode: row.nodes.expandedHover,
        baseX: row.baseX, baseY: row.baseY,
        collapsedHeight: row.collapsedHeight, openHeight: row.openHeight, expandedHeight: row.expandedHeight,
        ...(!hoverOnly ? audioArguments('hover', audioEvents.get('click_01')) : {}),
        ...(!hoverOnly ? audioArguments('click', audioEvents.get('open_01')) : {}),
        ...(!hoverOnly ? audioArguments('open', audioEvents.get('open_menu_02')) : {}),
        ...(!hoverOnly ? audioArguments('close', audioEvents.get('close_menu_01')) : {}),
      };
      targets.push({
        id: targetId, component: row.nodes.idle, order: row.index,
        transform: [1, 0, 0, 1, origin[0], origin[1]],
        hitArea: { kind: 'rect', rect: [0, 0, row.hitWidth * parentScale[0], row.expandedHeight * parentScale[1]] },
      });
      const rowListeners = [{
        id: `${targetId}-enter`, target: targetId, event: 'pointer-enter', phases: ['target'],
        actions: [
          { kind: 'custom', protocol: 'org.haiyue.rive-component-list@1', port: 'set-hover', arguments: { ...argumentsValue, active: true } },
          ...(!hoverOnly && audioEvents.get('click_01') ? [{ kind: 'audio', operation: 'play', target: audioEvents.get('click_01').resourceId }] : []),
        ],
      }, {
        id: `${targetId}-exit`, target: targetId, event: 'pointer-exit', phases: ['target'],
        actions: [{ kind: 'custom', protocol: 'org.haiyue.rive-component-list@1', port: 'set-hover', arguments: { ...argumentsValue, active: false } }],
      }];
      if (!hoverOnly) rowListeners.push({
        id: `${targetId}-click`, target: targetId, event: 'click', phases: ['target'], pointerButton: 0,
        actions: [{ kind: 'custom', protocol: 'org.haiyue.rive-component-list@1', port: 'advance-open', arguments: argumentsValue }],
      });
      listeners.push(...rowListeners);
    }
  }
  return {
    format: 'haiyue-interaction', version: 1, extension: 'org.haiyue.interaction@1', dragThreshold: 4,
    targets, listeners,
  };
}

export function compileStateMachineHoverInteractionDocument(hierarchy) {
  const targets = []; const listeners = [];
  const runtimeNodes = new Set(hierarchy.entries
    .filter(entry => entry.nodeEligible !== false)
    .map(entry => entry.objectId));
  for (const [index, state] of hierarchy.hoverStates.entries()) {
    const targetId = `rive-state-machine-hover-${String(index).padStart(6, '0')}`;
    const origin = globalNodeOrigin(state.hitNode, hierarchy);
    const parentScale = globalNodeParentScale(state.hitNode, hierarchy);
    const width = positive(state.width, 1) * parentScale[0];
    const height = positive(state.height, 1) * parentScale[1];
    const idleNodes = variantRuntimeRoots('rive-sm-idle::');
    const hoverNodes = variantRuntimeRoots('rive-sm-hover::');
    const args = {
      idleNode: state.idleNode, hoverNode: state.hoverNode,
      ...(idleNodes.length > 1 ? { idleNodes } : {}),
      ...(hoverNodes.length > 1 ? { hoverNodes } : {}),
    };
    targets.push({
      id: targetId, component: state.hitNode, order: index,
      transform: [1, 0, 0, 1, origin[0], origin[1]],
      hitArea: { kind: 'rect', rect: [0, 0, width, height] },
    });
    listeners.push({
      id: `${targetId}-enter`, target: targetId, event: 'pointer-enter', phases: ['target'],
      actions: [{ kind: 'custom', protocol: 'org.haiyue.rive-state-machine-hover@1', port: 'set-hover', arguments: { ...args, active: true } }],
    }, {
      id: `${targetId}-exit`, target: targetId, event: 'pointer-exit', phases: ['target'],
      actions: [{ kind: 'custom', protocol: 'org.haiyue.rive-state-machine-hover@1', port: 'set-hover', arguments: { ...args, active: false } }],
    });
  }
  return {
    format: 'haiyue-interaction', version: 1, extension: 'org.haiyue.interaction@1', dragThreshold: 4,
    targets, listeners,
  };

  function variantRuntimeRoots(prefix) {
    return hierarchy.entries
      .filter(entry => entry.nodeEligible !== false && entry.objectId.startsWith(prefix))
      .filter(entry => {
        const parent = hierarchy.parentNodeByObjectId.get(entry.objectId);
        return !parent || !runtimeNodes.has(parent) || !parent.startsWith(prefix);
      })
      .map(entry => entry.objectId);
  }
}

function audioArguments(prefix, audio) {
  return audio ? { [`${prefix}Audio`]: audio.resourceId, [`${prefix}Gain`]: audio.gain } : {};
}

export function finalizeComponentListMetrics(hierarchy) {
  for (const list of hierarchy.componentLists ?? []) {
    for (const row of list.rows ?? []) {
      row.openHeight = variantHeight(row.nodes.open, row.openHeight);
      row.expandedHeight = variantHeight(row.nodes.expanded, row.expandedHeight);

      function variantHeight(nodeId, fallback) {
        const root = hierarchy.entries.find(entry => entry.objectId === nodeId);
        if (!root) return fallback;
        const content = hierarchy.entries.find(entry => entry.sourceName === 'LayoutComponent'
          && hierarchy.parentNodeByObjectId.get(entry.objectId) === root.objectId);
        return Math.max(fallback, positive(content?.fields.height, 0) * positive(root.fields.scaleY, 1));
      }
    }
  }
}

export function finalizeComponentListHitWidths(hierarchy, vectorComponents) {
  for (const list of hierarchy.componentLists ?? []) {
    for (const row of list.rows ?? []) {
      const root = hierarchy.entries.find(entry => entry.objectId === row.nodes.expanded);
      if (!root) continue;
      const widths = hierarchy.entries
        .filter(entry => entry.scopeKey === root.scopeKey)
        .flatMap(entry => vectorComponents.get(entry.objectId) ?? [])
        .filter(component => component.commands === 'MLLLZ' && component.values?.length === 8)
        .map(component => Math.abs(component.values[2] - component.values[0]));
      if (widths.length > 0) row.hitWidth = Math.max(row.hitWidth, ...widths);
    }
  }
}

function globalNodeOrigin(nodeId, hierarchy) {
  const byId = new Map(hierarchy.entries.map(entry => [entry.objectId, entry]));
  const memo = new Map();
  const matrix = id => {
    if (memo.has(id)) return memo.get(id);
    const entry = byId.get(id); if (!entry) return [1, 0, 0, 1, 0, 0];
    const rotation = finite(entry.fields.rotation) ?? 0;
    const scaleX = finite(entry.fields.scaleX) ?? 1; const scaleY = finite(entry.fields.scaleY) ?? 1;
    const cosine = Math.cos(rotation); const sine = Math.sin(rotation);
    const local = [cosine * scaleX, sine * scaleX, -sine * scaleY, cosine * scaleY, finite(entry.fields.x) ?? 0, finite(entry.fields.y) ?? 0];
    const parent = hierarchy.parentNodeByObjectId.get(id);
    const value = parent ? multiplyAffine(matrix(parent), local) : local;
    memo.set(id, value); return value;
  };
  const value = matrix(nodeId); return [value[4], value[5]];
}

function globalNodeParentScale(nodeId, hierarchy) {
  const parent = hierarchy.parentNodeByObjectId.get(nodeId);
  if (!parent) return [1, 1];
  const byId = new Map(hierarchy.entries.map(entry => [entry.objectId, entry]));
  const memo = new Map();
  const matrix = id => {
    if (memo.has(id)) return memo.get(id);
    const entry = byId.get(id); if (!entry) return [1, 0, 0, 1, 0, 0];
    const rotation = finite(entry.fields.rotation) ?? 0;
    const scaleX = finite(entry.fields.scaleX) ?? 1; const scaleY = finite(entry.fields.scaleY) ?? 1;
    const cosine = Math.cos(rotation); const sine = Math.sin(rotation);
    const local = [cosine * scaleX, sine * scaleX, -sine * scaleY, cosine * scaleY, finite(entry.fields.x) ?? 0, finite(entry.fields.y) ?? 0];
    const ancestor = hierarchy.parentNodeByObjectId.get(id);
    const value = ancestor ? multiplyAffine(matrix(ancestor), local) : local;
    memo.set(id, value); return value;
  };
  const value = matrix(parent);
  return [Math.hypot(value[0], value[1]), Math.hypot(value[2], value[3])];
}

function multiplyAffine(left, right) {
  return [
    left[0] * right[0] + left[2] * right[1], left[1] * right[0] + left[3] * right[1],
    left[0] * right[2] + left[2] * right[3], left[1] * right[2] + left[3] * right[3],
    left[0] * right[4] + left[2] * right[5] + left[4], left[1] * right[4] + left[3] * right[5] + left[5],
  ];
}

function compileStateMachineV2Document(records, timeline) {
  const channels = []; const clipTracks = [];
  for (const [index, track] of timeline.tracks.entries()) {
    const vector = track.property === 'position' || track.property === 'scale';
    const channelId = `channel-${String(index).padStart(6, '0')}`;
    channels.push({
      id: channelId, target: track.node, path: `transform.${track.property}`,
      family: 'transform', valueKind: vector ? 'vector' : 'number', ...(vector ? { valueSize: 2 } : {}),
      ...(track.property === 'rotation' ? { numericMode: 'angle-radians' } : {}), policy: 'override',
    });
    const size = vector ? 2 : 1;
    const keys = track.times.map((time, keyIndex) => ({
      time: Math.max(0, Math.min(timeline.duration, time)),
      value: vector ? track.values.slice(keyIndex * size, keyIndex * size + size) : track.values[keyIndex],
    })).filter((key, keyIndex, values) => keyIndex === 0 || key.time > values[keyIndex - 1].time);
    if (keys.length === 0) continue;
    for (let keyIndex = 0; keyIndex < keys.length - 1; keyIndex++) keys[keyIndex].interpolation = { kind: 'linear' };
    clipTracks.push({ id: `track-${String(index).padStart(6, '0')}`, channel: channelId, keys });
  }
  const inputs = records.filter(record => ['StateMachineNumber', 'StateMachineBool', 'StateMachineTrigger'].includes(record.visit.sourceName)).map((record, index) => {
    const id = `input-${String(index).padStart(6, '0')}-${safeIdentifier(record.fields.name, record.visit.sourceName)}`;
    if (record.visit.sourceName === 'StateMachineTrigger') return { id, type: 'trigger' };
    if (record.visit.sourceName === 'StateMachineBool') return { id, type: 'boolean', defaultValue: record.fields.value === true };
    return { id, type: 'number', defaultValue: finite(record.fields.value) ?? 0 };
  });
  const machineRecords = records.filter(record => record.visit.sourceName === 'StateMachine');
  const clipId = 'rive-composed-timeline';
  return {
    format: 'haiyue-animation-state-machine@2', extension: 'org.haiyue.animation-state-machine@2',
    channels,
    clips: [{ id: clipId, name: 'Rive composed timeline', duration: timeline.duration, tracks: clipTracks }],
    stateMachines: machineRecords.map((record, index) => {
      const stateId = `state-${String(index).padStart(6, '0')}`;
      return {
        id: `machine-${String(index).padStart(6, '0')}-${safeIdentifier(record.fields.name, 'rive')}`,
        inputs,
        layers: [{
          id: `layer-${String(index).padStart(6, '0')}`, order: 0,
          states: [{ id: stateId, motion: { kind: 'clip', clip: clipId, playback: 'loop' } }],
          transitions: [{ id: `entry-${String(index).padStart(6, '0')}`, from: '@entry', to: stateId, conditionGroups: [], duration: 0 }],
        }],
      };
    }),
  };
}

function compileDataBindingDocument(records) {
  const properties = []; const values = {};
  for (const [index, record] of records.entries()) {
    const id = `neutral-${String(index).padStart(6, '0')}`;
    const value = executableDataValue(record);
    properties.push({ id, kind: value.kind, defaultValue: value.value });
    values[id] = value.value;
  }
  const modelId = 'rive-neutral-data-model'; const instanceId = 'rive-neutral-data-instance';
  return {
    format: 'haiyue-data-binding', version: 1, extension: 'org.haiyue.data-binding@1',
    enums: [],
    models: [{ id: modelId, properties, defaultInstance: instanceId }],
    instances: [{ id: instanceId, model: modelId, scope: 'default', values }],
    converters: [], propertyGroups: [], bindings: [],
    components: [{ id: 'rive-neutral-data-component', stateful: true, model: modelId, exposedProperties: properties.map(property => property.id) }],
  };
}

function executableDataValue(record) {
  const source = record.visit.sourceName; const value = record.fields.propertyValue;
  if (/Color$/u.test(source) && Array.isArray(value) && value.length === 4) return { kind: 'color', value: value.map(channel => Math.max(0, Math.min(1, finite(channel) ?? 0))) };
  if (/(?:Boolean|Bool)$/u.test(source)) return { kind: 'boolean', value: value === true };
  if (/Trigger$/u.test(source)) return { kind: 'trigger', value: false };
  if (/(?:Number|Enum|SymbolListIndex)$/u.test(source)) return { kind: /(?:Enum|SymbolListIndex)$/u.test(source) ? 'integer' : 'number', value: /(?:Enum|SymbolListIndex)$/u.test(source) ? Math.trunc(finite(value) ?? 0) : finite(value) ?? 0 };
  if (/String$/u.test(source)) return { kind: 'string', value: typeof value === 'string' ? value : '' };
  if (/(?:AssetImage|Artboard)$/u.test(source) && Number.isSafeInteger(value)) return { kind: /Artboard$/u.test(source) ? 'artboard' : 'image', value: `${/Artboard$/u.test(source) ? 'artboard' : 'image'}-${value}` };
  return { kind: 'string', value: stableRecordValue(record.fields) };
}

function stableRecordValue(value) {
  return JSON.stringify(Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right))), (_key, item) => {
    if (item?.type === 'bytes') return { type: 'bytes', byteLength: item.byteLength, base64: item.base64 };
    return item;
  });
}

function safeIdentifier(value, fallback) {
  const text = typeof value === 'string' && value.length > 0 ? value : fallback;
  return text.replace(/[^A-Za-z0-9_.:-]+/gu, '-').replace(/^-+|-+$/gu, '') || 'rive';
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

export function curveAt(curve, time, fallback) {
  if (!curve?.keys?.length) return fallback;
  const keys = curve.keys;
  if (time <= keys[0].time) return keys[0].value;
  for (let index = 1; index < keys.length; index++) {
    const right = keys[index]; const left = keys[index - 1];
    if (time <= right.time) {
      const span = Math.max(1e-9, right.time - left.time);
      const linearProgress = (time - left.time) / span;
      const progress = left.interpolationType === 0
        ? 0
        : left.interpolationType === 2 && left.easing
          ? cubicBezierProgress(linearProgress, left.easing)
          : linearProgress;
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

export function rivePointerHoverProfile(records, animations, selectedStateMachine) {
  const listeners = [];
  for (let index = 0; index < records.length; index++) {
    const record = records[index];
    if (record.visit.sourceName !== 'StateMachineListenerSingle') continue;
    const action = records.slice(index + 1).find(candidate =>
      candidate.visit.sourceName === 'ListenerBoolChange'
      || candidate.visit.sourceName === 'StateMachineListenerSingle');
    if (action?.visit.sourceName !== 'ListenerBoolChange') continue;
    listeners.push({
      targetId: record.fields.targetId,
      exit: record.fields.listenerTypeValue === 1,
      inputId: action.fields.inputId,
      value: action.fields.value === undefined ? true : action.fields.value === true || action.fields.value === 1,
    });
  }
  const pair = listeners.find(listener => !listener.exit && listeners.some(candidate =>
    candidate.exit && candidate.targetId === listener.targetId && candidate.inputId === listener.inputId));
  if (!pair || !Number.isSafeInteger(pair.targetId) || !Number.isSafeInteger(pair.inputId)) return undefined;

  const machines = []; let machine = null; let layer = null; let currentState = null; let transition = null;
  for (const record of records) {
    const source = record.visit.sourceName;
    if (source === 'StateMachine') {
      machine = { name: string(record.fields.name), inputs: [], layers: [] };
      machines.push(machine); layer = null; currentState = null; transition = null;
    } else if (!machine) continue;
    else if (source === 'StateMachineBool' || source === 'StateMachineNumber' || source === 'StateMachineTrigger') {
      machine.inputs.push({ type: source, name: string(record.fields.name) });
    } else if (source === 'StateMachineLayer') {
      layer = { states: [], transitions: [] }; machine.layers.push(layer); currentState = null; transition = null;
    } else if (layer && ['ExitState', 'AnyState', 'EntryState', 'AnimationState'].includes(source)) {
      currentState = layer.states.length; layer.states.push(record); transition = null;
    } else if (layer && source === 'StateTransition' && currentState !== null && Number.isSafeInteger(record.fields.stateToId)) {
      transition = { from: currentState, to: record.fields.stateToId, condition: null };
      layer.transitions.push(transition);
    } else if (transition && source === 'TransitionBoolCondition') {
      const authored = record.fields.value ?? record.fields.opValue;
      transition.condition = {
        kind: 'boolean', inputId: record.fields.inputId,
        value: record.fields.value !== undefined
          ? authored === true || authored === 1
          : record.fields.opValue !== 1,
      };
    } else if (transition && /^Transition.+Condition$/u.test(source)) {
      transition.condition = { kind: 'other', inputId: record.fields.inputId };
    }
  }
  const candidates = machines.filter(value => value.inputs[pair.inputId]?.type === 'StateMachineBool');
  const selected = selectedStateMachine
    ? candidates.find(value => value.name === selectedStateMachine)
    : candidates[0];
  if (!selected) return undefined;
  const parallelAnimations = []; let idleAnimations = []; let hoverAnimations = [];
  for (const candidate of selected.layers) {
    const entry = candidate.states.findIndex(state => state.visit.sourceName === 'EntryState');
    const entryTransition = candidate.transitions.find(value => value.from === entry);
    const initialIndex = entryTransition?.to ?? candidate.states.findIndex(state => state.visit.sourceName === 'AnimationState');
    const initialName = animationName(candidate.states[initialIndex]);
    const boolTransitions = candidate.transitions.filter(value => value.condition?.kind === 'boolean' && value.condition.inputId === pair.inputId);
    if (boolTransitions.length === 0) {
      if (initialName && !candidate.transitions.some(value => value.condition)) parallelAnimations.push(initialName);
      continue;
    }
    if (initialName) idleAnimations = [initialName];
    const enter = boolTransitions.find(value => value.condition.value === pair.value) ?? boolTransitions[0];
    const leave = boolTransitions.find(value => value.condition.value !== pair.value);
    hoverAnimations = transitionSequence(candidate, enter);
    const leaveAnimations = transitionSequence(candidate, leave);
    if (leaveAnimations.length > 0) idleAnimations = [...leaveAnimations, ...idleAnimations];
  }
  if (hoverAnimations.length === 0) return undefined;
  return {
    machine: selected.name, targetId: pair.targetId, inputId: pair.inputId,
    idleAnimations: [...new Set(idleAnimations)], hoverAnimations: [...new Set(hoverAnimations)],
    parallelAnimations: [...new Set(parallelAnimations)],
  };

  function animationName(state) {
    if (state?.visit.sourceName !== 'AnimationState' || !Number.isSafeInteger(state.fields.animationId)) return undefined;
    return animations[state.fields.animationId]?.name;
  }
  function transitionSequence(candidate, first) {
    if (!first) return [];
    const output = []; const visited = new Set(); let stateIndex = first.to;
    while (Number.isSafeInteger(stateIndex) && !visited.has(stateIndex) && output.length < 8) {
      visited.add(stateIndex);
      const name = animationName(candidate.states[stateIndex]); if (name) output.push(name);
      const next = candidate.transitions.find(value => value.from === stateIndex && !value.condition);
      stateIndex = next?.to;
    }
    return output;
  }
}

export function riveNumberStateMachineProfile(records, animations, selectedStateMachine) {
  const machines = []; let machine = null; let layer = null; let currentState = null; let transition = null;
  for (const record of records) {
    const source = record.visit.sourceName;
    if (source === 'StateMachine') {
      machine = { name: string(record.fields.name), inputs: [], layers: [] };
      machines.push(machine); layer = null; currentState = null; transition = null;
    } else if (!machine) continue;
    else if (source === 'StateMachineBool' || source === 'StateMachineNumber' || source === 'StateMachineTrigger') {
      machine.inputs.push({ type: source, name: string(record.fields.name), value: finite(record.fields.value) });
    } else if (source === 'StateMachineLayer') {
      layer = { states: [], transitions: [] }; machine.layers.push(layer); currentState = null; transition = null;
    } else if (layer && ['ExitState', 'AnyState', 'EntryState', 'AnimationState'].includes(source)) {
      currentState = layer.states.length; layer.states.push(record); transition = null;
    } else if (layer && source === 'StateTransition' && currentState !== null && Number.isSafeInteger(record.fields.stateToId)) {
      transition = { from: currentState, to: record.fields.stateToId, condition: null };
      layer.transitions.push(transition);
    } else if (transition && source === 'TransitionNumberCondition') {
      transition.condition = {
        kind: 'number', inputId: record.fields.inputId, value: finite(record.fields.value),
      };
    } else if (transition && /^Transition.+Condition$/u.test(source)) {
      transition.condition = { kind: 'other', inputId: record.fields.inputId };
    }
  }
  const selected = selectedStateMachine
    ? machines.find(value => value.name === selectedStateMachine)
    : machines.find(value => value.inputs.some(input => input.type === 'StateMachineNumber'));
  if (!selected) return undefined;
  for (let inputId = 0; inputId < selected.inputs.length; inputId++) {
    const input = selected.inputs[inputId];
    if (input.type !== 'StateMachineNumber' || !input.name) continue;
    const variants = [];
    for (const candidate of selected.layers) {
      for (const candidateTransition of candidate.transitions) {
        if (candidateTransition.condition?.kind !== 'number'
          || candidateTransition.condition.inputId !== inputId
          || !Number.isFinite(candidateTransition.condition.value)) continue;
        if (candidate.states[candidateTransition.from]?.visit.sourceName !== 'AnyState') continue;
        const target = candidate.states[candidateTransition.to];
        if (target?.visit.sourceName !== 'AnimationState' || !Number.isSafeInteger(target.fields.animationId)) continue;
        const animation = animations[target.fields.animationId]?.name;
        if (animation && !variants.some(value => value.value === candidateTransition.condition.value)) {
          variants.push({ value: candidateTransition.condition.value, animation });
        }
      }
    }
    if (variants.length > 0) {
      variants.sort((left, right) => left.value - right.value);
      return { machine: selected.name, input: input.name, inputId, defaultValue: input.value, variants };
    }
  }
  return undefined;
}

function rivePointerHoverProfileForArtboard(report, objects, artboardObjectId, selectedStateMachine) {
  const records = selectedArtboardVisits(report, artboardObjectId).map(visit => ({
    visit, fields: namedFields(objects.get(visit.neutralObjectId), visit),
  }));
  const animations = records.filter(record => record.visit.sourceName === 'LinearAnimation')
    .map(record => ({ name: string(record.fields.name) }));
  return rivePointerHoverProfile(records, animations, selectedStateMachine);
}

function riveNumberStateMachineProfileForArtboard(report, objects, artboardObjectId, selectedStateMachine) {
  const records = selectedArtboardVisits(report, artboardObjectId).map(visit => ({
    visit, fields: namedFields(objects.get(visit.neutralObjectId), visit),
  }));
  const animations = records.filter(record => record.visit.sourceName === 'LinearAnimation')
    .map(record => ({ name: string(record.fields.name) }));
  return riveNumberStateMachineProfile(records, animations, selectedStateMachine);
}

async function buildExpandedComponentHierarchy(report, objects, artboardObjectIds, artboardObjectId, selectedAnimation, selectedStateMachine) {
  const entries = [];
  const parentNodeByObjectId = new Map();
  const componentLists = [];
  const genericListLayouts = [];
  const animationScopes = [];
  const hoverCandidates = [];
  let interactionRowIndex = 0;
  const artboardIndex = new Map(artboardObjectIds.map((id, index) => [index, id]));
  const listPlan = componentListPlan(report, objects, artboardObjectIds, artboardObjectId);
  const viewModels = defaultViewModelRuntime(report, objects, artboardObjectIds);
  const rootHoverProfile = listPlan
    ? undefined
    : rivePointerHoverProfileForArtboard(report, objects, artboardObjectId, selectedStateMachine);
  const rootNumberProfile = listPlan
    ? undefined
    : riveNumberStateMachineProfileForArtboard(report, objects, artboardObjectId, selectedStateMachine);
  let hoverStates = [];
  const numberInputBuilder = rootNumberProfile ? {
    initialIdleNodes: [], initialHoverNodes: [],
    variants: new Map(rootNumberProfile.variants.map(value => [value.value, {
      value: value.value, animation: value.animation, idleNodes: [], hoverNodes: [],
    }])),
  } : null;
  if (rootHoverProfile) {
    const idlePrefix = 'rive-sm-idle::'; const hoverPrefix = 'rive-sm-hover::';
    await expand(artboardObjectId, idlePrefix, undefined, new Set(), 0, {
      skipGenericLists: Boolean(listPlan), rootOpacity: 1, hoverVariant: false, lowerStateMachineHover: true,
      hoverInteractionCandidate: true, numberInputMode: 'idle',
    }, selectedAnimation);
    await expand(artboardObjectId, hoverPrefix, undefined, new Set(), 0, {
      skipGenericLists: Boolean(listPlan), rootOpacity: 0, hoverVariant: true, lowerStateMachineHover: true,
      hoverInteractionCandidate: true, numberInputMode: 'hover',
    }, selectedAnimation);
    const hit = hoverCandidates.filter(value => value.variant === false).sort((left, right) => right.depth - left.depth)[0];
    if (hit) hoverStates = [{
      idleNode: `${idlePrefix}${artboardObjectId}`, hoverNode: `${hoverPrefix}${artboardObjectId}`,
      hitNode: hit.scopeRoot, width: hit.width, height: hit.height,
    }];
  } else {
    await expand(artboardObjectId, '', undefined, new Set(), 0, {
      skipGenericLists: Boolean(listPlan), numberInputMode: 'idle',
    }, selectedAnimation);
  }
  if (listPlan) {
    const hosts = entries.filter(value => value.instanceDepth === 0 && value.sourceName === 'ArtboardComponentList');
    for (const host of hosts) {
      const rows = [];
      const parent = localEntry(entries, host, host.fields.parentId);
      const templateFields = namedFields(objects.get(listPlan.templateArtboardId), report.objects.find(value => value.neutralObjectId === listPlan.templateArtboardId));
      const templateWidth = positive(templateFields.width, 1);
      const templateHeight = positive(templateFields.height, 1);
      const scale = parent ? Math.min(1, positive(parent.fields.width, templateWidth) / templateWidth) : 1;
      const parentStyle = parent ? localEntry(entries, parent, parent.fields.styleId) : null;
      const gap = finite(parentStyle?.fields.gapVertical) ?? 0;
      for (let index = 0; index < listPlan.items.length; index++) {
        const item = listPlan.items[index];
        const baseX = 0; const baseY = index * (listPlan.itemHeight * scale + gap);
        const rowPrefix = `${host.objectId}::list-${String(index).padStart(6, '0')}::`;
      const variants = [
        { key: 'idle', animation: undefined, opacity: 1 },
        { key: 'hover', animation: 'hover_ON', opacity: 0 },
        { key: 'open', animation: 'click', opacity: 0 },
        { key: 'openHover', animation: ['hover_ON', 'click'], opacity: 0 },
        { key: 'expanded', animation: ['click', 'click_open'], opacity: 0 },
        { key: 'expandedHover', animation: ['hover_ON', 'click', 'click_open'], opacity: 0 },
        ];
        const nodes = {};
        for (const variant of variants) {
          const prefix = `${rowPrefix}${variant.key}::`;
          nodes[variant.key] = `${prefix}${listPlan.templateArtboardId}`;
          await expand(
            listPlan.templateArtboardId, prefix, host.objectId, new Set([artboardObjectId]), 1,
            {
              rootX: baseX, rootY: baseY, rootScale: scale, rootOpacity: variant.opacity,
              rootLayoutWidth: positive(parent?.fields.width, templateWidth),
              dynamicNestedArtboardIndex: item.artboardIndex, viewModelValues: item.values,
              viewModelPropertyNames: listPlan.propertyNames, componentListTemplate: true,
            },
            variant.animation,
          );
        }
        rows.push({
          index: interactionRowIndex++, sourceIndex: index, nodes, baseX, baseY,
          collapsedHeight: listPlan.itemHeight * scale,
          openHeight: listPlan.itemHeight * scale,
          expandedHeight: templateHeight * scale,
          hitWidth: templateWidth * scale,
        });
      }
      componentLists.push({ host: host.objectId, gap, rows });
    }
  }
  const numberInputStates = rootNumberProfile && numberInputBuilder
    && [...numberInputBuilder.variants.values()].some(value => value.idleNodes.length > 0 || value.hoverNodes.length > 0)
    ? [{
      machine: rootNumberProfile.machine, input: rootNumberProfile.input, inputId: rootNumberProfile.inputId,
      ...(rootNumberProfile.defaultValue !== undefined ? { defaultValue: rootNumberProfile.defaultValue } : {}),
      initialIdleNodes: numberInputBuilder.initialIdleNodes,
      initialHoverNodes: numberInputBuilder.initialHoverNodes,
      variants: [...numberInputBuilder.variants.values()],
    }]
    : [];
  return { artboardObjectId, entries, parentNodeByObjectId, componentLists, genericListLayouts, animationScopes, hoverStates, numberInputStates };

  function variantRuntimeRoots(prefix) {
    const runtimeNodes = new Set(entries.filter(entry => entry.nodeEligible !== false).map(entry => entry.objectId));
    return entries
      .filter(entry => entry.nodeEligible !== false && (prefix === '' ? !entry.objectId.startsWith('rive-sm-number-') : entry.objectId.startsWith(prefix)))
      .filter(entry => {
        const parent = parentNodeByObjectId.get(entry.objectId);
        return !parent || !runtimeNodes.has(parent) || (prefix !== '' && !parent.startsWith(prefix));
      })
      .map(entry => entry.objectId);
  }

  async function expand(targetArtboardId, prefix, hostId, ancestry, depth, options, activeAnimation) {
    if (depth > 128) throw new Error('Nested artboard depth exceeded 128.');
    if (ancestry.has(targetArtboardId)) throw new Error(`Nested artboard cycle includes ${targetArtboardId}.`);
    const nextAncestry = new Set(ancestry); nextAncestry.add(targetArtboardId);
    const local = await buildComponentHierarchy(report, objects, targetArtboardId);
    const transparentBackdropIds = options.componentListTemplate
      ? componentListTransparentBackdropIds(local)
      : new Set();
    const viewModelContext = options.viewModelContext ?? viewModels.contextForArtboard(targetArtboardId);
    const viewModelValues = options.viewModelValues ?? viewModelContext?.values;
    const propertyNames = options.viewModelPropertyNames ?? viewModelContext?.propertyNames;
    const hoverProfile = options.lowerStateMachineHover
      ? rivePointerHoverProfileForArtboard(report, objects, targetArtboardId)
      : undefined;
    const profileAnimations = hoverProfile
      ? (options.hoverVariant ? hoverProfile.hoverAnimations : [])
      : [];
    await applySelectedAnimationOverrides(
      local, report, objects, targetArtboardId,
      [...(Array.isArray(activeAnimation) ? activeAnimation : [activeAnimation]), ...profileAnimations].filter(value => typeof value === 'string'),
      viewModelValues,
      propertyNames,
    );
    applyDrawableVisibility(local);
    applyViewModelText(local, viewModelValues, report, objects, propertyNames);
    applyDisplaySelection(local);
    applyViewModelSoloSelection(local, viewModelContext);
    applySoloSelection(local);
    if (viewModelValues) applyComponentListLayout(local);
    const idByLocal = new Map(local.entries.map(entry => [entry.objectId, prefix ? `${prefix}${entry.objectId}` : entry.objectId]));
    const clones = local.entries.map(entry => ({
      ...entry,
      runtimeVariant: options.runtimeVariant === true,
      suppressComponentListBackdrop: transparentBackdropIds.has(entry.objectId),
      objectId: idByLocal.get(entry.objectId),
      sourceObjectId: entry.sourceObjectId ?? entry.objectId,
      scopeKey: `${prefix || 'root:'}${targetArtboardId}`,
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
        ...(entry.sourceName === 'Artboard' && options.rootOpacity !== undefined ? { opacity: options.rootOpacity } : {}),
      },
    }));
    const scopeRoot = idByLocal.get(targetArtboardId);
    if (hoverProfile && scopeRoot && options.hoverInteractionCandidate === true) {
      const rootFields = clones.find(clone => clone.objectId === scopeRoot)?.fields ?? {};
      hoverCandidates.push({
        variant: options.hoverVariant === true, depth, scopeRoot,
        width: positive(rootFields.width, 1), height: positive(rootFields.height, 1),
      });
    }
    const runtimeSequence = hoverProfile
      ? (options.hoverVariant ? hoverProfile.hoverAnimations : [])
      : [];
    const runtimeExitSequence = hoverProfile && options.hoverVariant ? hoverProfile.idleAnimations : [];
    const runtimeParallel = hoverProfile?.parallelAnimations ?? [];
    if (runtimeSequence.length > 0 || runtimeExitSequence.length > 0 || runtimeParallel.length > 0) {
      animationScopes.push({
        artboardObjectId: targetArtboardId,
        nodeByComponentIndex: new Map(clones.map(clone => [clone.componentIndex, clone])),
        sequence: runtimeSequence, exitSequence: runtimeExitSequence, parallel: runtimeParallel,
        ...(Number.isFinite(options.numberInputValue) ? { numberInputValue: options.numberInputValue } : {}),
      });
    }
    orderInventoryHostClones(clones, local, targetArtboardId);
    for (const clone of clones) {
      entries.push(clone);
      const localParent = local.parentNodeByObjectId.get(clone.sourceObjectId);
      const parent = localParent ? idByLocal.get(localParent) : clone.sourceName === 'Artboard' ? hostId : undefined;
      if (parent) parentNodeByObjectId.set(clone.objectId, parent);
    }
    const expandable = clones.filter(clone => clone.nodeEligible !== false && NESTED_ARTBOARD_TYPES.has(clone.sourceName));
    orderInventoryBackdrop(expandable, targetArtboardId);
    const nestedModelOccurrences = new Map();
    for (const clone of expandable) {
      const nestedIndex = Number.isSafeInteger(clone.fields.artboardId)
        ? clone.fields.artboardId
        : options.dynamicNestedArtboardIndex;
      if (!Number.isSafeInteger(nestedIndex)) continue;
      const nestedArtboardId = artboardIndex.get(nestedIndex);
      if (!nestedArtboardId) continue;
      const nestedAnimation = nestedAnimationName(local, clone.sourceObjectId, report, objects, nestedArtboardId, activeAnimation);
      const nestedModelId = viewModels.modelIdForArtboard(nestedArtboardId);
      const nestedOccurrence = Number.isSafeInteger(nestedModelId) ? nestedModelOccurrences.get(nestedModelId) ?? 0 : 0;
      if (Number.isSafeInteger(nestedModelId)) nestedModelOccurrences.set(nestedModelId, nestedOccurrence + 1);
      const nestedViewModelContext = viewModels.nestedContextForArtboard(viewModelContext, nestedArtboardId, nestedOccurrence);
      const nestedOptions = clone.sourceName === 'NestedArtboardLeaf'
        ? nestedLeafLayoutOptions(local, clone, nestedArtboardId)
        : {};
      nestedOptions.hoverVariant = options.hoverVariant === true;
      nestedOptions.lowerStateMachineHover = options.lowerStateMachineHover === true;
      nestedOptions.hoverInteractionCandidate = options.hoverInteractionCandidate === true;
      nestedOptions.runtimeVariant = options.runtimeVariant === true;
      if (Number.isFinite(options.numberInputValue)) nestedOptions.numberInputValue = options.numberInputValue;
      if (nestedViewModelContext) nestedOptions.viewModelContext = nestedViewModelContext;
      const nestedPrefix = `${clone.objectId}::`;
      await expand(nestedArtboardId, nestedPrefix, clone.objectId, nextAncestry, depth + 1, nestedOptions, nestedAnimation);
      if (depth === 0 && rootNumberProfile && numberInputBuilder && options.numberInputMode) {
        const branches = [];
        for (const [index, variant] of rootNumberProfile.variants.entries()) {
          const variantLocal = {
            ...local,
            entries: local.entries.map(entry => ({ ...entry, fields: { ...entry.fields } })),
          };
          await applySelectedAnimationOverrides(
            variantLocal, report, objects, targetArtboardId, variant.animation,
            viewModelValues, propertyNames,
          );
          const animation = nestedAnimationName(
            variantLocal, clone.sourceObjectId, report, objects, nestedArtboardId, variant.animation,
          );
          if (animation) branches.push({ index, variant, animation });
        }
        if (new Set(branches.map(value => value.animation)).size > 1) {
          const initialRoots = variantRuntimeRoots(nestedPrefix);
          const initialKey = options.numberInputMode === 'hover' ? 'initialHoverNodes' : 'initialIdleNodes';
          numberInputBuilder[initialKey].push(...initialRoots);
          for (const branch of branches) {
            const variantPrefix = `${clone.objectId}::rive-sm-number-${String(branch.index).padStart(6, '0')}::`;
            await expand(nestedArtboardId, variantPrefix, clone.objectId, nextAncestry, depth + 1, {
              ...nestedOptions, rootOpacity: 0, hoverInteractionCandidate: false, runtimeVariant: true,
              numberInputValue: branch.variant.value,
            }, branch.animation);
            const variantState = numberInputBuilder.variants.get(branch.variant.value);
            const variantKey = options.numberInputMode === 'hover' ? 'hoverNodes' : 'idleNodes';
            variantState[variantKey].push(...variantRuntimeRoots(variantPrefix));
          }
        }
      }
    }
    if (!options.skipGenericLists) await expandGenericLists(local, idByLocal, targetArtboardId, viewModelContext, nextAncestry, depth);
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

  async function expandGenericLists(local, idByLocal, targetArtboardId, viewModelContext, ancestry, depth) {
    if (!viewModelContext) return;
    const hosts = local.entries.filter(value => value.nodeEligible !== false && value.sourceName === 'ArtboardComponentList');
    const properties = viewModelContext.listProperties;
    for (let hostIndex = 0; hostIndex < hosts.length; hostIndex++) {
      const host = hosts[hostIndex];
      const property = properties[hostIndex];
      if (!property) continue;
      const items = viewModels.listItems(targetArtboardId, property.name, viewModelContext);
      if (items.length === 0) continue;
      const parent = local.entries.find(value => value.componentIndex === host.fields.parentId);
      const style = parent ? local.entries.find(value => value.componentIndex === parent.fields.styleId) : null;
      const rules = local.entries.filter(value => value.sourceName === 'ArtboardListMapRule' && value.fields.parentId === host.componentIndex);
      const row = rowLayout(style);
      const wrap = style?.fields.flexWrapValue === 1;
      const gapMain = row ? finite(style?.fields.gapHorizontal) ?? 0 : finite(style?.fields.gapVertical) ?? 0;
      const gapCross = row ? finite(style?.fields.gapVertical) ?? 0 : finite(style?.fields.gapHorizontal) ?? 0;
      const leading = row ? finite(style?.fields.paddingLeft) ?? 0 : finite(style?.fields.paddingTop) ?? 0;
      const crossLeading = row ? finite(style?.fields.paddingTop) ?? 0 : finite(style?.fields.paddingLeft) ?? 0;
      const available = Math.max(0, (row ? positive(parent?.fields.width, 0) : positive(parent?.fields.height, 0))
        - leading - (row ? finite(style?.fields.paddingRight) ?? 0 : finite(style?.fields.paddingBottom) ?? 0));
      const columns = row ? scriptedListColumns(viewModelContext.artboardName, property.name) : undefined;
      let cursor = leading; let crossCursor = crossLeading; let lineExtent = 0;
      let contentRight = leading; let contentBottom = crossLeading;
      const interactionRows = [];
      const expandedRoots = [];
      for (let index = 0; index < items.length; index++) {
        const item = items[index];
        const rule = rules.find(value => value.fields.viewModelId === item.viewModelId) ?? rules[0];
        const nestedIndex = Number.isSafeInteger(rule?.fields.artboardId)
          ? rule.fields.artboardId
          : viewModels.artboardIndexForModel(item.viewModelId);
        if (!Number.isSafeInteger(nestedIndex)) continue;
        const nestedArtboardId = artboardIndex.get(nestedIndex);
        if (!nestedArtboardId || ancestry.has(nestedArtboardId)) continue;
        const visit = report.objects.find(value => value.neutralObjectId === nestedArtboardId);
        const fields = namedFields(objects.get(nestedArtboardId), visit);
        const naturalWidth = positive(fields.width, 1); const naturalHeight = positive(fields.height, 1);
        const rootScale = columns && available > 0
          ? Math.min(1, Math.max(0.01, (available - gapMain * Math.max(0, columns - 1)) / (naturalWidth * columns)))
          : 1;
        const width = naturalWidth * rootScale; const height = naturalHeight * rootScale;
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
        const hostId = idByLocal.get(host.objectId);
        const itemPrefix = `${hostId}::list-${String(index).padStart(6, '0')}::`;
        const itemContext = viewModels.contextForModel(item.viewModelId, item.viewModelInstanceId);
        const hoverProperty = itemContext?.properties.find(value => normalizeBindingName(value.name) === 'ishover');
        if (hoverProperty) {
          const nodes = {};
          for (const variant of [{ key: 'idle', hover: false, opacity: 1 }, { key: 'hover', hover: true, opacity: 0 }]) {
            const prefix = `${itemPrefix}${variant.key}::`;
            nodes[variant.key] = `${prefix}${nestedArtboardId}`;
            await expand(nestedArtboardId, prefix, hostId, ancestry, depth + 1, {
              rootX, rootY, rootScale, rootOpacity: variant.opacity,
              viewModelContext: contextWithValue(itemContext, hoverProperty.name, variant.hover),
              componentListTemplate: true,
            }, undefined);
            expandedRoots.push({ id: nodes[variant.key], main: (row ? rootX : rootY) - leading });
          }
          interactionRows.push({
            index: interactionRowIndex++, sourceIndex: index,
            nodes: {
              idle: nodes.idle, hover: nodes.hover,
              open: nodes.idle, openHover: nodes.hover,
              expanded: nodes.idle, expandedHover: nodes.hover,
            },
            baseX: rootX, baseY: rootY,
            collapsedHeight: height, openHeight: height, expandedHeight: height,
            hitWidth: width, interactionKind: 'hover-only',
          });
        } else {
          await expand(nestedArtboardId, itemPrefix, hostId, ancestry, depth + 1, {
            rootX, rootY, rootScale, viewModelContext: itemContext, componentListTemplate: true,
          }, undefined);
          expandedRoots.push({ id: `${itemPrefix}${nestedArtboardId}`, main: (row ? rootX : rootY) - leading });
        }
      }
      if (!wrap && expandedRoots.length > 0) {
        genericListLayouts.push({
          parent: idByLocal.get(parent.objectId), row,
          contentExtent: Math.max(0, (row ? contentRight : contentBottom) - leading),
          roots: expandedRoots,
          interactions: interactionRows.map(value => ({ row: value, main: (row ? value.baseX : value.baseY) - leading })),
        });
      }
      if (interactionRows.length > 0) componentLists.push({ host: idByLocal.get(host.objectId), gap: 0, rows: interactionRows });
      if (style?.fields.intrinsicallySizedValue === true && parent) {
        const width = contentRight + (finite(style.fields.paddingRight) ?? 0);
        const height = contentBottom + (finite(style.fields.paddingBottom) ?? 0);
        parent.fields.width = width; parent.fields.height = height;
        const parentClone = entries.find(value => value.objectId === idByLocal.get(parent.objectId));
        if (parentClone) { parentClone.fields.width = width; parentClone.fields.height = height; }
        propagateIntrinsicSize(parent);
      }
    }

    function contextWithValue(context, name, value) {
      return { ...context, values: Object.assign(Object.create(null), context.values, { [name]: value }) };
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

  function orderInventoryHostClones(clones, local, targetArtboardId) {
    const rootVisit = report.objects.find(value => value.neutralObjectId === targetArtboardId);
    if (string(namedFields(objects.get(targetArtboardId), rootVisit).name) !== 'Inventory') return;
    const nestedName = clone => {
      const index = clone.fields.artboardId;
      const id = Number.isSafeInteger(index) ? artboardIndex.get(index) : undefined;
      const visit = id ? report.objects.find(value => value.neutralObjectId === id) : undefined;
      return id ? string(namedFields(objects.get(id), visit).name) : undefined;
    };
    const foreground = clones.find(clone => nestedName(clone) === 'BackpackMedical');
    const backdrop = clones.find(clone => nestedName(clone) === 'BackpackBackground');
    const backdropHostId = backdrop ? local.parentNodeByObjectId.get(backdrop.sourceObjectId) : undefined;
    const hostIndex = clones.findIndex(clone => clone.sourceObjectId === backdropHostId);
    const foregroundIndex = clones.indexOf(foreground);
    if (hostIndex < 0 || foregroundIndex < 0 || hostIndex < foregroundIndex) return;
    const [host] = clones.splice(hostIndex, 1);
    clones.splice(foregroundIndex, 0, host);
  }

  function orderInventoryBackdrop(expandable, targetArtboardId) {
    const rootVisit = report.objects.find(value => value.neutralObjectId === targetArtboardId);
    const rootName = string(namedFields(objects.get(targetArtboardId), rootVisit).name);
    if (rootName !== 'Inventory') return;
    const names = expandable.map(clone => {
      const index = clone.fields.artboardId;
      const id = Number.isSafeInteger(index) ? artboardIndex.get(index) : undefined;
      const visit = id ? report.objects.find(value => value.neutralObjectId === id) : undefined;
      return id ? string(namedFields(objects.get(id), visit).name) : undefined;
    });
    const backdrop = names.indexOf('BackpackBackground');
    const foreground = names.indexOf('BackpackMedical');
    if (backdrop < 0 || foreground < 0 || backdrop < foreground) return;
    const [clone] = expandable.splice(backdrop, 1);
    expandable.splice(foreground, 0, clone);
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

export function nestedAnimationName(hierarchy, nestedArtboardObjectId, report, objects, targetArtboardId, inheritedAnimation) {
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
        input.fields.nestedValue,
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
  let machine = -1; let active = false; let states = []; let transitions = []; let currentState = null; let transition = null;
  const finishLayer = () => {
    for (const candidate of transitions) {
      if (states[candidate.from]?.visit.sourceName !== 'AnyState') continue;
      if (candidate.condition?.inputId !== inputId || candidate.condition.value !== inputValue) continue;
      const target = states[candidate.to];
      if (target?.visit.sourceName !== 'AnimationState') continue;
      const name = animations[target.fields.animationId]?.name;
      if (name) return name;
    }
    return undefined;
  };
  for (const record of records) {
    const sourceName = record.visit.sourceName;
    if (sourceName === 'StateMachine') {
      if (active) return finishLayer();
      machine += 1; active = machine === stateMachineIndex;
      states = []; transitions = []; currentState = null; transition = null;
      continue;
    }
    if (!active) continue;
    if (sourceName === 'StateMachineLayer') {
      const resolved = finishLayer();
      if (resolved) return resolved;
      states = []; transitions = []; currentState = null; transition = null;
      continue;
    }
    if (['ExitState', 'AnyState', 'EntryState', 'AnimationState'].includes(sourceName)) {
      currentState = states.length; states.push(record); transition = null;
      continue;
    }
    if (sourceName === 'StateTransition' && currentState !== null && Number.isSafeInteger(record.fields.stateToId)) {
      transition = { from: currentState, to: record.fields.stateToId, condition: null };
      transitions.push(transition);
      continue;
    }
    if (sourceName === 'TransitionNumberCondition' && transition) transition.condition = record.fields;
  }
  return active ? finishLayer() : undefined;
}

export async function applySelectedAnimationOverrides(
  hierarchy,
  report,
  objects,
  artboardObjectId,
  selectedAnimation,
  viewModelValues,
  viewModelPropertyNames,
) {
  const propertyNames = new Map(FROZEN_PROPERTIES.map(value => [value.key, value.name]));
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
      property = propertyNames.get(record.fields.propertyKey) ?? null;
      continue;
    }
    if (!/^KeyFrame(?:Double|Id|Uint|Bool|Color)$/u.test(name) || targetIndex === null || !property) continue;
    const value = record.fields.value ?? defaultKeyFrameValue(name);
    if (typeof value !== 'number' && typeof value !== 'boolean' && !isFiniteColor(value)) continue;
    if (!animation.values.some(entry => entry.targetIndex === targetIndex && entry.property === property)) {
      animation.values.push({ targetIndex, property, value });
    }
  }
  const resolvedViewModelValues = initialTargetToSourceBindingValues(
    records,
    hierarchy.entries,
    viewModelValues,
    viewModelPropertyNames,
    propertyNames,
  );
  const names = initialStateAnimationNames(records, animations);
  names.push(...initialViewModelTransitionAnimationNames(
    records,
    animations,
    resolvedViewModelValues,
    viewModelPropertyNames,
  ));
  names.push(...boundAnimationNames(animations, resolvedViewModelValues));
  const selectedNames = Array.isArray(selectedAnimation) ? selectedAnimation : [selectedAnimation];
  for (const selectedName of selectedNames) {
    if (typeof selectedName === 'string' && animations.some(value => value.name === selectedName)) names.push(selectedName);
  }
  const applied = [];
  for (const name of [...new Set(names)]) {
    const selected = animations.find(value => value.name === name);
    if (!selected) continue;
    for (const entry of selected.values) {
      const target = hierarchy.entries.find(value => value.componentIndex === entry.targetIndex);
      if (!target) continue;
      target.fields[entry.property] = Array.isArray(entry.value) ? [...entry.value] : entry.value;
    }
    applied.push(name);
  }
  if (applied.length > 0) hierarchy.selectedAnimationsApplied = applied;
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

export function initialViewModelTransitionAnimationNames(records, animations, values, viewModelPropertyNames) {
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
  const names = [];
  for (const candidate of layers) {
    const anyState = candidate.states.find(value => value.source === 'AnyState');
    const selected = anyState?.transitions.find(value => value.conditions.length > 0
      && value.conditions.every(item => initialViewModelConditionMatches(item, values, viewModelPropertyNames)));
    const target = Number.isSafeInteger(selected?.fields.stateToId) ? candidate.states[selected.fields.stateToId] : undefined;
    if (target?.source !== 'AnimationState' || !Number.isSafeInteger(target.fields.animationId)) continue;
    const name = animations[target.fields.animationId]?.name;
    if (name) names.push(name);
  }
  return names;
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

function initialStateAnimationNames(records, animations) {
  const names = []; let states = []; let entryIndex = -1; let entryTarget = null;
  for (const record of records) {
    if (record.visit.sourceName === 'StateMachineLayer') finishLayer();
    if (['ExitState', 'AnyState', 'EntryState', 'AnimationState'].includes(record.visit.sourceName)) {
      states.push(record);
      if (record.visit.sourceName === 'EntryState') entryIndex = states.length - 1;
    } else if (record.visit.sourceName === 'StateTransition' && entryIndex >= 0 && entryTarget === null) {
      entryTarget = record.fields.stateToId;
    }
  }
  finishLayer();
  return names;

  function finishLayer() {
    const target = Number.isSafeInteger(entryTarget)
      ? states[entryTarget]
      : states.find(record => record.visit.sourceName === 'AnimationState');
    if (target?.visit.sourceName === 'AnimationState') {
      const name = animations[target.fields.animationId]?.name;
      if (name) names.push(name);
    }
    states = []; entryIndex = -1; entryTarget = null;
  }
}

export function boundAnimationNames(animations, values) {
  if (!values) return [];
  const byLowerName = new Map(animations.map(animation => [animation.name.toLowerCase(), animation.name]));
  const names = [];
  for (const [property, value] of Object.entries(values)) {
    if (typeof value !== 'boolean') continue;
    const base = property.replace(/_tag$/iu, '');
    const aliases = {
      isaddon: [value ? 'addon' : 'addoff'],
      iswarning: [value ? 'warning' : 'nowarning'],
      ishover: value
        ? ['selected on', 'selection on', 'selecttion on', 'selected', 'hover']
        : ['selection off', 'idle'],
      isboxtransparent: [value ? 'opacity 0' : 'opacity 100'],
    };
    const candidates = property.toLowerCase() === 'click_open'
      ? [value ? 'click_open' : 'click_closed']
      : [`${base}_${value ? 'on' : 'off'}`.toLowerCase(), ...(aliases[base.toLowerCase()] ?? [])];
    for (const candidate of candidates) {
      const name = byLowerName.get(candidate);
      if (name) names.push(name);
    }
  }
  return names;
}

export function applyViewModelText(hierarchy, values, report, objects, propertyNames) {
  if (!values) return;
  const boundTextObjectIds = new Set();
  const bindings = new Map();
  for (let index = 1; index < report.objects.length; index++) {
    if (report.objects[index].sourceName === 'DataBindContext') {
      const targetId = report.objects[index - 1].neutralObjectId;
      boundTextObjectIds.add(targetId);
      const visit = report.objects[index];
      const path = objects ? namedFields(objects.get(visit.neutralObjectId), visit).sourcePathIds : undefined;
      const propertyId = riveBindingPropertyId(path);
      const propertyName = Number.isSafeInteger(propertyId) ? propertyNames?.[propertyId] : undefined;
      if (propertyName && Object.hasOwn(values, propertyName)) bindings.set(targetId, values[propertyName]);
    }
  }
  const strings = Object.entries(values).filter(([, value]) => typeof value === 'string');
  for (const entry of hierarchy.entries.filter(value => boundTextObjectIds.has(value.sourceObjectId ?? value.objectId))) {
    const boundValue = bindings.get(entry.sourceObjectId ?? entry.objectId);
    if (entry.sourceName === 'SolidColor' && isFiniteColor(boundValue)) {
      entry.fields.colorValue = [...boundValue];
      continue;
    }
    if (entry.sourceName !== 'TextValueRun') continue;
    const authored = typeof entry.fields.text === 'string' ? entry.fields.text : '';
    let replacement = typeof boundValue === 'string' ? boundValue : undefined;
    if (replacement === undefined && /^--0+$/u.test(authored)) replacement = strings.find(([name]) => /(?:^|_)id$/iu.test(name))?.[1];
    else if (replacement === undefined) replacement = strings.find(([name]) => normalizeBindingName(name) === normalizeBindingName(authored))?.[1];
    if (typeof replacement === 'string') entry.fields.text = replacement;
  }
}

function riveBindingPropertyId(value) {
  if (value?.type !== 'bytes' || typeof value.base64 !== 'string') return undefined;
  const bytes = Buffer.from(value.base64, 'base64');
  const ids = []; let current = 0; let shift = 0;
  for (const byte of bytes) {
    current |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) { ids.push(current); current = 0; shift = 0; }
    else shift += 7;
  }
  return ids.at(-1);
}

function normalizeBindingName(value) { return value.toLowerCase().replace(/[^a-z0-9]+/gu, ''); }

export function applyComponentListLayout(hierarchy) {
  const entries = hierarchy.entries;
  const byParent = componentChildren(entries);
  for (const parent of entries.filter(value => value.nodeEligible !== false && value.sourceName === 'LayoutComponent')) {
    const children = (byParent.get(parent.componentIndex) ?? [])
      .filter(value => value.nodeEligible !== false && value.sourceName === 'LayoutComponent');
    if (children.length < 2) continue;
    const height = finite(children[0].fields.height);
    const style = localEntry(entries, parent, parent.fields.styleId);
    const equalHeight = height !== undefined
      && children.every(child => Math.abs((finite(child.fields.height) ?? Number.NaN) - height) < 1e-6);
    const explicitColumnGap = finite(style?.fields.gapVertical) !== undefined && finite(style?.fields.gapHorizontal) === undefined;
    const maxChildHeight = Math.max(...children.map(child => positive(child.fields.height, 0)));
    const minChildHeight = Math.min(...children.map(child => positive(child.fields.height, 0)));
    const constrainedOverflowRow = !explicitColumnGap
      && positive(parent.fields.height, Number.POSITIVE_INFINITY) <= maxChildHeight * 1.2
      && minChildHeight >= maxChildHeight * 0.5;
    const hasAuthoredDirection = finite(style?.fields.flexDirectionValue) !== undefined;
    if (!hasAuthoredDirection && (equalHeight || constrainedOverflowRow) && style?.sourceName === 'LayoutComponentStyle') {
      style.fields.flexDirectionValue = 2;
    }
  }
  for (const layout of [...entries].reverse().filter(value => value.nodeEligible !== false && value.sourceName === 'LayoutComponent')) {
    const style = localEntry(entries, layout, layout.fields.styleId);
    if (style?.fields.intrinsicallySizedValue !== true) continue;
    const children = (byParent.get(layout.componentIndex) ?? []).filter(value => value.nodeEligible !== false);
    const childLayouts = children.filter(value => value.sourceName === 'LayoutComponent');
    const textWidths = children.filter(value => value.sourceName === 'Text').map(text => intrinsicTextWidth(text, entries, byParent));
    const textHeights = children.filter(value => value.sourceName === 'Text')
      .map(text => intrinsicTextHeight(text, layout, entries, byParent));
    const row = rowLayout(style);
    const gap = row ? finite(style.fields.gapHorizontal) ?? 0 : finite(style.fields.gapVertical) ?? 0;
    const layoutWidth = childLayouts.length === 0 ? 0 : row
      ? childLayouts.reduce((sum, child) => sum + positive(child.fields.width, 0), 0) + gap * (childLayouts.length - 1)
      : Math.max(...childLayouts.map(child => positive(child.fields.width, 0)));
    const layoutHeight = childLayouts.length === 0 ? 0 : row
      ? Math.max(...childLayouts.map(child => positive(child.fields.height, 0)))
      : childLayouts.reduce((sum, child) => sum + positive(child.fields.height, 0), 0) + gap * (childLayouts.length - 1);
    const contentWidth = Math.max(layoutWidth, ...textWidths, 0);
    const contentHeight = Math.max(layoutHeight, ...textHeights, 0);
    if (contentWidth > 0) {
      layout.fields.width = contentWidth + (finite(style.fields.paddingLeft) ?? 0) + (finite(style.fields.paddingRight) ?? 0);
    }
    if (contentHeight > 0) {
      layout.fields.height = contentHeight + (finite(style.fields.paddingTop) ?? 0) + (finite(style.fields.paddingBottom) ?? 0);
    }
  }
}

export function applyDossierSummaryLayout(hierarchy) {
  const entries = hierarchy.entries;
  for (const run of entries.filter(value => value.sourceName === 'TextValueRun'
    && typeof value.fields.text === 'string'
    && /^SUMMARY:\s*$/iu.test(value.fields.text))) {
    const scopeEntries = entries.filter(value => value.scopeKey === run.scopeKey);
    const scopedChildren = componentChildren(scopeEntries);
    const labelText = localEntry(entries, run, run.fields.parentId);
    const labelLayout = labelText ? localEntry(entries, labelText, labelText.fields.parentId) : null;
    const summary = labelLayout ? localEntry(entries, labelLayout, labelLayout.fields.parentId) : null;
    if (!labelText || !labelLayout || summary?.sourceName !== 'LayoutComponent') continue;
    const siblings = entries.filter(value => value.scopeKey === summary.scopeKey
      && value.sourceName === 'LayoutComponent'
      && value.fields.parentId === summary.componentIndex
      && value.objectId !== labelLayout.objectId);
    const bodyLayout = siblings.find(layout => entries.some(value => value.scopeKey === layout.scopeKey
      && value.sourceName === 'Text'
      && value.fields.parentId === layout.componentIndex));
    const bodyText = bodyLayout
      ? entries.find(value => value.scopeKey === bodyLayout.scopeKey && value.sourceName === 'Text' && value.fields.parentId === bodyLayout.componentIndex)
      : null;
    if (!bodyLayout || !bodyText) continue;
    const labelRunStyle = localEntry(entries, labelText, run.fields.styleId);
    const bodyRun = entries.find(value => value.scopeKey === bodyText.scopeKey
      && value.sourceName === 'TextValueRun'
      && value.fields.parentId === bodyText.componentIndex);
    const bodyRunStyle = bodyRun ? localEntry(entries, bodyText, bodyRun.fields.styleId) : null;
    const labelHeight = riveLineHeight(labelRunStyle?.fields.lineHeight, positive(labelRunStyle?.fields.fontSize, 12));
    const bodyAuthoredFields = bodyText.object && bodyText.visit ? namedFields(bodyText.object, bodyText.visit) : bodyText.fields;
    const bodyHeight = positive(bodyAuthoredFields.height,
      riveLineHeight(bodyRunStyle?.fields.lineHeight, positive(bodyRunStyle?.fields.fontSize, 12)));
    const labelWidth = intrinsicTextWidth(labelText, scopeEntries, scopedChildren);
    const bodyWidth = positive(bodyAuthoredFields.width, intrinsicTextWidth(bodyText, scopeEntries, scopedChildren));
    const paddingLeft = finite(labelLayout.fields.x) ?? 20;
    const paddingTop = finite(labelLayout.fields.y) ?? 10;
    // Rive's hug measurement for this staged summary includes the leading
    // inset; the trailing inset belongs to the containing sheet's free space.
    const paddingRight = 0;
    const paddingBottom = 0;
    const oldHeight = positive(summary.fields.height, labelHeight + bodyHeight + paddingTop + paddingBottom);
    const width = Math.max(labelWidth, bodyWidth) + paddingLeft + paddingRight;
    const height = labelHeight + bodyHeight + paddingTop + paddingBottom;
    labelLayout.fields.x = paddingLeft; labelLayout.fields.y = paddingTop;
    labelLayout.fields.width = labelWidth; labelLayout.fields.height = labelHeight;
    bodyLayout.fields.x = paddingLeft; bodyLayout.fields.y = paddingTop + labelHeight;
    bodyLayout.fields.width = bodyWidth; bodyLayout.fields.height = bodyHeight;
    summary.fields.width = width; summary.fields.height = height;
    const reduction = Math.max(0, oldHeight - height);
    let parentId = hierarchy.parentNodeByObjectId.get(summary.objectId);
    while (reduction > 0 && parentId) {
      const parent = entries.find(value => value.objectId === parentId);
      if (!parent || parent.scopeKey !== summary.scopeKey) break;
      if (parent.sourceName === 'LayoutComponent') {
        parent.fields.height = Math.max(height, positive(parent.fields.height, height) - reduction);
      }
      parentId = hierarchy.parentNodeByObjectId.get(parentId);
    }
  }
}

function intrinsicTextWidth(text, entries, byParent) {
  const runs = (byParent.get(text.componentIndex) ?? []).filter(value => value.nodeEligible !== false && value.sourceName === 'TextValueRun');
  return runs.reduce((sum, run) => {
    const style = localEntry(entries, text, run.fields.styleId);
    const fontSize = positive(style?.fields.fontSize, 12);
    const advance = textAdvance(typeof run.fields.text === 'string' ? run.fields.text : '', fontSize);
    const authoredWidth = finite(text.fields.width);
    return sum + (authoredWidth === undefined ? advance : Math.min(advance, authoredWidth));
  }, 0);
}

function intrinsicTextHeight(text, layout, entries, byParent) {
  const authoredBoxHeight = Math.min(
    positive(text.fields.height, positive(layout.fields.height, 0)),
    positive(layout.fields.height, Number.POSITIVE_INFINITY),
  );
  const runs = (byParent.get(text.componentIndex) ?? [])
    .filter(value => value.nodeEligible !== false && value.sourceName === 'TextValueRun');
  let maximumAdvance = 0;
  const fontHeight = runs.reduce((height, run) => {
    const style = localEntry(entries, text, run.fields.styleId);
    const fontSize = positive(style?.fields.fontSize, 12);
    maximumAdvance = Math.max(maximumAdvance, textAdvance(typeof run.fields.text === 'string' ? run.fields.text : '', fontSize));
    return Math.max(height, riveLineHeight(style?.fields.lineHeight, fontSize));
  }, 0);
  if (text.fields.overflowValue === 5) return authoredBoxHeight;
  const wraps = (text.fields.wrapValue !== 0 && text.fields.wrapValue !== undefined)
    || maximumAdvance > positive(text.fields.width, Number.POSITIVE_INFINITY);
  return wraps ? Math.max(authoredBoxHeight, fontHeight) : fontHeight;
}

function riveLineHeight(value, fontSize) {
  const explicit = finite(value);
  // Rive's TextStyle.lineHeight default is -1 (automatic). HYA's text
  // rasterizer uses the same 1.2 em automatic line box for an omitted value.
  return explicit !== undefined && explicit > 0 ? explicit : fontSize * 1.2;
}

export function textWrapMode(value, width, fontSize, wrapValue) {
  return wrapValue === 1 || textAdvance(value, fontSize) > width ? 'word' : undefined;
}

function textAdvance(value, fontSize) {
  return [...value].reduce((sum, character) => sum + fontSize * (/^[\u0000-\u00ff]$/u.test(character) ? 0.6 : 1), 0);
}

function applyDisplaySelection(hierarchy) {
  const byParent = componentChildren(hierarchy.entries);
  for (const style of hierarchy.entries.filter(value => value.sourceName === 'LayoutComponentStyle' && value.fields.displayValue === 1)) {
    const owner = hierarchy.entries.find(value => value.componentIndex === style.fields.parentId);
    if (owner) disableComponentSubtree(owner, byParent);
  }
}

export function applySoloSelection(hierarchy) {
  const byParent = componentChildren(hierarchy.entries);
  for (const solo of hierarchy.entries.filter(value => value.sourceName === 'Solo')) {
    const active = Number.isSafeInteger(solo.fields.activeComponentId) ? solo.fields.activeComponentId : null;
    if (active === null) continue;
    for (const child of byParent.get(solo.componentIndex) ?? []) {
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
      activeList = Number.isSafeInteger(fields.viewModelPropertyId) ? fields.viewModelPropertyId : null;
      if (activeList !== null && !instance.lists.has(activeList)) instance.lists.set(activeList, []);
      continue;
    }
    if (visit.sourceName === 'ViewModelInstanceListItem') {
      if (activeList !== null && Number.isSafeInteger(fields.viewModelId) && Number.isSafeInteger(fields.viewModelInstanceId)) {
        instance.lists.get(activeList).push({ viewModelId: fields.viewModelId, viewModelInstanceId: fields.viewModelInstanceId });
      }
      continue;
    }
    const propertyId = fields.viewModelPropertyId;
    if (!Number.isSafeInteger(propertyId)) continue;
    instance.values.push({ propertyId, sourceName: visit.sourceName, value: viewModelInstanceValue({ visit, fields }) });
  }

  const artboardModels = new Map();
  for (let index = 0; index < artboardObjectIds.length; index++) {
    const id = artboardObjectIds[index];
    const visit = report.objects.find(value => value.neutralObjectId === id);
    const fields = namedFields(objects.get(id), visit);
    if (Number.isSafeInteger(fields.viewModelId)) artboardModels.set(id, fields.viewModelId);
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
    nestedContextForArtboard(context, artboardId, occurrence = 0) {
      const nestedModelId = artboardModels.get(artboardId);
      if (!context || !Number.isSafeInteger(nestedModelId)) return null;
      // Rive serializes ViewModel reference properties in property order while
      // nested artboard instances consume matching references in visual stack
      // order. The stack is reverse-authored for sibling references that point
      // at the same model (for example Player then Mission in Top Data).
      const candidates = context.nestedProperties
        .filter(value => value.modelId === nestedModelId)
        .reverse();
      const selected = candidates[occurrence];
      return selected ? contextForModel(selected.modelId, selected.instanceId) : null;
    },
    listItems(artboardId, propertyName, context) {
      const authored = context.lists[propertyName] ?? [];
      if (authored.length > 0) return authored;
      const visit = report.objects.find(value => value.neutralObjectId === artboardId);
      const artboardName = string(namedFields(objects.get(artboardId), visit).name);
      return scriptedListInitializers(artboardName, propertyName);
    },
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
      modelId, instanceId: selectedInstance?.index ?? 0, instanceName: selectedInstance?.name, values, lists,
      artboardName: artboardObjectIds.map(id => {
        const visit = report.objects.find(value => value.neutralObjectId === id);
        return { id, modelId: artboardModels.get(id), name: string(namedFields(objects.get(id), visit).name) };
      }).find(value => value.modelId === modelId)?.name,
      properties: selectedModel.properties,
      nestedProperties,
      propertyNames: selectedModel.properties.map(value => value.name),
      listProperties: selectedModel.properties.filter(value => value.sourceName === 'ViewModelPropertyList'),
    };
  }
}

export function applyViewModelSoloSelection(hierarchy, context) {
  const requested = categorySoloName(context?.instanceName);
  if (!requested) return;
  for (const solo of hierarchy.entries.filter(value => value.sourceName === 'Solo')) {
    const candidates = hierarchy.entries.filter(value => value.fields.parentId === solo.componentIndex
      && NESTED_ARTBOARD_TYPES.has(value.sourceName));
    const selected = candidates.find(value => categorySoloName(value.fields.name) === requested);
    if (selected) solo.fields.activeComponentId = selected.componentIndex;
  }
}

function categorySoloName(value) {
  const normalized = normalizeBindingName(string(value) ?? '').replace(/^icon/u, '');
  // The inventory script abbreviates two view-model instance names while the
  // authored Solo branches use their display labels. Treat those spellings as
  // the same category instead of silently retaining the default Quick Use
  // branch for the Miscellaneous row.
  if (normalized === 'quick') return 'quickuse';
  if (normalized === 'mis') return 'miscellaneous';
  return normalized;
}

export function scriptedListInitializers(artboardName, propertyName) {
  // These are the deterministic `init` effects encoded by Rive's embedded
  // Equipment, BackpackMedical and ItemGrid scripts. The bytecode remains an
  // owned package resource; lowering its list creation here avoids requiring a
  // Lua VM in the HYA player while preserving the authored initial scene.
  const initializers = {
    Equipment: { weaponList: [12, 2], bottomList: [11, 2] },
    BackpackMedical: { backpackList: [29, 16, false], medicalList: [29, 4, false] },
    ItemGrid: { itemList: [17, 12, true] },
  };
  const initializer = initializers[artboardName]?.[propertyName];
  if (!initializer) return [];
  const [viewModelId, count, useDistinctInstances = true] = initializer;
  return Array.from({ length: count }, (_, index) => ({
    viewModelId,
    viewModelInstanceId: useDistinctInstances ? index : 0,
  }));
}

function scriptedListColumns(artboardName, propertyName) {
  if (artboardName === 'ItemGrid' && propertyName === 'itemList') return 4;
  if (artboardName === 'BackpackMedical' && ['backpackList', 'medicalList'].includes(propertyName)) return 4;
  return undefined;
}

function componentListPlan(report, objects, artboardObjectIds, selectedArtboardId) {
  const records = report.objects.map(visit => ({ visit, fields: namedFields(objects.get(visit.neutralObjectId), visit) }));
  const selected = records.find(value => value.visit.neutralObjectId === selectedArtboardId);
  if (!Number.isSafeInteger(selected?.fields.viewModelId)) return null;
  const items = records.filter(value => value.visit.sourceName === 'ViewModelInstanceListItem');
  if (items.length === 0) return null;
  const itemViewModelId = items[0].fields.viewModelId;
  if (!Number.isSafeInteger(itemViewModelId)) return null;
  const template = records.find(value => value.visit.sourceName === 'Artboard' && value.fields.viewModelId === itemViewModelId);
  if (!template) return null;
  const templateRecords = selectedArtboardVisits(report, template.visit.neutralObjectId).map(visit => ({ visit, fields: namedFields(objects.get(visit.neutralObjectId), visit) }));
  const itemHeight = commonPositiveValue(templateRecords.filter(value => value.visit.sourceName === 'LayoutComponent').map(value => value.fields.height), positive(template.fields.height, 1));
  const modelStart = records.findIndex(value => value.visit.sourceName === 'ViewModel' && value.fields.name === namedViewModel(records, itemViewModelId)?.fields.name);
  const modelEnd = records.findIndex((value, index) => index > modelStart && value.visit.sourceName === 'ViewModel');
  const propertyNames = records.slice(modelStart + 1, modelEnd < 0 ? records.length : modelEnd)
    .filter(value => value.visit.sourceName.startsWith('ViewModelProperty'))
    .map(value => string(value.fields.name));
  const instances = [];
  let current = null;
  for (const record of records) {
    if (record.visit.sourceName === 'ViewModelInstance') {
      current = record.fields.viewModelId === itemViewModelId ? { artboardIndex: undefined, values: Object.create(null) } : null;
      if (current) instances.push(current);
    } else if (current && record.visit.sourceName.startsWith('ViewModelInstance')) {
      const propertyId = record.fields.viewModelPropertyId;
      const propertyName = Number.isSafeInteger(propertyId) ? propertyNames[propertyId] : undefined;
      const value = viewModelInstanceValue(record);
      if (propertyName && value !== undefined) current.values[propertyName] = value;
      if (record.visit.sourceName === 'ViewModelInstanceArtboard' && Number.isSafeInteger(value)) current.artboardIndex = value;
    }
  }
  const planned = items.map(item => instances[item.fields.viewModelInstanceId]).filter(value => value && Number.isSafeInteger(value.artboardIndex));
  if (planned.length === 0) return null;
  return { templateArtboardId: template.visit.neutralObjectId, itemHeight, items: planned, propertyNames, artboardObjectIds };
}

function namedViewModel(records, viewModelId) {
  return records.filter(value => value.visit.sourceName === 'ViewModel')[viewModelId];
}

function viewModelInstanceValue(record) {
  if (record.fields.propertyValue !== undefined) return record.fields.propertyValue;
  if (record.visit.sourceName.endsWith('Boolean')) return false;
  if (record.visit.sourceName.endsWith('Number')) return 0;
  if (record.visit.sourceName.endsWith('String')) return '';
  return undefined;
}

function commonPositiveValue(values, fallback) {
  const counts = new Map();
  for (const value of values) {
    if (!(Number.isFinite(value) && value > 0)) continue;
    const key = Math.round(value * 1000) / 1000;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].sort((left, right) => right[1] - left[1] || left[0] - right[0])[0]?.[0] ?? fallback;
}

async function buildComponentHierarchy(report, objects, artboardObjectId) {
  const registry = new Map(FROZEN_OBJECTS.map(value => [value.typeKey, value]));
  const componentIndexByObjectId = new Map();
  const parentNodeByObjectId = new Map();
  const entries = [];
  const componentSlots = [];
  for (const visit of selectedArtboardVisits(report, artboardObjectId)) {
    const source = registry.get(visit.sourceTypeKey);
    if (!source?.lineage.includes('Component')) continue;
    // parentId addresses the full CoreContext component array. Keep a slot
    // even for root-scoped records which are intentionally not emitted, or
    // every later parent/style reference would be shifted.
    const componentIndex = componentSlots.length;
    componentSlots.push(null);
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

function selectedArtboardVisits(report, artboardObjectId) {
  const start = report.objects.findIndex(value => value.neutralObjectId === artboardObjectId && value.sourceName === 'Artboard');
  if (start < 0) return [];
  const next = report.objects.findIndex((value, index) => index > start && value.sourceName === 'Artboard');
  return report.objects.slice(start, next < 0 ? report.objects.length : next);
}

function isRootScopedComponent(source) {
  return source.lineage.includes('ViewModelInstance') || source.lineage.includes('ViewModelInstanceValue') || source.lineage.includes('ScrollPhysics');
}

export function compileVectorComponents(hierarchy) {
  const output = new Map();
  const children = new Map();
  for (const entry of hierarchy.entries) {
    const parent = Number.isSafeInteger(entry.fields.parentId) ? entry.fields.parentId : 0;
    const key = componentScopeKey(entry.scopeKey, parent);
    const values = children.get(key) ?? []; values.push(entry); children.set(key, values);
  }
  for (const shape of hierarchy.entries.filter(value => value.sourceName === 'Shape')) {
    const owned = childEntries(children, shape);
    const geometries = owned.filter(value => VECTOR_GEOMETRY_TYPES.has(value.sourceName));
    const paints = owned.filter(value => value.sourceName === 'Fill' || value.sourceName === 'Stroke');
    const paths = geometries
      .map(geometry => vectorPath(geometry, childEntries(children, geometry)))
      .filter(Boolean);
    const path = deformVectorPathThroughNSlice(hierarchy, shape, compoundVectorPath(paths));
    const components = [];
    if (path) {
      for (const paint of paints) {
        const style = vectorPaint(paint, childEntries(children, paint), children, shape.sourceName);
        if (!style) continue;
        components.push({
          type: 'org.haiyue.vector-shape@1', ...path, ...style,
          ...riveVectorBlendMode(shape.fields.blendModeValue),
        });
      }
    }
    if (components.length > 0) output.set(shape.objectId, components);
  }
  for (const artboard of hierarchy.entries.filter(value => value.sourceName === 'Artboard')) {
    const paints = localPaints(artboard, hierarchy.entries, children)
      .filter(paint => !suppressedComponentListBackdropPaint(artboard, paint, children));
    const width = positive(artboard.fields.width, 800); const height = positive(artboard.fields.height, 600);
    const components = paints.flatMap(paint => {
      const style = vectorPaint(paint, childEntries(children, paint), children, artboard.sourceName);
      return style ? [{ type: 'org.haiyue.vector-shape@1', commands: 'MLLLZ', values: [0, 0, width, 0, width, height, 0, height], ...style }] : [];
    });
    if (components.length > 0) output.set(artboard.objectId, components);
  }
  for (const layout of hierarchy.entries.filter(value => value.sourceName === 'LayoutComponent')) {
    const paints = localPaints(layout, hierarchy.entries, children)
      .filter(paint => !suppressedComponentListBackdropPaint(layout, paint, children));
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
    const components = paints.flatMap(paint => {
      const style = vectorPaint(paint, childEntries(children, paint), children, layout.sourceName);
      return style && path ? [{ type: 'org.haiyue.vector-shape@1', ...path, ...style }] : [];
    });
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
  const cosine = Math.cos(rotation); const sine = Math.sin(rotation);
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

function mapNSliceValue(stops, scalableScale, destinationSize, value) {
  if (value < stops[0] - 0.01) return value;
  if (value > stops[stops.length - 1] + 0.01) return value - stops[stops.length - 1] + destinationSize;
  let result = 0;
  for (let index = 0; index < stops.length - 1; index++) {
    const found = value <= stops[index + 1];
    const span = found ? value - stops[index] : stops[index + 1] - stops[index];
    result += index % 2 === 0 ? span : scalableScale * span;
    if (found) break;
  }
  return result;
}

export function compoundVectorPath(paths) {
  if (paths.length === 0) return null;
  // A Rive Shape owns one or more paths and applies each ShapePaint to their
  // combined topology. Keeping them as one HYA path is essential for nonzero
  // winding: inner contours such as an alert icon's stem and dot then cut out
  // of the enclosing triangle instead of being painted over in the same color.
  return {
    commands: paths.map(path => path.commands).join(''),
    values: paths.flatMap(path => path.values),
  };
}

export function lowerLayoutBackdropEffects(hierarchy, vectorComponents, objects, visits) {
  const output = new Map();
  for (const layout of hierarchy.entries.filter(value => value.sourceName === 'LayoutComponent')) {
    const components = vectorComponents.get(layout.objectId);
    if (!components || components.length < 3) continue;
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

export function compileImageClipMasks(hierarchy) {
  const nodes = [];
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
    const clips = childEntries(children, target).filter(value => value.sourceName === 'ClippingShape');
    const layers = [];
    if (target.sourceName === 'LayoutComponent' && target.fields.clip === true) {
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
          position: pair(target.fields.x, target.fields.y),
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
          extensions: { riveGeneratedLayoutClipMask: true },
        }));
        layers.push({ kind: 'mask', source: id, mode: 'alpha', operation: 'intersect' });
      }
    }
    for (const clip of clips) {
      const shape = localEntry(hierarchy.entries, clip, clip.fields.sourceId);
      if (!shape || shape.sourceName !== 'Shape') continue;
      const geometry = childEntries(children, shape).find(value => VECTOR_GEOMETRY_TYPES.has(value.sourceName));
      if (!geometry) continue;
      const path = vectorPath(geometry, childEntries(children, geometry));
      if (!path) continue;
      const id = `${target.objectId}::rive-clip-mask-${String(clip.componentIndex).padStart(4, '0')}`;
      const transform = compact({
        position: pair(shape.fields.x, shape.fields.y),
        rotation: finite(shape.fields.rotation),
        scale: pair(shape.fields.scaleX ?? 1, shape.fields.scaleY ?? 1),
      });
      nodes.push(compact({
        id,
        parent: hierarchy.parentNodeByObjectId.get(shape.objectId),
        transform: Object.keys(transform).length > 0 ? transform : undefined,
        components: [{
          type: 'org.haiyue.vector-shape@1', ...path,
          fill: { kind: 'solid', color: [1, 1, 1, 1], opacity: 1 }, fillRule: 'nonzero',
        }],
        extensions: { riveGeneratedClipMask: true },
      }));
      layers.push({ kind: 'mask', source: id, mode: 'alpha', operation: 'intersect' });
    }
    if (layers.length === 1) compositeByTarget.set(target.objectId, layers[0]);
    else if (layers.length > 1) compositeByTarget.set(target.objectId, { layers });
  }
  const directComposites = new Map(compositeByTarget);
  for (const target of hierarchy.entries) {
    const targetId = target.objectId;
    const direct = directComposites.get(targetId);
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
  return { nodes, compositeByTarget };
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

export function componentListTransparentBackdropIds(hierarchy) {
  const root = hierarchy.entries.find(entry => entry.sourceName === 'Artboard');
  if (!root || !hasDarkOpaqueFill(root)) return new Set();
  const layouts = hierarchy.entries.filter(entry => entry.sourceName === 'LayoutComponent'
    && hierarchy.parentNodeByObjectId.get(entry.objectId) === root.objectId
    && hasDarkOpaqueFill(entry)
    && hierarchy.entries.some(child => child.sourceName === 'ForegroundLayoutDrawable'
      && hierarchy.parentNodeByObjectId.get(child.objectId) === entry.objectId));
  return layouts.length > 0 ? new Set([root.objectId, ...layouts.map(layout => layout.objectId)]) : new Set();

  function hasDarkOpaqueFill(owner) {
    return hierarchy.entries.some(paint => paint.sourceName === 'Fill'
      && hierarchy.parentNodeByObjectId.get(paint.objectId) === owner.objectId
      && hierarchy.entries.some(source => source.sourceName === 'SolidColor'
        && hierarchy.parentNodeByObjectId.get(source.objectId) === paint.objectId
        && Array.isArray(source.fields.colorValue)
        && Math.max(...source.fields.colorValue.slice(0, 3)) <= 0.2
        && source.fields.colorValue[3] === 1));
  }
}

function suppressedComponentListBackdropPaint(owner, paint, children) {
  if (owner.suppressComponentListBackdrop !== true || paint.sourceName !== 'Fill') return false;
  const source = childEntries(children, paint).find(value => value.sourceName === 'SolidColor');
  return Array.isArray(source?.fields.colorValue)
    && Math.max(...source.fields.colorValue.slice(0, 3)) <= 0.2
    && source.fields.colorValue[3] === 1;
}

const VECTOR_GEOMETRY_TYPES = new Set(['Rectangle', 'Ellipse', 'Triangle', 'Polygon', 'Star', 'PointsPath', 'ListPath']);

export function vectorPath(entry, owned) {
  const f = entry.fields;
  const x = finite(f.x) ?? finite(f.originX) ?? 0; const y = finite(f.y) ?? finite(f.originY) ?? 0;
  const width = Math.max(0, finite(f.width) ?? 0); const height = Math.max(0, finite(f.height) ?? 0);
  const applyTransform = path => transformVectorPath(path, x, y, finite(f.rotation) ?? 0, finite(f.scaleX) ?? 1, finite(f.scaleY) ?? 1);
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
      const angle = -Math.PI / 2 + index * Math.PI * 2 / count; const radius = Math.min(width, height) / 2 * (index % 2 === 1 ? inner : 1);
      values.push(Math.cos(angle) * radius, Math.sin(angle) * radius);
    }
    return applyTransform({ commands: `M${'L'.repeat(count - 1)}Z`, values });
  }
  const vertices = owned.filter(value => /Vertex$/u.test(value.sourceName));
  if (vertices.length < 2) return null;
  return applyTransform(vertexPath(vertices, f.isClosed !== false));
}

function transformVectorPath(path, x, y, rotation, scaleX, scaleY) {
  const cosine = Math.cos(rotation); const sine = Math.sin(rotation);
  const a = cosine * scaleX; const b = sine * scaleX; const c = -sine * scaleY; const d = cosine * scaleY;
  const values = [];
  for (let index = 0; index < path.values.length; index += 2) {
    const px = path.values[index]; const py = path.values[index + 1];
    values.push(a * px + c * py + x, b * px + d * py + y);
  }
  return { ...path, values };
}

function rectangleCorner(value, fallback, width, height) {
  return Math.min(width / 2, height / 2, Math.max(0, finite(value) ?? fallback));
}

export function vertexPath(vertices, closed) {
  const points = vertices.map(vertexHandles);
  const values = [points[0].x, points[0].y];
  let commands = 'M';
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
  return [x + Math.cos(rotation) * distance, y + Math.sin(rotation) * distance];
}

export function vectorPaint(entry, owned, children, ownerSourceName = 'Shape') {
  if (entry.fields.isVisible === false) return null;
  if (entry.sourceName === 'Stroke' && (finite(entry.fields.thickness) ?? 1) <= 0) return null;
  const sourceEntry = owned.find(value => ['SolidColor', 'LinearGradient', 'RadialGradient'].includes(value.sourceName));
  const source = paintSource(sourceEntry, sourceEntry ? childEntries(children, sourceEntry) : []);
  if (source.kind === 'solid' && source.color[3] <= 0) return null;
  const authoredFeather = owned.find(value => value.sourceName === 'Feather');
  const feather = authoredFeather ? vectorFeather(authoredFeather, entry.sourceName === 'Fill') : undefined;
  if (entry.sourceName === 'Fill') {
    return {
      fill: { ...source, opacity: 1 },
      fillRule: entry.fields.fillRule === 1 ? 'evenodd' : 'nonzero',
      ...(feather ? { feather } : {}),
    };
  }
  return {
    stroke: {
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

function vectorFeather(entry, allowInner) {
  // FeatherBase::strength has a generated default of 12 in Rive 7.3. Keep
  // authored strength in the source-neutral contract; the renderer owns its
  // conversion to the Gaussian support radius.
  const strength = Math.max(0, Math.min(4_096, finite(entry.fields.strength) ?? 12));
  if (!(strength > 0)) return undefined;
  return {
    radius: [strength, strength],
    offset: [finite(entry.fields.offsetX) ?? 0, finite(entry.fields.offsetY) ?? 0],
    inner: allowInner && entry.fields.inner === true,
    space: entry.fields.spaceValue === 1 ? 'world' : 'local',
  };
}

export function paintSource(entry, owned) {
  if (!entry || entry.sourceName === 'SolidColor') return { kind: 'solid', color: color(entry?.fields.colorValue, RIVE_DEFAULT_PAINT_COLOR) };
  const opacity = Math.max(0, Math.min(1, finite(entry.fields.opacity) ?? 1));
  const stops = owned.filter(value => value.sourceName === 'GradientStop')
    .map(value => {
      const stopColor = color(value.fields.colorValue, RIVE_DEFAULT_GRADIENT_STOP_COLOR);
      return {
        offset: Math.max(0, Math.min(1, finite(value.fields.position) ?? 0)),
        color: [stopColor[0], stopColor[1], stopColor[2], stopColor[3] * opacity],
      };
    })
    .sort((left, right) => left.offset - right.offset);
  const normalizedStops = (stops.length >= 2 ? stops : [{ offset: 0, color: [0, 0, 0, 1] }, { offset: 1, color: [1, 1, 1, 1] }]).flatMap(stop => [stop.offset, ...stop.color]);
  if (entry.sourceName === 'RadialGradient') return { kind: 'radial-gradient', start: [finite(entry.fields.startX) ?? 0, finite(entry.fields.startY) ?? 0], end: [finite(entry.fields.endX) ?? 1, finite(entry.fields.endY) ?? 0], stops: normalizedStops };
  return { kind: 'linear-gradient', start: [finite(entry.fields.startX) ?? 0, finite(entry.fields.startY) ?? 0], end: [finite(entry.fields.endX) ?? 1, finite(entry.fields.endY) ?? 0], stops: normalizedStops };
}

function riveVectorBlendMode(value) {
  // Rive serializes Skia's blend-mode ordinal; 14 is screen. HYA executes it
  // directly instead of baking the source gray into the output color.
  return value === 14 ? { blendMode: 'screen' } : {};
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
function pair(left, right) { return Number.isFinite(left) && Number.isFinite(right) ? [left, right] : undefined; }
function finite(value) { return Number.isFinite(value) ? value : undefined; }
function positive(value, fallback) { return Number.isFinite(value) && value > 0 ? value : fallback; }
function string(value) { return typeof value === 'string' && value.length > 0 ? value : undefined; }
function compact(value) { return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)); }
function hash(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function resourceType(mimeType) { if (mimeType.startsWith('image/')) return 'image'; if (mimeType.startsWith('audio/')) return 'audio'; return 'binary'; }
import { createHash } from 'node:crypto';
import { FROZEN_PROPERTIES, FROZEN_OBJECTS } from '../dist/import/index.js';
