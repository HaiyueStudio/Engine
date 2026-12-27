import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {sha} from './identity.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const archive=resolve(process.argv[2]??join(root,'artifacts/editor-kit/haiyue-research-rive-editor-kit-0.1.4.tgz'));
const stage=await mkdtemp(join(root,'artifacts/consumer-check-'));
try {
  const pkg=join(stage,'node_modules/@haiyue-research/rive-editor-kit');
  await mkdir(pkg,{recursive:true});
  execFileSync('tar',['-xzf',archive,'-C',pkg,'--strip-components=1']);
  const fixture=pathToFileURL(join(root,'test/fixtures/editable-field.mjs')).href;
  const source=`import assert from 'node:assert/strict';
import {convertRive} from '@haiyue-research/rive-editor-kit/conversion';
import {openHyaDelivery} from '@haiyue-research/rive-editor-kit/delivery';
import {createScriptRunner,createScriptDrawing} from '@haiyue-research/rive-editor-kit/script-runner';
import {playHyaDelivery} from '@haiyue-research/rive-editor-kit/playback';
import {openLiveSession} from '@haiyue-research/rive-editor-kit/live-script';
import {editableField} from ${JSON.stringify(fixture)};
let inventory;
const bytes=await convertRive(Uint8Array.from(editableField()),{artboard:'Editor',stateMachine:'Input'},[],
  {sdkTarget:'candidate',scriptPolicy:'native-only',onScriptDelivery:report=>{inventory=report;}});
assert.equal(inventory.coverage,'none');
assert.equal(typeof createScriptDrawing,'function');
const delivery=await openHyaDelivery(bytes);
assert(delivery.composition && delivery.core && delivery.dataOptions);
assert.equal(typeof playHyaDelivery,'function'); assert.equal(typeof openLiveSession,'function');
let value=false; const runner=createScriptRunner([{op:'set',kind:'boolean',path:['active'],value:true}],{read(){return value},write(_k,_p,v){value=v}});
assert.equal(runner.advance(0),'complete'); assert.equal(value,true); runner.dispose();
console.log(JSON.stringify({status:'passed',exports:5,convertedBytes:bytes.length}));`;
  await writeFile(join(stage,'consumer.mjs'),source);
  const result=JSON.parse(execFileSync(process.execPath,[join(stage,'consumer.mjs')],{encoding:'utf8',cwd:stage}));
  assert.equal(result.status,'passed');
  console.log(JSON.stringify({...result,archiveSha256:sha(await readFile(archive))}));
} finally {await rm(stage,{recursive:true,force:true});}
