type Data = null | boolean | string | number | readonly Data[] | {readonly [name: string]: Data};
// The composition negotiator has already checked JSON limits, descriptors,
// keys and scalar values. Only copies created here, never caller objects or
// merely frozen objects, can pay their aggregate snapshot cost in one step.
const negotiated = new WeakMap<object, {nodes: number; depth: number; bytes: number}>();
export function copyNegotiatedPart(value: unknown): unknown {
  let nodes = 0, depth = 0, bytes = 0, withinStringLimit = true;
  let encoder: TextEncoder | undefined;
  // Charge the exact JSON encoding during the copy. Only escaped or
  // non-ASCII strings need a temporary encoding, never the entire tree.
  function stringBytes(text: string): number {
    if (!/["\\\x00-\x1f\x80-\u{10ffff}]/u.test(text)) return text.length + 2;
    return (encoder ??= new TextEncoder()).encode(JSON.stringify(text)).byteLength;
  }
  function copy(item: unknown, level: number): unknown {
    nodes++;
    depth = Math.max(depth, level);
    if (typeof item === 'string') {
      if (item.length > 4 * 1024 * 1024) withinStringLimit = false;
      bytes += stringBytes(item);
      return item;
    }
    if (!item || typeof item !== 'object') {
      bytes += String(item).length;
      return item;
    }
    if (Array.isArray(item)) {
      bytes += 2 + Math.max(0,item.length - 1);
      return Object.freeze(item.map(child => copy(child, level + 1)));
    }
    const record: Record<string, unknown> = Object.create(null);
    const keys = Object.keys(item);
    // The negotiator normally supplies canonical keys already.
    for (let i=1;i<keys.length;i++) if (keys[i-1]! > keys[i]!) { keys.sort(); break; }
    bytes += 2 + Math.max(0,keys.length - 1);
    for (const key of keys) {
      bytes += stringBytes(key) + 1;
      record[key] = copy((item as Record<string, unknown>)[key], level + 1);
    }
    return Object.freeze(record);
  }
  const result = copy(value, 0);
  if (withinStringLimit && result && typeof result === 'object') {
    negotiated.set(result, {nodes, depth, bytes});
  }
  return result;
}

/** Copies plain text metadata; opaque font/bitmap resources are outside this boundary. */
export function snapshotPlainTextData(value: unknown, path: string, fail: (path: string, message: string, limit?: boolean) => never,
  options: Readonly<{strict?: boolean; maxBytes?: number}> = {}): Data {
  let nodes = 0, bytes = 0; const active = new Set<object>();
  let encoder: TextEncoder | undefined;
  const count = (value: string, path: string): void => {
    if (options.maxBytes === undefined) return;
    // JSON punctuation, numbers and most property names are already ASCII.
    bytes += /[^\x00-\x7f]/u.test(value) ? (encoder ??= new TextEncoder()).encode(value).byteLength : value.length;
    if (bytes > options.maxBytes) fail(path, 'metadata exceeds the composition JSON byte ceiling', true);
  };
  function visit(value: unknown, path: string, depth: number): Data {
    if (depth <= 4 && options.strict && options.maxBytes !== undefined && value && typeof value === 'object') {
      const cost = negotiated.get(value);
      // Fall through on a limit miss so diagnostics still identify the
      // exact child at which the containing composition exceeds its budget.
      if (cost && nodes + cost.nodes <= 1_000_000 && depth + cost.depth <= 128 && bytes + cost.bytes <= options.maxBytes) {
        nodes += cost.nodes;
        bytes += cost.bytes;
        return value as Data;
      }
    }
    if (++nodes > 1_000_000 || depth > 128) fail(path, 'text metadata exceeds the composition node/depth ceilings', true);
    if (value === null || typeof value === 'boolean') {count(String(value), path); return value;}
    if (typeof value === 'string') {if (value.length > 4 * 1024 * 1024) fail(path, 'text exceeds the composition string ceiling', true); count(JSON.stringify(value), path); return value;}
    if (typeof value === 'number' && Number.isFinite(value)) {count(JSON.stringify(value), path); return value;}
    if (!value || typeof value !== 'object' || (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value)))) fail(path, 'text metadata must be finite plain data');
    if (active.has(value)) fail(path, 'cyclic text metadata');
    active.add(value); let result: Data;
    if (Array.isArray(value)) {
      // A dense array has one own key per index plus length. Check the
      // count once and validate each descriptor as we copy it. This also
      // rejects extra symbol and non-enumerable properties without reading them.
      if (options.strict && Reflect.ownKeys(value).length !== value.length + 1)
        fail(path, 'metadata requires visible JSON value properties without prototype keys');
      count('[]', path);
      const array: Data[] = [];
      for (let index = 0; index < value.length; index++) {
        if (index) count(',', path);
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
        if (options.strict && !descriptor?.enumerable) fail(path, 'metadata requires visible JSON value properties without prototype keys');
        if (!descriptor || !('value' in descriptor)) fail(`${path}[${index}]`, 'text metadata arrays must be dense values without accessors');
        array.push(visit(descriptor.value, `${path}[${index}]`, depth + 1));
      }
      result = Object.freeze(array);
    } else {
      count('{}', path); let index = 0;
      const record: Record<string, Data> = Object.create(null);
      const keys = options.strict ? Reflect.ownKeys(value) : Object.keys(value);
      if (options.strict && keys.some(key => typeof key !== 'string'))
        fail(path, 'metadata requires visible JSON value properties without prototype keys');
      for (const key of (keys as string[]).sort()) {
        count((index++ ? ',' : '') + JSON.stringify(key) + ':', path);
        const descriptor = Object.getOwnPropertyDescriptor(value, key)!;
        if (options.strict && (!descriptor?.enumerable || !('value' in descriptor) || key === '__proto__' || key === 'prototype' || key === 'constructor'))
          fail(path, 'metadata requires visible JSON value properties without prototype keys');
        if (!('value' in descriptor)) fail(`${path}.${key}`, 'text metadata cannot contain accessors');
        record[key] = visit(descriptor.value, `${path}.${key}`, depth + 1);
      }
      result = Object.freeze(record);
    }
    active.delete(value); return result;
  }
  return visit(value, path, 0);
}
