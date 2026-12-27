import { captureOfficial } from './official.mjs';
import { captureSDK } from './sdk.js';
import { snapshotPixels } from './render-panels.mjs';

const result = document.querySelector('#result');
async function hash(bytes) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map(n => n.toString(16).padStart(2, '0')).join('');
}
async function compress(raw) {
  const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let bits = '';
  for (let i = 0; i < bytes.length; i += 16384)
    bits += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return btoa(bits);
}
try {
  const id = new URLSearchParams(location.search).get('case');
  if (!/^official-[a-z0-9-]+$/.test(id)) throw Error('Invalid corpus asset');
  const asset = await (await fetch('cases/' + id + '/asset.json')).json();
  rive.RuntimeLoader.setWasmUrl('./rive.wasm');
  rive.RuntimeLoader.setWasmFallbackUrl(null);
  const surfaces = {}, frames = {official:[], sdk:[]}, errors = [];
  for (const [owner, capture] of [['official',captureOfficial], ['sdk',captureSDK]]) {
    for (let replay = 0; replay < asset.replays; replay++) {
      let clock = 0;
      const measured = await capture(asset, asset.steps, async (bytes, width, height, kind, format) => {
        const step = asset.steps[clock++];
        if (width !== step.viewport[0] * step.dpr || height !== step.viewport[1] * step.dpr)
          throw Error('Wrong physical viewport at ' + step.id);
        const raw = snapshotPixels(bytes,width,height,format).raw;
        const sha256 = await hash(raw);
        if (!Object.hasOwn(surfaces,sha256)) surfaces[sha256] = await compress(raw);
        frames[owner].push({replay,step:step.id,width,height,dpr:step.dpr,sha256});
        return {hash:sha256};
      });
      if (measured.error || measured.errors?.length)
        errors.push({owner,replay,error:measured.error,errors:measured.errors});
    }
  }
  result.textContent = JSON.stringify({id,frames,surfaces,errors});
  result.dataset.status='captured';
} catch (error) {
  result.textContent = String(error.stack ?? error);
  result.dataset.status = 'failed';
}
