import assert from 'node:assert/strict';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {sha} from '../scripts/p4/identity.mjs';
import {repeatability} from '../scripts/p4/collect.mjs';

test('surface and sample variation are attributed independently to each replay owner',()=>{
  const frame=(surface,sample)=>({image:{surfaceSha256:surface.repeat(64),hash:sample.repeat(64)}});
  const initial={observations:[frame('a','b'),frame('c','d')]};
  const changed={observations:[frame('a','b'),frame('e','d')]};
  const plan={steps:[{id:'start'},{id:'end'}],replays:2};
  const capture={cases:{official:[initial,changed],sdk:[initial,initial]}};
  assert.deepEqual(repeatability(capture,plan),{
    official:{status:'observed',surfaces:['end'],samples:[]},
    sdk:{status:'observed',surfaces:[],samples:[]},
  });
  capture.cases.sdk.pop();
  assert.equal(repeatability(capture,plan).sdk.status,'incomplete');
  changed.observations[1]=frame('e','f');
  assert.deepEqual(repeatability(capture,plan).official.samples,['end']);
});

test('editor evidence ties every restored archive and independent CLI comparison to its source',async()=>{
  const json=async path=>JSON.parse(await readFile(new URL(path,import.meta.url)));
  const report=await json('evidence/editor-integration.json');
  const corpus=await json('corpus.json');
  const hash=/^[a-f0-9]{64}$/;
  for(const key of ['kitSha256','sdkSha256','archive','log','sourceDigest'])assert.match(report[key],hash);
  assert.deepEqual(Object.keys(report.packages).sort(),['@haiyue/animation-spec','@haiyue/engine','@haiyue/extensions']);
  assert.equal(report.rows.length,corpus.length);
  assert(report.projectBytes>0 && report.projectBytes<=64*1024*1024);
  let large=0,bytes=0;
  for(const source of corpus){
    const row=report.rows.find(item=>item.name===source.id+'.hyapack');
    assert.equal(row.input,source.sha256);
    assert.deepEqual(row.selection,Object.fromEntries(Object.entries(source.selection).filter(([,v])=>v!=null)));
    assert.match(row.sha256,hash);
    assert.match(row.cli,hash);
    assert(row.bytes>0 && row.bytes<=16*1024*1024);
    bytes+=row.bytes;
    if(row.bytes>5*1024*1024){large++;assert(row.previewPixels>0);}
    if(row.sha256===row.cli)assert.equal(row.bytes,row.cliBytes);
    else {
      assert(row.numericDifferences?.['animation.hya']?.count>0);
      for(const delta of Object.values(row.numericDifferences)){
        assert.equal(delta.float32Differences,0);
        assert(delta.maxAbsolute>=0 && delta.maxAbsolute<=1e-10);
      }
    }
  }
  assert(large>=3 && bytes<=40*1024*1024);
});

test('workspace reports share one installed player and cannot confer formal admission',async()=>{
  const read=name=>readFile(new URL('evidence/'+name+'.json',import.meta.url));
  const editorBytes=await read('editor-integration');
  const editor=JSON.parse(editorBytes),matrix=JSON.parse(await read('workspace-fidelity'));
  const coverage=JSON.parse(await read('workspace-coverage'));
  const scripts=JSON.parse(await read('workspace-script-coverage'));
  assert.equal(matrix.editor.evidenceSha256,sha(editorBytes));
  assert.equal(matrix.sdkSha256,editor.sdkSha256);
  assert.equal(matrix.kitSha256,editor.kitSha256);
  assert.equal(coverage.kitSha256,matrix.kitSha256);
  assert.equal(scripts.report,coverage.report);
  for(const report of [coverage,scripts]){
    assert.equal(report.player,matrix.sdkSha256);
    assert.equal(report.sourceDigest,editor.sourceDigest);
  }
  const sum=values=>values.reduce((a,b)=>a+b,0);
  assert.equal(coverage.files,coverage.passed+sum(Object.values(coverage.errors)));
  assert.equal(coverage.compositions,sum(Object.values(scripts.files)));
  assert.equal(matrix.qualification,'workspace-only');
  assert.equal(matrix.status,'blocked');
  assert.equal(matrix.admitted,0);
  assert.equal(matrix.required,32);
  assert.equal(matrix.captured,matrix.samples.length);
  for(const browser of ['chrome','edge']){
    const rows=matrix.samples.filter(r=>r.browser===browser), totals=matrix.totals[browser];
    assert.deepEqual(rows.map(r=>r.asset),matrix.assets.map(a=>a.id));
    assert.equal(totals.sampled,sum(rows.map(r=>r.samplePassed)));
    assert.equal(totals.full,sum(rows.map(r=>r.full.passed)));
    assert.equal(totals.fullCompared,sum(rows.map(r=>r.expected)));
    assert.equal(totals.clean,rows.length);
    assert.equal(totals.performancePairs,rows.length);
    for(const row of rows){
      assert.equal(row.performance.sdk.leases,0);
      assert.equal(row.performance.sdk.cacheEntries,0);
      assert.equal(row.full.compared,row.expected);
      assert.equal(row.full.passed+row.differences.length,row.expected);
      assert.deepEqual(row.repeatability.sdk,{status:'observed',surfaces:[],samples:[]});
    }
  }
});
