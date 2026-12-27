import assert from 'node:assert/strict';
import test from 'node:test';
import {loadStateMachineV2Modules} from './state-machine-v2-parity-fixture.mjs';

const {runtime} = await loadStateMachineV2Modules();

test('ordered blend history advances only on commit, and reset restores the authored base',()=>{
  const channel = {id:'x',target:'dot',path:'transform.position',family:'transform',policy:'override',valueKind:'number',defaultValue:16};
  const clips = [16,80].map(value=>({id:String(value),duration:1,tracks:[{id:'x',channel:'x',keys:[{time:0,value}]}]}));
  const motion = {kind:'blend-1d',input:'axis',children:clips.map((clip,i)=>({threshold:i*100,motion:{kind:'clip',clip:clip.id}}))};
  const layer = {id:'pose',order:0,states:[{id:'mix',motion}],transitions:[{id:'enter',from:'@entry',to:'mix',conditionGroups:[],duration:0}]};
  const document = {channels:[channel],clips,stateMachines:[{id:'M',inputs:[{id:'axis',type:'number',defaultValue:100}],layers:[layer]}]};
  for (const reset of [false,true]) {
    const player = new runtime.HyaStateMachineRuntimeV2(document,'M',{orderedBlends:[{layer:'pose',state:'mix',reset}]});
    try {
      assert.equal(player.update(0).channels[0].value,80);
      player.setNumber('axis',50);
      const staged = player.prepareFrame(1/60);
      assert.equal(staged.channels[0].value,reset?48:64);
      player.rollbackPreparedFrame(staged);
      assert.equal(player.update(1/60).channels[0].value,reset?48:64);
      assert.equal(player.update(1/60).channels[0].value,reset?48:60);
      player.reset();
      player.setNumber('axis',50);
      assert.equal(player.update(0).channels[0].value,48);
    } finally {player.dispose();}
  }
});
