import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import { MediaAssetId } from "peal-domain-shared/MediaAsset.id";
import { memberWith, type Permission } from "peal-domain-shared/Permission";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { AltTextTooLong } from "./AltTextTooLong.rejection.ts";
import { AssetNotFound } from "./AssetNotFound.rejection.ts";
import { CloseUpload, UploadExpired, UploadWindowClosed } from "./CloseUpload.command.ts";
import {
  AssetExpired,
  AssetRejected,
  CompleteUpload,
  ProbeRequested,
  UploadFinished,
} from "./CompleteUpload.command.ts";
import { UploadCreated } from "./CreateUpload.command.ts";
import { AssetDeleted, DeleteAsset, InUse } from "./DeleteAsset.command.ts";
import { AssetDescribed, DescribeAsset } from "./DescribeAsset.command.ts";
import { contentTypeOf, kindOf, maxPages } from "./Format.ts";
import { AssetHeld, HoldAsset, NotPublishable } from "./HoldAsset.command.ts";
import { sameHolder } from "./Holder.ts";
import { AiGeneratedMarked, MarkAiGenerated } from "./MarkAiGenerated.command.ts";
import {
  RecordArrival,
  UploadIncomplete,
  UploadRejected,
  UploadStored,
} from "./RecordArrival.command.ts";
import { PartsOpened, RecordParts } from "./RecordParts.command.ts";
import { AssetReady, ProbeFailed, RecordProbe } from "./RecordProbe.command.ts";
import { AssetReleased, ReleaseAsset } from "./ReleaseAsset.command.ts";
import { AssetState, type Facts, isFinal, isLive, type Live, statusOf } from "./State.ts";
import { altTextOf, maxAltTextLength } from "./Text.ts";

// A member of the file's workspace whose role holds `permission`, and the
// file, still there and of that workspace; AssetNotFound for any other file,
// so a member never learns of another workspace's.
const memberOn = Effect.fn(function* (
  permission: Permission,
  s: AssetState,
  assetId: MediaAssetId,
  workspaceId: WorkspaceId,
) {
  yield* memberWith(permission, workspaceId);
  return yield* ownedBy(s, assetId, workspaceId);
});

const ownedBy = (
  s: AssetState,
  assetId: MediaAssetId,
  workspaceId: WorkspaceId,
): Effect.Effect<Live, AssetNotFound> =>
  isLive(s) && s.facts.workspaceId === workspaceId
    ? Effect.succeed(s)
    : Effect.fail(AssetNotFound.make({ assetId }));

const withFacts = (s: AssetState, f: (facts: Facts) => Facts): AssetState =>
  isLive(s) ? { ...s, facts: f(s.facts) } : s;

const replyStatus = (s: AssetState) =>
  isLive(s)
    ? { status: statusOf(s), probe: s._tag === "Uploaded" ? s.probe : null }
    : { status: "pending" as const, probe: null };

/**
 * One file of a workspace, keyed by its id, from the moment it is declared
 * to its deletion: whether its bytes arrived as declared, what the probe
 * read of them, its description, and the posts and articles that hold it.
 * The bucket is a second store outside any commit: every change the bucket
 * must follow is recorded here first, as an event, and a policy then makes
 * the bucket follow, at least once.
 */
