/** Resolve an unpacked converter package through the public player's resource port. */
export function createPackageResources(manifest, core, baseURL, fetchFile = fetch) {
  const files = new Map(manifest.assets.map((file) => [file.path, file]));
  const declarations = new Map(core.resources.map((ref) => [ref.id, ref]));
  const cache = new Map();
  const stats = { requests: [], reads: 0, leases: 0 };

  async function load(file, signal) {
    stats.reads++;
    const response = await fetchFile(new URL(file.path, baseURL), { signal });
    if (!response.ok) throw Error('Resource fetch failed: ' + file.path);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hex = Array.from(digest, (v) => v.toString(16).padStart(2, '0')).join('');
    if (bytes.length !== file.byteLength || file.sha256 !== hex) throw Error('Resource digest mismatch');
    return { bytes, integrity: 'sha256-' + btoa(String.fromCharCode(...digest)) };
  }

  async function acquire({ part, asset, integrity, signal }) {
    signal.throwIfAborted();
    const ref = declarations.get(asset),
      file = files.get(ref?.uri);
    if (
      (part !== 'core' && !(part==='audio-events' && ref?.type==='audio') && !(part==='responsive-layout' && ref?.type==='binary' && ref.mimeType?.startsWith('font/'))) ||
      !file ||
      !/^[0-9a-f]{64}$/u.test(file.sha256) ||
      file.path !== 'assets/' + file.sha256
    )
      throw Error('Undeclared package resource: ' + asset);
    let entry = cache.get(file.path);
    if (!entry) {
      const controller = new AbortController();
      entry = { controller, users: 0, pending: load(file, controller.signal) };
      cache.set(file.path, entry);
    }
    entry.users++;
    let live = true,
      acquired = false;
    function release() {
      if (!live) return;
      live = false;
      signal.removeEventListener('abort', release);
      if (acquired) stats.leases--;
      if (--entry.users === 0) {
        entry.controller.abort();
        cache.delete(file.path);
      }
    }
    signal.addEventListener('abort', release, { once: true });
    try {
      const payload = await entry.pending;
      signal.throwIfAborted();
      const valid = (value) => value === payload.integrity || value === 'sha256-' + file.sha256;
      if (!valid(integrity) || !valid(ref.integrity)) throw Error('Resource integrity declaration mismatch');
      stats.requests.push(asset);
      stats.leases++;
      acquired = true;
      return { value: payload.bytes, generation: 1, bytes: payload.bytes.length, release };
    } catch (error) {
      release();
      throw error;
    }
  }
  return {
    port: { acquire },
    stats,
    get cacheEntries() {
      return cache.size;
    },
  };
}
