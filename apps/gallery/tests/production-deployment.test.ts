import { afterEach, describe, expect, it, vi } from "vitest";
import { authorizeEnrollment, assertRemoteImportAllowed, GALLERY_OPERATOR_OWNER_ID } from "../server/production";
import { requireProductionOrigin } from "../lib/deployment-profile";
import { hostedModels } from "../server/hostedModels";
import { fetchWithTimeout } from "../lib/fetch-with-timeout";

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
describe("hosted deployment boundary", () => {
  it("requires an operator code in production, uses a stable owner, and blocks remote server path imports", () => {
    vi.stubEnv("GALLERY_DEPLOYMENT_PROFILE", "production");
    vi.stubEnv("GALLERY_ENROLLMENT_CODE", "a".repeat(64));
    expect(() => authorizeEnrollment()).toThrow(/enrollment/);
    expect(() => authorizeEnrollment("wrong")).toThrow(/enrollment/);
    expect(authorizeEnrollment("a".repeat(64))).toBe(GALLERY_OPERATOR_OWNER_ID);
    expect(() => assertRemoteImportAllowed()).toThrow(/operator-only/);
  });
  it("keeps local development backwards compatible", () => {
    vi.stubEnv("GALLERY_DEPLOYMENT_PROFILE", "local");
    expect(authorizeEnrollment()).toBeUndefined();
    expect(() => assertRemoteImportAllowed()).not.toThrow();
  });
  it("requires the build-time public HTTPS origin", () => {
    expect(requireProductionOrigin("https://gallery.example.com/")).toBe("https://gallery.example.com");
    for (const origin of ["http://gallery.example.com", "https://user:pw@gallery.example.com", "https://127.0.0.1", "https://gallery.example.com/path"]) {
      expect(() => requireProductionOrigin(origin)).toThrow();
    }
  });
  it("curated models don't disclose private runtime connection fields", () => {
    expect(hostedModels(JSON.stringify([{id:"test",name:"Test",host:"private",secret:"example"}]))).toEqual([{id:"test",name:"Test",description:""}]);
    expect(hostedModels("invalid")).toEqual([]);
  });
  it("aborts stalled mobile requests without AbortSignal.timeout", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation((_url, options) => new Promise((_resolve, reject) => {
      options?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
    }));
    await expect(fetchWithTimeout("https://example.test", {}, 5)).rejects.toThrow("aborted");
  });
});
