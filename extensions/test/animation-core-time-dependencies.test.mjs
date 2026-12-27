import test from 'node:test';
import assert from 'node:assert/strict';
import {Entity} from '@haiyue/engine/ecs';
import {Transform2D} from '@haiyue/engine/components';
import {parseAnimation} from '@haiyue/animation-spec';
import {importAnimationSource} from './helpers/private-animation-source.mjs';
const {Animation2DRuntime}=await importAnimationSource('animation/Animation2DRuntime.ts');
const {ProductionCoreStateVisualRuntime}=await importAnimationSource('animation/production/ProductionCoreStateVisualRuntime.ts');
const {createHyaPlayer}=await importAnimationSource('hya-player.ts');
const rect=()=>({type:'shape2d',shape:'rect',size:[20,20],fill:[1,0,0,1]});
const track=(from,to)=>({times:[0,1],values:[from,to],valueSize:1,interpolation:'linear'});
const document=nodes=>({format:'haiyue-animation',version:'1.0',canvas:{width:64,height:64,coordinateSystem:'screen-y-down'},duration:1,nodes,tracks:[]});

test('an authored state can reselect a seek branch for drawing, input and its clock',async () => {
  const {ProductionCoreBindingPlan} = await importAnimationSource('animation/production/CoreBindingPlan.ts');
  const animation = parseAnimation(document([{id:'branch',extensions:{visibleOnAnimationSeek:false,sourceLayerTiming:{machine:'machine',layers:['layer']}}}]));
  const stateChannel = {id:'select',target:'branch',path:'visibility',valueKind:'boolean',family:'visibility-order',policy:'discrete'};
  const plan = new ProductionCoreBindingPlan('core',animation,[{id:'branch',part:'core',kind:'animation-node',address:['branch']}],[],
    [{id:'state',dependencies:['core'],document:{channels:[stateChannel]}}]);
  for (const [state,visible] of [[undefined,false],[true,true],[false,false]]) {
    const absent = new Set();
    const result = plan.resolve({state:[{channels:state === undefined ? [] : [{channel:stateChannel,value:state}]}]},()=>{},absent,true);
    assert.equal(result[0].value,visible);
    assert.equal(absent.has('branch'),!visible);
    assert.equal(plan.timedBranchVisibility(result).get('branch'),visible);
  }
});

test('state path overrides bind only to the actual vector coordinate width and reject invalid defaults',async () => {
  const {ProductionCoreBindingPlan} = await importAnimationSource('animation/production/CoreBindingPlan.ts');
  const values = [0,0,10,0,0,10];
  const shape = {type:'org.haiyue.vector-shape@1',commands:'MLLZ',values,fillRule:'nonzero',
    fill:{kind:'solid',color:[1,0,0,1],opacity:1}};
  const animation = parseAnimation({...document([{id:'face',components:[shape,rect()]}]),extensionsUsed:[shape.type]});
  const channel = {id:'mouth',target:'alias',path:'components.0.vector.morph',family:'paint-path',
    valueKind:'vector',valueSize:6,policy:'override',defaultValue:values};
  const bind = patch => new ProductionCoreBindingPlan('core',animation,
    [{kind:'animation-node',id:'alias',part:'core',address:['face']}],[],
    [{id:'state',dependencies:['core'],document:{channels:[{...channel,...patch}]}}]);
  assert.equal(bind({}).channels[0].valueSize,6);
  for (const index of [1,2]) assert.throws(()=>bind({path:'components.'+index+'.vector.morph'}),/vector shape/);
  assert.throws(()=>bind({valueSize:4}),/schema/);
  assert.throws(()=>bind({defaultValue:[0,0,10,0,0,NaN]}),/numeric width/);
});

