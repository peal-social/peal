import { describe, expect, it } from "@effect/vitest";
import { AltTextTooLong } from "peal-domain-media/Asset/AltTextTooLong.rejection";
import { AssetNotFound } from "peal-domain-media/Asset/AssetNotFound.rejection";
import {
  AssetExpired,
  AssetRejected,
} from "peal-domain-media/Asset/CompleteUpload.command";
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
    [new UnsupportedType({ contentType: "image/svg+xml" }), "unsupportedType"],
    [new AssetRejected({ assetId, reason: "sizeMismatch" }), "rejectedSize"],
    [new AssetRejected({ assetId, reason: "typeMismatch" }), "rejectedType"],
    [new AssetExpired({ assetId }), "linkExpired"],
    [new AssetNotFound({ assetId }), "unexpected"],
    [new UnknownOutcome({ commandId: "synthetic" }), "network"],
    [{ _tag: "SomethingNew" }, "unexpected"],
  ] as const)("explains %o as %s", (answer, reason) => {
    expect(failureOf(answer)).toStrictEqual(new UploadFailed({ reason }));
  });

  it("explains the session's refusals", () => {
    expect(failureOf({ _tag: "MissingPermission" }).reason).toBe("forbidden");
    expect(failureOf({ _tag: "Unauthorized" }).reason).toBe("signedOut");
  });

  it("gives the limit a file, the storage or a description went past", () => {
    expect(
      failureOf(
        new TooLarge({
          byteSize: 20_000_000,
          kind: "image",
          maxByteSize: 16_777_216,
        })
      )
    ).toStrictEqual(
      new UploadFailed({ limit: 16_777_216, reason: "tooLarge" })
    );
    expect(
      failureOf(new AltTextTooLong({ length: 2100, maxLength: 2000 }))
    ).toStrictEqual(
      new UploadFailed({ limit: 2000, reason: "altTextTooLong" })
    );
    expect(
      failureOf(
        new StorageFull({
          allowance: 500_000_000,
          requested: 30_000_000,
          used: 480_000_000,
        })
      )
    ).toStrictEqual(
      new UploadFailed({ limit: 500_000_000, reason: "storageFull" })
    );
  });
});
