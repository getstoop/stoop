import { describe, expect, it } from "vitest";
import { storageSave } from "./storageLimits";

describe("storageSave", () => {
  it("leaves the size per file out when its field was not edited", () => {
    expect(storageSave("5", null)).toEqual({
      request: { storageQuotaBytes: 5_000_000_000n },
    });
  });

  // 0.5 GB is 500,000,000 bytes, under the default cap of 500 MiB shown
  // in the untouched field.
  it("saves a storage limit below the cap shown, untouched", () => {
    const save = storageSave("0.5", null);
    expect(save).toEqual({ request: { storageQuotaBytes: 500_000_000n } });
    expect("request" in save && "maxUploadBytes" in save.request).toBe(false);
  });

  it("sends an edited size per file, with no upper bound", () => {
    expect(storageSave("0", "200")).toEqual({
      request: { storageQuotaBytes: 0n, maxUploadBytes: 209_715_200n },
    });
    expect(storageSave("0", "2048")).toEqual({
      request: { storageQuotaBytes: 0n, maxUploadBytes: 2_147_483_648n },
    });
  });

  it("sends an edited size even when it is the one shown before", () => {
    expect(storageSave("0", "500")).toEqual({
      request: { storageQuotaBytes: 0n, maxUploadBytes: 524_288_000n },
    });
  });

  it("refuses a storage limit that is not a size", () => {
    expect(storageSave("-1", null)).toMatchObject({
      field: "storageQuotaBytes",
    });
    expect(storageSave("lots", "10")).toMatchObject({
      field: "storageQuotaBytes",
    });
  });

  it("refuses an edited size that is nothing, or more than the limit", () => {
    expect(storageSave("0", "0")).toMatchObject({ field: "maxUploadBytes" });
    expect(storageSave("0", "")).toMatchObject({ field: "maxUploadBytes" });
    expect(storageSave("0.5", "500")).toMatchObject({
      field: "maxUploadBytes",
    });
    expect(storageSave("0.5", "400")).toHaveProperty("request");
  });
});
