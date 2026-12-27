// Called only for the first divergent step. Keep two surfaces until their PNG is encoded.
export function snapshotPixels(bytes, width, height, format = 'straight-rgba') {
  const raw = Uint8Array.from(bytes);
  const bgra = format.startsWith('bgra');
  for (let i = 0; i < raw.length; i += 4) {
    if (bgra) [raw[i], raw[i + 2]] = [raw[i + 2], raw[i]];
    if (format === 'straight-rgba') {
      const alpha = raw[i + 3] / 255;
      for (let c = 0; c < 3; c++) raw[i + c] = Math.round(raw[i + c] * alpha);
    }
  }
  return { width, height, raw };
}
export function renderPanels(official, sdk) {
  if (!official || !sdk || official.width !== sdk.width || official.height !== sdk.height)
    throw Error('Missing same-size readbacks for full comparison');
  const { width, height } = official;
  const canvas = document.createElement('canvas');
  canvas.width = width * 3;
  canvas.height = height;
  const ctx = canvas.getContext('2d'),
    row = ctx.createImageData(width * 3, height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const pos = (y * width + x) * 4,
        dst = (y * width * 3 + x) * 4;
      const bg = (Math.floor(x / 12) + Math.floor(y / 12)) % 2 ? 65 : 85;
      let delta = 0;
      for (let c = 0; c < 4; c++) delta = Math.max(delta, Math.abs(official.raw[pos + c] - sdk.raw[pos + c]));
      for (let c = 0; c < 3; c++) {
        row.data[dst + c] = official.raw[pos + c] + bg * (1 - official.raw[pos + 3] / 255);
        row.data[dst + width * 4 + c] = sdk.raw[pos + c] + bg * (1 - sdk.raw[pos + 3] / 255);
        row.data[dst + width * 8 + c] = delta;
      }
      row.data[dst + 3] = row.data[dst + width * 4 + 3] = row.data[dst + width * 8 + 3] = 255;
    }
  ctx.putImageData(row, 0, 0);
  return canvas.toDataURL('image/png').split(',')[1];
}
