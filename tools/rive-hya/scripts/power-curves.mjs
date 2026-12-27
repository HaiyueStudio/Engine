import {RIVE_OBJECTS} from '../dist/import/registry.js';
import {converterRecords, isFileAsset} from './live-conditions.mjs';
import {riveBindingPath} from './bound-properties.mjs';

const keyFrames = new Set(RIVE_OBJECTS.filter(o=>o.lineage.includes('KeyFrameInterpolator')).map(o=>o.name));
const id = row => row.visit.neutralObjectId;
const type = row => row?.visit.sourceName;

// File converter ids and local CoreContext ids are independent namespaces.
export function preparePowerCurves(records, programs, hierarchy) {
  if (![...programs.values()].some(p=>p.kind==='power-expression')) return;
  const assets = records.filter(r=>isFileAsset(type(r)));
  const file = [], byId = new Map();
  let inBoard = false;
  for (const row of records) {
    if (type(row)==='Artboard') inBoard = true;
    if (!inBoard && keyFrames.has(type(row))) file.push(row);
    if (type(row)!=='ScriptedInterpolator') continue;
    const index = row.fields.scriptAssetId ?? 0, program = programs.get(index);
    if (program?.kind!=='power-expression') continue;
    let power = program.power, input;
    const parameter = records[row.index+1];
    if (type(parameter)?.startsWith('ScriptInput')) {
      if (power!=='power' || type(parameter)!=='ScriptInputNumber' || parameter.fields.name!=='power') continue;
      power = parameter.fields.propertyValue ?? 0;
      const next = records[row.index+2];
      if (type(next)==='DataBindContext') {
        if (next.fields.flags || next.fields.propertyKey!==243 || next.fields.converterId!==undefined) continue;
        input = next;
      }
      if (type(records[row.index+(input?3:2)])?.startsWith('ScriptInput')) continue;
    }
    if (power==='power') power=1;
    if (!input && !(power>0)) continue;
    byId.set(id(row), {row,asset:assets[index],power,input,transitions:new Set()});
  }
  const slots = new Map();
  for (const e of hierarchy.entries) {
    if (e.instanceDepth!==0) continue;
    slots.set(e.componentIndex,e);
    if (byId.has(e.sourceObjectId)) e.powerExpression=byId.get(e.sourceObjectId);
  }
  const board = slots.get(0), style = slots.get(board?.fields.styleId)?.fields;
  const converters=converterRecords(records);
  if (board && converters.some(r=>type(r)==='DataConverterInterpolator' && r.fields.interpolationType===5 &&
    file[r.fields.interpolatorId] && byId.has(id(file[r.fields.interpolatorId])))) board.converterClock=true;
  const curve = slots.get(style?.interpolatorId)?.powerExpression;
  // A uniformly inherited resize can be evaluated once at the root, before
  // solving the entire flex tree (including the nested artboard).
  if (curve && !curve.input && style.animationStyleType===2 && style.interpolationType===4 &&
      style.interpolationTime>0 && hierarchy.entries.every(e=>e.sourceName!=='LayoutComponentStyle' ||
        e.fields===style || e.fields.animationStyleType===1)) {
    board.keyedLayoutSize=true;
    board.resizeCurve={curve,duration:style.interpolationTime};
  }
  return {file,byId,board};
}

