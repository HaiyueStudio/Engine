// Compare the actual run strings and derived model leaves, independently
// of text rasterization and viewport placement.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {copyFile,mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import ts from 'typescript';
import {buildPlayerPreview} from '../p2/player-preview.mjs';
import {prepareBrowser} from '../p0/browser-kit.mjs';
import {convert,sha256} from '../conversion.mjs';
import {RIVE_READER_REGISTRY} from '../../dist/import/index.js';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../../dist/convert/index.js';

const [repo,engine]=process.argv.slice(2).map(v=>resolve(v));
const {runChromeWebGpuFixture}=await import(pathToFileURL(join(engine,'scripts/webgpu-gate/chrome-runner.mjs')));
const root=await mkdtemp(resolve('artifacts/computed-bindings-'));
console.log(root);
const preview=await buildPlayerPreview(engine,root);
await prepareBrowser(root,engine,'2.57.1',preview);
const hashes={};
for(const name of ['DataBindingRuntime','DataResourceOwner']) {
  const source=await readFile('../../extensions/src/animation/interaction/'+name+'.ts','utf8');
  hashes[name]=sha256(source);
  const out=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}});
  await writeFile(join(root,name+'.js'),out.outputText);
}
for(const name of ['data_binding_test','data_viz_demo','stateful_multi_property','data_converter_to_number']) {
  const bytes=execFileSync('git',['show',RIVE_READER_REGISTRY.publicCommit+':tests/unit_tests/assets/'+name+'.riv'],
    {cwd:repo,maxBuffer:32*1024*1024});
  const out=await convert(bytes,{},'NOASSERTION','2.57.1','candidate');
  const entries=decodeRiveHyaArchive(out.packageBytes,RIVE_CONVERSION_HARD_LIMITS);
  for(const entry of entries) {
    const path=join(root,name,entry.path);
    await mkdir(join(path,'..'),{recursive:true});
    await writeFile(path,entry.bytes);
  }
  const part=entries.find(e=>e.path==='composition.json');
  const data=JSON.parse(new TextDecoder().decode(part.bytes)).parts.find(p=>p.document.bindings).document;
  await writeFile(join(root,name+'.riv'),bytes);
  await writeFile(join(root,name+'.json'),JSON.stringify(data));
  hashes[name]={input:sha256(bytes),archive:sha256(out.packageBytes)};
}
await copyFile(new URL('computed-bindings-browser.mjs',import.meta.url),join(root,'test.mjs'));
await writeFile(join(root,'index.html'),'<pre id="result"></pre><script src="./rive.js"></script><script type="module" src="./test.mjs"></script>');
const result=await runChromeWebGpuFixture({root,fixture:'index.html',acceptedStatuses:['captured'],timeoutMs:90000});
await writeFile(join(root,'result.json'),JSON.stringify({hashes,result},null,2));
assert(!result.error,result.error);
assert.deepEqual(result.playback,{
  data_binding_test:[true,true,true],stateful_multi_property:[true,true,true],
  data_converter_to_number:[true,true,true],data_viz_demo:[283,253,303]
});
assert.equal(result.formulas,90);
assert.equal(result.totals,3);
assert.equal(result.ports,14);
assert.deepEqual(result.values.map(n=>n-result.values[0]),[0,50,-13]);
assert.equal(result.prefixes,5);
assert.deepEqual(result.differences,[]);
const runtime=JSON.parse(await readFile(join(root,'reference.json'),'utf8'));
const {formulas,totals,values,ports,prefixes}=result;
await writeFile('test/evidence/computed-bindings.json',JSON.stringify({
  commit:RIVE_READER_REGISTRY.publicCommit,player:preview.evidence.sha256,playback:result.playback,runtime,hashes,formulas,totals,values,ports,prefixes
},null,2)+'\n');
console.log('Verified',result.formulas,'formula outputs and',result.totals,'model updates');
