import test from 'node:test';
import assert from 'node:assert/strict';
import {compareCase} from '../scripts/p1/results.mjs';

function paired() {
  const asset = {steps:[{id:'0'}], replays:2, audioControl:'isolated-clicks-v1'};
  function run(side) {
    const frames = [3,5,11,17];
    const events = frames.map((frame,i)=>({
      frame, id:'audio-'+i, rate:side==='rive'?48000:44100,
      score:.93, runnerUp:.14, lag:side==='rive'?(i?2049:1):0,
    }));
    const starts = side==='rive' ? [] : frames.map(frame=>({
      frame, offset:0, rate:1, loop:false, state:'running', lead:0,
      frames:2205, sourceRate:44100, sampleRate:48000, durationError:0,
    }));
    return {observations:[{id:'0',audioAssets:5}], audioSchedule:{
      side, frames:1, starts:[], events:[], control:{frames:20,events,starts},
    }};
  }
  const observations = {official:[run('rive'),run('rive')],sdk:[run('hya'),run('hya')]};
  return {left:observations.official[1].audioSchedule, right:observations.sdk[1].audioSchedule,
    compare:()=>compareCase({observations},asset,['audioSchedule']).audioSchedule};
}

test('silent steps require successful positive controls on every replay',()=>{
  const {compare,left,right} = paired();
  assert.deepEqual(compare(),{status:'matched-observations',samples:2,actionOutcomes:{verifiedControlStarts:8}});
  right.control.events[2].runnerUp=.9;
  assert.equal(compare().status,'unobserved');
  right.control.events[2].runnerUp=.1;
  left.control.events.length=0;
  assert.equal(compare().status,'unobserved');
  delete right.control;
  assert.equal(compare().status,'unobserved');
});

test('source order, onset, unexpected playback, clock and duration affect parity',()=>{
  for(const mutate of [
    (a,b)=>b.events.push(b.control.events[0]),
    a=>a.events.push(a.control.events[0]),
    (a,b)=>b.control.events[0].frame++,
    (a,b)=>b.control.events[3].id='another',
    a=>a.control.events[2].lag=0,
    (a,b)=>b.control.starts[1].offset=.01,
    (a,b)=>b.control.starts[1].lead=-129,
    (a,b)=>b.control.starts[1].durationError=2,
    (a,b)=>b.control.starts[1].state='suspended',
  ]) {
    const {compare,left,right} = paired();
    mutate(left,right);
    const result=compare();
    assert.equal(result.status,'different',String(mutate));
    assert.equal(result.replay,1);
  }
});

test('paired control telemetry belongs to both formal replay archives',async()=>{
  const {readFile}=await import('node:fs/promises');
  const report=async name=>JSON.parse(await readFile(new URL('./evidence/pass19/'+name+'.json',import.meta.url)));
  const schedule=await report('schedule'),fidelity=await report('fidelity');
  assert.equal(schedule.kit,fidelity.kitSha256);
  assert.deepEqual(schedule.rows.map(row=>row.browser),['chrome','edge']);
  const asset={steps:Array.from({length:17},(_,i)=>({id:String(i)})),replays:2,audioControl:'isolated-clicks-v1'};
  for(const row of schedule.rows){
    const sample=fidelity.samples.find(s=>s.browser===row.browser && s.asset===schedule.id);
    assert.deepEqual(row.raw,sample.raw.replays);
    assert.equal(row.replays.length,2);
    const runs=side=>row.replays.map(pair=>({audioSchedule:pair[side],
      observations:asset.steps.map(({id})=>({id,audioAssets:5}))}));
    const observations={official:runs('rive'),sdk:runs('hya')};
    const result=compareCase({observations},asset,['audioSchedule']).audioSchedule;
    assert.deepEqual(result,row.result);
    assert.equal(result.samples,34);
    assert.equal(result.actionOutcomes.verifiedControlStarts,8);
  }
});