test('seek switches Solo hit ownership and fitted geometry uses mixed padding before clamping',async () => {
  const {ProductionCoreBindingPlan} = await importAnimationSource('animation/production/CoreBindingPlan.ts');
  const nodes = [
    {id:'cell',components:[],extensions:{paddingFit:[707,716,500,500,.5,.5,0,.5]}},
    ...[false,true].map(visibleOnAnimationSeek => ({id:visibleOnAnimationSeek?'next':'initial',
      components:[rect()],parent:'cell',extensions:{visibleOnAnimationSeek}})),
  ];
  const channel = {id:'size',target:'alias',path:'transform.position',family:'transform',
    valueKind:'vector',valueSize:2,policy:'override',defaultValue:[0,0]};
  const plan = new ProductionCoreBindingPlan('core',parseAnimation(document(nodes)),
    [{kind:'animation-node',id:'alias',part:'core',address:['cell']}],[],
    [{id:'state',dependencies:['core'],document:{channels:[channel]}}]);
  function sample(edge,seek) {
    const hidden = new Set();
    const result = plan.resolve({state:[{channels:[{channel,value:[edge,edge]}]}]},()=>{},hidden,seek);
    assert.deepEqual([...hidden],[seek?'initial':'next']);
    return Object.fromEntries(result.map(({channel:c,value})=>[c.target==='cell'?c.path:c.target,value]));
  }
  assert.deepEqual(sample(0,false),{initial:true,next:false,'transform.position':[0,4.5],'transform.scale':[1.414,1.414]});
  assert.deepEqual(sample(625,true),{initial:false,next:true,'transform.position':[0,4.5],'transform.scale':[1.414,1.414]});
  assert.deepEqual(sample(1000,true),{initial:false,next:true,'transform.position':[0,-142],'transform.scale':[2,2]});
  assert.deepEqual(sample(0,false),sample(375,false));
});
const morph={...document([{id:'node',components:[{type:'org.haiyue.vector-path-morph@1',commands:'MLLLZ',times:[0,1],valueSize:8,values:[0,0,20,0,20,20,0,20,10,0,30,0,20,20,0,20],interpolation:'linear',fill:[1,0,0,1]}]}]),extensionsUsed:['org.haiyue.vector-path-morph@1']};
const cases=[
 {id:'legacy path morph',document:morph,read:r=>[...r._nodes[0].visuals[0].component.geometry.positions]},
 {id:'node opacity effect',document:document([{id:'node',components:[rect()],effects:[{kind:'opacity',opacity:1,opacityTrack:track(1,0)}]}]),read:r=>r._nodes[0].visuals[0].component.effects[0].values[0]},
 ...[false,true].map(stack=>({id:stack?'stack composite expansion':'compact composite expansion',document:document([{id:'mask',components:[rect()]},{id:'node',components:[rect()],composite:stack?{layers:[{kind:'mask',source:'mask',mode:'alpha',expansion:0,expansionTrack:track(0,10)}]}:{kind:'mask',source:'mask',mode:'alpha',expansion:0,expansionTrack:track(0,10)}}]),read:r=>r._nodes[1].visuals[0].component.compositeLayers[0].expansion})),
];
for(const entry of cases)test(`production core samples ${entry.id} without an unrelated transform track`,()=>{
 const animation=parseAnimation(entry.document),owners=[new Entity('ordinary').add(new Transform2D()),new Entity('production').add(new Transform2D())];
 const ordinary=new Animation2DRuntime(owners[0],animation),production=new ProductionCoreStateVisualRuntime(owners[1],animation,[]);
 try{
  const samples=[];
  for(const time of [0,.5,1,.25,0,.5]){ordinary.apply(time,false,1);production.applyAuthoredMixedChannels([],time);assert.deepEqual(entry.read(production),entry.read(ordinary),`time ${time}`);samples.push(entry.read(production));}
  assert.notDeepEqual(samples[1],samples[0]);
 }finally{ordinary.destroy();production.destroy();owners.forEach(owner=>owner.destroy());}
});
test('a truly static production core retains its authored and presentation early returns',()=>{
 const owner=new Entity('static').add(new Transform2D()),runtime=new ProductionCoreStateVisualRuntime(owner,parseAnimation(document([{id:'node',components:[rect()]}])),[]);
 try{for(const time of [0,.25,.5,1,.5,0])runtime.applyAuthoredMixedChannels([],time);assert.equal(runtime.stats.authoredEvaluations,1);}
 finally{runtime.destroy();owner.destroy();}
});
test('public HYA player advances, seeks backwards, and republishes an isolated legacy morph',async()=>{
 const composition={format:'haiyue-composition',version:1,parts:[{id:'core',extension:'org.haiyue.animation-core@1',required:true,requires:[],dependencies:[],document:morph}],targets:[]};
 const player=await createHyaPlayer(composition,{mode:'evaluate',viewport:[64,64],host:{capabilities:new Set(['org.haiyue.animation-core@1']),invalidate(){}}});
 try{player.advance({sequence:1,deltaSeconds:0,viewport:[64,64],dpr:1});const moved=player.advance({sequence:2,deltaSeconds:.5,viewport:[64,64],dpr:1});assert.equal(moved.time,.5);assert.equal(moved.ready,true);assert.equal(moved.changed.geometry,true);const restored=player.seek(0);assert.equal(restored.time,0);assert.equal(restored.changed.geometry,true);}
 finally{player.dispose();}
});