export class Asset extends Domain.Aggregate(
  "Asset",
  {
    id: MediaAssetId,
    state: AssetState,
    initial: { _tag: "Absent" },
    events: [UploadCreated],
    commands: [
      RecordParts,
      CompleteUpload,
      RecordArrival,
      RecordProbe,
      DescribeAsset,
      MarkAiGenerated,
      DeleteAsset,
      HoldAsset,
      ReleaseAsset,
      CloseUpload,
    ],
    keyOf: (command) => command.assetId,
    decide: {
      RecordParts: (s, cmd) =>
        s._tag === "Pending" && s.plan._tag === "Multipart" && s.uploadId === null
          ? [PartsOpened.make({ uploadId: cmd.uploadId })]
          : [],

      CompleteUpload: Effect.fn(function* (s, cmd) {
        yield* memberWith("media:upload", cmd.workspaceId);
        if (s._tag === "Expired" && s.facts.workspaceId === cmd.workspaceId) {
          return yield* AssetExpired.make({ assetId: cmd.assetId });
        }
        const file = yield* ownedBy(s, cmd.assetId, cmd.workspaceId);
        if (file._tag === "Rejected")
          return yield* AssetRejected.make({ assetId: cmd.assetId, reason: file.reason });

        if (file._tag === "Pending") {
          if (file.checking) return [];
          const parts =
            file.plan._tag === "Multipart" && file.uploadId !== null
              ? { uploadId: file.uploadId, partSize: file.plan.partSize }
              : null;
          const { key, contentType, byteSize } = file.facts;
          return [UploadFinished.make({ key, contentType, byteSize, parts })];
        }
        if (
          file._tag === "Uploaded" &&
          file.probe !== "pending" &&
          !isFinal(kindOf(file.facts.contentType), file.probe, file.unreadable)
        ) {
          return [
            ProbeRequested.make({ key: file.facts.key, contentType: file.facts.contentType }),
          ];
        }
        return [];
      }),

      RecordArrival: (s, cmd) => {
        if (s._tag !== "Pending" || !s.checking) return [];
        const { arrival } = cmd;
        if (arrival._tag === "Missing") return [UploadIncomplete.make()];
        const { facts } = s;
        let reason: "sizeMismatch" | "typeMismatch" | null = null;
        if (arrival.byteSize !== facts.byteSize) {
          reason = "sizeMismatch";
        } else if (contentTypeOf(arrival.contentType) !== facts.contentType) {
          reason = "typeMismatch";
        }
        return reason === null
          ? [UploadStored.make({ key: facts.key, contentType: facts.contentType })]
          : [
              UploadRejected.make({
                workspaceId: facts.workspaceId,
                reason,
                key: facts.key,
                released: facts.byteSize,
              }),
            ];
      },

      RecordProbe: (s, cmd) => {
        if (s._tag !== "Uploaded" || s.probe !== "pending") return [];
        const { reading } = cmd;
        const { facts } = s;
        if (reading._tag === "Contradicted") {
          return [
            UploadRejected.make({
              workspaceId: facts.workspaceId,
              reason: "typeMismatch",
              key: facts.key,
              released: facts.byteSize,
            }),
          ];
        }
        if (reading._tag === "Read") {
          return reading.metadata.pages !== null && reading.metadata.pages > maxPages
            ? [ProbeFailed.make({ reason: "tooManyPages", unreadable: s.unreadable, final: true })]
            : [AssetReady.make({ metadata: reading.metadata })];
        }
        const unreadable = reading.reason === "unreadable" ? s.unreadable + 1 : s.unreadable;
        return [
          ProbeFailed.make({
            reason: reading.reason,
            unreadable,
            final: isFinal(kindOf(facts.contentType), reading.reason, unreadable),
          }),
        ];
      },

      DescribeAsset: Effect.fn(function* (s, cmd) {
        const file = yield* memberOn("media:upload", s, cmd.assetId, cmd.workspaceId);
        const altText = altTextOf(cmd.altText);
        if (altText !== null && altText.length > maxAltTextLength) {
          return yield* AltTextTooLong.make({
            length: altText.length,
            maxLength: maxAltTextLength,
          });
        }

        return altText === file.facts.altText ? [] : [AssetDescribed.make({ altText })];
      }),

      MarkAiGenerated: Effect.fn(function* (s, cmd) {
        const file = yield* memberOn("media:upload", s, cmd.assetId, cmd.workspaceId);

        return (file.facts.aiGenerated === true) === cmd.aiGenerated
          ? []
          : [AiGeneratedMarked.make({ aiGenerated: cmd.aiGenerated })];
      }),

      DeleteAsset: Effect.fn(function* (s, cmd) {
        const file = yield* memberOn("media:delete", s, cmd.assetId, cmd.workspaceId);
        if (file._tag === "Ready" && file.holders.length > 0) {
          return yield* InUse.make({ assetId: cmd.assetId, holders: file.holders });
        }

        return [
          AssetDeleted.make({
            workspaceId: file.facts.workspaceId,
            key: file.facts.key,
            uploadId: file._tag === "Pending" ? file.uploadId : null,
            released: file._tag === "Rejected" ? 0 : file.facts.byteSize,
          }),
        ];
      }),

      HoldAsset: Effect.fn(function* (s, cmd) {
        const file = yield* ownedBy(s, cmd.assetId, cmd.workspaceId);
        if (file._tag !== "Ready") {
          return yield* NotPublishable.make({
            assetId: cmd.assetId,
            reason: "notReady",
            status: statusOf(file),
          });
        }
        if (kindOf(file.facts.contentType) === "audio") {
          return yield* NotPublishable.make({
            assetId: cmd.assetId,
            reason: "audio",
            status: "ready",
          });
        }

        return file.holders.some((holder) => sameHolder(holder, cmd.holder))
          ? []
          : [AssetHeld.make({ holder: cmd.holder })];
      }),

      ReleaseAsset: (s, cmd) =>
        s._tag === "Ready" && s.holders.some((holder) => sameHolder(holder, cmd.holder))
          ? [AssetReleased.make({ holder: cmd.holder })]
          : [],

      CloseUpload: (s) => {
        if (s._tag === "Pending") {
          return [
            UploadExpired.make({
              workspaceId: s.facts.workspaceId,
              key: s.facts.key,
              uploadId: s.uploadId,
              released: s.facts.byteSize,
            }),
          ];
        }
        if (s._tag === "Rejected" || s._tag === "Deleted") {
          return [UploadWindowClosed.make({ key: s.facts.key })];
        }
        return [];
      },
    },
    evolve: {
      UploadCreated: (_, e, { at }) => ({
        _tag: "Pending" as const,
        facts: {
          workspaceId: e.workspaceId,
          contentType: e.contentType,
          byteSize: e.byteSize,
          key: e.key,
          fileName: e.fileName,
          altText: e.altText,
          ...(e.aiGenerated === true ? { aiGenerated: true } : {}),
          createdAt: at,
        },
        plan: e.plan,
        uploadId: null,
        windowEndsAt: e.windowEndsAt,
        checking: false,
      }),
      PartsOpened: (s, e) => (s._tag === "Pending" ? { ...s, uploadId: e.uploadId } : s),
      UploadFinished: (s) => (s._tag === "Pending" ? { ...s, checking: true } : s),
      UploadIncomplete: (s) => (s._tag === "Pending" ? { ...s, checking: false } : s),
      UploadStored: (s) =>
        s._tag === "Pending"
          ? { _tag: "Uploaded" as const, facts: s.facts, probe: "pending" as const, unreadable: 0 }
          : s,
      UploadRejected: (s, e) =>
        s._tag === "Pending" || s._tag === "Uploaded"
          ? { _tag: "Rejected" as const, facts: s.facts, reason: e.reason }
          : s,
      ProbeRequested: (s) => (s._tag === "Uploaded" ? { ...s, probe: "pending" as const } : s),
      AssetReady: (s, e) =>
        s._tag === "Uploaded"
          ? { _tag: "Ready" as const, facts: s.facts, metadata: e.metadata, holders: [] }
          : s,
      ProbeFailed: (s, e) =>
        s._tag === "Uploaded" ? { ...s, probe: e.reason, unreadable: e.unreadable } : s,
      AssetDescribed: (s, e) => withFacts(s, (facts) => ({ ...facts, altText: e.altText })),
      AiGeneratedMarked: (s, e) =>
        withFacts(s, (facts) => ({ ...facts, aiGenerated: e.aiGenerated })),
      AssetDeleted: (s) => (isLive(s) ? { _tag: "Deleted" as const, facts: s.facts } : s),
      AssetHeld: (s, e) => (s._tag === "Ready" ? { ...s, holders: [...s.holders, e.holder] } : s),
      AssetReleased: (s, e) =>
        s._tag === "Ready"
          ? { ...s, holders: s.holders.filter((holder) => !sameHolder(holder, e.holder)) }
          : s,
      UploadExpired: (s) =>
        s._tag === "Pending" ? { _tag: "Expired" as const, facts: s.facts } : s,
      UploadWindowClosed: (s) => s,
    },
    reply: {
      RecordParts: (s) => ({ uploadId: s._tag === "Pending" ? s.uploadId : null }),
      CompleteUpload: replyStatus,
      DescribeAsset: (s) => ({ altText: isLive(s) ? s.facts.altText : null }),
      MarkAiGenerated: (s) => ({ aiGenerated: isLive(s) && s.facts.aiGenerated === true }),
    },
    invariants: {
      /** A holder holds a file once, so one release lets it go. */
      EachHolderOnce: (s) =>
        s._tag !== "Ready" ||
        new Set(s.holders.map((holder) => `${holder.type}:${holder.id}`)).size === s.holders.length,
    },
  },
  {
    description:
      "One file of a workspace, from its declaration to its deletion: whether its bytes arrived as declared, what the probe read, its description and what holds it.",
  },
) {}
