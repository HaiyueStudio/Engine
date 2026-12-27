import test from 'node:test';
import {collectionClip,mountWarning,warningOverlay} from '../scripts/collection-state.mjs';
import {hoverPaints,mountHover,roundedStrokePath} from '../scripts/collection-hover.mjs';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {posix} from 'node:path';
import ts from 'typescript';
import {classifyRgba} from '../scripts/p2/fidelity.mjs';
import {itemVisual,slotVisuals,shapeCounter,shapeCountRange,lowerCollections} from '../scripts/collection-programs.mjs';

test('rounded PointsPath coverage rephases the original cubics and rejects noncircular curves',()=>{
  const k=4*(Math.SQRT2-1)/3;
  const input={commands:'MCLCLCLCLZ',values:[3,2,3,2+k,2+k,3,2,3,1,3,1-k,3,0,2+k,0,2,
    0,1,0,1-k,1-k,0,1,0,2,0,2+k,0,3,1-k,3,1,3,2]};
  const canonical=roundedStrokePath(input);
  assert.equal(canonical.commands,'MLCLCLCLCZ');
  assert.deepEqual(canonical.values.slice(0,4),[1,0,2,0]);
  assert.deepEqual(roundedStrokePath(canonical),canonical);
  const warped=structuredClone(input);
  warped.values[3]-=.1;
  assert.equal(roundedStrokePath(warped),undefined);
  assert.equal(roundedStrokePath({...input,stroke:{dash:[2,3]}}),undefined);
});

test('dynamic count plans share outlines and retain shaped cluster positions for each value',()=>{
  const base={text:'0',key:1},node={id:'count',extensions:{shapedTextV1:[base]}};
  const face={plan:text=>({text,paths:[...text].map(c=>[['M',+c,0]]),
    positions:[...text].map((_,i)=>[i,100+i,0,0,i])})};
  shapeCountRange(node,12,new Map([['count',new Map([[1,face]])]]));
  assert.equal(base.countForms.paths.length,10);
  assert.equal(base.countForms.strings.length,12);
  const form=base.countForms.strings.find(f=>f.text==='11');
  assert.deepEqual(form.positions.map(p=>[p[0],p[1],p[4]]),[[0,100,0],[0,101,1]]);
});

test('counter plans use the bound digits and the original run style without replacing other runs',()=>{
  const run={key:3,resource:'digits',weight:700,text:'0'};
  const n={id:'label',components:[{fontSize:12,styleRuns:[{},{},{fontSize:16,tracking:1}]}],
    extensions:{shapedTextV1:[{key:1,text:'0'},{key:2,text:'/'},run]}};
  const font={plan:text=>({text,positions:[[0,1,0,0,0],[1,1,0,0,1]]}),
    advance:(text,size,spacing)=>text.length*size+spacing};
  const fonts=new Map([['label',new Map([[3,font]])]]);
  assert.equal(shapeCounter(n,3,16,fonts),33);
  assert.deepEqual(n.extensions.shapedTextV1.map(r=>r.text),['0','/','16']);
  assert.equal(run.resource,'digits');
  assert.equal(run.weight,700);
  for(const v of [null,-1,NaN,1.2])assert.equal(shapeCounter(n,3,v,fonts),undefined);
  assert.equal(shapeCounter(n,3,123,undefined),undefined);
  assert.equal(run.text,'16');
});

test('collection keys resolve interpolator IDs in the same component table as their targets', () => {
  const row=(sourceName,fields={})=>({visit:{sourceName},fields});
  const rows=[row('Artboard'),row('CubicEaseInterpolator',{x1:.2,y1:.65}),row('Node'),row('ElasticInterpolator'),
    row('LinearAnimation',{name:'select'}),row('KeyedObject',{objectId:2}),row('KeyedProperty',{propertyKey:16}),
    row('KeyFrameDouble',{interpolationType:2,interpolatorId:1}),
    row('KeyFrameDouble',{frame:5,interpolationType:4,interpolatorId:3}),row('KeyFrameDouble',{frame:20,value:1})];
  const [curve]=collectionClip(rows,'select').curves;
  assert.equal(curve.object,rows[2]);
  assert.deepEqual(curve.keys[0].interpolation,{kind:'cubic-ease',controls:[.2,.65,.58,1]});
  assert.deepEqual(curve.keys[1].interpolation,{kind:'elastic',easing:'out',amplitude:1,period:1});
});

test('mounted warnings discard artboard editor offsets and keep descendant position keys', () => {
  const objects=['Artboard','Solo','Node','Shape'].map((sourceName,i)=>({
    visit:{sourceName,neutralObjectId:String(i)}, fields:{parentId:Math.max(0,i-1)}
  }));
  const curve=(i,key,value)=>({object:objects[i],key,keys:[{time:0,value}]});
  const clip={components:objects,seconds:1,curves:[curve(1,296,2),curve(0,13,242),curve(0,14,39),curve(2,13,8)]};
  const doc={nodes:objects.map((o,i)=>({id:String(i),parent:i?String(i-1):undefined,components:i===3?[{}]:[]}))};
  doc.nodes[0].transform={position:[242,39],scale:[1,1]};
  doc.nodes[3].extensions={outlineCoverage:true,fixedStrokeComponents:[0],strokeSpaceRoot:'0'};
  const overlay=warningOverlay(doc,clip);
  assert.deepEqual(overlay.nodes[0].transform,{position:[0,0],scale:[1,1]});
  assert.deepEqual(overlay.channels.map(c=>[c.target,c.path]),[['2','transform.position']]);
  assert.deepEqual(overlay.tracks[0].keys[0].value,[8,0]);
  const mounted=[],machine={id:'menu',inputs:[],layers:[]};
  mountWarning(overlay,{item:'row'},'slot',{channels:[],clips:[]},machine,{bindings:[]},n=>mounted.push(n),'warn');
  assert.deepEqual(mounted[0].extensions.sourceLayerTiming,{machine:'menu',layers:[machine.layers[0].id]});
  assert.deepEqual(mounted.find(n=>n.id==='row-warning::3').extensions,{
    outlineCoverage:true,fixedStrokeComponents:[0],strokeSpaceRoot:'row-warning::0',compositeCoverage:true
  });
  doc.nodes[3].components=[{fill:{kind:'solid',color:[1,1,1,1]}}];
  const painted=warningOverlay(doc,clip).nodes;
  assert.equal(painted.find(n=>n.id==='3').extensions.riveDither,true);
  assert.equal(painted.find(n=>n.id==='2').extensions?.riveDither,undefined);
});

test('hover overlays retain paint order, local channel indices and the mounted pen space',async()=>{
  const row=(sourceName,id,fields={})=>({visit:{sourceName,neutralObjectId:id},fields});
  const rows=[row('Artboard','board'),row('Shape','shape'),row('Stroke','glow'),row('Stroke','rim')];
  const edges=['off','on'].map((clip,index)=>{
    rows.push(row('LinearAnimation',clip,{name:clip}));
    for(const objectId of [3,2]) rows.push(row('KeyedObject','',{objectId}),row('KeyedProperty','',{propertyKey:47}),
      row('KeyFrameDouble','',{value:index?4:0}));
    return {layer:'hover',clip,index,cb:{property:'hover',type:'boolean',value:!!index},duration:index?0:.5,
      ...(!index && {interpolation:{kind:'cubic-ease',controls:[.2,.4,.7,1]}})};
  });
  const owner={objectId:'shape'};
  const doc={nodes:[{id:'board',components:[]},{id:'shape',parent:'board',
    extensions:{outlineCoverage:true,fixedStrokeComponents:[1,2],strokeSpaceRoot:'board'},
    components:[{},...['glow','rim'].map(id=>({id,stroke:{width:4,color:[0,1,0,1]}}))]}],
    paintTargets:new Map(['glow','rim'].map((key,i)=>[key,{kind:'stroke',index:i+1,owner}]))};
  const plan=await hoverPaints({rows,edges},'hover',()=>doc,'board',[]);
  const state={channels:[],clips:[]},mounted=[],data={bindings:[]};
  plan.emptyMembers=new Set(['shape']);
  const empty={mode:'explicit',instance:'row',path:['add']};
  const machine={id:'machine',inputs:[],layers:[]};
  mountHover(plan,{item:'row'},'root',state,machine,data,n=>mounted.push(n),empty);
  assert.deepEqual(machine.layers[0].transitions[1].interpolation,edges[0].interpolation);
  assert.equal(machine.layers[0].transitions[2].interpolation,undefined);
  const shape=mounted.find(n=>n.id==='row-hover-paint::shape');
  assert.deepEqual(shape.components.map(c=>c.id),['glow','rim']);
  assert.deepEqual(shape.extensions.sourcePaintIds,['glow','rim']);
  assert.deepEqual(shape.extensions.fixedStrokeComponents,[0,1]);
  assert.deepEqual(data.bindings.filter(b=>b.targetPath[0]==='visibility').map(b=>[b.target,b.source]),[[shape.id,empty]]);
  assert.equal(shape.extensions.strokeSpaceRoot,'row-hover-paint::board');
  assert.deepEqual(state.clips[1].tracks.map(t=>t.channel.match(/components\.(\d+)/)[1]),['1','0']);
});

test('item templates replace the nested pose once and keep its placement under the grid clip', () => {
  const vector={type:'org.haiyue.vector-shape@1',commands:'MLLLZ'};
  const item={nodes:[
    {id:'cell',components:[vector,{type:'text2d'}]},
    {id:'slot',parent:'cell',transform:{position:[4,77]},components:[]},
    {id:'slot::default',parent:'slot',components:[vector]},
  ]};
  const pose={nodes:[
    {id:'solo',components:[],transform:{position:[8,8],scale:[0.5,0.5]}},
    {id:'glyph',parent:'solo',components:[vector]},
  ]};
  const grid=itemVisual(item,'slot',pose,true);
  assert.deepEqual(grid.map(n=>n.id),['cell','slot','solo','glyph']);
  assert.equal(grid[0].components.length,1);
  assert.deepEqual(grid[1].transform.position,[4,77]);
  assert.equal(grid[2].parent,'slot');
  assert.deepEqual(grid[2].transform,pose.nodes[0].transform);
  for (const i of [0,3]) assert.equal(grid[i].extensions.compositeCoverage,true);
  assert.equal(itemVisual(item,'slot',pose,false)[3].extensions?.compositeCoverage,undefined);
  const cover={id:'cover',parent:'cell',components:[vector]};
  const under={id:'under',parent:'cell',components:[vector]};
  const ordered={nodes:[...item.nodes.slice(0,2),under,item.nodes[2],cover]};
  assert.deepEqual(itemVisual(ordered,'slot',pose,false).map(n=>n.id),['cell','slot','under','solo','glyph','cover']);
  assert.throws(()=>itemVisual(item,'slot',{nodes:[]},true), /CategoryIcon/);
  const mask={id:'cell::rive-layout-clip-mask',parent:'cell',components:[vector]};
  const composite={kind:'mask',source:mask.id,operation:'intersect',mode:'alpha'};
  const label={id:'count',parent:'cell',components:[{type:'text2d'}],composite};
  const masked={nodes:[...item.nodes,mask,label]};
  assert.deepEqual(itemVisual(masked,'slot',pose,true),grid);
  masked.nodes[1]={...masked.nodes[1],composite};
  const retained=itemVisual(masked,'slot',pose,true);
  assert.equal(retained.find(n=>n.id==='slot').composite.source,mask.id);
  assert.equal(retained.filter(n=>n.id===mask.id).length,1);
});

