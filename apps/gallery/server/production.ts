import crypto from "node:crypto";
import { TRPCError } from "@trpc/server";
export const isProductionDeployment = () => process.env.GALLERY_DEPLOYMENT_PROFILE === "production";
export const GALLERY_OPERATOR_OWNER_ID = "b8327863-ff02-4d8a-9a73-1069075c1721";
/** The existing index/catalogue is shared; production is a single-operator deployment. */
export function validateProductionConfig() {
  if (!isProductionDeployment()) return;
  for (const name of ["DATABASE_URL", "JWT_SECRET", "GALLERY_ENROLLMENT_CODE", "GALLERY_PUBLIC_ORIGIN"]) {
    if (!process.env[name]) throw new Error(name + " must be configured");
  }
  if ((process.env.JWT_SECRET ?? "").length < 32 || (process.env.GALLERY_ENROLLMENT_CODE ?? "").length < 32)
    throw new Error("Production secrets must be strong random values");
  const origin = new URL(process.env.GALLERY_PUBLIC_ORIGIN!);
  if (origin.protocol !== "https:" || origin.origin !== process.env.GALLERY_PUBLIC_ORIGIN || origin.port || origin.username || origin.password)
    throw new Error("GALLERY_PUBLIC_ORIGIN must be an exact HTTPS origin");
  if (process.env.AI_GATEWAY_URL !== "http://127.0.0.1:8002" || process.env.PORT !== "3000" || process.env.HOST !== "127.0.0.1")
    throw new Error("Production services must use loopback ports 3000 and 8002");
}
export function authorizeEnrollment(candidate?: string): typeof GALLERY_OPERATOR_OWNER_ID | undefined {
  if (!isProductionDeployment()) return undefined;
  const wanted = process.env.GALLERY_ENROLLMENT_CODE ?? "";
  const digest = (value: string) => crypto.createHash("sha256").update(value).digest();
  if (wanted.length < 32 || !candidate || !crypto.timingSafeEqual(digest(wanted), digest(candidate))) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "A valid operator enrollment code is required" });
  }
  return GALLERY_OPERATOR_OWNER_ID;
}
export function assertRemoteImportAllowed() {
  if (isProductionDeployment()) throw new TRPCError({ code: "FORBIDDEN", message: "Server-side file ingestion is operator-only; use the private gateway locally." });
}
