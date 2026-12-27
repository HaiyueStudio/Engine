import assert from 'node:assert/strict';
import {mkdir,readFile,writeFile,copyFile,mkdtemp,rm} from 'node:fs/promises';
import {resolve,join,dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {convert,sha256} from '../conversion.mjs';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../../dist/convert/index.js';
import {buildPlayerPreview} from '../p2/player-preview.mjs';
import {prepareBrowser} from '../p0/browser-kit.mjs';
import {liveList} from '../../test/fixtures/live-list.mjs';
import {authoredControl,labels} from '../../test/fixtures/authored-control.mjs';
const [engineArg,assetsArg]=process.argv.slice(2);
const engine=resolve(engineArg??'../../../Engine'),assets=resolve(assetsArg??'artifacts/official-rive-3e488f0');
const out=await mkdtemp(resolve('artifacts/artboard-handoff-'));
const root=join(out,'browser');
await mkdir(root);
const preview=await buildPlayerPreview(engine,root);
await copyFile('consumer/package-resources.mjs',join(root,'package-resources.mjs'));
const evidence=await prepareBrowser(root,engine,'2.57.1',preview);
const require=createRequire(join(engine,'package.json'));
const {rollup}=require('rollup'),{nodeResolve}=require('@rollup/plugin-node-resolve');
const bundle=await rollup({input:resolve('editor-kit/artboard-slot.mjs'),plugins:[{name:'preview',resolveId(id){
  if(id==='@haiyue/extensions/hya-player')return preview.file;
}},nodeResolve({browser:true})],onwarn(w,report){if(w.code==='UNRESOLVED_IMPORT')throw Error(w.message);if(w.code!=='CIRCULAR_DEPENDENCY')report(w)}});
try{await bundle.write({file:join(root,'slot.mjs'),format:'es',inlineDynamicImports:true});}finally{await bundle.close()}
const ids={};
async function stage(id,bytes,selection,capacity=0) {
 const result=await convert(bytes,selection,'NOASSERTION','2.57.1','candidate','webgl2',false,capacity);
 const archive=decodeRiveHyaArchive(result.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
 ids[id]={source:sha256(bytes),archive:sha256(result.packageBytes),selection,diagnostics:result.report.diagnostics.map(d=>d.message)};
 for(const item of archive){
   const path=join(root,id,item.path);
   await mkdir(dirname(path),{recursive:true});
   await writeFile(path,item.bytes);
 }
 await writeFile(join(root,id,'source.riv'),bytes);
}
const sources=JSON.parse(await readFile('test/fixtures/artboard-handoff.json','utf8'));
for(const [id,name,machine] of [
 ['list_row_reuse','Main','Main Machine'],['virtualized_artboard_databound_children','Main','State Machine 1'],
 ['databind_external_artboard_main','Main','State Machine 1'],['databind_external_artboard_child','ExternalChild','State Machine 1'],
 ['stateful_artboard_swap','Main','State Machine 1']
]){
 const file=id+'.riv',bytes=await readFile(join(assets,'assets--'+file)).catch(error=>{
   if(error.code!=='ENOENT')throw error;
   return readFile(join(assets,file));
 });
 assert.equal(sha256(bytes),sources.assets[id],file+' differs from '+sources.revision);
 await stage(id,bytes,{artboard:name,stateMachine:machine},id==='list_row_reuse'?2:0);
 if(id==='stateful_artboard_swap') for(const artboard of ['Button','StrokedButton'])
   await stage(artboard,bytes,{artboard,stateMachine:machine});
}
for(const [id,order] of [['forward',[0,1]],['reverse',[1,0]]])await stage(id,liveList(order,false,false,true),{artboard:'Stage'},4);
const names=labels('slot');
for(const [id,positions] of [['a',[16,48,76]],['b',[12,32,64]]])
 await stage(id,authoredControl(names,{positions,transitionDuration:400}),{artboard:names.board,stateMachine:names.machine});
for(const module of ['official','load-file'])await copyFile('scripts/p0/'+module+'.mjs',join(root,module+'.mjs'));
await copyFile('scripts/p3/artboard-handoff-browser.mjs',join(root,'test.mjs'));
await writeFile(join(root,'index.html'),'<pre id="result"></pre><script src="./rive.js"></script><script type="module" src="./test.mjs"></script>');
const {runChromeWebGpuFixture}=await import(pathToFileURL(join(engine,'scripts/webgpu-gate/chrome-runner.mjs')));
console.log(out);
const result=await runChromeWebGpuFixture({root,fixture:'index.html',timeoutMs:90000,acceptedStatuses:['captured']});
await writeFile(join(out,'result.json'),JSON.stringify({evidence,ids,result},null,2));
console.log(JSON.stringify(result.checks));
assert.deepEqual(result.failures,[]);
assert.equal(Object.keys(result.checks).length,9);
for(const id of ['list_row_reuse','virtualized_artboard_databound_children']){
  assert.equal(result.checks[id].length,11);
  assert(result.checks[id].every(f=>f.max<=2 && f.failed===0));
}
await rm(root,{recursive:true,force:true});
