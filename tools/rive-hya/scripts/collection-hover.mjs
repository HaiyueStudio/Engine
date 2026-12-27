import {collectionClip} from './collection-state.mjs';

// A rounded PointsPath can start on any of its four sides. Rephase only
// circular tangent cubics; arbitrary four-sided Beziers keep their own coverage.
export function roundedStrokePath(component) {
  if (component.morph || component.stroke?.dash || component.modifiers?.length) return;
  if (component.commands==='MLLLZ') {
    const [x,y,r,t,u,b,l,v]=component.values;
    if (component.values.length===8 && r>x && b>y && t===y && u===r && l===x && v===b) return component;
  }
  if (!['MCLCLCLCLZ','MLCLCLCLCZ'].includes(component.commands)) return;
  const values=component.values;
  let offset=2, start=values.slice(0,2);
  const edges=[];
  for (const op of component.commands.slice(1,-1)) {
    const points=values.slice(offset,offset+(op==='C'?6:2));
    edges.push({op,start,points});
    offset+=points.length;
    start=points.slice(-2);
  }
  if (offset!==values.length || Math.hypot(start[0]-values[0],start[1]-values[1])>1e-6) return;
  const top=edges.findIndex(({op,start:[x,y],points:[u,v]})=>op==='L' && u>x && Math.abs(y-v)<1e-6);
  if (top<0) return;
  const ordered=[...edges.slice(top),...edges.slice(0,top)];
  const directions=[[1,0],[0,1],[-1,0],[0,-1]], k=4*(Math.SQRT2-1)/3;
  for (const [i,[dx,dy]] of directions.entries()) {
    const [nx,ny]=directions[(i+1)%4];
    const {start:[x,y],points:[u,v]}=ordered[2*i];
    if ((u-x)*dx+(v-y)*dy<=0 || Math.abs((u-x)*dy-(v-y)*dx)>1e-6) return;
    const [cx,cy,ex,ey,endX,endY]=ordered[2*i+1].points;
    const radius=(endX-u)*dx+(endY-v)*dy;
    const close=(a,b)=>Math.abs(a-b)<=1e-6*Math.max(1,radius);
    if (!(radius>0) || !close((endX-u)*nx+(endY-v)*ny,radius) ||
        !close(cx,u+k*radius*dx) || !close(cy,v+k*radius*dy) ||
        !close(ex,endX-k*radius*nx) || !close(ey,endY-k*radius*ny)) return;
  }
  return {...component,commands:'MLCLCLCLCZ',values:[...ordered[0].start,...ordered.flatMap(e=>e.points)]};
}

