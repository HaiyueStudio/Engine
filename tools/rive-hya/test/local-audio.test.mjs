import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {eventAudio} from './fixtures/event-audio.mjs';
import {localAssets} from '../scripts/local-assets.mjs';
import {convert,sha256} from '../scripts/conversion.mjs';
import {decodeRiveHyaArchive,RIVE_CONVERSION_HARD_LIMITS} from '../dist/convert/index.js';

test('local WAV is bound to its timeline cue and verified again before packaging',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'rive-audio-'));
  try {
    let wav;
    const riv=eventAudio(true,1,b=>{wav=b;});
    const digest=sha256(wav);
    const path=join(dir,'assets.json');
    const entry={file:'tone.wav',assetId:0,revision:digest,sha256:digest,byteLength:wav.length,
      mimeType:'audio/wav',licenseId:'MIT',allowedUse:'test'};
    await writeFile(path,JSON.stringify([entry]));
    await writeFile(join(dir,entry.file),wav);
    const importer=await localAssets(path);
    const run=()=>convert(riv,{artboard:'Stage'},'MIT','2.57.1','candidate','webgl2',false,0,importer);
    const result=await run();
    const files=new Map(decodeRiveHyaArchive(result.packageBytes,RIVE_CONVERSION_HARD_LIMITS).map(e=>[e.path,e.bytes]));
    const audio=JSON.parse(Buffer.from(files.get(result.manifest.composition))).parts.find(p=>p.id==='audio-events').document;
    assert.equal(audio.cues[0].resource,audio.resources[0].id);
    assert.equal(sha256(files.get(audio.resources[0].source.uri)),digest);
    wav[wav.length-1]^=1;
    await writeFile(join(dir,entry.file),wav);
    await assert.rejects(run,/integrity|immutable manifest/i);
  } finally {await rm(dir,{recursive:true,force:true});}
});
