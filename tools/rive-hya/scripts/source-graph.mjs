import {layoutChannelName} from './flow-layout.mjs';
import { RIVE_OBJECTS } from '../dist/import/registry.js';
const families = new Map(RIVE_OBJECTS.map((r) => [r.name, r.lineage]));
// Rive references states, animations, inputs and hit targets by index in distinct tables.
const reserved = { EntryState: '@entry', ExitState: '@exit', AnyState: '@any' };
const events = ['pointer-enter', 'pointer-exit', 'pointer-down', 'pointer-up', 'pointer-move', null, 'click'];
const comparisons = ['equal', 'not-equal', 'less-or-equal', 'greater-or-equal', 'less', 'greater'];

export function parseMachines(records) {
  const machines = [];
  let machine, layer, state, transition, listener;
  for (const r of records) {
    const type = r.visit.sourceName,
      lineage = families.get(type) ?? [];
    if (type === 'StateMachine') {
      machine = { record: r, inputs: [], layers: [], listeners: [] };
      machines.push(machine);
      layer = state = transition = listener = undefined;
    } else if (!machine) continue;
    else if (/^StateMachine(Number|Bool|Trigger)$/.test(type)) machine.inputs.push(r);
    else if (type === 'StateMachineLayer') {
      layer = { record: r, states: [] };
      machine.layers.push(layer);
      state = transition = listener = undefined;
    } else if (type.startsWith('StateMachineListener')) {
      listener = { record: r, actions: [], inputs: [] };
      machine.listeners.push(listener);
      transition = state = undefined;
     } else if (listener && lineage.includes('ListenerInputType')) {
      listener.inputs.push({record:r, semantic:[], controls:[]});
    } else if (listener && ((type==='KeyboardInput' && listener.inputs.at(-1)?.record.visit.sourceName==='ListenerInputTypeKeyboard') ||
        (type==='GamepadInput' && listener.inputs.at(-1)?.record.visit.sourceName==='ListenerInputTypeGamepad'))) {
      listener.inputs.at(-1).controls.push(r.fields);
    } else if (listener && type==='SemanticInput' && listener.inputs.at(-1)?.record.visit.sourceName==='ListenerInputTypeSemantic') {
      listener.inputs.at(-1).semantic.push(r.fields.actionType ?? 0);
    } else if (listener && lineage.includes('ListenerAction')) listener.actions.push(r);
    else if (layer && lineage.includes('LayerState')) {
      state = { record: r, transitions: [], blends: [] };
      layer.states.push(state);
      transition = listener = undefined;
    } else if (state && lineage.includes('BlendAnimation')) {
      state.blends.push(r);
    } else if (state && lineage.includes('StateTransition')) {
      transition = { record: r, conditions: [] };
      state.transitions.push(transition);
    } else if (!listener && state && lineage.includes('StateMachineFireAction')) {
      ((transition ?? state).fireActions ??= []).push(r);
    } else if (!listener && state && type==='ListenerViewModelChange') {
      ((transition ?? state).modelActions ??= []).push(r);
    } else if (transition && lineage.includes('TransitionCondition')) transition.conditions.push(r);
  }
  return machines;
}

function keyName(id) {
  if (id===undefined || id===0xffffffff) return '*';
  if (id>=65 && id<=90 || id>=48 && id<=57 || [32,39,44,45,46,47,59,61,91,92,93,96].includes(id))
    return String.fromCharCode(id).toLowerCase();
  if (id>=290 && id<=314) return 'F'+(id-289);
  return ['Escape','Enter','Tab','Backspace','Insert','Delete','ArrowRight','ArrowLeft','ArrowDown','ArrowUp','PageUp','PageDown','Home','End'][id-256];
}
function listenerAlternatives(group, candidate) {
  if (group.record.visit.sourceName==='StateMachineListenerSingle') return [{fields:group.record.fields,record:group.record}];
  const choices = new Map();
  for (const {record,semantic,controls} of group.inputs) {
    const kind = record.fields.listenerTypeValue ?? 0;
    if (candidate && kind===11 && record.visit.sourceName==='ListenerInputTypeViewModel')
      choices.set('model/'+record.visit.neutralObjectId,{fields:record.fields,record});
    else if (candidate && kind===5 && record.visit.sourceName==='ListenerInputTypeEvent')
      choices.set('event/'+record.fields.eventId,{fields:record.fields,record});
    else if (record.visit.sourceName==='ListenerInputTypeSemantic' && kind===16) {
      for (const index of semantic.length ? semantic : [0,1,2]) {
        const action = ['tap','increase','decrease'][index];
        choices.set('semantic/'+index,{fields:record.fields,action});
      }
    } else if (candidate && kind===15 && record.visit.sourceName==='ListenerInputTypeKeyboard') {
      if (!controls.length) choices.set('keyboard-all',{fields:record.fields,device:{key:'*'}});
      for (const f of controls) for (const [index,keyPhase] of ['down','repeat','up'].entries()) {
        if (!((f.keyPhase??0) & (1<<index))) continue;
        const key=keyName(f.keyType), mask=f.modifiers??0;
        if (!key || mask>15) {choices.set('unsupported-key',{fields:{listenerTypeValue:-1}});continue;}
        const modifiers=['shift','control','alt','meta'].filter((_,i)=>mask&(1<<i));
        const device={key,keyPhase,modifiers};
        choices.set(JSON.stringify(device),{fields:record.fields,device});
      }
    } else if (candidate && kind===17 && record.visit.sourceName==='ListenerInputTypeGamepad') {
      for (const f of controls) {
        const axis=f.kind===1, i=f.inputIndex??0;
        const standard=(f.mapping??0)===0;
        if ((f.kind??0)>1 || (f.mapping??0)>1 || (standard && i>(axis?5:16))) {choices.set('unsupported-gamepad',{fields:{listenerTypeValue:-1}});continue;}
        for (const phase of axis?['change']:['down','up'].filter((_,i)=>(f.buttonPhase??1)&(1<<i))) {
          const device={gamepad:{control:(standard?'standard-':'')+(axis?'axis:':'button:')+i,phase}};
          choices.set(JSON.stringify(device),{fields:record.fields,device});
        }
      }
    } else if (candidate && kind===8 && record.visit.sourceName==='ListenerInputTypeText') {
      choices.set('text-input',{fields:record.fields});
    } else choices.set(record.visit.sourceName+'/'+kind,{fields:{...record.fields,
      listenerTypeValue:record.visit.sourceName==='ListenerInputType' ? kind : -1}});
  }
  for(const [id,choice] of choices){
    const pad=choice.device?.gamepad;
    if(pad?.control.startsWith('standard-') && choices.has(JSON.stringify({gamepad:{...pad,control:pad.control.slice(9)}})))choices.delete(id);
  }
  if (choices.has('keyboard-all')) for (const [id,c] of choices) {
    if (id!=='keyboard-all' && c.device?.key) choices.delete(id);
  } else for (const [id,c] of choices) {
    if (c.device?.key && c.device.key!=='*' && choices.has(JSON.stringify({...c.device,key:'*'}))) choices.delete(id);
  }
  return choices.size ? [...choices.values()] : [{fields:{listenerTypeValue:-1}}];
}

export function inputIds(records) {
  const used = new Set();
  return records.map(({fields,visit}) => {
    const id = fields.name && !used.has(fields.name) ? fields.name : visit.neutralObjectId;
    used.add(id);
    return id;
  });
}

export function scopeMotion(motion, name) {
  if (motion.kind === 'clip') return {...motion,clip:name(motion.clip)};
  if (motion.kind === 'blend-additive') return {...motion,base:scopeMotion(motion.base,name),children:motion.children.map(c=>({...c,
    ...(c.weightInput && {weightInput:name(c.weightInput)}),motion:scopeMotion(c.motion,name)}))};
  return {...motion,input:name(motion.input),children:motion.children.map(c=>({...c,motion:scopeMotion(c.motion,name)}))};
}

