import { captureOfficial } from './official.mjs';
import { captureSDK } from './sdk.js';

const result = document.querySelector('#result');
try {
  const config = await (await fetch('config.json')).json();
  rive.RuntimeLoader.setWasmUrl('./rive.wasm');
  rive.RuntimeLoader.setWasmFallbackUrl(null);
  const { width, height, frames, fps, columns, selection } = config;
  const asset = {
    directory: 'output',
    sourcePath: 'source.riv',
    selection,
    properties: [],
    separateTimeline: true,
    fidelityProbe: true,
  };
  const rows = new Map(config.inputs.map((row) => [row.frame, row]));
  const steps = Array.from({ length: frames }, (_, i) => {
    const row = rows.get(i);
    return {
      id: String(i),
      dt: i ? 1 / fps : 0,
      viewport: [width, height],
      input: row?.inputs ?? [],
      actions: Object.entries(row?.data ?? {}).map(([path, value]) => ({
        id: path,
        kind: 'data-mutation',
        payload: { path, value },
      })),
    };
  });
  function checkRecording(run) {
    if (run.error) throw Error(run.error);
    if (run.observations.length !== steps.length) throw Error('Incomplete official recording');
    for (const [i, frame] of run.observations.entries()) {
      const expected = steps[i];
      if (
        (frame.actions?.length ?? 0) !== expected.actions.length ||
        (frame.pointers?.length ?? 0) !== expected.input.length ||
        frame.actions?.some((a) => a.outcome !== 'written') ||
        frame.pointers?.some((p) => p.outcome !== 'dispatched')
      )
        throw Error('The official runtime could not confirm an authored input at frame ' + frame.id);
    }
  }
  if (config.inputs.length) asset.inspect = true;
  if (config.mode === 'capture') {
    const atlas = document.createElement('canvas');
    atlas.width = columns * (width + 2);
    atlas.height = Math.ceil(frames / columns) * (height + 2);
    const ctx = atlas.getContext('2d');
    let i = 0,
      visible = false;
    const capture = await captureOfficial(asset, steps, async (raw, w, h) => {
      if (w !== width || h !== height) throw Error('Unexpected capture dimensions');
      visible ||= raw.some((a, j) => j % 4 === 3 && a > 0);
      const x = (i % columns) * (w + 2) + 1,
        y = Math.floor(i / columns) * (h + 2) + 1;
      ctx.putImageData(new ImageData(new Uint8ClampedArray(raw), w, h), x, y);
      // Extend one texel on all four sides so linear sampling at the tile border
      // also works when a consumer scales the sprite.
      ctx.drawImage(atlas, x, y, 1, h, x - 1, y, 1, h);
      ctx.drawImage(atlas, x + w - 1, y, 1, h, x + w, y, 1, h);
      ctx.drawImage(atlas, x - 1, y, w + 2, 1, x - 1, y - 1, w + 2, 1);
      ctx.drawImage(atlas, x - 1, y + h - 1, w + 2, 1, x - 1, y + h, w + 2, 1);
      i++;
    });
    checkRecording(capture);
    if (i !== frames || !visible) throw Error('No visible scripted artboard capture');
    result.textContent = JSON.stringify({ png: atlas.toDataURL('image/png').split(',')[1] });
  } else {
    const images = [];
    const reference = await captureOfficial(asset, steps, async (raw) => {
      images.push(raw);
    });
    checkRecording(reference);
    const inputReceipts = reference.observations
      .filter((frame) => frame.actions?.length || frame.pointers?.length)
      .map(({ id, actions, pointers }) => ({ frame: Number(id), actions, pointers }));
    const sha = async (bytes) =>
      Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
        b.toString(16).padStart(2, '0'),
      ).join('');
    const hashes = await Promise.all(images.map(sha));
    const omitted = [],
      changedFrames = [];
    const control = async (raw) => {
      const index = changedFrames.length;
      changedFrames.push((await sha(raw)) !== hashes[index]);
    };
    control.omitEmbeddedAsset = (item, bytes) => {
      const entry = config.scriptAssets.find((s) => s.name === item.name);
      if (!entry || item.isFont || item.isImage || item.isAudio) return false;
      omitted.push(
        sha(Uint8Array.from(bytes)).then((hash) => {
          if (hash !== entry.sha256) throw Error('Script control resource hash mismatch');
          return hash;
        }),
      );
      return true;
    };
    const withoutScripts = await captureOfficial(asset, steps, control);
    if (withoutScripts.error || changedFrames.length !== frames)
      throw Error('Incomplete script omission control');
    const excluded = await Promise.all(omitted);
    let i = 0;
    const differences = [];
    const times = steps.map((s) => ({ ...s, actions: [], input: [] }));
    const replay = await captureSDK(
      { ...asset, inspect: false, separateTimeline: false },
      times,
      async (raw, w, h, _kind, format) => {
        const expected = images[i++];
        if (
          !expected ||
          w !== width ||
          h !== height ||
          raw.length !== w * h * 4 ||
          raw.length !== expected.length ||
          !['rgba8unorm', 'bgra8unorm', 'rgba8unorm-srgb', 'bgra8unorm-srgb'].includes(format)
        )
          throw Error('Invalid HYA readback extent or color format');
        let maxDelta = 0,
          changed = 0;
        for (let p = 0; p < raw.length; p += 4) {
          const a = expected[p + 3];
          let delta = Math.abs(a - raw[p + 3]);
          for (let k = 0; k < 3; k++) {
            const channel = format.startsWith('bgra') ? 2 - k : k;
            delta = Math.max(delta, Math.abs(raw[p + channel] - Math.round((expected[p + k] * a) / 255)));
          }
          maxDelta = Math.max(maxDelta, delta);
          if (delta > 2) changed++;
        }
        differences.push({ pixels: w * h, maxDelta, overBudget: changed });
        return {};
      },
    );
    if (replay.error || replay.errors.length || replay.leases || replay.cacheEntries || i !== frames)
      throw Error(
        JSON.stringify({
          error: replay.error,
          errors: replay.errors,
          leases: replay.leases,
          cache: replay.cacheEntries,
          frames: i,
        }),
      );
    result.textContent = JSON.stringify({
      differences,
      inputReceipts,
      leases: replay.leases,
      cacheEntries: replay.cacheEntries,
      distinctReferenceFrames: new Set(hashes).size,
      frameHashes: hashes,
      scriptControl: {
        omittedAssetHashes: excluded,
        changedFrames,
        observed: excluded.length > 0 && changedFrames.some(Boolean),
      },
    });
  }
  result.dataset.status = 'captured';
} catch (e) {
  result.textContent = String(e.stack ?? e);
  result.dataset.status = 'failed';
}
