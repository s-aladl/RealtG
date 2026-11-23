import { STORE_NAMES, type StorageDriver, type StoreName, type WriteOperation } from './driver';

export const DB_NAME = 'propertyscout';
/** Bump when `STORE_NAMES` changes; upgrades only ever add stores. */
const DB_VERSION = 2;

const promisify = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

function open(name: string, factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(name, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const store of STORE_NAMES) if (!db.objectStoreNames.contains(store)) db.createObjectStore(store);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('The local database is open in an older version of the app. Close other tabs and reload.'));
  });
}

/**
 * IndexedDB driver. Works in web pages and in extension pages/service workers.
 * (In an extension, content scripts see the visited site's IndexedDB, so they
 * must hand data to an extension context instead of storing it themselves.)
 */
export async function openIndexedDbDriver(name = DB_NAME, factory: IDBFactory = indexedDB): Promise<StorageDriver> {
  const db = await open(name, factory);
  // Another tab upgrading the schema: release this connection so it can proceed.
  db.onversionchange = () => db.close();

  return {
    persistent: true,
    async get<T>(store: StoreName, key: string) {
      return (await promisify(db.transaction(store).objectStore(store).get(key))) as T | undefined;
    },
    async entries<T>(store: StoreName) {
      const objectStore = db.transaction(store).objectStore(store);
      const [keys, values] = await Promise.all([promisify(objectStore.getAllKeys()), promisify(objectStore.getAll())]);
      return keys.map((key, index) => [String(key), values[index] as T] as [string, T]);
    },
    write(operations: WriteOperation[]) {
      if (!operations.length) return Promise.resolve();
      const stores = [...new Set(operations.map((op) => op.store))];
      return new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(stores, 'readwrite');
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error ?? new Error('The local database write was aborted.'));
        try {
          for (const op of operations) {
            const store = transaction.objectStore(op.store);
            if (op.type === 'put') store.put(op.value, op.key);
            else if (op.type === 'delete') store.delete(op.key);
            else store.clear();
          }
        } catch (error) {
          transaction.abort();
          reject(error);
        }
      });
    },
    close: () => db.close(),
  };
}

/** IndexedDB when available; otherwise memory, which the UI reports as not persistent. */
export async function openDefaultDriver(): Promise<StorageDriver> {
  try {
    if (typeof indexedDB !== 'undefined') return await openIndexedDbDriver();
  } catch (error) {
    console.warn('IndexedDB is unavailable; data will not be kept after this tab closes.', error);
  }
  const { createMemoryDriver } = await import('./memory');
  return createMemoryDriver();
}
