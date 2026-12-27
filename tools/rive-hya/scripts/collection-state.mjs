import { RIVE_OBJECTS } from '../dist/import/registry.js';

// KeyFrameInterpolator::import also calls ArtboardImporter::addComponent.
const componentTypes = new Set(RIVE_OBJECTS.filter(row=>row.lineage.includes('Component')
  || row.lineage.includes('KeyFrameInterpolator')).map(row=>row.name));
export const collectionComponents=rows=>rows.filter(row=>componentTypes.has(row.visit.sourceName));
export function collectionInterpolator(fields,components) {
  const target=components[fields.interpolatorId], f=target?.fields;
  if (fields.interpolationType===4 && target?.visit.sourceName==='ElasticInterpolator')
    return {kind:'elastic',easing:['in','out','in-out'][f.easingValue??1],amplitude:f.amplitude??1,period:f.period===0 ? .5 : (f.period??1)};
  if (fields.interpolationType===2 && target?.visit.sourceName==='CubicEaseInterpolator')
    return {kind:'cubic-ease',controls:[f.x1??.42,f.y1??0,f.x2??.58,f.y2??1]};
}

// Artboard references use the CoreContext component array. Animation and
// interpolation objects are interleaved with bindings in the serialized file.
export function collectionClip(rows, name) {
  const components = collectionComponents(rows);
  const start = rows.findIndex(row=>row.visit.sourceName==='LinearAnimation' && row.fields.name===name);
  if (start<0) return;
  const curves=[];
  let object, curve;
  const fps=rows[start].fields.fps??60;
  for (const row of rows.slice(start+1)) {
    const type=row.visit.sourceName;
    if (type==='LinearAnimation' || type==='StateMachine') break;
    if (type==='KeyedObject') object=components[row.fields.objectId??0];
    if (type==='KeyedProperty') {
      curve={object,key:row.fields.propertyKey,keys:[]};
      curves.push(curve);
    }
    if (curve && ['KeyFrameId','KeyFrameDouble','KeyFrameColor','KeyFrameUint'].includes(type)) {
      const {value=0,frame=0,interpolationType=0}=row.fields;
      const interpolation=collectionInterpolator(row.fields,components) ?? {kind:interpolationType===0?'hold':'linear'};
      curve.keys.push({time:frame/fps,value,interpolation});
    }
  }
  return {components,curves,seconds:(rows[start].fields.duration??60)/fps};
}