test('slot gradient and inner glow share edge coverage, preserving paint order and source opacity', () => {
  const layers=[{fill:{kind:'solid'}},{fill:{kind:'solid'},feather:{inner:true}},
    {fill:{kind:'linear-gradient',opacity:0.1}}];
  const pose = opacity => ({nodes:[
    {id:'finish',components:layers,extensions:{outlineCoverage:true,riveFeather:true,riveDither:true}},
    {id:'mark',transform:{opacity},components:[{commands:'MLML',stroke:{width:12}}],extensions:{outlineCoverage:true}},
    {id:'plain',components:[layers[2]],extensions:{outlineCoverage:true}},
  ]});
  const off=pose(0), {base,empty}=slotVisuals(off,pose(1));
  assert.deepEqual(base[0].components,layers);
  assert.equal(base[0].extensions.compositeCoverage,true);
  assert.equal(base[0].extensions.riveDither,true);
  assert.equal(base[1].extensions.compositeCoverage,undefined);
  assert.equal(empty[0].extensions.compositeCoverage,true);
  assert.equal(off.nodes[0].extensions.compositeCoverage,undefined);
});

test('slot markers retain authored strokes and ancestors without repeating the background or item list', () => {
  const pose = opacity => ({nodes:[
    {id:'stroke',parent:'toggle',components:[{commands:'MLML',stroke:{width:12}}]},
    {id:'tile',transform:{position:[47.5,47.5]},components:[{commands:'MLLLZ'}]},
    {id:'toggle',parent:'tile',transform:{scale:[0.7,0.7],opacity},components:[]},
    {id:'unrelated',parent:'tile',transform:{opacity:0},components:[{commands:'MZ'}]},
    {id:'tile::list-1',parent:'tile',components:[{commands:'MZ'}]},
  ]});
  const {base,empty} = slotVisuals(pose(0),pose(1));
  assert.deepEqual(base.map(n=>n.id),['tile','unrelated']);
  assert.deepEqual(empty.map(n=>n.id),['stroke','tile','toggle']);
  assert.equal(empty[0].components[0].stroke.width,12);
  assert.deepEqual(empty[1].components,[]);
  assert.deepEqual(empty[1].transform.position,[47.5,47.5]);
  assert.equal(empty[2].transform.opacity,1);
  assert.throws(()=>slotVisuals(pose(0),pose(0)), /Add pose/);
});

// Load the same transaction implementation as the candidate, without a browser or .riv SDK.
async function moduleUrl(file,imports={}) {
  const root=fileURLToPath(new URL('../../../',import.meta.url));
  const path=posix.normalize('extensions/src/animation/'+file);
  const source=await readFile(new URL('../../../'+path,import.meta.url),'utf8').catch(error=>{
    if(error.code!=='ENOENT')throw error;
    // A sparse conversion checkout may omit unchanged runtime dependencies.
    return execFileSync('git',['-c','safe.directory='+root.replaceAll('\\','/').replace(/\/$/,''),'show','HEAD:'+path],{cwd:root,encoding:'utf8'});
  });
  let code=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
  if(imports===null){
    // A data URL has no package resolution base. Load the real text metrics
    // dependency with the same animation-spec installation as the converter.
    imports=file==='AnimationTextRasterizer.ts'
      ? {'@haiyue/animation-spec':import.meta.resolve('@haiyue/animation-spec')} : {};
    for(const [,key] of code.matchAll(/from ['"](\.\/[^'"]+\.js)['"]/g)){
      imports[key]=await moduleUrl(posix.join(posix.dirname(file),key.replace(/\.js$/,'.ts')),null);
    }
  }
  for(const [key,url] of Object.entries(imports)) code=code.replace(key,url);
  return 'data:text/javascript;base64,'+Buffer.from(code).toString('base64');
}
const frame=await moduleUrl('production/FrameTransaction.ts',{'../text/PlainTextData.js':await moduleUrl('text/PlainTextData.ts')});
const textRasterizer=await moduleUrl('AnimationTextRasterizer.ts',null);
test('resolved Rive grid cells may overlap while public layout continues to reject conflicting placement',async()=>{
  const {createLayoutSession,createPlacedGridSession}=await import(await moduleUrl('../layout/session.ts',null));
  const grid={id:'grid',contentVersion:0,style:{display:'grid',columns:[30],rows:[20]},
    children:['lower','upper'].map(id=>({id,contentVersion:0,style:{placement:{column:0,row:0}}}))};
  const limits={width:{mode:'exact',value:30},height:{mode:'exact',value:20}};
  const measure=()=>({width:0,height:0,minWidth:0,minHeight:0});
  const normal=createLayoutSession(),imported=createPlacedGridSession();
  try {
    assert.throws(()=>normal.update(grid,limits,measure),/Overlapping/);
    const {rects}=imported.update(grid,limits,measure);
    assert.deepEqual(rects.get('upper'),{x:0,y:0,width:30,height:20});
    assert.deepEqual(rects.get('lower'),rects.get('upper'));
    grid.children[1].style.placement.column=1;
    assert.throws(()=>imported.update(grid,limits,measure),/cell/);
  } finally { normal.dispose(); imported.dispose(); }
});
const {DataBindingRuntime}=await import(await moduleUrl('interaction/DataBindingRuntime.ts',{
  '../FormulaProtocol.js':await moduleUrl('FormulaProtocol.ts'),
  './DataResourceOwner.js':await moduleUrl('interaction/DataResourceOwner.ts')}));

test('a failed or superseded replacement retains the committed lease and releases late acquisitions once',async()=>{
  const {DataResourceOwner}=await import(await moduleUrl('interaction/DataResourceOwner.ts'));
  const requests=new Map(),released=[];
  const owner=new DataResourceOwner({acquire(_kind,id,signal){
    const pending=Promise.withResolvers();
    requests.set(id,{...pending,signal});
    return pending.promise;
  }});
  const finish=id=>requests.get(id).resolve({value:id,release(){released.push(id);}});
  const first=owner.replace('slot','artboard','a');
  finish('a');
  await first;
  const late=owner.replace('slot','artboard','b');
  const failed=owner.replace('slot','artboard','c');
  assert.equal(requests.get('b').signal.aborted,true);
  requests.get('c').reject(Error('bad digest'));
  await assert.rejects(failed,/bad digest/);
  finish('b');
  await assert.rejects(late,/retired|superseded/);
  assert.equal(owner.value('slot'),'a');
  assert.deepEqual(released,['b']);
  const next=owner.replace('slot','artboard','d');
  finish('d');
  assert.equal(await next,'d');
  owner.dispose();
  owner.dispose();
  assert.deepEqual(released,['b','a','d']);
  assert.equal(owner.stats.handles,0);
});
test('typed row factories reset recycled fields, preserve sibling edits across replacement, and roll back failed writes',()=>{
  const models=[{id:'root',properties:[{id:'rows',kind:'list',item:{kind:'model',model:'wrapper'}}]},
    {id:'wrapper',properties:['A','B'].map(id=>({id,kind:'model',model:'item',nullable:true}))},
    {id:'item',properties:[{id:'n',kind:'number',defaultValue:0}]}];
  const instances=[{id:'root',model:'root',scope:'default',values:{rows:[]}}];
  for(const [index,t] of ['A','B','A','B'].entries()) instances.push({id:'w'+index,model:'wrapper',scope:'local',values:{[t]:'i'+index}},
    {id:'i'+index,model:'item',scope:'local',values:{n:2}});
  const doc={models,instances,enums:[],components:[],propertyGroups:[],converters:[],bindings:[{id:'rows',direction:'read',source:{mode:'explicit',instance:'root',path:['rows']}}]};
  const runtime=new DataBindingRuntime(doc,{listTemplates:[{binding:'rows',capacity:2,slots:['w0','w1','w2','w3'],
    variants:['A','B','A','B'].map((template,i)=>({template,slot:'w'+i}))}]});
  const change=fn=>{const tx=runtime.beginTransaction();try{fn(tx);runtime.commit(tx);}catch(err){runtime.rollback(tx);throw err;}};
  const insert=(tx,template,fields,index=0)=>runtime.listInsert('root',['rows'],index,{template,fields},tx);
  change(tx=>{insert(tx,'A',{n:8});insert(tx,'B',{n:16},1);runtime.listMove('root',['rows'],1,0,tx);});
  assert.deepEqual(runtime.read('root',['rows']),['w1','w0']);
  assert.throws(()=>change(tx=>insert(tx,'A',{n:42})),/capacity/);
  change(tx=>{runtime.listRemove('root',['rows'],1,tx);insert(tx,'B',{n:5},1);});
  assert.equal(runtime.read('w1',['B','n']),16);
  assert.equal(runtime.read('w3',['B','n']),5);
  change(tx=>runtime.listRemove('root',['rows'],1,tx));
  assert.throws(()=>change(tx=>insert(tx,'A',{n:'bad'})));
  change(tx=>insert(tx,'A',{}));
  assert.equal(runtime.read('w0',['A','n']),2);
  change(tx=>runtime.set('root',['rows',0],{template:'B',fields:{}},tx));
  assert.deepEqual(runtime.read('root',['rows']),['w3','w1']);
  assert.equal(runtime.read('w3',['B','n']),2);
  assert.equal(runtime.read('w1',['B','n']),16);
  runtime.dispose();
});
test('float32 formulas round every intermediate and implement positive modulo; trigger pulses expire',()=>{
  const doc={models:[{id:'M',properties:[{id:'value',kind:'number'},{id:'pulse',kind:'trigger'}]}],
    instances:[{id:'i',model:'M',scope:'default',values:{value:16777216,pulse:false}}],enums:[],components:[],propertyGroups:[],
    converters:[{id:'f',operations:[{op:'custom',protocol:'org.haiyue.formula-f32',port:'evaluate',
      arguments:{tokens:['input',1,'+','input','-',3,'-',5,'%']}}]}],
    bindings:[{id:'b',direction:'read',source:{mode:'explicit',instance:'i',path:['value']},converter:'f'}]};
  const rt=new DataBindingRuntime(doc);
  assert.equal(rt.readBinding('b'),2);
  doc.converters[0].operations=[{op:'custom',protocol:'org.haiyue.formula-f32',port:'format',arguments:{decimals:0}}];
  const update=rt.beginTransaction();rt.set('i',['value'],2.5,update);rt.commit(update);
  assert.equal(rt.readBinding('b'),'2');
  const tx=rt.beginTransaction();rt.trigger('i',['pulse'],tx);rt.commit(tx);
  assert.equal(rt.read('i',['pulse']),true);
  rt.advance(0);assert.equal(rt.read('i',['pulse']),false);rt.dispose();
});
test('a compact feathered fill conserves its area and has finite symmetric support',async()=>{
  const {applyInnerFeather}=await import(await moduleUrl('AnimationFeatherCoverage.ts'));
  const width=32, image={width,height:width,data:new Uint8ClampedArray(width*width*4)};
  const matrix={a:1,b:0,c:0,d:1,e:0,f:0};
  applyInnerFeather([[[14,14],[18,14],[18,18],[14,18]]],matrix,0,0,image,{radius:[4,4]},1,undefined,'fill');
  const alpha=(x,y)=>image.data[4*(y*width+x)+3];
  let area=0;
  for(let y=0;y<width;y++)for(let x=0;x<width;x++){
    assert.equal(alpha(x,y),alpha(width-1-x,y));
    area+=alpha(x,y)/255;
  }
  assert.ok(Math.abs(area-16)<0.1);
  assert.equal(alpha(7,15),0);
  assert.ok(alpha(15,15)>alpha(13,15) && alpha(13,15)>0);
});
test('shaped count alternatives require a matching resource, weight, key and valid path dictionary',async()=>{
  const {readShapedRuns,matchShapedRun}=await import(await moduleUrl('AnimationShapedText.ts'));
  const base={key:1,weight:700,resource:'digits',text:'0',ascender:1600,descender:-200,
    paths:[[['M',1,2]]],positions:[[0,800,0,0,0]]};
  const form={text:'11',positions:[[0,780,0,0,0],[0,800,0,0,1]]};
  const entry={...base,countForms:{paths:[[['M',3,4]]],strings:[form]}};
  const runs=readShapedRuns([entry]),style={key:1,fontWeight:700,fontResource:'digits'};
  assert.deepEqual(matchShapedRun(runs,'11',style).positions,form.positions);
  assert.equal(matchShapedRun(runs,'12',style),undefined);
  assert.equal(matchShapedRun(runs,'11',{...style,fontWeight:600}),undefined);
  assert.equal(readShapedRuns([{...entry,countForms:{...entry.countForms,strings:[form,form]}}]),undefined);
  assert.equal(readShapedRuns([{...entry,countForms:{paths:[],strings:[form]}}]),undefined);
});

