import test from 'node:test';
import assert from 'node:assert/strict';
import { frameTiming } from '../scripts/p4/timing.mjs';
import { loadReferenceFile } from '../scripts/p0/official.mjs';
import { boundPointerGraph } from '../scripts/source-graph.mjs';
import { lowerBoundTimeline } from '../scripts/bound-timeline.mjs';

test('reference load waits for the native bitmap installation and releases a failed file exactly once', async () => {
  const images = new Map([[0, Object.assign(new EventTarget(), { complete:true, naturalWidth:0 })]]);
  const image = Object.assign(new EventTarget(), {complete:false, naturalWidth:0});
  let releases = 0, installed = false, returned = false;
  const file = {unref() { releases++; }};
  const runtime = {images, async load() {
    images.set(1,image);
    image.addEventListener('load', () => { installed = true; }, {once:true});
    return file;
  }};
  const pending = loadReferenceFile(runtime,new Uint8Array(),{}).then(result => {returned = true; return result;});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(returned,false);
  image.dispatchEvent(new Event('load'));
  assert.equal(await pending,file);
  assert.equal(installed,true);
  assert.equal(releases,0);
  images.delete(1);
  const failure = loadReferenceFile(runtime,new Uint8Array(),{});
  await new Promise(resolve => setImmediate(resolve));
  image.dispatchEvent(new Event('error'));
  await assert.rejects(failure,/did not decode/);
  assert.equal(releases,1);
});

test('GPU timing preserves requested features, required limits and unsupported adapter behavior', async () => {
  const timing = frameTiming({},0);
  const calls = [];
  const adapter = {features:new Set(['timestamp-query']),requestDevice(d) { assert.equal(this,adapter);calls.push(d);return 42; }};
  const native = { async requestAdapter(opts) { assert.deepEqual(opts,{powerPreference:'high-performance'});return adapter; } };
  const options = {powerPreference:'high-performance'};
  const probe = await timing.gpuProvider(native).requestAdapter(options);
  const descriptor = {requiredFeatures:['texture-compression-bc'],requiredLimits:{maxBindGroups:4}};
  assert.equal(probe.requestDevice(descriptor),42);
  probe.requestDevice({...descriptor, requiredFeatures:['timestamp-query']});
  assert.deepEqual(calls[0],{...descriptor,requiredFeatures:['texture-compression-bc','timestamp-query']});
  assert.deepEqual(calls[1].requiredFeatures,['timestamp-query']);
  assert.deepEqual(descriptor.requiredFeatures,['texture-compression-bc']);
  adapter.features.clear();
  assert.equal(await timing.gpuProvider(native).requestAdapter(options),adapter);
  assert.equal(await timing.gpuProvider({requestAdapter:async()=>null}).requestAdapter({}),null);
});

test('WebGL clear-only warmup observes the actual context and returns prototype ownership', async () => {
  const saved=Object.getOwnPropertyDescriptor(globalThis,'HTMLCanvasElement');
  let finished=0;
  const gl={getExtension:()=>null,finish:()=>finished++};
  class Canvas { getContext(kind) { return kind === 'webgl2' ? gl : undefined; } }
  Object.defineProperty(globalThis,'HTMLCanvasElement',{value:Canvas,configurable:true});
  const original=Canvas.prototype.getContext;
  try {
    const timing=frameTiming({warmupIterations:1,measuredIterations:1},performance.now());
    const restore=timing.captureWebglContext();
    try {
      assert.equal(new Canvas().getContext('webgl2'),gl);
      await timing.webgl(()=>{},performance.now());
      assert.equal(finished,1);
      assert.deepEqual(timing.result().missing,[]);
    } finally { restore(); }
    assert.equal(Canvas.prototype.getContext,original);
  } finally {
    if (saved) Object.defineProperty(globalThis,'HTMLCanvasElement',saved);
    else delete globalThis.HTMLCanvasElement;
  }
});

const record = (sourceName, fields = {}) => ({visit:{sourceName,neutralObjectId:sourceName},fields});
test('frozen joystick samples saved key values and maps only authored root-space align listeners', () => {
  const keys = [], records = [
    record('LinearAnimation',{name:'motion'}),
    record('LinearAnimation',{name:'xy'}),
    ...[13,14].flatMap(propertyKey => {
      const a = record('KeyFrameDouble',{value:20,interpolationType:1}), b=record('KeyFrameDouble',{value:80,frame:60});
      keys.push(a,b);
      return [record('KeyedObject',{objectId:3}),record('KeyedProperty',{propertyKey}),a,b];
    }),
    record('StateMachine',{name:'Pad'}),record('AnimationState'),record('StateTransition'),
    record('StateMachineListenerSingle',{targetId:4,listenerTypeValue:4}),record('ListenerAlignTarget',{targetId:2}),
  ];
  const entries=[
    {sourceName:'Joystick',componentIndex:1,fields:{parentId:0,xId:1,handleSourceId:2,width:100}},
    {sourceName:'Node',componentIndex:2,fields:{parentId:0,x:10}},
    {sourceName:'Shape',componentIndex:3,transformTarget:true,objectId:'shape',fields:{}},
    {sourceName:'Rectangle',componentIndex:4,objectId:'hit',fields:{width:100,height:50}},
  ];
  const source={entries:keys.map((owner,i)=>({owner,record:record('binding'+i),key:70,property:'p'+i})),
    document:{instances:[{values:{p0:9,p1:8,p2:7,p3:6}}],models:[{properties:[]}],converters:[]},bind() {}};
  const lower = profile => lowerBoundTimeline(source,records,{entries},{animation:'motion'},profile,'candidate');
  const frozen=lower('2.40.0');
  assert.deepEqual(frozen.state.clips[0].tracks[0].keys.map(k=>k.value),[[20,0],[80,0]]);
  assert.equal(frozen.state.stateMachines[0].inputs[0].defaultValue,0.6);
  const graph=()=>boundPointerGraph(records,new Map(entries.map(e=>[e.componentIndex,e])),frozen);
  assert.deepEqual(graph().interaction.listeners[0].actions,[{kind:'state-input',machine:'Pad',input:'handle-2-x',
    value:{source:'pointer-position',axis:'x',range:[-50,50]}}]);
  records.at(-1).fields.preserveOffset = true;
  assert.equal(graph().interaction,undefined);
  assert.equal(graph().warnings.length,1);
  const modern = lower('2.57.1');
  assert(modern.state.stateMachines[0].layers.every(l=>typeof l.weightInput === 'string'));
});
