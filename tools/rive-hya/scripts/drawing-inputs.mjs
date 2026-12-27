/** Store each held pose at or just before its nominal frame boundary in the float32 HYA track. */
export function frameStarts(frames, fps) {
  const value = new Float32Array(1);
  const bits = new Uint32Array(value.buffer);
  let elapsed = 0;
  return Array.from({ length: frames }, (_, index) => {
    const boundary = Math.min(index / fps, elapsed);
    value[0] = boundary;
    if (value[0] > boundary) bits[0] -= 1;
    elapsed += 1 / fps;
    return value[0];
  });
}

function isModelValue(value) {
  if (typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) return true;
  return (
    Array.isArray(value) &&
    value.length === 4 &&
    value.every((channel) => Number.isFinite(channel) && channel >= 0 && channel <= 1)
  );
}

/** A finite playback recording. Pointer coordinates are in the chosen viewport. */
export function drawingInputs(rows, frames) {
  if (!Array.isArray(rows) || rows.length > frames) throw Error('Invalid drawing input sequence');
  const seen = new Set();
  for (const row of rows) {
    if (
      !row ||
      Object.keys(row).some((k) => !['frame', 'inputs', 'data'].includes(k)) ||
      !Number.isInteger(row.frame) ||
      row.frame < 0 ||
      row.frame >= frames ||
      seen.has(row.frame)
    )
      throw Error('Invalid or repeated drawing input frame');
    seen.add(row.frame);
    if (
      row.inputs !== undefined &&
      (!Array.isArray(row.inputs) ||
        row.inputs.length > 64 ||
        row.inputs.some(
          (p) =>
            !p ||
            !['pointer-move', 'pointer-down', 'pointer-up', 'pointer-exit'].includes(p.kind) ||
            !Number.isSafeInteger(p.pointerId) ||
            p.pointerId < 0 ||
            !Array.isArray(p.point) ||
            p.point.length !== 2 ||
            !p.point.every(Number.isFinite),
        ))
    )
      throw Error('Invalid drawing pointer');
    if (
      row.data !== undefined &&
      (!row.data ||
        typeof row.data !== 'object' ||
        Array.isArray(row.data) ||
        Object.keys(row.data).length > 64 ||
        Object.entries(row.data).some(
          ([key, value]) => !key || key.startsWith('stateMachine.') || !isModelValue(value),
        ))
    )
      throw Error('Invalid drawing data write');
  }
  return rows;
}
