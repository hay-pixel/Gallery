const store = new Map<string, string>();

const AsyncStorage = {
  getItem: async (key: string) => store.get(key) ?? null,
  setItem: async (key: string, value: string) => {
    store.set(key, value);
  },
  removeItem: async (key: string) => {
    store.delete(key);
  },
  clear: async () => {
    store.clear();
  },
  getAllKeys: async () => Array.from(store.keys()),
  multiGet: async (keys: string[]) =>
    keys.map((key) => [key, store.get(key) ?? null] as [string, string | null]),
  multiSet: async (pairs: [string, string][]) => {
    for (const [key, value] of pairs) store.set(key, value);
  },
  multiRemove: async (keys: string[]) => {
    for (const key of keys) store.delete(key);
  },
};

export default AsyncStorage;
