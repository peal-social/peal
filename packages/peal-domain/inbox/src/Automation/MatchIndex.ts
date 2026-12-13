import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { CommentId } from "../Comment/Comment.id.ts";
import { ReplyId } from "../Comment/Reply.id.ts";
import { SkipReason } from "./AnswerComment.command.ts";
import { AutomationId } from "./Automation.id.ts";

/** Non-PII trigger classification for Instagram DM-delivered triggers (`story_reply`, `story_mention`). */
export const MessageTriggerKind = Schema.Literals(["story_reply", "story_mention"]);
export type MessageTriggerKind = typeof MessageTriggerKind.Type;

/** High-level execution status for a comment that matched an automation. */
export const ExecutionStatus = Schema.Literals(["pending", "sent", "failed", "skipped", "gated"]);
export type ExecutionStatus = typeof ExecutionStatus.Type;

/** Per-channel (DM or public reply) delivery status. */
export const DeliveryStatus = Schema.Literals(["pending", "sent", "failed", "unconfirmed"]);
export type DeliveryStatus = typeof DeliveryStatus.Type;

/** What an automation did with a comment that matched its trigger: pending, sent, failed, skipped, or gated. */
export const MatchRow = Schema.Struct({
  automationId: AutomationId,
  commentId: CommentId,
  outcome: Schema.Union([
    Schema.TaggedStruct("Replied", { replyId: ReplyId }),
    Schema.TaggedStruct("Skipped", { reason: SkipReason }),
  ]),
  status: Schema.optionalKey(ExecutionStatus),
  dmReplyId: Schema.NullOr(ReplyId).pipe(Schema.optionalKey),
  publicReplyId: Schema.NullOr(ReplyId).pipe(Schema.optionalKey),
  dmStatus: Schema.NullOr(DeliveryStatus).pipe(Schema.optionalKey),
  publicReplyStatus: Schema.NullOr(DeliveryStatus).pipe(Schema.optionalKey),
  failureCode: Schema.NullOr(Schema.String).pipe(Schema.optionalKey),
  at: Schema.DateTimeUtc,
  updatedAt: Schema.optionalKey(Schema.DateTimeUtc),
});
export type MatchRow = typeof MatchRow.Type;

/** A recent non-matching comment sample kept outside the event log for keyword debugging (zero author PII). */
export const MissRow = Schema.Struct({
  automationId: AutomationId,
  commentId: CommentId,
  textSnippet: Schema.String,
  writtenAt: Schema.DateTimeUtc,
  at: Schema.DateTimeUtc,
});
export type MissRow = typeof MissRow.Type;

/** The most matches the `Matches` query answers. */
export const maxMatches = 100;

/** The most recent non-matching comment samples kept per automation. */
export const maxMissesPerAutomation = 50;

/** Maximum length of a stored miss comment snippet. */
export const maxMissSnippetLength = 200;

/** Resolves the effective execution status of a `MatchRow` (supporting legacy rows without `status`). */
export const executionStatusOf = (row: MatchRow): ExecutionStatus => {
  if (row.status !== undefined) return row.status;
  return row.outcome._tag === "Skipped" ? "skipped" : "pending";
};

export interface MatchStatus {
  readonly status: ExecutionStatus;
  readonly failureCode: string | null;
}

/** Recomputes overall execution status and failure code from DM and public reply delivery states. */
export const computeMatchStatus = (row: {
  readonly outcome: MatchRow["outcome"];
  readonly dmReplyId: ReplyId | null;
  readonly publicReplyId: ReplyId | null;
  readonly dmStatus: DeliveryStatus | null;
  readonly publicReplyStatus: DeliveryStatus | null;
  readonly dmFailureCode: string | null;
  readonly publicFailureCode: string | null;
}): MatchStatus => {
  if (row.outcome._tag === "Skipped") {
    const reason: string = row.outcome.reason;
    return {
      status: reason === "notFollower" ? "gated" : "skipped",
      failureCode: reason,
    };
  }
  if (row.dmReplyId !== null) {
    if (row.dmStatus === "failed") {
      return { status: "failed", failureCode: row.dmFailureCode };
    }
    if (row.dmStatus === "sent") {
      if (row.publicReplyId === null || row.publicReplyStatus === "sent") {
        return { status: "sent", failureCode: null };
      }
      if (row.publicReplyStatus === "failed") {
        return { status: "failed", failureCode: row.publicFailureCode };
      }
      return { status: "pending", failureCode: null };
    }
    return { status: "pending", failureCode: null };
  }
  if (row.publicReplyStatus === "sent") return { status: "sent", failureCode: null };
  if (row.publicReplyStatus === "failed") {
    return { status: "failed", failureCode: row.publicFailureCode };
  }
  return { status: "pending", failureCode: null };
};

