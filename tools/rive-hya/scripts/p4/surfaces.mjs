import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

export function inspectSurfaces(raw, asset, compareRiveRgba) {
  assert.equal(raw.id, asset.id);
  const blobs = new Map(), metrics = new Map(), seen = new Set();
  function frameMap(owner) {
    const map = new Map();
    for (const f of raw.frames[owner]) {
      const key = f.replay + '/' + f.step;
      assert(!map.has(key), 'Duplicate clock ' + key);
      assert(Number.isInteger(f.replay) && f.replay >= 0 && f.replay < asset.replays);
      const step = asset.steps.find(s=>s.id === f.step);
      assert(step && step.dpr === f.dpr);
      assert.equal(f.width,step.viewport[0]*step.dpr); assert.equal(f.height,step.viewport[1]*step.dpr);
      const size = f.width*f.height*4;
      if (!blobs.has(f.sha256)) {
        const bytes = gunzipSync(Buffer.from(raw.surfaces[f.sha256], 'base64'), {maxOutputLength:size});
        assert.equal(bytes.length,size);
        assert.equal(createHash('sha256').update(bytes).digest('hex'), f.sha256);
        blobs.set(f.sha256,bytes);
      }
      assert.equal(blobs.get(f.sha256).length,size);
      seen.add(f.sha256);
      map.set(key,f.sha256);
    }
    return map;
  }
  const official = frameMap('official'), sdk = frameMap('sdk');
  assert.equal(seen.size,Object.keys(raw.surfaces).length);
  const frames=[];
  for(let replay=0; replay<asset.replays; replay++) for(const step of asset.steps){
    const key = replay+'/'+step.id, a=official.get(key), b=sdk.get(key);
    if (!a || !b) continue;
    const pair = a+'/'+b;
    if (!metrics.has(pair)) metrics.set(pair,compareRiveRgba(blobs.get(a),blobs.get(b)));
    frames.push({replay,step:step.id,...metrics.get(pair)});
  }
  return {expected:asset.steps.length*asset.replays,compared:frames.length,passed:frames.filter(f=>f.matches).length,
    firstDifference:frames.find(f=>!f.matches),uniqueSurfaces:blobs.size,errors:raw.errors,frames};
}
