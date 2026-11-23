import { STORE_NAMES, type StorageDriver, type StoreName, type WriteOperation } from './driver';

/** In-memory driver: tests, and the fallback when IndexedDB cannot be opened. */
export function createMemoryDriver(): StorageDriver {
  const stores = new Map<StoreName, Map<string, unknown>>(STORE_NAMES.map((name) => [name, new Map()]));
  const store = (name: StoreName) => stores.get(name)!;
  return {
    persistent: false,
    async get<T>(name: StoreName, key: string) {
      const value = store(name).get(key);
      return value === undefined ? undefined : (structuredClone(value) as T);
    },
    async entries<T>(name: StoreName) {
      return [...store(name)].map(([key, value]) => [key, structuredClone(value) as T] as [string, T]);
    },
    async write(operations: WriteOperation[]) {
      // Clone everything first so a failing value leaves the stores untouched.
      const prepared = operations.map((op) => (op.type === 'put' ? { ...op, value: structuredClone(op.value) } : op));
      for (const op of prepared) {
        if (op.type === 'put') store(op.store).set(op.key, op.value);
        else if (op.type === 'delete') store(op.store).delete(op.key);
        else store(op.store).clear();
      }
    },
    close() {},
  };
}
