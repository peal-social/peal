import * as Domain from "@alchemy.run/domain";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { CurrentAllowance } from "../Storage/CurrentAllowance.context.ts";
import { Storage } from "../Storage/Storage.aggregate.ts";
import { AltTextTooLong } from "./AltTextTooLong.rejection.ts";
import { Asset } from "./Asset.aggregate.ts";
import {
  AssetExists,
  CreateUpload,
  InvalidAssetId,
  RoomTaken,
  StorageFull,
  TooLarge,
  UnsupportedType,
  UploadCreated,
} from "./CreateUpload.command.ts";
import { contentTypeOf, kindOf, maxByteSize } from "./Format.ts";
import { isKeySafe, keyOf } from "./Key.ts";
import { planOf, window } from "./Plan.ts";
import { altTextOf, fileNameOf, maxAltTextLength } from "./Text.ts";

/**
 * Declare a file and take its room together: the file is recorded pending
 * and the workspace's storage counts its declared size, or neither happens.
 * Two uploads that race for the last room read the same storage, and one
 * of them is refused. An erased workspace's storage accepts no new uploads.
 * The bucket refuses bytes of another size than the signed one, so the
 * declared size is what is stored.
 */
export class Creation extends Domain.Decision(CreateUpload, {
  reads: { asset: Asset, storage: Storage },
  keyOf: (cmd: CreateUpload) => ({ asset: cmd.assetId, storage: cmd.workspaceId }),
  decide: Effect.fn(function* ({ asset, storage }, cmd, { now }) {
    yield* memberWith("media:upload", cmd.workspaceId);
    if (storage.state.erased) {
      return yield* MissingPermission.make({ permission: "media:upload" });
    }
    if (!isKeySafe(cmd.assetId)) return yield* InvalidAssetId.make({ assetId: cmd.assetId });
    if (asset.state._tag !== "Absent") return yield* AssetExists.make({ assetId: cmd.assetId });
    const contentType = contentTypeOf(cmd.contentType);
    if (contentType === undefined)
      return yield* UnsupportedType.make({ contentType: cmd.contentType });
    const kind = kindOf(contentType);
    if (cmd.byteSize > maxByteSize[kind]) {
      return yield* TooLarge.make({ byteSize: cmd.byteSize, kind, maxByteSize: maxByteSize[kind] });
    }
    const altText = cmd.altText === undefined ? null : altTextOf(cmd.altText);
    if (altText !== null && altText.length > maxAltTextLength) {
      return yield* AltTextTooLong.make({ length: altText.length, maxLength: maxAltTextLength });
    }
    const allowance = yield* CurrentAllowance;
    const used = storage.state.used + allowance.pooled;
    if (allowance.bytes !== null && used + cmd.byteSize > allowance.bytes) {
      return yield* StorageFull.make({ allowance: allowance.bytes, used, requested: cmd.byteSize });
    }

    return [
      asset.record(
        UploadCreated.make({
          workspaceId: cmd.workspaceId,
          contentType,
          byteSize: cmd.byteSize,
          key: keyOf(cmd.workspaceId, cmd.assetId, contentType),
          fileName: cmd.fileName === undefined ? null : fileNameOf(cmd.fileName),
          altText,
          ...(cmd.aiGenerated === true ? { aiGenerated: true } : {}),
          plan: planOf(cmd.byteSize),
          windowEndsAt: DateTime.addDuration(now, window),
        }),
      ),
      storage.record(
        RoomTaken.make({
          assetId: cmd.assetId,
          bytes: cmd.byteSize,
          usedAfter: storage.state.used + cmd.byteSize,
        }),
      ),
    ];
  }),
  reply: ({ asset }) =>
    asset._tag === "Pending"
      ? { plan: asset.plan, windowEndsAt: asset.windowEndsAt }
      : { plan: { _tag: "Single" as const }, windowEndsAt: DateTime.makeUnsafe(0) },
  transitions: {
    /** The storage counts exactly the size the file declared. */
    RoomFollowsTheFile: ({ before, after, events }) =>
      events.length === 0 ||
      after.storage.used ===
        before.storage.used + (after.asset._tag === "Pending" ? after.asset.facts.byteSize : 0),
    /** An erased workspace takes no new files. */
    ErasedTakesNothing: ({ before, events }) => !before.storage.erased || events.length === 0,
  },
}) {}
