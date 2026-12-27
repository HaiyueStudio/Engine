// Evaluate this physical PC independently of the repository's two-machine release gate.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFile, writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {sha} from './identity.mjs';

const browsers=['chrome','edge'];
export function evaluatePc(before,current,coverage,requiredChannels){
  assert.equal(current.kind,'rive-workspace-fidelity@1');
  assert.equal(current.captured,16);
  assert.equal(current.samples.length,16);
  assert.equal(current.assets.length,8);
  assert.equal(new Set(current.assets.map(a=>a.id)).size,8);
  assert.deepEqual(current.hardware,before.hardware);
  assert.deepEqual(current.reference,before.reference);
  assert.deepEqual(current.measurement,before.measurement);
  assert.equal(current.kitSha256,coverage.kitSha256);
  assert.equal(current.sdkSha256,coverage.player);
  assert.equal(current.sourceDigest,coverage.sourceDigest);
  assert.equal(coverage.files,644);
  assert.equal(coverage.passed,coverage.compositions);
  assert.equal(coverage.files,coverage.compositions+Object.values(coverage.errors).reduce((a,b)=>a+b,0));
  const {frameSampleCount,measuredIterations,warmupIterations}=current.measurement;
  const rows=[];
  for(const browser of browsers)for(const asset of current.assets){
    const select=r=>r.browser===browser && r.asset===asset.id;
    const prior=before.samples.find(select),row=current.samples.find(select);
    assert(row && prior && row.expected>0 && row.expected===prior.expected);
    assert.equal(row.product,prior.product,'Browser version changed');
    const reference=before.assets.find(a=>a.id===asset.id);
    assert.equal(reference.sha256,asset.sha256);
    assert.equal(reference.scenarioSha256,asset.scenarioSha256);
    const {sdk,official}=row.performance;
    const failures=[];
    if(row.failures.length)failures.push('capture');
    if(row.full?.compared!==row.expected || row.full.passed!==row.expected || row.full.errors?.length)failures.push('full-resolution');
    if(row.samplePassed!==row.expected)failures.push('samples');
    if(!row.resourcesClean || sdk?.leases!==0 || sdk?.cacheEntries!==0)failures.push('resources');
    if(![official,sdk].every(p=>p?.frames===frameSampleCount && p.warmup===warmupIterations &&
      p.gpuSamples===measuredIterations && p.missing?.length===0 && !p.error &&
      [p.cpuP95Ms,p.gpuP95Ms,p.firstFrameMs,p.energyMj,p.peakHeapBytes].every(n=>Number.isFinite(n)&&n>0)))failures.push('measurement');
    if(row.repeatability?.sdk?.status!=='observed'||row.repeatability.sdk.surfaces.length||
       row.repeatability.sdk.samples.length)failures.push('repeatability');
    for(const name of requiredChannels)if(row.channels?.[name]!=='matched-observations')failures.push(name);
    const previous=prior.performance.sdk;
    rows.push({browser,asset:asset.id,expected:row.expected,sampled:row.samplePassed,
      previousFull:prior.full.passed,full:row.full?.passed,compared:row.full?.compared,
      previousCpuP95Ms:previous.cpuP95Ms,cpuP95Ms:sdk?.cpuP95Ms,
      cpuReductionPercent:sdk && 100*(1-sdk.cpuP95Ms/previous.cpuP95Ms),
      officialCpuP95Ms:official?.cpuP95Ms,previousFirstFrameMs:previous.firstFrameMs,firstFrameMs:sdk?.firstFrameMs,
      maxChangedPixels:Math.max(0,...(row.differences??[]).map(d=>d.count)),maxByteDelta:row.maxByteDelta,
      failures,status:failures.length?'failed':'passed'});
  }
  const passed=rows.filter(r=>r.status==='passed').length;
  return {kind:'hya-current-pc-acceptance@1',scope:'one-physical-pc',hardware:current.hardware,
    kitSha256:current.kitSha256,baselineKitSha256:before.kitSha256,
    status:passed===rows.length?'passed':'failed',passed,required:rows.length,
    measurementPolicy:'measured CPU P95 change vs previous run; no absolute latency target specified',
    totals:current.totals,rows};
}

if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [kit,digest,raw,out,previous]=process.argv.slice(2);
  assert(out,'Usage: current-pc.mjs <kit> <digest> <complete device folder> <evidence directory> [previous fidelity.json]');
  const report=join(out,'fidelity.json'),editor=join(out,'editor.json');
  execFileSync(process.execPath,[fileURLToPath(new URL('workspace-report.mjs',import.meta.url)),kit,digest,raw,report,editor],{stdio:'inherit'});
  const baseline=await readFile(previous ?? new URL('../../test/evidence/workspace-fidelity.json',import.meta.url));
  const current=await readFile(report),coverage=await readFile(join(out,'coverage.json'));
  const {requiredTraceChannels}=JSON.parse(await readFile(join(kit,'plan.json')));
  const result=evaluatePc(JSON.parse(baseline),JSON.parse(current),JSON.parse(coverage),requiredTraceChannels);
  const inputs={baseline:sha(baseline),fidelity:sha(current),coverage:sha(coverage),editor:sha(await readFile(editor))};
  await writeFile(join(out,'acceptance.json'),JSON.stringify({...result,inputs},null,2)+'\n');
  console.log('Current PC',result.status,result.passed,'/',result.required);
  if(result.status!=='passed')process.exitCode=1;
}