export function entryAnimations(records, animations, selected) {
  const machines = parseMachines(records);
  const m = selected
    ? machines.find((s) => s.record.fields.name === selected)
    : machines[records[0]?.fields.defaultStateMachineId ?? 0];
  const clips = [];
  for (const layer of m?.layers ?? []) {
    const entry = layer.states.find((s) => s.record.visit.sourceName === 'EntryState');
    const edge = entry?.transitions.find((t) => !(t.record.fields.flags & 1) && !t.conditions.length);
    const target = edge && layer.states[edge.record.fields.stateToId]?.record;
    if (target?.visit.sourceName === 'AnimationState') {
      const clip = animations[target.fields.animationId];
      if (clip) clips.push(clip);
    }
  }
  return clips;
}

function hitShape(node, slots) {
  if (!node) return;
  let shape = node;
  if (shape.sourceName === 'Shape') {
    const paths = [...slots.values()].filter(
      (n) =>
        n.fields.parentId === node.componentIndex &&
        /^(Rectangle|Ellipse|PointsPath|Triangle|Polygon|Star)$/.test(n.sourceName),
    );
    if (paths.length !== 1) return;
    shape = paths[0];
  }
  if (shape.nodeEligible === false || node.nodeEligible === false || !['Rectangle', 'Ellipse', 'Artboard', 'LayoutComponent'].includes(shape.sourceName)) return;
  return shape;
}

// A bound ancestor can move the rendered hit area after import. Use the
// same committed shape matrix as list delegates, including local offsets.
export function followBoundTargets(interaction, slots, bindings) {
  if (!interaction || !bindings) return;
  const moving=new Set(bindings.filter(b=>b.direction==='read' && b.targetPath[0]==='transform').map(b=>b.target));
  if (!moving.size) return;
  const nodes=new Map([...slots.values()].map(n=>[n.objectId,n]));
  for (const target of interaction.targets) {
    const shape=hitShape(nodes.get(target.id),slots);
    if (!shape) continue;
    const seen=new Set();
    for(let n=shape;n && !seen.has(n);n=slots.get(n.fields.parentId)) {
      seen.add(n);
      if (!moving.has(n.objectId)) continue;
      (shape.listHitTargets??=[]).push(target.id);
      target.transform=[1,0,0,1,0,0];
      break;
    }
  }
}

function hitTarget(node, slots) {
  const shape = hitShape(node, slots);
  if (!shape) return;
  const f = shape.fields,
    w = f.width,
    h = f.height;
  if (!(w > 0 && h > 0)) return;
  const layout = shape.sourceName === 'Artboard' || shape.sourceName === 'LayoutComponent';
  const x = -w * (layout ? 0 : (f.originX ?? 0.5)),
    y = -h * (layout ? 0 : (f.originY ?? 0.5));
  let a = 1,
    b = 0,
    c = 0,
    d = 1,
    tx = 0,
    ty = 0;
  const seen = new Set();
  for (let n = shape; n && !seen.has(n); n = slots.get(n.fields.parentId)) {
    seen.add(n);
    const t = n.fields,
      cos = Math.cos(t.rotation ?? 0),
      sin = Math.sin(t.rotation ?? 0);
    const xx = cos * (t.scaleX ?? 1),
      xy = -sin * (t.scaleY ?? 1),
      yx = sin * (t.scaleX ?? 1),
      yy = cos * (t.scaleY ?? 1);
    [a, b, c, d, tx, ty] = [
      xx * a + xy * b,
      yx * a + yy * b,
      xx * c + xy * d,
      yx * c + yy * d,
      xx * tx + xy * ty + (t.x ?? 0),
      yx * tx + yy * ty + (t.y ?? 0),
    ];
  }
  return {
    id: node.objectId,
    order: -node.componentIndex,
    transform: [a, b, c, d, tx, ty],
    hitArea:
      shape.sourceName === 'Ellipse'
        ? { kind: 'ellipse', center: [x + w / 2, y + h / 2], radius: [w / 2, h / 2] }
        : { kind: 'rect', rect: [x, y, w, h] },
  };
}

function indexTextRuns(slots) {
  const byStyle = new Map(), counts = new Map();
  for (const run of slots.values()) {
    if (run.sourceName !== 'TextValueRun' || !run.fields.text) continue;
    const text = slots.get(run.fields.parentId);
    if (text?.sourceName !== 'Text') continue;
    const index = counts.get(text) ?? 0;
    counts.set(text,index+1);
    const style = run.fields.styleId;
    if (!byStyle.has(style)) byStyle.set(style,[]);
    byStyle.get(style).push({target:text.objectId,index});
  }
  return byStyle;
}

function layoutTargets(curve, runsByStyle) {
  const node=curve.target;
  if (node.keyedLayoutSize && node.flowParticipant && ['width','height'].includes(curve.property) &&
      curve.keys.every(k=>Number.isFinite(k.value) && k.value>=0))
    return [{target:node.objectId,path:'layout.'+(layoutChannelName(curve.property,node.layoutUnits)??curve.property),base:node.fields[curve.property]??0}];
  if (node.sourceName==='Text' && curve.property==='paragraphSpacing')
    return [{target:node.objectId,path:'components.0.text.paragraphSpacing',base:node.fields.paragraphSpacing??0}];
  const property={fontSize:'fontSize',letterSpacing:'tracking',lineHeight:'lineHeight'}[curve.property];
  if (node.sourceName!=='TextStylePaint' || !property) return [];
  return (runsByStyle.get(node.componentIndex) ?? []).map(({target,index}) => ({
    target, path:'components.0.text.run.'+index+'.'+property,
    base:node.fields[curve.property]??(property==='fontSize'?12:0),
  }));
}

// The event identity is scoped to the expanded instance, including unnamed events.
const eventPropertiesByBoard = new WeakMap();
const propertyDefaults = {CustomPropertyNumber:0,CustomPropertyBoolean:false,CustomPropertyString:''};

export function eventDescriptor(node, slots) {
  if (!node || !['Event','AudioEvent','OpenUrlEvent'].includes(node.sourceName)) return;
  let byOwner = eventPropertiesByBoard.get(slots);
  if (!byOwner) {
    byOwner = new Map();
    for (const [index,p] of slots) {
      if (!Object.hasOwn(propertyDefaults,p.sourceName) && p.sourceName!=='CustomPropertyGroup') continue;
      const owner=p.fields.parentId;
      if (!byOwner.has(owner)) byOwner.set(owner,[]);
      byOwner.get(owner).push({name:p.fields.name??'',value:p.fields.propertyValue??propertyDefaults[p.sourceName],
        ...(p.sourceName==='CustomPropertyGroup' && {group:index})});
    }
    eventPropertiesByBoard.set(slots,byOwner);
  }
  function payload(index,depth) {
    if(depth>32) throw Error('Event property groups exceed the nesting budget');
    const properties=[],unnamedProperties=[],propertyGroups=[];
    for(const entry of byOwner.get(index)??[]) {
      if(entry.group!==undefined) propertyGroups.push({name:entry.name,...payload(entry.group,depth+1)});
      else if(entry.name) properties.push([entry.name,entry.value]);
      else unnamedProperties.push(entry.value);
    }
    return {properties:Object.fromEntries(properties),...(unnamedProperties.length && {unnamedProperties}),
      ...(propertyGroups.length && {propertyGroups})};
  }
  return {target:'rive-event/'+node.objectId,name:node.fields.name ?? '',...payload(node.componentIndex,0),scope:slots.get(0).objectId,
    ...(node.sourceName==='AudioEvent' && {audioAsset:node.fields.assetId ?? 0}),
    ...(node.sourceName==='OpenUrlEvent' && {url:node.fields.url ?? '',urlTarget:node.fields.targetValue ?? 0})};
}

function registerEventChannel(channels,event) {
  const id=event.target;
  channels.set(id,{id,target:id,path:'rive.event',family:'event-audio-script',policy:'ownership',valueKind:'callback',
      effectKind:event.audioAsset===undefined?'event':'audio'});
}