export function warningOverlay(document,clip) {
  const solo=clip.curves.find(curve=>curve.key===296 && curve.keys.length===1);
  const child=solo && clip.components[solo.keys[0].value];
  if (!child || child.fields.parentId!==clip.components.indexOf(solo.object)) return;
  const active=child.visit.neutralObjectId;
  const byId=new Map(document.nodes.map(node=>[node.id,node]));
  const members=new Set([active]);
  const subtree=node=>{
    if (!node) return false;
    if (members.has(node.id)) return true;
    if (!subtree(byId.get(node.parent))) return false;
    members.add(node.id);
    return true;
  };
  const keep=new Set();
  const include=id=>{
    const node=byId.get(id);
    if (!node || keep.has(id)) return;
    keep.add(id);
    include(node.parent);
    include(node.composite?.source);
  };
  for (const node of document.nodes) if (subtree(node) && node.components.length) include(node.id);
  if (!keep.size) return;
  const boardId=clip.components[0]?.visit.sourceName==='Artboard' ? clip.components[0].visit.neutralObjectId : undefined;
  const nodes=document.nodes.filter(n=>keep.has(n.id)).map(n=>({
    id:n.id,parent:n.parent,transform:n.id===boardId && n.transform?.position ? {...n.transform,position:[0,0]} : n.transform,
    components:members.has(n.id)?n.components:[],
    ...(n.composite && {composite:n.composite}),
    ...(n.extensions && {extensions:{
      ...Object.fromEntries(Object.entries(n.extensions).filter(([key])=>
        ['riveFeather','riveDither','rectAntialias','outlineCoverage','compositeCoverage'].includes(key))),
      // Rive dithers each nonempty color submission before RGBA8 compositing.
      // An opaque solid in the extracted warning subtree also fades with its ancestors.
      ...(members.has(n.id) && n.components.some(c=>c.fill?.kind==='solid') && {riveDither:true}),
      ...(members.has(n.id) && n.extensions.fixedStrokeComponents?.length && {
        fixedStrokeComponents:n.extensions.fixedStrokeComponents,strokeSpaceRoot:n.extensions.strokeSpaceRoot,
        compositeCoverage:true
      })
    }})
  }));
  const channels=[],tracks=[];
  for (const node of nodes) {
    const curves=clip.curves.filter(c=>c.object?.visit.neutralObjectId===node.id && c.keys.length);
    for (const [keys,path,family] of [[[13,14],'transform.position','transform'],[[16,17],'transform.scale','transform'],[[18],'opacity','opacity']]) {
      // Mounted artboards inherit their position from the owning list slot.
      // Rive's artboard x/y keys position its editor canvas, not its contents.
      if (path==='transform.position' && node.id===boardId) continue;
      const axes=keys.map(key=>curves.find(c=>c.key===key));
      const source=axes.find(Boolean);
      if (!source) continue;
      if (axes.some(c=>c && JSON.stringify(c.keys.map(k=>[k.time,k.interpolation]))!==JSON.stringify(source.keys.map(k=>[k.time,k.interpolation]))))
        throw Error('Independent warning axes need independent channels');
      const base=path==='opacity' ? node.transform?.opacity??1 : path==='transform.scale' ? node.transform?.scale??[1,1] : node.transform?.position??[0,0];
      const channel=node.id+'-'+path;
      channels.push({id:channel,target:node.id,path,family:family==='opacity'?'paint-path':family,policy:'override',
        valueKind:keys.length===1?'number':'vector',...(keys.length===2 && {valueSize:2}),defaultValue:base});
      tracks.push({id:channel,channel,keys:source.keys.map((key,i)=>({time:key.time,
        value:keys.length===1 ? key.value : axes.map((axis,j)=>axis?axis.keys[i].value:base[j]),
        ...(i+1<source.keys.length && {interpolation:key.interpolation})}))});
    }
  }
  return {nodes,channels,tracks,duration:clip.seconds};
}

export function mountWarning(overlay,row,parent,state,machine,data,place,property) {
  const id=row.item+'-warning';
  const host={id,parent,components:[],...(overlay.tracks.length && {extensions:{sourceLayerTiming:{machine:machine.id,layers:[id]}}})};
  place(host);
  const name=key=>id+'::'+key;
  for (const node of overlay.nodes) place({...node,id:name(node.id),parent:node.parent?name(node.parent):id,
    ...(node.extensions?.strokeSpaceRoot && {extensions:{...node.extensions,strokeSpaceRoot:name(node.extensions.strokeSpaceRoot)}}),
    ...(node.composite && {composite:{...node.composite,source:name(node.composite.source)}})});
  const source={mode:'explicit',instance:row.item,path:[property]};
  data.bindings.push({id:id+'-visible',direction:'read',source,target:id,targetPath:['visibility']});
  if (!overlay.tracks.length) return;
  for (const c of overlay.channels) state.channels.push({...c,id:name(c.id),target:name(c.target)});
  const off=id+'-off',on=id+'-on';
  state.clips.push({id:off,duration:0,tracks:[]},{id:on,duration:overlay.duration,
    tracks:overlay.tracks.map(t=>({...t,id:name(t.id),channel:name(t.channel)}))});
  machine.inputs.push({id,type:'boolean',defaultValue:false});
  data.bindings.push({id:id+'-input',direction:'read',source,target:machine.id+'/'+id,targetPath:['value']});
  machine.layers.push({id,order:machine.layers.length,states:[off,on].map(clip=>({id:clip,motion:{kind:'clip',clip,playback:'one-shot'}})),
    transitions:[{id:off+'-entry',from:'@entry',to:off,conditionGroups:[],duration:0},
      ...[[false,on,off],[true,off,on]].map(([value,from,to])=>({id:to+'-enter',from,to,duration:0,
        conditionGroups:[[{kind:'input',input:id,comparator:'equal',value}]]}))]});
}