test('fixed feathered pen retains its coverage when the path coordinate scale changes',async()=>{
  const {paintLayoutFeather}=await import(await moduleUrl('AnimationFeatherCoverage.ts'));
  const render=scale=>{
    const image={width:16,height:16,data:new Uint8ClampedArray(16*16*4)};
    const values=Float32Array.from([2,2,14,2,14,14,2,14],v=>v/scale);
    paintLayoutFeather(image,values,false,{radius:[4,4]},2,[scale,0,0,scale,0,0],scale,0,scale);
    return image.data;
  };
  assert.ok(render(1).some(v=>v>0));
  assert.deepEqual(render(.5),render(1));
});
const {CollectionRuntime,instantiateCollections}=await import(await moduleUrl('production/CollectionRuntime.ts',{'./FrameTransaction.js':frame}));
test('entry clips sample numbers and fire mounted triggers only on forward crossings',async()=>{
  const {readEntryTracks,sampleEntryTracks}=await import(await moduleUrl('production/EntryModelTracks.ts',{'./FrameTransaction.js':frame}));
  const base={instance:'mounted',duration:1,loop:true};
  const read=tracks=>readEntryTracks({nodes:[{extensions:{entryModelTracksV1:tracks}}]});
  const tracks=read([{...base,path:['red'],keys:[[0,10,1],[.5,40,0],[1,20,0]]},
    {...base,path:['signal'],times:[0]}]);
  const sample=(from,to,seek=false)=>sampleEntryTracks(tracks,from,to,seek);
  assert.deepEqual(sample(0,0).map(c=>c.value),[10]);
  assert.deepEqual(sample(0,.25),[{op:'set',instance:'mounted',path:['red'],value:25},
    {op:'trigger',instance:'mounted',path:['signal']}]);
  assert.deepEqual(sample(.25,.75).map(c=>c.value),[40]);
  assert.equal(sample(.75,1).length,1);
  assert.equal(sample(1,1.01).length,2);
  assert.equal(sample(1,1.01,true).length,1);
  assert.throws(()=>read([{...base,path:['signal'],times:[.3,.1]}]));
  assert.throws(()=>read([{...base,path:['red'],keys:[[0,NaN,1]]}]));
  const track={...base,loop:false,path:['state'],keys:[[0,'',0],[21/60,'on',0],[39/60,'off',0],[1,'end',0]]};
  const discrete=read([track]);
  const at=t=>sampleEntryTracks(discrete,0,t,false)[0].value;
  assert.deepEqual([0,20/60,21/60,38/60,39/60,0.9999999999999999].map(at),['','','on','on','off','end']);
  assert.equal(sampleEntryTracks(discrete,1,.35,true)[0].value,'on');
  assert.equal(sampleEntryTracks(discrete,1,1.01,false).length,0);
  assert.throws(()=>read([{...track,keys:[[0,'bad',1]]}]));
  assert.throws(()=>read([{...track,keys:[[0,1,0],[1,'bad',0]]}]));
  assert.throws(()=>read([{...track,keys:[[0,'bad',0],[1,1,0]]}]));
});

test('immediate text measurements survive font retries without advancing feedback geometry',async()=>{
  const {CoreGeometryOutputs}=await import(await moduleUrl('production/CoreGeometryOutputs.ts',{'./FrameTransaction.js':frame}));
  const node={id:'label',extensions:{geometryOutputsV1:{size:[2,2],origin:[0,0],outputs:[
    {axis:0,instance:'row',path:['x'],immediate:true},{axis:2,instance:'row',path:['width']}]}}};
  const outputs=new CoreGeometryOutputs({nodes:[node]});
  let measures=0;
  const core={hitPose:()=>({matrix:[1,0,0,1,7,9],visible:true}),measureGeometry:()=>{measures++}};
  const sample=()=>outputs.measure(core,0,[],new Set());
  const result=sample();
  assert.deepEqual(result.immediate,[{instance:'row',path:['x'],value:7}]);
  assert.equal(sample(),result);
  assert.equal(measures,1);
  result.commit();
  const writes=[];
  outputs.flush({readDuringFrame:()=>0,prepareCommands:rows=>({commit:()=>writes.push(...rows)})});
  assert.deepEqual(writes,[{op:'set',instance:'row',path:['width'],value:2}]);
  sample();assert.equal(measures,2);
});

