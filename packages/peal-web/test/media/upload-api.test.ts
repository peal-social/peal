import { describe, expect, it } from "@effect/vitest";
import { AltTextTooLong } from "peal-domain-media/Asset/AltTextTooLong.rejection";
import { AssetNotFound } from "peal-domain-media/Asset/AssetNotFound.rejection";
import { AssetExpired, AssetRejected } from "peal-domain-media/Asset/CompleteUpload.command";
import {
  StorageFull,
  TooLarge,
  UnsupportedType,
} from "peal-domain-media/Asset/CreateUpload.command";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { UnknownOutcome } from "#api/unknown-outcome.ts";
import { failureOf } from "#media/upload-api.ts";
import { UploadFailed } from "#media/upload-failed.ts";

const assetId = MediaAssetId.make("synthetic-file");

describe(failureOf, () => {
  it.each([
    [UnsupportedType.make({ contentType: "image/svg+xml" }), "unsupportedType"],
    [AssetRejected.make({ assetId, reason: "sizeMismatch" }), "rejectedSize"],
    [AssetRejected.make({ assetId, reason: "typeMismatch" }), "rejectedType"],
    [AssetExpired.make({ assetId }), "linkExpired"],
    [AssetNotFound.make({ assetId }), "unexpected"],
    [new UnknownOutcome({ commandId: "synthetic" }), "network"],
    [{ _tag: "SomethingNew" }, "unexpected"],
  ] as const)("explains %o as %s", (answer, reason) => {
    expect(failureOf(answer)).toStrictEqual(UploadFailed.make({ reason }));
  });

  it("explains the session's refusals", () => {
    expect(failureOf({ _tag: "MissingPermission" }).reason).toBe("forbidden");
    expect(failureOf({ _tag: "Unauthorized" }).reason).toBe("signedOut");
  });

  it("gives the limit a file, the storage or a description went past", () => {
    expect(
      failureOf(
        TooLarge.make({
          byteSize: 20000000,
          kind: "image",
          maxByteSize: 16777216,
        }),
      ),
    ).toStrictEqual(UploadFailed.make({ limit: 16777216, reason: "tooLarge" }));
    expect(failureOf(AltTextTooLong.make({ length: 2100, maxLength: 2000 }))).toStrictEqual(
      UploadFailed.make({ limit: 2000, reason: "altTextTooLong" }),
    );
    expect(
      failureOf(
        StorageFull.make({
          allowance: 500000000,
          requested: 30000000,
          used: 480000000,
        }),
      ),
    ).toStrictEqual(UploadFailed.make({ limit: 500000000, reason: "storageFull" }));
  });
});
