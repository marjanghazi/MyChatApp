const databases = new Map();

function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

class FakeObjectStore {
  constructor(transaction, name) {
    this.transaction = transaction;
    this.name = name;
  }

  _map() { return this.transaction.database.stores.get(this.name); }
  _request(run) {
    const request = {};
    this.transaction.pending += 1;
    setTimeout(() => {
      if (!this.transaction.aborted) {
        try {
          request.result = run();
          request.onsuccess?.({ target: request });
        } catch (error) {
          request.error = error;
          request.onerror?.({ target: request });
        }
      }
      this.transaction.pending -= 1;
      this.transaction.maybeComplete();
    }, 0);
    return request;
  }
  get(key) { return this._request(() => clone(this._map().get(key))); }
  getAllKeys() { return this._request(() => [...this._map().keys()]); }
  getAll() { return this._request(() => [...this._map().values()].map(clone)); }
  put(value, key) { return this._request(() => { this._map().set(key, clone(value)); return key; }); }
  delete(key) { return this._request(() => this._map().delete(key)); }
}

class FakeTransaction {
  constructor(database, mode) {
    this.database = database;
    this.mode = mode;
    this.pending = 0;
    this.aborted = false;
    this.completed = false;
    this.snapshot = mode === 'readwrite'
      ? new Map([...database.stores].map(([name, records]) => [name, new Map([...records].map(([key, value]) => [key, clone(value)]))]))
      : null;
  }
  objectStore(name) { return new FakeObjectStore(this, name); }
  maybeComplete() {
    if (this.pending !== 0 || this.completed) return;
    this.completed = true;
    setTimeout(() => {
      if (!this.aborted) this.oncomplete?.();
    }, 0);
  }
  abort() {
    if (this.aborted || this.completed) return;
    this.aborted = true;
    for (const [name, records] of this.snapshot || []) this.database.stores.set(name, records);
    setTimeout(() => this.onabort?.(), 0);
  }
}

export function installFakeIndexedDb() {
  globalThis.indexedDB = {
    open(name) {
      const request = {};
      setTimeout(() => {
        let database = databases.get(name);
        if (!database) {
          const stores = new Map();
          database = {
            stores,
            objectStoreNames: { contains: (storeName) => stores.has(storeName) },
            createObjectStore(storeName) { stores.set(storeName, new Map()); },
            transaction(storeName, mode = 'readonly') {
              if (!stores.has(storeName)) throw new Error(`Unknown store ${storeName}`);
              return new FakeTransaction(this, mode);
            },
          };
          databases.set(name, database);
          request.result = database;
          request.onupgradeneeded?.();
        } else request.result = database;
        request.onsuccess?.();
      }, 0);
      return request;
    },
  };
  return databases;
}
