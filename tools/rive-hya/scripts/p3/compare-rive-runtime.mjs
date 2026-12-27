// Reuse archives from the full regression so the comparison never re-converts
// for a different WASM reference. Run each WASM in its own browser process.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {copyFile,mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {sha256} from '../conversion.mjs';
import {sourceDigest} from '../capability-scan.mjs';
import {RIVE_READER_REGISTRY} from '../../dist/import/index.js';

const args=process.argv.slice(2),check=args[0]==='--check';
const [repo,engine,installed,preview,site,output]=check?args.slice(1):args;
assert(output,'Expected runtime repo, Engine, installed corpus directory, preview directory, kit site and output');
const {runChromeWebGpuFixture}=await import(pathToFileURL(resolve(engine,'scripts/webgpu-gate/chrome-runner.mjs')));
const corpus=JSON.parse(await readFile(join(installed,'report.json')));
assert.equal(corpus.commit,RIVE_READER_REGISTRY.publicCommit);
assert.equal(corpus.sourceDigest,sourceDigest());
assert(corpus.kitSha256 && corpus.unchanged && !corpus.failed);
const root=await mkdtemp(resolve('artifacts/drift-'));
console.log(root);
const report={commit:corpus.commit,sourceDigest:corpus.sourceDigest,player:corpus.player,
  kit:corpus.kitSha256,viewport:[256,256],dpr:1,tolerance:2,inputs:{},runs:{}};
const verified=async(from,to,hash)=>{
  const bytes=await readFile(from);
  assert.equal(sha256(bytes),hash,from);
  await writeFile(to,bytes);
};
for(const id of ['solo_index_test','solo_nested_layout_switch','collapsable_data_binding',
  'collapsed_nested_databind','data_bind_solo','layout_solos']) {
  const row=corpus.cases.find(c=>c.file.endsWith('/'+id+'.riv'));
  const dir=join(root,id),src=join(installed,row.directory);
  await mkdir(dir);
  const source=execFileSync('git',['show',corpus.commit+':'+row.file],{cwd:repo,maxBuffer:32*1024*1024});
  assert.equal(sha256(source),row.input);
  await writeFile(join(dir,'source.riv'),source);
  const manifest=JSON.parse(await readFile(join(src,'manifest.json')));
  await copyFile(join(src,'manifest.json'),join(dir,'manifest.json'));
  for(const item of manifest.files) {
    assert(/^[a-zA-Z0-9_./-]+$/.test(item.path) && !item.path.includes('..') && !item.path.startsWith('/'));
    const target=join(dir,item.path);
    await mkdir(join(target,'..'),{recursive:true});
    await verified(join(src,item.path),target,item.sha256);
  }
  report.inputs[id]={input:row.input,archive:row.archive,composition:manifest.files.find(f=>f.path===manifest.composition).sha256};
}
await verified(join(installed,'sdk.js'),join(root,'sdk.js'),corpus.player);
for(const file of ['official','load-file'])await copyFile('scripts/p0/'+file+'.mjs',join(root,file+'.mjs'));
await copyFile('scripts/p3/rive-drift-browser.mjs',join(root,'test.mjs'));
await writeFile(join(root,'index.html'),'<pre id="result"></pre><script src="./rive.js"></script><script type="module" src="./test.mjs"></script>');
for(const folder of [preview,site]) {
  const runtime=JSON.parse(await readFile(join(folder,'reference.json')));
  for(const file of ['rive.js','rive.wasm'])await verified(join(folder,file),join(root,file),runtime[file]);
  const result=await runChromeWebGpuFixture({root,fixture:'index.html',acceptedStatuses:['captured'],timeoutMs:120000});
  await writeFile(join(root,runtime.version+'.json'),JSON.stringify(result,null,2));
  report.runs[runtime.version]={runtime,rows:result.rows};
  assert.deepEqual(Object.keys(result.rows).sort(),Object.keys(report.inputs).sort());
  for(const [id,row] of Object.entries(result.rows)) {
    if(row.error)console.log(runtime.version,id,row.error.slice(0,125));
    else console.log(runtime.version,id,row.frames.length,'frames, differences (values, pose, pixels)',
      row.frames.filter(f=>f.differentValues.length).length,row.frames.filter(f=>f.rivePose!==f.hyaPose).length,
      row.frames.filter(f=>f.failedPixels).length);
  }
}
assert.equal(Object.keys(report.runs).length,2);
await writeFile(output,JSON.stringify(report,null,2)+'\n');
if(check) {
  const {checkRuntimeRegression}=await import('./runtime-regression.mjs');
  console.log(JSON.stringify(checkRuntimeRegression(report),null,2));
}
