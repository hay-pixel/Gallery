/** Direct Expo public references are inlined during bundling. No credentials here. */
export const isProductionGallery = process.env.EXPO_PUBLIC_GALLERY_PROFILE === "production";
export function requireProductionOrigin(value: string): string {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" ||
      url.search || url.hash || url.port || !url.hostname.includes(".") ||
      /^(?:localhost|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(url.hostname)) {
    throw new Error("Production Gallery requires a public HTTPS API origin");
  }
  return url.origin;
}
