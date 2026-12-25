import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { getApiBaseUrl } from "../constants/oauth";
import { isProductionGallery } from "./deployment-profile";
import { fetchWithTimeout } from "./fetch-with-timeout";
import { createGallerySessionStore } from "./session/gallery-session-store";

export const GALLERY_SESSION_KEY = "gallery:server-session:v1";
const productionStore = (origin = getApiBaseUrl()) => createGallerySessionStore({
  getItem: SecureStore.getItemAsync,
  setItem: SecureStore.setItemAsync,
  removeItem: SecureStore.deleteItemAsync,
}, origin);
let pendingSessionPromise: Promise<string | null> | null = null;

async function storedToken(origin: string): Promise<string | null> {
  if (isProductionGallery) return Platform.OS === "web" ? null : productionStore(origin).getToken();
  return AsyncStorage.getItem(GALLERY_SESSION_KEY);
}
async function requestSession(enrollmentCode?: string): Promise<string | null> {
  const baseUrl = getApiBaseUrl();
  if (!baseUrl) return null;
  const response = await fetchWithTimeout(`${baseUrl}/api/trpc/session.create`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ json: enrollmentCode ? { enrollmentCode } : {} }),
  });
  if (!response.ok) return null;
  const data = await response.json();
  const token = data?.result?.data?.json?.token;
  if (typeof token !== "string" || !token) return null;
  if (isProductionGallery && Platform.OS !== "web") await productionStore(baseUrl).setToken(token);
  else await setGallerySessionToken(token);
  return token;
}
export const getGallerySessionToken = async (origin = getApiBaseUrl()): Promise<string | null> => {
  const existing = await storedToken(origin).catch(() => null);
  if (existing) return existing;
  if (isProductionGallery) return null;
  if (pendingSessionPromise) return pendingSessionPromise;
  pendingSessionPromise = requestSession().catch(() => null).finally(() => { pendingSessionPromise = null; });
  return pendingSessionPromise;
};
export async function enrollGalleryOperator(code: string): Promise<boolean> {
  if (!isProductionGallery || Platform.OS === "web" || !code.trim()) return false;
  return Boolean(await requestSession(code.trim()));
}
export const setGallerySessionToken = (token: string) =>
  isProductionGallery && Platform.OS !== "web" ? productionStore().setToken(token) : AsyncStorage.setItem(GALLERY_SESSION_KEY, token);
