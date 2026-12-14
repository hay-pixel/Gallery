import AsyncStorage from "@react-native-async-storage/async-storage";

export const API_BASE_OVERRIDE_KEY = "gallery:api-base-url:v1";

let runtimeOverride: string | null = null;
const listeners = new Set<() => void>();

export function getRuntimeApiBaseOverride(): string | null {
  return runtimeOverride;
}

export function subscribeApiBaseOverride(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify() {
  for (const listener of listeners) listener();
}

export async function loadApiBaseUrlOverride(): Promise<string | null> {
  try {
    const stored = await AsyncStorage.getItem(API_BASE_OVERRIDE_KEY);
    runtimeOverride = stored && stored.trim() ? stored.trim().replace(/\/$/, "") : null;
  } catch {
    runtimeOverride = null;
  }
  notify();
  return runtimeOverride;
}

export async function setApiBaseUrlOverride(url: string | null): Promise<void> {
  const normalized = url?.trim().replace(/\/$/, "") || null;
  runtimeOverride = normalized;
  if (normalized) {
    await AsyncStorage.setItem(API_BASE_OVERRIDE_KEY, normalized);
  } else {
    await AsyncStorage.removeItem(API_BASE_OVERRIDE_KEY);
  }
  notify();
}
