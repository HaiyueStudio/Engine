import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {entryModelTracks} from '../scripts/entry-model-tracks.mjs';
import {cyclicReferences} from '../scripts/evaluate.mjs';
import {followBoundTargets} from '../scripts/source-graph.mjs';
import {lowerNestedBindings,resolveManifestBindings} from '../scripts/nested-bindings.mjs';
import {checkModelChanges} from './fixtures/model-changes.mjs';
import {modelRows,typedCopies} from './fixtures/model-rows.mjs';
import {sha256} from '../scripts/conversion.mjs';
import {RIVE_READER_REGISTRY} from '../dist/import/index.js';

test('disconnect only internal edges of cycles and keep external users and descendants',()=>{
  const boards=['root','a','b','child','self'];
  const record=(sourceName,neutralObjectId,artboardId)=>({visit:{sourceName,neutralObjectId},fields:{artboardId}});
  const board=id=>record('Artboard',id);
  const rows=[board('root'),record('NestedArtboard','root-a',1),
    board('a'),record('NestedArtboardLayout','a-b',2),record('NestedArtboard','a-child',3),
    board('b'),record('NestedArtboardLeaf','b-a',1),board('child'),
    board('self'),record('NestedArtboard','self-self',4)];
  assert.deepEqual(cyclicReferences(boards,rows),new Set(['a-b','b-a','self-self']));
  const ids=Array.from({length:12000},(_,i)=>'board-'+i);
  assert.equal(cyclicReferences(ids,ids.flatMap((id,i)=>[board(id),record('NestedArtboard',id+'-next',i+1)])).size,0);
});

test('only a transform reader replaces the static hit matrix of a bound descendant',()=>{
  const child={objectId:'rect',componentIndex:2,sourceName:'Rectangle',fields:{parentId:1}};
  const slots=new Map([[1,{objectId:'shape',componentIndex:1,sourceName:'Shape',fields:{}}],[2,child]]);
  const target={id:'shape',transform:[1,0,0,1,40,10]};
  const binding={target:'shape',targetPath:['transform','position','0'],direction:'write'};
  followBoundTargets({targets:[target]},slots,[binding]);
  assert.equal(child.listHitTargets,undefined);
  followBoundTargets({targets:[target]},slots,[{...binding,direction:'read'}]);
  assert.deepEqual(child.listHitTargets,['shape']);
  assert.deepEqual(target.transform,[1,0,0,1,0,0]);
});

test('browser evidence covers the pinned fixtures, typed copy, trigger relay and fresh model identities',async()=>{
  const {sources,frames,commit}=JSON.parse(await readFile(new URL('./evidence/model-routes.json',import.meta.url)));
  assert.equal(commit,RIVE_READER_REGISTRY.publicCommit);
  checkModelChanges(frames);
  for(const [id,bytes] of Object.entries({Rows:modelRows(),Mixed:modelRows(true),Copy:typedCopies()}))
    assert.equal(sources[id].sha256,sha256(bytes));
  assert.deepEqual(frames.Copy.at(-1).fill,[0,1,0,1]);
  assert.equal(frames.Copy.at(-1).label,'tested');
  assert.deepEqual(frames.Click.map(f=>f.clicked),[false,false,true]);
  assert.deepEqual(frames.Early[1].states,['clip-1','clip-4','clip-6']);
  assert.deepEqual(frames.Relay.map(f=>f.states.filter(s=>s.endsWith('::clip-1')).length),[0,3,3,3]);
  assert.deepEqual(frames.TransitionEnd.map(f=>f.ready),[false,false,false,true]);
  for(const name of ['Rows','Mixed']) assert.deepEqual(frames[name].map(f=>f.rows),[[],[7,12],[12,7],[8,7],[7],[7,10]]);
});

