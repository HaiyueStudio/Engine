import {geometryBindings,riveBindingPath,scalarBindings} from './bound-properties.mjs';
import {converterRecords,modelCallbacks} from './live-conditions.mjs';
import {textConverter} from './converted-text.mjs';
import {collectionClip,collectionComponents,collectionInterpolator,warningOverlay,mountWarning} from './collection-state.mjs';
import {hoverPaints,mountHover} from './collection-hover.mjs';
import {parseMachines} from './source-graph.mjs';

// Resolve source indices in the template's own machine and model, before expanding pool members.
function templateControls(records, boardName, mountedModel) {
  const start = records.findIndex(r=>r.visit.sourceName==='Artboard' && r.fields.name===boardName);
  if (start<0) throw Error('Unknown collection template '+boardName);
  const end = records.findIndex((r,i)=>i>start && r.visit.sourceName==='Artboard');
  const rows = records.slice(start,end<0?records.length:end);
  const source = scalarBindings(records,{modelIndex:mountedModel??rows[0].fields.viewModelId,partial:true,unbound:true,
    scope:new Set(rows.map(r=>r.visit.neutralObjectId))});
  const callbacks = modelCallbacks(rows,source,new Map(),false);
  const machine = parseMachines(rows)[rows[0].fields.defaultStateMachineId??0];
  const clips = rows.filter(r=>r.visit.sourceName==='LinearAnimation');
  const components=collectionComponents(rows);
  const poses = [], edges = [];
  for (const layer of machine.layers) for (const state of layer.states) {
    for (const edge of state.transitions) {
      const to = layer.states[edge.record.fields.stateToId]?.record;
      const cb = callbacks.get(edge.conditions[0]);
      if (edge.conditions.length!==1 || (edge.record.fields.flags&1) ||
          to?.visit.sourceName!=='AnimationState' || cb?.kind!=='predicate' || cb.comparator!=='equal') continue;
      const route={clip:clips[to.fields.animationId??0]?.fields.name,index:to.fields.animationId??0,layer:layer.record,cb,
        duration:(edge.record.fields.duration??0)/1000,interpolation:collectionInterpolator(edge.record.fields,components)};
      edges.push(route);
      if (state.record.visit.sourceName==='AnyState' && !route.duration) poses.push(route);
    }
  }
  const listeners = machine.listeners.flatMap(l=>{
    const event = ['pointer-enter','pointer-exit'][l.record.fields.listenerTypeValue??0];
    const cb = callbacks.get(l.actions[0]);
    return event && l.record.visit.sourceName==='StateMachineListenerSingle' && l.actions.length===1 &&
      cb?.kind==='model-write' && cb.type==='boolean' ? [{event,cb}] : [];
  });
  const modelId=rows[0].fields.viewModelId;
  const inactive=rows.flatMap((row,i)=>{
    if (row.visit.sourceName!=='DataBindContext' || rows[i-1]?.visit.sourceName!=='BindablePropertyNumber' ||
        row.fields.propertyKey!==636) return [];
    const path=riveBindingPath(row.fields.sourcePathIds);
    return path.length===2 && path[0]!==modelId ? [{id:row.visit.neutralObjectId,modelId,requestedModel:path[0],slot:path[1]}] : [];
  });
  return {poses,edges,listeners,source,inactive,rows};
}

// Match the two authored enum branches of a mounted item. The owner is
// supplied by the list/drag factory, including loader boards without a model.
function collectionEnumRoutes(rows, modelId, viewModels) {
  const machine=parseMachines(rows)[rows[0].fields.defaultStateMachineId??0];
  const clips=rows.filter(r=>r.visit.sourceName==='LinearAnimation');
  const routes=[];
  for (const layer of machine?.layers??[]) {
    const any=layer.states.find(s=>s.record.visit.sourceName==='AnyState');
    const branches=[];
    for (const edge of any?.transitions??[]) {
      if (edge.conditions.length!==1 || edge.record.fields.duration || edge.record.fields.flags) continue;
      const condition=edge.conditions[0], at=rows.indexOf(condition);
      const [operand,binding,comp,literal]=rows.slice(at+1,at+5);
      const target=layer.states[edge.record.fields.stateToId]?.record;
      if (condition.visit.sourceName!=='TransitionViewModelCondition' || operand?.visit.sourceName!=='BindablePropertyEnum' ||
          binding?.visit.sourceName!=='DataBindContext' || binding.fields.propertyKey!==637 || binding.fields.flags ||
          binding.fields.converterId!==undefined || comp?.visit.sourceName!=='TransitionPropertyViewModelComparator' ||
          literal?.visit.sourceName!=='TransitionValueEnumComparator' || target?.visit.sourceName!=='AnimationState') continue;
      const [root,...indices]=riveBindingPath(binding.fields.sourcePathIds);
      if (root!==modelId) continue;
      let context=viewModels.contextForModel(root);
      const path=[];
      for (const i of indices) {
        const property=context?.properties[i];
        if (!property) break;
        path.push(property.name);
        context=property.sourceName==='ViewModelPropertyViewModel' ? viewModels.contextForModel(property.viewModelReferenceId) : undefined;
      }
      if (!path.length || path.length!==indices.length) continue;
      const clip=clips[target.fields.animationId??0];
      if (clip) branches.push({id:binding.visit.neutralObjectId,path,op:condition.fields.opValue??0,
        value:literal.fields.value??0,clip:clip.fields.name});
    }
    if (branches.length===2 && branches.length===any.transitions.length &&
        JSON.stringify(branches[0].path)===JSON.stringify(branches[1].path)) routes.push(branches);
  }
  return routes;
}

// Collection templates use the same core shapes, paints, sprites and text as a standalone artboard.
// Discard metadata-only leaves and remap local mask references when the player instantiates a row.
function visualTemplate(document) {
  const source = new Map(document.nodes.map(n => [n.id,n]));
  const used = new Set();
  function include(id) {
    if (!id || used.has(id)) return;
    const node = source.get(id);
    if (!node) throw Error('Missing template parent or clip '+id);
    used.add(id);
    include(node.parent);
    include(node.composite?.source);
  }
  // Generated layout clips are dependencies, never independent row paints.
  // Retain a clip only if one of the remaining visuals actually uses it.
  for (const node of document.nodes)
    if (node.components.length && !node.id.endsWith('::rive-layout-clip-mask')) include(node.id);
  return document.nodes.filter(node => used.has(node.id)).map(node => {
    const {id,parent,transform,components,composite} = node;
    if (composite && composite.kind !== 'mask') throw Error('Unsupported nested template composite');
    const extensions = Object.fromEntries(['riveFeather','riveDither','outlineCoverage','rectAntialias','mergedStrokeWidth','flowBoxV1','flowPathV1']
      .filter(key=>node.extensions?.[key]).map(key=>[key,node.extensions[key]]));
    if (node.extensions?.compositeCoverage === 'rounded-stroke' ||
        (node.extensions?.compositeCoverage === true && components.some(c=>c.stroke)))
      extensions.compositeCoverage = node.extensions.compositeCoverage;
    return {id,components,...(parent && {parent}),...(transform && {transform}),...(composite && {composite}),
      ...(Object.keys(extensions).length && {extensions})};
  });
}

// The script toggles the authored Add pose independently of slot occupancy.
// Draw order is not hierarchy order, so collect descendants by parent id.
export function slotVisuals(off, on) {
  const poses = [off, on].map(doc => doc.nodes.filter(n => !n.id.includes('::list-')));
  const hidden = new Set(poses[0].filter(n => n.transform?.opacity === 0).map(n => n.id));
  const children = new Map();
  const pending = [];
  for (const node of poses[1]) {
    if (hidden.has(node.id) && (node.transform?.opacity ?? 1) > 0) pending.push(node.id);
    if (!children.has(node.parent)) children.set(node.parent, []);
    children.get(node.parent).push(node.id);
  }
  const marker = new Set();
  while (pending.length) {
    const id = pending.pop();
    if (marker.has(id)) continue;
    marker.add(id);
    for (const child of children.get(id) ?? []) pending.push(child);
  }
  const [base, empty] = poses.map((nodes, i) => visualTemplate({nodes:nodes.map(n =>
    marker.has(n.id) === (i === 1) ? n : {...n,components:[]})}));
  if (!empty.length || !base.length) throw Error('Missing authored slot background or Add pose');
  // The translucent finish must share the fractional silhouette of the
  // feathered plate. Empty-slot marks also have subpixel stroke edges.
  for (const node of [...base, ...empty]) {
    if (node.extensions?.outlineCoverage && (node.components.some(c => c.stroke) ||
        (node.components.some(c => c.feather?.inner) &&
         node.components.some(c => c.fill?.kind?.endsWith('-gradient')))))
      node.extensions.compositeCoverage = true;
  }
  return {base, empty, emptyMembers:marker};
}

// Item and Info both mount the small CategoryIcon Solo, not the menu
// artboard. Retain the authored slot transform and the outer grid mask.
export function itemVisual(source, anchor, icon, clipped, label, imageId) {
  const labels = new Set(Array.isArray(label) ? label : [label]);
  const glyph = visualTemplate(icon).map(n=>({...n,parent:n.parent??anchor}));
  if (!glyph.length) throw Error('Missing CategoryIcon pose');
  // The nested draw can occur well after the transform that owns it. Replace
  // its painted subtree in place so later sibling paints stay in front.
  const nested = n=>n.id.startsWith(anchor+'::');
  const insertion = source.nodes.find(n=>nested(n) && n.components.length && !n.id.endsWith('::rive-layout-clip-mask'));
  const nodes = source.nodes.flatMap(n=>{
    if (nested(n)) return n===insertion ? glyph : [];
    const node={...n,components:n.components.filter(c=>(c.type!=='sprite2d' || imageId && n.id.endsWith('::'+imageId)) && (c.type!=='text2d' || labels.has(n.id)))};
    return !insertion && n.id===anchor ? [node,...glyph] : [node];
  });
  const result = visualTemplate({nodes});
  // Keep fractional coverage before compositing with the scroll viewport.
  if (clipped) for (const node of result) {
    if (node.components.some(c=>c.type==='org.haiyue.vector-shape@1' && c.commands.endsWith('Z')))
      node.extensions={...node.extensions,outlineCoverage:true,compositeCoverage:true};
  }
  return result;
}

