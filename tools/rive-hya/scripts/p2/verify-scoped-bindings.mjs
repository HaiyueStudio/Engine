import assert from 'node:assert/strict';
import {copyFile, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {convert, readRiv, sha256} from '../conversion.mjs';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../../dist/convert/index.js';
import {prepareBrowser} from '../p0/browser-kit.mjs';
import {buildPlayerPreview} from './player-preview.mjs';

const [runtime,engine,profile] = process.argv.slice(2);
if (!runtime || !engine) throw Error('Supply rive-runtime and the Engine checkout');
const {runChromeWebGpuFixture} = await import(pathToFileURL(resolve(engine,'scripts/webgpu-gate/chrome-runner.mjs')));
const corpus = JSON.parse(await readFile(new URL('../../test/corpus.json',import.meta.url)));
const out = resolve('artifacts');
await mkdir(out,{recursive:true});
const inventoryProfiles=['icons','inventoryBindings','inventoryText'];
if (profile && ![...inventoryProfiles,'portraits','scopes'].includes(profile)) throw Error('Unknown scoped binding profile');
for (const target of (profile && profile!=='scopes'?['candidate']:['0.3.0','candidate'])) {
  const root = await mkdtemp(join(out,'scope-gpu-'));
  const record = {target,mode:target==='candidate'?'render':'evaluate',files:{}};
  try {
    const preview = target === 'candidate' ? await buildPlayerPreview(resolve(engine),root) : undefined;
    const reference=profile==='icons'?'2.40.0':'2.57.1';
    await prepareBrowser(root,resolve(engine),reference,preview);
    record.reference=reference;
    record.player = preview?.evidence.sha256 ?? target;
    for (const id of (inventoryProfiles.includes(profile)?['official-inventory-demo-v2']:['official-game-menu-ad-police-files',...(preview && profile!=='portraits'?['official-inventory-demo-v2']:[])])) {
      const asset=corpus.find(item=>item.id===id);
      assert.ok(asset,id);
      const name = asset.selection.artboard;
      const bytes = await readRiv(resolve(runtime,'tests/unit_tests/assets',asset.source.split('/').at(-1)));
      assert.equal(sha256(bytes),asset.sha256);
      const result = await convert(bytes,asset.selection,asset.license,reference,target);
      record.files[name] = {source:sha256(bytes),archive:sha256(result.packageBytes)};
      for (const entry of decodeRiveHyaArchive(result.packageBytes,RIVE_CONVERSION_HARD_LIMITS)) {
        const file = join(root,name,entry.path);
        await mkdir(dirname(file),{recursive:true});
        await writeFile(file,entry.bytes);
      }
    }
    await copyFile(new URL('scoped-bindings-browser.mjs',import.meta.url),join(root,'test.mjs'));
    await writeFile(join(root,'index.html'),'<pre id="result" data-target="'+target+'" data-profile="'+(profile??'scopes')+'"></pre><script type="module" src="./test.mjs"></script>');
    const result = await runChromeWebGpuFixture({root,fixture:'index.html',acceptedStatuses:['captured'],timeoutMs:150000});
    const report = join(out,'scope-'+target+'-'+Date.now()+'.json');
    await writeFile(report,JSON.stringify({...record,...result},null,2));
    console.log(report,result.checks);
    const expected=profile==='portraits'?1:profile==='inventoryText'?2:inventoryProfiles.includes(profile)?3:preview?20:2;
    assert.equal(Object.keys(result.checks).length,expected);
    for (const [key,ok] of Object.entries(result.checks)) assert.equal(ok,true,key);
  } finally { await rm(root,{recursive:true,force:true}); }
}