test('official binding replays use the same preview, two complete runs and the original channel tolerance',async()=>{
  const read=async name=>JSON.parse(await readFile(new URL('./evidence/'+name+'.json',import.meta.url)));
  const binding=await read('model-binding-replay'), routes=await read('model-routes');
  assert.equal(binding.player,routes.preview);
  assert.equal(binding.runtime.version,'2.57.1');
  assert.equal(binding.canvas.version,binding.runtime.version);
  assert.equal(binding.canvas.backend,'canvas2d');
  assert.match(binding.raw,/^[a-f0-9]{64}$/);
  const samples={source:['SourceFirst',8],target:['TargetFirst',8],nested:['NestedTiming',14],
    timing:['ListTiming',14],change:['Self',12],increment:['Increment',10],cascade:['Cascade',10],
    event:['Watch',10],watch:['TriggerWatch',10],stateful:['Stateful',10]};
  assert.deepEqual(binding.cases.map(c=>c.id),Object.keys(samples).map(name=>'model-binding-'+name));
  for(const row of binding.cases) {
    const [id,expected]=samples[row.id.slice('model-binding-'.length)];
    assert.equal(row.source,routes.sources[id].sha256,id);
    assert.match(row.scenario,/^[a-f0-9]{64}$/);
    assert.equal(row.expected,expected,id);
    assert.equal(row.passed,expected,id);
    assert(row.resourcesClean && row.maxDelta>=0 && row.maxDelta<=2,id);
    assert.equal(row.data,'matched-observations',id);
    assert.equal(row.events,'matched-observations',id);
    assert.equal(row.geometry,id==='Watch'?'unobserved':'matched-visible-bounds-and-order',id);
    assert.equal(row.paintCounts.length,expected);
    assert(row.paintCounts.every(n=>Number.isInteger(n) && (id==='Watch'?n===0:n>0)));
    assert.equal(row.state,['Self','Watch'].includes(id)?'unobserved':'matched-observations',id);
    assert(['unobserved','passed'].includes(row.fidelity),id);
  }
});

test('official frame counts and resource cleanup stay distinct from conversion coverage',async()=>{
  const load=async name=>JSON.parse(await readFile(new URL('./evidence/'+name+'.json',import.meta.url)));
  const scan=await load('model-coverage'), replay=await load('model-replay'), routes=await load('model-routes');
  assert.equal(scan.commit,routes.commit);
  assert.equal(scan.sourceDigest,replay.sourceDigest);
  assert.equal(replay.player,routes.preview);
  assert.equal(scan.files,scan.compositions+Object.values(scan.errors).reduce((n,count)=>n+count,0));
  assert.equal(scan.totals.cyclicReference.diagnostics,2);
  assert(scan.clean>=197);
  assert(scan.totals.missingBinding.files<=137);
  assert(scan.totals.missingBinding.diagnostics<=424);
  assert(!scan.missingTargets['Image #206']);
  assert.equal(Object.values(scan.missingTargets).reduce((a,b)=>a+b,0),scan.totals.missingBinding.diagnostics);
  assert(!scan.missingTargets.unknown);
  assert.equal(scan.totals.inactiveEvent.diagnostics,5);
  assert.equal(scan.totals.inactiveAction.diagnostics,1);
  assert.equal(scan.totals.numericText.diagnostics,2);
  assert(scan.totals.incompleteMachine.diagnostics<=63);
  assert.equal(scan.files,644);
  assert.equal(scan.compositions,614);
  assert.equal(replay.cases.length,8);
  assert.equal(replay.cases.reduce((n,c)=>n+c.passed,0),274);
  for(const sample of replay.cases) {
    assert.equal(sample.passed,sample.expected);
    assert(sample.resourcesClean && sample.maxDelta<=2);
    assert.match(sample.playbackFiles['composition.json'],/^[0-9a-f]{64}$/);
  }
});

