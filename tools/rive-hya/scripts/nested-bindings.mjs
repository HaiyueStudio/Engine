import {converterRecords} from './live-conditions.mjs';
import {arithmeticTokens,integerFormula} from './integer-formula.mjs';
import {lowerComputedNumbers,numericExpression} from './computed-numbers.mjs';
import {decodeRiveManifest} from '../consumer/rive-assets.mjs';
import { lowerBoundCore, riveBindingPath, scalarBindings } from './bound-properties.mjs';

// NameBased sources carry an index into the file's own manifest. Preserve
// names until the delegate is mounted: two scopes can declare the same name.
export function resolveManifestBindings(records) {
  const assets=records.filter(r=>r.visit.sourceName==='ManifestAsset');
  if (assets.length!==1) return;
  const data=records[assets[0].index+1];
  if(data?.visit.sourceName!=='FileAssetContents' || !data.fields.bytes?.base64) return;
  let manifest;
  try {manifest=decodeRiveManifest(Uint8Array.from(atob(data.fields.bytes.base64),c=>c.charCodeAt(0)));}
  catch { return; } // Keep the original unresolved binding diagnostic for malformed assets.
  for(const row of records) {
    const fields=row.fields;
    if(row.visit.sourceName!=='DataBindContext' || ![16,17,18,26].includes(fields.flags)) continue;
    const ids=riveBindingPath(fields.sourcePathIds);
    if(!ids.length) continue;
    const resolved=manifest.paths.get(ids[0]);
    const path=resolved?.length?resolved:ids;
    if(path.length>32) continue;
    const names=path.map(id=>manifest.names.get(id));
    if(names.some(name=>!name)) continue;
    // No numeric byte path here: an unsupported name must never alias slot 0.
    row.fields={...fields,flags:fields.flags&15,sourcePathIds:{names}};
  }
}

