// Native command streams are backend-specific. Counts and order help locate a
// divergent frame; a count difference alone is not a semantic paint-order verdict.
export function recordDraws(prototype, methods, render) {
  const saved = [],
    draws = [];
  try {
    for (const method of methods) {
      const original = prototype?.[method];
      if (typeof original !== 'function') continue;
      const descriptor = Object.getOwnPropertyDescriptor(prototype, method);
      Object.defineProperty(prototype, method, {
        configurable: true,
        writable: true,
        value: function (...args) {
          draws.push({
            method,
            count: method === 'drawArrays' ? args[2] : method.startsWith('drawElements') ? args[1] : args[0],
          });
          return original.apply(this, args);
        },
      });
      saved.push([method, descriptor]);
    }
    render();
    return draws;
  } finally {
    for (const [method, descriptor] of saved) {
      if (descriptor) Object.defineProperty(prototype, method, descriptor);
      else delete prototype[method];
    }
  }
}