export interface SettleReplyInput {
  readonly replyId: ReplyId;
  readonly kind: "dm" | "reply";
  readonly deliveryStatus: DeliveryStatus;
  readonly failureCode: string | null;
  readonly at: DateTime.Utc;
}

export interface AttachPublicReplyInput {
  readonly automationId: AutomationId;
  readonly commentId: CommentId;
  readonly publicReplyId: ReplyId;
  readonly at: DateTime.Utc;
}

/**
 * Each automation's matches and recent misses, outside the model: `Matching`
 * and `MatchDelivery` write matches, `Triggering` writes misses, and
 * `Matches` / `Misses` queries read them. A match written again replaces
 * the one for the same comment, so a replay converges.
 */
export class MatchIndex extends Context.Service<
  MatchIndex,
  {
    readonly record: (row: MatchRow) => Effect.Effect<void>;
    readonly attachPublicReply: (input: AttachPublicReplyInput) => Effect.Effect<void>;
    readonly settleReply: (input: SettleReplyInput) => Effect.Effect<void>;
    /** The automation's latest matches, newest first, optionally filtered by execution `status`, at most `limit`. */
    readonly latest: (
      automationId: AutomationId,
      limit: number,
      status?: ExecutionStatus,
    ) => Effect.Effect<ReadonlyArray<MatchRow>>;
    readonly recordMiss: (row: MissRow) => Effect.Effect<void>;
    /** Recent non-matching comment samples for keyword debugging, newest first. */
    readonly misses: (
      automationId: AutomationId,
      limit: number,
    ) => Effect.Effect<ReadonlyArray<MissRow>>;
    /** Records an Instagram Story trigger hint (`story_reply` or `story_mention`) keyed by `(socialAccountId, platformMessageId)` (zero PII). */
    readonly recordMessageTrigger: (input: {
      readonly socialAccountId: SocialAccountId;
      readonly platformMessageId: string;
      readonly kind: MessageTriggerKind;
      readonly at: DateTime.Utc;
    }) => Effect.Effect<void>;
    /** Looks up a previously recorded Story trigger hint for `(socialAccountId, platformMessageId)`. */
    readonly messageTrigger: (
      socialAccountId: SocialAccountId,
      platformMessageId: string,
    ) => Effect.Effect<MessageTriggerKind | null>;
    readonly remove: (automationId: AutomationId) => Effect.Effect<void>;
  }
>()("Peal/Inbox/MatchIndex") {}