// Bind to a path from the selected root. Replacing a nested instance then
// redirects its writes, including when two siblings use the same model type.
export function lowerNestedBindings(source, records, hierarchy, paintTargets, texts, runValues) {
  const root = hierarchy.bindingScopes[0];
  if (!root || root.prefix || (!root.context.nestedProperties.length && !root.context.listProperties.length && !runValues))
    return [];
  const { document } = source;
  const definition = document.models[0];
  const instance = document.instances[0];
  const definitions = new Map([[root.context.modelId, definition]]);
  const sources = new Map();
  const boards = new Map();
  let board;
  for (const row of records) {
    if (row.visit.sourceName === 'Artboard') {
      board = new Set();
      boards.set(row.visit.neutralObjectId, board);
    }
    board?.add(row.visit.neutralObjectId);
  }
  const pathKey = (path) => JSON.stringify(path);
  const reachable = new Map([[pathKey([]), { instance: instance.id, path: [] }]]);
  const contexts = new Map();
  const plans = new Map(hierarchy.liveLists.map((list) => [pathKey(list.path), list]));
  const generatedByParent=Map.groupBy(hierarchy.liveLists.filter(list=>list.generated),list=>pathKey(list.path.slice(0,-1)));
  const itemIdentities = new Map();
  const emptyListOwners = new Map();
  const wrapperIds = new Set([instance.id]);
  // Generated instance ids are traversal offsets. A new sibling or a different
  // authored order must not redirect an edit to another row on board replacement.
  const identities = new Map([[instance.id, ['root',definition.id]]]);
  const occurrences = new Map();
  function appendInstance(next) {
    if (document.instances.length >= 16384) throw Error('Nested model expansion exceeds the conversion budget');
    document.instances.push(next);
  }
  const edges = new Map();
  const artboardProperties=new Map();
  for (const entry of hierarchy.entries) if (entry.artboardVariant) {
    const v=entry.artboardVariant;
    if (!artboardProperties.has(v.model)) artboardProperties.set(v.model,new Set());
    artboardProperties.get(v.model).add(v.property);
  }
  for (const id of artboardProperties.get(root.context.modelId)??[]) {
    if (definition.properties.some(p=>p.id===id)) continue;
    const value=root.context.values[id]??-1;
    definition.properties.push({id,kind:'number',defaultValue:value});
    instance.values[id]=value;
  }
  function reaches(from, to) {
    const pending = [from],
      seen = new Set();
    while (pending.length) {
      const current = pending.pop();
      if (current === to) return true;
      if (seen.has(current)) continue;
      seen.add(current);
      pending.push(...(edges.get(current) ?? []));
    }
    return false;
  }
  // HYA requires a DAG of schemas. Unfold recursive Rive *types* only
  // along actual finite instance paths. Rows at the same level share a schema.
  const projections = new Map();
  const instanceKey = ctx => JSON.stringify([ctx.modelId,ctx.instanceId ?? 0]);
  function schemaKey(parent, modelId) {
    if (!runValues || (typeof parent==='number' && !reaches(modelId,parent))) return modelId;
    const pair = JSON.stringify([parent,modelId]);
    if (!projections.has(pair)) projections.set(pair, 'level-' + projections.size);
    return projections.get(pair);
  }
  function modelFor(modelId, key) {
    if (definitions.has(key)) return definitions.get(key);
    const typed = scalarBindings(records, {modelIndex:modelId, partial:true, unbound:true, scope:new Set()});
    if (!typed) return;
    const target = {...typed.document.models[0], id:'nested-model-' + key};
    for (const id of artboardProperties.get(modelId) ?? [])
      target.properties.push({id,kind:'number',defaultValue:-1});
    delete target.defaultInstance;
    if (target.id === definition.id) target.id += '-nested';
    definitions.set(key, target);
    document.models.push(target);
    for (const domain of typed.document.enums)
      if (!document.enums.some(e => e.id === domain.id)) document.enums.push(domain);
    return target;
  }
  function populate(context, model, row, path, ancestors, parentKey) {
    contexts.set(pathKey(path), { context, model, path, row });
    const refs = [...context.nestedProperties];
    const lists=Object.entries(context.lists);
    for (const list of generatedByParent.get(pathKey(path))??[]) lists.push([list.path.at(-1),list.generated]);
    for (const [name, items] of lists) {
      const reserve = plans.get(pathKey([...path, name]))?.reserve ?? [];
      const types = [
        ...new Set([
          ...hierarchy.viewModels.listModelTypes(context.modelId, name),
          ...items.map(i=>i.viewModelId),
          ...reserve.map((i) => i.viewModelId),
          ...(hierarchy.listItemModels?.get(JSON.stringify([context.modelId, name])) ?? []),
        ]),
      ];
      if (!types.length) {
        // An empty, untyped collection can still be observed for structural
        // changes. Opaque row keys carry identity only, never model fields.
        if(runValues && !items.length && !model.properties.some(p=>p.id===name) &&
            records.some((r,i)=>r.visit.sourceName==='DataBindContext' && r.fields.propertyKey===835 &&
              records[i+2]?.visit.sourceName==='TransitionSelfComparator' &&
              riveBindingPath(r.fields.sourcePathIds).join('/')===context.modelId+'/'+context.properties.findIndex(p=>p.name===name))) {
          model.properties.push({id:name,kind:'list',item:{kind:'string'},defaultValue:[]});
          row.values[name]=[];
        }
        continue;
      }
      const mixed = types.length > 1;
      const wrapper =
        'list-model-' + parentKey + '-' + context.properties.findIndex((p) => p.name === name);
      const prior = model.properties.find((p) => p.id === name);
      if (
        prior &&
        (prior.kind !== 'list' || prior.item.model !== (mixed ? wrapper : definitions.get(schemaKey(parentKey,types[0]))?.id))
      )
        continue;
      if (!items.length && !reserve.length && !mixed && (runValues || !reaches(types[0],parentKey))) {
        const key=schemaKey(parentKey,types[0]);
        const target = modelFor(types[0],key);
        if (target) {
          if (!prior) model.properties.push({id:name, kind:'list', item:{kind:'model',model:target.id}, defaultValue:[]});
          row.values[name] = [];
          if (!edges.has(parentKey)) edges.set(parentKey, new Set());
          edges.get(parentKey).add(key);
        }
      }
      for (const [index, item] of [...items, ...reserve].entries())
        refs.push({
          propertyName: name,
          modelId: item.viewModelId,
          instanceId: item.viewModelInstanceId,
          index,
          initial: index < items.length,
          counted: plans.get(pathKey([...path,name]))?.countProperty!==undefined,
          wrapper: mixed ? wrapper : undefined,
        });
    }
    for (const ref of refs) {
      if (!runValues && reaches(ref.modelId,parentKey)) continue;
      const child = hierarchy.viewModels.contextForModel(ref.modelId, ref.instanceId);
      if (!child) continue;
      if (ancestors.has(instanceKey(child)) || ancestors.size>=64) {
        // A mixed-list wrapper can cost two HYA schema hops. Preserve the
        // reachable prefix without aliasing a cycle to the first instance.
        if(runValues) (hierarchy.modelLimits??=new Set()).add(ancestors.size>=64?'depth':'cycle');
        continue;
      }
      const key=schemaKey(parentKey,ref.modelId);
      const target = modelFor(ref.modelId,key);
      if (!target) continue;
      const isItem = ref.index !== undefined;
      const nextPath = isItem ? [...path, ref.propertyName, ref.index] : [...path, ref.propertyName];
      // File::completeViewModelInstance shares copies of an authored instance between
      // property and list references. Factory-filled lists must stay the same live list.
      const sharedKey=!ref.counted && Number.isSafeInteger(ref.instanceId) && ref.initial!==false && child.listProperties.length &&
        !child.nestedProperties.length && Object.values(child.lists).every(items=>!items.length) &&
        child.listProperties.every(p=>!plans.get(pathKey([...nextPath,p.name]))?.reserve?.length)
        ? key+'/'+ref.instanceId : undefined;
      const prior=sharedKey && emptyListOwners.get(sharedKey);
      let id = prior?.id ?? 'nested-instance-' + document.instances.length;
      if (id === instance.id) id += '-local';
      if (ref.counted) for (const p of child.properties) {
        if (p.sourceName!=='ViewModelPropertySymbolListIndex') continue;
        if (!target.properties.some(v=>v.id===p.name)) target.properties.push({id:p.name,kind:'number',defaultValue:0});
        child.values[p.name]=ref.index;
        child.countedIndex=p.name;
      }
      const props = target.properties.filter((p) => p.kind !== 'model' && p.kind !== 'list');
      const next = prior ?? {
        id,
        model: target.id,
        scope: 'local',
        values: Object.fromEntries(
          props.map((p) => [
            p.id,
            p.kind==='trigger' ? false : child.values[p.id] ?? (artboardProperties.get(ref.modelId)?.has(p.id) ? -1 : undefined) ??
              { number: 0, enum: 0, string: '', boolean: false, color: [0, 0, 0, 1] }[p.kind],
          ]),
        ),
      };
      if (
        props.some(
          (p) =>
            p.kind === 'enum' &&
            !document.enums.find((e) => e.id === p.enum)?.values.some((v) => v.value === next.values[p.id]),
        )
      )
        continue;
      if (!prior) {
        appendInstance(next);
        if (sharedKey) emptyListOwners.set(sharedKey,next);
      }
      let itemId = id;
      if (ref.wrapper) {
        let wrapper = document.models.find((m) => m.id === ref.wrapper);
        if (!wrapper) {
          wrapper = { id: ref.wrapper, properties: [] };
          document.models.push(wrapper);
        }
        const key = 'type-' + ref.modelId;
        if (!wrapper.properties.some((p) => p.id === key))
          wrapper.properties.push({ id: key, kind: 'model', nullable: true, model: target.id });
        // Each list occurrence has its own typed wrapper, even when its child is shared.
        const base = id + '-item';
        itemId = base;
        for (let suffix = document.instances.length; wrapperIds.has(itemId); suffix++) itemId = base + '-' + suffix;
        wrapperIds.add(itemId);
        appendInstance({ id: itemId, model: wrapper.id, scope: 'local', values: { [key]: id } });
      }
      if (runValues) {
        const parentKey = identities.get(row.id);
        const key = [ref.propertyName, child.modelName ?? target.id,
          isItem ? child.instanceName ?? child.instanceId : null];
        const base = JSON.stringify([row.id,...key]);
        const occurrence = occurrences.get(base) ?? 0;
        occurrences.set(base,occurrence+1);
        const identity = [...parentKey, ...key, occurrence];
        if (!prior) identities.set(id, identity);
        if (ref.wrapper) identities.set(itemId, [...identity,'wrapper']);
      }
      if (!model.properties.some((p) => p.id === ref.propertyName)) {
        model.properties.push(
          isItem
            ? {
                id: ref.propertyName,
                kind: 'list',
                item: { kind: 'model', model: ref.wrapper ?? target.id },
                defaultValue: [],
              }
            : { id: ref.propertyName, kind: 'model', model: target.id, nullable: true },
        );
      }
      if (!edges.has(parentKey)) edges.set(parentKey, new Set());
      edges.get(parentKey).add(key);
      const parent = reachable.get(pathKey(path));
      if (isItem) {
        const values = (row.values[ref.propertyName] ??= []);
        if (ref.initial) values.push(itemId);
        itemIdentities.set(pathKey(nextPath), itemId);
        reachable.set(pathKey(nextPath), { instance: id, path: [] });
      } else {
        row.values[ref.propertyName] = id;
        reachable.set(pathKey(nextPath), {
          instance: parent.instance,
          path: [...parent.path, ref.propertyName],
        });
      }
      populate(child, target, next, nextPath, new Set([...ancestors, instanceKey(child)]),key);
    }
  }
  populate(root.context, definition, instance, [], new Set([instanceKey(root.context)]),root.context.modelId);
  // Global view models occupy a file slot, shared by all mounts in this
  // composition. Keep the slot distinct from same-named local properties.
  const globals=new Map(), rowIndices=new Map();
  if (runValues) for (const [modelId,model] of records.filter(r=>r.visit.sourceName==='ViewModel').entries()) {
    if(model.fields.viewModelType!==2 || modelId===root.context.modelId) continue;
    const context=hierarchy.viewModels.contextForModel(modelId,0);
    if(!context || context.listProperties.length || context.nestedProperties.length) continue;
    const target=modelFor(modelId,modelId);
    if(!target) continue;
    const path=[{global:modelId}], id='global-instance-'+modelId;
    const values=Object.fromEntries(target.properties.map(p=>
      [p.id,p.kind==='trigger'?false:context.values[p.id]??p.defaultValue]));
    const row={id,model:target.id,scope:'global',values};
    appendInstance(row);
    identities.set(id,['global',modelId]);
    reachable.set(pathKey(path),{instance:id,path:[]});
    const owner={context,model:target,path,row};
    globals.set(modelId,owner);
    contexts.set(pathKey(path),owner);
  }
  if (runValues) for (const scope of hierarchy.bindingScopes) {
    if (!scope.privateInstance) continue;
    const ctx=scope.context, target=modelFor(ctx.modelId,ctx.modelId);
    if(!target || !reachable.has(pathKey(scope.modelPath.slice(0,-1)))) continue;
    const id='private-instance-'+document.instances.length;
    const values=Object.fromEntries(target.properties.filter(p=>p.kind!=='list'&&p.kind!=='model').map(p=>
      [p.id,p.kind==='trigger'?false:ctx.values[p.id]??p.defaultValue]));
    const row={id,model:target.id,scope:'local',values};
    appendInstance(row);
    identities.set(id,['mount',scope.prefix,target.id]);
    reachable.set(pathKey(scope.modelPath),{instance:id,path:[]});
    contexts.set(pathKey(scope.modelPath),{context:ctx,model:target,path:scope.modelPath,row});
  }
  if (runValues && identities.size>1)
    hierarchy.artboardIdentities = Array.from(identities, ([id,key])=>({id,key}));
  hierarchy.resolvedModelPaths = reachable;
  // Source paths begin with a model type from the data-context ancestry.
  // Resolve that type against this instance, then follow authored reference properties.
  hierarchy.resolveOperand = (scopePath, field) => {
    if (!Array.isArray(scopePath)) return;
    if (field?.names) {
      const names=field.names;
      for(let i=scopePath.length;i>=0;i--){
        let owner=contexts.get(pathKey(scopePath.slice(0,i)));
        if(!owner) continue;
        for(const step of names.slice(0,-1)){
          owner=contexts.get(pathKey([...owner.path,step]));
          if(!owner) break;
        }
        if(!owner) continue;
        const property=names.at(-1);
        if(!owner.context.properties.some(p=>p.name===property)) continue;
        const declaration=owner.model.properties.find(p=>p.id===property);
        return declaration && {property,kind:declaration.kind,declaration,modelPath:owner.path,
          sourceType:owner.context.properties.find(p=>p.name===property)?.sourceName};
      }
      // Manifest paths can omit the model name. Only accept one
      // unambiguous global match after exhausting the local ancestry.
      const property=names.at(-1);
      const matches=[...globals.values()].filter(g=>
        (names.length===1 || names.length===2 && g.context.modelName===names[0]) &&
        g.model.properties.some(p=>p.id===property));
      if(matches.length!==1) return;
      const [owner]=matches, declaration=owner.model.properties.find(p=>p.id===property);
      return {property,kind:declaration.kind,declaration,modelPath:owner.path,
        sourceType:owner.context.properties.find(p=>p.name===property)?.sourceName};
    }
    const [modelId, ...indices] = riveBindingPath(field);
    if (!indices.length) return;
    let owner;
    for (let i = scopePath.length; i >= 0; i--) {
      const candidate = contexts.get(pathKey(scopePath.slice(0, i)));
      if (candidate?.context.modelId === modelId) { owner = candidate; break; }
    }
    owner??=globals.get(modelId);
    if (!owner) return;
    for (const index of indices.slice(0, -1)) {
      const property = owner.context.properties[index];
      if (property?.sourceName !== 'ViewModelPropertyViewModel') return;
      owner = contexts.get(pathKey([...owner.path, property.name]));
      if (!owner) return;
    }
    const name = owner.context.properties[indices.at(-1)]?.name;
    const declaration = owner.model.properties.find(p => p.id === name);
    if (!declaration) return;
    const symbol=owner.context.properties[indices.at(-1)]?.sourceName==='ViewModelPropertySymbolListIndex';
    if (symbol && owner.context.countedIndex!==name) return;
    return { property: name, kind: declaration.kind, declaration, modelPath: owner.path,
      sourceType:owner.context.properties[indices.at(-1)]?.sourceName,
      ...(symbol && {readOnly:true,countedIndex:true}) };
  };
  if (runValues) {
    const nodes = new Map(hierarchy.entries.map((n) => [n.objectId, n]));
    const instances = new Map(document.instances.map((i) => [i.id, i]));
    for (const list of hierarchy.liveLists) {
      const parent = reachable.get(pathKey(list.path.slice(0, -1)));
      if (!parent) continue;
      let current = instances.get(parent.instance);
      for (const part of parent.path) current = instances.get(current?.values[part]);
      const name = list.path.at(-1),
        items = current?.values[name],
        host = nodes.get(list.host);
      if (!host || host.nodeEligible === false || !Array.isArray(items) || items.length !== list.initialCount) continue;
      const slots = list.roots.map((root, index) => ({
        node: root,
        item: itemIdentities.get(pathKey([...list.path, index])),
        ...(list.capacity && index>=list.initialCount && {template:'type-'+list.reserve[index-list.initialCount].viewModelId}),
        ...(index >= list.initialCount && { alpha: nodes.get(root).listSlotOpacity }),
      }));
      if (slots.some((slot) => !slot.item || nodes.get(slot.node)?.nodeEligible === false)) continue;
      host.listSlots = slots;
      if(list.countProperty===undefined) for(const [index,slot] of slots.entries()) {
        const rowPath=[...list.path,index];
        const ctx=contexts.get(pathKey(rowPath))?.context;
        const symbol=ctx?.properties.findIndex(p=>p.sourceName==='ViewModelPropertySymbolListIndex');
        if(symbol===undefined || symbol<0) continue;
        rowIndices.set(pathKey(rowPath),{modelId:ctx.modelId,symbol,property:name,
          modelPath:list.path.slice(0,-1),indexOperation:{op:'custom',protocol:'org.haiyue.list-index',
            port:list.positional?'position':'item',arguments:list.positional?{index}:{item:slot.item}}});
      }
      if(list.capacity) host.listCapacity=list.capacity;
      if (list.positional) host.positionalList = true;
      if (list.flow) host.listFlow = {...list.flow, initialCount:list.initialCount};
      source.bind(list.host + '-items', list.countProperty??name, list.host, [list.countProperty?'itemCount':'items']);
      document.bindings.at(-1).source = {
        mode: 'explicit',
        instance: parent.instance,
        path: [...parent.path, list.countProperty??name],
      };
    }
  }
  // The list index is a computed, read-only operand. Other consumers must
  // never see it as a stored number or a writable property on the row.
  hierarchy.machineIndexOperand=(scopePath,field)=>{
    const row=rowIndices.get(pathKey(scopePath));
    if(!row || field?.names) return;
    const [model,index,...tail]=riveBindingPath(field);
    if(model===row.modelId && index===row.symbol && !tail.length)
      return {...row,kind:'number',declaration:{kind:'number'},readOnly:true};
  };
  // Resolve the complete property path separately for each mount. A delegate
  // may bind directly to a sibling model or to a property of its parent.
  // Leave converters and write actions to their respective owners.
  const readEntries = new Map(), converterTable=converterRecords(records);
  const eases=records.filter(r=>r.visit.sourceName.endsWith('Interpolator')&&!r.visit.sourceName.startsWith('DataConverter'));
  if (runValues) {
    let owner, board;
    for (const row of records) {
      if (row.visit.sourceName==='Artboard') board=row.visit.neutralObjectId;
      if (row.visit.sourceName!=='DataBindContext') { owner=row; continue; }
      if (!owner || ![0,1,2,10].includes(row.fields.flags??0) ||
          ![7,8,13,14,15,16,17,18,33,34,35,37,38,39,42,47,89,114,115,116,118,136,210,218,690,692,206,243,245,246,268,274,390,498,499,836,872].includes(row.fields.propertyKey)) continue;
      const entries=readEntries.get(board)??[];
      entries.push({owner,record:row,key:row.fields.propertyKey});
      readEntries.set(board,entries);
    }
  }
  const outcomes = new Map();
  // The editor host resolves an unassigned external artboard via slot.sync.
  // Only a unique mounted slot with a real string property is addressable.
  const slotsByName=Map.groupBy(hierarchy.entries.filter(n=>n.externalSlot),n=>n.externalSlot.property);
  for (const [property,slots] of slotsByName) {
    if (slots.length===1 && slots[0].slotBindingId && slots[0].externalSlot.instance===instance.id &&
        definition.properties.some(p=>p.id===property && p.kind==='string')) {
      const slot=slots[0];
      source.bind(slot.slotBindingId,property,slot.objectId,['componentProperty',slot.slotBindingId,property]);
      slot.externalSlot.binding=slot.slotBindingId;
      outcomes.set(slot.slotBindingId,true);
    }
  }
  // Mounted component ports alias the actual parent leaf. Preserve ownership
  // separately for each mount, even if they reuse the same child artboard.
  hierarchy.componentOperands=new Map();
  for(const scope of hierarchy.bindingScopes) if(scope.componentFields) {
    const ports=new Map();
    for(const {binding,property} of scope.componentFields) {
      const f=binding.fields, index=property.fields.viewModelPropertyId;
      const kind=({575:'number',593:'boolean',555:'color',561:'string',560:'enum'})[f.propertyKey];
      const operand=hierarchy.resolveOperand(scope.modelPath,f.sourcePathIds);
      if(!kind || f.converterId!==undefined || ![0,2,10].includes(f.flags??0) || operand?.kind!==kind ||
          property.visit.sourceName!=='ViewModelInstance'+kind[0].toUpperCase()+kind.slice(1)) continue;
      const ref=reachable.get(pathKey(operand.modelPath)), name=scope.context.properties[index]?.name;
      if(!ref || !name || (f.flags && operand.readOnly)) continue;
      const id=binding.visit.neutralObjectId;
      source.bind(scope.prefix+id,operand.property,scope.slots.get(0).objectId,['componentProperty',property.visit.neutralObjectId,name]);
      const alias=document.bindings.at(-1);
      if (f.flags===2) {
        const destination=contexts.get(pathKey(operand.modelPath));
        const value=property.fields.propertyValue??({number:0,boolean:false,string:'',color:[0,0,0,1],enum:0})[kind];
        destination.row.values[operand.property]=value;
      }
      alias.direction=f.flags?'two-way':'read';
      alias.source={mode:'explicit',instance:ref.instance,path:[...ref.path,operand.property]};
      ports.set(index,{...operand,readOnly:!f.flags});
      outcomes.set(binding.visit.neutralObjectId,true);
    }
    hierarchy.componentOperands.set(scope.slots,(field,path=scope.modelPath)=>{
      const ids=riveBindingPath(field);
      if(ids[0]===scope.context.modelId) return ids.length===2 ? ports.get(ids[1]) : undefined;
      return hierarchy.resolveOperand(path,field);
    });
  }
  for (const scope of hierarchy.bindingScopes) for (const entry of scope.slots.values()) {
    const v=entry.artboardVariant;
    if (!v) continue;
    const ref=reachable.get(pathKey(scope.modelPath));
    const supported=ref && definitions.get(v.model)?.properties.some(p=>p.id===v.property && p.kind==='number');
    outcomes.set(v.id,(outcomes.get(v.id)??true) && !!supported);
    if (!supported) continue;
    entry.collectionVariants=v.variants;
    source.bind(scope.prefix+v.id,v.property,entry.objectId,['variant']);
    document.bindings.at(-1).source={mode:'explicit',instance:ref.instance,path:[...ref.path,v.property]};
  }
  // Attribute a source list binding only when every expanded host actually uses it.
  for (const entry of hierarchy.entries) {
    if (entry.sourceName !== 'ArtboardComponentList') continue;
    const binding = hierarchy.listBindings.get(entry.sourceObjectId);
    if (binding) outcomes.set(binding.id,(outcomes.get(binding.id) ?? true) && !!entry.listSlots);
  }
  for (const scope of hierarchy.bindingScopes) {
    if (!scope.prefix && !runValues) continue;
    if (runValues) {
      const entries=[], origins=new Map(), channels=new Map();
      for (const original of readEntries.get(scope.board)??[]) {
        const entry={...original};
        const {record}=entry, id=record.visit.neutralObjectId;
        const resolve=hierarchy.componentOperands.get(scope.slots);
        const resolved=resolve ? resolve(record.fields.sourcePathIds) : hierarchy.resolveOperand(scope.modelPath,record.fields.sourcePathIds);
        const ref=resolved && reachable.get(pathKey(resolved.modelPath));
        if (!ref) { outcomes.set(id,false); continue; }
        const channel=[118,136,210,218].indexOf(entry.key);
        if(channel>=0) {
          const owner=entry.owner;
          const group=channels.get(owner)??new Map();
          channels.set(owner,group);
          if(group.has(channel)||record.fields.flags||record.fields.converterId!==undefined||resolved.kind!=='number')
            group.set(channel,null);
          else group.set(channel,{entry,resolved,ref});
          continue;
        }
        if (record.fields.converterId!==undefined) {
          if(record.fields.flags===1 || resolved.kind!=='number' || [206,243,245,246,268,836,872].includes(entry.key)) continue;
          const initialValues=[];
          const expression=numericExpression(records,converterTable,eases,record.fields.converterId,operand=>{
            const field=operand.fields.sourcePathIds;
            const leaf=resolve ? resolve(field) : hierarchy.resolveOperand(scope.modelPath,field);
            if(leaf?.kind!=='number') return;
            const key=pathKey(leaf.modelPath), from=reachable.get(key);
            if(!from) return;
            initialValues.push(contexts.get(key).row.values[leaf.property]);
            return {instance:from.instance,path:[...from.path,leaf.property]};
          });
          if(!expression) {outcomes.set(id,false);continue;}
          entry.arithmetic=expression;
          if(record.fields.flags) {
            const chain=numberChain(records,converterTable,record.fields.converterId,expression.operands);
            if(!chain) {outcomes.set(id,false);continue;}
            expression.args.inverse=chain.inverse;
            expression.restore=value=>initialNumber(chain.inverse,value,initialValues);
            const field=['x','y','rotation','scaleX','scaleY','opacity'][entry.key-13];
            if(!(record.fields.flags&8) && !Number.isFinite(expression.restore(entry.owner.fields[field]??(entry.key>=16?1:0)))) {
              outcomes.set(id,false);continue;
            }
          }
        }
        if (entry.key===206 && resolved.kind==='number' && !record.fields.flags && entry.owner.visit.sourceName==='Image') {
          const image=[...scope.slots.values()].find(node=>node.sourceObjectId===entry.owner.visit.neutralObjectId);
          const context=contexts.get(pathKey(resolved.modelPath))?.context;
          if (!image?.imageVariants || image.nodeEligible===false ||
              !context?.properties.some(p=>p.name===resolved.property && p.sourceName==='ViewModelPropertyAssetImage')) continue;
          image.collectionVariants=image.imageVariants.map(({value,node})=>({value,node}));
          source.bind(scope.prefix+id,resolved.property,image.objectId,['variant']);
          document.bindings.at(-1).source={mode:'explicit',instance:ref.instance,path:[...ref.path,resolved.property]};
          if(!outcomes.has(id)) outcomes.set(id,true);
          continue;
        }
        const custom=({243:'Number',245:'Boolean',246:'String',836:'Color',872:'Enum'})[entry.key];
        if(custom && entry.owner.visit.sourceName==='CustomProperty'+custom &&
            (custom!=='Enum'||resolved.declaration.enum==='rive-enum-'+entry.owner.fields.enumId) &&
            resolved.kind===custom.toLowerCase() && entry.owner.fields.name && (!record.fields.flags || !resolved.readOnly)) {
          const name=entry.owner.fields.name;
          source.bind(scope.prefix+id,resolved.property,scope.slots.get(0).objectId,['customProperty',entry.owner.visit.neutralObjectId,name]);
          const binding=document.bindings.at(-1);
          binding.direction=record.fields.flags===1?'write':record.fields.flags?'two-way':'read';
          binding.source={mode:'explicit',instance:ref.instance,path:[...ref.path,resolved.property]};
          if([1,2].includes(record.fields.flags)) contexts.get(pathKey(resolved.modelPath)).row.values[resolved.property]=entry.owner.fields.propertyValue??({Color:[0,0,0,1],String:'',Enum:0,Number:0,Boolean:false})[custom];
          if(!outcomes.has(id)) outcomes.set(id,true);
          continue;
        }
        if(record.fields.flags===1) continue;
        if(record.fields.flags && !(resolved.kind==='number' && [13,14,15,16,17,18].includes(entry.key))) continue;
        if(record.fields.flags && resolved.readOnly) continue;
        if(entry.arithmetic && resolved.kind!=='number')continue;
        origins.set(id,{...ref,entry,resolved});
        entries.push({...entry,kind:resolved.kind,property:resolved.property});
      }
      // A paint has one HYA color destination. Combine all four byte
      // channels before writing, so a frame never presents a partial color.
      for(const [owner,group] of channels) {
        const rgba=[0,1,2,3].map(i=>group.get(i));
        if(!rgba.every(Boolean) || !['SolidColor','GradientStop'].includes(owner.visit.sourceName)) continue;
        const {entry,resolved,ref}=rgba[0],id=entry.record.visit.neutralObjectId;
        entry.arithmetic={port:'rgba8',args:{refs:rgba.map(c=>({instance:c.ref.instance,path:[...c.ref.path,c.resolved.property]}))},
          related:rgba.slice(1).map(c=>c.entry.record.visit.neutralObjectId)};
        origins.set(id,{...ref,entry,resolved});
        entries.push({...entry,key:owner.visit.sourceName==='SolidColor'?37:38,kind:'color',property:resolved.property});
      }
      const accepted=lowerBoundCore({entries,bindPart(id,property,target,targetPath,index) {
        const ref=origins.get(id);
        const chain=ref.entry.arithmetic, converter=chain?'numeric-'+scope.prefix+id:undefined;
        if(chain && !index)document.converters.push({id:converter,version:1,operations:[{op:'custom',
          protocol:'org.haiyue.formula-f32',port:chain.port??'evaluate',arguments:chain.args}]});
        source.bind(scope.prefix+id+(index?'-part-'+index:''),property,target,targetPath,converter);
        const binding=document.bindings.at(-1);
        binding.source={mode:'explicit',instance:ref.instance,path:[...ref.path,property]};
        if(ref.entry.record.fields.flags) {
          binding.direction='two-way';
          if(!(ref.entry.record.fields.flags&8)) {
            const field=({13:'x',14:'y',15:'rotation',16:'scaleX',17:'scaleY',18:'opacity'})[ref.entry.key];
            const leaf=ref.resolved;
            const destination=contexts.get(pathKey(leaf.modelPath));
            const initial=ref.entry.owner.fields[field]??(ref.entry.key>=16?1:0);
            destination.row.values[property]=chain?chain.restore(initial):initial;
          }
        }
      }},scope.slots,paintTargets,texts,true);
      for (const {record,arithmetic} of entries) {
        const id=record.visit.neutralObjectId;
        for(const member of [id,...(arithmetic?.related??[])])
          outcomes.set(member,(outcomes.get(member)??true) && accepted.has(id));
      }
      continue;
    }
    const ids = boards.get(scope.board);
    if (!ids) continue;
    let typed = sources.get(scope.board);
    if (!sources.has(scope.board)) {
      typed = scalarBindings(records, {
        modelIndex: scope.context.modelId,
        scope: ids,
        partial: true,
        unbound: true,
      });
      sources.set(scope.board, typed);
    }
    if (!typed) continue;
    const mapped =
      scope.modelPath && reachable.has(pathKey(scope.modelPath))
        ? lowerBoundCore(
            {
              ...typed,
              bind(id, property, target, targetPath) {
                source.bind(scope.prefix + id, property, target, targetPath);
                const resolved = reachable.get(pathKey(scope.modelPath));
                document.bindings.at(-1).source = {
                  mode: 'explicit',
                  instance: resolved.instance,
                  path: [...resolved.path, property],
                };
              },
            },
            scope.slots,
            paintTargets,
            texts,
            runValues,
          )
        : new Set();
    for (const entry of typed.entries) {
      const id = entry.record.visit.neutralObjectId;
      outcomes.set(id, (outcomes.get(id) ?? true) && mapped.has(id));
    }
  }
  if(runValues) lowerComputedNumbers(records,hierarchy,source,outcomes);
  return [...outcomes].filter(([, all]) => all).map(([id]) => id);
}

