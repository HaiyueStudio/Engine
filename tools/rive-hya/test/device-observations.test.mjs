import {readFile} from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import {pointerOnly} from '../scripts/p4/observations.mjs';
import {vertexPath} from '../scripts/evaluate.mjs';

test('only positive, pointer-exclusive evidence eliminates command receivers',()=>{
  const listener=(type)=>({source:{name:'StateMachineListenerSingle'},properties:type===undefined?[]:
    [{source:{name:'listenerTypeValue'},numberValue:type}]});
  assert(!pointerOnly([]));
  assert(pointerOnly([listener(),listener(4),listener(6)]));
  for(const kind of [5,7,8,13,14,15,16,17,18,null])
    assert(!pointerOnly([listener(),listener(kind)]));
  for(const name of ['FocusNode','TextInput','StateMachineListenerGroup','GamepadListener'])
    assert(!pointerOnly([listener(),{source:{name}}]));
});

test('cubic handles preserve length and direction across quadrants and large float rotations',()=>{
  for(const angle of [0,-0.1,Math.PI/4,Math.PI/2,Math.PI,-Math.PI*2,9.8,1000,999999,1e6,-1e6,Math.fround(3.4e38)]){
    const {values,commands}=vertexPath([{fields:{rotation:angle,outDistance:7}},{fields:{x:1,y:2}}],false);
    assert.equal(commands,'MC');
    assert(Math.abs(values[2]-7*Math.cos(angle))<5e-15);
    assert(Math.abs(values[3]-7*Math.sin(angle))<5e-15);
  }
});


test('device SDK and editor archives match the independently converted inputs',async()=>{
  const read=async name=>JSON.parse(await readFile(new URL('./evidence/playback-fixes/'+name+'.json',import.meta.url)));
  const preview=await read('preview'), installed=await read('coverage'), editor=await read('editor');
  for(const key of ['sourceDigest','files','compositions','passed','clean','errors','remaining','totals'])
    assert.deepEqual(installed[key],preview[key]);
  assert.equal(editor.sourceDigest,installed.sourceDigest);
  assert.equal(editor.kitSha256,installed.kitSha256);
  assert.equal(editor.sdkSha256,installed.player);
  const repeat=await read('repeat');
  assert.equal(new Set(repeat.attempts.map(row=>row.archive)).size,1);
  for(const [run,report] of [['preview',preview],['all',installed]]) {
    const rows=repeat.attempts.filter(row=>row.run===run);
    assert.equal(rows.length,3);
    for(const row of rows){
      assert.equal(row.player,report.player);
      assert(row.passed && row.frames===2 && !row.errors.length && !row.leases && !row.cacheEntries);
    }
  }
  assert.equal(editor.rows.length,8);
  for(const row of editor.rows) {
    assert.equal(row.cli,row.sha256,row.name);
    assert.equal(row.cliBytes,row.bytes,row.name);
  }
});
