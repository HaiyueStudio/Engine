import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {sha} from '../scripts/p4/identity.mjs';
import {evaluatePc} from '../scripts/p4/current-pc.mjs';

const json=async path=>JSON.parse(await readFile(new URL(path,import.meta.url)));
const baseline=await json('evidence/workspace-fidelity.json');
const coverage=await json('evidence/workspace-coverage.json');
const {requiredTraceChannels}=await json('../scripts/oracle/workload-plan.json');

test('one PC requires both browsers, all eight scenarios and the same installed candidate',()=>{
  const check=(run,report=coverage)=>evaluatePc(baseline,run,report,requiredTraceChannels);
  const result=check(baseline);
  assert.equal(result.required,16);
  assert.equal(result.status,'failed');
  assert(result.rows.every(row=>row.cpuReductionPercent===0));
  assert.throws(()=>check(baseline,{...coverage,player:'unrelated'}));
  const changed=structuredClone(baseline);
  changed.samples.pop();
  assert.throws(()=>check(changed));
  const mismatched=structuredClone(baseline);
  mismatched.assets[0].scenarioSha256='changed';
  assert.throws(()=>check(mismatched));
});

test('sampling cannot mask a full-frame mismatch or missing measurement',()=>{
  const current=structuredClone(baseline);
  const first=current.samples[0];
  first.samplePassed=first.expected;
  first.full.passed=first.expected-1;
  first.performance.sdk.gpuSamples=0;
  first.performance.sdk.leases=1;
  const [row]=evaluatePc(baseline,current,coverage,requiredTraceChannels).rows;
  for(const reason of ['full-resolution','measurement','resources'])assert(row.failures.includes(reason));
  assert(!row.failures.includes('samples'));
});

for(const [dir,previous] of [['current-pc','workspace-fidelity'],['playback-optimization','current-pc/fidelity'],['playback-fixes','playback-optimization/fidelity']])
test('rebuild '+dir+' from its four pinned evidence files',async()=>{
  const {inputs,...decision}=await json('evidence/'+dir+'/acceptance.json');
  const reports={};
  for(const key of ['baseline','fidelity','coverage','editor']){
    const path=key==='baseline'?previous:dir+'/'+key;
    const bytes=await readFile(new URL('evidence/'+path+'.json',import.meta.url));
    assert.equal(sha(bytes),inputs[key],key);
    reports[key]=JSON.parse(bytes);
  }
  const {fidelity,editor}=reports;
  assert.equal(fidelity.editor.evidenceSha256,inputs.editor);
  for(const key of ['sourceDigest','kitSha256','sdkSha256'])assert.equal(fidelity[key],editor[key]);
  assert.deepEqual(decision,evaluatePc(reports.baseline,fidelity,reports.coverage,requiredTraceChannels));
});
