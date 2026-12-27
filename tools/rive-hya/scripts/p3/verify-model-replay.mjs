// Reconstruct the exact inputs before recording browser evidence. A retry
// replaces only an errored case under the same player, runtime and workload.
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {corpus,sourceDigest} from '../capability-scan.mjs';
import {convert,readRiv,sha256} from '../conversion.mjs';
import {workloadSteps} from '../oracle/workload-steps.mjs';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../../dist/convert/index.js';

// The runner includes the optional #progress label before the final period.
// Only a fixture timeout with no fidelity result can be replaced by a fresh capture.
function fixtureTimeout(error) {
  const line=error?.split('\n',1)[0]?.trimEnd();
  return /^Error: Timed out waiting for Chrome\/WebGPU fixture result(?: \((?:(?:official|sdk) replay \d+|adapter and auxiliary observations|paint order replay \d+(?: paint-mode-\d+\.riv)?|serialize)\))?\.$/.test(line);
}
const phase=process.argv.includes('--phase');
const [repo,...reports]=process.argv.slice(2).filter(arg=>arg!=='--phase');
assert(repo && reports.length,'Expected <rive-runtime> <full P2 report> [errored case retries...]');
const official=corpus.filter(c=>c.id.startsWith('official-'));
const loads=reports.map(path=>{
  const bytes=readFileSync(path);
  return {data:JSON.parse(bytes),hash:sha256(bytes)};
});
const [{data:base,hash:raw}]=loads;
const prefix=phase?'test/evidence/phase-':'test/evidence/model-';
const player=JSON.parse(readFileSync(prefix+'routes.json')).preview;
const report={runtime:base.runtime,player,sourceDigest:sourceDigest(),raw,cases:[]};
assert.equal(base.runtime.version,'2.40.0');
assert.equal(base.runtime.frozenM07Reference,true);
for(const file of ['rive.js','rive.wasm']) {
  assert.equal(base.runtime[file],sha256(readFileSync(join('scripts/p0/reference/node_modules/@rive-app/webgl2',file))));
}
// Phase replay and whole-corpus playback may run independently. Pin the
// player and converter against the completed pixel probes before publishing.
const evidence=JSON.parse(readFileSync(prefix+(phase?'edges':'coverage')+'.json'));
assert.equal(report.sourceDigest,evidence.sourceDigest);
if(phase) assert.equal(player,evidence.player);
assert.deepEqual(base.cases.map(c=>c.id),official.map(c=>c.id));
const cases=new Map(base.cases.map(c=>[c.id,c]));
for(const {data,hash} of loads) {
  assert.deepEqual(data.runtime,base.runtime);
  assert.equal(data.playerPreview.sha256,player);
  assert.equal(data.sdkPresentation,'shared render target per case');
  assert.equal(data.scope,'Single-device P2 fidelity');
  if(data===base) continue;
  for(const c of data.cases) {
    const failed=cases.get(c.id);
    assert(fixtureTimeout(failed?.error) && !failed.fidelity && !c.error,c.id);
    for(const key of ['scenarioSha256','inputSha256','hashes']) assert.deepEqual(c[key],failed[key]);
    (report.retries??=[]).push({id:c.id,hash,reason:failed.error.split('\n')[0]});
    cases.set(c.id,c);
  }
}
for(const asset of official) {
  const f=cases.get(asset.id);
  const bytes=await readRiv(join(repo,'tests',asset.source.split('/tests/')[1]));
  const scenario=readFileSync(join('scripts/oracle/workloads',asset.id+'.json'));
  assert.equal(sha256(bytes),asset.sha256);
  assert.equal(f.inputSha256,asset.sha256);
  assert.equal(sha256(scenario),f.scenarioSha256);
  const out=await convert(bytes,asset.selection,asset.license,'2.40.0','candidate');
  // These two workloads can pass visually even if an unvisited nested
  // branch was dropped. Check conversion independently of sampled pixels.
  const boundary=['official-inventory-demo-v2','official-eight-planets-grid'].includes(asset.id);
  const diagnostics={};
  if(boundary) for(const {message} of out.report.diagnostics) {
    const reason=['State machine outside selected artboard hierarchy','Inactive state machine on mounted artboard',
      ...(asset.id==='official-inventory-demo-v2'?['Source script asset;', 'Partial native script coverage (',
        'Inactive icon condition ', 'Inactive loader condition ']:[])].find(prefix=>message.startsWith(prefix));
    assert(reason,asset.id+': '+message);
    diagnostics[reason]=(diagnostics[reason]??0)+1;
  }
  const hashes={core:sha256(out.hyaBytes),archive:sha256(out.packageBytes),report:sha256(out.reportBytes)};
  assert.deepEqual(f.hashes,[hashes,hashes],asset.id);
  assert(!f.error,f.error);
  const {expected,passed,status,resourcesClean,frames}=f.fidelity;
  const workload=JSON.parse(scenario);
  const steps=workloadSteps(workload);
  const pairs=Array.from({length:workload.replayCount},(_,i)=>steps.map(s=>[i,s.id])).flat();
  assert.deepEqual(frames.map(s=>[s.replay,s.step]),pairs);
  assert.equal(expected,pairs.length);
  assert.equal(passed,expected);
  assert.equal(status,'passed');
  assert(resourcesClean);
  assert(frames.every(s=>s.matches && s.maxChannelDelta>=0 && s.maxChannelDelta<=2/255));
  const entries=decodeRiveHyaArchive(out.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
  if(boundary) {
    const doc=JSON.parse(new TextDecoder().decode(entries.find(e=>e.path==='composition.json').bytes));
    const {nodes}=doc.parts.find(p=>p.id==='core').document;
    const {clips,channels}=doc.parts.find(p=>p.id==='state-machine').document;
    if(asset.id==='official-eight-planets-grid') {
      const selected=new Map();
      for(const name of ['Mecury','Venus','Earth','Mars','Jupiter','Saturn','Uranus','Neptune','Pluto']) {
        const clip=clips.find(c=>c.name===name);
        const visible=clip.tracks.filter(t=>t.channel.endsWith('-visibility'));
        assert.equal(visible.length,9,name);
        const active=visible.filter(t=>t.keys[0].value);
        assert.equal(active.length,1,name);
        selected.set(name,active[0].channel);
      }
      // These two parent clips both write 8. The child is selected by value.
      assert.equal(selected.get('Pluto'),selected.get('Neptune'));
      assert.equal(new Set(selected.values()).size,8);
      for(const name of ['VenusDefault','VenusIdle','VenusOut','VenusIn'])
        assert.equal(clips.find(c=>c.name===name).tracks.filter(t=>t.channel.endsWith('-visibility')).length,27);
      assert.equal(nodes.filter(n=>n.extensions?.weightedPathV1).length,2);
      assert.equal(channels.filter(c=>c.path.endsWith('.vector.morph')&&c.target.endsWith('::object:00007827')).length,3);
      for(const path of ['transform.position','transform.scale'])
        assert(channels.some(c=>c.path===path && c.target.endsWith('-motion-y')));
    } else {
      const selectors=nodes.filter(n=>n.id.startsWith('category-')&&n.id.endsWith('-choice'));
      assert.equal(selectors.length,18);
      assert(selectors.every(n=>new Set(n.extensions.collectionVariants.map(b=>b.value)).size===9));
      assert.equal(nodes.filter(n=>n.id.endsWith('::object:00023463')).length,9);
      assert(!nodes.some(n=>n.id.includes('::object:00023463::')));
    }
  }
  const playbackFiles=Object.fromEntries(entries.filter(e=>e.path!=='manifest.json' && !e.path.startsWith('report/'))
    .map(e=>[e.path,sha256(e.bytes)]));
  const maxDelta=Math.round(255*Math.max(...frames.map(s=>s.maxChannelDelta)));
  report.cases.push({id:f.id,source:f.inputSha256,scenario:f.scenarioSha256,expected,passed,resourcesClean,maxDelta,playbackFiles,...(boundary && {diagnostics})});
  console.log(f.id,passed,status);
}
assert.equal(sourceDigest(),report.sourceDigest);
writeFileSync(prefix+'replay.json',JSON.stringify(report,null,2)+'\n');