function owners(artifacts,ledger) {
  const ensure = (capability, document) => {
    let part = artifacts.find(a => a.capability === capability);
    if (!part) {
      part = {id:capability,capability,representation:'native-semantic',document};
      artifacts.push(part);
      ledger.push({feature:'collection.'+capability,capability,representation:'native-semantic',count:1,artifactId:part.id});
    }
    return part.document;
  };
  const data = ensure('data-binding',{format:'haiyue-data-binding',version:1,extension:'org.haiyue.data-binding@1',
    models:[],instances:[],bindings:[],enums:[],components:[],converters:[],propertyGroups:[]});
  const input = ensure('interaction',{format:'haiyue-interaction',version:1,extension:'org.haiyue.interaction@1',
    targets:[],listeners:[],dragThreshold:4});
  const visual = 'collection-visual';
  const hitTargets=new Map(input.targets.map(t=>[t.id,t]));
  data.models.push({id:visual,properties:[
    {id:'position',kind:'list',item:{kind:'number'},defaultValue:[0,0]},
    {id:'visible',kind:'boolean',defaultValue:true},
    {id:'reveal',kind:'number',defaultValue:1},
  ]});
  function control(node, position, visible, animated=false, visibility='visible') {
    const id = node.id+'-visual';
    data.instances.push({id,model:visual,scope:'local',values:{position,visible,reveal:animated?0:1}});
    if (animated) data.bindings.push({id:id+'-reveal',direction:'read',source:{mode:'explicit',instance:id,path:['reveal']},
      target:node.id,targetPath:['opacity']});
    for (const [name,targetPath] of [['position',['transform','position']],[visibility,['visibility']]])
      data.bindings.push({id:id+'-'+name,direction:'read',source:{mode:'explicit',instance:id,path:[name]},target:node.id,targetPath});
    return id;
  }
  function hit(node,w,h,clip) {
    const id = node.id+'-hit';
    const prior=hitTargets.get(id);
    if (prior) {
      if (clip && !prior.clips?.includes(clip)) (prior.clips??=[]).push(clip);
      return id;
    }
    node.extensions ??= {};
    (node.extensions.listHitTargets ??= []).push({part:'interaction',target:id});
    const target={id,order:input.targets.length,hitArea:{kind:'rect',rect:[0,0,w,h]},...(clip && {clips:[clip]})};
    input.targets.push(target);
    hitTargets.set(id,target);
    return id;
  }
  return {data,control,hit};
}

function list(model,id,item) {
  const prior = model.properties.find(p=>p.id===id);
  if (prior && prior.item?.model !== item) throw Error('Conflicting collection item model');
  if (!prior) model.properties.push({id,kind:'list',item:{kind:'model',model:item},defaultValue:[]});
}

function frame(width,height) {
  return {type:'org.haiyue.vector-shape@1',commands:'MLLLZ',values:[0,0,width,0,width,height,0,height],
    stroke:{color:[0,1,0.5372549019607843,1],width:3,lineJoin:'miter',lineCap:'butt',miterLimit:4,transformMode:'fixed'}};
}

// Keep the run tied to the actual binding value, including the font's axes,
// kerning and advance. The player falls back to live shaping for other values.
export function shapeCounter(node, key, value, shapers) {
  const run = node.extensions?.shapedTextV1?.find(r=>r.key===key);
  const face = run && shapers?.get(node.id)?.get(key);
  if (!face || !Number.isSafeInteger(value) || value < 0) return;
  const plan = face.plan(String(value));
  if (!plan) return;
  Object.assign(run, plan);
  const text = node.components[0], style = text.styleRuns?.[key-1] ?? text;
  return face.advance(plan.text,style.fontSize ?? text.fontSize,style.tracking ?? text.tracking ?? 0);
}

// Shape the finite collection counts using the same font instance as the
// authored value. Share digit outlines while retaining per-string kerning.
export function shapeCountRange(node, maximum, shapers) {
  const run=node.extensions?.shapedTextV1?.[0];
  const face=run && shapers?.get(node.id)?.get(run.key);
  if (!face || !Number.isSafeInteger(maximum) || maximum<1 || maximum>1024) return;
  const paths=[], indices=new Map(), strings=[];
  for (let i=0;i<=maximum;i++) {
    if (String(i)===run.text) continue;
    const plan=face.plan(String(i));
    if (!plan) continue;
    const local=plan.paths.map(path=>{
      const key=JSON.stringify(path);
      if (!indices.has(key)) { indices.set(key,paths.length); paths.push(path); }
      return indices.get(key);
    });
    strings.push({text:plan.text,positions:plan.positions.map(([id,...rest])=>[local[id],...rest])});
  }
  if (strings.length) run.countForms={paths,strings};
}

// Match an icon's actual equality and inequality transitions against the two model owners.
function iconSelectionReads(records, boardName, resolve) {
  const reads = [];
  let inBoard = false;
  const predicates = new Set();
  for (const [i,r] of records.entries()) {
    if (r.visit.sourceName === 'Artboard') inBoard = r.fields.name === boardName;
    if (!inBoard || r.visit.sourceName !== 'TransitionViewModelCondition') continue;
    const op = r.fields.opValue ?? 0;
    if (op !== 0 && op !== 1) continue;
    const bindings = [];
    for (const start of [i+1,i+4]) {
      const [value,binding,comparator] = records.slice(start,start+3);
      if (value?.visit.sourceName !== 'BindablePropertyEnum' || binding?.visit.sourceName !== 'DataBindContext' ||
          comparator?.visit.sourceName !== 'TransitionPropertyViewModelComparator' || binding.fields.propertyKey !== 637 ||
          binding.fields.flags || binding.fields.converterId !== undefined) break;
      bindings.push(binding);
    }
    if (bindings.length !== 2) continue;
    const [left,right] = bindings.map(binding=>resolve(binding.fields.sourcePathIds));
    if (!left || !right || left.kind !== 'enum' || right.kind !== 'enum' || left.declaration.enum !== right.declaration.enum ||
        left.property !== 'id' || right.property !== 'enumCategory') continue;
    reads.push(...bindings.map(b=>b.visit.neutralObjectId));
    predicates.add(op);
  }
  return predicates.size === 2 && reads.length === 4 ? reads : [];
}

const inventoryKinds=['transfer-items','equipment-slots','storage-slots','item-pool','item-details'];
function inventoryScriptSet(request,kinds) {
  return request.imported.report.input.sha256==='6ff18f16bc96efe5fa7027bf5f149c55d722f5894f6f28083548d65ec40ca9cf' &&
    inventoryKinds.every(k=>kinds.has(k));
}

// CategoryMenuIcon contains a design-time Quick Use placeholder. The script
// replaces it for *every* row. Retain the placement anchor, but do not mount
// a second machine referencing an unbound model under the hidden Solo.
export function prepareCategoryTemplates(request,programs,hierarchy,records) {
  const kinds=new Set(hierarchy.entries.filter(n=>n.sourceName==='ScriptedDrawable')
    .map(n=>programs.get(n.fields.scriptAssetId)?.kind));
  if(!inventoryScriptSet(request,kinds))return;
  const anchors=new Set(hierarchy.entries.filter(n=>n.sourceObjectId==='object:00023463' &&
    n.objectId.includes('::object:00023970::list-')).map(n=>n.objectId));
  if(!anchors.size)return;
  const template=templateControls(records,'Icon QuickUse');
  const board=template.rows[0], index=board.fields.defaultStateMachineId??0;
  const source=parseMachines(template.rows)[index];
  const lights=template.poses.filter(p=>p.cb.type==='number' && p.cb.property==='iconLight');
  if(!source || new Set(lights.map(p=>p.cb.value)).size!==3)return;
  const mounts=hierarchy.machineScopes.filter(s=>s.board===board.visit.neutralObjectId && s.index===index &&
    anchors.has(s.prefix.slice(0,-2)));
  if(mounts.length!==anchors.size || new Set(mounts.map(s=>s.prefix)).size!==anchors.size)return;
  const prefixes=mounts.map(s=>s.prefix);
  const replaced=id=>prefixes.some(p=>id.startsWith(p));
  hierarchy.categoryAnchors=anchors;
  hierarchy.categoryMachine=source.record.visit.neutralObjectId;
  hierarchy.entries=hierarchy.entries.filter(n=>!replaced(n.objectId));
  hierarchy.machineScopes=hierarchy.machineScopes.filter(s=>!replaced(s.prefix));
  hierarchy.bindingScopes=hierarchy.bindingScopes.filter(s=>!replaced(s.prefix));
  hierarchy.animationScopes=hierarchy.animationScopes.filter(s=>!replaced(s.nodeByComponentIndex.get(0).objectId));
}

