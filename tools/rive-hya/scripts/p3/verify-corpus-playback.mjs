// Exhaustive smoke check, separate from differential pixel replay.
import assert from 'node:assert/strict';
import {copyFile,mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {join,dirname,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {fixtureBlobs,sourceDigest} from '../capability-scan.mjs';
import {convert,sha256} from '../conversion.mjs';
import {RIVE_READER_REGISTRY} from '../../dist/import/index.js';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../../dist/convert/index.js';
import {buildPlayerPreview} from '../p2/player-preview.mjs';
import {prepareBrowser} from '../p0/browser-kit.mjs';
import {verifyKit} from '../p4/identity.mjs';

const [repo,engine]=process.argv.slice(2,4).map(v=>resolve(v));
const useKit=process.argv[4]==='--kit';
const previous=!useKit && process.argv[4] && JSON.parse(await readFile(process.argv[4],'utf8'));
const retry=previous && new Map(previous.cases.filter(row=>!row.passed).map(row=>[row.file,row.input]));
if(retry) {
  assert.equal(previous.commit,RIVE_READER_REGISTRY.publicCommit);
  assert(retry.size>0);
}
const {runChromeWebGpuFixture}=await import(pathToFileURL(join(engine,'scripts/webgpu-gate/chrome-runner.mjs')));
const root=await mkdtemp(resolve('artifacts/corpus-player-'));
console.log(root);
let player;
if(useKit){
  const [kit,digest]=process.argv.slice(5);
  const manifest=await verifyKit(kit,digest);
  assert(manifest.workspace && manifest.installedSdk?.kind==='installed-candidate');
  assert.equal(manifest.sourceDigest,sourceDigest());
  await copyFile(join(kit,'site/sdk.js'),join(root,'sdk.js'));
  player=sha256(await readFile(join(root,'sdk.js')));
  assert.equal(player,manifest.sdkSha256);
}else{
  const preview=await buildPlayerPreview(engine,root);
  await prepareBrowser(root,engine,'2.57.1',preview);
  player=preview.evidence.sha256;
}
await copyFile(new URL('corpus-playback-browser.mjs',import.meta.url),join(root,'test.mjs'));
const report={frames:[0,1/60],viewport:[128,128],dpr:1,commit:RIVE_READER_REGISTRY.publicCommit,sourceDigest:sourceDigest(),player,
  ...(useKit && {kitSha256:process.argv[6]}),
  scope:retry?'failed cases':'full',rejected:[],cases:[]};
const save=()=>writeFile(join(root,'report.json'),JSON.stringify(report,null,2));
const queue=[];
let batch=0;
async function play(entries) {
  const page='batch-'+batch++;
  await writeFile(join(root,page+'.json'),JSON.stringify(entries.map(e=>e.directory)));
  await writeFile(join(root,page+'.html'),'<pre id="result"></pre><script type="module" src="./test.mjs"></script>');
  let result;
  try {
    result=await runChromeWebGpuFixture({root,fixture:page+'.html',acceptedStatuses:['captured'],timeoutMs:120000});
    assert.deepEqual(result.rows.map(r=>r.directory),entries.map(e=>e.directory));
    const d=result.browserDiagnostics;
    if(d?.exceptionCount || d?.consoleErrorCount || d?.unclassifiedFailureCount) throw Error(JSON.stringify(d).slice(0,500));
  } catch(e) {
    if(entries.length===1) result={rows:[{passed:false,error:e.message.slice(0,400)}]};
    else {
      const mid=Math.ceil(entries.length/2);
      await play(entries.slice(0,mid));await play(entries.slice(mid));return;
    }
  }
  for(const [i,row] of result.rows.entries()) Object.assign(entries[i],row);
  console.log(page,report.cases.length,result.rows.filter(r=>r.passed).length+'/'+entries.length);
  await save();
}
for(const {entry,bytes} of fixtureBlobs(repo,report.commit,'')){
  if(retry && !retry.has(entry.file)) continue;
  if(retry) assert.equal(sha256(bytes),retry.get(entry.file));
  let out,scripts;
  try {out=await convert(bytes,{},'NOASSERTION','2.57.1','candidate','webgl2',false,0,undefined,rows=>{scripts=rows;});}
  catch(e){
    if(!['E_RIVE_UNKNOWN_OBJECT','E_RIVE_UNKNOWN_PROPERTY','E_RIVE_TOC_INVALID','E_RIVE_ASSET_LICENSE'].includes(e.code)) throw e;
    report.rejected.push({file:entry.file,code:e.code});continue;
  }
  assert(out.manifest.composition,entry.file);
  const directory='a'+report.cases.length;
  for(const item of decodeRiveHyaArchive(out.packageBytes,RIVE_CONVERSION_HARD_LIMITS)){
    const path=join(root,directory,item.path);
    await mkdir(dirname(path),{recursive:true});await writeFile(path,item.bytes);
  }
  const diagnostics=out.report.diagnostics.map(d=>d.message);
  assert(Array.isArray(scripts));
  const test={file:entry.file,directory,input:sha256(bytes),archive:sha256(out.packageBytes),scripts,
    diagnostics:diagnostics.length,bindings:diagnostics.filter(m=>m.startsWith('Binding ')).length,
    nested:diagnostics.filter(m=>m.startsWith('Nested machine playback')).length};
  report.cases.push(test);queue.push(test);
  if(queue.length===(retry?8:32)) await play(queue.splice(0));
}
if(queue.length) await play(queue);
report.passed=report.cases.filter(c=>c.passed).length;
report.failed=report.cases.length-report.passed;
report.unchanged=report.sourceDigest===sourceDigest();
if(useKit)assert.equal(sha256(await readFile(join(root,'sdk.js'))),player);
await save();
assert(report.unchanged,'Sources changed during playback');
if(retry) assert.equal(report.cases.length,retry.size);
else {
  assert.equal(report.cases.length+report.rejected.length,644);
  assert(report.cases.length>=614);
}
console.log(report.passed,report.cases.length);
assert.equal(report.passed,report.cases.length,'Playback failures in '+root);
