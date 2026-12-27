import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir,mkdtemp,writeFile,copyFile,readFile,cp,rm} from 'node:fs/promises';
import ts from 'typescript';
import {resourceFixture} from '../../test/fixtures/resource-shader.mjs';
import {authoredControl} from '../../test/fixtures/authored-control.mjs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {stageReference} from '../p0/browser-kit.mjs';
import {convert,sha256} from '../conversion.mjs';
import {readFrozenRiv} from '../../dist/import/read-riv.js';
import {RIVE_IMPORT_HARD_LIMITS} from '../../dist/import/index.js';
const [upstream,engine]=process.argv.slice(2).map(v=>resolve(v));
const fixture=execFileSync('git',['-c','safe.directory='+upstream.replaceAll('\\','/'),'-C',upstream,'show','621f2a2e295f79a52c5fcf8c617327803f28d3c7:tests/unit_tests/assets/script_string_converter_test.riv'],{maxBuffer:4e6});
const output=await mkdtemp(resolve('artifacts/p3-resource-'));
const root=join(output,'browser');
await mkdir(root);
const runtime=await stageReference(root,'2.57.1');
const parsed=readFrozenRiv(fixture,RIVE_IMPORT_HARD_LIMITS,{});
let tagged=fixture;
const runs=parsed.objects.filter(o=>o.source.name==='TextValueRun');
assert.equal(runs.length,4);
for(let i=runs.length-1;i>=0;i--){
  const name=Buffer.from('Probe'+i),offset=runs[i].terminatorOffset;
  tagged=Buffer.concat([tagged.subarray(0,offset),Buffer.from([4,name.length]),name,tagged.subarray(offset)]);
}
await writeFile(join(root,'named.riv'),tagged);
const converted=await convert(tagged,{},'MIT','2.57.1','candidate');
await writeFile(join(root,'converted.hya'),converted.packageBytes);
const font=parsed.objects.find(o=>o.source.name==='FileAssetContents').properties.find(p=>p.source.name==='bytes').rawBytes;
const attachment={assetId:4,revision:'test-inter',sha256:sha256(font),byteLength:font.length,mimeType:'font/ttf',licenseId:'OFL-1.1',allowedUse:'local qualification'};
const archive=await convert(resourceFixture(),{},id=>id===4?attachment.licenseId:'MIT','2.57.1','candidate','webgl2',false,0,
  {assetManifest:[attachment],allowedHostedOrigins:['https://public.rive.app'],assetResolver:{resolve:()=>({bytes:font,mimeType:attachment.mimeType})}});
await writeFile(join(root,'resources.hya'),archive.packageBytes);
const swatch=resourceFixture(false);
await writeFile(join(root,'swatch.riv'),swatch);
const child=await convert(swatch,{},'MIT','2.57.1','candidate');
await writeFile(join(root,'board.hya'),child.packageBytes);
await writeFile(join(root,'board.json'),JSON.stringify({sha256:sha256(child.packageBytes)}));
const characters={model:'Settings',property:'score',instance:'Default',board:'Stage',actor:'Shape',pad:'Pad',animations:['Idle','Hover','Run'],machine:'Control',layer:'Layer',hover:'Inside',level:'Intensity'};
for (const [id,positions] of [['original',[12,32,64]],['revised',[16,40,80]]]) {
  const output=await convert(authoredControl(characters,{positions}),{artboard:'Stage',stateMachine:'Control'},'MIT','2.57.1','candidate');
  await writeFile(join(root,id+'.hya'),output.packageBytes);
  await writeFile(join(root,id+'.json'),JSON.stringify({sha256:sha256(output.packageBytes)}));
}
await cp('dist',join(root,'dist'),{recursive:true});
await mkdir(join(root,'consumer'));
for(const file of ['package-resources','rive-assets'])
  await copyFile('consumer/'+file+'.mjs',join(root,'consumer',file+'.mjs'));
await copyFile('editor-kit/delivery.mjs',join(root,'delivery.mjs'));
await mkdir(join(root,'scripts'),{recursive:true});
await copyFile('scripts/gpu-canvas.mjs',join(root,'scripts/gpu-canvas.mjs'));
await copyFile('editor-kit/shader-schedule.mjs',join(root,'shader-schedule.mjs'));
const requireEngine=createRequire(join(engine,'package.json'));
const {rollup}=requireEngine('rollup'),{nodeResolve}=requireEngine('@rollup/plugin-node-resolve');
const publicData=await rollup({input:resolve('node_modules/@haiyue/extensions/dist/hya-data.js'),plugins:[nodeResolve({browser:true})]});
try {await publicData.write({file:join(root,'public-data.js'),format:'es',inlineDynamicImports:true});}
finally {await publicData.close();}
const slotBundle=await rollup({input:resolve('editor-kit/artboard-slot.mjs'),plugins:[nodeResolve({browser:true})]});
try {await slotBundle.write({file:join(root,'artboard-slot.mjs'),format:'es',inlineDynamicImports:true});}
finally {await slotBundle.close();}
const sceneBundle=await rollup({input:resolve('scripts/p3/scene-shader-probe.mjs'),plugins:[nodeResolve({browser:true})]});
try {await sceneBundle.write({file:join(root,'scene-shader-probe.mjs'),format:'es',inlineDynamicImports:true});}
finally {await sceneBundle.close();}
for(const name of ['DataBindingRuntime','DataResourceOwner']){
  const relative='extensions/src/animation/interaction/'+name+'.ts';
  const project=resolve('../..');
  const source=await readFile(join(project,relative),'utf8').catch(e=>{
    if(e.code!=='ENOENT') throw e;
    return execFileSync('git',['-c','safe.directory='+project.replaceAll('\\','/'),'-C',project,'show','HEAD:'+relative],{encoding:'utf8'});
  });
  const code=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
  await writeFile(join(root,name+'.js'),code);
}
await copyFile(new URL('resource-script-browser.mjs',import.meta.url),join(root,'test.mjs'));
await writeFile(join(root,'index.html'),'<pre id="result"></pre><script src="./rive.js"></script><script type="module" src="./test.mjs"></script>');
const {runChromeWebGpuFixture}=await import(pathToFileURL(join(engine,'scripts/webgpu-gate/chrome-runner.mjs')));
const observations=await runChromeWebGpuFixture({root,fixture:'index.html',timeoutMs:90000});
const result={runtime,sourceSha256:sha256(fixture),observedSourceSha256:sha256(tagged),archiveSha256:sha256(converted.packageBytes),observations};
await writeFile(join(output,'result.json'),JSON.stringify(result,null,2));
await rm(root,{recursive:true,force:true});
console.log(output,JSON.stringify({pairs:observations.pairs,resources:observations.resourceChecks}));