function fireEffects(owner,slots,channels,warn,supported,transition=false,callbacks) {
  const fields={};
  for(const r of owner.fireActions ?? []) {
    if (r.visit.sourceName==='StateMachineFireTrigger' && (callbacks?.has(r) ||
      (supported && r.fields.viewModelPathIds===undefined))) continue;
    const time=r.fields.occursValue ?? 0;
    const event=r.visit.sourceName==='StateMachineFireEvent' && eventDescriptor(slots.get(r.fields.eventId),slots);
    if (!supported || !event || (time!==0 && time!==1)) {
      warn(r.visit,'Unmapped state machine action or timing');
      continue;
    }
    registerEventChannel(channels,event);
    const list=transition?'effects':time?'exitEffects':'entryEffects';
    (fields[list] ??= []).push({channel:event.target,phase:transition && time?'complete':'start',payload:event});
  }
  return fields;
}

export function compileClip(animation, id, channels, helpers, warn, runsByStyle) {
  const groups = new Map();
  const tracks = [];
  const callbackTracks = new Map();
  for (const {event,time,id:key} of [...animation.callbacks ?? []].sort((a,b) => a.time-b.time)) {
    registerEventChannel(channels,event);
    const lanes = callbackTracks.get(event.target) ?? [];
    let track = lanes.find(lane => lane.keys.at(-1).time < time);
    if (!track) {
      const channel = lanes.length ? event.target + '/simultaneous/' + lanes.length : event.target;
      if (lanes.length) channels.set(channel,{...channels.get(event.target),id:channel});
      track = {id:key,channel,keys:[]};
      tracks.push(track);
      lanes.push(track);
      callbackTracks.set(event.target,lanes);
    }
    track.keys.push({time,value:event});
  }
  for (const {target,paints,keys} of animation.paths ?? []) {
    paints.forEach((paint,index) => {
      const path = 'components.' + index + '.vector.morph';
      const channel = target + '-' + path;
      channels.set(channel,{id:channel,target,path,family:'paint-path',policy:'override',
        valueKind:'vector',valueSize:paint.values.length,defaultValue:paint.values});
      tracks.push({id:channel,channel,keys});
    });
  }
  for (const curve of animation.curves) {
    if (!curve.keys.length) continue;
    if (runsByStyle && curve.textOwner) {
      const target=curve.textOwner,path='components.0.text.value',id=target+'-'+path;
      channels.set(id,{id,target,path,family:'text-layout',policy:'discrete',valueKind:'string',defaultValue:curve.target.fields.text??''});
      tracks.push({id,channel:id,keys:curve.keys.map(({time,value})=>({time,value}))});
      continue;
    }
    if (runsByStyle && curve.target.keyedPort && curve.property==='nestedValue') {
      const target=curve.target.keyedPort, id='nested-input/'+target, boolean=curve.target.nestedPort.type==='boolean';
      channels.set(id,{id,target,path:'nested.input',family:'resource-data',policy:boolean?'discrete':'override',
        valueKind:boolean?'boolean':'number',defaultValue:curve.target.fields.nestedValue ?? (boolean?false:0)});
      tracks.push({id,channel:id,keys:curve.keys.map(({time,value,interpolationType,easing},i)=>({time,value,
        ...(!boolean && i+1<curve.keys.length && {interpolation:interpolationType===2 && easing ? {kind:'cubic-ease',controls:easing} :
          {kind:interpolationType===0?'hold':'linear'}})}))});
      continue;
    }
    if (runsByStyle && curve.target.opacityKeysOnly && curve.property==='opacity' && (curve.target.fields.modifierFlags&32)) {
      const target=curve.target.objectId, id=target+'-opacity';
      channels.set(id,{id,target,path:'opacity',family:'paint-path',policy:'override',valueKind:'number',defaultValue:curve.target.fields.opacity??1});
      tracks.push({id,channel:id,keys:curve.keys.map(({time,value,interpolationType,easing},i)=>({time,value,
        ...(i+1<curve.keys.length && {interpolation:interpolationType===2 && easing?{kind:'cubic-ease',controls:easing}:{kind:interpolationType===0?'hold':'linear'}})}))});
      continue;
    }
    if (runsByStyle && curve.target.sourceName === 'DrawRules' && curve.property === 'drawTargetId') {
      const target = curve.target.objectId, path = 'drawRules.target', id = target + '-' + path;
      channels.set(id,{id,target,path,family:'visibility-order',policy:'discrete',valueKind:'unsigned',defaultValue:curve.target.fields.drawTargetId ?? 0xffffffff});
      tracks.push({id,channel:id,keys:curve.keys.map(({time,value})=>({time,value}))});
      continue;
    }
    if (curve.paint) {
      const {owner,index,kind} = curve.paint;
      const width = curve.property === 'thickness', scalar=width || !!curve.paint.field;
      if (width && curve.keys.some(k=>k.value<0)) { warn(curve.target.visit,'Unsupported negative stroke width'); continue; }
      const path = 'components.'+index+'.paint.'+kind+(curve.paint.field?'.'+curve.paint.field:width?'.width':'.color');
      const id = owner.objectId+'-'+path;
      channels.set(id,{id,target:owner.objectId,path,family:'paint-path',policy:'override',valueKind:scalar?'number':'color',...(!scalar && {valueSize:4}),
        defaultValue:curve.paint.field?curve.paint.base:width?curve.paint.defaultWidth:curve.paint.defaultColor});
      tracks.push({id,channel:id,keys:curve.keys.map(({time,value,interpolationType,easing},i)=>({time,value,
        ...(i+1 < curve.keys.length && {interpolation:interpolationType===2 && easing ? {kind:'cubic-ease',controls:easing}
          : {kind:interpolationType===0?'hold':'linear'}})}))});
      continue;
    }
    const dimension=curve.layoutOwner?.flowParticipant && (curve.property==='trackValue'?curve.target.gridTrackKey:
      layoutChannelName(curve.property,curve.target.layoutUnits??curve.target.fields));
    if (curve.layoutOwner && (dimension || curve.property==='displayValue')) {
      const box=curve.layoutOwner, display=curve.property==='displayValue';
      const path=display?'visibility':'layout.'+dimension,id=box.objectId+'-'+path;
      channels.set(id,{id,target:box.objectId,path,family:display?'visibility-order':'text-layout',
        policy:display?'discrete':'override',valueKind:display?'boolean':'number',defaultValue:display?box.stateDisplay:curve.target.fields[curve.property]??0});
      const keys = curve.keys.map((key, index) => ({
        time: key.time, value: display ? key.value === 0 : key.value,
        ...(!display && index + 1 < curve.keys.length && {interpolation:
          key.interpolationType === 2 && key.easing ? {kind:'cubic-ease', controls:key.easing} :
          {kind:key.interpolationType === 0 ? 'hold' : 'linear'}}),
      }));
      tracks.push({id,channel:id,keys});
      continue;
    }
    if (runsByStyle && curve.property==='activeComponentId' && curve.target.soloBranches) {
      for(const branch of curve.target.soloBranches) {
        const channel=branch.id+'-visibility';
        channels.set(channel,{id:channel,target:branch.id,path:'visibility',family:'visibility-order',
          policy:'discrete',valueKind:'boolean',defaultValue:branch.initial});
        tracks.push({id:channel,channel,keys:curve.keys.map(k=>({time:k.time,value:k.value===branch.value}))});
      }
      continue;
    }
    const branches = curve.target.nestedBranches;
    if (runsByStyle && curve.property === 'nestedValue' && branches && curve.keys.every(k=>k.value===curve.keys[0].value) &&
        curve.keys[0].time === 0 && branches.some(b => b.values?.includes(curve.keys[0].value) ?? b.value === curve.keys[0].value)) {
      for (const branch of branches) {
        const channel = branch.id + '-visibility';
        channels.set(channel,{id:channel,target:branch.id,path:'visibility',family:'visibility-order',policy:'discrete',valueKind:'boolean'});
        tracks.push({id:channel,channel,keys:[{time:0,value:branch.values?.includes(curve.keys[0].value) ?? branch.value === curve.keys[0].value}]});
      }
      continue;
    }
    const layout=runsByStyle ? layoutTargets(curve,runsByStyle) : [];
    if(layout.length) {
      for(const {target,path,base} of layout) {
        const channel=target+'-'+path;
        channels.set(channel,{id:channel,target,path,family:'text-layout',policy:'override',valueKind:'number',defaultValue:base});
        const keys=curve.keys.map((key,i)=>({time:key.time,value:key.value,...(i===curve.keys.length-1?{}:{
          interpolation:key.interpolationType===0?{kind:'hold'}:key.interpolationType===2&&key.easing?
            {kind:'cubic-ease',controls:key.easing}:{kind:'linear'}})}));
        if(keys[0].time>0) keys.unshift({time:0,value:keys[0].value,interpolation:{kind:'hold'}});
        tracks.push({id:channel,channel,keys});
      }
      continue;
    }
    const property = helpers.coreTrackProperty(curve.property);
    if (!property || !curve.target.transformTarget) {
      warn(curve.target.visit, 'Unmapped state clip property ' + curve.property);
      continue;
    }
    const channel = curve.target.objectId + '-' + property;
    if (!groups.has(channel)) groups.set(channel, { target: curve.target, property, curves: new Map() });
    groups.get(channel).curves.set(curve.property, curve);
  }
  // A vector track has only one easing per segment. Give Y its own
  // clock across every clip of this machine, including single-axis clips.
  for (const [channel,group] of [...groups]) {
    if (!group.target.splitTransforms?.has(group.property)) continue;
    const y=group.property==='position'?'y':'scaleY';
    const x=group.property==='position'?'x':'scaleX';
    const horizontal=group.curves.get(x), vertical=group.curves.get(y);
    const constant=(property,value)=>({property,keys:[{time:0,value}]});
    const base=helpers.coreTrackBase(group);
    group.curves=new Map([[x,horizontal??constant(x,base[0])]]);
    const target={...group.target,objectId:group.target.objectId+'-motion-y'};
    groups.set(target.objectId+'-'+group.property,{target,property:group.property,
      curves:new Map([[y,vertical??constant(y,base[1])]])});
  }
  for (const [channel, group] of groups) {
    const base = helpers.coreTrackBase(group),
      vector = base.length > 1;
    const value = (v) => (vector ? v : v[0]);
    const authored = [...group.curves.values()],
      times = [...new Set(authored.flatMap((c) => c.keys.map((k) => k.time)))].sort((a, b) => a - b);
    const keys = times.map((time, i) => {
      const k = { time, value: value(helpers.coreTrackValue(group, time)) };
      if (i === times.length - 1) return k;
      // A constant axis has no easing of its own. In particular a held X
      // must not override a moving Y's authored easing in a position pair.
      const moving = authored.filter(c => {
        const index = c.keys.findLastIndex(key => key.time <= time);
        return index >= 0 && index + 1 < c.keys.length && c.keys[index].value !== c.keys[index+1].value;
      });
      const interpolation = (moving.length ? moving : authored)
        .map((c) => c.keys.findLast((v) => v.time <= time))
        .map((v) =>
          v?.elastic ?? (v?.interpolationType === 0
            ? { kind: 'hold' }
            : v?.interpolationType === 2 && v.easing
              ? { kind: 'cubic-ease', controls: v.easing }
              : { kind: 'linear' }),
        );
      if (interpolation.some((v) => JSON.stringify(v) !== JSON.stringify(interpolation[0])))
        warn(group.target.visit, 'Mixed component interpolation on ' + group.property);
      return { ...k, interpolation: interpolation[0] };
    });
    channels.set(channel, {
      id: channel,
      target: group.target.objectId,
      path: group.property === 'opacity' ? 'opacity' : 'transform.' + group.property,
      family: group.property === 'opacity' ? 'paint-path' : 'transform',
      policy: 'override',
      valueKind: vector ? 'vector' : 'number',
      ...(vector ? { valueSize: base.length } : {}),
      defaultValue: value(base),
    });
    tracks.push({ id: channel, channel, keys });
  }
  return { id, name: animation.name, duration: animation.duration, tracks };
}