test('measured geometry writes back to each mounted instance after a committed layout',async()=>{
  const {CoreGeometryOutputs}=await import(await moduleUrl('production/CoreGeometryOutputs.ts',{'./FrameTransaction.js':frame}));
  const nodes=['left','right'].map(id=>({id,extensions:{geometryOutputsV1:{size:[4,6],origin:[.5,1],
    outputs:['x','y','width','height'].map((key,axis)=>({axis,instance:id,path:[key]}))}}}));
  const outputs=new CoreGeometryOutputs({nodes}), positions={left:10,right:90};
  const core={hitPose:id=>({matrix:[0,2,-1,0,positions[id],5],visible:true}),layoutSize:()=>[8,12]};
  const rows={left:{},right:{}}, data={readDuringFrame:(id,[key])=>rows[id][key],
    prepareCommands:commands=>({commit(){for(const c of commands) rows[c.instance][c.path[0]]=c.value;}})};
  outputs.sample(core,new Set()).commit();
  outputs.flush(data);
  assert.deepEqual(rows,{left:{x:-2,y:13,width:8,height:12},right:{x:78,y:13,width:8,height:12}});
  positions.left=90;positions.right=10;
  const pending=outputs.sample(core,new Set());
  pending.commit();pending.rollback();outputs.flush(data);
  assert.equal(rows.left.x,-2);
  outputs.sample(core,new Set()).commit();outputs.flush(data);
  assert.deepEqual([rows.left.x,rows.right.x],[78,-2]);
  outputs.sample(core,new Set()).commit();
  rows.left.width=17;
  outputs.flush(data);
  assert.equal(rows.left.width,17);
});
test('collection expansion accepts only the true paint dither marker',()=>{
  const expand = riveDither => instantiateCollections({nodes:[{id:'root',components:[],extensions:{
    collectionTemplate:0,collectionTemplates:[[{id:'plate',components:[],extensions:{riveDither}}]],
  }}]});
  assert.equal(expand(true).nodes[1].extensions.riveDither,true);
  for(const value of [1,'true',false,null])assert.throws(()=>expand(value),/unexpected nested/);
});
test('expanded collection paints keep a split stroke between its plate and its glyph',()=>{
  const node=(id,extensions)=>({id,components:[],extensions});
  const row=node('row',{collectionTemplate:0,collectionTemplates:[[node('plate'),node('glyph')]]});
  const outline=node('outline',{paintRemovedFrom:'row::plate'});
  const expanded=instantiateCollections({nodes:[row,outline]});
  assert.deepEqual(expanded.nodes.map(n=>n.id),['row','row::plate','outline','row::glyph']);
  assert.throws(()=>instantiateCollections({nodes:[row,node('outline',{paintRemovedFrom:'missing'})]}),/paint anchor/);
});
const event=(kind,x,y=0,pointerId=1)=>({kind:'pointer-'+kind,point:[x,y],pointerId,button:0});
test('expanded node capacity includes plain nodes after the last template',()=>{
  const nodes=Array.from({length:16383},(_,i)=>({id:'base-'+i,components:[]}));
  nodes[0].extensions={collectionTemplates:[[{id:'content',components:[]}]],collectionTemplate:0};
  assert.equal(instantiateCollections({nodes}).nodes.length,16384);
  nodes.push({id:'tail',components:[]});
  assert.throws(()=>instantiateCollections({nodes}),/exceeds composition limits/);
});
function fixture(scroll,mounted=false,configure) {
  const record={};
  const row=(item,x,y=0)=>({item,owner:item+'-visual',target:item,position:[x,y],size:[10,10]});
  const rows=Array.from({length:16},(_,i)=>row('s'+i,i%4*10+100,Math.floor(i/4)*10));
  const items=[row('a',0),row('b',10),row('c',20)];
  for (const r of [...items,...rows]) {
    record[r.item]={category:'tools',size:r.item==='a'?0:1,contents:[]};
    record[r.owner]={position:r.position,visible:true};
  }
  record.menu={filter:0};
  const p=scroll??{kind:'transfer',source:['pool'],list:'list',modeOwner:'game',mode:'mode',disabled:'equipped',
    category:'category',contents:'contents',batches:1,positionY:'y',scrollTarget:'area',elasticFactor:.66,
    footprint:{property:'size',large:0},items,collections:[{rows,columns:4,accept:['tools']}],
    grid:{menu:'menu',filter:'filter',categories:[{key:'all',value:0,target:'all'},{key:'tools',value:1,target:'tools',details:'info'}],
      delay:.8,revealSeconds:.2,hover:'hover',counter:'label',positionX:'x',origin:[0,0],pitch:10,height:100,columns:4}};
  if (mounted) {
    p.dragPresenter={owner:'drag-presenter',sized:true,loadingSeconds:0};
    for (const r of rows) r.presenter={owner:r.item+'-presenter',sized:true,loadingSeconds:.5};
  }
  configure?.(p,record);
  const runtime=new CollectionRuntime(p,{
    readDuringFrame:(id,[key])=>record[id]?.[key],
    prepareCommands:commands=>({commit(){for(const c of commands)(record[c.instance]??={})[c.path[0]]=c.value;}})
  },(id,[x,y])=>{
    if(id==='area')return true;
    const r=[...items,...rows].find(row=>row.item===id);
    if(!r || record[r.owner].visible===false)return false;
    const [u,v]=record[r.owner].position;
    return x>=u&&x<u+10&&y>=v&&y<v+10;
  });
  const tick=(input=[],deltaSeconds=.05)=>{
    runtime.begin();
    for(const e of input)runtime.route(e);
    runtime.stage().prepare({request:{deltaSeconds}}).commit();
  };
  tick();
  const drag=(id,index,end='up')=>{
    const [x,y]=record[id+'-visual'].position;
    const [u,v]=rows[index].position;
    tick([event('down',x+2,y+2)]);
    tick([event('move',u+1,v+1)]);
    tick([end==='blur'?{kind:'blur'}:event(end,u+1,v+1)]);
  };
  const occupied=()=>rows.map(r=>record[r.item].contents[0]??'.').join('');
  return {record,tick,drag,occupied};
}
test('a bound scroll percentage follows list extent and yields to manual scrolling',()=>{
  const {record,tick}=fixture(undefined,false,(p,rows)=>{
    p.grid.height=10;p.grid.columns=1;
    p.scrollInput={property:'percent',scale:Math.fround(.01)};
    rows.pool={percent:50};
  });
  assert.equal(record['a-visual'].position[1],-10);
  record.pool.list=['a','b'];tick();
  assert.equal(record['a-visual'].position[1],-5);
  record.pool.percent=100;tick();
  assert.equal(record['a-visual'].position[1],-10);
  tick([{kind:'wheel',point:[0,0],value:[0,-4]}]);
  assert.equal(record['a-visual'].position[1],-6);
  tick();assert.equal(record['a-visual'].position[1],-6);
});
test('repopulating an empty grid lays out the new first item before hit testing',()=>{
  const {record,tick}=fixture();
  record.pool.list=[];tick();
  record.pool.list=['c'];tick();
  assert.equal(record['c-visual'].visible,true);
  assert.deepEqual(record['c-visual'].position,[0,0]);
  tick([event('move',2)]);
  assert.equal(record.c.hover,true);
});
test('shrinking a manually scrolled grid keeps the remaining item visible',()=>{
  const {record,tick}=fixture(undefined,false,p=>{p.grid.height=10;p.grid.columns=1;});
  tick([{kind:'wheel',point:[0,0],value:[0,20]}]);
  assert.equal(record['a-visual'].position[1],-20);
  record.pool.list=['a'];tick();
  assert.equal(record['a-visual'].visible,true);
  assert.deepEqual(record['a-visual'].position,[0,0]);
});
test('mounted drag retains the grid position and four occupied cells share one size-aware loader',()=>{
  const {record,tick,occupied}=fixture(undefined,true);
  const frame=(kind,x,y)=>tick([event(kind,x,y)]);
  frame('down',2,2);
  frame('move',103,4);
  assert.equal(record['drag-presenter'].visible,true);
  assert.equal(record['drag-presenter'].presentation,1);
  assert.deepEqual(record['a-visual'].position,[0,0]);
  frame('up',103,4);
  assert.equal(occupied(),'aa..aa..........');
  assert.equal(record['drag-presenter'].visible,false);
  assert.equal(record['s0-presenter'].presentation,3);
  assert.equal(record['s1-presenter'].visible,false);
  tick([],.6);
  assert.equal(record['s0-presenter'].presentation,1);
  record.a.size=1;
  tick();
  assert.equal(record['s0-presenter'].presentation,0);
  frame('down',12,2);
  frame('move',123,4);
  frame('cancel',123,4);
  assert.equal(record['drag-presenter'].visible,false);
  assert.equal(occupied(),'aa..aa..........');
});
test('2脳2 occupancy centers the visual, prevents wrapping, restores on cancel/blur and supports a partial self move',()=>{
  const {record,drag,occupied}=fixture();
  drag('a',0);
  assert.equal(occupied(),'aa..aa..........');
  assert.deepEqual(record['a-visual'].position,[105,5]);
  for(const [i,kind] of [[3,'up'],[12,'up'],[6,'blur'],[6,'cancel']]){
    drag('a',i,kind);
    assert.equal(occupied(),'aa..aa..........');
    assert.equal(record.game.mode,0);
    assert.deepEqual(record['a-visual'].position,[105,5]);
  }
  drag('a',1);
  assert.equal(occupied(),'.aa..aa.........');
});
test('swap checks both footprints and rejects a second blocker before writing any slot',()=>{
  const {record,drag,occupied}=fixture();
  drag('b',2);drag('c',3);drag('a',0);drag('a',2);
  assert.equal(occupied(),'aabcaa..........');
  drag('c',0); // large item cannot fit at column four
  assert.equal(occupied(),'aabcaa..........');
  drag('b',3);
  assert.equal(occupied(),'aacbaa..........');
  drag('b',15);drag('a',9);drag('c',9);
  assert.equal(occupied(),'..aa..aa.c.....b');
  assert.deepEqual(record['a-visual'].position,[125,5]);
  assert.equal(record.c.equipped,true);
});
test('new hover restarts the reveal delay and blur removes the detail',()=>{
  const {tick,record}=fixture();
  tick([event('move',2)],.75); assert.equal(record.info.visible,false);
  tick([],.15);assert.ok(Math.abs(record.info.reveal-.5)<1e-6);
  tick([],.2);assert.equal(record.info.reveal,1);
  tick([event('move',12)]);assert.equal(record.info.reveal,0);
  tick([{kind:'blur'}]);assert.equal(record.b.hover,false);
});
test('a direct press enters the source row, a captured drag cannot start hover on a crossed row',()=>{
  const {tick,record}=fixture(undefined,true);
  tick([event('down',2,2)]);
  assert.equal(record.a.hover,true);
  tick([event('move',12,2)]);
  assert.equal(record.a.hover,false);
  assert.ok(!record.b.hover);
  tick([event('up',12,2)]);
  tick([event('move',12,2)]);
  assert.equal(record.b.hover,true);
});
for(const axis of [0,1])test('bounded drag, capture, cancellation and inertia axis '+axis,()=>{
  const {tick,record}=fixture({kind:'scroll',origin:[0,0],owner:'body',limit:200,target:'area',axis,friction:8});
  tick([event('down',100,100),event('move',80,80)]);
  tick([event('cancel',0,0,2)]);assert.equal(record.body.position[axis],-20);
  tick([event('cancel',0)]);assert.equal(record.body.position[axis],0);
  tick([event('down',100,100),event('move',80,80),event('up',80,80)]);
  tick();assert.equal(record.body.position[axis],-40);
  tick();assert.equal(record.body.position[axis],-52);
  tick([{kind:'wheel',point:[1,1],value:[0,999]}]);tick();
  assert.equal(record.body.position[axis],-200);assert.equal(record.body.position[1-axis],0);
});
test('nested wheel uses the child range then passes the residual to its ancestor',()=>{
  const root={kind:'scroll',origin:[0,0],owner:'outer',limit:80,target:'area'};
  const {tick,record}=fixture({...root,regions:[{...root,target:'a',parent:'area',owner:'inner',limit:20}]});
  tick([{kind:'wheel',point:[2,2],value:[0,35]}]);
  assert.deepEqual(record.inner.position,[0,-20]);
  assert.deepEqual(record.outer.position,[0,-15]);
  tick([{kind:'wheel',point:[50,50],value:[0,10]}]);
  assert.deepEqual(record.outer.position,[0,-25]);
});
test('lowering nested viewport declarations shares hit targets, intersects ancestor masks and exports authored snap positions',async()=>{
  const entries=[],nodes=[],artifacts=[];
  const add=(name,parent,width,height,y=0,fields={})=>{
    const componentIndex=entries.length,objectId='n'+componentIndex;
    entries.push({componentIndex,objectId,sourceObjectId:objectId,sourceName:name,fields:{parentId:parent,width,height,...fields}});
    nodes.push({id:objectId,extensions:{},transform:{position:[0,y]},components:[]});
    return componentIndex;
  };
  add('Artboard',0,100,100);
  const outer=add('LayoutComponent',0,100,60),outerBody=add('LayoutComponent',outer,100,120);
  const inner=add('LayoutComponent',outerBody,100,40),innerBody=add('LayoutComponent',inner,100,80);
  add('LayoutComponent',innerBody,100,20);add('LayoutComponent',innerBody,100,20,30);
  add('LayoutComponent',innerBody,100,20,60);add('LayoutComponent',outerBody,100,40,80);
  const innerScroll=add('ScrollConstraint',innerBody,0,0,0,{snap:true});add('ScrollConstraint',outerBody,0,0);
  const track=add('LayoutComponent',outerBody,10,40),thumb=add('LayoutComponent',track,10,10);
  add('ScrollBarConstraint',thumb,0,0,0,{scrollConstraintId:innerScroll});
  await lowerCollections({request:{imported:{report:{input:{}}}},programs:new Map(),hierarchy:{entries,artboardObjectId:'n0'},records:[],
    nodes,artifacts,featureLedger:[],coverageByObjectId:new Map(),warnings:[]});
  const p=nodes[0].extensions.collectionProgram, sub=p.regions[0];
  assert.equal(sub.parent,p.target);assert.deepEqual(sub.snapPoints,[0,30,40]);
  assert.equal(sub.bars[0].travel,20);assert.deepEqual(nodes[thumb].transform.scale,[1,2]);
  assert.deepEqual(nodes[innerBody].composite.layers.map(l=>l.source),['n2-clip','n4-clip']);
  const {targets}=artifacts.find(a=>a.capability==='interaction').document;
  assert.equal(new Set(targets.map(t=>t.id)).size,targets.length);
  assert.deepEqual(targets.find(t=>t.id===sub.target).clips,[p.target]);
});
test('release settles at a row snap point and a new press interrupts settling',()=>{
  const {tick,record}=fixture({kind:'scroll',origin:[0,0],owner:'body',limit:100,target:'area',snapPoints:[0,40,90,100]});
  tick([event('down',0,50),event('move',0,27)]);
  tick([event('move',0,27),event('up',0,27)]);
  for(let i=0;i<30;i++)tick();
  assert.deepEqual(record.body.position,[0,-40]);
  tick([event('down',0,50),event('move',0,35),event('up',0,35)]);
  tick([event('down',0,35)]);
  const paused=record.body.position[1];
  tick();assert.equal(record.body.position[1],paused);
});
test('edge and interior diagnostics partition changed RGBA without wrapping scanlines',()=>{
  const a=Buffer.alloc(24),b=Buffer.alloc(24,4);
  a[11]=200;b[11]=180;
  assert.deepEqual(classifyRgba(a,b,3,2),{edgePixels:3,interiorPixels:3,edgeMax:20,interiorMax:4});
  assert.throws(()=>classifyRgba(a,b,2,2),/surface/);
});