export async function lowerCollections({request,programs,hierarchy,records,nodes,textShapers,artifacts,template,featureLedger,coverageByObjectId,warnings}) {
  const root = nodes.find(n=>n.id===hierarchy.artboardObjectId);
  if (!root) return;
  const drawables = hierarchy.entries.filter(e=>e.sourceName==='ScriptedDrawable');
  const kindOf = entry => programs.get(entry.fields.scriptAssetId)?.kind;
  const kinds = new Set(drawables.map(kindOf));
  if (inventoryScriptSet(request,kinds)) {
    const {data,control,hit} = owners(artifacts,featureLedger);
    const controls = new Map();
    const controlFor = board => {
      if (!controls.has(board)) controls.set(board,templateControls(records,board));
      return controls.get(board);
    };
    const receipt = cb => coverageByObjectId.set(cb.id,{capability:'data-binding',
      artifactId:artifacts.find(a=>a.capability==='data-binding').id});
    const state = artifacts.find(a=>a.capability==='state-machine').document;
    const machine = state.stateMachines[0];
    const interaction = artifacts.find(a=>a.capability==='interaction').document;
    function bindHover(board,instance,target,collectionHover) {
      const listeners = controlFor(board).listeners;
      for (const {cb,event} of listeners) {
        // The grid routes this exact pair through its captured pointer. A
        // second screen-space enter would arm a row underneath a dragged item.
        if (cb.property===collectionHover && cb.type==='boolean' &&
            ((event==='pointer-enter' && cb.value===true) || (event==='pointer-exit' && cb.value===false))) {
          receipt(cb);
          continue;
        }
        const port = 'collection-write-'+cb.type;
        if (!machine.inputs.some(i=>i.id===port)) machine.inputs.push({id:port,type:cb.type,defaultValue:false});
        const id = target+'-'+event;
        data.bindings.push({id,direction:'write',source:{mode:'explicit',instance,path:[cb.property]},
          target:machine.id+'/'+port,targetPath:['value']});
        interaction.listeners.push({id,target,event,phases:['target'],actions:[{kind:'data-set',binding:id,value:cb.value}]});
        receipt(cb);
      }
    }
    for (const entry of drawables) {
      const kind = kindOf(entry);
      if (!inventoryKinds.includes(kind)) continue;
      const capability = kind === 'transfer-items' ? 'interaction' : 'data-binding';
      const artifactId = artifacts.find(a=>a.capability===capability).id;
      coverageByObjectId.set(entry.sourceObjectId,{capability,artifactId});
      const warning = warnings.find(w=>w.objectId===entry.sourceObjectId && w.message.startsWith('Script drawing requires'));
      if (warning) warning.message = 'Partial native script coverage ('+kind+'): desktop Inventory, category lists, hover details and bounded slot transfers.';
    }
    const top = data.instances[0];
    const model = id => data.models.find(m=>m.id===id);
    const itemModel = model('nested-model-17');
    const templates = [];
    const collections = [];
    const geometry = ['numPositionX','numPositionY','numScaleX','numScaleY'];
    const geometryGroups=geometryBindings(records);
    function rowGeometry(board,modelId,host,item,size) {
      const context=hierarchy.viewModels.contextForModel(modelId,0);
      const groups=controlFor(board).rows.flatMap(r=>geometryGroups.get(r.visit.neutralObjectId)??[]);
      if (groups.length!==4 || new Set(groups.map(g=>g.axis)).size!==4) return;
      const outputs=[];
      for(const g of groups) {
        const indices=riveBindingPath(g.field);
        const property=context.properties[indices[1]];
        if (indices.length!==2 || indices[0]!==modelId || property?.sourceName!=='ViewModelPropertyNumber' ||
            property.name!==geometry[g.axis]) return;
        outputs.push({axis:g.axis,instance:item,path:[property.name]});
      }
      host.extensions.geometryOutputsV1={size,origin:[0,0],outputs};
      groups.forEach(receipt);
    }
    function listReceipt(binding,model,property) {
      if (binding?.model===model && hierarchy.viewModels.contextForModel(model,0)?.propertyNames[binding.property]===property)
        receipt(binding);
    }
    const grid = data.instances.find(i=>i.id===top.values.propertyOfItemGrid);
    const menu = data.instances.find(i=>i.id===top.values.propertyOfMenuGrid);
    const gridOwners = [grid, ...data.instances.filter(i=>i.model===grid.model && i!==grid)];
    const byId = new Map(nodes.map(n=>[n.id,n]));
    const get = id=>byId.get(id);
    // Generated hosts keep their existing coordinate and input parents. Their
    // visuals occupy the authored list's painter slot, including an initially empty list.
    const placed = new Map();
    function place(host, node) {
      if (!host) throw Error('Missing authored collection paint host for '+node.id);
      if (!placed.has(host)) placed.set(host,[]);
      placed.get(host).push(node);
    }
    // A script-owned paint slot aligns its changing label inside an explicit
    // reserve. Measuring the same label as a hug child would shift it twice.
    const reserveLabel = node => {
      const box=get(node.parent)?.extensions?.flowBoxV1;
      if(box?.measureText)delete box.measureText;
      return node.components[0];
    };
    const board=hierarchy.entries.find(e=>e.objectId===root.id).fields;
    Object.assign(top.values,{numWidth:board.width,numHeight:board.height});
    // Top Data's last child follows the intrinsic mission width. Equal flex shares
    // overlap the credits with the mission when the instance supplies a long name.
    const header='object:00020526::object:';
    const mission=get(header+'00021745::object:00021774');
    get(header+'00021747').transform.position[0]=get(header+'00021743').transform.position[0]+
      mission.transform.position[0]+mission.components[0].values[2]+40;
    const creditNode=get(header+'00021749::object:00021807');
    const credits=reserveLabel(creditNode);
    const topData=data.instances.find(i=>i.id===top.values.propertyOfTopData);
    const value=data.instances.find(i=>i.id===topData?.values.credit)?.values.value;
    const advance=shapeCounter(creditNode,1,value,textShapers);
    const creditBox=get(header+'00021749::object:00021804').components[0];
    const width=advance===undefined ? creditBox.values[2]+12 : creditBox.values[2]-credits.size[0]+advance;
    creditBox.values[2]=creditBox.values[4]=width;
    // The original glyphs draw at the text node origin. Keep the extra
    // layout padding on the backing plate, outside the glyph tessellator.
    credits.size[0]=advance ?? width;
    credits.position[0]=advance===undefined ? width/2-20 : advance/2;
    credits.textAlign=advance===undefined ? 'center' : 'left';
    // Preserve the right edge when a multi-run count grows from 0/0 to 0/16.
    for (const id of ['00021845','00021876']) {
      const text=reserveLabel(get('object:00020545::object:'+id));
      text.position[0]=text.size[0]-48;
      text.size[0]=96;
      text.textAlign='right';
    }
    // Reconcile the two list slots with the content box after the script has
    // populated the menu. Flow recomputes positions from the first slot's base.
    const host=get('object:00020534::object:00022135');
    const [icons,gridSlot]=host.extensions.listSlots.map(s=>get(s.node));
    const flow=host.extensions.listFlow;
    const gridBackground=get(gridSlot.id.slice(0,gridSlot.id.lastIndexOf('::'))+'::object:00022160');
    const [,,gridWidth]=gridBackground.components[0].values;
    const gridHeight=get('object:00020534::object:00022138').transform.position[1]-
      get(host.parent).transform.position[1];
    // Retain the authored leading inset. The item grid begins after the
    // icon host's content width, excluding its own leading padding.
    const iconPrefix=icons.id.slice(0,icons.id.lastIndexOf('::'));
    const iconPadding=get(iconPrefix+'::object:00023969').transform.position[0];
    flow.extents=[flow.extents[0]-iconPadding,gridWidth];
    const iconColumn=icons.transform.position[0]+flow.extents[0]+flow.gap;
    gridSlot.transform.position[0]=iconColumn;
    for (const rect of [gridBackground,get(gridBackground.composite.source)]) {
      const values=rect.components[0].values;
      values[5]=values[7]=gridHeight;
    }
    // The fill and clip are the same rectangle. Paint its coverage once:
    // sampling a separate binary mask drops the last half-covered row.
    // Content still inherits the original clip, including future children.
    const gridMask=get(gridBackground.composite.source);
    const plate=gridBackground.components[0], clipShape=gridMask.components[0];
    if (gridBackground.components.length===1 && plate.fill?.kind==='solid' && !plate.stroke && !plate.feather &&
        plate.commands==='MLLLZ' && clipShape.commands===plate.commands &&
        gridMask.parent===gridBackground.parent && JSON.stringify(gridMask.transform)===JSON.stringify(gridBackground.transform) &&
        JSON.stringify(clipShape.values)===JSON.stringify(plate.values)) {
      const clipped={id:gridBackground.id+'::content-clip',parent:gridBackground.id,components:[],composite:gridBackground.composite};
      for (const child of nodes) if (child.parent===gridBackground.id) child.parent=clipped.id;
      delete gridBackground.composite;
      nodes.push(clipped);
    }
    // The script supplies the actual category artboards, replacing the default
    // nested icon and its selection layers. Keep the list identity for bindings.
    const iconList=get(iconPrefix+'::object:00023970');
    const iconSlots=iconList.extensions.listSlots;
    const gridOrigin=[215,310];
    const clipOrigin=[0,0];
    for(let n=gridBackground;n && n!==root;n=get(n.parent)) {
      clipOrigin[0]+=n.transform?.position?.[0]??0;
      clipOrigin[1]+=n.transform?.position?.[1]??0;
    }
    const viewport = {id:'item-grid-viewport',parent:root.id,components:[],transform:{position:clipOrigin}};
    nodes.push(viewport);
    const scrollTarget = hit(viewport,gridWidth,gridHeight);
    const mask={id:'item-grid-mask',parent:root.id,transform:{position:clipOrigin},
      components:[{...gridBackground.components[0],fill:{kind:'solid',color:[1,1,1,1],opacity:1}}]};
    const surface={id:'item-grid-content',parent:root.id,components:[],
      composite:{kind:'mask',operation:'intersect',mode:'alpha',source:mask.id}};
    nodes.push(mask,surface);
    // Both presentations share one model and template. Only dragged and
    // equipped items leave the clipped grid and its corresponding hit area.
    model('collection-visual').properties.push(...['inGrid','outside'].map(id=>({id,kind:'boolean',defaultValue:false})));
    const gridPaintHost = get(gridBackground.id.slice(0,gridBackground.id.lastIndexOf('::'))+'::object:00022166');
    const gridScope=hierarchy.bindingScopes.find(s=>[...s.slots.values()].some(n=>n.objectId===gridPaintHost.id));
    const gridOwner=hierarchy.resolvedModelPaths.get(JSON.stringify(gridScope.modelPath)).instance;
    if (!gridOwners.some(i=>i.id===gridOwner)) throw Error('Missing bound item grid owner');
    listReceipt(hierarchy.listBindings.get(gridPaintHost.id.split('::').at(-1)),gridScope.context.modelId,'itemList');
    const gridRecords=controlFor('ItemGrid').rows;
    const converters=converterRecords(records);
    const scroll=gridRecords.find((r,i)=>gridRecords[i-1]?.visit.sourceName==='ScrollConstraint' &&
      r.visit.sourceName==='DataBindContext' && r.fields.propertyKey===762 && !r.fields.flags);
    const normalizer=scroll && converters[scroll.fields.converterId];
    const scrollOperand=scroll && hierarchy.resolveOperand(gridScope.modelPath,scroll.fields.sourcePathIds);
    const scrollInput=normalizer?.visit.sourceName==='DataConverterSystemNormalizer' && normalizer.fields.operationType===2 &&
      Number.isFinite(normalizer.fields.operationValue) && scrollOperand?.kind==='number' &&
      JSON.stringify(scrollOperand.modelPath)===JSON.stringify(gridScope.modelPath)
      ? {property:scrollOperand.property,scale:normalizer.fields.operationValue} : undefined;
    if(scrollInput) receipt({id:scroll.visit.neutralObjectId});
    function poolVisual(id,visual,position) {
      const node={id,parent:surface.id,components:[],transform:{position},extensions:{collectionTemplate:visual}};
      const outside={...node,id:id+'-free',parent:root.id,extensions:{}};
      nodes.push(node,outside);
      place(gridPaintHost,node);
      const owner=control(node,position,false,false,'inGrid');
      data.bindings.push({id:id+'-rank',direction:'read',source:{mode:'explicit',instance:owner,path:['rank']},target:id,targetPath:['collection','rank']});
      for(const [field,targetPath] of [['outside',['visibility']],['outsidePosition',['transform','position']]])
        data.bindings.push({id:outside.id+'-'+field,direction:'read',source:{mode:'explicit',instance:owner,path:[field]},
          target:outside.id,targetPath});
      const target=hit(node,95,95,scrollTarget);
      return {owner,target,outsideTarget:hit(outside,95,95)};
    }
    const domains = data.enums.find(e=>e.id===model(menu.model).properties.find(p=>p.id==='enumCategory').enum);
    const slotTemplates = new Map();
    const loaderRules = new Map();
    const addTemplate = async name => {
      if (!slotTemplates.has(name)) {
        const pose = state => template(name,name==='BackPackMedicalItem'?[state,'Opacity 100']:state);
        const {base,empty,emptyMembers} = slotVisuals(await pose('AddOff'),await pose('AddOn'));
        const slot = {visual:templates.push(base)-1,marker:templates.push(empty)-1};
        const sizes = controlFor(name).poses.filter(p=>p.cb.property==='itemSize' && p.cb.type==='number');
        if (sizes.length===2 && sizes[0].layer===sizes[1].layer && sizes[0].cb.value!==sizes[1].cb.value) {
          slot.sizes = [];
          for (const p of sizes) {
            const pose = state => template(name, [state,'Opacity 100',{clipIndex:p.index}]);
            const variant = slotVisuals(await pose('AddOff'),await pose('AddOn'));
            slot.sizes.push({condition:p.cb,visual:templates.push(variant.base)-1,marker:templates.push(variant.empty)-1});
          }
        }
        const controls=controlFor(name);
        const warning=controls.edges.filter(p=>p.cb.property==='isWarning' && p.cb.type==='boolean' && !p.duration);
        const enter=warning.find(p=>p.cb.value);
        if (enter && warning.some(p=>!p.cb.value && p.layer===enter.layer)) {
          const layers=['AddOff',...(name==='BackPackMedicalItem'?['Opacity 100']:[]),{clipIndex:enter.index}];
          const doc=await template(name,layers);
          const clip=collectionClip(controls.rows,enter.clip);
          slot.warning=clip && warningOverlay(doc,clip);
          if (slot.warning) warning.forEach(p=>receipt(p.cb));
        }
        slot.hover=await hoverPaints(controls,'isHover',template,name,['AddOn',...(name==='BackPackMedicalItem'?['Opacity 100']:[])]);
        if (slot.hover) slot.hover.emptyMembers=emptyMembers;
        if (slot.hover) slot.hover.edges.forEach(p=>receipt(p.cb));
        slotTemplates.set(name,slot);
      }
      return slotTemplates.get(name);
    };
    const make = (id,visual,position,visible,w,h,host) => {
      const node = {id,parent:root.id,components:[],transform:{position},extensions:{collectionTemplate:visual}};
      nodes.push(node);
      place(host,node);
      const owner = control(node,position,visible);
      return {owner,target:hit(node,w,h)};
    };
    // Fixed geometry of the signed desktop artboard, in its own logical coordinates.
    for (const [prefix,ownerId,key,type,board,x,y,w,h,columns,count,accept] of [
      ['large',top.values.propertyOfEquipment,'weaponList',12,'EquipmentTileA',842.5,300,320,220,1,2,['Weapon']],
      ['small',top.values.propertyOfEquipment,'bottomList',11,'EquipmentTileB',842.5,760,155,95,2,2,['Shield','Medical Supplies','Quick Use','Tool','Key','Ammo','Miscellaneous']],
      ['storage',top.values.propertyOfBackpackHealth,'backpackList',29,'BackPackMedicalItem',1360,300,96,96,4,16,['Tool','Quick Use','Ammo','Key','Miscellaneous']],
      ['medical',top.values.propertyOfBackpackHealth,'medicalList',29,'BackPackMedicalItem',1360,774,96,96,4,4,['Medical Supplies']],
    ]) {
      const owner = data.instances.find(i=>i.id===ownerId);
      const id = 'nested-model-'+type;
      if (!model(id)) {
        const typed = scalarBindings(records,{modelIndex:type,partial:true,unbound:true,scope:new Set()}).document;
        const record = {...typed.models[0],id};
        delete record.defaultInstance;
        for (const domain of typed.enums) if (!data.enums.some(e=>e.id===domain.id)) data.enums.push(domain);
        data.models.push(record);
      }
      list(model(id),'vmPropertyList',itemModel.id);
      list(model(owner.model),key,id);
      const rows = [];
      const {visual,marker,sizes,warning,hover} = await addTemplate(board);
      const rules=controlFor(board).rows.filter(r=>r.visit.sourceName==='ArtboardListMapRule' && r.fields.viewModelId===17);
      if (rules.length!==1) throw Error('Ambiguous item artboard for '+board);
      loaderRules.set(rows,rules[0].fields.artboardId);
      const container = {large:'00020540::object:00022081',small:'00020540::object:00022085',
        storage:'00020545::object:00021858',medical:'00020545::object:00021888'}[prefix];
      const slotHost = get('object:'+container);
      listReceipt(hierarchy.listBindings.get(slotHost.id.split('::').at(-1)),Number(owner.model.replace('nested-model-','')),key);
      const loaderComponent=collectionComponents(controlFor(board).rows)[rules[0].fields.parentId];
      listReceipt(hierarchy.listBindings.get(loaderComponent?.visit.neutralObjectId),type,'vmPropertyList');
      for (let i=0;i<count;i++) {
        const item = 'slot-'+prefix+'-'+i;
        const position = [x+i%columns*(w===96?105:w+10),y+Math.floor(i/columns)*(h===96?105:h+10)];
        const values = Object.fromEntries(geometry.map((k,j)=>[k,[...position,w,h][j]]));
        data.instances.push({id:item,model:id,scope:'local',values:{...values,vmPropertyList:[]}});
        rows.push({item,position,size:[w,h],...make(item,visual,position,true,w,h,slotHost)});
        const visualOwner=data.instances.find(v=>v.id===rows.at(-1).owner);
        const controls=model(visualOwner.model).properties;
        if (!controls.some(p=>p.id==='rank')) controls.push({id:'rank',kind:'number',defaultValue:0});
        visualOwner.values.rank=i;
        const slotNode=nodes.find(n=>n.id===item);
        slotNode.extensions.collectionPaintGroup=slotHost.id;
        rowGeometry(board,type,slotNode,item,[w,h]);
        data.bindings.push({id:item+'-rank',direction:'read',source:{mode:'explicit',instance:visualOwner.id,path:['rank']},target:item,targetPath:['collection','rank']});
        const plus={id:item+'-empty',parent:item,transform:{position:[0,0]},components:[],
          extensions:{collectionTemplate:marker}};
        nodes.push(plus);
        place(slotHost,plus);
        const row=rows.at(-1);
        row.empty=control(plus,[0,0],true);
        const opacity=controlFor(board).poses.filter(p=>p.cb.type==='boolean' &&
          p.clip===(p.cb.value?'Opacity 100':'Opacity 0'));
        if (opacity.length===2 && opacity[0].layer===opacity[1].layer &&
            opacity[0].cb.value!==opacity[1].cb.value && opacity[0].cb.property===opacity[1].cb.property) {
          const property=opacity[0].cb.property;
          const outer=nodes.find(n=>n.id===item);
          const content={id:item+'-content',parent:item,components:[],extensions:{collectionTemplate:visual}};
          delete outer.extensions.collectionTemplate;
          plus.parent=content.id;
          nodes.push(content);
          // Both the plate and the Add mark are below the authored opacity group.
          const paints=placed.get(slotHost);
          paints.splice(paints.indexOf(plus),0,content);
          data.instances.find(instance=>instance.id===item).values[property]=true;
          data.bindings.push({id:content.id+'-visibility',direction:'read',source:{mode:'explicit',instance:item,path:[property]},
            target:content.id,targetPath:['visibility']});
          for (const {cb} of opacity) receipt(cb);
          if (sizes) {
            for (const [host,role] of [[content,'visual'],[plus,'marker']]) {
              delete host.extensions.collectionTemplate;
              host.extensions.collectionVariants = sizes.map(({condition})=>({node:'size-'+condition.value,value:condition.value}));
              const variants = sizes.map(({condition,[role]:index})=>({id:host.id+'::size-'+condition.value,
                parent:host.id,components:[],extensions:{collectionTemplate:index}}));
              nodes.push(...variants);
              paints.splice(paints.indexOf(host)+1,0,...variants);
              data.bindings.push({id:host.id+'-size',direction:'read',source:{mode:'explicit',instance:item,path:['itemSize']},
                target:host.id,targetPath:['variant']});
            }
            for (const {condition} of sizes) receipt(condition);
          }
        }
        bindHover(board,item,row.target);
        const add=controlFor(board).poses.filter(p=>p.cb.type==='boolean' &&
          p.clip===(p.cb.value?'AddOn':'AddOff'));
        const visible=data.bindings.find(b=>b.target===plus.id && b.targetPath[0]==='visibility');
        if (add.length===2 && add[0].layer===add[1].layer && add[0].cb.value!==add[1].cb.value &&
            add[0].cb.property===add[1].cb.property) {
          row.emptyProperty=add[0].cb.property;
          data.instances.find(instance=>instance.id===item).values[row.emptyProperty]=true;
          visible.source={mode:'explicit',instance:item,path:[row.emptyProperty]};
          for (const {cb} of add) receipt(cb);
        }
        const placeOverlay=node=>{nodes.push(node);place(slotHost,node);};
        if (hover) mountHover(hover,row,item,state,machine,data,placeOverlay,visible.source);
        if (warning) mountWarning(warning,row,item,state,machine,data,placeOverlay,'isWarning');
      }
      owner.values[key]=rows.map(r=>r.item);
      if (prefix==='storage'||prefix==='medical') {
        const count=get('object:00020545::object:'+(prefix==='storage'?'00021845':'00021876'));
        shapeCounter(count,3,rows.length,textShapers);
      }
      collections.push({visual,accept,rows,listOwner:owner.id,listProperty:key,rankProperty:'rank',...(prefix==='storage' && {columns}),
        ...(prefix==='storage'||prefix==='medical' ? {countOwner:owner.id,
          countProperty:prefix==='storage'?'numActualBackpack':'nunActualMedical'}:{})});
    }
    // The signed factory creates these groups in menu order, independently of the enum ordinals.
    const groups = [
      ['All',0],['Shield',12],['Weapon',23],['Ammo',13],['Tool',20],
      ['Medical Supplies',13],['Key',23],['Quick Use',50],['Miscellaneous',11],
    ];
    // The script populates the wrapped list after Yoga's empty first pass.
    // Keep the two section headers spaced exactly as their actual slot rows.
    const medical=nodes.find(n=>n.id==='object:00020545::object:00021861');
    if (medical) medical.transform.position[1]=collections[3].rows[0].position[1]-collections[2].rows[0].position[1];
    // The disabled foreground and live quantity use separate authored layers.
    const disabledPoses=controlFor('Item').poses.filter(p=>p.cb.property==='isDeactivate' &&
      p.cb.type==='boolean' && p.clip===(p.cb.value?'Deactivated':'Activate'));
    let disabledTemplate;
    if (disabledPoses.length===2 && disabledPoses[0].layer===disabledPoses[1].layer &&
        disabledPoses[0].cb.value!==disabledPoses[1].cb.value) {
      const pose=async value=>template('Item',{clipIndex:disabledPoses.find(p=>p.cb.value===value).index},{foreground:true});
      const off=await pose(false), on=await pose(true);
      const before=new Map(off.nodes.map(n=>[n.id,n.components]));
      const leaves=on.nodes.filter(n=>n.components.length && before.get(n.id)?.length===0);
      if (leaves.length===1 && leaves[0].components.length===1 && leaves[0].components[0].fill?.kind==='solid' &&
          on.nodes.every(n=>n===leaves[0] || JSON.stringify(n.components)===JSON.stringify(before.get(n.id)))) {
        const layer=visualTemplate({nodes:on.nodes.map(n=>n===leaves[0]?n:{...n,components:[]})});
        disabledTemplate=templates.push(layer)-1;
      }
    }
    const infoSource = await template('Info');
    const categories = [];
    const items = [];
    const overlay = [];
    data.converters.push({id:'category-inactive',version:1,operations:[{op:'boolean-not'}]});
    const glyphControls=controlFor('CategoryIcon');
    const glyphPoses=glyphControls.poses.filter(p=>p.cb.property==='enumProperty');
    const glyphModel='nested-model-3';
    if (!model(glyphModel)) {
      const definition={...glyphControls.source.document.models[0],id:glyphModel};
      delete definition.defaultInstance;
      data.models.push(definition);
    }
    if (!itemModel.properties.some(p=>p.id==='propertyOfCategoryIcon'))
      itemModel.properties.push({id:'propertyOfCategoryIcon',kind:'model',nullable:true,model:glyphModel});
    const variantGlyphs=[],glyphNodes=new Map();
    for (const p of glyphPoses) {
      const icon=await template('CategoryIcon',{clipIndex:p.index});
      const shape=visualTemplate(icon).filter(n=>n.components.length);
      if (shape.length!==1) throw Error('Expected one painted Solo branch for '+p.clip);
      variantGlyphs.push({node:shape[0].id,value:p.cb.value});
      for (const node of visualTemplate(icon)) glyphNodes.set(node.id,node);
    }
    const itemHover=await hoverPaints(controlFor('Item'),'itemHover',template,'Item',['Activate']);
    const itemValueSource=await template('Item','Value Visible',itemHover?{sampleStrokes:itemHover.widths}:undefined);
    if (itemHover) {
      itemHover.baseStripped=true;
      const owned=new Set([...itemHover.widths.keys()].map(id=>{
        const p=itemValueSource.paintTargets.get(id);
        return p.owner.objectId+'#'+p.index;
      }));
      for (const n of itemValueSource.nodes) n.components=n.components.filter((_,i)=>!owned.has(n.id+'#'+i));
    }
    const gridLabel=itemValueSource.nodes.find(n=>n.components.some(c=>c.type==='text2d') && !n.id.includes('::'));
    const imageRows=controlFor('Item Imagen').rows;
    const imageRead=imageRows.find((r,i)=>r.visit.sourceName==='DataBindContext' && r.fields.propertyKey===206 &&
      !r.fields.flags && r.fields.converterId===undefined && imageRows[i-1]?.visit.sourceName==='Image');
    const imageRow=imageRead && imageRows[imageRows.indexOf(imageRead)-1];
    const imageId=imageRow?.visit.neutralObjectId;
    const imagePath=imageRead && riveBindingPath(imageRead.fields.sourcePathIds);
    const imageProperty=imagePath?.length===2 && hierarchy.viewModels.contextForModel(imagePath[0]).properties[imagePath[1]];
    const imageOwner=hierarchy.viewModels.contextForModel(17).properties.find(p=>p.viewModelReferenceId===imagePath?.[0]);
    if (!imageOwner || imageProperty?.sourceName!=='ViewModelPropertyAssetImage') throw Error('Missing item image declaration');
    const imageModel='nested-model-'+imagePath[0];
    if(!model(imageModel)) data.models.push({id:imageModel,properties:[]});
    if(!model(imageModel).properties.some(p=>p.id===imageProperty.name))
      model(imageModel).properties.push({id:imageProperty.name,kind:'number',defaultValue:-1});
    if(!itemModel.properties.some(p=>p.id===imageOwner.name))
      itemModel.properties.push({id:imageOwner.name,kind:'model',model:imageModel,nullable:true});
    function bindTemplateImages(host,visual,instance,path) {
      for(const n of visual.filter(n=>n.id.endsWith('::'+imageId) && n.components.some(c=>c.type==='sprite2d'))) {
        const local=n.id.slice(0,-imageId.length-2);
        const leaf=visual.find(n=>n.id===local);
        if (!leaf) throw Error('Missing fitted item image host');
        leaf.extensions??={};
        leaf.extensions.collectionVariants=[{value:imageRow.fields.assetId,node:imageId}];
        data.bindings.push({id:host+'-'+n.id+'-asset',direction:'read',
          source:{mode:'explicit',instance,path:[...path,imageOwner.name,imageProperty.name]},
          target:host,targetPath:['template',local,'variant']});
        receipt({id:imageRead.visit.neutralObjectId});
      }
    }
    const itemTemplate=templates.push(itemVisual(itemValueSource,'object:00023998',{nodes:[...glyphNodes.values()]},true,gridLabel?.id,imageId))-1;
    // One live dragged artboard and one delegate per occupied slot. Their data
    // follows the item identity independently of its clipped grid row.
    const visualModel = model('collection-visual');
    visualModel.properties.push(
      {id:'outsidePosition',kind:'list',item:{kind:'number'},defaultValue:[0,0]},
      {id:'presentation',kind:'number',defaultValue:0},
      {id:'itemDisabled',kind:'boolean',defaultValue:false},
      {id:'showAmount',kind:'boolean',defaultValue:false},
      {id:'amountText',kind:'string',defaultValue:'0'}
    );
    const boards = records.filter(r=>r.visit.sourceName==='Artboard');
    const ranges = new Map(boards.map((r,i)=>[r.fields.name,records.slice(r.index,boards[i+1]?.index)]));
    const glyphBoard = boards.findIndex(r=>r.fields.name==='CategoryIcon');
    const presenters = new Map();
    const itemModelIndex=boards.find(r=>r.fields.name==='Item').fields.viewModelId;
    const routesFor=board=>collectionEnumRoutes(ranges.get(board),itemModelIndex,hierarchy.viewModels);
    const itemContext=hierarchy.viewModels.contextForModel(itemModelIndex,0);
    const compileConverter=textConverter(records);
    const textBindings = board => {
      const rows=ranges.get(board);
      const components=collectionComponents(rows);
      const runs=components.filter(r=>r.visit.sourceName==='TextValueRun');
      const bindings=[];
      for (const [i,row] of rows.entries()) {
        const run=rows[i-1];
        if (row.visit.sourceName!=='DataBindContext' || row.fields.flags || row.fields.propertyKey!==268 ||
            run?.visit.sourceName!=='TextValueRun') continue;
        const path=riveBindingPath(row.fields.sourcePathIds);
        if (path.length!==2 || path[0]!==itemModelIndex) continue;
        const property=itemContext.properties[path[1]]?.name;
        const kind=itemModel.properties.find(p=>p.id===property)?.kind;
        const ops=row.fields.converterId===undefined ? (kind==='string'?[]:undefined) : compileConverter(row.fields.converterId,kind);
        const parent=components[run.fields.parentId];
        if (!ops || parent?.visit.sourceName!=='Text') continue;
        const siblings=runs.filter(r=>r.fields.parentId===run.fields.parentId);
        const index=siblings.filter(r=>r.fields.text?.length).indexOf(run);
        if (siblings.length>1 && index<0) continue;
        const suffix=siblings.length===1 ? ['value'] : ['run',String(index),'value'];
        const converter=ops.length ? 'collection-text-'+row.fields.converterId+'-'+kind : undefined;
        if (converter && !data.converters.some(c=>c.id===converter))
          data.converters.push({id:converter,version:1,operations:ops});
        bindings.push({id:row.visit.neutralObjectId,node:parent.visit.neutralObjectId,property,suffix,converter});
      }
      return bindings;
    };
    function bindTemplateText(host,visual,bindings,instance,path) {
      for (const b of bindings) {
        if (!visual.some(n=>n.id===b.node && n.components[0]?.type==='text2d')) continue;
        data.bindings.push({id:host+'-'+b.id,direction:'read',source:{mode:'explicit',instance,path:[...path,b.property]},
          target:host,targetPath:['template',b.node,'components','0','text',...b.suffix],...(b.converter && {converter:b.converter})});
        receipt(b);
      }
    }
    const infoBindings=textBindings('Info');
    const infoRows=ranges.get('Info');
    const infoClips=infoRows.filter(r=>r.visit.sourceName==='LinearAnimation');
    const infoClip=collectionClip(infoRows,'On');
    const displayKeys=infoClip.curves.filter(c=>c.key===596).flatMap(c=>c.keys);
    const openTime=Math.max(...displayKeys.map(k=>k.time));
    const infoEnd=await template('Info',{clipIndex:infoClips.findIndex(r=>r.fields.name==='On'),atEnd:true});
    const infoVisual=itemVisual(infoEnd,'object:00020657',{nodes:[...glyphNodes.values()]},false,infoBindings.map(b=>b.node));
    const infoTemplate=templates.push(infoVisual)-1;
    const openingVisual=itemVisual(infoSource,'object:00020657',{nodes:[...glyphNodes.values()]},false);
    const openingTemplate=templates.push(openingVisual)-1;
    for (const row of infoRows) {
      const id=row.visit.neutralObjectId;
      const group=geometryGroups.get(id);
      if (!group || !group.every(g=>g.axis>=2)) continue;
      const boxes=[[infoSource,openingVisual],[infoEnd,infoVisual]].map(([doc,visual])=>({
        node:visual.find(n=>n.id===id),size:doc.measuredLayout.get(id)}));
      if (boxes.some(b=>!b.node || !b.size)) continue;
      const outputs=[];
      for (const g of group) {
        const operand=hierarchy.resolveOperand([],g.field);
        const ref=operand && hierarchy.resolvedModelPaths.get(JSON.stringify(operand.modelPath));
        if (!ref || operand.kind!=='number') break;
        outputs.push({axis:g.axis,instance:ref.instance,path:[...ref.path,operand.property]});
      }
      if(outputs.length!==group.length) continue;
      for (const box of boxes) {
        box.node.extensions??={};
        box.node.extensions.geometryOutputsV1={size:box.size,origin:[0,0],outputs};
      }
      group.forEach(receipt);
    }
    visualModel.properties.push({id:'expanded',kind:'boolean',defaultValue:false});
    visualModel.properties.push({id:'boundItem',kind:'model',model:itemModel.id,nullable:true});
    const gridBindings=textBindings('Item');
    function amountRoute(board) {
      return routesFor(board).find(branches=>branches[0].path.join('/')==='propertyOfCategoryIcon/enumProperty' &&
        branches.some(p=>p.op===0 && p.clip.toLowerCase().replaceAll(' ','')==='valuevisible') &&
        branches.some(p=>p.op===1 && p.value===branches.find(b=>b.op===0).value && p.clip.toLowerCase()==='valuenovisible'));
    }
    async function presenterBoard(board) {
      if (presenters.has(board)) return presenters.get(board);
      const rows = ranges.get(board);
      const anchor = rows.find(r=>r.visit.sourceName==='NestedArtboardLeaf' && r.fields.artboardId===glyphBoard)?.visit.neutralObjectId;
      if (!anchor) throw Error('Missing category icon on '+board);
      const clips = rows.filter(r=>r.visit.sourceName==='LinearAnimation').map(r=>r.fields.name);
      const sizeRoutes=routesFor(board).find(branches=>branches[0].path.join('/')==='itemSizeProperty' &&
        branches.every(p=>p.op===0) && branches.some(p=>p.value===0 && p.clip==='X4') &&
        branches.some(p=>p.value===1 && p.clip==='X1'));
      const sized=!!sizeRoutes;
      const loading = clips.find(c=>c.toLowerCase()==='loading');
      const loaded = clips.find(c=>['loaded','loader'].includes(c.toLowerCase()));
      const valueRoutes=amountRoute(board);
      const visible=valueRoutes?.find(p=>p.op===0);
      const amount=visible?.clip;
      const noAmount=valueRoutes?.find(p=>p.op===1)?.clip;
      const label = amount && rows.find(r=>r.visit.sourceName==='Text')?.visit.neutralObjectId;
      const poses=[];
      for (const initial of loading ? [false,true] : [false]) {
        for (const large of sized ? [false,true] : [false]) for (const showAmount of noAmount?[false,true]:[false]) {
          // Display:none removes the amount from flex layout. Hiding its draw
          // alone would leave the space reserved and displace the category icon.
          const layers = [sized && (large?'X4':'X1'),initial?loading:loaded,showAmount?amount:noAmount].filter(Boolean);
          const doc = await template(board,layers);
          const hasGlyph=doc.nodes.some(n=>n.id===anchor);
          const visual = hasGlyph ? itemVisual(doc,anchor,{nodes:[...glyphNodes.values()]},false,label,imageId) :
            visualTemplate({nodes:doc.nodes.map(n=>({...n,components:n.components.filter(c=>(c.type!=='sprite2d' || n.id.endsWith('::'+imageId)) && (c.type!=='text2d' || n.id===label))}))});
          const textNode = visual.find(n=>n.id===label);
          poses.push({value:Number(large)+2*Number(initial)+4*Number(showAmount),hasGlyph,template:templates.push(visual)-1,
            ...(textNode && {label,box:textNode.parent})});
        }
      }
      const duration = rows.find(r=>r.visit.sourceName==='LinearAnimation' && r.fields.name===loading)?.fields;
      if (sizeRoutes) sizeRoutes.forEach(receipt);
      if (valueRoutes && poses.some(p=>p.label)) valueRoutes.forEach(receipt);
      const descriptor={board,poses,sized,bindings:textBindings(board),amountOrdinal:visible?.value,loadingSeconds:duration?(duration.duration??60)/(duration.fps??60):0};
      presenters.set(board,descriptor);
      return descriptor;
    }
    const modeCache=new Map();
    function mountItemMode(id,board,owner,slot) {
      const item=board==='ItemDrag';
      if (!item && !slot) return;
      const model= item ? itemModelIndex : slot.model;
      const property=item?'isDeactivate':'isWarning';
      const key=board+'/'+model;
      if (!modeCache.has(key)) {
        const edges=templateControls(records,board,model).edges.filter(p=>p.cb.property===property && p.cb.type==='boolean');
        const pair=[false,true].map(value=>edges.find(p=>p.cb.value===value));
        // Translation keys on the artboard itself represent its editor position.
        // The loader is placed by its parent list, as in Artboard::drawInternal.
        const valid=edges.length===2 && pair.every(p=>p && collectionClip(ranges.get(board),p.clip)?.curves.every(c=>
          c.object?.visit.sourceName==='Artboard' && [13,14].includes(c.key)));
        modeCache.set(key,valid?pair:null);
      }
      const pair=modeCache.get(key);
      if (!pair) return;
      const inputId=id+'-mode';
      machine.inputs.push({id:inputId,type:'boolean',defaultValue:false});
      data.bindings.push({id:inputId,direction:'read',source:{mode:'explicit',instance:item?owner:slot.item,
        path:[item?'itemDisabled':property]},target:machine.id+'/'+inputId,targetPath:['value']});
      const clips=pair.map(p=>({id:inputId+'-'+p.index,name:p.clip,duration:collectionClip(ranges.get(board),p.clip).seconds,tracks:[]}));
      state.clips.push(...clips);
      machine.layers.push({id:inputId,order:machine.layers.length,states:clips.map(c=>({id:c.id,motion:{kind:'clip',clip:c.id,playback:'one-shot'}})),
        transitions:[{id:inputId+'-entry',from:'@entry',to:clips[0].id,conditionGroups:[],duration:0},
          ...pair.map((p,i)=>({id:clips[i].id+'-enter',from:clips[1-i].id,to:clips[i].id,duration:p.duration,
            ...(p.interpolation && {interpolation:p.interpolation}),
            conditionGroups:[[{kind:'input',input:inputId,comparator:'equal',value:p.cb.value}]]}))]});
      pair.forEach(p=>receipt(p.cb));
    }
    async function mountPresenter(id,board,parent,paintHost,slot) {
      const {poses,sized,loadingSeconds,amountOrdinal,bindings}=await presenterBoard(board);
      const host={id,parent,components:[],extensions:{collectionVariants:poses.map(p=>({node:'pose-'+p.value,value:p.value}))}};
      nodes.push(host);
      if (paintHost) place(paintHost,host);
      const owner=control(host,[0,0],false);
      data.instances.find(i=>i.id===owner).values.boundItem='pool-item-0';
      function bind(target,key,path) {
        data.bindings.push({id:target+'-'+key,direction:'read',source:{mode:'explicit',instance:owner,path:[key]},target,targetPath:path});
      }
      bind(id,'presentation',['variant']);
      for (const pose of poses) {
        const branch={id:id+'::pose-'+pose.value,parent:id,components:[],extensions:{
          collectionTemplate:pose.template,...(pose.hasGlyph && {collectionVariants:variantGlyphs})}};
        nodes.push(branch);
        if (paintHost) place(paintHost,branch);
        if (pose.hasGlyph) bind(branch.id,'glyph',['variant']);
        bindTemplateImages(branch.id,templates[pose.template],owner,['boundItem']);
        if (pose.label) {
          bind(branch.id,'showAmount',['template',pose.box,'visibility']);
          bindTemplateText(branch.id,templates[pose.template],bindings,owner,['boundItem']);
        }
      }
      mountItemMode(id,board,owner,slot);
      return {owner,sized,loadingSeconds,...(amountOrdinal!==undefined && {amountOrdinal,amountLayout:true}),doubleAmount:board==='LoadItemB'};
    }
    const dragPresenter=await mountPresenter('collection-drag','ItemDrag',root.id);
    for (const group of collections) {
      const board=boards[loaderRules.get(group.rows)]?.fields.name;
      if (!board) throw Error('Unresolved slot artboard');
      for (const row of group.rows) {
        const outer=get(row.item)??nodes.find(n=>n.id===row.item);
        const paintHost=[...placed].find(([,batch])=>batch.includes(outer))?.[0];
        const instance=data.instances.find(v=>v.id===row.item);
        row.presenter=await mountPresenter(row.item+'-loaded',board,outer.id,paintHost,{item:row.item,model:Number(instance.model.replace('nested-model-',''))});
      }
    }
    // Resolve a loader operand against every path on which that board is
    // instantiated. A same-named boolean on another view model is a distinct
    // property. A missing model leaves the authored off state in place.
    for (const [board,descriptor] of presenters) {
      if (board==='ItemDrag') continue;
      const hosts=collections.filter(g=>boards[loaderRules.get(g.rows)]?.fields.name===board);
      const contexts=hosts.map(g=>[
        itemModelIndex,
        Number(data.instances.find(i=>i.id===g.rows[0].item).model.replace('nested-model-','')),
        Number(data.instances.find(i=>i.id===g.listOwner).model.replace('nested-model-','')),
        boards.find(b=>b.fields.name===request.selection.artboard)?.fields.viewModelId
      ]);
      if (!contexts.length || contexts.some(ids=>!ids.every(Number.isSafeInteger))) continue;
      for (const [i,r] of ranges.get(board).entries()) {
        const rows=ranges.get(board);
        if (r.visit.sourceName!=='DataBindContext' || r.fields.propertyKey!==634 || r.fields.flags ||
            r.fields.converterId!==undefined || rows[i-1]?.visit.sourceName!=='BindablePropertyBoolean' ||
            rows[i-2]?.visit.sourceName!=='TransitionViewModelCondition') continue;
        const path=riveBindingPath(r.fields.sourcePathIds);
        if (path.length!==2 || contexts.some(ids=>ids.includes(path[0]))) continue;
        const id=r.visit.neutralObjectId;
        receipt({id});
        warnings.push({objectId:id,message:'Inactive loader condition '+id+': '+descriptor.board+' requests model '+path[0]+
          ' outside its mounted model chain '+contexts.map(c=>c.join('/')).join(',')+'.'});
      }
    }
    const gridAmount=gridLabel && amountRoute('Item');
    if (gridAmount) gridAmount.forEach(receipt);
    const glyphValues=variantGlyphs.map(g=>g.value);
    const menuIcons=[];
    model('collection-visual').properties.push({id:'glyph',kind:'number',defaultValue:0});
    for (const [index,[key,count]] of groups.entries()) {
      const value = domains.values.find(v=>v.key===key).value;
      const iconName = {'Quick Use':'QuickUse',Miscellaneous:'Mis'}[key] ?? key;
      const icon = await template('Icon '+iconName);
      const slot=iconSlots[index].node;
      const prefix=slot.slice(0,slot.lastIndexOf('::'));
      get(prefix+'::object:00023461').transform.opacity=0;
      const controlNode = {id:'category-'+value,parent:slot,components:[],
        transform:{position:[-2,-1]}};
      nodes.push(controlNode);
      // Hit padding belongs to the input target only. Both presentations
      // draw directly in the 41x41 menu slot's coordinate system.
      const iconRoot = {id:controlNode.id+'-icon',parent:slot,components:[],
        extensions:{collectionTemplate:templates.push(visualTemplate(icon))-1,sourceIconInstance:slot}};
      nodes.push(iconRoot);
      const categoryHost = get(prefix+'::object:00023463');
      place(categoryHost,iconRoot);
      const category = {key,value,target:hit(controlNode,44,44)};
      const rowScope = hierarchy.bindingScopes.find(scope=>scope.slots.get(0)?.objectId===slot);
      if (rowScope?.modelPath) {
        const reads = iconSelectionReads(records,'Icon '+iconName,field=>hierarchy.resolveOperand(rowScope.modelPath,field));
        if (reads.length) {
          category.rowEnum = {instance:iconSlots[index].item,property:'id'};
          const artifactId = artifacts.find(a=>a.capability==='data-binding').id;
          for (const id of reads) coverageByObjectId.set(id,{capability:'data-binding',artifactId});
        }
      }
      const highlight={id:controlNode.id+'-selected',parent:slot,components:[]};
      nodes.push(highlight);
      // Reuse the authored glow and frame, driven by the same selection as the icon.
      for (const id of ['00023454','00023458']) {
        const layer=get(prefix+'::object:'+id);
        layer.parent=highlight.id;
        layer.transform={...layer.transform,opacity:1};
        if (layer.components[0].stroke) layer.extensions.compositeCoverage=true;
      }
      const selected=visualTemplate(await template('Icon '+iconName,
        key==='All' || key==='Shield' ? 'Selected' : 'Pressed'));
      const selectedIcon = {id:highlight.id+'-icon',parent:highlight.id,components:[],
        extensions:{collectionTemplate:templates.push(selected)-1,sourceIconInstance:slot}};
      nodes.push(selectedIcon);
      place(categoryHost,selectedIcon);
      menuIcons.push({key,value,slot,instance:iconSlots[index].item,paintHost:categoryHost,
        idle:iconRoot,selected:selectedIcon,templates:[iconRoot.extensions.collectionTemplate,selectedIcon.extensions.collectionTemplate]});
      category.highlight=control(highlight,[0,0],value===menu.values.enumCategory);
      data.bindings.push({id:iconRoot.id+'-visible',direction:'read',converter:'category-inactive',
        source:{mode:'explicit',instance:category.highlight,path:['visible']},target:iconRoot.id,targetPath:['visibility']});
      // The script installs an artboard with its own default model. Its number input
      // drives a second, independent layer in both the idle and selected presentations.
      const boardName='Icon '+iconName;
      const {poses,source,inactive}=controlFor(boardName);
      const lights=poses.filter(p=>p.cb.type==='number' && p.cb.property==='iconLight');
      const instance=iconRoot.id+'-model';
      if (lights.length || inactive.length) {
        const typed=source.document.models[0];
        if (!model(typed.id)) {
          const definition={...typed};
          delete definition.defaultInstance;
          data.models.push(definition);
        }
        data.instances.push({id:instance,model:typed.id,scope:'local',values:{...source.document.instances[0].values}});
        // These standalone icon instances have no parent data context. The owned
        // model still accepts writes even when a source operand resolves to null.
        for (const operand of inactive) {
          receipt(operand);
          warnings.push({objectId:operand.id,message:`Inactive icon condition ${operand.id}: ${boardName} owns model ${operand.modelId}, requested model ${operand.requestedModel} slot ${operand.slot} is absent in this template.`});
        }
      }
      if (lights.length) {
        const input=iconRoot.id+'-light', layer=input+'-layer';
        machine.inputs.push({id:input,type:'number',defaultValue:source.document.instances[0].values.iconLight});
        data.bindings.push({id:input,direction:'read',source:{mode:'explicit',instance,path:['iconLight']},
          target:machine.id+'/'+input,targetPath:['value']});
        const variants=[...new Set(lights.map(p=>p.index))], targets=[];
        const initial=lights.find(p=>p.cb.value===source.document.instances[0].values.iconLight)?.index;
        const choices=[undefined,...variants.filter(index=>index!==initial)];
        for (const [host,selectedPose] of [[iconRoot,undefined],[selectedIcon,key==='All'||key==='Shield'?'Selected':'Pressed']]) {
          const base=host.extensions.collectionTemplate;
          delete host.extensions.collectionTemplate;
          for (const [j,index] of choices.entries()) {
            const pose=[...(selectedPose?[selectedPose]:[]),{clipIndex:index}];
            const visual=j ? templates.push(visualTemplate(await template(boardName,pose)))-1 : base;
            const node={id:host.id+'-pose-'+j,parent:host.id,components:[],
              extensions:{collectionTemplate:visual,sourceIconInstance:slot}};
            nodes.push(node);
            place(categoryHost,node);
            targets.push({node:node.id,variant:j});
          }
        }
        const channels=targets.map(({node,variant})=>{
          const channel=node+'-visible';
          state.channels.push({id:channel,target:node,path:'visibility',family:'visibility-order',policy:'discrete',valueKind:'boolean'});
          return {channel,variant};
        });
        const states=choices.map((_,j)=>{
          const id=layer+'-'+j;
          state.clips.push({id,duration:0,tracks:channels.map(({channel,variant})=>({id:channel,channel,keys:[{time:0,value:variant===j}]}))});
          return {id,motion:{kind:'clip',clip:id,playback:'one-shot'}};
        });
        const transitions=[{id:layer+'-entry',from:'@entry',to:states[0].id,conditionGroups:[],duration:0}];
        for (const {index,cb} of lights) {
          const to=states[index===initial?0:choices.indexOf(index)].id;
          for (const {id:from} of states) if (from!==to) transitions.push({
            id:from+'-'+cb.id,from,to,duration:0,conditionGroups:[[{kind:'input',input,comparator:'equal',value:cb.value}]]});
          receipt(cb);
        }
        machine.layers.push({id:layer,order:machine.layers.length,states,transitions});
      }
      categories.push(category);
      if (!count) continue;
      // This spelling comes from the source animation, not the model enum.
      const glyphPose=glyphPoses.find(p=>p.clip===(key==='Miscellaneous'?'Mioscellaneous':key));
      const visual=itemTemplate;
      const details = {id:'item-info-'+value,parent:root.id,components:[]};
      overlay.push(details);
      category.details = control(details,[0,0],false,true);
      data.instances.find(v=>v.id===category.details).values.boundItem='pool-item-'+items.length;
      data.instances.find(v=>v.id===category.details).values.glyph=glyphPose.cb.value;
      for (const [j,visual] of [openingTemplate,infoTemplate].entries()) {
        const host={id:details.id+'-phase-'+j,parent:details.id,components:[],
          extensions:{collectionTemplate:visual,collectionVariants:variantGlyphs}};
        overlay.push(host);
        data.bindings.push({id:host.id+'-visible',direction:'read',source:{mode:'explicit',instance:category.details,path:['expanded']},
          target:host.id,targetPath:['visibility'],...(!j && {converter:'category-inactive'})},
          {id:host.id+'-glyph',direction:'read',source:{mode:'explicit',instance:category.details,path:['glyph']},target:host.id,targetPath:['variant']});
        if(j) bindTemplateText(host.id,infoVisual,infoBindings,category.details,['boundItem']);
      }
      for (let i=0;i<count;i++) {
        const item = 'pool-item-'+items.length, position = [gridOrigin[0]+i%4*105,gridOrigin[1]+Math.floor(i/4)*105];
        const values = Object.fromEntries(geometry.map((k,j)=>[k,[...position,95,95][j]]));
        const iconInstance=item+'-glyph';
        const imageInstance=item+'-image';
        data.instances.push({id:imageInstance,model:imageModel,scope:'local',values:{[imageProperty.name]:-1}});
        data.instances.push({id:iconInstance,model:glyphModel,scope:'local',values:{enumProperty:glyphPose.cb.value}});
        data.instances.push({id:item,model:itemModel.id,scope:'local',
          values:{...values,[imageOwner.name]:imageInstance,propertyOfCategoryIcon:iconInstance,itemName:'',itemDescription:'',itemPrice:'',numAmmo:0,isValueVisible:false,
            itemSizeProperty:key==='Quick Use' && i===31 ? 0 : 1,itemCategory:key,isDeactivate:false}});
        const row={item,position,size:[95,95],...poolVisual(item,visual,position)};
        if (disabledTemplate!==undefined) {
          const shade={id:item+'-disabled',parent:item,components:[],extensions:{collectionTemplate:disabledTemplate}};
          nodes.push(shade);
          place(gridPaintHost,shade);
          data.bindings.push({id:shade.id+'-visibility',direction:'read',source:{mode:'explicit',instance:item,path:['isDeactivate']},
            target:shade.id,targetPath:['visibility']});
        }
        items.push(row);
        const gridNode=nodes.find(n=>n.id===item);
        bindTemplateImages(item,templates[visual],item,[]);
        gridNode.extensions.collectionVariants=variantGlyphs;
        rowGeometry('Item',itemModelIndex,gridNode,item,row.size);
        data.bindings.push({id:item+'-glyph-pose',direction:'read',source:{mode:'explicit',instance:row.owner,path:['glyph']},
          target:item,targetPath:['variant']});
        if (gridAmount) {
          bindTemplateText(item,templates[visual],gridBindings,item,[]);
          data.bindings.push({id:item+'-showAmount',direction:'read',source:{mode:'explicit',instance:row.owner,path:['showAmount']},
            target:item,targetPath:['template',gridLabel.parent,'visibility']});
        }
        data.instances.find(i=>i.id===row.owner).values.glyph=glyphPose.cb.value;
        if (itemHover) mountHover(itemHover,row,item,state,machine,data,node=>{nodes.push(node);place(gridPaintHost,node);});
        bindHover('Item',item,row.target,'itemHover');
        bindHover('ItemDrag',item,row.outsideTarget,'itemHover');
      }
    }
    if (disabledTemplate!==undefined) for(const p of disabledPoses) receipt(p.cb);
    for (const p of glyphPoses) receipt(p.cb);
    let outline;
    if (itemHover) itemHover.edges.forEach(p=>receipt(p.cb));
    else {
      const focus={id:'item-hover',parent:surface.id,components:[frame(95,95)]};
      nodes.push(focus);
      outline=control(focus,[0,0],false);
    }
    const menuRows=controlFor('CategoryMenuIcon').rows, menuComponents=collectionComponents(menuRows);
    const soloRead=menuRows.find((r,i)=>r.visit.sourceName==='DataBindContext' && r.fields.propertyKey===296 &&
      !r.fields.flags && menuRows[i-1]?.visit.sourceName==='Solo' && converters[r.fields.converterId]?.visit.sourceName==='DataConverterToString');
    if (soloRead) {
      const solo=menuRows[menuRows.indexOf(soloRead)-1], path=riveBindingPath(soloRead.fields.sourcePathIds);
      const children=menuComponents.filter(r=>r.fields.parentId===menuComponents.indexOf(solo) && r.visit.sourceName==='NestedArtboard');
      if (path.length===2 && hierarchy.viewModels.contextForModel(path[0])?.propertyNames[path[1]]==='id' &&
          menuIcons.every(i=>children.some(r=>r.fields.name===i.key))) {
        for (const icon of menuIcons) for (const [phase,host] of [icon.idle,icon.selected].entries()) {
          const selector={id:host.id+'-choice',parent:host.parent,components:[],extensions:{collectionVariants:[]}};
          nodes.push(selector);
          // Keep the original branch, including its own iconLight state machine.
          const original={id:selector.id+'::authored',parent:selector.id,components:[]};
          host.parent=original.id;
          nodes.push(original);
          if (!phase) {
            const visible=data.bindings.find(b=>b.id===host.id+'-visible');
            visible.target=selector.id;
          }
          for(const other of menuIcons) {
            const name=other===icon?'authored':'icon-'+other.value;
            selector.extensions.collectionVariants.push({value:other.value,node:name});
            if(other===icon) continue;
            const child={id:selector.id+'::'+name,parent:selector.id,components:[],
              extensions:{collectionTemplate:other.templates[phase]}};
            nodes.push(child);place(icon.paintHost,child);
          }
          data.bindings.push({id:selector.id+'-ordinal',direction:'read',source:{mode:'explicit',instance:icon.instance,path:['id']},
            target:selector.id,targetPath:['variant']});
        }
        receipt({id:soloRead.visit.neutralObjectId});
      }
    }
    if(hierarchy.categoryAnchors) {
      const quick=menuIcons.find(i=>i.key==='Quick Use');
      const layer=machine.layers.find(l=>l.id===quick?.idle.id+'-light-layer');
      const variants=nodes.filter(n=>menuIcons.some(i=>n.id===i.idle.id+'-choice'||n.id===i.selected.id+'-choice'));
      if(!quick || !categories.find(c=>c.key===quick.key)?.rowEnum ||
         menuIcons.length!==hierarchy.categoryAnchors.size ||
         !menuIcons.every(i=>hierarchy.categoryAnchors.has(i.paintHost.id)) ||
         variants.length!==menuIcons.length*2 || variants.some(n=>!n.extensions.collectionVariants.some(b=>b.value===quick.value)) ||
         layer?.states.length!==3 || !layer.states.every(s=>state.clips.find(c=>c.id===s.motion.clip)?.tracks.length===6))
        throw Error('Incomplete category replacement for the Quick Use icon');
      featureLedger.push({feature:'collection.category-icon',capability:'state-machine',
        count:menuIcons.length,representation:'native-semantic',artifactId:artifacts.find(a=>a.capability==='state-machine').id});
    }
    nodes.push(...overlay);
    const generated = new Set([...placed.values()].flat());
    const ordered = nodes.filter(node=>!generated.has(node)).flatMap(node=>[node,...(placed.get(node)??[])]);
    nodes.splice(0,nodes.length,...ordered);
    const countNode = nodes.find(n=>n.id==='object:00020534::object:00022116');
    const countText=reserveLabel(countNode);
    shapeCountRange(countNode,items.length,textShapers);
    const countRight=countText.size[0];
    countText.size=[60,countText.size[1]];
    countText.position=[countRight-countText.size[0]/2,countText.position[1]];
    countText.textAlign='right';

    root.extensions.collectionTemplates = templates;
    root.extensions.collectionProgram = {kind:'transfer',source:gridOwners.map(i=>i.id),list:'itemList',
      modeOwner:top.id,mode:'mode',category:'itemCategory',disabled:'isDeactivate',contents:'vmPropertyList',
      // ItemGrid advances its pool by one category per update before publishing the filtered list.
      batches:domains.values.filter(v=>v.key!=='All').length,items,collections,
      glyph:{model:'propertyOfCategoryIcon',ordinal:'enumProperty',target:'glyph',values:glyphValues,...(gridAmount && {amountOrdinal:gridAmount.find(p=>p.op===0).value})},
      dragPresenter,scrollTarget,positionY:'numPositionY',elasticFactor:0.66,footprint:{property:'itemSizeProperty',large:0},
      itemReference:'boundItem',detailOpenTime:openTime,geometryProperties:geometry,gridOwner,scrollInput,
      grid:{rankProperty:'rank',menu:menu.id,filter:'enumCategory',categories,hover:'itemHover',...(outline && {outline}),delay:0.8,revealSeconds:0.18,
        positionX:'numPositionX',columns:4,pitch:105,origin:gridOrigin,clipTop:clipOrigin[1],height:gridHeight}};
    featureLedger.push({feature:'script.collection-transfer',capability:'hya-core',representation:'native-semantic',count:items.length});
    return;
  }
  lowerScroll(hierarchy,nodes,root,artifacts,featureLedger,coverageByObjectId);
}

