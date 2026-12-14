const scheme = "ollamabinsaden-gallery";

export function createURL(path = "/", options?: { scheme?: string }) {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${options?.scheme ?? scheme}://${normalized.replace(/^\//, "")}`;
}

export async function canOpenURL(_url: string) {
  return true;
}

export async function openURL(_url: string) {
  return true;
}

export function parse(url: string) {
  try {
    const parsed = new URL(url);
    return {
      scheme: parsed.protocol.replace(":", ""),
      hostname: parsed.hostname,
      path: parsed.pathname,
      queryParams: Object.fromEntries(parsed.searchParams.entries()),
    };
  } catch {
    return { scheme: null, hostname: null, path: null, queryParams: {} };
  }
}

export default {
  createURL,
  canOpenURL,
  openURL,
  parse,
};