for(const mixed of [false,true]) test('nested '+(mixed?'variant':'positional')+' rows follow moves, roll back and release descendants',async()=>{
  const {convert}=await import('../scripts/conversion.mjs');
  const {modelRows}=await import('./fixtures/model-rows.mjs');
  const {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS}=await import('../dist/convert/index.js');
  const out=await convert(modelRows(mixed),{},'MIT','2.57.1','candidate','webgl2',false,2);
  assert.deepEqual(out.report.diagnostics,[]);
  const files=decodeRiveHyaArchive(out.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
  const {parts}=JSON.parse(new TextDecoder().decode(files.find(f=>f.path==='composition.json').bytes));
  const {listSlots}=parts.find(p=>p.id==='core').document.nodes.find(n=>n.extensions?.listSlots).extensions;
  const doc=parts.find(p=>p.id==='data-binding').document;
  const rt=new DataBindingRuntime(doc,{listTemplates:[{binding:doc.bindings.find(b=>b.targetPath[0]==='items').id,
    slots:listSlots.map(s=>s.item),...(mixed&&{variants:listSlots.map(s=>({slot:s.item,template:s.template})),capacity:2})}]});
  const wrap=(n,details)=>mixed?{template:'type-'+n,fields:{details}}:{details};
  const rows=()=>rt.read('Root',['items']);
  const detail=(index,type)=>rt.read(rows()[index],[...(mixed?['type-'+type]:[]),'details']);
  rt.runTransaction(tx=>{
    rt.listInsert('Root',['items'],0,wrap(1,{Number:8,String:'first'}),tx);
    rt.listInsert('Root',['items'],1,wrap(2,{Number:12}),tx);
  });
  const first=detail(0,1),second=detail(1,2);
  assert.notEqual(first,second);
  assert.equal(rt.read(second,['String']),'item');
  assert.equal(rt.read(first,['Number']),8);
  rt.runTransaction(tx=>rt.listMove('Root',['items'],0,1,tx));
  assert.equal(detail(1,1),first);
  const writer=doc.bindings.find(b=>b.direction==='write' && b.source.path.at(-1)==='Boolean'
    && (!mixed || b.source.instance===rt.read(rows()[0],['type-2'])));
  rt.runTransaction(tx=>rt.writeBinding(writer.id,true,tx));
  assert.equal(rt.read(second,['Boolean']),true);
  assert.equal(rt.read(first,['Boolean']),false);
  assert.throws(()=>rt.runTransaction(tx=>rt.set('Root',['items',0],wrap(1,{Number:'invalid'}),tx)));
  assert.equal(detail(0,2),second);
  rt.runTransaction(tx=>rt.set('Root',['items',0],wrap(1,{String:'new'}),tx));
  assert.equal(rt.hasLiveRow(second),false);
  const replacement=detail(0,1);
  assert.equal(rt.read(replacement,['String']),'new');
  assert.equal(rt.read(replacement,['Number']),5);
  rt.runTransaction(tx=>rt.listRemove('Root',['items'],0,tx));
  assert.equal(rt.hasLiveRow(replacement),false);
  assert.equal(detail(0,1),first);
  assert.equal(rt.read(first,['String']),'first');
  rt.dispose();
});

test('prepared change windows follow the leaf across row reorder, retry and equal writes',()=>{
  const models=[{id:'root',properties:[{id:'rows',kind:'list',item:{kind:'model',model:'entry'}}]},
    {id:'entry',properties:[{id:'n',kind:'number'}]}];
  const instances=[{id:'r',model:'root',scope:'default',values:{rows:['a','b']}},
    ...['a','b'].map(id=>({id,model:'entry',scope:'local',values:{n:0}}))];
  const bindings=[0,1].map(i=>({id:String(i),direction:'read',targetPath:['changed'],
    source:{mode:'explicit',instance:'r',path:['rows',i,'n']}}));
  const rt=new DataBindingRuntime({models,instances,bindings,enums:[],components:[],propertyGroups:[],converters:[]},{frameConverters:true});
  const verify=(expected,retry=false)=>{
    const token=rt.captureFrame(),batch=rt.advance(0,'prepare');
    for(let read=0;read<2;read++) assert.deepEqual(bindings.map(b=>rt.readBindingFrame(b.id,[],0)),expected);
    if(retry) rt.restoreFrame(token);
    else {rt.publishPreparedAdvance(batch);rt.releaseFrame(token);}
  };
  verify([false,false]);
  const tx=rt.beginTransaction();
  rt.set('r',['rows',0,'n'],7,tx);
  rt.set('r',['rows'],['b','a'],tx);
  rt.commit(tx);
  verify([false,true],true);
  verify([false,true]);
  verify([false,false]);
  const same=rt.beginTransaction();
  rt.set('a',['n'],7,same);rt.commit(same);
  verify([false,false]);
  const abort=rt.beginTransaction();
  rt.set('a',['n'],8,abort);rt.rollback(abort);
  verify([false,false]);
  rt.dispose();
});

test('list-index text follows identity through move, rollback and removal; positional slots follow their occupant',()=>{
  const doc={models:[{id:'M',properties:[{id:'items',kind:'list',item:{kind:'string'}}]}],
    instances:[{id:'i',model:'M',scope:'default',values:{items:['a','b','c']}}],
    enums:[],components:[],propertyGroups:[],converters:[],bindings:[]};
  for(const [port,args] of [['item',{item:'b'}],['position',{index:1}]]) {
    doc.converters.push({id:port,operations:[{op:'custom',protocol:'org.haiyue.list-index',port,arguments:args},
      {op:'to-string',decimals:0}]});
    doc.bindings.push({id:port,direction:'read',source:{mode:'explicit',instance:'i',path:['items']},converter:port});
  }
  const rt=new DataBindingRuntime(doc);
  const check=n=>assert.deepEqual(['item','position'].map(p=>rt.readBinding(p)),[String(n),'1']);
  check(1);
  const tx=rt.beginTransaction();
  rt.listMove('i',['items'],1,2,tx);check(2);
  rt.rollback(tx);check(1);
  const next=rt.beginTransaction();
  rt.listMove('i',['items'],1,2,next);rt.commit(next);check(2);
  const remove=rt.beginTransaction();rt.listRemove('i',['items'],2,remove);rt.commit(remove);check(0);
  rt.dispose();
});

test('an absent explicit reply receiver is host-only, a real receiver still runs, and a true cycle is bounded',async()=>{
  const {ProductionCompositionInputOwner}=await import(await moduleUrl('production/CompositionInputOwner.ts',{
    './FrameTransaction.js':frame,
    '../interaction/InteractionRuntime.js':await moduleUrl('interaction/InteractionRuntime.ts',null),
    '../layout/production/ProductionLayoutGeometry.js':await moduleUrl('layout/production/ProductionLayoutGeometry.ts'),
    '../text/PlainTextData.js':await moduleUrl('text/PlainTextData.ts')
  }));
  const start='rive-event/start', reply='rive-event/reply', finish='rive-event/finish';
  const request={sequence:1,input:[{kind:'reported-event',target:start,name:'event',consumed:false}]};
  for(const [route,expected] of [[[reply],[reply]],[[reply,finish],[reply,finish]],[[start],null]]){
    const ids=[start,reply].slice(0,route.length);
    const document={dragThreshold:2,limits:{maxEventRecursion:3},
      targets:ids.map((id,order)=>({id,order,enabled:false,hitArea:{kind:'rect',rect:[0,0,1,1]}})),
      listeners:ids.map((target,i)=>({id:'l'+i,target,event:'reported-event',phases:['target'],
        actions:[{kind:'report-event',name:'reply',payload:{target:route[i]}}]}))};
    const owner=new ProductionCompositionInputOwner([{id:'p',document}],
      ids.map(id=>({id,part:'p',kind:'interaction-target',address:[id]})));
    const stage=owner.stage();
    try {
      if(!expected) assert.throws(()=>stage.prepare({request}),/recursion budget/);
      else for(const close of ['rollback','commit']){
        const step=stage.prepare({request});
        assert.deepEqual(step.value.events.map(e=>e.target),expected);
        step[close]();
      }
    } finally {owner.dispose();}
  }
});

test('dynamic number chains use the updated total and roll back with the composition',async()=>{
  const {lowerComputedNumbers}=await import('../scripts/computed-numbers.mjs');
  const records=[], add=(sourceName,fields={})=>records.push({index:records.length,fields,
    visit:{sourceName,neutralObjectId:'o'+records.length}});
  const read=(sourcePathIds,propertyKey=777)=>add('DataBindContext',{sourcePathIds,propertyKey});
  const emit=(name,converterId)=>{
    add('CustomPropertyNumber',{name});
    add('DataBindContext',{flags:1,sourcePathIds:name,propertyKey:243,converterId});
  };
  add('DataConverterFormula');
  add('FormulaTokenValue');read('a');add('FormulaTokenOperation');add('FormulaTokenValue');read('b');
  add('DataConverterGroup');add('DataConverterGroupItem',{converterId:2});add('DataConverterGroupItem',{converterId:3});
  add('DataConverterOperationValue');read('a',681);
  add('DataConverterRangeMapper',{flags:1,minInput:0,minOutput:0,maxOutput:100});read('total',717);
  add('DataConverterFormula');add('FormulaTokenValue');read('cycle');
  const board='o'+records.length;
  add('Artboard');emit('percent',1);emit('total',0);emit('cycle',4);
  const values={a:2,b:6,percent:0,total:0,cycle:0};
  const document={models:[{id:'M',properties:Object.keys(values).map(id=>({id,kind:'number'}))}],
    instances:[{id:'i',model:'M',scope:'default',values}],bindings:[],converters:[],enums:[],components:[],propertyGroups:[]};
  const source={document,bind(id,property,target,targetPath,converter){document.bindings.push({id,target,targetPath,converter});}};
  const outcomes=new Map();
  lowerComputedNumbers(records,{componentOperands:new Map(),bindingScopes:[{prefix:'',board,slots:new Map([[0,{objectId:'root'}]])}],
    resolveOperand:(_,property)=>({property,kind:'number',modelPath:[]}),
    resolvedModelPaths:new Map([['[]',{instance:'i',path:[]}]])},source,outcomes);
  assert.deepEqual(document.bindings.map(b=>b.source.path),[['total'],['percent']]);
  assert.equal(outcomes.get(records.at(-1).visit.neutralObjectId),false);
  const runtime=new DataBindingRuntime(document,{frameConverters:true});
  runtime.advance();
  assert.equal(runtime.read('i',['percent']),25);
  const frame=runtime.captureFrame();
  runtime.runTransaction(tx=>runtime.set('i',['a'],6,tx));
  const batch=runtime.advance(0,'prepare');
  assert.equal(batch.changes.length,3);
  assert.equal(runtime.read('i',['percent']),50);
  runtime.restoreFrame(frame);
  assert.equal(runtime.read('i',['total']),8);
  assert.equal(runtime.read('i',['percent']),25);
  runtime.dispose();
});

test('formula operations respect parameter order, float32 coercion and literal text around an empty span',()=>{
  const operations=[], rt=new DataBindingRuntime({models:[{id:'M',properties:[{id:'v',kind:'number'}]}],
    instances:[{id:'i',model:'M',scope:'default',values:{v:2}}],enums:[],components:[],propertyGroups:[],
    converters:[{id:'f',operations}],bindings:[{id:'b',direction:'read',converter:'f',source:{mode:'explicit',instance:'i',path:['v']}}]});
  const evaluate=tokens=>{
    operations.splice(0,operations.length,{op:'custom',protocol:'org.haiyue.formula-f32',port:'evaluate',arguments:{tokens}});
    return rt.readBinding('b');
  };
  assert.equal(evaluate(['input',3,'f6:2']),8);
  assert.equal(evaluate([-2.5,'f2:1']),-3);
  assert.equal(evaluate([1,0,'f15:2']),Math.fround(Math.PI/2));
  assert.equal(evaluate([2,3,-4,'f0:3']),-4);
  for(const tokens of [[1,'f6:2'],[1,'f16:1'],[1,'ref0'],[2,'range0'],[1,'f0:0']])
    assert.throws(()=>evaluate(tokens),{code:'E_DATA_RUNTIME_TYPE'});
  operations.splice(0,operations.length,{op:'to-string'},{op:'custom',protocol:'org.haiyue.text-filter',port:'surround',
    arguments:{prefix:'score: ',suffix:' pts'}});
  assert.equal(rt.readBinding('b'),'score: 2 pts');
  rt.dispose();
});

test('near-coincident stroke joins preserve the union area without mutating input',async()=>{
  const {productionStrokeCoverage}=await import(await moduleUrl('production/ProductionStrokeCoverage.ts',{
    '../AnimationPathTessellator.js':await moduleUrl('AnimationPathTessellator.ts',{
      '@haiyue/engine':import.meta.resolve('@haiyue/engine'),
      "'earcut'":JSON.stringify(import.meta.resolve('earcut'))
    }),
    'polygon-clipping/dist/polygon-clipping.esm.js':import.meta.resolve('polygon-clipping')
  }));
  // Reduced from a 128-contour union. Two intersection coordinates differ by 3e-14.
  const contours=[
    [[159.33999786130448,64.74154129110013],[163.49292439199348,53.39488994933401],
     [72.40244483225685,20.055355855750697],[68.24951830156785,31.402007197516816]],
    [[164.91977995362646,48.80288176869433],[167.9630143652535,36.96731703241746],
     [74.01882368225091,12.811799300113512],[70.97558927062386,24.64736403639038]],
    [[163.49292439199348,53.39488994933401],[164.3203121085528,51.13429615484151],
     [164.91977995362646,48.80288176869433],[117.94768461212516,36.72512290254235]]
  ].map(ring=>ring.map(([x,y])=>({x,y})));
  const original=structuredClone(contours);
  const polygons=productionStrokeCoverage.union(contours);
  assert.equal(polygons.length,1);
  // Float32 joins can leave a subpixel sliver. Verify the entire filled
  // area, including interior rings, rather than assuming a ring count.
  const area=ring=>Math.abs(ring.reduce((sum,{x,y},i)=>{
    const next=ring[(i+1)%ring.length];
    return sum+x*next.y-y*next.x;
  },0))/2;
  const [outer,...holes]=polygons[0].rings;
  const inner=holes.reduce((sum,hole)=>sum+area(hole),0);
  assert(inner<0.0001);
  assert(Math.abs(area(outer)-inner-2357.422)<0.001);
  assert(polygons[0].rings.flat().every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)));
  assert.deepEqual(contours,original);
});