export function lowerScroll(hierarchy,nodes,root,artifacts,ledger,coverage) {
  const constraints = hierarchy.entries.filter(e=>e.sourceName==='ScrollConstraint' && !e.instanceDepth);
  if (!constraints.length) return;
  const entries = new Map(hierarchy.entries.filter(e=>!e.instanceDepth).map(e=>[e.componentIndex,e]));
  const byId = new Map(nodes.map(n=>[n.id,n]));
  const viewports=[];
  for (const record of constraints) {
    const content = entries.get(record.fields.parentId);
    const viewport = entries.get(content?.fields.parentId);
    if (content?.sourceName!=='LayoutComponent'||viewport?.sourceName!=='LayoutComponent') return;
    const host = byId.get(viewport.objectId), body=byId.get(content.objectId);
    const rows = [...entries.values()].filter(e=>e.sourceName==='LayoutComponent' && e.fields.parentId===content.componentIndex && byId.has(e.objectId));
    const constraint=record.fields;
    const axis=constraint.directionValue??1;
    if (!host || !body || !rows.length || body.composite || ![0,1].includes(axis)) return;
    const origin = body.transform?.position??[0,0];
    const {width,height} = viewport.fields;
    const end = Math.max(...rows.map(e=>(byId.get(e.objectId).transform?.position?.[axis]??0)+(axis?e.fields.height:e.fields.width)));
    const limit = end+2*origin[axis]-(axis?height:width);
    if (![width,height,limit].every(n=>Number.isFinite(n)&&n>0)) return;
    const ancestors=[];
    let parent=viewport;
    while(parent && parent.componentIndex!==0){
      if(ancestors.includes(parent.componentIndex)) return;
      ancestors.push(parent.componentIndex);
      parent=entries.get(parent.fields.parentId);
    }
    viewports.push({content,record,host,body,rows,axis,origin,width,height,limit,ancestors});
  }
  const {control,hit}=owners(artifacts,ledger);
  const compiled=new Map();
  const regions=[];
  for(const {content,record,host,body,rows,axis,origin,width,height,limit,ancestors} of viewports.sort((a,b)=>a.ancestors.length-b.ancestors.length)){
    const parent=ancestors.map(id=>compiled.get(id)).find(Boolean);
    for (const [entry,capability] of [[content,'data-binding'],[record,'interaction']])
      coverage.set(entry.sourceObjectId,{capability,artifactId:artifacts.find(a=>a.capability===capability).id});
    const target=hit(host,width,height,parent?.target);
    const mask=body.id+'-clip';
    nodes.push({id:mask,parent:host.id,components:[{type:'org.haiyue.vector-shape@1',commands:'MLLLZ',
      values:[0,0,width,0,width,height,0,height],fill:{kind:'solid',color:[1,1,1,1],opacity:1},fillRule:'nonzero'}]});
    const layers=[...(parent?.layers??[]),{kind:'mask',operation:'intersect',mode:'alpha',source:mask}];
    compiled.set(content.componentIndex,{target,layers});
    body.composite=layers.length===1?layers[0]:{layers};
    const children=rows.map(e=>hit(byId.get(e.objectId),e.fields.width,e.fields.height,target));
    const snapPoints=record.fields.snap ? [...new Set([0,...rows.map(e=>Math.min(limit,Math.max(0,byId.get(e.objectId).transform?.position?.[axis]??0))),limit])].sort((a,b)=>a-b) : undefined;
    const bars=[];
    for(const bar of entries.values()) {
      if(bar.sourceName!=='ScrollBarConstraint' || bar.fields.scrollConstraintId!==record.componentIndex) continue;
      const thumb=entries.get(bar.fields.parentId), track=entries.get(thumb?.fields.parentId);
      if(thumb?.sourceName!=='LayoutComponent' || track?.sourceName!=='LayoutComponent') continue;
      const node=byId.get(thumb.objectId), rail=byId.get(track.objectId);
      const dim=axis?'height':'width', length=track.fields[dim], extent=thumb.fields[dim];
      if(!node || !rail || ![length,extent].every(v=>Number.isFinite(v)&&v>0))continue;
      const visible=axis?height:width;
      const size=bar.fields.autoSize===false?extent:length*visible/(limit+visible);
      if(size>=length || !Number.isFinite(size))continue;
      const start=[...(node.transform?.position??[0,0])];
      const scale=[...(node.transform?.scale??[1,1])];
      scale[axis]*=size/extent;
      node.transform={...node.transform,scale};
      const handle=hit(node,thumb.fields.width,thumb.fields.height,parent?.target);
      bars.push({owner:control(node,start,true),target:handle,origin:start,travel:length-size});
      coverage.set(bar.sourceObjectId,{capability:'interaction',artifactId:artifacts.find(a=>a.capability==='interaction').id});
    }
    regions.push({kind:'scroll',target,children,origin,limit,axis,owner:control(body,origin,true),
      ...(bars.length && {bars}),
      multiplier:record.fields.dragMultiplier??1,friction:8,...(snapPoints && {snapPoints}),...(parent && {parent:parent.target})});
    ledger.push({feature:axis?'layout.vertical-scroll':'layout.horizontal-scroll',capability:'hya-core',representation:'native-semantic',count:1});
  }
  root.extensions.collectionProgram={...regions[0],...(regions.length>1 && {regions:regions.slice(1)})};
}