// A two-way chain can only invert bijective steps. Preserve the authored
// evaluation order and float32 rounding at every intermediate boundary.
export function numberChain(records,table,index,operands=new Map()) {
  const steps=[], visiting=new Set();
  let remaining=64;
  function visit(id) {
    const row=table[id];
    if(!row || visiting.has(id) || --remaining<0)return false;
    if(row.visit.sourceName==='DataConverterGroup') {
      visiting.add(id);
      let i=row.index+1;
      while(records[i]?.visit.sourceName==='DataConverterGroupItem')
        if(!visit(records[i++].fields.converterId))return false;
      visiting.delete(id);
      return i>row.index+1;
    }
    if(row.visit.sourceName==='DataConverterFormula') {
      let i=row.index+1;
      const rows=[], values=[];
      while(records[i]?.visit.sourceName.startsWith('FormulaToken')) {
        const token=records[i++];
        rows.push(token);
        if(token.visit.sourceName==='FormulaTokenValue') {
          const v=records[i]?.visit.sourceName==='DataBindContext'?operands.get(records[i++]):token.fields.operationValue??1;
          if(v===undefined)return false;
          values.push(v);
        }
      }
      if(records[i]?.visit.sourceName==='DataBindContext')return false;
      const formula=integerFormula(rows,undefined,true);
      if(!formula)return false;
      // Rive's DataConverterFormula::reverseConvert calls convert again.
      let offset=0;
      const tokens=formula.tokens.map(t=>t.kind==='value'?values[offset++]:t.value);
      steps.push({forward:tokens,inverse:tokens});
      return true;
    }
    if(!['DataConverterOperationValue','DataConverterSystemNormalizer','DataConverterSystemDegsToRads'].includes(row.visit.sourceName))return false;
    const parameter=records[row.index+1];
    const type=row.fields.operationType??0;
    const value=parameter?.visit.sourceName==='DataBindContext'?operands.get(parameter):row.fields.operationValue??1;
    if(!Number.isFinite(value) && !/^ref[0-9]+$/.test(value))return false;
    const forward=arithmeticTokens(type,['input'],value),inverse=arithmeticTokens(type,['input'],value,true);
    if(!forward || !inverse)return false;
    steps.push({forward,inverse});return true;
  }
  if(!visit(index) || steps.length>63)return;
  const compose=(steps,field)=>{
    let tokens=['input'];
    for(const item of steps) {
      tokens=item[field].flatMap(t=>t==='input'?tokens:[t]);
      if(tokens.length>128)return;
    }
    return tokens;
  };
  const forward=compose(steps,'forward'),inverse=compose(steps.reverse(),'inverse');
  if(!forward || !inverse)return;
  return {forward,inverse,restore:input=>initialNumber(inverse,input)};
}

