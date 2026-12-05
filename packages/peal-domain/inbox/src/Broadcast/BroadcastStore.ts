import type * as Domain from "@alchemy.run/domain";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { ContactId } from "../Contact/Contact.id.ts";
import { normalizeTags } from "../Contact/ContactStore.ts";
import { MessageTemplate } from "../Conversation/RichPayload.ts";
import { afterEnd, cursorOf, newestFirst, type PageEnd } from "../Page.ts";
import { Platform } from "../Platform.ts";
import { BroadcastId } from "./Broadcast.id.ts";

/** Lifecycle status of a broadcast campaign. */
export const BroadcastStatus = Schema.Literals([
  "draft",
  "scheduled",
  "sending",
  "completed",
  "failed",
  "cancelled",
]);
export type BroadcastStatus = typeof BroadcastStatus.Type;

/** Delivery status of a single broadcast recipient. */
export const BroadcastRecipientStatus = Schema.Literals([
  "pending",
  "sending",
  "sent",
  "failed",
  "skipped",
]);
export type BroadcastRecipientStatus = typeof BroadcastRecipientStatus.Type;

/** Summary delivery counts for a broadcast. */
export const BroadcastCounts = Schema.Struct({
  total: Schema.Int,
  pending: Schema.Int,
  sending: Schema.Int,
  sent: Schema.Int,
  failed: Schema.Int,
  skipped: Schema.Int,
});
export type BroadcastCounts = typeof BroadcastCounts.Type;

/**
 * A multi-recipient messaging broadcast campaign kept outside the event log.
 * Message copy and recipient metadata never reach audit logs or webhooks.
 */
export const BroadcastFact = Schema.Struct({
  broadcastId: BroadcastId,
  workspaceId: WorkspaceId,
  socialAccountId: SocialAccountId,
  platform: Platform,
  name: Schema.String,
  text: Schema.String,
  template: MessageTemplate.pipe(Schema.NullOr, Schema.optionalKey),
  tags: Schema.Array(Schema.String),
  status: BroadcastStatus,
  scheduledAt: Schema.NullOr(Schema.DateTimeUtc),
  startedAt: Schema.NullOr(Schema.DateTimeUtc),
  completedAt: Schema.NullOr(Schema.DateTimeUtc),
  counts: BroadcastCounts,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
});
export type BroadcastFact = typeof BroadcastFact.Type;

/** One recipient row of a broadcast, unique per `(broadcastId, contactId)`. */
export const BroadcastRecipientFact = Schema.Struct({
  broadcastId: BroadcastId,
  workspaceId: WorkspaceId,
  contactId: ContactId,
  platformUserId: Schema.String,
  status: BroadcastRecipientStatus,
  platformMessageId: Schema.NullOr(Schema.String),
  failureReason: Schema.NullOr(Schema.String),
  sentAt: Schema.NullOr(Schema.DateTimeUtc),
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc,
});
export type BroadcastRecipientFact = typeof BroadcastRecipientFact.Type;

export interface BroadcastFilter {
  readonly status?: BroadcastStatus;
  readonly socialAccountId?: SocialAccountId;
  readonly platform?: Platform;
}

export interface BroadcastPatch {
  readonly name?: string;
  readonly text?: string;
  readonly template?: MessageTemplate | null;
  readonly tags?: ReadonlyArray<string>;
}

export interface BroadcastRecipientFilter {
  readonly status?: BroadcastRecipientStatus;
}

export interface BroadcastRecipientInput {
  readonly contactId: ContactId;
  readonly platformUserId: string;
}

const emptyCounts: BroadcastCounts = {
  total: 0,
  pending: 0,
  sending: 0,
  sent: 0,
  failed: 0,
  skipped: 0,
};

/**
 * Store for messaging broadcasts and their per-recipient idempotent delivery
 * state. Supports atomic pending-recipient claims so retries never double-send.
 */
