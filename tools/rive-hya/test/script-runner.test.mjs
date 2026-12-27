import test from 'node:test';
import assert from 'node:assert/strict';
import {createScriptRunner,createHyaScriptHost} from '../editor-kit/script-runner.mjs';

test('host-driven script advances across waits and emits once without a Rive runtime',()=>{
  const values=new Map([['source',4]]), events=[];
  const host={read:(_,p)=>values.get(p.join('/')),write:(_,p,v)=>values.set(p.join('/'),v),emit:n=>events.push(n)};
  const program=[{op:'copy',kind:'number',from:['source'],path:['dest']},{op:'wait',seconds:1},
    {op:'set',kind:'boolean',path:['active'],value:true},{op:'emit',name:'done'}];
  const runner=createScriptRunner(program,host);
  program[0].path[0]='changed';
  assert.equal(runner.advance(0),'running'); assert.equal(values.get('dest'),4);
  assert.equal(runner.advance(.75),'running'); assert.equal(values.has('active'),false);
  assert.equal(runner.advance(.25),'complete'); assert.equal(values.get('active'),true);
  runner.advance(10); assert.deepEqual(events,['done']);
  runner.dispose(); assert.throws(()=>runner.advance(0),/disposed/);
});
test('invalid programs fail before host writes and host failures stop the runner',()=>{
  let writes=0;
  const host={read:()=>NaN,write:()=>{writes++;}};
  assert.throws(()=>createScriptRunner([{op:'set',kind:'number',path:['x'],value:1},{op:'wait',seconds:-1}],host));
  assert.equal(writes,0);
  const runner=createScriptRunner([{op:'copy',kind:'number',path:['x'],from:['y']}],host);
  assert.throws(()=>runner.advance(-1)); assert.equal(runner.state,'ready');
  assert.throws(()=>runner.advance(0),/host value/); assert.equal(runner.state,'failed');
  assert.throws(()=>runner.advance(0),/failed/);
});
test('HYA adapter uses the public transaction port and validates values',()=>{
  const values=new Map([['score',3]]), writes=[];
  const data={read:(_,path)=>values.get(path[0]),run:callback=>{callback({set:(id,path,value)=>{writes.push(id);values.set(path[0],value);}});return 1;}};
  const host=createHyaScriptHost(data,'main');
  const runner=createScriptRunner([{op:'copy',kind:'number',from:['score'],path:['display']}],host);
  assert.equal(runner.advance(0),'complete'); assert.equal(values.get('display'),3); assert.deepEqual(writes,['main']);
  assert.throws(()=>host.write('number',['score'],'bad'));
});