test('scrollbar capture scales pointer distance, restores on cancel and follows wheel position',()=>{
  const {tick,record}=fixture({kind:'scroll',origin:[0,0],owner:'body',limit:200,target:'area',axis:1,
    bars:[{owner:'thumb',target:'a',origin:[3,2],travel:50}]});
  tick([event('down',2,2),event('move',2,27)]);
  assert.deepEqual(record.body.position,[0,-100]);assert.deepEqual(record.thumb.position,[3,27]);
  tick([event('cancel',2,27)]);
  assert.deepEqual(record.body.position,[0,0]);assert.deepEqual(record.thumb.position,[3,2]);
  tick([{kind:'wheel',point:[30,40],value:[0,40]}]);
  assert.deepEqual(record.thumb.position,[3,12]);
});

test('two-way formula reverses the composed arithmetic before committing the model value',()=>{
  const rt=new DataBindingRuntime({models:[{id:'M',properties:[{id:'v',kind:'number'}]}],
    instances:[{id:'i',model:'M',scope:'default',values:{v:2}}],enums:[],components:[],propertyGroups:[],
    converters:[{id:'f',operations:[{op:'custom',protocol:'org.haiyue.formula-f32',port:'evaluate',
      arguments:{tokens:['input',3,'*',4,'+'],inverse:['input',4,'-',3,'/']}}]}],
    bindings:[{id:'b',direction:'two-way',converter:'f',source:{mode:'explicit',instance:'i',path:['v']}}]});
  assert.equal(rt.readBinding('b'),10);
  rt.runTransaction(tx=>rt.writeBinding('b',19,tx));rt.advance();
  assert.equal(rt.read('i',['v']),5);assert.equal(rt.readBinding('b'),19);rt.dispose();
});

test('duration operands retime a live segment, transform after interpolation, and roll back',()=>{
  const values={out:0,x:1,seconds:2};
  const rt=new DataBindingRuntime({models:[{id:'M',properties:Object.keys(values).map(id=>({id,kind:'number'}))}],
    instances:[{id:'i',model:'M',scope:'default',values}],enums:[],components:[],propertyGroups:[],
    converters:[{id:'f',operations:[{op:'custom',protocol:'org.haiyue.formula-f32',port:'derive',
      arguments:{refs:['x','seconds'].map(k=>({instance:'i',path:[k]})),tokens:['ref0'],
        motion:{duration:'ref1',easing:[0,0,1,1],after:['input',2,'*',3,'+']}}}]}],
    bindings:[{id:'b',direction:'write',targetPath:['computedNumber','out'],converter:'f',
      source:{mode:'explicit',instance:'i',path:['out']}}]},{frameConverters:true});
  const set=(k,v)=>rt.runTransaction(tx=>rt.set('i',[k],v,tx));
  const value=()=>rt.read('i',['out']);
  rt.advance();assert.equal(value(),5);
  set('x',9);rt.advance(.5);assert.ok(Math.abs(value()-9)<.001);
  const before=rt.captureFrame();
  set('seconds',1);rt.advance(0,'prepare');assert.ok(Math.abs(value()-9)<.001);
  rt.restoreFrame(before);assert.equal(rt.read('i',['seconds']),2);
  set('seconds',1);rt.advance(.25);assert.ok(Math.abs(value()-13)<.001);
  set('seconds',0);rt.advance();assert.equal(value(),21);assert.equal(rt.hasActiveInterpolation,false);
  rt.dispose();
});