export function compileGraph(records, animations, slots, selection, helpers, candidate = false, callbacks = new Map()) {
  const warnings = new Map();
  const warn = (v, reason, clipOnly = false) => {
    if (v) {
      const objectId = v.neutralObjectId;
      warnings.set(objectId + ' ' + reason, { objectId, message: reason, ...(clipOnly && {clipOnly}) });
    }
  };
  const machines = parseMachines(records),
    selected = selection?.stateMachine;
  const chosen = selected
    ? machines.find((m) => m.record.fields.name === selected)
    : machines[records[0]?.fields.defaultStateMachineId ?? 0];
  const implicit = selected === 'Auto Generated State Machine' && machines.length === 0 && animations.length === 0;
  if (candidate && implicit) {
    // Rive creates a selectable, inert machine on a static artboard. HYA v2
    // represents the same behavior with a single idle state and no tracks.
    return {state:{format:'haiyue-animation-state-machine@2',extension:'org.haiyue.animation-state-machine@2',
      channels:[],clips:[{id:'idle',duration:0,tracks:[]}],stateMachines:[{id:selected,inputs:[],layers:[{
        id:'implicit',order:0,states:[{id:'idle',motion:{kind:'clip',clip:'idle',playback:'one-shot',speed:1}}],
        transitions:[{id:'enter',from:'@entry',to:'idle',conditionGroups:[],duration:0}],
      }]}]},warnings:[]};
  }
  if (selected && !chosen && !(machines.length === 0 && selected === 'Auto Generated State Machine' && (!candidate || implicit)))
    throw Error('Unknown state machine in selected artboard: ' + selected);
  if (!chosen && candidate && !machines.length) {
    const clip = selection?.animation ? animations.find(a=>a.name===selection.animation) : animations[0];
    if (clip?.callbacks?.length) {
      const channels=new Map(), compiled=compileClip(clip,'timeline',channels,helpers,warn,indexTextRuns(slots));
      return {state:{format:'haiyue-animation-state-machine@2',extension:'org.haiyue.animation-state-machine@2',
        channels:[...channels.values()],clips:[compiled],stateMachines:[{id:'rive-timeline',inputs:[],layers:[{id:'playback',order:0,
          states:[{id:'playing',motion:{kind:'clip',clip:compiled.id,playback:['one-shot','loop','ping-pong'][clip.loopValue] ?? 'one-shot'}}],
          transitions:[{id:'enter',from:'@entry',to:'playing',conditionGroups:[],duration:0}]}]}]},
        warnings:[...warnings.values()],modelLinks:[],mappedCallbacks:[],inputSources:new Map()};
    }
  }
  if (!chosen) return { warnings: [] };
  const runsByStyle = candidate ? indexTextRuns(slots) : undefined;
  if (candidate) for(const animation of animations) {
    const clocks=new Map();
    for(const {target,property,keys} of animation.curves) {
      if (!target?.transformTarget || !keys.length || !['x','y','scaleX','scaleY'].includes(property)) continue;
      const vector=helpers.coreTrackProperty(property), id=target.objectId+'-'+vector;
      const clock=JSON.stringify(keys.map(k=>[k.time,k.interpolationType,k.easing,k.elastic]));
      if(clocks.has(id) && clocks.get(id)!==clock) (target.splitTransforms??=new Set()).add(vector);
      clocks.set(id,clock);
    }
  }
  const channels = new Map(),
    clips = new Map(),
    inputs = [],
    layers = [],
    targets = new Map(),
    listeners = [];
  const machine = chosen.record.fields.name || chosen.record.visit.neutralObjectId;
  const alignments = new Map();
  const numberComparisons = [];
  const projected = new Map(), modelLinks = [], mappedCallbacks = new Set();
  function project(cb,consumingLayer) {
    const write = cb.kind === 'pointer-write' || cb.kind === 'model-write', key = JSON.stringify([cb.modelPath,cb.property,write,!!cb.negate,consumingLayer,!!cb.changed,!!cb.sourceOnly,cb.operations && cb.id]);
    let link = projected.get(key);
    if (!link) {
      let input = 'model-'+projected.size;
      while (inputs.some(i=>i.id===input)) input += '-';
      inputs.push({id:input,type:cb.type,...(cb.type!=='trigger' && {defaultValue:cb.type==='boolean'?false:0})});
      link = {property:cb.property,modelPath:cb.modelPath,input,target:machine+'/'+input,binding:'model-link-'+modelLinks.length,write};
      if (cb.changed) link.changed=true;
      if (cb.sourceOnly) link.sourceOnly=true;
      if (cb.negate) link.negate=true;
      if (cb.operations) link.operations=cb.operations;
      projected.set(key,link);
      modelLinks.push(link);
    }
    mappedCallbacks.add(cb);
    return link;
  }
  const playback = records
    .filter((r) => r.visit.sourceName === 'LinearAnimation')
    .map((r) => ['one-shot', 'loop', 'ping-pong'][r.fields.loopValue ?? 0]);
  const easing = new Map();
  if (candidate) for (const r of records) {
    if (r.visit.sourceName === 'CubicEaseInterpolator')
      easing.set(r.visit.sourceObjectIndex - records[0].visit.sourceObjectIndex, r.fields);
  }
  const ids = inputIds(chosen.inputs);
  const inputSources = new Map();
  for (const [index,r] of chosen.inputs.entries()) {
    const type = {
      StateMachineBool: 'boolean',
      StateMachineNumber: 'number',
      StateMachineTrigger: 'trigger',
    }[r.visit.sourceName];
    const id = ids[index];
    inputSources.set(id,r.visit.neutralObjectId);
    inputs.push({
      id,
      type,
      ...(type === 'trigger'
        ? {}
        : { defaultValue: type === 'boolean' ? Boolean(r.fields.value) : (r.fields.value ?? 0) }),
    });
  }
  function clipMotion(index,speed = 1) {
    const clip = 'clip-' + index;
    if (!clips.has(clip)) clips.set(clip, compileClip(animations[index],clip,channels,helpers,
      (visit,reason)=>warn(visit,reason,true),runsByStyle));
    return {kind:'clip',clip,playback:playback[index] ?? 'one-shot',speed};
  }
  const orderedBlends = [], modelActions=[], durationInputs=[];
  for (const layer of chosen.layers) {
    const states = [],
      transitions = [];
    const emitActions=(owner,transition=false)=>{
      for(const r of [...owner.modelActions??[],...owner.fireActions??[]]) {
        if(!candidate || !['ListenerViewModelChange','StateMachineFireTrigger'].includes(r.visit.sourceName)) continue;
        // The source runtime ignores a trigger without a data path. Keep
        // valid sibling actions and transitions on the same state executable.
        if(r.visit.sourceName==='StateMachineFireTrigger' && r.fields.viewModelPathIds===undefined) continue;
        const cb=callbacks.get(r), when=r.visit.sourceName==='StateMachineFireTrigger'
          ? r.fields.occursValue??0 : ({4:0,5:1,2:0,3:1})[r.fields.flags];
        if(cb?.kind!=='model-write' || (when!==0 && when!==1)) {
          warn(r.visit,'Unsupported model action or timing');
          continue;
        }
        const binding=project(cb).binding;
        modelActions.push({layer:layer.record.visit.neutralObjectId,owner:owner.record.visit.neutralObjectId,
          when:transition?(when?'complete':'start'):(when?'exit':'enter'),binding,value:cb.pulse?true:cb.value});
      }
    };
    const blendMotions = new Map();
    if (candidate) for (const s of layer.states) {
      const r = s.record;
      if (r.visit.sourceName === 'BlendStateDirect') {
        const terms = s.blends.map(b => ({index:b.fields.animationId,source:b.fields.blendSource ?? 0,
          value:b.fields.mixValue ?? 100,input:chosen.inputs[b.fields.inputId] && inputs[b.fields.inputId],binding:callbacks.get(b)}));
        if (!terms.length || !terms.every(t=>animations[t.index] &&
            (t.source===1 && Number.isFinite(t.value) || t.source===0 && t.input?.type==='number' ||
             t.source===2 && t.binding?.kind==='model-read'))) continue;
        const base = 'direct-rest';
        if (!clips.has(base)) clips.set(base,{id:base,duration:0,tracks:[]});
        blendMotions.set(s,{kind:'blend-additive',base:{kind:'clip',clip:base},children:terms.map(t=>({
          motion:clipMotion(t.index),...(t.source===1 ? {weight:Math.max(0,Math.min(1,t.value/100))} : {weightInput:t.source===2 ? project(t.binding).input : t.input.id})
        }))});
        continue;
      }
      const modelWeight = r.visit.sourceName === 'BlendState1DViewModel' && callbacks.get(r);
      if (r.visit.sourceName !== 'BlendState1DInput' && !modelWeight) continue;
      const input = modelWeight || (chosen.inputs[r.fields.inputId] && inputs[r.fields.inputId]);
      const children = s.blends.map(b => ({index:b.fields.animationId,threshold:b.fields.value ?? 0}));
      children.sort((a,b)=>a.threshold-b.threshold);
      if (input?.type !== 'number' || !children.length || !children.every((c,i)=>animations[c.index] &&
          Number.isFinite(c.threshold) && (!i || c.threshold > children[i-1].threshold))) continue;
      blendMotions.set(s,children.length===1 ? clipMotion(children[0].index) : {kind:'blend-1d',input:modelWeight ? project(modelWeight).input : input.id,
        children:children.map(c=>({threshold:c.threshold,motion:clipMotion(c.index)}))});
    }

    const endpoint = (s) => {
      const r=s.record;
      return blendMotions.has(s) ? r.visit.neutralObjectId :
      reserved[r.visit.sourceName] ??
      (r.visit.sourceName === 'AnimationState' && animations[r.fields.animationId]
        ? r.visit.neutralObjectId
        : undefined);
    };
    const destinationEntries = new Map();
    for (const s of layer.states) {
      const r = s.record,
        from = endpoint(s);
      if (!from) {
        warn(r.visit, 'Unsupported animation state ' + r.visit.sourceName);
        continue;
      }
      const index = r.fields.animationId,
        animation = animations[index];
      if (!from.startsWith('@')) emitActions(s);
      const effects=candidate ? fireEffects(s,slots,channels,warn,!from.startsWith('@'),false,callbacks) : {};
      // Rive enters the destination when the mix begins. HYA state entry is
      // emitted at mix completion, so put these actions on the incoming edge.
      if (effects.entryEffects) {
        destinationEntries.set(from,effects.entryEffects);
        delete effects.entryEffects;
      }
      if (r.visit.sourceName === 'AnimationState') {
        states.push({id:from,...effects,motion:clipMotion(index,r.fields.speed ?? 1)});
      } else if (blendMotions.has(s)) states.push({id:from,...effects,motion:blendMotions.get(s)});
      for (const t of s.transitions) {
        const f = t.record.fields,
          flags = f.flags ?? 0,
          dest = layer.states[f.stateToId],
          to = dest && endpoint(dest);
        if (flags & 1) continue;
        if (!candidate && from === '@entry' && t.conditions.length) {
          warn(t.record.visit, 'Conditional entry transition has no exact HYA mapping');
          continue;
        }
        if (!to || to === '@entry' || to === '@any' || from === '@exit') {
          warn(t.record.visit, 'Unmapped transition endpoint');
          continue;
        }
        if (t.conditions.some(c=>callbacks.get(c)?.kind==='constant' && !callbacks.get(c).value)) continue;
        const conditions = t.conditions.filter(c=>callbacks.get(c)?.kind!=='constant').map((c) => {
          const cb = callbacks.get(c);
          if (cb?.kind==='number-comparison') return {pair:cb};
          if (cb?.kind==='alternatives') return {alternatives:cb.groups};
          if (cb?.kind === 'predicate') return {callback:cb};
          const i = inputs[c.fields.inputId],
            op = c.fields.opValue ?? 0;
          if (!i) return;
          if (c.visit.sourceName === 'TransitionTriggerCondition' && i.type === 'trigger')
            return { kind: 'trigger', input: i.id };
          if (c.visit.sourceName === 'TransitionBoolCondition' && i.type === 'boolean' && op <= 1)
            return { kind: 'input', input: i.id, comparator: 'equal', value: op === 0 };
          if (c.visit.sourceName === 'TransitionNumberCondition' && i.type === 'number' && comparisons[op])
            return { kind: 'input', input: i.id, comparator: comparisons[op], value: c.fields.value ?? 0 };
        });
        if (conditions.some((c) => !c)) {
          warn(t.record.visit, 'Unsupported transition condition');
          continue;
        }
        let groups=[[]];
        for (const condition of conditions) {
          const options=condition.alternatives?.map(group=>group.map(callback=>({callback})))??[[condition]];
          if (groups.length*options.length>256) { groups=[]; break; }
          groups=groups.flatMap(group=>options.map(extra=>[...group,...extra]));
        }
        if (!groups.length) {warn(t.record.visit,'Condition group expansion exceeds budget');continue;}
        const duration = animation?.duration ?? 1;
        const blend = blendMotions.has(s);
        const exitClip = blend ? animations[s.blends[f.exitBlendAnimationId]?.fields.animationId] : animation;
        const motionDuration = blend ? s.blends.reduce((max,b)=>Math.max(max,animations[b.fields.animationId].duration),0) : duration;
        const exitTime = blend ? (exitClip && motionDuration > 0
          ? (f.exitTime ?? 0) * (flags & 8 ? exitClip.duration/100 : .001) / motionDuration : undefined)
          : (f.exitTime ?? 0) * (flags & 8 ? .01 : .001/duration);
        const curve = candidate && f.interpolationType === 5 && slots.get(f.interpolatorId)?.powerExpression;
        // With x(t) = t these Beziers are exactly t² and t³.
        const ease = f.interpolationType === 2 ? easing.get(f.interpolatorId) :
          curve && [2,3].includes(curve.power) && !curve.input
            ? {x1:1/3,y1:0,x2:2/3,y2:curve.power===2?1/3:0} : undefined;
        if (curve && ease) curve.transitions.add(t.record.visit.neutralObjectId);
        emitActions(t,true);
        transitions.push({
          id: t.record.visit.neutralObjectId,
          ...(candidate && fireEffects(t,slots,channels,warn,from!=='@entry',true,callbacks)),
          from,
          to,
          conditionGroups: conditions.length ? groups : [],
          duration: (f.duration ?? 0) * (flags & 2 ? (blend ? 0 : duration) / 100 : 0.001),
          ...(candidate && from!=='@entry' && to!=='@exit' && callbacks.has(t.record) &&
            {timing:{operand:callbacks.get(t.record),scale:flags & 2 ? (blend ? 0 : duration)/100 : .001}}),
          ...(ease && {interpolation:{kind:'cubic-ease',controls:[ease.x1 ?? 0.42,ease.y1 ?? 0,ease.x2 ?? 0.58,ease.y2 ?? 1]}}),
          ...(flags & 4 && exitTime !== undefined ? {exitTime} : {}),
          ...(flags & 16 ? { pauseWhenExiting: true } : {}),
          ...(candidate && flags & 32 ? {interruption:'destination'} : {}),
        });
      }
    }
    for (const t of transitions) {
      const entering = destinationEntries.get(t.to);
      if (entering) t.effects = [...entering,...(t.effects ?? [])];
    }
    // Exit is still reachable by Any State in Rive. A terminal HYA @exit
    // cannot resume, so retain a motionless state when the layer has wildcards.
    const liveExit=candidate && transitions.some(t=>t.from==='@any') && transitions.some(t=>t.to==='@exit');
    if(liveExit) {
      const id=layer.states.find(s=>s.record.visit.sourceName==='ExitState').record.visit.neutralObjectId;
      const clip='exit-'+id;
      clips.set(clip,{id:clip,name:'exit',duration:0,tracks:[]});
      states.push({id,motion:{kind:'clip',clip,playback:'one-shot',speed:1}});
      for(const edge of transitions) if(edge.to==='@exit') edge.to=id;
    }
    const entry = layer.states.find(s => s.record.visit.sourceName === 'EntryState');
    const entryEdges = transitions.filter(edge => edge.from === '@entry');
    if (entry && (entryEdges.length > 1 || entryEdges.some(t=>t.conditionGroups.some(g=>g.length)))) {
      const id = entry.record.visit.neutralObjectId, clip = 'entry-' + id;
      clips.set(clip,{id:clip,name:'entry',duration:0,tracks:[]});
      states.push({id,motion:{kind:'clip',clip,playback:'one-shot',speed:1}});
      // Rive selects among eligible exits in source order, optionally by
      // weight. HYA tests probabilities successively against remaining weight.
      const weights = new Map(entry.transitions.map(t => [t.record.visit.neutralObjectId,t.record.fields.randomWeight ?? 1]));
      let remaining = entryEdges.reduce((sum,edge) => sum + weights.get(edge.id),0);
      for (const edge of entryEdges) {
        edge.from = id;
        if (entry.record.fields.flags & 1) {
          const weight = weights.get(edge.id);
          if (!weight || weight < remaining) edge.randomWeight = remaining ? weight/remaining : 0;
          remaining -= weight;
        }
      }
      transitions.unshift({id:clip,from:'@entry',to:id,conditionGroups:[],duration:0});
    }
    // Empty entry is a live resting state: listeners, model updates and clocks
    // still run. Never manufacture a route if a real edge failed compilation.
    if (candidate && entry && !entry.transitions.length) {
      // Rive starts in Entry even when its only outgoing routes are Any State
      // transitions or only drives converters. Keep the original clock alive.
      const id = entry.record.visit.neutralObjectId;
      const clip = 'entry-' + id;
      // The production HYA parser allows at most 500,000 transitions. Count
      // possible concrete edges before allocating any copies.
      const edgeCount = transitions.reduce((sum,t) => sum + (t.from === '@any' ? states.length + Number(t.to === '@exit') : 1), 1);
      if (edgeCount > 500_000) {
        warn(layer.record.visit,'Expanded Any State transitions exceed the HYA transition limit');
        continue;
      }
      clips.set(clip,{id:clip,name:'entry',duration:0,tracks:[]});
      states.push({id,motion:{kind:'clip',clip,playback:'one-shot',speed:1}});
      transitions.push({id:clip,from:'@entry',to:id,conditionGroups:[],duration:0});
    }
    if (candidate && entry && transitions.some(t=>t.from==='@any')) {
      // Source Any State does not re-enter its current destination.
      const stateIds=new Set(states.map(s=>s.id));
      const edgeCount=transitions.reduce((n,t)=>n+(t.from==='@any'?states.length-Number(stateIds.has(t.to)):1),0);
      if (edgeCount > 500000) {
        warn(layer.record.visit,'Expanded Any State transitions exceed the HYA transition limit'); continue;
      }
      const alternatives=new Map();
      const expanded=transitions.flatMap(t=>{
        if(t.from!=='@any') return [t];
        const edges=states.filter(s=>s.id!==t.to).map(s=>({...t,id:t.id+'-from-'+s.id,from:s.id}));
        alternatives.set(t.id,edges);
        return edges;
      });
      // Model actions follow their transition ID, including clones.
      const actions=modelActions.filter(a=>alternatives.has(a.owner));
      if(actions.length) {
        if(actions.reduce((n,a)=>n+alternatives.get(a.owner).length,0)>500000)
          throw Error('Expanded Any State actions exceed the transition budget');
        const retained=modelActions.filter(a=>!alternatives.has(a.owner));
        modelActions.length=0;
        for(const a of retained) modelActions.push(a);
        for(const a of actions) for(const edge of alternatives.get(a.owner)) modelActions.push({...a,owner:edge.id});
      }
      transitions.length=0;
      for(const edge of expanded) transitions.push(edge);
    }
    if (states.length && transitions.some((t) => t.from === '@entry')) {
      for (const t of transitions) t.conditionGroups = t.conditionGroups.map(group=>group.map(c=>{
        if (c.pair) {
          const {domain,literal,operator}=c.pair;
          const left=project(c.pair.left).input, right=c.pair.right && project(c.pair.right).input;
          let pair=numberComparisons.find(p=>p.left===left && p.right===right && p.operator===operator &&
            p.domain===domain && JSON.stringify(p.literal)===JSON.stringify(literal));
          if (!pair) {
            let input='compare-'+numberComparisons.length;
            while (inputs.some(i=>i.id===input)) input+='-';
            pair={left,input,...(right?{right}:{literal}),...(domain && {domain}),...(operator && {operator})};
            numberComparisons.push(pair);
            inputs.push({id:input,type:'boolean',defaultValue:false});
          }
          return {kind:'input',input:pair.input,comparator:'equal',value:c.pair.equal};
        }
        if (!c.callback) return c;
        const {callback} = c;
        if(callback.type==='trigger') return {kind:'trigger',input:project(callback,layer.record.visit.neutralObjectId).input};
        return {kind:'input',input:project(callback).input,comparator:callback.comparator,value:callback.value};
      }));
      for (const t of transitions) if (t.timing) {
        const {operand,scale}=t.timing;
        durationInputs.push({layer:layer.record.visit.neutralObjectId,transition:t.id,input:project(operand).input,scale});
        delete t.timing;
      }
      for (const [s,motion] of blendMotions) if (motion.kind !== 'clip')
        orderedBlends.push({layer:layer.record.visit.neutralObjectId,state:s.record.visit.neutralObjectId,
          reset:motion.kind === 'blend-1d' && Boolean(s.record.fields.flags & 2)});
      layers.push({ id: layer.record.visit.neutralObjectId, order: layers.length, states, transitions });
    } else warn(layer.record.visit, 'Layer has no executable entry state');
  }
  const opaqueTargets=new Set();
  const completeBeforeListeners = warnings.size===0;
  const independent = new Map();
  for (const l of chosen.listeners) for (const [index, input] of listenerAlternatives(l,candidate).entries()) {
    // kEmptyId resolves to no event. Never infer an event from a display name.
    if(candidate && input.fields.listenerTypeValue===5 && input.fields.eventId===undefined &&
        ['StateMachineListenerSingle','ListenerInputTypeEvent'].includes(input.record?.visit.sourceName)) continue;
    const r = l.record,
      listenerId = index ? r.visit.neutralObjectId + ':input:' + index : r.visit.neutralObjectId,
      event = candidate && input.action ? 'semantic-action' : candidate && input.fields.listenerTypeValue===5 ? 'reported-event' : (candidate && ({8:'text-input',13:'focus',14:'blur',15:input.device?.key && 'keyboard',17:input.device?.gamepad && 'gamepad'})[input.fields.listenerTypeValue]) || events[input.fields.listenerTypeValue ?? 0],
      owner = slots.get(r.fields.targetId),
      source = event==='reported-event' && (owner?.eventSlots ? owner.eventSlots.get(input.fields.eventId)
        : owner?.componentIndex===0 || ['Event','OpenUrlEvent','AudioEvent'].includes(owner?.sourceName)
          ? slots.get(input.fields.eventId) : undefined),
      descriptor = source && eventDescriptor(source,owner.eventSlots ?? slots),
      target = event==='reported-event' ? descriptor && {id:descriptor.target,order:0,enabled:false,hitArea:{kind:'rect',rect:[0,0,1,1]}} : hitTarget(owner, slots);
    if(candidate && input.fields.listenerTypeValue===11 && callbacks.get(input.record)?.changed) {
      const actions=l.actions.map(a=>a.visit.sourceName==='ListenerFireEvent'
        ? eventDescriptor(slots.get(a.fields.eventId),slots) : callbacks.get(a));
      if(!actions.length || actions.some(a=>!a || (!a.target && a.kind!=='model-write' && a.kind!=='model-copy'))) {
        warn(r.visit,'Unsupported model listener action'); continue;
      }
      // A separate layer consumes the change once without stealing authored triggers.
      const id='watch-'+listenerId, clip='watch-rest', effects=[];
      clips.set(clip,{id:clip,name:'listener',duration:0,tracks:[]});
      const port=project(callbacks.get(input.record),id);
      for(const a of actions) {
        if(a.target) {
          registerEventChannel(channels,a);
          effects.push({channel:a.target,phase:'start',payload:a});
        } else if(a.kind==='model-copy') {
          modelActions.push({layer:id,owner:id,when:'start',binding:project(a.to).binding,
            read:project(a.from).binding,add:a.add??0});
        } else modelActions.push({layer:id,owner:id,when:'start',binding:project(a).binding,value:a.pulse?true:a.value});
      }
      layers.push({id,order:layers.length,states:[{id,motion:{kind:'clip',clip,playback:'one-shot',speed:1}}],
        transitions:[{id:id+'-entry',from:'@entry',to:id,duration:0,conditionGroups:[]},
          {id,from:id,to:id,duration:0,conditionGroups:[[{kind:'trigger',input:port.input}]],...(effects.length&&{effects})}]});
      continue;
    }
    if (!target || !event || !layers.length || (event==='semantic-action' &&
        ![...slots.values()].some(n=>n.sourceName==='SemanticData' && n.fields.parentId===owner?.componentIndex))) {
      warn(r.visit, 'Unmapped listener hit geometry, event or machine');
      continue;
    }
    if (['focus','blur','gamepad','keyboard','text-input'].includes(event)) {
      const focus=[...slots.values()].find(n=>n.sourceName==='FocusData' && n.fields.parentId===owner.componentIndex);
      if (!focus || !((focus.fields.focusFlags??7)&1)) {warn(r.visit,'Input listener has no focusable target');continue;}
      target.focusable=true;
      if (!((focus.fields.focusFlags??7)&4)) target.tabIndex=-1;
    }
    const actions = [];
    for (const a of l.actions) {
      if (candidate && a.visit.sourceName === 'ListenerAlignTarget' && event.startsWith('pointer-')) {
        const node = slots.get(a.fields.targetId), board = slots.get(0);
        if (node?.transformTarget && node.fields.parentId === 0 && !board.fields.originX && !board.fields.originY
            && !animations.some(clip => clip.curves.some(curve => curve.target === node && ['x','y'].includes(curve.property)))) {
          const target = node.objectId, binding = 'align-write-' + target;
          if (!alignments.has(target)) alignments.set(target,{target,binding,actions:[],position:[node.fields.x ?? 0,node.fields.y ?? 0]});
          alignments.get(target).actions.push(a.visit.neutralObjectId);
          actions.push({kind:'data-set', binding, value:{source:a.fields.preserveOffset?'pointer-delta':'pointer-point'}});
          continue;
        }
      }
      if (candidate && a.visit.sourceName==='ListenerFireEvent') {
        const payload=eventDescriptor(slots.get(a.fields.eventId),slots);
        if (payload) {actions.push({kind:'report-event',name:payload.name || payload.target,payload});continue;}
      }
      const cb = callbacks.get(a);
      if (cb?.kind === 'model-copy' && !cb.add) {
        actions.push({kind:'data-set', binding:project(cb.to).binding,
          value:{source:'data-binding',binding:project(cb.from).binding}});
        continue;
      }
      if (cb?.kind === 'model-write') {
        actions.push(cb.pulse ? {kind:'data-trigger',binding:project(cb).binding} :
          {kind:'data-set', binding:project(cb).binding, value:cb.value});
        continue;
      }
      if (cb?.kind === 'pointer-write' && event.startsWith('pointer-')) {
        actions.push({kind:'data-set',binding:project(cb).binding,value:{source:'pointer-coordinate',axis:cb.axis}});
        continue;
      }
      const nested = candidate && slots.get(a.fields.nestedInputId)?.nestedPort;
      const i = a.fields.nestedInputId === undefined ? inputs[a.fields.inputId] : nested,
        v = a.fields.value;
      if (
        i &&
        ((a.visit.sourceName === 'ListenerBoolChange' && i.type === 'boolean' && ((v ?? 1) < 2 || (candidate && v===2))) ||
          (a.visit.sourceName === 'ListenerNumberChange' && i.type === 'number') ||
          (a.visit.sourceName === 'ListenerTriggerChange' && i.type === 'trigger'))
      )
        actions.push({
          kind: 'state-input',
          machine,
          input: i.id,
          value: i.type === 'trigger' ? true : i.type === 'boolean' ? (v===2 ? {source:'toggle'} : Boolean(v ?? 1)) : (v ?? 0),
        });
      else warn(a.visit, 'Unsupported listener action ' + a.visit.sourceName);
    }
    if (candidate && !l.actions.length && (owner?.fields.drawableFlags & 8) && event.startsWith('pointer-')) {
      targets.set(target.id,target);
      opaqueTargets.add(target.id);
    }
    if (actions.length) {
      // Only complete model-only listeners can survive an unsupported animation layer.
      const callbacksForRow = l.actions.map(action=>callbacks.get(action));
      if (actions.length===l.actions.length && callbacksForRow.every(c=>c?.kind==='model-copy' || c?.kind==='model-write'))
        independent.set(listenerId,callbacksForRow.flatMap(c=>c.kind==='model-copy'?[c.from,c.to]:[c]));
      targets.set(target.id, {...targets.get(target.id),...target});
      listeners.push({id:listenerId,...input.device,target:target.id,event,...(input.action && {semanticAction:input.action}),phases:['target'],actions});
    }
  }
  const state = layers.length
    ? {
        format: 'haiyue-animation-state-machine@2',
        extension: 'org.haiyue.animation-state-machine@2',
        stateMachines: [{ id: machine, inputs, layers }],
        channels: [...channels.values()],
        clips: [...clips.values()],
      }
    : undefined;
  const issues = [...warnings.values()];
  return { state, interaction: interactionDocument(listeners, targets), independent, opaqueTargets,
    listenerOnlyWarnings:completeBeforeListeners && issues.length>0,
    clipOnlyWarnings:issues.length > 0 && issues.every(w => w.clipOnly),
    warnings:issues.map(({objectId,message}) => ({objectId,message})),
    alignments:[...alignments.values()], numberComparisons, modelActions, modelLinks, mappedCallbacks:[...mappedCallbacks],inputSources,orderedBlends,durationInputs };
}

