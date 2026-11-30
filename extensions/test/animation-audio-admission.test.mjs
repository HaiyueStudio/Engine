import assert from 'node:assert/strict';
import test from 'node:test';
import {World,Entity,Transform2D} from '@haiyue/engine';
import {Animation2DComponent,Animation2DSystem,AnimationAudioResources} from '@haiyue/extensions/animation';
import {Animation2DStateMachineComponent,Animation2DStateMachineSystem} from '@haiyue/extensions/hya-state-machine';
import {HYA_STATE_MACHINE_EXTENSION_ID as extensionId} from '@haiyue/animation-spec';

const base={format:'haiyue-animation',version:'1.0',canvas:{width:10,height:10,coordinateSystem:'screen-y-down'},duration:6};
const flush=()=>new Promise(setImmediate);
function sound(index) {
  const wav=Buffer.from('UklGRiYAAABXQVZFZm10IBAAAAABAAEAgLsAAAB3AQACABAAZGF0YQIAAAAAAA==','base64');
  wav.writeInt16LE(index,44);
  return {id:'s'+index,type:'audio',uri:'data:audio/wav;base64,'+wav.toString('base64')};
}
class PCM {sampleRate=48000;numberOfChannels=1;length=1;}
function installGlobal(t,key,value) {
  const original=globalThis[key];globalThis[key]=value;
  t.after(()=>{if(original===undefined)delete globalThis[key];else globalThis[key]=original;});
}
function audioContext(decodeAudioData,start) {
  const param=()=>({setValueAtTime(){},cancelScheduledValues(){}});
  return {sampleRate:48000,currentTime:0,state:'running',destination:{},async resume(){},decodeAudioData,
    createBufferSource(){return {playbackRate:param(),connect(){},disconnect(){},start,stop(){}};},
    createGain(){return {gain:param(),connect(){},disconnect(){}};}};
}
function machineDocument(profile) {
  const node={id:'n',components:[{type:'audio',resource:'s0',...(profile && {playbackProfile:profile})}]};
  const machine={format:'haiyue-animation-state-machine@1',id:'m',name:'M',parameters:[],layers:[{
    id:'base',name:'Base',initialStateId:'idle',states:[{id:'idle',name:'Idle',motion:{kind:'clip',clipId:'idle'},loop:'repeat'}],transitions:[]}]};
  return {...base,resources:[sound(0)],nodes:[node],extensionsUsed:[extensionId],extensionsRequired:[extensionId],
    extensions:{[extensionId]:{clips:[{id:'idle',start:0,duration:1}],stateMachine:machine}}};
}
test('state machines share or own buffered audio across updates, including the implicit profile',async t=>{
  let starts=0;
  const context=audioContext(async()=>new PCM(),()=>starts++);
  installGlobal(t,'AudioBuffer',PCM);
  installGlobal(t,'AudioContext',class {constructor(){return context;}});
  installGlobal(t,'Audio',class {
    paused=true;currentTime=0;duration=1;
    play(){this.paused=false;starts++;return Promise.resolve();}
    pause(){this.paused=true;} removeAttribute(){} load(){}
  });
  for (const profile of [undefined,'buffer','stream']) {
    const doc=machineDocument(profile);
    const world=new World('state audio'), owner=new Entity().addComponent(new Transform2D()).addComponent(new Animation2DStateMachineComponent(doc));
    const borrowed=new AnimationAudioResources({context});
    starts=0;
    try {
      world.addEntity(owner);world.addSystem(new Animation2DStateMachineSystem(profile ? {audioResources:borrowed} : {}));
      world.update(0,0); const first=owner.children[0];await flush();
      world.update(16,16); assert.equal(owner.children.length,1);assert.equal(owner.children[0],first);
      assert.equal(starts,1,profile??'default');
    } finally {world.destroy();}
    assert.equal(borrowed.stats.disposed,false);borrowed.dispose();await flush();
  }
});

test('the fifth distinct WAV plays after any slot opens, and late completion cannot restart a destroyed clip',async t=>{
  installGlobal(t,'AudioBuffer',PCM);
  for(const stopAt of ['playing','waiting','decoding']) {
    const jobs=[],errors=[];let starts=0;
    const context=audioContext(()=>new Promise(resolve=>jobs.push(()=>resolve(new PCM()))),()=>starts++);
    const host=new AnimationAudioResources({context,onError:e=>errors.push(e)});
    const resources=Array.from({length:5},(_,i)=>sound(i));
    const doc={...base,resources,nodes:resources.map(({id},i)=>({id:'n'+i,start:i,duration:.25,components:[{type:'audio',resource:id}]}))};
    const world=new World('timeline'),player=new Animation2DComponent(doc);
    try {
      world.addEntity(new Entity().addComponent(new Transform2D()).addComponent(player));
      world.addSystem(new Animation2DSystem({audioResources:host}));
      world.update(0,0);await flush();
      assert.equal(jobs.length,4);assert.equal(host.stats.pending,4);
      player.seek(4);world.update(4000,0);await flush();
      if(stopAt==='waiting')world.destroy();
      jobs[2]();await flush();
      assert.equal(jobs.length,stopAt==='waiting'?4:5);
      assert.equal(host.stats.pending,stopAt==='waiting'?3:4);
      if(stopAt==='decoding')world.destroy();
      for(const finish of jobs)finish();
      await flush();
      assert.equal(starts,stopAt==='playing'?1:0);
      assert.equal(host.stats.pending,0);assert.deepEqual(errors,[]);
    } finally {world.destroy();host.dispose();}
    assert.equal(host.stats.voices,0);
  }
});

test('a permanently failed buffered sound is counted once by the composition',async()=>{
  const errors=[],host=new AnimationAudioResources({resolve:async()=>{throw Error('audio unavailable');},onError:e=>errors.push(e)});
  const player=new Animation2DComponent({...base,resources:[{id:'a',type:'audio',uri:'sound.wav'}],
    nodes:[{id:'n',components:[{type:'audio',resource:'a'}]}]});
  const world=new World('failed resource');
  try {
    world.addEntity(new Entity().addComponent(new Transform2D()).addComponent(player));world.addSystem(new Animation2DSystem({audioResources:host}));
    world.update(0,0);await flush();world.update(16,16);await flush();
    assert.equal(errors.length,1);assert.equal(player.runtimeStats.failedResourceCount,1);
  } finally {world.destroy();host.dispose();}
});

test('failed visual initialization leaves no child and the same entity can retry',t=>{
  const original=globalThis.Audio;
  let fail=true;
  globalThis.Audio=class {
    paused=true;
    pause(){if(fail){fail=false;throw Error('media reset failed');}}
    play(){return Promise.resolve();}
    removeAttribute(){} load(){}
  };
  t.after(()=>{if(original)globalThis.Audio=original;else delete globalThis.Audio;});
  const world=new World('state retry'),owner=new Entity().addComponent(new Transform2D())
    .addComponent(new Animation2DStateMachineComponent(machineDocument('stream')));
  try {
    world.addEntity(owner);world.addSystem(new Animation2DStateMachineSystem());
    assert.throws(()=>world.update(0,0),/media reset failed/);
    assert.equal(owner.children.length,0);
    world.update(0,0);world.update(16,16);
    assert.equal(owner.children.length,1);
  } finally {world.destroy();}
});