test('animated grid resolves signed lines and changes layout with independent box edges',async()=>{
  const layout=await moduleUrl('../layout/session.ts',null);
  const {createPlacedGridSession}=await import(layout);
  const {setFlowValue,animatedFlowStyle}=await import(await moduleUrl('production/CoreFlowLayout.ts',{
    '../../layout/session.js':layout,'./FrameTransaction.js':frame,'../AnimationTextRasterizer.js':textRasterizer}));
  const parent={display:'grid',columns:[40,40],rows:[30,30]},base={placement:{column:0,row:0},padding:{left:3}};
  const session=createPlacedGridSession(),override={};
  const position=()=>{
    const style=animatedFlowStyle(base,override,parent);
    const root={id:'g',contentVersion:0,style:parent,children:[{id:'item',contentVersion:0,style}]};
    const result=session.update(root,{width:{mode:'exact',value:80},height:{mode:'exact',value:60}},
      ()=>({width:10,height:10,minWidth:0,minHeight:0}));
    return result.rects.get('item');
  };
  try {
    const rect=position();
    setFlowValue(override,'layout.gridColumn',-1,'item');setFlowValue(override,'layout.gridRow',2,'item');
    setFlowValue(override,'layout.paddingTop',5,'item');
    const moved=position();
    assert.equal(moved.x-rect.x,40);assert.equal(moved.y-rect.y,30);
    assert.deepEqual(animatedFlowStyle(base,override,parent).padding,{left:3,top:5});
    assert.deepEqual(base.placement,{column:0,row:0});
    assert.throws(()=>setFlowValue(override,'layout.gridRow',Infinity,'item'));
  } finally {session.dispose();}
});

test('contour vertices combine two tendons with keyed positions in a shared non-root space',async()=>{
  const {lowerWeightedPaths}=await import('../scripts/weighted-paths.mjs');
  const {prepareMeshPose}=await import(await moduleUrl('production/CoreWeightedPath.ts',{'./FrameTransaction.js':frame}));
  const entries=[];
  const add=(sourceName,parentId,fields={})=>{
    const componentIndex=entries.length,objectId='n'+componentIndex;
    entries.push({componentIndex,objectId,sourceName,scopeKey:'rig',fields:{parentId,...fields}});
    return entries.at(-1);
  };
  add('Artboard');const group=add('Node',0,{x:100,y:50,scaleX:2});
  const image=add('Image',1),mesh=add('Mesh',2),skin=add('Skin',3);
  const a=add('RootBone',1),b=add('RootBone',1);
  add('Tendon',skin.componentIndex,{boneId:a.componentIndex});
  add('Tendon',skin.componentIndex,{boneId:b.componentIndex});
  const positions=[0,0,10,0,0,10];
  for(let i=0;i<3;i++){
    const v=add(i===0?'ContourMeshVertex':'MeshVertex',mesh.componentIndex,{x:positions[i*2],y:positions[i*2+1]});
    add('Weight',v.componentIndex,{indices:1+2*256,values:170+85*256});
  }
  image.imageMesh={positions,positionNodes:[[0,'control']]};
  const warnings=[];
  lowerWeightedPaths(entries,new Map(),warnings,null,new Map());
  assert.deepEqual(warnings,[]);assert.deepEqual(image.imageMesh.skin.bones,[a.objectId,b.objectId]);
  const joint=(id,x)=>({source:{id,parent:group.objectId},transform:{localMatrix:[1,0,0,0,0,1,0,0,0,0,1,0,x,0,0,1]}});
  const control={transform:{x:1,y:-2}};
  const nodes=new Map([[a.objectId,joint(a.objectId,3)],[b.objectId,joint(b.objectId,6)],['control',control]]);
  const pose=prepareMeshPose(joint(image.objectId,0),nodes,image.imageMesh);
  assert.deepEqual([...pose()],[5,2,14,0,4,10]);
  control.transform.x=7;
  assert.deepEqual([...pose()],[11,2,14,0,4,10]);
  assert.deepEqual(positions,[0,0,10,0,0,10]);
  b.fields.parentId=0;
  lowerWeightedPaths(entries,new Map(),warnings,null,new Map());
  assert.deepEqual(warnings,[]);
  const parent=joint(group.objectId,100);
  parent.source.parent='n0';parent.transform.localMatrix[0]=2;
  nodes.set(group.objectId,parent);
  const second=nodes.get(b.objectId);
  second.source.parent='n0';second.transform.localMatrix[12]=112;
  const relative=prepareMeshPose(joint(image.objectId,0),nodes,image.imageMesh);
  assert.deepEqual([...relative()],[Math.fround((2*10+9.5)/3),2,Math.fround((2*13+11)/3),0,4,10]);
  parent.transform.localMatrix[12]=106;
  assert.equal(relative()[4],3);
  parent.transform.localMatrix[0]=0;
  assert.throws(relative,/invalid weighted path/);
  b.fields.parentId=999;
  lowerWeightedPaths(entries,new Map(),warnings,null,new Map());
  assert.equal(warnings.length,1);assert.equal(image.imageMesh,undefined);
});

test('animated percent lengths, auto-placement and implicit grid tracks grow and shrink from authored values',async()=>{
  const layout=await moduleUrl('../layout/session.ts',null);
  const {createPlacedGridSession}=await import(layout);
  const {setFlowValue,animatedFlowStyle,reflowGrid}=await import(await moduleUrl('production/CoreFlowLayout.ts',{
    '../../layout/session.js':layout,'./FrameTransaction.js':frame,'../AnimationTextRasterizer.js':textRasterizer}));
  const parent={},first={},sizes=new Map([['grid',parent],['child',first]]);
  const plan={tracks:[[0,1,40],[1,1,20],[2,1,15],[3,1,10]],cells:[[1,1,1,1],[0,0,1,1]]};
  const session=createPlacedGridSession();
  function update(column){
    setFlowValue(first,'layout.gridColumn',column,'child');
    setFlowValue(first,'layout.percent.width',50,'child');
    setFlowValue(first,'layout.percent.paddingLeft',10,'child');
    const root={id:'grid',style:{display:'grid'},contentVersion:0,children:[
      {id:'child',style:animatedFlowStyle({},first),contentVersion:0},{id:'auto',style:{},contentVersion:0}]};
    reflowGrid(root,plan,sizes);
    const result=session.update(root,{width:{mode:'exact',value:100},height:{mode:'exact',value:60}},
      ()=>({width:1,height:1,minWidth:0,minHeight:0}));
    return {root,child:result.rects.get('child')};
  }
  try{
    assert.deepEqual(update(1).root.style.rows,[20,10]);
    setFlowValue(parent,'layout.track.columns.0',30,'grid');
    const moved=update(3);
    assert.deepEqual(moved.root.style.columns,[30,15,15]);
    assert.deepEqual(moved.root.children[0].style.padding.left,{percent:10});
    assert.equal(moved.child.x,45);
    const reset=update(1);
    assert.deepEqual(reset.root.style.columns,[30]);
    // PlacedGrid measures percentages against the containing content box.
    assert.equal(reset.child.width,50);
    assert.throws(()=>update(65537));
    assert.equal(update(1).child.x,0);
  }finally{session.dispose();}
});

test('sliced bitmap keys retessellate cached UVs, tile counts and partial patches without mutating on failure',async()=>{
  const {prepareSlicePose}=await import(await moduleUrl('production/CoreSliceMesh.ts',{'./FrameTransaction.js':frame}));
  const {sliceImageMesh}=await import('../scripts/evaluate.mjs');
  const snapshots=[];
  const node={source:{id:'img'},transform:{localMatrix:[3,0,0,0,0,2]},visuals:[{component:{
    replaceSlice(...buffers){snapshots.push(buffers);}
  }}]};
  const driver={transform:{x:2}};
  const spec={size:[8,8],origin:[.5,.5],cuts:[[0,2,false,'cut'],[0,.75,true],[1,2,false],[1,6,false]],modes:[[4,1],[8,2]]};
  const update=prepareSlicePose(node,new Map([['cut',driver]]),spec);
  for(const x of [2,3,4,2]){
    driver.transform.x=x;update();update();
    const source=spec.cuts.map(([axis,offset,normalized,id])=>({sourceName:axis?'AxisY':'AxisX',fields:{normalized,offset:id?x:offset}}));
    for(const [patchIndex,style] of spec.modes)source.push({sourceName:'NSlicerTileMode',fields:{patchIndex,style}});
    const mesh=sliceImageMesh({scaleX:3,scaleY:2},8,8,source);
    assert.deepEqual(snapshots.at(-1),[Float32Array.from(mesh.positions,(v,i)=>i%2?-v:v),Uint16Array.from(mesh.indices),Float32Array.from(mesh.uvs)]);
  }
  assert.equal(snapshots.length,4);assert.notEqual(snapshots[0][1].length,snapshots[2][1].length);
  assert.deepEqual(snapshots[0],snapshots[3]);
  node.transform.localMatrix[0]=1e7;assert.throws(update);assert.equal(snapshots.length,4);
});

test('nonlinear power and root pair round-trip with a model transaction and reject invalid roots',async()=>{
  const {numberChain}=await import('../scripts/nested-bindings.mjs');
  const rows=[{index:0,visit:{sourceName:'DataConverterOperationValue'},fields:{operationType:6,operationValue:2}}];
  const {forward,inverse}=numberChain(rows,rows,0);
  const rt=new DataBindingRuntime({models:[{id:'M',properties:[{id:'v',kind:'number'}]}],
    instances:[{id:'i',model:'M',scope:'default',values:{v:2}}],enums:[],components:[],propertyGroups:[],
    converters:[{id:'f',operations:[{op:'custom',protocol:'org.haiyue.formula-f32',port:'evaluate',arguments:{tokens:forward,inverse}}]}],
    bindings:[{id:'b',direction:'two-way',converter:'f',source:{mode:'explicit',instance:'i',path:['v']}}]});
  try{
    assert.equal(rt.readBinding('b'),4);
    rt.runTransaction(tx=>rt.writeBinding('b',25,tx));rt.advance();
    assert.equal(rt.read('i',['v']),5);assert.equal(rt.readBinding('b'),25);
    assert.throws(()=>rt.runTransaction(tx=>rt.writeBinding('b',-1,tx)));
    assert.equal(rt.read('i',['v']),5);
  }finally{rt.dispose();}
});

