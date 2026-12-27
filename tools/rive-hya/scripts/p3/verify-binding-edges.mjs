// Exercise model updates through the installed player, including RGBA readback.
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {copyFile,mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {join,dirname,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {referenceBoards} from './binding-edge-boards.mjs';
import {sourceDigest} from '../capability-scan.mjs';
import {convert,sha256} from '../conversion.mjs';
import {RIVE_READER_REGISTRY} from '../../dist/import/index.js';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../../dist/convert/index.js';
import {buildPlayerPreview} from '../p2/player-preview.mjs';
import {prepareBrowser} from '../p0/browser-kit.mjs';

const [repo,engine]=process.argv.slice(2,4).map(v=>resolve(v));
const {runChromeWebGpuFixture}=await import(pathToFileURL(join(engine,'scripts/webgpu-gate/chrome-runner.mjs')));
const root=await mkdtemp(resolve('artifacts/binding-edges-'));
console.log(root);
const preview=await buildPlayerPreview(engine,root);
const {runtime}=await prepareBrowser(root,engine,'2.57.1',preview);
for(const file of ['official','load-file']) await copyFile('scripts/p0/'+file+'.mjs',join(root,file+'.mjs'));
await copyFile(new URL('binding-edge-boards.mjs',import.meta.url),join(root,'binding-edge-boards.mjs'));
await copyFile(new URL('binding-edges-browser.mjs',import.meta.url),join(root,'test.mjs'));

const inputs={};
const soloStates={
  solo_index_test:[0,1,2,2,0,0,0,1,2,0],
  layout_solos:[8,10,1,8],
  data_bind_solo:[0,1,2,2,1,1,0],
  collapsable_data_binding:[0,1,0],
  collapsed_nested_databind:[0,0,1,1,1,1,0,0,0],
};
const solo={};
for (const name of [...Object.keys(referenceBoards),...Object.keys(soloStates),'databind_artboard','image_fit_alignment_2',
  'viewmodel_based_condition','pause_nested_artboard','data_viz_demo']) {
  const bytes=execFileSync('git',['show',RIVE_READER_REGISTRY.publicCommit+':tests/unit_tests/assets/'+(['layout_animation_component_list','layout_solos'].includes(name)?'layout/':'')+name+'.riv'],{cwd:repo,maxBuffer:64*1024*1024});
  const out=await convert(bytes,{},'NOASSERTION','2.57.1','candidate');
  await mkdir(join(root,name),{recursive:true});
  await writeFile(join(root,name,'source.riv'),bytes);
  const missing=out.report.diagnostics.filter(row=>row.message.startsWith('Binding '));
  // The zero-duration probe observes the converter output. Its six auxiliary
  // number ports remain diagnostic and cannot excuse any other binding failure.
  if(name==='interpolation_zero_duration') {
    assert(missing.length<=6);
    assert(missing.every(d=>d.message.includes(' to BindablePropertyNumber ') && d.source.propertyKey===636));
  }
  inputs[name]={archive:sha256(out.packageBytes),input:sha256(bytes),missing:missing.length};
  for(const entry of decodeRiveHyaArchive(out.packageBytes,RIVE_CONVERSION_HARD_LIMITS)) {
    const path=join(root,name,entry.path);
    await mkdir(dirname(path),{recursive:true});
    await writeFile(path,entry.bytes);
  }
}
await writeFile(join(root,'index.html'),'<pre id="result"></pre><script src="./rive.js"></script><script type="module" src="./test.mjs"></script>');
const result=await runChromeWebGpuFixture({root,fixture:'index.html',acceptedStatuses:['captured'],timeoutMs:90000});
const report={inputs,player:preview.evidence.sha256,sourceDigest:sourceDigest(),result};
await writeFile(join(root,'result.json'),JSON.stringify(report,null,2));
for (const name of Object.keys(inputs)) {
  const row=result.rows[name];
  console.log(name,inputs[name].missing,row.error??row.frames.map(f=>f.hash.slice(0,8)));
  assert(!row.error,row.error);
  assert.equal(row.leases,0);
  assert.equal(row.cacheEntries,0);
  assert.deepEqual(row.errors,[]);
  if (Object.hasOwn(soloStates,name)) {
    assert.equal(inputs[name].missing,0,name);
    const choices=row.frames.map(f=>Number(f.states.find(s=>s.startsWith('solo-'))?.split('-').at(-1)));
    assert.deepEqual(choices,soloStates[name],name);
    if (name==='collapsed_nested_databind') {
      assert.deepEqual(row.frames.map(f=>f.values.echo),[777,777,25,25,41,41,41,41,41]);
      assert.deepEqual(row.frames.map(f=>[f.values.neckY,f.values.deepY]),
        choices.map((_,i)=>i<2?[1234,4321]:[-70,-42]));
    } else if (name==='data_bind_solo') {
      assert.deepEqual(row.frames.map(f=>f.values.str),['rect-1','rect-2','rect-3','rect-4','rect-2','unknown','rect-1']);
      assert.equal(row.frames[4].hash,row.frames[5].hash);
      assert.notEqual(row.frames[4].hash,row.frames[6].hash);
    } else {
      const poses=new Map();
      for (const [i,choice] of choices.entries()) {
        const hash=row.frames[i].hash;
        if (poses.has(choice)) assert.equal(poses.get(choice),hash,name);
        poses.set(choice,hash);
      }
      assert.equal(new Set(poses.values()).size,poses.size,name);
    }
    solo[name]={...inputs[name],choices,frames:row.frames.map(({hash,values})=>({hash,values}))};
    continue;
  }
  assert.equal(row.frames.length,3);
  const [before,changed,after]=row.frames;
  if (!['pause_nested_artboard','data_viz_demo','focusable_element','image_binding_with_listener','interpolation_zero_duration'].includes(name)) {
    assert.equal(inputs[name].missing,0,name);
    assert.notEqual(before.hash,changed.hash,name);
  }
  if(name==='image_binding_with_listener' || name==='interpolation_zero_duration')
    assert.notEqual(before.hash,after.hash,name);
  if (name==='image_fit_alignment_2' || name==='layout_animation_component_list')
    assert.equal(after.hash,before.hash,name);
  if (name==='format_number_with_commas') {
    assert(changed.labels.includes('1,234,567.500000'));
    assert(after.labels.includes('-4,321.000000'));
  }
  if (name==='viewmodel_based_condition' || name==='transition_index_condition') {
    assert.notDeepEqual(before.states,changed.states,name);
    assert.notDeepEqual(after.states,changed.states,name);
  }
}

const regressions=[], comparisons={};
for (const name of Object.keys(referenceBoards)) {
  const deltas=result.rows[name].reference;
  console.log(name,deltas);
  assert.equal(deltas.length,3);
  if(name!=='interpolation_zero_duration') assert.equal(inputs[name].missing,0);
  comparisons[name]={...inputs[name],frames:deltas.map(({max,failedPixels})=>({max,failedPixels}))};
  if(!deltas.every(d=>!d.failed && d.max<=2)) regressions.push(name);
}
assert.deepEqual(regressions,[],'Full RGBA differences above 2/255: '+regressions.join(', '));
// Preserve the full run in artifacts and publish a small, reproducible summary only on success.
assert.equal(sourceDigest(),report.sourceDigest);
await writeFile(process.argv[4]??'test/evidence/binding-edges.json',JSON.stringify({
  runtime,sourceDigest:report.sourceDigest,player:report.player,comparisons,solo
},null,2)+'\n');