test('manifest names stay distinct from numeric slots, malformed or ambiguous names remain unresolved',()=>{
  const bytes=(...values)=>({type:'bytes',base64:Buffer.from(values).toString('base64')});
  const asset={index:0,visit:{sourceName:'ManifestAsset'},fields:{}};
  const contents={index:1,visit:{sourceName:'FileAssetContents'},fields:{bytes:bytes(0,6,1,9,3,109,97,112,1,4,1,8,1,9)}};
  const row=(flags,id)=>({visit:{sourceName:'DataBindContext'},fields:{flags,sourcePathIds:bytes(id)}});
  const rows=[row(16,8),row(17,9),row(18,8),row(16,0),row(0,8)];
  resolveManifestBindings([asset,contents,...rows]);
  assert.deepEqual(rows.slice(0,3).map(r=>r.fields),[0,1,2].map(flags=>({flags,sourcePathIds:{names:['map']}})));
  assert.deepEqual(rows.slice(3),[row(16,0),row(0,8)]);
  for (const assets of [[asset,contents,asset],[asset,{...contents,fields:{bytes:bytes(0,2,0,1)}}],[asset]]) {
    const unresolved=row(16,8);
    resolveManifestBindings([...assets,unresolved]);
    assert.deepEqual(unresolved,row(16,8));
  }
});

test('manifest operands choose the nearest declaration and resolve explicit sibling paths',()=>{
  const records=['ViewModel','ViewModel','ViewModelPropertyNumber','ViewModelInstance'].map((sourceName,index)=>
    ({index,visit:{sourceName,neutralObjectId:'o'+index},fields:{name:'level'}}));
  const root={modelId:0,lists:{},listProperties:[],properties:[{name:'level'},{name:'rootOnly'}],
    nestedProperties:['left','right'].map(propertyName=>({propertyName,modelId:1}))};
  const child={modelId:1,lists:{},listProperties:[],nestedProperties:[],properties:[{name:'level'}],values:{level:1}};
  const document={models:[{id:'r',properties:[{id:'level',kind:'string'},{id:'rootOnly',kind:'boolean'}]}],
    instances:[{id:'instance',model:'r',values:{level:'root',rootOnly:false}}],enums:[]};
  const hierarchy={entries:[],liveLists:[],bindingScopes:[{context:root,slots:new Map(),modelPath:[]}],
    viewModels:{contextForModel:()=>child}};
  lowerNestedBindings({document},records,hierarchy,new Map(),new Map(),true);
  const resolve=(...names)=>hierarchy.resolveOperand(['left'],{names});
  assert.deepEqual(resolve('level').modelPath,['left']);
  assert.equal(resolve('level').kind,'number');
  assert.deepEqual(resolve('rootOnly').modelPath,[]);
  assert.deepEqual(resolve('right','level').modelPath,['right']);
  assert.equal(resolve('missing','level'),undefined);
});

test('the visible index controls retain native numeric output and exercise formatted text after swapping rows',async()=>{
  const read=async file=>JSON.parse(await readFile(new URL('./evidence/'+file+'.json',import.meta.url)));
  const index=await read('model-index-replay'),binding=await read('model-binding-replay');
  assert.deepEqual(index.runtime,binding.runtime);
  assert.equal(index.player,binding.player);
  assert.match(index.raw,/^[a-f0-9]{64}$/);
  assert.deepEqual(index.cases.map(c=>[c.id,c.expected]),[['model-index-nested',4],['model-index-formatted',8],['model-index-timing',8]]);
  for(const c of index.cases){
    assert.equal(c.expected,c.passed);
    assert(c.resourcesClean && c.maxDelta>=0 && c.maxDelta<=2);
    if(c.id==='model-index-formatted'){
      const labels=Array.from({length:12},(_,n)=>String(n*100+1));
      const swapped=['101','1',...labels.slice(2)];
      assert.deepEqual(c.labels,[labels,labels,swapped,swapped]);
    }else assert.deepEqual(c.labels,[]);
  }
});

