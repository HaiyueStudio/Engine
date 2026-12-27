import type {Geometry2D} from '@haiyue/engine/geometry';

type Bounds = readonly [number, number, number, number];
const cache = new WeakMap<Geometry2D, {version: number; bounds: Bounds | null}>();

/** Accept exactly two triangles sharing the diagonal of an axis-aligned rectangle. */
export function rectCoverageBounds(geometry: Geometry2D): Bounds | null {
  const previous = cache.get(geometry);
  if (previous?.version === geometry.version) return previous.bounds;
  const bounds = findBounds(geometry);
  cache.set(geometry, {version: geometry.version, bounds});
  return bounds;
}
function findBounds({positions, indices, topology}: Geometry2D): Bounds | null {
  if ((topology && topology !== 'triangle-list') || positions.length > 12 ||
      (indices?.length ?? positions.length / 2) !== 6) return null;
  let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
  for (let i = 0; i < positions.length; i += 2) {
    left = Math.min(left, positions[i]!); right = Math.max(right, positions[i]!);
    bottom = Math.min(bottom, positions[i + 1]!); top = Math.max(top, positions[i + 1]!);
  }
  if (!(right > left && top > bottom)) return null;
  let first = 0, second = 0;
  for (let i = 0; i < 6; i++) {
    const p = (indices?.[i] ?? i) * 2, x = positions[p], y = positions[p + 1];
    if ((x !== left && x !== right) || (y !== bottom && y !== top)) return null;
    const bit = 1 << (Number(x === right) + 2 * Number(y === top));
    if ((i < 3 ? first : second) & bit) return null;
    if (i < 3) first |= bit; else second |= bit;
  }
  const shared = first & second;
  return shared === 0b1001 || shared === 0b0110 ? [left, bottom, right - left, top - bottom] : null;
}