// Use the same float32 op boundaries as the frame VM for initial write-back.
function initialNumber(tokens,input,refs=[]) {
  const f=Math.fround, stack=[];
  const functions=[Math.min,Math.max,x=>Math.sign(x)*Math.round(Math.abs(x)),Math.ceil,Math.floor,
    Math.sqrt,Math.pow,Math.exp,Math.log,Math.cos,Math.sin,Math.tan,Math.acos,Math.asin,Math.atan,Math.atan2];
  for(const t of tokens) {
    if(t==='input')stack.push(f(input));
    else if(typeof t==='number')stack.push(f(t));
    else if(t.startsWith('ref'))stack.push(f(refs[Number(t.slice(3))]));
    else if(t.startsWith('f')) {
      const [op,count]=t.slice(1).split(':').map(Number);
      stack.push(f(functions[op](...stack.splice(-count))));
    }else{
      const b=stack.pop(),a=stack.pop();
      let value=t==='+'?a+b:t==='-'?a-b:t==='*'?a*b:t==='/'?a/b:f(a%Math.abs(b));
      if(t==='%' && value<0)value+=Math.abs(b);
      stack.push(f(value));
    }
    if(!Number.isFinite(stack.at(-1)))return;
  }
  return stack.length===1?stack[0]:undefined;
}
