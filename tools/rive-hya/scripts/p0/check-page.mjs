import { captureSDK } from './sdk.js';
import { captureOfficial } from './official.mjs';
const result = document.getElementById('result'),
  assets = await (await fetch('assets.json')).json();
rive.RuntimeLoader.setWasmUrl('./rive.wasm');
rive.RuntimeLoader.setWasmFallbackUrl(null);
const hash = async (bytes) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('');
async function measure(bytes, w, h, kind) {
  const bg = bytes.slice(-4);
  let x0 = w,
    y0 = h,
    x1 = -1,
    y1 = -1,
    pixels = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const n = (y * w + x) * 4;
      if (kind === 'motion' ? bytes[n + 3] > 128 && Math.abs(bytes[n] - bg[0]) > 8 : bytes[n + 3] > 64) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
        pixels++;
      }
    }
  return {
    sha256: await hash(bytes),
    background: [...bg],
    bounds: pixels ? [x0, y0, x1 + 1, y1 + 1] : null,
    pixels,
  };
}
const record = { runtime: await (await fetch('reference.json')).json(), cases: {} };
for (const asset of assets) {
  const steps =
    asset.kind === 'grid'
      ? [
          { id: 'authored', values: {} },
          { id: 'initial', values: { column: 1, span: 1 } },
          { id: 'wide', values: { column: 1, span: 2 } },
          { id: 'second', values: { column: 2, span: 1 } },
          { id: 'negative', values: { column: -1, span: 1 } },
          { id: 'restore', values: { column: 1, span: 1 } },
          { id: 'restore-authored', values: { column: 0, span: 0 } },
        ]
      : asset.kind === 'motion'
        ? [
            { id: 'initial', dt: 0, values: {} },
            { id: 'change-x', values: { xStartPos: 100 } },
            { id: 'change-y', values: { yStartPos: 180 } },
            { id: 'restore', values: { xStartPos: 0, yStartPos: 50 } },
            { id: 'advance', dt: 0.25, values: {} },
            { id: 'change-end-x', values: { xEndPos: 400 } },
            { id: 'change-end-y', values: { yEndPos: 370 } },
            { id: 'restore-ends', values: { xEndPos: 250, yEndPos: 250 } },
          ]
        : [{ id: 'first', values: {} }];
  asset.properties =
    asset.kind === 'grid'
      ? ['column', 'span']
      : asset.kind === 'motion'
        ? ['xStartPos', 'yStartPos', 'xEndPos', 'yEndPos']
        : [];
  const row = (record.cases[asset.kind] = { steps });
  for (const name of ['official', ...(asset.kind === 'grid' ? ['observer'] : []), 'sdk']) {
    try {
      row[name] =
        name === 'sdk'
          ? await captureSDK(asset, steps, measure)
          : await captureOfficial(asset, steps, measure, name === 'observer');
    } catch (e) {
      row[name] = { error: e.stack ?? String(e) };
    }
  }
}
result.textContent = JSON.stringify(record);
result.dataset.status = 'captured';