export class BroadcastStore extends Context.Service<
  BroadcastStore,
  {
    readonly create: (broadcast: Omit<BroadcastFact, "counts">) => Effect.Effect<BroadcastFact>;
    readonly get: (
      workspaceId: WorkspaceId,
      broadcastId: BroadcastId,
    ) => Effect.Effect<Option.Option<BroadcastFact>>;
    readonly update: (
      workspaceId: WorkspaceId,
      broadcastId: BroadcastId,
      patch: BroadcastPatch,
      at: DateTime.Utc,
    ) => Effect.Effect<Option.Option<BroadcastFact>>;
    readonly delete: (workspaceId: WorkspaceId, broadcastId: BroadcastId) => Effect.Effect<boolean>;
    readonly page: (
      workspaceId: WorkspaceId,
      filter: BroadcastFilter,
      page: { readonly after: Option.Option<PageEnd>; readonly take: number },
    ) => Effect.Effect<Domain.Query.Page<BroadcastFact>>;
    readonly addRecipients: (
      workspaceId: WorkspaceId,
      broadcastId: BroadcastId,
      recipients: ReadonlyArray<BroadcastRecipientInput>,
      at: DateTime.Utc,
    ) => Effect.Effect<{ readonly added: number; readonly total: number }>;
    readonly pageRecipients: (
      workspaceId: WorkspaceId,
      broadcastId: BroadcastId,
      filter: BroadcastRecipientFilter,
      page: { readonly after: Option.Option<PageEnd>; readonly take: number },
    ) => Effect.Effect<Domain.Query.Page<BroadcastRecipientFact>>;
    readonly listPendingRecipients: (
      broadcastId: BroadcastId,
    ) => Effect.Effect<ReadonlyArray<BroadcastRecipientFact>>;
    /** Atomically claims a `pending` recipient by moving it to `sending`. Returns false if already claimed/settled. */
    readonly claimRecipient: (
      broadcastId: BroadcastId,
      contactId: ContactId,
      at: DateTime.Utc,
    ) => Effect.Effect<boolean>;
    readonly settleRecipient: (
      broadcastId: BroadcastId,
      contactId: ContactId,
      outcome:
        | { readonly status: "sent"; readonly platformMessageId: string; readonly at: DateTime.Utc }
        | {
            readonly status: "failed" | "skipped";
            readonly reason: string;
            readonly at: DateTime.Utc;
          },
    ) => Effect.Effect<void>;
    readonly setStatus: (
      workspaceId: WorkspaceId,
      broadcastId: BroadcastId,
      status: BroadcastStatus,
      fields: {
        readonly scheduledAt?: DateTime.Utc | null;
        readonly startedAt?: DateTime.Utc | null;
        readonly completedAt?: DateTime.Utc | null;
        readonly at: DateTime.Utc;
      },
    ) => Effect.Effect<Option.Option<BroadcastFact>>;
    /** Returns scheduled broadcasts whose `scheduledAt <= before`. */
    readonly dueScheduled: (
      before: DateTime.Utc,
      limit: number,
    ) => Effect.Effect<ReadonlyArray<BroadcastFact>>;
    readonly forgetSocialAccount: (socialAccountId: SocialAccountId) => Effect.Effect<void>;
    readonly removeWorkspace: (workspaceId: WorkspaceId) => Effect.Effect<void>;
  }
>()("Peal/Inbox/BroadcastStore") {}

const recipientKey = (broadcastId: BroadcastId, contactId: ContactId) =>
  `${broadcastId}\u0000${contactId}`;