export function standaloneModelListeners(child) {
  if (!child.state || !child.independent?.size) return;
  const listeners=child.interaction.listeners.filter(l=>child.independent.has(l.id));
  const targetIds=new Set(listeners.map(l=>l.target));
  const targets=child.interaction.targets.filter(t=>targetIds.has(t.id));
  const used=new Set(listeners.flatMap(l=>l.actions.flatMap(a=>[a.binding,a.value?.binding])));
  const modelLinks=child.modelLinks.filter(link=>used.has(link.binding));
  const machine=child.state.stateMachines[0];
  const inputIds=new Set(modelLinks.map(link=>link.input));
  const inputs=machine.inputs.filter(i=>inputIds.has(i.id));
  return {interaction:{...child.interaction,listeners,targets},modelLinks,
    mappedCallbacks:[...child.independent.values()].flat(),
    state:{channels:[],clips:[],stateMachines:[{inputs,layers:[]}]}};
}

export function boundPointerGraph(records, slots, bound) {
  const machine = bound.state.stateMachines[0].id;
  const listeners = [], targets = new Map(), warnings = [];
  for (const group of parseMachines(records)[0]?.listeners ?? []) {
    const r = group.record, target = hitTarget(slots.get(r.fields.targetId), slots);
    const event = r.visit.sourceName==='StateMachineListenerSingle' && events[r.fields.listenerTypeValue ?? 0], actions = [];
    for (const action of group.actions) {
      const ports = bound.ports.filter(p => p.handle === action.fields.targetId);
      if (action.visit.sourceName !== 'ListenerAlignTarget' || action.fields.preserveOffset ||
          !target || !event || !event.startsWith('pointer-') || !ports.length) {
        warnings.push({ objectId:action.visit.neutralObjectId, message:'Unmapped bound-motion listener ' + action.visit.sourceName });
        continue;
      }
      for (const p of new Map(ports.map(p => [p.id,p])).values()) {
        const range = [p.left,p.left + p.length];
        actions.push({ kind:'state-input', machine, input:p.id, value:{
          source:'pointer-position', axis:p.axis, range:p.inverted ? range.reverse() : range } });
      }
    }
    if (actions.length) {
      targets.set(target.id,target);
      listeners.push({ id:r.visit.neutralObjectId,target:target.id,event,phases:['target'],actions });
    }
  }
  return { state:bound.state, interaction:interactionDocument(listeners, targets), warnings };
}

