import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir,mkdtemp,readFile,writeFile,copyFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {buildReference} from './official-gpu-runner.mjs';
import {convert,sha256} from '../conversion.mjs';
import {decodeRiveWgsl} from '../../consumer/rive-assets.mjs';

const repo=resolve(process.argv[2]??'../../../.tmp-rive-runtime-g10'),engine=resolve(process.argv[3]??'../../../Engine');
const out=await mkdtemp(resolve('artifacts/gpu-canvas-')),root=join(out,'browser');
console.log(out);
await mkdir(root);
const reference=await buildReference(repo,out);
const kit=resolve('artifacts/editor-kit/haiyue-research-rive-editor-kit-0.1.4.tgz');
execFileSync('tar',['-xf',kit,'-C',root],{windowsHide:true});
const {convertRive}=await import(pathToFileURL(join(root,'package/conversion.mjs')));
const {rollup}=createRequire(join(engine,'package.json'))('rollup');
const {nodeResolve}=createRequire(join(engine,'package.json'))('@rollup/plugin-node-resolve');
const bundle=await rollup({input:join(root,'package/playback.mjs'),plugins:[nodeResolve({browser:true})],
  onwarn(w,log){if(w.code==='UNRESOLVED_IMPORT')throw Error(w.message);log(w);}});
try{await bundle.write({file:join(root,'playback.mjs'),format:'es',inlineDynamicImports:true});}finally{await bundle.close();}
const checks={},assets={},commands={};
const raw=await reference.open('raw');
try {assert.deepEqual(raw.strings,['init reaches the raw shader op','raw shader op returned 0']);checks.raw=raw.strings;}
finally{raw.close();}
await assert.rejects(reference.open('signed'),e=>{
  checks.legacy=e.message;
  return e.message.includes('unlinked import function rive_gpu_v1.shader_module_new');
});
for(const id of ['raw','signed','grid','texture','nested']) {
  const {bytes}=reference.fixtures.get(id);
  const output=await convert(bytes,{},'NOASSERTION','2.57.1','candidate');
  const ledger=output.manifest.featureLedger.find(f=>f.feature.startsWith('gpu-canvas.'));
  if(id==='raw'||id==='signed') {
    assert(!ledger&&output.report.diagnostics.some(d=>d.message.includes('Wasm entry points')));
    continue;
  }
  assert(ledger);
  const pkg=await convertRive(bytes,{},[],{sdkTarget:'candidate'});
  assets[id]=sha256(pkg);
  await writeFile(join(root,id+'.hya'),pkg);
  const main=await reference.open(id),child=id==='nested'?await reference.open('texture'):null;
  const frames=[],vertices=[];
  try{
    assert.deepEqual((child??main).canvas,[256,256]);
    const count=id==='grid'?60:12;
    for(let i=0;i<count;i++) {
      const delta=i===0?0:i===26?0.375:i%5===0?1/30:1/60;
      const parent=main.advance(delta);
      if(child)assert(parent.childDraw&&parent.childDelta===Math.fround(delta));
      const frame=child?child.advance(parent.childDelta):parent;
      assert(frame.image);
      if(id==='grid') {
        assert.equal(frame.pass.draws.length,16);
        assert.equal(frame.vertices.length,73728);
        vertices.push(frame.vertices);
      }else assert.equal(frame.pass?.draws.length??0,i===0?1:0);
      frames.push({delta,pass:frame.pass});
    }
    checks[id]={logs:main.strings,child:child?.strings,frames:count,commandSha256:sha256(JSON.stringify(frames)),
      verticesSha256:sha256(Buffer.concat(vertices))};
    commands[id]=frames;
    if(vertices.length)await writeFile(join(root,'vertices.bin'),Buffer.concat(vertices));
  }finally{child?.close();main.close();}
}
for(const id of ['grid','texture']) {
  const {assets}=reference.fixtures.get(id).parsed;
  const wgsl=decodeRiveWgsl(assets[0].bytes);
  await writeFile(join(root,id+'.wgsl'),wgsl.code);
  if(id==='texture') await writeFile(join(root,'picture.png'),assets[1].bytes);
}
await writeFile(join(root,'commands.json'),JSON.stringify(commands));
await copyFile(new URL('gpu-canvas-browser.mjs',import.meta.url),join(root,'test.mjs'));
await writeFile(join(root,'index.html'),'<pre id="result"></pre><script type="module" src="./test.mjs"></script>');
const {runChromeWebGpuFixture}=await import(pathToFileURL(join(engine,'scripts/webgpu-gate/chrome-runner.mjs')));
const result=await runChromeWebGpuFixture({root,fixture:'index.html',timeoutMs:90000});
const report={revision:reference.revision,files:reference.hashes,kit:sha256(await readFile(kit)),assets,checks,
  reference:'Official JS runner and original Wasm with test host bindings, synchronous child, independent WebGPU replay',
  tolerance:2,result};
await writeFile(join(out,'result.json'),JSON.stringify(report,null,2));
console.log(result.rows,result.errors);
assert.deepEqual(result.errors,[]);
assert.deepEqual(result.rows.map(r=>r.frames),[60,12,12]);
for(const row of result.rows) assert(row.max<=2&&row.failed===0&&row.scene&&row.released,row.id);
await writeFile('test/evidence/gpu-canvas.json',JSON.stringify({...report,result:{rows:result.rows,errors:result.errors}},null,2)+'\n');
