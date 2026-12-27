// An explicit lease on one physical target for a sequence of presentations.
// Hold its storage until the host releases it. Slow asset preparation between
// presentations must not implicitly resize an already allocated texture.
export function createSharedRenderTarget(target, maxDimension) {
  let disposed = false;
  const extent = (current, requested) =>
    Math.max(current, Math.min(maxDimension, Math.ceil(requested / 256) * 256));
  return {
    fit(width, height) {
      if (disposed) throw Error('Shared render target is disposed');
      if (![width,height].every(n => Number.isSafeInteger(n) && n > 0 && n <= maxDimension))
        throw RangeError('Viewport exceeds the shared render target limits');
      const w = extent(target.colorTexture.width, width), h = extent(target.colorTexture.height, height);
      if (target.colorTexture.width !== w || target.colorTexture.height !== h) target.resize(w,h);
      return {x:0, y:0, width:target.colorTexture.width, height:target.colorTexture.height};
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      target.destroy();
    },
  };
}