test('a nested two-way expression resolves live operands again on reverse writes',async()=>{
  const {numericExpression}=await import('../scripts/computed-numbers.mjs');
  const {numberChain}=await import('../scripts/nested-bindings.mjs');
  const records=[], add=(sourceName,fields={})=>records.push({index:records.length,fields,
    visit:{sourceName,neutralObjectId:'o'+records.length}});
  add('DataConverterGroup');
  add('DataConverterGroupItem',{converterId:1});add('DataConverterGroupItem',{converterId:2});
  add('DataConverterOperationValue',{operationType:2});
  add('DataBindContext',{propertyKey:681,sourcePathIds:'factor'});
  add('DataConverterOperationValue',{operationType:0});
  add('DataBindContext',{propertyKey:681,sourcePathIds:'offset'});
  const table=[records[0],records[3],records[5]];
  const {args,related,operands}=numericExpression(records,table,[],0,record=>({instance:'i',path:[record.fields.sourcePathIds]}));
  assert.deepEqual(related,['o4','o6']);
  assert.equal(numericExpression(records,table,[],0,()=>undefined),undefined);
  args.inverse=numberChain(records,table,0,operands).inverse;
  const runtime=numberRuntime(args);
  try {
    assert.equal(runtime.readBinding('b'),7);
    runtime.runTransaction(tx=>{runtime.set('i',['factor'],4,tx);runtime.set('i',['offset'],5,tx);});
    runtime.advance();
    assert.equal(runtime.readBinding('b'),13);
    runtime.runTransaction(tx=>runtime.writeBinding('b',41,tx));
    runtime.advance();
    assert.equal(runtime.read('i',['v']),9);
    runtime.runTransaction(tx=>runtime.set('i',['factor'],0,tx));
    assert.throws(()=>runtime.runTransaction(tx=>runtime.writeBinding('b',20,tx)));
    assert.equal(runtime.read('i',['v']),9);
  } finally {runtime.dispose();}
});

function numberRuntime(args,port='evaluate'){
  const values={v:2,factor:3,offset:1,opacity:127};
  return new DataBindingRuntime({models:[{id:'M',properties:Object.keys(values).map(id=>({id,kind:'number'}))}],
    instances:[{id:'i',model:'M',scope:'default',values}],enums:[],components:[],propertyGroups:[],
    converters:[{id:'f',operations:[{op:'custom',protocol:'org.haiyue.formula-f32',port,arguments:args}]}],
    bindings:[{id:'b',direction:'two-way',converter:'f',source:{mode:'explicit',instance:'i',path:['v']}}]},
    {frameConverters:true});
}

test('multiple interpolation stages are independent, roll back and snap at zero duration',async()=>{
  const {numericExpression}=await import('../scripts/computed-numbers.mjs');
  const records=[], add=(sourceName,fields={})=>records.push({index:records.length,fields,
    visit:{sourceName,neutralObjectId:'s'+records.length}});
  add('DataConverterGroup');
  for(const converterId of [1,2,1]) add('DataConverterGroupItem',{converterId});
  add('DataConverterInterpolator',{interpolationType:2});
  add('DataBindContext',{propertyKey:756});
  add('DataConverterOperationValue',{operationType:2,operationValue:2});
  const {args}=numericExpression(records,[records[0],records[4],records[6]],[],0,
    ()=>({instance:'i',path:['offset']}));
  assert.equal(args.motions.length,2);
  const rt=numberRuntime(args);
  function read(dt,retry=false){
    const frame=rt.captureFrame(),batch=rt.advance(dt,'prepare');
    const value=rt.readBindingFrame('b',[],dt);
    if(retry)rt.restoreFrame(frame);
    else {rt.publishPreparedAdvance(batch);rt.releaseFrame(frame);}
    return value;
  }
  try {
    assert.equal(read(0),4);
    rt.runTransaction(tx=>rt.set('i',['v'],10,tx));
    const a=read(.5,true);
    assert.equal(a,read(.5));
    assert.ok(a>4 && a<12);
    rt.runTransaction(tx=>rt.set('i',['offset'],0,tx));
    assert.equal(read(.1),20);
    assert.equal(rt.hasActiveInterpolation,false);
  }finally{rt.dispose();}
});

test('individual RGBA byte writes form one live color and clamp before normalizing',()=>{
  const rt=numberRuntime({refs:['v','factor','offset','opacity'].map(k=>({instance:'i',path:[k]}))},'rgba8');
  try {
    assert.deepEqual(rt.readBinding('b'),[2,3,1,127].map(n=>n/255));
    rt.runTransaction(tx=>{rt.set('i',['factor'],300,tx);rt.set('i',['offset'],-1,tx);rt.set('i',['opacity'],128.5,tx);});
    rt.advance();
    assert.deepEqual(rt.readBinding('b'),[2/255,1,0,129/255]);
  }finally{rt.dispose();}
});

test('recursive list schemas unfold by depth, retain row identity and stop only the cyclic edge',async()=>{
  const {lowerNestedBindings}=await import('../scripts/nested-bindings.mjs');
  const records=['ViewModel','ViewModelPropertyNumber','ViewModelPropertyList','ViewModelInstance'].map((sourceName,index)=>
    ({index,visit:{sourceName,neutralObjectId:'obj'+index},fields:{name:['Tree','n','children','root'][index]}}));
  const contextForModel=(modelId,instanceId)=>({
    modelId,instanceId,modelName:'Tree',instanceName:'row'+instanceId,values:{n:instanceId},
    properties:[{name:'n',sourceName:'ViewModelPropertyNumber'},{name:'children',sourceName:'ViewModelPropertyList'}],
    lists:{children:([[1,2],[3,4],[],[0],[]][instanceId]).map(viewModelInstanceId=>({viewModelId:0,viewModelInstanceId}))},
    listProperties:[{name:'children'}],nestedProperties:[],
  });
  const hierarchy={entries:[],liveLists:[],bindingScopes:[{prefix:'',context:contextForModel(0,0),modelPath:[],slots:new Map()}],
    viewModels:{contextForModel,listModelTypes:()=>[0]}};
  const document={models:[{id:'Tree',properties:[{id:'n',kind:'number'}]}],
    instances:[{id:'root',model:'Tree',scope:'default',values:{n:0}}],bindings:[],converters:[],enums:[],components:[],propertyGroups:[]};
  lowerNestedBindings({document},records,hierarchy,new Map(),new Map(),true);
  assert.deepEqual([...hierarchy.modelLimits],['cycle']);
  assert.equal(document.instances.length,5);
  const [root,a,c,d,b]=document.instances;
  assert.equal(a.model,b.model);
  assert.equal(c.model,d.model);
  assert.notEqual(root.model,a.model);
  assert.notEqual(a.model,c.model);
  assert.deepEqual(hierarchy.resolveOperand(['children',0,'children',1],{names:['n']}).modelPath,['children',0,'children',1]);
  const rt=new DataBindingRuntime(document);
  try{
    const change=fn=>{rt.runTransaction(fn);rt.advance();};
    change(tx=>{rt.listMove('root',['children'],0,1,tx);rt.listMove(a.id,['children'],1,0,tx);});
    assert.equal(rt.read('root',['children',1,'children',0,'n']),4);
    change(tx=>{rt.set(d.id,['n'],9,tx);rt.listRemove(a.id,['children'],0,tx);});
    assert.equal(rt.read('root',['children',1,'children',0,'n']),3);
    change(tx=>rt.listInsert(a.id,['children'],1,d.id,tx));
    assert.equal(rt.read('root',['children',1,'children',1,'n']),9);
    assert.throws(()=>change(tx=>rt.listInsert(a.id,['children'],0,b.id,tx)));
    assert.equal(rt.read(b.id,['n']),2);
  }finally{rt.dispose();}
  assert.throws(()=>rt.read('root',['n']));
});

test('nested Solo resolves entry, seek and state ownership while pairing independent transform axes',async()=>{
  const stub=code=>'data:text/javascript;base64,'+Buffer.from(code).toString('base64');
  const {ProductionCoreBindingPlan}=await import(await moduleUrl('production/CoreBindingPlan.ts',{
    './FrameTransaction.js':frame,
    './CoreFlowLayout.js':stub('export const isFlowDimension=()=>false'),
    './PowerCurvePlan.js':stub('export class PowerCurvePlan {tracks=[]}'),
    './ProductionCoreStateVisualRuntime.js':stub('export function validateProductionCoreChannels(){}')
  }));
  const nodes=[{id:'shape',extensions:{visibleOnEntry:false,visibleOnAnimationSeek:false}},
    {id:'shape-motion-y',extensions:{verticalMotionFor:'shape'}}];
  const targets=nodes.map(n=>({id:n.id,kind:'animation-node',part:'core',address:[n.id]}));
  const axes=nodes.map(n=>({id:n.id,target:n.id,path:'transform.scale',family:'transform',policy:'override',valueKind:'vector',valueSize:2}));
  const visible={id:'on',target:'shape',path:'visibility',family:'visibility-order',policy:'discrete',valueKind:'boolean'};
  const plan=new ProductionCoreBindingPlan('core',{nodes},targets,[],
    [{id:'state',dependencies:['core'],document:{channels:[...axes,visible]}}]);
  for(const seek of [false,true])assert.equal(plan.resolve({state:[]},assert.fail,new Set(),seek)[0].value,false);
  const resolve=rows=>plan.resolve({state:[{channels:rows}]},assert.fail);
  const rows=[{channel:axes[0],value:[4,3]},{channel:axes[1],value:[2,5]},{channel:visible,value:true}];
  const result=resolve(rows);
  assert.deepEqual(result.map(r=>[r.channel.target,r.channel.path,r.value]),[
    ['shape','visibility',true],['shape','transform.scale',[4,5]]]);
  assert.throws(()=>resolve(rows.slice(1)),/missing paired transform/);
});

test('transformed weighted strokes undo the shape transform exactly once after deformation',async()=>{
  const {prepareCoreWeightedPath}=await import(await moduleUrl('production/CoreWeightedPath.ts',{'./FrameTransaction.js':frame}));
  const shape={source:{id:'path',parent:'group',components:[{type:'org.haiyue.vector-shape@1',values:[0,0,2,1]}],
    extensions:{weightedPathV1:{localSpace:true,bones:['bone'],vertices:[[[1,0,0,255]],[[1,2,1,255]]]}}},
    transform:{localMatrix:[0,-2,0,0,2,0,0,0,0,0,1,0,10,-5,0,1]}};
  const bone={source:{id:'bone',parent:'group'},transform:{localMatrix:[1,0,0,0,0,1,0,0,0,0,1,0,14,-7,0,1]}};
  const pose=prepareCoreWeightedPath(shape,new Map([['bone',bone]]));
  assert.deepEqual([...pose()],[1,-2,1.5,-3]);
  bone.transform.localMatrix[12]=12;
  assert.deepEqual([...pose()],[1,-1,1.5,-2]);
});