// A nested target's own matrix already includes the child artboard. Compose
// only the host and its ancestors, from its local space to the parent board.
export function mergeNestedListeners(graph, child, scope, hierarchy, nodes, machine, rename, followCorePose = false) {
  if (!child.interaction) return;
  const matrices = new Map();
  for (const target of child.interaction.targets) {
    if (target.id.startsWith('rive-event/')) {matrices.set(target.id,[1,0,0,1,0,0]);continue;}
    if (followCorePose) {
      const shape = hitShape(nodes.get(target.id), scope.slots);
      (shape.listHitTargets ??= []).push(target.id);
      // The committed core pose supplies the whole local-to-board matrix.
      matrices.set(target.id,[1,0,0,1,0,0]);
      continue;
    }
    let [a,b,c,d,x,y] = target.transform;
    for (let id = hierarchy.parentNodeByObjectId.get(scope.slots.get(0).objectId); id; id = hierarchy.parentNodeByObjectId.get(id)) {
      const t = nodes.get(id).fields, cos = Math.cos(t.rotation ?? 0), sin = Math.sin(t.rotation ?? 0);
      const sx = t.scaleX ?? 1, sy = t.scaleY ?? 1;
      [a,b,c,d,x,y] = [cos*sx*a-sin*sy*b,sin*sx*a+cos*sy*b,cos*sx*c-sin*sy*d,sin*sx*c+cos*sy*d,
        cos*sx*x-sin*sy*y+(t.x??0),sin*sx*x+cos*sy*y+(t.y??0)];
    }
    matrices.set(target.id,[a,b,c,d,x,y]);
  }
  // Instance-prefixed targets are unique. Append to the already ordered root
  // document so a long list does not copy all previous targets for every row.
  const output = graph.interaction ??= {...child.interaction, targets:[], listeners:[]};
  // The core hit pose is already in board coordinates. Cancel the static
  // layout translation when routing through its enclosing hover listener.
  let parent;
  if (scope.independentPose && followCorePose) {
    for (let id = hierarchy.parentNodeByObjectId.get(scope.slots.get(0).objectId); id; id = hierarchy.parentNodeByObjectId.get(id)) {
      const host = output.targets.find(t => t.id === id);
      if (!host || host.parent || nodes.get(id)?.sourceName !== 'LayoutComponent') continue;
      const [a,b,c,d,x,y] = host.transform ?? [1,0,0,1,0,0];
      if (a !== 1 || b !== 0 || c !== 0 || d !== 1) break;
      parent = id;
      for (const target of child.interaction.targets) matrices.set(target.id,[1,0,0,1,-x,-y]);
      for (const listener of output.listeners) {
        if (listener.target === id && ['pointer-enter','pointer-exit'].includes(listener.event) &&
            !listener.phases.includes('bubble')) listener.phases.push('bubble');
      }
      break;
    }
  }
  for (const target of child.interaction.targets)
    output.targets.push({...target,...(parent && {parent}),order:output.targets.length,transform:matrices.get(target.id)});
  for (const listener of child.interaction.listeners) {
    output.listeners.push({...listener,id:rename(listener.id),actions:listener.actions.map(action=>
      action.kind === 'state-input' ? {...action,machine,input:rename(action.input)} :
        action.kind !== 'data-set' && action.kind !== 'data-trigger' ? action : {...action,binding:rename(action.binding), ...(action.value?.source === 'data-binding' &&
          {value:{...action.value,binding:rename(action.value.binding)}})})});
  }
}

function interactionDocument(listeners, targets) {
  const ordered = [...targets.values()]
    .sort((a, b) => a.order - b.order)
    .map((t, order) => ({ ...t, order }));
  return listeners.length
    ? {
        format: 'haiyue-interaction',
        version: 1,
        dragThreshold: 4,
        extension: 'org.haiyue.interaction@1',
        targets: ordered,
        listeners,
      }
    : undefined;
}
