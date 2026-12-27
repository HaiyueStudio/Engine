import assert from 'node:assert/strict';
import {copyFile, cp, mkdir, mkdtemp, rm, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {convert, readRiv, sha256} from '../conversion.mjs';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../../dist/convert/index.js';
import {prepareBrowser} from '../p0/browser-kit.mjs';
import {buildPlayerPreview} from './player-preview.mjs';

const [inventory,scroll,engine,optional,horizontal] = process.argv.slice(2);
const kit=optional==='--horizontal'?undefined:optional;
if (optional==='--horizontal' && !horizontal) throw Error('Supply the horizontal scroll .riv');
if (!engine) throw Error('Supply Inventory .riv, vertical scroll .riv and the Engine checkout');
const out = resolve('artifacts');
await mkdir(out,{recursive:true});
const root = await mkdtemp(join(out,'collection-gpu-'));
const record = {files:{}};
try {
  const preview = await buildPlayerPreview(resolve(engine),root);
  await prepareBrowser(root,resolve(engine),'2.57.1',preview);
  record.player = preview.evidence.sha256;
  if (kit) {
    const {convertRive} = await import(pathToFileURL(resolve(kit,'conversion.mjs')));
    const {openLiveDelivery} = await import(pathToFileURL(resolve(kit,'delivery.mjs')));
    const input=await readRiv(inventory);
    const selection={artboard:'Inventory',stateMachine:'State Machine 1'};
    const archive=await convertRive(input,selection,[],{sdkTarget:'candidate',includeLiveSource:true});
    const cli=await convert(input,selection,'NOASSERTION','2.57.1','candidate','webgl2',true);
    assert.ok(Buffer.from(archive).equals(Buffer.from(cli.packageBytes)),'Editor and CLI delivery bytes differ');
    const modified=Uint8Array.from(archive);
    const sourceOffset=Buffer.from(modified).indexOf(input);
    assert.ok(sourceOffset>=0);
    modified[sourceOffset+input.length-1]^=1;
    await assert.rejects(openLiveDelivery(null,null,modified),/integrity: runtime\/source.riv/);
    record.hosted=sha256(archive);
    await writeFile(join(root,'hosted.hyapkg'),archive);
    await writeFile(join(root,'source.riv'),input);
    await cp(resolve(kit),join(root,'kit'),{recursive:true});
    await copyFile(new URL('compare-live-delivery.mjs',import.meta.url),join(root,'compare-live-delivery.mjs'));
    await mkdir(join(root,'p0'));
    for (const module of ['live-script-session.mjs','p0/load-file.mjs'])
      await copyFile(new URL('../'+module,import.meta.url),join(root,module));
  }
  const files=[['Inventory',inventory],['Artboard',scroll]];
  if (horizontal) files.push(['Artboard',horizontal,'Horizontal']);
  for (const [name,path,directory=name] of files) {
    const bytes = await readRiv(path);
    const result = await convert(bytes,{artboard:name,stateMachine:'State Machine 1'},'MIT','2.57.1','candidate');
    record.files[directory] = {source:sha256(bytes),archive:sha256(result.packageBytes)};
    for (const entry of decodeRiveHyaArchive(result.packageBytes,RIVE_CONVERSION_HARD_LIMITS)) {
      const file = join(root,directory,entry.path);
      await mkdir(dirname(file),{recursive:true});
      await writeFile(file,entry.bytes);
    }
  }
  await copyFile(new URL('native-collections-browser.mjs',import.meta.url),join(root,'test.mjs'));
  await writeFile(join(root,'index.html'),'<pre id="result"'+(horizontal?' data-horizontal':'')+'></pre>'+(kit?'<script src="./rive.js"></script>':'')+'<script type="module" src="./test.mjs"></script>');
  const {runChromeWebGpuFixture} = await import(pathToFileURL(resolve(engine,'scripts/webgpu-gate/chrome-runner.mjs')));
  const result = await runChromeWebGpuFixture({root,fixture:'index.html',acceptedStatuses:['captured'],timeoutMs:150000});
  const report = join(out,'collections-gpu-'+Date.now()+'.json');
  if(result.comparison) {
    for (const [i,image] of result.comparison.samples.entries())
      await writeFile(report.replace('.json',i?'-native.png':'-reference.png'),Buffer.from(image.split(',')[1],'base64'));
    delete result.comparison.samples;
  }
  await writeFile(report,JSON.stringify({...record,...result},null,2));
  console.log(report);
  if (kit) assert.ok(result.comparison?.frames.length && result.comparison.frames.every(f=>f.hostedDifferent===0 && f.textureDifferent===0 && f.modelMatch && f.nativeModelMatch),'Playback differs from original');
  for (const [name,value] of Object.entries(result.checks)) assert.equal(value,true,name);
} finally { await rm(root,{recursive:true,force:true}); }
