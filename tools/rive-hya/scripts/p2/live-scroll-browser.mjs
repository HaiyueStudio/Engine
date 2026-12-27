import { openLiveSession } from './live-script-session.mjs';

const result = document.querySelector('#result');
try {
  rive.RuntimeLoader.setWasmUrl('./rive.wasm');
  rive.RuntimeLoader.setWasmFallbackUrl(null);
  const rt = await rive.RuntimeLoader.awaitInstance();
  const bytes = new Uint8Array(await (await fetch('source.riv')).arrayBuffer());
  const runs = [];
  for (const wheel of [false, true]) {
    const canvas = document.createElement('canvas'),
      surface = document.createElement('canvas');
    canvas.width = surface.width = 256;
    canvas.height = surface.height = 256;
    const ctx = surface.getContext('2d', { willReadFrequently: true });
    const session = await openLiveSession(rt, canvas, bytes, {
      artboard: 'Artboard',
      stateMachine: 'State Machine 1',
    });
    const frames = [],
      hits = [];
    try {
      for (let i = 0; i < 12; i++) {
        if (wheel && i >= 3 && i <= 7) hits.push(session.scroll(128, 128, 0, 24, i / 60, true));
        session.advance(i === 0 ? 0 : 1 / 60);
        ctx.clearRect(0, 0, 256, 256);
        ctx.drawImage(canvas, 0, 0);
        const pixels = ctx.getImageData(0, 0, 256, 256).data;
        if (!pixels.some((v, k) => k % 4 === 3 && v)) throw Error('Empty scroll surface');
        const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', pixels));
        frames.push(Array.from(hash, (v) => v.toString(16).padStart(2, '0')).join(''));
      }
    } finally {
      session.dispose();
    }
    runs.push({ frames, hits });
  }
  if (
    runs[0].frames.slice(0, 3).some((v, i) => v !== runs[1].frames[i]) ||
    !runs[1].hits.some(Boolean) ||
    runs[0].frames.every((v, i) => v === runs[1].frames[i])
  )
    throw Error('Wheel input did not produce an independently observable edit: ' + JSON.stringify(runs));
  result.textContent = JSON.stringify({ backend: 'Rive WebGL2 live session', runs });
  result.dataset.status = 'captured';
} catch (e) {
  result.textContent = String(e.stack ?? e);
  result.dataset.status = 'failed';
}