test('deferred Canvas paints preserve live identities and do not tag unrelated callbacks',async()=>{
  const {observeDeferredPaints,observeLivePaints,recordCanvasPaints}=await import('../scripts/p1/paint-order.mjs');
  const before=globalThis.CanvasRenderingContext2D;
  class Canvas {
    getTransform(){return {a:1,b:0,c:0,d:1,e:0,f:0};}
    fill(){} stroke(){} fillRect(){} strokeRect(){}
  }
  const ctx=new Canvas();
  class Queue {
    jobs=[];
    _drawPath(){this.jobs.push(()=>ctx.fill());}
  }
  const renderer=new Queue(), factory={makeRenderPaint(){return {};}};
  const original=renderer._drawPath,create=factory.makeRenderPaint;
  const restore=observeDeferredPaints(renderer);
  globalThis.CanvasRenderingContext2D=Canvas;
  try {
    await observeLivePaints(factory,async()=>{
      const first=factory.makeRenderPaint(),second=factory.makeRenderPaint();
      renderer._drawPath({},second);
      renderer._drawPath({},{});
      renderer._drawPath({},first);
      renderer._drawPath({},second);
      const calls=recordCanvasPaints(null,null,()=>{for(const job of renderer.jobs) job();ctx.fill();});
      assert.deepEqual(calls.map(p=>p.livePaint),[2,undefined,1,2,undefined]);
    });
  }finally{
    restore();
    if(before===undefined) delete globalThis.CanvasRenderingContext2D;
    else globalThis.CanvasRenderingContext2D=before;
  }
  assert.equal(renderer._drawPath,original);
  assert.equal(factory.makeRenderPaint,create);
});

test('official event identity controls agree on the frame of delivery and preserve the missing-id no-op', async()=>{
  const {eventIdentity}=await import('./fixtures/event-audio.mjs');
  const read=async file=>JSON.parse(await readFile(new URL('./evidence/'+file+'.json',import.meta.url)));
  const probe=await read('event-identity'),routes=await read('model-routes');
  assert.equal(probe.player,routes.preview);
  assert.equal(probe.runtime.version,'2.57.1');
  assert.equal(probe.cases.length,3);
  for(const [i,mode] of ['missing','single','group'].entries()){
    const row=probe.cases[i];
    assert.equal(row.source,sha256(eventIdentity(mode)));
    assert.equal(row.passed,8);
    assert.equal(row.expected,8);
    assert(row.resourcesClean && row.maxDelta>=0 && row.maxDelta<=2);
    assert.deepEqual(row.events,[['start'],mode==='missing'?[]:['reply'],[],[]]);
  }
});

test('official formula and chart comparisons include real changes and independent component mounts',async()=>{
  const read=async name=>JSON.parse(await readFile(new URL('./evidence/'+name+'.json',import.meta.url)));
  const computed=await read('computed-bindings'), scan=await read('model-coverage');
  assert.equal(computed.commit,scan.commit);
  assert.equal(computed.runtime.version,'2.57.1');
  assert.equal(computed.player,(await read('model-routes')).preview);
  assert.deepEqual(computed.playback.data_viz_demo,[283,253,303]);
  assert.equal(computed.formulas,90);
  assert.equal(computed.totals,3);
  assert.deepEqual(computed.values,[253,303,240]);
  assert.equal(computed.ports,14);
  assert.equal(computed.prefixes,5);
  for(const key of ['data_binding_test','data_viz_demo','stateful_multi_property','data_converter_to_number']) {
    assert.match(computed.hashes[key].input,/^[0-9a-f]{64}$/);
    assert.match(computed.hashes[key].archive,/^[0-9a-f]{64}$/);
  }
});

