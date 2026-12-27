import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

const bytes=name=>readFileSync(new URL('./evidence/'+name+'.json',import.meta.url));
const read=name=>JSON.parse(bytes('inv15/'+name));
const hash=name=>createHash('sha256').update(bytes(name)).digest('hex');

test('Inventory replay and editor evidence refer to the same installed runtime',()=>{
  const fidelity=read('fidelity'), gate=read('acceptance'), editor=read('editor');
  const all=read('coverage'), delta=read('replay-delta'), compare=read('compare');
  assert.equal(gate.inputs.baseline,hash('drift-fixes/fidelity'));
  assert.equal(gate.inputs.editor,hash('inv15/editor'));
  assert.equal(gate.inputs.coverage,hash('inv15/coverage'));
  assert.equal(gate.inputs.fidelity,hash('inv15/fidelity'));
  assert.equal(delta.baseline,gate.inputs.baseline);
  assert.equal(delta.fidelity,gate.inputs.fidelity);
  for(const key of [gate.kitSha256,editor.kitSha256,all.kitSha256,compare.kit])
    assert.equal(key,fidelity.kitSha256);
  for(const key of [editor.sdkSha256,all.player,compare.player]) assert.equal(key,fidelity.sdkSha256);
  assert.equal(all.compositions,614);
  assert.equal(all.passed,all.compositions);
  assert.equal(fidelity.samples.length,16);
  for(const browser of ['chrome','edge']){
    const row=delta.rows.find(r=>r.browser===browser&&r.asset==='official-inventory-demo-v2');
    const sample=fidelity.samples.find(r=>r.browser===browser&&r.asset===row.asset);
    assert.equal(row.sameReference,sample.expected);
    assert.equal(row.compared,sample.full.compared);
    assert.equal(row.currentPixels,sample.differences.reduce((n,d)=>n+d.count,0));
    assert.ok(row.currentPixels<row.previousPixels);
    assert.equal(sample.samplePassed,sample.expected);
  }
});
