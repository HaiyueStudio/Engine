// Link the captured browser runs to the packed adapter and the exact input.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {signedControl} from '../../test/fixtures/live-script.mjs';
import {convert,sha256} from '../conversion.mjs';
import {sourceDigest,corpus} from '../capability-scan.mjs';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../../dist/convert/index.js';

const [repo,kit,nativePath,livePath,bakedDir]=process.argv.slice(2);
const json=file=>JSON.parse(readFileSync(file));
const hash=file=>sha256(readFileSync(file));
const {convertRive}=await import(pathToFileURL(resolve(kit,'conversion.mjs')));
const source=signedControl(repo,'draw-motion'), input=sha256(source);
const selection={artboard:'Stage',stateMachine:'Live'};
const digest=sourceDigest(),policy=hash('editor-kit/script-policy.mjs');
assert.equal(hash(join(kit,'script-policy.mjs')),policy);
const packages=[];
for(const [sdkTarget,includeLiveSource] of [['candidate',false],['0.3.0',true]]){
  let report;
  const result=await convertRive(source,selection,[],{sdkTarget,includeLiveSource,
    scriptPolicy:includeLiveSource?'report':'native-only',onScriptDelivery:value=>{report=value;}});
  const riv=decodeRiveHyaArchive(result,RIVE_CONVERSION_HARD_LIMITS).find(f=>f.path==='runtime/source.riv');
  assert.equal(report.liveSourceIncluded,includeLiveSource);
  assert.equal(report.coverage,includeLiveSource?'unmapped':'native');
  assert.equal(!!riv,includeLiveSource);
  if(riv) assert.equal(sha256(riv.bytes),input);
  packages.push({sdkTarget,archive:sha256(result),report});
}
const native=json(nativePath),live=json(livePath);
const baked=json(join(bakedDir,'drawing-report.json')),delivery=json(join(bakedDir,'script-delivery.json'));
const player=json('test/evidence/rig-list.json').player;
assert.equal(native.playerPreview.sha256,player);
const sample=native.cases.find(c=>c.id==='live-callbacks-draw-motion');
assert.equal(sample.inputSha256,input);
const out=await convert(source,selection,'MIT','2.57.1','candidate');
const archive=sha256(out.packageBytes);
assert.equal(sample.hashes.length,2);
assert(sample.hashes.every(h=>h.archive===archive));
const {frames,pixelStatus,status,resourcesClean,state,geometry}=sample.fidelity;
assert.equal(pixelStatus,'passed');
assert.equal(state,'matched-active-names');
assert.equal(geometry,'matched-visible-bounds');
assert(sample.fullPixels.length===7 && sample.fullPixels.every(f=>f.matches && !f.bothEmpty));
assert(resourcesClean && frames.length===7 && frames.every(f=>f.matches && f.maxChannelDelta<=2/255));
assert.equal(live.sourceSha256,corpus.find(c=>c.id==='official-inventory-demo-v2').sha256);
assert(live.packedEditor && live.runs.length===9);
assert.equal(live.sessionSha256,hash('scripts/live-script-session.mjs'));
const runs=live.runs.map(({gesture,frames})=>({gesture,frames:frames.length,distinct:new Set(frames).size}));
assert(runs.every(run=>run.distinct>1));
assert.equal(delivery.coverage,'baked');
assert(delivery.fixedSequenceOnly && delivery.interactive===false);
assert.equal(delivery.sourceSha256,input);
assert.equal(baked.sourceSha256,input);
assert.equal(delivery.hyaSha256,baked.hyaSha256);
for(const runtime of [native.runtime,live.reference,baked.reference.runtime]){
  assert.equal(runtime.version,'2.57.1');
  assert.equal(runtime['rive.wasm'],live.reference['rive.wasm']);
}
const {differences,scriptControl,leases,cacheEntries,distinctReferenceFrames}=baked.replay;
assert.equal(delivery.verifiedFrames,differences.length);
assert.equal(distinctReferenceFrames,9);
assert.equal(differences.length,9);
assert(scriptControl.observed && differences.every(f=>!f.overBudget));
assert.deepEqual([leases,cacheEntries],[0,0]);
const evidence={sourceDigest:digest,policy,player,input,packages,runtime:live.reference,
  native:{raw:hash(nativePath),archive,pixelStatus,state,geometry,overall:status,frames:frames.length,
    maxDelta:Math.max(...frames.map(f=>f.maxChannelDelta))},
  live:{raw:hash(livePath),source:live.sourceSha256,session:live.sessionSha256,runs},
  baked:{raw:hash(join(bakedDir,'drawing-report.json')),delivery,distinctReferenceFrames,
    maxDelta:Math.max(...differences.map(f=>f.maxDelta)),changedWithoutScript:scriptControl.changedFrames.filter(Boolean).length}};
writeFileSync('test/evidence/script-delivery.json',JSON.stringify(evidence,null,2)+'\n');
console.log('Verified native, host runtime and sampled drawing deliveries');
