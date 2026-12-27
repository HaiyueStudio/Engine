import type {AnimationTextBitmapSnapshot} from '../AnimationTextRasterizer.js';

// Only a snapshot created by the core draw adapter can lend its source to
// the synchronous upload path. User-supplied bitmap hosts keep their ports.
type Owner = {acquireTextureSnapshot(): AnimationTextBitmapSnapshot};
const owners = new WeakMap<object,Owner>();

export function acquireCoreBitmap(owner: Owner): AnimationTextBitmapSnapshot {
  const snapshot = owner.acquireTextureSnapshot();
  owners.set(snapshot,owner);
  return snapshot;
}

export function retainCoreBitmap(source: object): AnimationTextBitmapSnapshot | undefined {
  const copy = owners.get(source)?.acquireTextureSnapshot();
  if (!copy) return;
  const original = source as AnimationTextBitmapSnapshot;
  if (copy.value === original.value && copy.generation === original.generation) return copy;
  copy.release();
  throw new Error('Core bitmap changed during preparation');
}
