// Bind an unconditional entry clip to its model addresses. Conditional exits,
// re-entry, work areas and blends need a state-local clock, so keep them diagnostic.
export function entryModelTracks(records, animations, graph, hierarchy, mapped) {
  const layers=graph.state?.stateMachines[0]?.layers;
  if (!layers || !hierarchy.resolvedModelPaths) return [];
  const tracks=[], covered=new Set();
  const slots=records.filter(r=>r.visit.sourceName!=='DataBindContext');
  for (const layer of layers) {
    const entry=layer.transitions.filter(t=>t.from==='@entry');
    if (entry.length!==1 || entry[0].conditionGroups.length || entry[0].duration) continue;
    const id=entry[0].to;
    const motion=layer.states.find(s=>s.id===id)?.motion;
    if (motion?.kind!=='clip' || motion.speed!==1 || !/^clip-\d+$/.test(motion.clip)) continue;
    const index=Number(motion.clip.slice(5)), animation=animations[index];
    if (!animation || animation.enableWorkArea || !['loop','one-shot'].includes(motion.playback)) continue;
    const exits=layer.transitions.filter(t=>t.from===id);
    if (layer.transitions.some(t=>t.from==='@any'||(t.from!=='@entry' && t.to===id)) ||
      exits.some(t=>motion.playback==='loop'||t.duration||t.exitTime!==1||t.conditionGroups.length)) continue;
    const {duration,fps}=animation;
    const timing={duration,loop:motion.playback==='loop'};
    for (const curve of animation.curves) {
      const string=curve.target.sourceName==='CustomPropertyString';
      if ((!string && curve.target.sourceName!=='CustomPropertyNumber') || curve.property!=='propertyValue' ||
          !curve.keys.length || curve.keys.some(k=>![0,1].includes(k.interpolationType))) continue;
      const binding=records[records.findIndex(r=>r.visit.neutralObjectId===curve.target.sourceObjectId)+1];
      if (binding?.visit.sourceName!=='DataBindContext' || binding.fields.propertyKey!==(string?246:243) ||
          binding.fields.flags!==1 || binding.fields.converterId!==undefined) continue;
      const op=hierarchy.resolveOperand?.([],binding.fields.sourcePathIds);
      const ref=op && hierarchy.resolvedModelPaths.get(JSON.stringify(op.modelPath));
      if (!ref || op.kind!==(string?'string':'number') || op.readOnly) continue;
      tracks.push({...timing,instance:ref.instance,path:[...ref.path,op.property],
        keys:curve.keys.map(k=>[k.time,k.value,k.interpolationType])});
      mapped.add(binding.visit.neutralObjectId);
      covered.add(curve.target.sourceObjectId);
    }
    // Stateful component properties occupy serialized slots even though they
    // have no drawable node. Resolve the owning mount, never the first model.
    let clip=-1, target, times;
    for(const {visit,fields} of records) {
      if(visit.sourceName==='LinearAnimation') {clip++;times=target=undefined;}
      if(clip!==index)continue;
      if(visit.sourceName==='KeyedObject'){target=slots[fields.objectId];times=undefined;}
      if(visit.sourceName==='KeyedProperty'){
        times=undefined;
        if(fields.propertyKey!==1016 || target?.visit.sourceName!=='ViewModelInstanceTrigger')continue;
        const parent=slots[target.fields.parentId];
        if(parent?.visit.sourceName!=='ViewModelInstance')continue;
        const host=slots[parent.fields.parentId]?.visit.neutralObjectId;
        const scope=hierarchy.bindingScopes.find(s=>s.modelPath.length===1 &&
          s.modelPath[0]?.mount===host && s.context.modelId===parent.fields.viewModelId);
        const ref=scope && hierarchy.resolvedModelPaths.get(JSON.stringify(scope.modelPath));
        const property=scope?.context.properties[target.fields.viewModelPropertyId??0];
        if(!ref || property?.sourceName!=='ViewModelPropertyTrigger')continue;
        times=[];
        tracks.push({...timing,instance:ref.instance,path:[...ref.path,property.name],times});
      }
      if(visit.sourceName==='KeyFrameCallback' && times)times.push((fields.frame??0)/fps);
    }
  }
  if(covered.size) graph.warnings=graph.warnings.filter(w=>!covered.has(w.objectId)||w.message!=='Unmapped state clip property propertyValue');
  return tracks.filter(t=>t.keys || t.times.length);
}