/** In-memory BroadcastStore for stories and tests. */
export const memoryBroadcastStore = (
  state: {
    readonly broadcasts: Map<string, Omit<BroadcastFact, "counts">>;
    readonly recipients: Map<string, BroadcastRecipientFact>;
  } = { broadcasts: new Map(), recipients: new Map() },
) => {
  const calls: Array<string> = [];

  const countsFor = (broadcastId: BroadcastId): BroadcastCounts => {
    let total = 0;
    let pending = 0;
    let sending = 0;
    let sent = 0;
    let failed = 0;
    let skipped = 0;
    for (const r of state.recipients.values()) {
      if (r.broadcastId !== broadcastId) continue;
      total += 1;
      if (r.status === "pending") pending += 1;
      else if (r.status === "sending") sending += 1;
      else if (r.status === "sent") sent += 1;
      else if (r.status === "failed") failed += 1;
      else if (r.status === "skipped") skipped += 1;
    }
    return { total, pending, sending, sent, failed, skipped };
  };

  const withCounts = (row: Omit<BroadcastFact, "counts">): BroadcastFact => ({
    ...row,
    counts: countsFor(row.broadcastId),
  });

  const layer = Layer.succeed(BroadcastStore, {
    create: (broadcast) =>
      Effect.sync(() => {
        const stored: Omit<BroadcastFact, "counts"> = {
          ...broadcast,
          tags: normalizeTags(broadcast.tags),
        };
        state.broadcasts.set(stored.broadcastId, stored);
        return { ...stored, counts: emptyCounts };
      }),
    get: (workspaceId, broadcastId) =>
      Effect.sync(() => {
        const found = state.broadcasts.get(broadcastId);
        return found !== undefined && found.workspaceId === workspaceId
          ? Option.some(withCounts(found))
          : Option.none();
      }),
    update: (workspaceId, broadcastId, patch, at) =>
      Effect.sync(() => {
        const found = state.broadcasts.get(broadcastId);
        if (found === undefined || found.workspaceId !== workspaceId) return Option.none();
        const updated: Omit<BroadcastFact, "counts"> = {
          ...found,
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.text !== undefined ? { text: patch.text } : {}),
          ...(patch.template !== undefined ? { template: patch.template } : {}),
          ...(patch.tags !== undefined ? { tags: normalizeTags(patch.tags) } : {}),
          updatedAt: at,
        };
        state.broadcasts.set(broadcastId, updated);
        return Option.some(withCounts(updated));
      }),
    delete: (workspaceId, broadcastId) =>
      Effect.sync(() => {
        const found = state.broadcasts.get(broadcastId);
        if (found === undefined || found.workspaceId !== workspaceId) return false;
        state.broadcasts.delete(broadcastId);
        for (const [k, r] of state.recipients) {
          if (r.broadcastId === broadcastId) state.recipients.delete(k);
        }
        return true;
      }),
    page: (workspaceId, filter, page) =>
      Effect.sync(() => {
        const all = [...state.broadcasts.values()]
          .filter((row) => {
            if (row.workspaceId !== workspaceId) return false;
            if (filter.status !== undefined && row.status !== filter.status) return false;
            if (
              filter.socialAccountId !== undefined &&
              row.socialAccountId !== filter.socialAccountId
            )
              return false;
            if (filter.platform !== undefined && row.platform !== filter.platform) return false;
            return true;
          })
          .map((row) => ({ at: row.createdAt, id: row.broadcastId, row: withCounts(row) }))
          .sort(newestFirst)
          .filter((entry) =>
            Option.match(page.after, {
              onNone: () => true,
              onSome: (end) => afterEnd(end)(entry),
            }),
          );
        const entries = all.slice(0, page.take);
        const last = entries.at(-1);
        return {
          entries: entries.map((e) => e.row),
          cursor: all.length > page.take && last !== undefined ? cursorOf(last) : null,
        };
      }),
    addRecipients: (workspaceId, broadcastId, recipients, at) =>
      Effect.sync(() => {
        let added = 0;
        for (const rec of recipients) {
          const key = recipientKey(broadcastId, rec.contactId);
          if (state.recipients.has(key)) continue;
          state.recipients.set(key, {
            broadcastId,
            workspaceId,
            contactId: rec.contactId,
            platformUserId: rec.platformUserId,
            status: "pending",
            platformMessageId: null,
            failureReason: null,
            sentAt: null,
            createdAt: at,
            updatedAt: at,
          });
          added += 1;
        }
        return { added, total: countsFor(broadcastId).total };
      }),
    pageRecipients: (workspaceId, broadcastId, filter, page) =>
      Effect.sync(() => {
        const all = [...state.recipients.values()]
          .filter((r) => {
            if (r.workspaceId !== workspaceId || r.broadcastId !== broadcastId) return false;
            if (filter.status !== undefined && r.status !== filter.status) return false;
            return true;
          })
          .map((r) => ({ at: r.createdAt, id: r.contactId, row: r }))
          .sort(newestFirst)
          .filter((entry) =>
            Option.match(page.after, {
              onNone: () => true,
              onSome: (end) => afterEnd(end)(entry),
            }),
          );
        const entries = all.slice(0, page.take);
        const last = entries.at(-1);
        return {
          entries: entries.map((e) => e.row),
          cursor: all.length > page.take && last !== undefined ? cursorOf(last) : null,
        };
      }),
    listPendingRecipients: (broadcastId) =>
      Effect.sync(() =>
        [...state.recipients.values()].filter(
          (r) => r.broadcastId === broadcastId && r.status === "pending",
        ),
      ),
    claimRecipient: (broadcastId, contactId, at) =>
      Effect.sync(() => {
        const key = recipientKey(broadcastId, contactId);
        const found = state.recipients.get(key);
        if (found === undefined || found.status !== "pending") return false;
        state.recipients.set(key, { ...found, status: "sending", updatedAt: at });
        return true;
      }),
    settleRecipient: (broadcastId, contactId, outcome) =>
      Effect.sync(() => {
        const key = recipientKey(broadcastId, contactId);
        const found = state.recipients.get(key);
        if (found === undefined) return;
        if (outcome.status === "sent") {
          state.recipients.set(key, {
            ...found,
            status: "sent",
            platformMessageId: outcome.platformMessageId,
            failureReason: null,
            sentAt: outcome.at,
            updatedAt: outcome.at,
          });
        } else {
          state.recipients.set(key, {
            ...found,
            status: outcome.status,
            failureReason: outcome.reason,
            updatedAt: outcome.at,
          });
        }
      }),
    setStatus: (workspaceId, broadcastId, status, fields) =>
      Effect.sync(() => {
        const found = state.broadcasts.get(broadcastId);
        if (found === undefined || found.workspaceId !== workspaceId) return Option.none();
        const updated: Omit<BroadcastFact, "counts"> = {
          ...found,
          status,
          ...(fields.scheduledAt !== undefined ? { scheduledAt: fields.scheduledAt } : {}),
          ...(fields.startedAt !== undefined ? { startedAt: fields.startedAt } : {}),
          ...(fields.completedAt !== undefined ? { completedAt: fields.completedAt } : {}),
          updatedAt: fields.at,
        };
        state.broadcasts.set(broadcastId, updated);
        return Option.some(withCounts(updated));
      }),
    dueScheduled: (before, limit) =>
      Effect.sync(() =>
        [...state.broadcasts.values()]
          .filter(
            (b) =>
              b.status === "scheduled" &&
              b.scheduledAt !== null &&
              DateTime.toEpochMillis(b.scheduledAt) <= DateTime.toEpochMillis(before),
          )
          .sort(
            (a, b) =>
              DateTime.toEpochMillis(a.scheduledAt!) - DateTime.toEpochMillis(b.scheduledAt!),
          )
          .slice(0, limit)
          .map(withCounts),
      ),
    forgetSocialAccount: (socialAccountId) =>
      Effect.sync(() => {
        calls.push(`forgetSocialAccount:${socialAccountId}`);
        for (const [id, b] of state.broadcasts) {
          if (b.socialAccountId !== socialAccountId) continue;
          state.broadcasts.delete(id);
          for (const [rk, r] of state.recipients) {
            if (r.broadcastId === id) state.recipients.delete(rk);
          }
        }
      }),
    removeWorkspace: (workspaceId) =>
      Effect.sync(() => {
        calls.push(`removeWorkspace:${workspaceId}`);
        for (const [id, b] of state.broadcasts) {
          if (b.workspaceId === workspaceId) state.broadcasts.delete(id);
        }
        for (const [rk, r] of state.recipients) {
          if (r.workspaceId === workspaceId) state.recipients.delete(rk);
        }
      }),
  });

  return { layer, state, calls };
};
