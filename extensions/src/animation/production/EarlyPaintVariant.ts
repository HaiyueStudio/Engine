// Optional scheduling hint for decoded compositions. Read only bounded,
// enumerable data properties. Never execute getters, decode raw inputs or
// pass the original document to the renderer. The actual composition still
// goes through full negotiation, and its validated nodes drive final priming.
function data(value: unknown, key: string): unknown {
  if (!value || typeof value !== 'object') return;
  const d = Object.getOwnPropertyDescriptor(value, key);
  return d?.enumerable && 'value' in d ? d.value : undefined;
}

function arrayLength(value: unknown): number {
  if (!Array.isArray(value)) return -1;
  const length = Object.getOwnPropertyDescriptor(value, 'length')?.value;
  return Number.isSafeInteger(length) && length >= 0 ? length : -1;
}

export function earlyPaintVariant(source: unknown, hints?: {outline: boolean}): 'feather' | 'mask' | undefined {
  try {
    if (data(source, 'format') !== 'haiyue-composition' || data(source, 'version') !== 1) return;
    const parts = data(source, 'parts');
    const partCount = arrayLength(parts);
    if (partCount < 1 || partCount > 16) return;
    // A single required core is sufficient to overlap shader compilation
    // with the CPU parser. All speculative work uses fixed device variants.
    for (let i = 0; i < partCount; i++) {
      const part = data(parts, String(i));
      if (data(part, 'extension') !== 'org.haiyue.animation-core@1' || data(part, 'required') !== true) continue;
      const nodes = data(data(part, 'document'), 'nodes');
      const length = arrayLength(nodes);
      if (length < 1) return;
      let dither = false, mask = false, feather = false;
      const count = Math.min(length, 8192);
      for (let j = 0; j < count; j++) {
        const ext = data(data(nodes, String(j)), 'extensions');
        dither ||= data(ext, 'riveDither') === true;
        mask ||= data(ext, 'compositeCoverage') === true;
        feather ||= data(ext, 'riveFeather') === true;
        if (hints) hints.outline ||= data(ext, 'outlineCoverage') === true;
        if (dither && feather) return 'feather';
      }
      return dither && mask && count === length ? 'mask' : undefined;
    }
  } catch {
    // Proxies can reject descriptor access. Leave diagnostics to the parser.
    return;
  }
}
