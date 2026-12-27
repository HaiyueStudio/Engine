/** Horizontal advance from kern ExtensionPos lookups omitted by opentype.js 1.x.
 * Reads the default SFNT instance. Regular pair positioning is already applied by the shaper. */
export function extendedPairAdvance(data: ArrayBuffer, lookupIndices: readonly number[]) {
  if (!lookupIndices.length || data.byteLength < 12) return undefined;
  const directory = new DataView(data);
  if (![0x00010000, 0x4f54544f, 0x74727565].includes(directory.getUint32(0))) return undefined;
  const end = 12 + directory.getUint16(4) * 16;
  if (end > directory.byteLength) return undefined;
  let table: DataView | undefined;
  for (let i = 12; i < end; i += 16) {
    if (directory.getUint32(i) !== 0x47504f53) continue; // GPOS
    const start = directory.getUint32(i + 8),
      length = directory.getUint32(i + 12);
    if (length < 10 || start + length > data.byteLength) return undefined;
    table = new DataView(data, start, length);
    break;
  }
  if (!table) return undefined;
  const u = (i: number) => table.getUint16(i);
  const search = (first: number, count: number, stride: number, glyph: number) => {
    let lo = 0,
      hi = count;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (u(first + mid * stride) <= glyph) lo = mid + 1;
      else hi = mid;
    }
    return lo - 1;
  };
  const indexOf = (base: number, glyph: number, classes: boolean): number => {
    const miss = classes ? 0 : -1;
    if (u(base) === 1) {
      if (classes) {
        const i = glyph - u(base + 2);
        return i >= 0 && i < u(base + 4) ? u(base + 6 + i * 2) : 0;
      }
      const i = search(base + 4, u(base + 2), 2, glyph);
      return i >= 0 && u(base + 4 + i * 2) === glyph ? i : -1;
    }
    if (u(base) !== 2) return miss;
    const i = search(base + 4, u(base + 2), 6, glyph);
    const range = base + 4 + i * 6;
    return i < 0 || glyph > u(range + 2) ? miss : u(range + 4) + (classes ? 0 : glyph - u(range));
  };
  const valueSize = (format: number) => {
    let bytes = 0;
    for (let bits = format; bits; bits &= bits - 1) bytes += 2;
    return bytes;
  };
  const list = u(8);
  const lookups: ((left: number, right: number) => number | undefined)[][] = [];
  for (const index of new Set(lookupIndices)) {
    if (index >= u(list)) continue;
    const lookup = list + u(list + 2 + 2 * index);
    if (u(lookup) !== 9) continue;
    const pairs: (typeof lookups)[number] = [];
    for (let j = 0; j < u(lookup + 4); j++) {
      const ext = lookup + u(lookup + 6 + j * 2);
      if (u(ext) !== 1 || u(ext + 2) !== 2) continue;
      const base = ext + table.getUint32(ext + 4),
        format = u(base);
      const coverage = base + u(base + 2),
        first = u(base + 4);
      const stride = valueSize(first) + valueSize(u(base + 6));
      const advance = (pos: number) => (first & 4 ? table.getInt16(pos + valueSize(first & 3)) : 0);
      if (format === 1)
        pairs.push((left, right) => {
          const i = indexOf(coverage, left, false);
          if (i < 0 || i >= u(base + 8)) return undefined;
          const set = base + u(base + 10 + i * 2),
            index = search(set + 2, u(set), stride + 2, right);
          const pos = set + 2 + index * (stride + 2);
          return index >= 0 && u(pos) === right ? advance(pos + 2) : undefined;
        });
      if (format === 2)
        pairs.push((left, right) => {
          if (indexOf(coverage, left, false) < 0) return undefined;
          const row = indexOf(base + u(base + 8), left, true),
            col = indexOf(base + u(base + 10), right, true);
          return row < u(base + 12) && col < u(base + 14)
            ? advance(base + 16 + (row * u(base + 14) + col) * stride)
            : undefined;
        });
    }
    if (pairs.length) lookups.push(pairs);
  }
  if (!lookups.length) return undefined;
  let valid = true;
  return (left: number, right: number) => {
    if (!valid) return 0;
    let total = 0;
    try {
      for (const lookup of lookups)
        for (const pair of lookup) {
          const advance = pair(left, right);
          if (advance !== undefined) {
            total += advance;
            break;
          }
        }
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      valid = false;
      return 0;
    }
    return total;
  };
}
