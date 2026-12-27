import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {eventAudio} from './fixtures/event-audio.mjs';
import {eventAudioDocument,waveFormat} from '../scripts/event-audio.mjs';
import {compileClip,eventDescriptor} from '../scripts/source-graph.mjs';
import {convert} from '../scripts/conversion.mjs';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../dist/convert/index.js';

for (const machine of [false,true]) test('one verified WAV serves the authored cues, machine='+machine,async()=>{
  const result=await convert(eventAudio(machine),{artboard:'Stage'},'MIT','2.40.0','candidate');
  assert.deepEqual(result.report.diagnostics,[]);
  const files=new Map(decodeRiveHyaArchive(result.packageBytes,RIVE_CONVERSION_HARD_LIMITS).map(f=>[f.path,f.bytes]));
  const parts=JSON.parse(Buffer.from(files.get(result.manifest.composition))).parts;
  const audio=parts.find(p=>p.id==='audio-events').document;
  const state=parts.find(p=>p.id==='state-machine').document;
  assert.deepEqual(state.clips.flatMap(c=>c.tracks.flatMap(t=>t.keys.map(k=>[k.time,k.value.name]))),[[.2,'tone'],[.4,'beat']]);
  assert.equal(audio.cues.length,1);
  const [resource]=audio.resources,bytes=files.get(resource.source.uri);
  assert.deepEqual(waveFormat(bytes),{channels:1,sampleRate:8000,frameLength:8000});
  assert.equal(createHash('sha256').update(bytes).digest('hex'),resource.integrity.digest);
  assert.equal(Array.from(files.keys()).filter(p=>p.startsWith('assets/')).length,1);
  assert.equal(waveFormat(bytes.subarray(0,bytes.length-1)),undefined);
});

test('G.711 A-law and mu-law cues retain their sample count, codec bytes and declared fact size',async()=>{
  for (const encoding of [6,7]) {
    const result=await convert(eventAudio(true,encoding),{artboard:'Stage'},'MIT','2.40.0','candidate');
    assert.deepEqual(result.report.diagnostics,[]);
    const files=new Map(decodeRiveHyaArchive(result.packageBytes,RIVE_CONVERSION_HARD_LIMITS).map(f=>[f.path,f.bytes]));
    const audio=JSON.parse(Buffer.from(files.get(result.manifest.composition))).parts.find(p=>p.id==='audio-events');
    const resource=audio.document.resources[0];
    const bytes=Buffer.from(files.get(resource.source.uri));
    assert.equal(bytes.readUInt16LE(20),encoding);
    assert.equal(resource.frameLength,8000);
    bytes.writeUInt32LE(7999,46);
    assert.equal(waveFormat(bytes),undefined);
  }
});

test('duplicate names and custom properties stay on the emitting instance',()=>{
  function board(prefix) {
    const event={objectId:prefix+'::e',componentIndex:1,sourceName:'Event',fields:{name:'beat'}};
    const slots=new Map([[0,{objectId:prefix,fields:{}}],[1,event],...['Number','Boolean','String'].map((kind,i)=>[i+2,
      {sourceName:'CustomProperty'+kind,fields:{parentId:1,name:kind,propertyValue:[0,false,prefix][i]}}])]);
    return eventDescriptor(event,slots);
  }
  const a=board('first'),b=board('second');
  assert.notEqual(a.target,b.target);
  assert.deepEqual(a.properties,{Number:0,Boolean:false,String:'first'});
  assert.deepEqual(b.properties,{Number:0,Boolean:false,String:'second'});
  assert.equal(a.name,b.name);
});

test('event groups preserve nested names, unnamed values and source order independently of direct properties',()=>{
  const event={componentIndex:1,objectId:'evt',sourceName:'Event',fields:{}};
  const member=(sourceName,parentId,name,propertyValue)=>({sourceName,fields:{parentId,name,propertyValue}});
  const slots=new Map([[0,{objectId:'board'}],[1,event],[2,member('CustomPropertyGroup',1,'Options')],
    [3,member('CustomPropertyBoolean',2,'active',false)],[4,member('CustomPropertyGroup',2,'')],
    [5,member('CustomPropertyString',4,'','nested')],[6,member('CustomPropertyString',1,'active','root')]]);
  const data=eventDescriptor(event,slots);
  assert.deepEqual(data.properties,{active:'root'});
  assert.deepEqual(data.propertyGroups,[{name:'Options',properties:{active:false},propertyGroups:[{name:'',properties:{},unnamedProperties:['nested']}]}]);
});
test('unresolved or truncated audio is diagnosed without scheduling an invalid cue',()=>{
  const graph={interaction:{listeners:[{actions:[{kind:'report-event',payload:{audioAsset:0,target:'rive-event/id',scope:'root'}}]}]}};
  for(const assets of [new Map(),new Map([[0,{sourceName:'AudioAsset',volume:1,bytes:new Uint8Array(44)}]])]){
    const warnings=[];assert.equal(eventAudioDocument(graph,assets,warnings),undefined);
    assert.equal(warnings.length,1);assert.equal(warnings[0].objectId,'id');
  }
});

test('two simultaneous callbacks on one target retain separate authored occurrences',()=>{
  const event={target:'rive-event/test',scope:'board',name:'beat',properties:{}},channels=new Map();
  const callbacks=['object:00000007','object:00000008','object:00000009'].map((id,i)=>({id,event,time:i===2?.5:.25}));
  const clip=compileClip({duration:1,curves:[],callbacks},'clip',channels,{},assert.fail);
  assert.equal(channels.size,2);
  assert.deepEqual(clip.tracks.map(t=>t.keys.map(k=>k.time)),[[.25,.5],[.25]]);
  assert.equal(new Set(clip.tracks.map(t=>t.channel)).size,2);
  for (const track of clip.tracks) {
    assert.equal(channels.get(track.channel).target,event.target);
    assert.ok(track.keys.every(k=>k.value===event));
  }
});

test('state entry, exit and transition completion preserve ownership and bundle their audio',async()=>{
  const r=await convert(eventAudio('state-effects'),{artboard:'Stage',stateMachine:'Playback'},'MIT','2.57.1','candidate');
  const files=decodeRiveHyaArchive(r.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
  const doc=JSON.parse(Buffer.from(files.find(f=>f.path==='composition.json').bytes));
  const state=doc.parts.find(p=>p.id==='state-machine').document;
  const audio=doc.parts.find(p=>p.id==='audio-events').document;
  const layer=state.stateMachines[0].layers[0], first=layer.states[0];
  assert.equal(layer.transitions.find(t=>t.from==='@entry').effects[0].payload.name,'tone');
  assert.equal(first.entryEffects,undefined);
  assert.equal(first.exitEffects[0].payload.properties.score,7);
  const t=layer.transitions.find(t=>t.from===first.id);
  assert.equal(t.effects[0].phase,'complete');
  assert.equal(t.effects[0].payload.name,'beat');
  assert.equal(audio.cues.length,1);
  assert.equal(layer.states[1].entryEffects,undefined);
  assert.equal(state.clips.flatMap(c=>c.tracks).length,0);
});
