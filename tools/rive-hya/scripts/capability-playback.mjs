import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { sha256 } from './conversion.mjs';

// Preserve a small provenance summary. Browser reports themselves can be hundreds of MB.
export function playbackEvidence(inventoryPath, gpuPath, texturePath) {
  const reports = [];
  function read(path) {
    const data = readFileSync(path);
    reports.push({file:basename(path),sha256:sha256(data)});
    return JSON.parse(data);
  }
  const model = read(inventoryPath), gpu = read(gpuPath), live = read(texturePath);
  assert.equal(model.status,'passed');
  assert.match(model.playerSha256,/^[a-f0-9]{64}$/);
  assert.equal(model.playerSha256,gpu.player);
  assert.equal(model.archiveSha256,gpu.files.Inventory.archive);
  assert.equal(model.sourceSha256,gpu.files.Inventory.source);
  const {frames,viewport,lifecycle} = gpu.comparison;
  assert(lifecycle.disposed && frames.length && model.runs.length && live.cases.length);
  assert(frames.every(f=>f.modelMatch && f.nativeModelMatch && f.hostedDifferent===0 &&
    f.textureDifferent===0 && Number.isInteger(f.nativeDifferent) && f.nativeDifferent>=0 &&
    f.nativeDifferent<=viewport[0]*viewport[1]));
  assert(live.cases.every(c=>c.frames>0 && c.different===0 && c.visible>0));
  const differences = frames.map(f=>f.nativeDifferent);
  return {reports,player:gpu.player,archive:model.archiveSha256,source:model.sourceSha256,
    gestures:model.runs.length,modelFrames:model.runs.reduce((n,r)=>n+r.frames.length,0),
    viewport,frames:frames.length,min:Math.min(...differences),max:Math.max(...differences),
    reference:live.reference,textureSize:live.size,
    textures:live.cases.map(({file,minor,frames})=>({file,minor,frames}))};
}
