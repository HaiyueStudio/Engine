import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';
import { convert } from '../conversion.mjs';
import {stageObservations} from './observations.mjs';
import { prepareBrowser,stageReference } from '../p0/browser-kit.mjs';
import { importFrozenRiv } from '../../dist/import/index.js';
import { decodeRiveHyaArchive, RIVE_CONVERSION_HARD_LIMITS } from '../../dist/convert/index.js';
import { validateRiveWorkloadPlan, validateRiveWorkloadScenario } from '../oracle/rive-workload-contract.mjs';
import { workloadSteps } from '../oracle/workload-steps.mjs';
import { sha, fileHashes } from './identity.mjs';

const tool = fileURLToPath(new URL('../../',import.meta.url));
const [reference, buildTools, destination, sdkRoot] = process.argv.slice(2);
if (!destination) throw Error('Usage: prepare.mjs <rive-runtime> <Engine build tools> <new kit directory> [installed candidate SDK root]');
const root = resolve(destination);
function git(directory,...args) {
  const path=resolve(directory).replaceAll('\\','/');
  return execFileSync('git',['-c','safe.directory='+path,'-C',path,...args],{windowsHide:true,maxBuffer:64*1024*1024});
}
const repo = resolve(tool,'../..');
// Workspace runs identify the actual adapter and installed tarballs. Never
// submit an uncommitted run as qualification of its base Git revision.
const workspace=process.argv.includes('--workspace');
if(workspace) assert(sdkRoot && sdkRoot!=='--workspace','Install the integrated SDK first');
function cleanRevision() {
  if(!workspace) assert.equal(git(repo,'status','--porcelain','--untracked-files=normal').length,0,'The candidate must be clean');
  return git(repo,'rev-parse','HEAD').toString().trim();
}
const revision = cleanRevision();
const fingerprint=workspace?(await import('../capability-scan.mjs')).sourceDigest:null;
const sourceDigest=fingerprint?.();
await mkdir(root);
const site=join(root,'site');
await mkdir(site);
const prepared=await prepareBrowser(site,resolve(buildTools),'2.40.0',undefined,sdkRoot);
const orderRuntime=await stageReference(site,'canvas-2.40.0','order-');
const sdkSha256=sha(await readFile(join(site,'sdk.js')));
const corpus=JSON.parse(await readFile(join(tool,'test/corpus.json')));
const plan=JSON.parse(await readFile(join(tool,'scripts/oracle/workload-plan.json')));
assert.equal(validateRiveWorkloadPlan(plan).status,'passed');
assert.equal(corpus.length,8);
const assets=[];
const toJson = (file,value)=>writeFile(file,JSON.stringify(value,null,2)+'\n');
const copy=async (from,to)=>{await mkdir(dirname(to),{recursive:true});await copyFile(from,to);};
for (const name of ['chrome-runner.mjs','allocation-sampling-phase.mjs','completed-fixture-transfer.mjs','chrome-profile-cleanup.ps1']) {
  await mkdir(join(root,'runner'),{recursive:true});
  await writeFile(join(root,'runner',name),git(repo,'show',revision+':scripts/webgpu-gate/'+name));
}
for(const [from,to] of [
  ['p0/official.mjs','site/official.mjs'],['p0/load-file.mjs','site/load-file.mjs'],['p1/browser.mjs','site/browser.mjs'],['p1/render-observation.mjs','site/render-observation.mjs'],
  ...['paint-order.mjs','paint-order.html','image-order-probe.mjs','layer-state-observation.mjs'].map(name=>['p1/'+name,'site/'+name]),
  ['p1/resource-observation.mjs','site/resource-observation.mjs'],
  ['p2/compare-node-geometry.mjs','p2/compare-node-geometry.mjs'],
  ['p1/results.mjs','p1/results.mjs'],['p2/fidelity.mjs','p2/fidelity.mjs'],['p2/render-panels.mjs','site/render-panels.mjs'],
  ['oracle/rive-oracle-channel-contract.mjs','oracle/rive-oracle-channel-contract.mjs'],['oracle/workload-plan.json','plan.json'],
  ...['capture-audio.mjs','audio-output-witness.mjs'].map(name=>['p4/'+name,'site/'+name]),
  ['p4/timing.mjs','site/timing.mjs'],['p4/performance.mjs','site/performance.mjs'],['p4/identity.mjs','identity.mjs'],['p4/device.mjs','device.mjs'],['p4/rows.mjs','rows.mjs'],
]) await copy(join(tool,'scripts',from),join(root,to));
await writeFile(join(site,'index.html'),'<meta charset="utf-8"><pre id="result"></pre><script src="./rive.js"></script><script type="module" src="./browser.mjs"></script>');
await writeFile(join(site,'performance.html'),'<pre id="result"></pre><script type="module" src="./performance.mjs"></script>');
for (const item of corpus) {
  const source=new URL(item.source);
  const match=/^\/rive-app\/rive-runtime\/([a-f0-9]{40})\/(tests\/unit_tests\/assets\/[\w./-]+\.riv)$/.exec(source.pathname);
  assert(source.origin==='https://raw.githubusercontent.com' && match);
  assert.equal(item.license,'MIT');
  assert.equal(item.licenseEvidence,'https://github.com/rive-app/rive-runtime/blob/'+match[1]+'/LICENSE');
  const license=git(reference,'show',match[1]+':LICENSE');
  assert.match(license.toString(),/MIT License/);
  const sourceBytes=await readFile(join(reference,match[2]));
  assert.equal(sha(sourceBytes),item.sha256); assert.equal(sourceBytes.length,item.bytes);
  assert.equal(sha(git(reference,'show',match[1]+':'+match[2])),item.sha256);
  const scenarioBytes=await readFile(join(tool,'scripts/oracle/workloads/'+item.id+'.json'));
  const scenario=JSON.parse(scenarioBytes);
  assert.equal(validateRiveWorkloadScenario(scenario,plan,{expectedAssetId:item.id,expectedRivSha256:item.sha256}).status,'passed');
  assert.deepEqual(scenario.selection,item.selection);
  const out=await convert(sourceBytes,item.selection,item.license,prepared.runtime.version,
    workspace || (prepared.installedSdk && prepared.sdkVersions['@haiyue/extensions'] !== '0.3.0') ? 'candidate' : '0.3.0');
  assert.equal(out.manifest.composition,'composition.json');
  const files=decodeRiveHyaArchive(out.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
  const directory='cases/'+item.id;
  for(const file of files) {
    const path=join(site,directory,file.path); await mkdir(dirname(path),{recursive:true}); await writeFile(path,file.bytes);
  }
  const {ir,report}=await importFrozenRiv(sourceBytes);
  const visits=new Map(report.objects.map(v=>[v.neutralObjectId,v]));
  const objects=new Map(ir.objects.map(o=>[o.id,o]));
  const board=ir.artboards.map(id=>visits.get(id)).find(v=>{
    const field=v.properties.find(p=>p.sourceName==='name')?.neutralFieldIds[0];
    return objects.get(v.neutralObjectId).properties.find(p=>p.id===field)?.value.value===item.selection.artboard;
  });
  assert(board,'Selected board is missing');
  const start=report.objects.indexOf(board)+1;
  const end=report.objects.findIndex((o,i)=>i>=start && o.sourceName==='Artboard');
  await stageObservations(join(site,directory),item,sourceBytes,report.objects.slice(start,end<0?undefined:end),files);
  const scenarioSha256=sha(scenarioBytes);
  await writeFile(join(site,directory,'scenario.json'),scenarioBytes);
  await toJson(join(site,directory,'asset.json'),{
    ...item, observationPath:directory+'/observations.json', measurement:plan.measurement, directory, properties:[], inspect:true, freshReference:true, replays:scenario.replayCount, sourcePath:'/inputs/'+item.id+'.riv',
    ...(item.id==='official-game-menu-ad-police-files' && {audioControl:'isolated-clicks-v1'}),
    initialResources:scenario.initialResources,steps:workloadSteps(scenario),scenarioSha256,linkedModel:board.properties.some(p=>p.sourceName==='viewModelId' && p.neutralFieldIds.length)
  });
  await writeFile(join(root,'CORPUS-LICENSE.txt'),license);
  assets.push({...item,relativePath:match[2],licenseSha256:sha(license),scenarioSha256,hyaSha256:sha(out.packageBytes),
    packageBytes:out.packageBytes.length,officialGzipBytes:gzipSync(sourceBytes,{level:9}).length,
    hyaFilesBytes:files.reduce((n,f)=>n+f.bytes.length,0),hyaGzipPerFileBytes:files.reduce((n,f)=>n+gzipSync(f.bytes,{level:9}).length,0)});
}
assert.equal(cleanRevision(),revision);
// Validate the transitive Node dependencies before shipping a kit to another device.
await import(pathToFileURL(join(root,'rows.mjs')));
await import(pathToFileURL(join(root,'runner/chrome-runner.mjs')));
assert.equal(fingerprint?.(),sourceDigest);
const manifest={kind:'rive-p4-device-kit@1',revision,...(workspace && {workspace:true,sourceDigest}),...prepared,orderRuntime,sdkSha256,assets,files:await fileHashes(root)};
await toJson(join(root,'kit.json'),manifest);
console.log(JSON.stringify({kit:root, revision, kitSha256:sha(await readFile(join(root,'kit.json')))}));
