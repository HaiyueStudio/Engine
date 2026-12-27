// The workload declares a host-owned empty blob. Keep it separate from file image assets.
export async function createResourceObservation(initial, acquire) {
  const slots = new Map();
  async function hash(bytes) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  }
  try {
    for (const ref of initial) {
      if (slots.has(ref.id) || ref.mimeType !== 'application/octet-stream' || ref.byteLength !== 0)
        throw Error('Unsupported workload resource ' + ref.id);
      const lease = await acquire(ref);
      slots.set(ref.id, {ref, lease, revision:ref.revision});
      if (await hash(lease.value) !== ref.sha256) throw Error('Invalid initial workload bytes');
    }
  } catch (error) {
    for (const slot of slots.values()) slot.lease.release();
    throw error;
  }
  return {
    async replace({id, payload}) {
      const slot = slots.get(payload.resourceId);
      if (!slot) return {id, scope:'workload-blob', outcome:'missing'};
      const next = await acquire(slot.ref);
      const previous = slot.lease;
      try {
        const actual = await hash(next.value);
        if (actual !== payload.expectedSha256 || actual !== payload.replacementSha256)
          return {id, scope:'workload-blob', outcome:'integrity-failure', revision:slot.revision, sha256:await hash(previous.value)};
        slot.lease = next;
        slot.revision = payload.revision;
        return {id, scope:'workload-blob', outcome:'applied', revision:slot.revision, sha256:actual};
      } finally {
        (slot.lease === next ? previous : next).release();
      }
    },
    dispose() {
      for (const slot of slots.values()) slot.lease.release();
      slots.clear();
    },
  };
}