// Collect only the animated stroke components. A slot can have many other
// paints on the same layout node, including its plate and inner feather.
export async function hoverPaints(controls, property, template, board, basePose) {
  const edges=controls.edges.filter(p=>p.cb.property===property && p.cb.type==='boolean');
  const on=edges.find(p=>p.cb.value), off=edges.find(p=>!p.cb.value);
  if (!on || !off || on.layer!==off.layer || edges.length!==2) return;
  const clips=[off,on].map(p=>collectionClip(controls.rows,p.clip));
  if (clips.some(c=>!c)) return;
  const widths=new Map();
  for (const curve of clips.flatMap(c=>c.curves)) if (curve.key===47 && curve.keys.length)
    widths.set(curve.object.visit.neutralObjectId,Math.max(widths.get(curve.object.visit.neutralObjectId)??0,...curve.keys.map(k=>k.value)));
  if (!widths.size || [...widths.values()].some(w=>w<=0)) return;
  const doc=await template(board,[...basePose,{clipIndex:on.index}],{sampleStrokes:widths});
  const originals=new Map(doc.nodes.map(n=>[n.id,n])), kept=new Map(), channels=new Map();
  const take=id=>{
    if (kept.has(id)) return kept.get(id);
    const original=originals.get(id);
    if (!original) throw Error('Missing hover paint ancestor '+id);
    const node={id,parent:original.parent,transform:original.transform,components:[]};
    const extensions=Object.fromEntries(Object.entries(original.extensions??{}).filter(([name])=>
      ['riveFeather','riveDither','rectAntialias','outlineCoverage','compositeCoverage'].includes(name)));
    if (Object.keys(extensions).length) node.extensions=extensions;
    if (node.parent) take(node.parent);
    if (original.composite) {
      const mask=take(original.composite.source);
      mask.components=originals.get(mask.id).components;
      node.composite=original.composite;
    }
    kept.set(id,node);
    return node;
  };
  const paints=new Map();
  const ordered=[...widths.keys()].map(id=>({id,paint:doc.paintTargets.get(id)}));
  if (ordered.some(({paint})=>paint?.kind!=='stroke')) return;
  // Tracks can address the front stroke first. Component order is the
  // authored paint stack and must survive extraction into the live overlay.
  ordered.sort((a,b)=>a.paint.index-b.paint.index);
  for (const {id,paint} of ordered) {
    const node=take(paint.owner.objectId);
    const component=originals.get(node.id).components[paint.index];
    if (!component?.stroke) return;
    // The static template may fold an isometric fixed pen into the path.
    // Its extracted live paint still belongs to the source artboard.
    const sourceStroke=clips[1].components.find(o=>o.visit.neutralObjectId===id);
    const fixed=sourceStroke?.fields.transformAffectsStroke===false;
    const liveComponent=fixed && !component.stroke.transformMode
      ? {...component,stroke:{...component.stroke,transformMode:'fixed'}} : component;
    const index=node.components.push(liveComponent)-1;
    (node.extensions??={}).sourcePaintIds??=[];
    node.extensions.sourcePaintIds.push(id);
    const original=originals.get(node.id).extensions;
    if (fixed || original?.fixedStrokeComponents?.includes(paint.index)) {
      node.extensions.strokeSpaceRoot=original?.strokeSpaceRoot ?? doc.nodes.find(n=>!n.parent).id;
      (node.extensions.fixedStrokeComponents??=[]).push(index);
    }
    paints.set(id,{target:node.id,index,component});
    if (paint.color) paints.set(paint.color,paints.get(id));
  }
  const components=clips[1].components;
  for (const node of kept.values()) {
    if (!node.extensions?.outlineCoverage || !node.extensions.sourcePaintIds) continue;
    const shape=components.findIndex(o=>o.visit.neutralObjectId===node.id);
    const rectangle=shape>=0 && components.some(o=>o.visit.sourceName==='Rectangle' &&
      o.fields.parentId===shape && !o.fields.rotation);
    const canonical=node.components.map(c=>rectangle && ['MLLLZ','MLCLCLCLCZ'].includes(c.commands)?c:roundedStrokePath(c));
    const featheredRect=canonical.every(Boolean) && node.components.some(c=>c.feather?.space==='local' && !c.feather.inner);
    if (featheredRect) node.components=canonical;
    node.extensions.compositeCoverage=featheredRect?'rounded-stroke':true;
  }
  const tracks=clips.map(clip=>clip.curves.flatMap(curve=>{
    if (!curve.keys.length || ![37,47].includes(curve.key)) return [];
    const paint=paints.get(curve.object.visit.neutralObjectId);
    if(!paint) return [];
    const width=curve.key===47, field=width?'width':'color';
    const path='components.'+paint.index+'.paint.stroke.'+field;
    const id=paint.target+'-'+path;
    channels.set(id,{id,target:paint.target,path,family:'paint-path',policy:'override',valueKind:width?'number':'color',
      ...(!width && {valueSize:4}),defaultValue:width?0:paint.component.stroke.color});
    return [{id,channel:id,keys:curve.keys.map(({time,value,interpolation},i)=>({time,value,
      ...(i+1<curve.keys.length && {interpolation})}))}];
  }));
  return {widths,edges:[off,on],nodes:doc.nodes.filter(n=>kept.has(n.id)).map(n=>kept.get(n.id)),channels:[...channels.values()],
    states:clips.map((c,i)=>({duration:c.seconds,tracks:tracks[i]}))};
}

export function mountHover(plan,row,parent,state,machine,data,place,emptySource) {
  const id=row.item+'-hover-paint',name=key=>id+'::'+key;
  const root=plan.nodes.find(n=>!n.parent);
  for (const n of plan.nodes) place({...n,id:name(n.id),parent:n.parent?name(n.parent):parent,
    ...(n.extensions || n===root ? {extensions:{...n.extensions,
      ...(n===root && {sourceLayerTiming:{machine:machine.id,layers:[id]}}),
      ...(n.extensions?.strokeSpaceRoot && {strokeSpaceRoot:name(n.extensions.strokeSpaceRoot)}),
      ...(plan.baseStripped && n.extensions?.sourcePaintIds && {paintRemovedFrom:row.item+'::'+n.id})}} : {}),
    ...(n.composite && {composite:{...n.composite,source:name(n.composite.source)}})});
  const clips=plan.states.map((s,i)=>({id:id+'-'+i,duration:s.duration,
    tracks:s.tracks.map(t=>({...t,id:name(t.id),channel:name(t.channel)}))}));
  state.clips.push(...clips);
  // When a drop hides the Add marker, its animated paint belongs to the same
  // hidden branch. The surrounding hover rim remains independent.
  if (emptySource) for (const n of plan.nodes) {
    if (plan.emptyMembers.has(n.id) && !plan.emptyMembers.has(n.parent))
      data.bindings.push({id:name(n.id)+'-empty',direction:'read',source:emptySource,target:name(n.id),targetPath:['visibility']});
  }
  state.channels.push(...plan.channels.map(c=>({...c,id:name(c.id),target:name(c.target)})));
  const property=plan.edges[0].cb.property;
  machine.inputs.push({id,type:'boolean',defaultValue:false});
  data.bindings.push({id,direction:'read',source:{mode:'explicit',instance:row.item,path:[property]},target:machine.id+'/'+id,targetPath:['value']});
  machine.layers.push({id,order:machine.layers.length,states:clips.map(c=>({id:c.id,motion:{kind:'clip',clip:c.id,playback:'one-shot'}})),
    transitions:[{id:id+'-entry',from:'@entry',to:clips[0].id,duration:0,conditionGroups:[]},...plan.edges.map((edge,i)=>({
      id:clips[i].id+'-enter',from:clips[1-i].id,to:clips[i].id,duration:edge.duration,
      ...(edge.interpolation && {interpolation:edge.interpolation}),
      conditionGroups:[[{kind:'input',input:id,comparator:'equal',value:edge.cb.value}]]}))]});
}
