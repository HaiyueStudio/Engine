import assert from 'node:assert/strict';
import {mkdir,mkdtemp,writeFile,copyFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,basename} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readRiv,sha256} from '../conversion.mjs';
import {stageReference} from '../p0/browser-kit.mjs';

const [runtime,engine]=process.argv.slice(2);
if (!runtime || !engine) throw Error('Supply the Rive runtime checkout and Engine checkout');
const root=await mkdtemp(join(tmpdir(),'rive-icon-light-'));
try {
  const {runChromeWebGpuFixture}=await import(pathToFileURL(resolve(engine,'scripts/webgpu-gate/chrome-runner.mjs')));
  const reference=await stageReference(root,'2.40.0');
  const asset=JSON.parse(await readFile(new URL('../../test/corpus.json',import.meta.url))).find(a=>a.id==='official-inventory-demo-v2');
  const bytes=await readRiv(join(runtime,'tests/unit_tests/assets',basename(asset.source)));
  assert.equal(sha256(bytes),asset.sha256);
  await writeFile(join(root,'source.riv'),bytes);
  for(const name of ['official.mjs','load-file.mjs']) await copyFile(new URL('../p0/'+name,import.meta.url),join(root,name));
  await copyFile(new URL('./icon-light-reference-browser.mjs',import.meta.url),join(root,'probe.mjs'));
  await writeFile(join(root,'index.html'),'<pre id="result"></pre><script src="./rive.js"></script><script type="module" src="./probe.mjs"></script>');
  const outcome=await runChromeWebGpuFixture({root,fixture:'index.html',acceptedStatuses:['captured'],timeoutMs:180000});
  await mkdir('artifacts',{recursive:true});
  await writeFile('artifacts/icon-light-reference.json',JSON.stringify({reference,source:asset.sha256,...outcome},null,2)+'\n');
  const {['Icon Weapon']:weapon,['Icon Shield']:shield,['Icon Tool']:control}=outcome.boards;
  assert.equal(new Set(weapon.map(f=>f.paint.hash)).size,1);
  assert.ok(weapon.slice(1).every(f=>f.states.length===0));
  for(const frames of [shield,control,outcome.boards['Icon QuickUse']]) {
    assert.equal(new Set(frames.slice(0,3).map(f=>f.paint.hash)).size,3);
    assert.ok(frames[3].states.length===0 && frames[3].paint.hash===frames[2].paint.hash);
    assert.equal(frames[4].paint.hash,frames[0].paint.hash);
  }
  for(const [board,frames] of Object.entries(outcome.boards)) {
    assert.deepEqual(frames.map(f=>f.value),[0,1,2,3,0],board+' model round trip');
    assert.ok(frames.every(f=>f.paint.painted>0),board+' visible control');
    console.log(board,frames.map(f=>[f.value,f.states,f.paint.hash.slice(0,8)]));
  }
} finally {await rm(root,{recursive:true,force:true});}