test('only an unconditional entry clock consumes a writable model curve and its warning',()=>{
  const binding={visit:{neutralObjectId:'link',sourceName:'DataBindContext'},fields:{propertyKey:243,flags:1,sourcePathIds:[0]}};
  const records=[{visit:{neutralObjectId:'color',sourceName:'CustomPropertyNumber'}},binding];
  const curve={property:'propertyValue',target:{sourceName:'CustomPropertyNumber',sourceObjectId:'color'},
    keys:[{time:0,value:12,interpolationType:1},{time:1,value:36,interpolationType:0}]};
  const animation={duration:1,fps:60,curves:[curve]};
  const entry={from:'@entry',to:'main',duration:0,conditionGroups:[]};
  const state={id:'main',motion:{kind:'clip',clip:'clip-0',playback:'one-shot',speed:1}};
  const hierarchy={resolvedModelPaths:new Map([['[]',{instance:'root',path:['palette']}]]),
    resolveOperand:()=>({modelPath:[],property:'red',kind:'number'})};
  const run=(transitions,clip=animation)=>{
    const graph={state:{stateMachines:[{layers:[{transitions,states:[state]}]}]},
      warnings:[{objectId:'color',message:'Unmapped state clip property propertyValue'},{objectId:'other',message:'unsupported'}]};
    const mapped=new Set();
    const tracks=entryModelTracks(records,[clip],graph,hierarchy,mapped);
    return [tracks,[...mapped],graph.warnings.map(w=>w.objectId)];
  };
  const rejected=[[],[],['color','other']];
  assert.deepEqual(run([{...entry,duration:.25}]),rejected);
  assert.deepEqual(run([entry,{...entry,from:'other'}]),rejected);
  assert.deepEqual(run([entry],{...animation,enableWorkArea:true}),rejected);
  assert.deepEqual(run([entry]),[[{instance:'root',path:['palette','red'],duration:1,loop:false,
    keys:[[0,12,1],[1,36,0]]}],['link'],['other']]);
  binding.fields.converterId=1;
  assert.deepEqual(run([entry]),rejected);
});

test('ten model, input and layout probes retain full-frame 2/255 coverage on the current player',async()=>{
  const read=async name=>JSON.parse(await readFile(new URL('./evidence/'+name+'.json',import.meta.url)));
  const evidence=await read('binding-edges');
  assert.equal(evidence.sourceDigest,(await read('model-coverage')).sourceDigest);
  assert.equal(evidence.player,(await read('model-routes')).preview);
  assert.equal(evidence.runtime.version,'2.57.1');
  for(const name of ['layout_animation_component_list','transition_index_condition','format_number_with_commas','color_passthrough_test','focusable_element','pointer_exit','stateful_keyed_trigger','image_binding_with_listener','interpolation_zero_duration','computed_root_transform']) {
    const {input,archive,frames,missing}=evidence.comparisons[name];
    assert.match(input,/^[0-9a-f]{64}$/);
    assert.match(archive,/^[0-9a-f]{64}$/);
    assert.ok(missing>=0 && missing<=(name==='interpolation_zero_duration'?6:0),name);
    assert.equal(frames.length,3);
    for(const frame of frames) {
      assert.ok(Number.isInteger(frame.max) && frame.max>=0 && frame.max<=2,name);
      assert.equal(frame.failedPixels,0,name);
    }
  }
});

test('official animation boundaries retain scope diagnostics and independent light pose checks',async()=>{
  const read=async id=>JSON.parse(await readFile(new URL('./evidence/'+id+'.json',import.meta.url)));
  const report=await read('model-replay'),icons=await read('icon-light-replay');
  assert.equal(icons.player,report.player);
  assert.equal(icons.runtime.version,report.runtime.version);
  assert.deepEqual(icons.cases.map(c=>c.id.split('-').at(-1)),['Weapon','Shield','Tool','QuickUse']);
  const inventory=report.cases.find(c=>c.id==='official-inventory-demo-v2');
  const planets=report.cases.find(c=>c.id==='official-eight-planets-grid');
  for(const c of icons.cases){
    assert.equal(c.input,inventory.source);
    assert.match(c.archive,/^[a-f0-9]{64}$/);
    assert.equal(c.expected,20);
    assert.equal(c.passed,c.expected);
    assert(c.maxDelta<=2 && c.resourcesClean);
  }
  for(const c of [planets,inventory]){
    assert(c.diagnostics['State machine outside selected artboard hierarchy']>0);
    assert(!Object.keys(c.diagnostics).some(k=>/Unmapped|Mixed component|Nested machine playback|Skin requires/.test(k)));
  }
  assert.equal(inventory.diagnostics['Inactive icon condition '],4);
});
