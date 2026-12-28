export function progressBus(name) {
  const all = globalThis.__progressBuses || (globalThis.__progressBuses = {});
  const listeners = all[name] || (all[name] = new Set());
  return {
    send(...args) {
      for (const listener of listeners) listener(...args);
    },
    async follow(listener, task) {
      if (!listener) return task();
      listeners.add(listener);
      try {
        return await task();
      } finally {
        listeners.delete(listener);
      }
    },
  };
}
