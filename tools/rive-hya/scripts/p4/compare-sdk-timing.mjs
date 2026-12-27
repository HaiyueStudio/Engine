// Interleave two immutable kits to check whether a timing change repeats.
// These HYA-only measurements never replace rows in the device gate.
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile,writeFile} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {verifyKit} from './identity.mjs';

const [previous,current,output,...ids]=process.argv.slice(2);
// Reverse the order on a second, independent Edge run to balance
// process warmup. This writes a separate report, preserving the first run.
const reverseEdge=ids[0]==='--edge-reverse';
if(reverseEdge)ids.shift();
assert(ids.length,'Supply previous kit, current kit, evidence directory and asset IDs');
const json=async file=>JSON.parse(await readFile(file));
const decision=await json(join(output,'acceptance.json'));
const roots=[previous,current].map(path=>resolve(path));
const hashes=[decision.baselineKitSha256,decision.kitSha256];
const kits=await Promise.all(roots.map((path,i)=>verifyKit(path,hashes[i])));
const plan=await json(join(roots[0],'plan.json'));
assert.deepEqual(await json(join(roots[1],'plan.json')),plan);
const {runChromeWebGpuFixture}=await import(pathToFileURL(join(roots[1],'runner/chrome-runner.mjs')));
const report={kind:'hya-interleaved-timing@1',hashes,measurement:plan.measurement,rows:[]};
for(const browser of reverseEdge?['edge']:['edge','chrome']) {
  const exe=browser==='chrome'?'Google/Chrome/Application/chrome.exe':'Microsoft/Edge/Application/msedge.exe';
  const browserPath=[process.env.ProgramFiles,process.env['ProgramFiles(x86)'],process.env.LOCALAPPDATA]
    .filter(Boolean).map(dir=>join(dir,exe)).find(existsSync);
  assert(browserPath);
  for(const id of ids) {
    const pair=kits.map(kit=>kit.assets.find(asset=>asset.id===id));
    assert(pair.every(Boolean));
    assert.equal(pair[0].sha256,pair[1].sha256);
    assert.equal(pair[0].scenarioSha256,pair[1].scenarioSha256);
    for(const index of reverseEdge?[1,0,0,1]:[0,1,1,0]){
      const sample=await runChromeWebGpuFixture({root:join(roots[index],'site'),fixture:'performance.html',
        browserPath,query:{case:id,owner:'sdk'},timeoutMs:240000,acceptedStatuses:['captured']});
      assert(sample.browserEvidence.nativeBackend && !sample.error && !sample.errors.length);
      assert.equal(sample.frames.length,plan.measurement.frameSampleCount);
      assert.equal(sample.actualWarmup,plan.measurement.warmupIterations);
      assert.equal(sample.gpuSamples,plan.measurement.measuredIterations);
      assert.deepEqual(sample.missing,[]);
      assert.equal(sample.leases,0);
      assert.equal(sample.cacheEntries,0);
      const times=sample.frames.map(frame=>frame.cpuMs);
      const p95=[...times].sort((a,b)=>a-b)[Math.ceil(times.length*0.95)-1];
      report.rows.push({browser,product:sample.browserEvidence.product,id,index,firstFrameMs:sample.firstFrameMs,cpuP95Ms:p95,times});
      console.log(browser,id,index,p95.toFixed(2));
    }
  }
}
await writeFile(join(output,reverseEdge?'edge-reverse.json':'interleaved.json'),JSON.stringify(report,null,2)+'\n');
