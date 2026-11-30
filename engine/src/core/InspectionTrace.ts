/** Short opt-in recordings. Independent readers may release their leases in any order. */
export function createInspectionChannel<T>() {
  const buffers = new WeakMap<object, T[][]>();
  return {
    open(owner: object) {
      const readers = buffers.get(owner) ?? [];
      buffers.set(owner, readers);
      const entries: T[] = [];
      readers.push(entries);
      return {
        snapshot: (): readonly T[] => entries.slice(),
        dispose() {
          const index = readers.indexOf(entries);
          if (index < 0) return;
          readers.splice(index, 1);
          if (!readers.length) buffers.delete(owner);
          entries.length = 0;
        },
      };
    },
    active: (owner: object) => buffers.has(owner),
    record(owner: object, value: T) {
      for (const entries of buffers.get(owner) ?? []) {
        if (entries.length === 32) entries.shift();
        entries.push(value);
      }
    },
  };
}
