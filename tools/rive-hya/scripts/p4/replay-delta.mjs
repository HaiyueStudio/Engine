// Count over-budget pixels separately on frames where the reference bytes
// match the previous run. This diagnostic never changes the gate's verdict.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {gunzipSync} from 'node:zlib';
import {sha} from './identity.mjs';

export function compareReplay(before,after) {
  const key = f => JSON.stringify([f.replay,f.step,f.width,f.height]);
  const byFrame = frames => {
    const mapped = new Map(frames.map(f=>[key(f),f]));
    assert.equal(mapped.size,frames.length,'duplicate frame');
    return mapped;
  };
  const inputs = [before,after].map(({frames,differences})=>({
    official:byFrame(frames.official), sdk:byFrame(frames.sdk), changed:byFrame(differences),
  }));
  const [old,now] = inputs;
  const compared = old.official.size;
  assert(compared>0);
  for (const row of inputs) {
    assert.equal(row.sdk.size,compared);
    assert.equal(row.official.size,compared);
    for (const k of row.changed.keys()) assert(row.sdk.has(k),'unaligned pixel difference');
  }
  const result = {compared, sameReference:0, sameSDK:0, previousPixels:0, currentPixels:0,
    previousPixelsSameReference:0, currentPixelsSameReference:0};
  for (const [k,ref] of old.official) {
    assert(now.official.has(k) && old.sdk.has(k) && now.sdk.has(k),'unaligned replay clocks');
    const a=old.changed.get(k)?.count??0, b=now.changed.get(k)?.count??0;
    result.previousPixels+=a;
    result.currentPixels+=b;
    if (old.sdk.get(k).sha256===now.sdk.get(k).sha256) result.sameSDK++;
    if (ref.sha256===now.official.get(k).sha256) {
      result.sameReference++;
      result.previousPixelsSameReference+=a;
      result.currentPixelsSameReference+=b;
    }
  }
  return result;
}

async function loadFrames(root,row) {
  const {path,sha256}=row.surfaceFile;
  assert.equal(path,row.browser+'-'+row.asset+'.json.gz');
  const bytes=await readFile(join(root,'surfaces',path));
  assert.equal(sha(bytes),sha256);
  const {id,frames}=JSON.parse(gunzipSync(bytes));
  assert.equal(id,row.asset);
  assert.equal(frames.official.length,row.expected);
  return {frames,differences:row.differences};
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  const [baseline,previousRoot,output,currentRoot]=process.argv.slice(2);
  const decision=JSON.parse(await readFile(join(output,'acceptance.json')));
  const previous=await readFile(baseline), current=await readFile(join(output,'fidelity.json'));
  assert.equal(sha(previous),decision.inputs.baseline);
  assert.equal(sha(current),decision.inputs.fidelity);
  const [before,after]=[previous,current].map(bytes=>JSON.parse(bytes));
  const rows=[];
  for (const row of after.samples) {
    const {browser,asset}=row;
    const prior=before.samples.find(x=>x.browser===browser && x.asset===asset);
    const stats=compareReplay(await loadFrames(previousRoot,prior),await loadFrames(currentRoot,row));
    rows.push({browser,asset,...stats});
  }
  const report={baseline:decision.inputs.baseline,fidelity:decision.inputs.fidelity,rows};
  await writeFile(join(output,'replay-delta.json'),JSON.stringify(report,null,2)+'\n');
}
