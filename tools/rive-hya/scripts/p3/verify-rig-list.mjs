import assert from 'node:assert/strict';
import {copyFile,mkdir,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {join,dirname,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {rigList} from '../../test/fixtures/rig-list.mjs';
import {sourceDigest} from '../capability-scan.mjs';
import {convert,sha256} from '../conversion.mjs';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../../dist/convert/index.js';
import {buildPlayerPreview} from '../p2/player-preview.mjs';
import {prepareBrowser} from '../p0/browser-kit.mjs';

const engine=resolve(process.argv[2]);
const {runChromeWebGpuFixture}=await import(pathToFileURL(join(engine,'scripts/webgpu-gate/chrome-runner.mjs')));
const root=await mkdtemp(resolve('artifacts/rig-list-'));
console.log(root);
const preview=await buildPlayerPreview(engine,root);
await prepareBrowser(root,engine,'2.57.1',preview);
const report={sourceDigest:sourceDigest(),player:preview.evidence.sha256,inputs:{}};
for(const name of ['vertical','horizontal']){
  const bytes=rigList(name==='vertical');
  const out=await convert(bytes,{},'NOASSERTION','2.57.1','candidate','webgl2',false,3);
  assert.deepEqual(out.report.diagnostics,[]);
  report.inputs[name]={source:sha256(bytes),archive:sha256(out.packageBytes)};
  for(const entry of decodeRiveHyaArchive(out.packageBytes,RIVE_CONVERSION_HARD_LIMITS)){
    const path=join(root,name,entry.path);
    await mkdir(dirname(path),{recursive:true});
    await writeFile(path,entry.bytes);
  }
}
const runner=await readFile(new URL('../../editor-kit/script-runner.mjs',import.meta.url));
report.runner=sha256(runner);
await writeFile(join(root,'script-runner.mjs'),runner);
await copyFile(new URL('rig-list-browser.mjs',import.meta.url),join(root,'test.mjs'));
await writeFile(join(root,'index.html'),'<pre id="result"></pre><script type="module" src="./test.mjs"></script>');
const result=await runChromeWebGpuFixture({root,fixture:'index.html',acceptedStatuses:['captured'],timeoutMs:90000});
await writeFile(join(root,'result.json'),JSON.stringify(result,null,2));
report.rows=result.rows;
for(const name of Object.keys(report.inputs)){
  const {frames,errors,error,leases,cacheEntries}=report.rows[name];
  assert(!error,error);
  assert.deepEqual([errors,leases,cacheEntries],[[],0,0]);
  assert.equal(frames.length,11);
  const reaches=[[12,28],[12,28],[28,12],[48,12],[48,12],[48,12],[48,12],[48,20,12],[48,12],[12,48],[12,28]];
  for(const [i,f] of frames.entries()){
    const gap=i===0||i>=9?4:10;
    const expected=reaches[i].map((length,j)=>name==='vertical'?[length+1,33+j*(44+gap)]:[length+1+j*(96+gap),33]);
    assert.deepEqual(f.tips,expected,name+' frame '+i);
    assert.equal(f.pixels,36*expected.length);
    if (i) {
      const bar=i===1||i>=9?[255,0,0,255]:[i>=4?255:0,0,255,255];
      const clear=[0,0,0,0], long=i>=3&&i<=8;
      assert.deepEqual(f.overlay,{count:long?3:2,bar,edge:i>=9?bar:clear,circle:[0,255,0,255],
        flag:long?[255,255,255,255]:clear},name+' overlay frame '+i);
    }
    assert(f.ink[7]>0 && f.ink[4]>0);
    assert(f.ink[i>=4&&i<10?5:1]>0);
  }
  assert(frames[7].ink[3]>0);
  assert.notEqual(frames[4].ink[5],frames[5].ink[5]);
  assert.notEqual(frames[5].ink[5],frames[6].ink[5]);
  assert.equal(frames[6].hash,frames[8].hash);
  assert.equal(frames[0].hash,frames[10].hash);
}
assert.equal(report.sourceDigest,sourceDigest());
await writeFile('test/evidence/rig-list.json',JSON.stringify(report,null,2)+'\n');
console.log('Verified horizontal and vertical lists with styled labels and bound FK lengths');