/** An index in memory over `rows` (and optional `missRows`), for stories and tests. */
export const memoryMatchIndexOf = (
  rows: Map<string, MatchRow>,
  missRows: Map<string, MissRow> = new Map(),
  messageTriggers: Map<string, MessageTriggerKind> = new Map(),
) => {
  const keyOf = (automationId: string, commentId: string) => `${automationId}\u0000${commentId}`;
  return Layer.succeed(MatchIndex, {
    record: (row) =>
      Effect.sync(() => {
        const key = keyOf(row.automationId, row.commentId);
        const existing = rows.get(key);
        // Preserve delivery settlements if MatchDelivery arrived before Matching replay.
        if (
          existing !== undefined &&
          row.outcome._tag === "Replied" &&
          existing.outcome._tag === "Replied"
        ) {
          const dmReplyId = row.dmReplyId ?? existing.dmReplyId ?? null;
          const publicReplyId = row.publicReplyId ?? existing.publicReplyId ?? null;
          const dmStatus =
            existing.dmStatus !== undefined &&
            existing.dmStatus !== null &&
            existing.dmStatus !== "pending"
              ? existing.dmStatus
              : (row.dmStatus ?? null);
          const publicReplyStatus =
            existing.publicReplyStatus !== undefined &&
            existing.publicReplyStatus !== null &&
            existing.publicReplyStatus !== "pending"
              ? existing.publicReplyStatus
              : (row.publicReplyStatus ?? null);
          const computed = computeMatchStatus({
            outcome: row.outcome,
            dmReplyId,
            publicReplyId,
            dmStatus,
            publicReplyStatus,
            dmFailureCode: dmStatus === "failed" ? (existing.failureCode ?? null) : null,
            publicFailureCode:
              publicReplyStatus === "failed" ? (existing.failureCode ?? null) : null,
          });
          rows.set(key, {
            ...row,
            dmReplyId,
            publicReplyId,
            dmStatus,
            publicReplyStatus,
            status: computed.status,
            failureCode: computed.failureCode,
            updatedAt: existing.updatedAt ?? row.updatedAt ?? row.at,
          });
          return;
        }
        rows.set(key, row);
      }),
    attachPublicReply: ({ automationId, commentId, publicReplyId, at }) =>
      Effect.sync(() => {
        const key = keyOf(automationId, commentId);
        const existing = rows.get(key);
        if (existing === undefined || existing.outcome._tag !== "Replied") return;
        const publicReplyStatus = existing.publicReplyStatus ?? "pending";
        const computed = computeMatchStatus({
          outcome: existing.outcome,
          dmReplyId: existing.dmReplyId ?? null,
          publicReplyId,
          dmStatus: existing.dmStatus ?? null,
          publicReplyStatus,
          dmFailureCode: existing.dmStatus === "failed" ? (existing.failureCode ?? null) : null,
          publicFailureCode: publicReplyStatus === "failed" ? (existing.failureCode ?? null) : null,
        });
        rows.set(key, {
          ...existing,
          publicReplyId,
          publicReplyStatus,
          status: computed.status,
          failureCode: computed.failureCode,
          updatedAt: at,
        });
      }),
    settleReply: ({ replyId, kind, deliveryStatus, failureCode, at }) =>
      Effect.sync(() => {
        for (const [key, existing] of rows) {
          if (existing.outcome._tag !== "Replied") continue;
          const matchesDm =
            kind === "dm" &&
            (existing.dmReplyId === replyId || existing.outcome.replyId === replyId);
          const matchesPublic =
            kind === "reply" &&
            (existing.publicReplyId === replyId ||
              (existing.dmReplyId == null && existing.outcome.replyId === replyId));
          if (!matchesDm && !matchesPublic) continue;

          const dmReplyId = matchesDm ? replyId : (existing.dmReplyId ?? null);
          const publicReplyId = matchesPublic ? replyId : (existing.publicReplyId ?? null);
          const dmStatus = matchesDm ? deliveryStatus : (existing.dmStatus ?? null);
          const publicReplyStatus = matchesPublic
            ? deliveryStatus
            : (existing.publicReplyStatus ?? null);
          let dmFailureCode: string | null = null;
          if (matchesDm) {
            dmFailureCode = failureCode;
          } else if (dmStatus === "failed") {
            dmFailureCode = existing.failureCode ?? null;
          }
          let publicFailureCode: string | null = null;
          if (matchesPublic) {
            publicFailureCode = failureCode;
          } else if (publicReplyStatus === "failed") {
            publicFailureCode = existing.failureCode ?? null;
          }
          const computed = computeMatchStatus({
            outcome: existing.outcome,
            dmReplyId,
            publicReplyId,
            dmStatus,
            publicReplyStatus,
            dmFailureCode,
            publicFailureCode,
          });
          rows.set(key, {
            ...existing,
            dmReplyId,
            publicReplyId,
            dmStatus,
            publicReplyStatus,
            status: computed.status,
            failureCode: computed.failureCode,
            updatedAt: at,
          });
        }
      }),
    latest: (automationId, limit, status) =>
      Effect.sync(() =>
        [...rows.values()]
          .filter(
            (row) =>
              row.automationId === automationId &&
              (status === undefined || executionStatusOf(row) === status),
          )
          .sort(
            (a, b) =>
              DateTime.toEpochMillis(b.at) - DateTime.toEpochMillis(a.at) ||
              (a.commentId < b.commentId ? 1 : -1),
          )
          .slice(0, limit),
      ),
    recordMiss: (row) =>
      Effect.sync(() => {
        missRows.set(keyOf(row.automationId, row.commentId), row);
        const own = [...missRows.entries()]
          .filter(([, entry]) => entry.automationId === row.automationId)
          .sort(
            ([, a], [, b]) =>
              DateTime.toEpochMillis(b.at) - DateTime.toEpochMillis(a.at) ||
              (a.commentId < b.commentId ? 1 : -1),
          );
        for (const [staleKey] of own.slice(maxMissesPerAutomation)) {
          missRows.delete(staleKey);
        }
      }),
    misses: (automationId, limit) =>
      Effect.sync(() =>
        [...missRows.values()]
          .filter((row) => row.automationId === automationId)
          .sort(
            (a, b) =>
              DateTime.toEpochMillis(b.at) - DateTime.toEpochMillis(a.at) ||
              (a.commentId < b.commentId ? 1 : -1),
          )
          .slice(0, limit),
      ),
    recordMessageTrigger: ({ socialAccountId, platformMessageId, kind }) =>
      Effect.sync(() => {
        messageTriggers.set(keyOf(socialAccountId, platformMessageId), kind);
      }),
    messageTrigger: (socialAccountId, platformMessageId) =>
      Effect.sync(() => messageTriggers.get(keyOf(socialAccountId, platformMessageId)) ?? null),
    remove: (automationId) =>
      Effect.sync(() => {
        for (const [key, row] of rows) if (row.automationId === automationId) rows.delete(key);
        for (const [key, row] of missRows) {
          if (row.automationId === automationId) missRows.delete(key);
        }
      }),
  });
};

export const MemoryMatchIndex = Layer.suspend(() => memoryMatchIndexOf(new Map()));