test('local core seek is atomic, isolated from siblings, repeatable and subordinate to whole-player controls', async () => {
  const source = {format:'haiyue-composition', version:1, targets:[], parts:['first','second'].map(id => ({
    id, extension:'org.haiyue.animation-core@1', required:true, requires:[], dependencies:[], document:morph,
  }))};
  const opts = {mode:'evaluate', viewport:[64,64], host:{capabilities:new Set(['org.haiyue.animation-core@1']), invalidate(){}}};
  const on = await createHyaPlayer(source, {...opts,frameTrace:true}), off = await createHyaPlayer(source, opts);
  const request = (sequence,deltaSeconds,animationSeek) => ({sequence,deltaSeconds,viewport:opts.viewport,dpr:1,...(animationSeek && {animationSeek})});
  const times = () => on.lastFrame.trace.timelines.map(t => t.time);
  try {
    for (const value of [request(1,.25),request(2,.125,{part:'second',time:.75}),request(3,.125)]) {
      const traced = on.advance(value), ordinary = off.advance(value);
      const {trace, generation, ...frame} = traced, {generation:other, ...plain} = ordinary;
      assert.deepEqual(frame,plain);
      assert.equal(trace.drawOrder,null);
      assert.equal(on.advance(value),traced);
      assert.ok(Object.isFrozen(trace.timelines[1]));
    }
    assert.deepEqual(times(),[.5,.875]);
    const previous = on.lastFrame;
    assert.throws(() => on.advance(request(4,0,{part:'absent',time:.2})), {code:'E_HYA_RUNTIME_REFERENCE'});
    assert.throws(() => on.advance(request(5,0,{part:'first',time:-1})), {code:'E_HYA_RUNTIME_TIME'});
    assert.equal(on.lastFrame,previous);
    on.pause(); on.advance(request(6,1,{part:'first',time:.125})); assert.deepEqual(times(),[.125,.875]);
    on.resume(); on.setRate(-1); on.advance(request(7,.25)); assert.deepEqual(times(),[0,.625]);
    on.seek(.375); assert.deepEqual(times(),[.375,.375]);
    on.stop(); assert.deepEqual(times(),[0,0]);
    assert.deepEqual(previous.trace.timelines.map(t=>t.time),[.5,.875]);
  } finally {on.dispose();off.dispose();}
});

test('seeking the core during a transition preserves blend progress and publishes its effects exactly once', async () => {
  const stateId = 'org.haiyue.animation-state-machine@2';
  const event = 'marker';
  const state = {format:'haiyue-animation-state-machine@2',extension:stateId,
    channels:[{id:event,family:'event-audio-script',valueKind:'callback',policy:'ownership',effectKind:'event',target:'host',path:'event'}],
    clips:['idle','next'].map(id=>({id,name:id,duration:2,tracks:[]})),
    stateMachines:[{id:'menu',inputs:[],layers:[{id:'base',order:0,
      states:['idle','next'].map(id=>({id,motion:{kind:'clip',clip:id}})),
      transitions:[{id:'entry',from:'@entry',to:'idle',conditionGroups:[],duration:0},
        {id:'blend',from:'idle',to:'next',conditionGroups:[],duration:1,
          effects:['start','complete'].map(phase=>({channel:event,phase,payload:phase}))}]}]}]};
  const source = {format:'haiyue-composition',version:1,targets:[],parts:[
    {id:'core',extension:'org.haiyue.animation-core@1',document:morph,dependencies:[],required:true,requires:[]},
    {id:'logic',extension:stateId,document:state,dependencies:['core'],required:true,requires:[]},
  ]};
  const received = [];
  const player = await createHyaPlayer(source,{mode:'evaluate',viewport:[64,64],frameTrace:true,host:{
    capabilities:new Set([stateId,'org.haiyue.animation-core@1']),invalidate(){},events:events=>received.push(...events),
  }});
  const sample = (sequence,deltaSeconds,animationSeek) => player.advance({sequence,deltaSeconds,viewport:[64,64],dpr:1,...(animationSeek && {animationSeek})});
  try {
    sample(1,0);
    const before = sample(2,.25).trace.machines[0];
    assert.equal(before.layers[0].transitionId,'blend');
    assert.ok(before.layers[0].transitionProgress>0 && before.layers[0].transitionProgress<1);
    const seek = {part:'core',time:1};
    const after = sample(3,0,seek);
    assert.deepEqual(after.trace.machines[0],before);
    assert.equal(sample(3,0,seek),after);
    assert.equal(sample(4,1).trace.machines[0].layers[0].stateId,'next');
    assert.deepEqual(received.map(e=>e.payload),['start','complete']);
  } finally {player.dispose();}
});

test('shared activation windows preserve inclusive ends and reverse seeks',()=>{
  const owner=new Entity('windows').add(new Transform2D());
  const nodes=['a','b'].map(id=>({id,start:.25,duration:.5,components:[rect()]}));
  const runtime=new ProductionCoreStateVisualRuntime(owner,parseAnimation(document(nodes)),[]);
  try {
    for(const t of [0,.25,.5,.75,.76,.75,.25,.24]){
      runtime.applyAuthoredMixedChannels([],t);
      for(const n of runtime._nodes)assert.equal(n.entity.disabled,t<.25||t>.75);
    }
    assert.equal(runtime.stats.authoredEvaluations,5);
  } finally {runtime.destroy();owner.destroy();}
});

test('mutating a reused mixer buffer updates opacity through a transform-only parent',()=>{
  const owner=new Entity('opacity').add(new Transform2D());
  const nodes=[{id:'parent'},{id:'leaf',parent:'parent',components:[rect()]}];
  const runtime=new ProductionCoreStateVisualRuntime(owner,parseAnimation(document(nodes)),[]);
  const binding={id:'opacity',targetId:'parent',path:'opacity',strategy:'continuous'};
  const value=new Float32Array([.25]);
  try {
    for(const [sequence,alpha] of [[1,.25],[2,.75],[3,.25]]){
      value[0]=alpha;
      runtime.applyPose({sequence,mixerTime:0,channels:[{binding,value}],effects:[]});
      assert.equal(runtime._nodesById.get('leaf').visuals[0].color[3],alpha);
    }
  } finally {runtime.destroy();owner.destroy();}
});
