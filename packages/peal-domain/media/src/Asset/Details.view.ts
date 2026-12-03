import * as Domain from "@alchemy.run/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { MissingPermission } from "peal-domain-shared/MissingPermission.rejection";
import { memberWith } from "peal-domain-shared/Permission";
import { Session } from "peal-domain-shared/Session.middleware";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { Asset } from "./Asset.aggregate.ts";
import { AssetNotFound } from "./AssetNotFound.rejection.ts";
import { ContentType, Kind, kindOf } from "./Format.ts";
import { Holder } from "./Holder.ts";
import { Metadata } from "./Metadata.ts";
import { ProbeState, RejectionReason, Status } from "./State.ts";
import { AltText, FileName } from "./Text.ts";

export const DetailsState = Schema.Struct({
  workspaceId: Schema.NullOr(WorkspaceId),
  /** Null once the file is gone: never created, expired or deleted. */
  status: Schema.NullOr(Status),
  contentType: Schema.NullOr(ContentType),
  kind: Schema.NullOr(Kind),
  byteSize: Schema.Int,
  fileName: Schema.NullOr(FileName),
  altText: Schema.NullOr(AltText),
  /**
   * Whether the file was made or changed by AI: what the platforms' AI
   * labels are offered from. A view kept before it was read says not.
   */
  aiGenerated: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
  createdAt: Schema.NullOr(Schema.DateTimeUtc),
  /** While uploaded: the probe running (`pending`), or why it could not read the file yet. */
  probe: Schema.NullOr(ProbeState),
  /** Whether probing again cannot help. */
  probeFinal: Schema.Boolean,
  metadata: Schema.NullOr(Metadata),
  /** Why the stored file was refused. */
  rejection: Schema.NullOr(RejectionReason),
  /** The posts and articles on their way with it, which keep it from being deleted. */
  holders: Schema.Array(Holder),
});

/** One file as its workspace reads it, following it live from declared to ready. */
export class Details extends Domain.View(
  "Details",
  {
    from: [Asset],
    key: Asset,
    middleware: [Session],
    rejects: [MissingPermission, AssetNotFound],
    state: DetailsState,
    initial: {
      workspaceId: null,
      status: null,
      contentType: null,
      kind: null,
      byteSize: 0,
      fileName: null,
      altText: null,
      aiGenerated: false,
      createdAt: null,
      probe: null,
      probeFinal: false,
      metadata: null,
      rejection: null,
      holders: [],
    },
    evolve: {
      UploadCreated: (v, e, { at }) => ({
        ...v,
        workspaceId: e.workspaceId,
        status: "pending" as const,
        contentType: e.contentType,
        kind: kindOf(e.contentType),
        byteSize: e.byteSize,
        fileName: e.fileName,
        altText: e.altText,
        aiGenerated: e.aiGenerated === true,
        createdAt: at,
      }),
      UploadFinished: (v) => ({ ...v, status: "checking" as const }),
      UploadIncomplete: (v) => ({ ...v, status: "pending" as const }),
      UploadStored: (v) => ({ ...v, status: "uploaded" as const, probe: "pending" as const }),
      ProbeRequested: (v) => ({ ...v, probe: "pending" as const }),
      ProbeFailed: (v, e) => ({ ...v, probe: e.reason, probeFinal: e.final }),
      AssetReady: (v, e) => ({ ...v, status: "ready" as const, probe: null, metadata: e.metadata }),
      UploadRejected: (v, e) => ({
        ...v,
        status: "rejected" as const,
        probe: null,
        rejection: e.reason,
      }),
      AssetDescribed: (v, e) => ({ ...v, altText: e.altText }),
      AiGeneratedMarked: (v, e) => ({ ...v, aiGenerated: e.aiGenerated }),
      AssetHeld: (v, e) => ({ ...v, holders: [...v.holders, e.holder] }),
      AssetReleased: (v, e) => ({
        ...v,
        holders: v.holders.filter(
          (holder) => holder.type !== e.holder.type || holder.id !== e.holder.id,
        ),
      }),
      AssetDeleted: (v) => ({ ...v, status: null }),
      UploadExpired: (v) => ({ ...v, status: null }),
    },
  },
  {
    description:
      "One file of the workspace: its status (pending, checking, uploaded, ready or rejected), type, kind, size, name, description, whether AI made it, what the probe read or why it could not, and the posts and articles on their way with it. Needs media:read.",
  },
) {}

/** A member of the file's workspace with media:read; any other file reads as not found. */
export const DetailsLive = Details.toLayer(
  Effect.succeed(
    Effect.fn(function* (request, details) {
      const actor = yield* memberWith("media:read");
      if (
        details === null ||
        details.status === null ||
        details.workspaceId !== actor.workspaceId
      ) {
        return yield* AssetNotFound.make({ assetId: request.key.id });
      }
    }),
  ),
);