export function lowerPowerBindings(records,hierarchy,slots,source,mapped) {
  const {file,byId}=hierarchy.powerCurves;
  const converters=converterRecords(records), context=hierarchy.viewModels.contextForArtboard(hierarchy.artboardObjectId);
  if (!context) return;
  const doc=source.document, model=doc.models[0], component=hierarchy.artboardObjectId;
  const property = row => {
    const path=riveBindingPath(row.fields.sourcePathIds);
    if (path.length!==2 || path[0]!==context.modelId) return;
    const name=context.propertyNames[path[1]];
    return model.properties.find(p=>p.kind==='number' && p.id===name)?.id;
  };
  const nodes=new Map([...slots.values()].map(n=>[n.sourceObjectId,n]));
  const instances=hierarchy.viewModels.instancesForModel(context.modelId);
  // A partially projected nested model must not be advertised as a complete
  // replacement for an authored instance. Limit the scalar expansion too.
  if (instances.length>1 && (model.properties.some(p=>p.kind!=='number') ||
      model.properties.length!==context.properties.length || instances.length*model.properties.length>100000)) return;
  const plans=new Map();
  for (const r of records) {
    if (type(r)!=='DataBindContext' || r.fields.flags || ![13,14].includes(r.fields.propertyKey)) continue;
    const owner=records[r.index-1],node=owner && nodes.get(id(owner));
    if (!node?.transformTarget || node.nodeEligible===false) continue;
    const converter=converters[r.fields.converterId], f=converter?.fields;
    if (f?.interpolationType!==5 || !file[f.interpolatorId]) continue;
    const curve=byId.get(id(file[f.interpolatorId]));
    if (!curve || !property(r) || (curve.input && !property(curve.input))) continue;
    let operation;
    if (type(converter)==='DataConverterInterpolator' && (f.duration??1)>=0)
      operation={duration:f.duration??1};
    if (type(converter)==='DataConverterRangeMapper' && !f.flags && (f.maxInput??1)>(f.minInput??1))
      operation={range:[f.minInput??1,f.maxInput??1,f.minOutput??1,f.maxOutput??1]};
    if (!operation) continue;
    // Never overwrite another writer of the same vector.
    plans.set(node,plans.has(node)?null:{r,converter,curve,operation});
  }
  for (const [node,plan] of plans) {
    if (!plan) continue;
    const {r,converter,curve,operation}=plan;
    if (!doc.components.some(c=>c.id===component)) {
      doc.components.push({id:component,stateful:true,model:model.id,exposedProperties:model.properties.map(p=>p.id)});
      const names=new Set(doc.instances.map(v=>v.id));
      for (const {viewModelInstanceId:i} of instances.slice(1)) {
        const other=hierarchy.viewModels.contextForModel(context.modelId,i);
        let name=other.instanceName || model.id+'-'+i;
        if (names.has(name)) name+='-'+i;
        while (names.has(name)) name+='-';
        names.add(name);
        const values=Object.fromEntries(model.properties.map(p=>[p.id,other.values[p.id]??0]));
        doc.instances.push({id:name,model:model.id,scope:'local',values});
      }
    }
    const bind=(row,slot)=>{
      const binding=slot==='value'?id(r):id(r)+'-power';
      doc.bindings.push({id:binding,direction:'read',source:{mode:'auto',model:model.id,path:[property(row)]},
        target:node.objectId,targetPath:['powerCurve',slot]});
      mapped.add(id(row));
      return binding;
    };
    node.powerCurve={...operation,component,axis:r.fields.propertyKey-13,binding:bind(r,'value'),
      ...(curve.input?{parameter:bind(curve.input,'power')}:{power:curve.power})};
    curve.used=true;
    mapped.add(id(converter));
  }
}

export function lowerResize(board,doc) {
  const {curve,duration}=board.resizeCurve;
  doc??={format:'haiyue-data-binding',version:1,extension:'org.haiyue.data-binding@1',
    enums:[],models:[],instances:[],bindings:[],propertyGroups:[],components:[],converters:[]};
  const target=board.objectId, instance=target+'-size', properties=[], values={};
  board.powerCurve={duration,power:curve.power,resize:true};
  for (const axis of ['width','height']) {
    const binding=instance+'-'+axis;
    properties.push({id:axis,kind:'number',defaultValue:board.fields[axis]});
    values[axis]=board.fields[axis];
    doc.bindings.push({id:binding,direction:'read',source:{mode:'explicit',instance,path:[axis]},
      target,targetPath:['powerCurve',axis]});
  }
  doc.models.push({id:instance,defaultInstance:instance,properties});
  doc.instances.push({id:instance,model:instance,scope:'default',values});
  curve.used=true;
  return doc;
}
