import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  defaultBroadcastPageSize,
  type BroadcastRecipientSchema,
  type BroadcastSchema,
} from "peal-contract/BroadcastsGroup";
import {
  BroadcastNotCancellable,
  BroadcastNotEditable,
  BroadcastNotFound,
  BroadcastNotSendable,
  Forbidden,
  InvalidCursor,
  InvalidRequest,
  PlatformNotSupported,
  SocialAccountNotFound,
  WorkspaceNotFound,
} from "peal-contract/Errors";
import { InboxPlatformSchema } from "peal-contract/platform";
import { PublicApi } from "peal-contract/PublicApi";
import { BroadcastId } from "peal-domain-inbox/Broadcast/Broadcast.id";
import {
  type BroadcastFact,
  type BroadcastRecipientFact,
  type BroadcastRecipientInput,
  BroadcastStore,
} from "peal-domain-inbox/Broadcast/BroadcastStore";
import { ContactId } from "peal-domain-inbox/Contact/Contact.id";
import {
  type ContactFact,
  ContactStore,
  normalizeTags,
} from "peal-domain-inbox/Contact/ContactStore";
import { parseCursor } from "peal-domain-inbox/Page";
import { readMessages, sendMessages } from "peal-domain-inbox/Permissions";
import { messagesAllowed, Platform as InboxPlatform } from "peal-domain-inbox/Platform";
import type { Permission } from "peal-domain-shared/Permission";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { executeBroadcast } from "../Inbox/BroadcastRunner.ts";
import { randomUuid } from "../RandomIds.ts";
import { callerOf } from "./Domain.ts";

type PublicBroadcast = typeof BroadcastSchema.Type;
type PublicRecipient = typeof BroadcastRecipientSchema.Type;

const isContractPlatform = Schema.is(InboxPlatformSchema);
const isInboxPlatform = Schema.is(InboxPlatform);

const invalid = (field: string, message: string) =>
  InvalidRequest.make({
    field,
    message,
    issues: [{ path: ["body", field], message }],
  });

const broadcastOf = (row: BroadcastFact): PublicBroadcast => ({
  id: row.broadcastId,
  socialAccountId: row.socialAccountId,
  platform: isContractPlatform(row.platform) ? row.platform : "facebook",
  name: row.name,
  text: row.text,
  ...(row.template === undefined ? {} : { template: row.template }),
  tags: [...row.tags],
  status: row.status,
  scheduledAt: row.scheduledAt,
  startedAt: row.startedAt,
  completedAt: row.completedAt,
  counts: { ...row.counts },
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const recipientOf = (row: BroadcastRecipientFact): PublicRecipient => ({
  contactId: row.contactId,
  platformUserId: row.platformUserId,
  status: row.status,
  platformMessageId: row.platformMessageId,
  failureReason: row.failureReason,
  sentAt: row.sentAt,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

const requireMessagePermission = Effect.fn(function* (
  requestHeaders: Parameters<typeof callerOf>[0],
  askedWorkspace: string | undefined,
  permission: Permission,
  write: boolean,
) {
  const { actor, workspaceId } = yield* callerOf(requestHeaders, askedWorkspace, { write });
  if (actor._tag !== "Member") {
    return yield* Forbidden.make({ reason: "missingPermission", permission });
  }
  if (actor.workspaceId !== workspaceId) {
    return yield* WorkspaceNotFound.make({});
  }
  if (
    !actor.permissions.includes(permission) ||
    (actor.via?._tag === "Session" && actor.via.impersonatedBy !== undefined)
  ) {
    return yield* Forbidden.make({ reason: "missingPermission", permission });
  }

  return { actor, workspaceId };
});

/**
 * The broadcasts group (`/api/v1/broadcasts`).
 */
export const BroadcastsGroupLive = HttpApiBuilder.group(PublicApi, "broadcasts", (handlers) =>
  Effect.gen(function* () {
    const store = yield* BroadcastStore;
    const contacts = yield* ContactStore;
    const socialAccounts = yield* SocialAccountsInternalApi.Client;

    return handlers
      .handle(
        "list",
        Effect.fn(function* ({ headers, query, request }) {
          const { workspaceId } = yield* requireMessagePermission(
            request.headers,
            headers["peal-workspace"],
            readMessages,
            false,
          );
          const after =
            query.cursor === undefined
              ? Option.none()
              : yield* Option.match(parseCursor(query.cursor), {
                  onNone: () => Effect.fail(InvalidCursor.make({})),
                  onSome: (end) => Effect.succeedSome(end),
                });
          const page = yield* store.page(
            workspaceId,
            {
              ...(query.status === undefined ? {} : { status: query.status }),
              ...(query.socialAccountId === undefined
                ? {}
                : { socialAccountId: SocialAccountId.make(query.socialAccountId) }),
              ...(query.platform !== undefined && isInboxPlatform(query.platform)
                ? { platform: query.platform }
                : {}),
            },
            { after, take: query.limit ?? defaultBroadcastPageSize },
          );

          return {
            items: page.entries.map(broadcastOf),
            nextCursor: page.cursor,
          };
        }),
      )
      .handle(
        "create",
        Effect.fn(function* ({ headers, payload, request }) {
          const { workspaceId } = yield* requireMessagePermission(
            request.headers,
            headers["peal-workspace"],
            sendMessages,
            true,
          );
          const name = payload.name.trim();
          if (name === "") {
            return yield* invalid("name", "Broadcast name must not be empty.");
          }
          const text = (payload.text ?? "").trim();
          const template = payload.template ?? null;
          if (text === "" && template === null) {
            return yield* invalid(
              "text",
              "Provide message `text` or an approved WhatsApp `template`.",
            );
          }
          const socialAccountId = SocialAccountId.make(payload.socialAccountId);
          const access = yield* socialAccounts.Access.get(socialAccountId, { atLeast: [] }).pipe(
            Effect.orDie,
          );
          if (
            access === null ||
            access._tag !== "Connected" ||
            access.workspaceId !== workspaceId
          ) {
            return yield* SocialAccountNotFound.make({ socialAccountId: payload.socialAccountId });
          }
          if (!isInboxPlatform(access.platform) || !messagesAllowed(access.platform)) {
            return yield* PlatformNotSupported.make({
              platform: access.platform,
              message: `Platform "${access.platform}" does not support direct message broadcasts.`,
            });
          }
          if (template !== null && access.platform !== "whatsapp") {
            return yield* invalid(
              "template",
              "Message templates are only supported on WhatsApp Business broadcasts.",
            );
          }
          const now = yield* DateTime.now;
          const created = yield* store.create({
            broadcastId: BroadcastId.make(`bcast_${yield* randomUuid}`),
            workspaceId,
            socialAccountId,
            platform: access.platform,
            name,
            text,
            ...(template === null ? {} : { template }),
            tags: normalizeTags(payload.tags ?? []),
            status: "draft",
            scheduledAt: null,
            startedAt: null,
            completedAt: null,
            createdAt: now,
            updatedAt: now,
          });

          return broadcastOf(created);
        }),
      )
      .handle(
        "get",
        Effect.fn(function* ({ headers, params, request }) {
          const { workspaceId } = yield* requireMessagePermission(
            request.headers,
            headers["peal-workspace"],
            readMessages,
            false,
          );
          const found = yield* store.get(workspaceId, BroadcastId.make(params.broadcastId));
          if (Option.isNone(found)) {
            return yield* BroadcastNotFound.make({ broadcastId: params.broadcastId });
          }

          return broadcastOf(found.value);
        }),
      )
      .handle(
        "update",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { workspaceId } = yield* requireMessagePermission(
            request.headers,
            headers["peal-workspace"],
            sendMessages,
            true,
          );
          const broadcastId = BroadcastId.make(params.broadcastId);
          const existing = yield* store.get(workspaceId, broadcastId);
          if (Option.isNone(existing)) {
            return yield* BroadcastNotFound.make({ broadcastId: params.broadcastId });
          }
          if (existing.value.status !== "draft" && existing.value.status !== "scheduled") {
            return yield* BroadcastNotEditable.make({ status: existing.value.status });
          }
          if (
            payload.template !== undefined &&
            payload.template !== null &&
            existing.value.platform !== "whatsapp"
          ) {
            return yield* invalid(
              "template",
              "Message templates are only supported on WhatsApp Business broadcasts.",
            );
          }
          const now = yield* DateTime.now;
          const updated = yield* store.update(
            workspaceId,
            broadcastId,
            {
              ...(payload.name !== undefined ? { name: payload.name.trim() } : {}),
              ...(payload.text !== undefined ? { text: payload.text.trim() } : {}),
              ...(payload.template !== undefined ? { template: payload.template } : {}),
              ...(payload.tags !== undefined ? { tags: payload.tags } : {}),
            },
            now,
          );
          if (Option.isNone(updated)) {
            return yield* BroadcastNotFound.make({ broadcastId: params.broadcastId });
          }

          return broadcastOf(updated.value);
        }),
      )
      .handle(
        "delete",
        Effect.fn(function* ({ headers, params, request }) {
          const { workspaceId } = yield* requireMessagePermission(
            request.headers,
            headers["peal-workspace"],
            sendMessages,
            true,
          );
          const broadcastId = BroadcastId.make(params.broadcastId);
          const existing = yield* store.get(workspaceId, broadcastId);
          if (Option.isNone(existing)) {
            return yield* BroadcastNotFound.make({ broadcastId: params.broadcastId });
          }
          if (existing.value.status === "sending") {
            return yield* BroadcastNotEditable.make({ status: existing.value.status });
          }
          yield* store.delete(workspaceId, broadcastId);
        }),
      )
      .handle(
        "addRecipients",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { workspaceId } = yield* requireMessagePermission(
            request.headers,
            headers["peal-workspace"],
            sendMessages,
            true,
          );
          const broadcastId = BroadcastId.make(params.broadcastId);
          const existing = yield* store.get(workspaceId, broadcastId);
          if (Option.isNone(existing)) {
            return yield* BroadcastNotFound.make({ broadcastId: params.broadcastId });
          }
          if (existing.value.status !== "draft" && existing.value.status !== "scheduled") {
            return yield* BroadcastNotEditable.make({ status: existing.value.status });
          }
          const explicitIds = payload.contactIds ?? [];
          const tagFilter = normalizeTags(payload.tags ?? []);
          if (explicitIds.length === 0 && tagFilter.length === 0) {
            return yield* invalid(
              "contactIds",
              "Provide `contactIds` and/or `tags` to add broadcast recipients.",
            );
          }

          const resolved = new Map<string, ContactFact>();
          if (explicitIds.length > 0) {
            const loaded = yield* contacts.getMany(
              workspaceId,
              explicitIds.map((rawId) => ContactId.make(rawId)),
            );
            for (const c of loaded) resolved.set(c.contactId, c);
          }
          if (tagFilter.length > 0) {
            let cursor: Option.Option<
              ReturnType<typeof parseCursor> extends Option.Option<infer T> ? T : never
            > = Option.none();
            for (let pageIndex = 0; pageIndex < 20; pageIndex += 1) {
              const page = yield* contacts.page(
                workspaceId,
                { tags: tagFilter, platform: existing.value.platform },
                { after: cursor, take: 100 },
              );
              for (const c of page.entries) resolved.set(c.contactId, c);
              if (page.cursor === null) break;
              cursor = parseCursor(page.cursor);
              if (Option.isNone(cursor)) break;
            }
          }

          let skippedUnsubscribed = 0;
          let skippedMissingChannel = 0;
          const toAdd: Array<BroadcastRecipientInput> = [];
          for (const contact of resolved.values()) {
            if (!contact.isSubscribed) {
              skippedUnsubscribed += 1;
              continue;
            }
            const channel =
              contact.channels.find(
                (ch) =>
                  ch.platform === existing.value.platform &&
                  ch.socialAccountId === existing.value.socialAccountId,
              ) ?? contact.channels.find((ch) => ch.platform === existing.value.platform);
            if (channel === undefined) {
              skippedMissingChannel += 1;
              continue;
            }
            toAdd.push({
              contactId: contact.contactId,
              platformUserId: channel.platformUserId,
            });
          }

          const now = yield* DateTime.now;
          const result = yield* store.addRecipients(workspaceId, broadcastId, toAdd, now);

          return {
            added: result.added,
            totalRecipients: result.total,
            skippedUnsubscribed,
            skippedMissingChannel,
          };
        }),
      )
      .handle(
        "listRecipients",
        Effect.fn(function* ({ headers, params, query, request }) {
          const { workspaceId } = yield* requireMessagePermission(
            request.headers,
            headers["peal-workspace"],
            readMessages,
            false,
          );
          const broadcastId = BroadcastId.make(params.broadcastId);
          const existing = yield* store.get(workspaceId, broadcastId);
          if (Option.isNone(existing)) {
            return yield* BroadcastNotFound.make({ broadcastId: params.broadcastId });
          }
          const after =
            query.cursor === undefined
              ? Option.none()
              : yield* Option.match(parseCursor(query.cursor), {
                  onNone: () => Effect.fail(InvalidCursor.make({})),
                  onSome: (end) => Effect.succeedSome(end),
                });
          const page = yield* store.pageRecipients(
            workspaceId,
            broadcastId,
            query.status === undefined ? {} : { status: query.status },
            { after, take: query.limit ?? defaultBroadcastPageSize },
          );

          return {
            items: page.entries.map(recipientOf),
            nextCursor: page.cursor,
          };
        }),
      )
      .handle(
        "send",
        Effect.fn(function* ({ headers, params, request }) {
          const { workspaceId } = yield* requireMessagePermission(
            request.headers,
            headers["peal-workspace"],
            sendMessages,
            true,
          );
          const broadcastId = BroadcastId.make(params.broadcastId);
          const existing = yield* store.get(workspaceId, broadcastId);
          if (Option.isNone(existing)) {
            return yield* BroadcastNotFound.make({ broadcastId: params.broadcastId });
          }
          if (existing.value.status === "cancelled") {
            return yield* BroadcastNotSendable.make({ reason: "cancelled" });
          }
          if (existing.value.counts.total === 0) {
            return yield* BroadcastNotSendable.make({
              reason: "noRecipients",
              message: "Add at least one recipient before sending a broadcast.",
            });
          }
          const now = yield* DateTime.now;
          const result = yield* executeBroadcast(workspaceId, broadcastId, now);
          if (Option.isNone(result)) {
            return yield* BroadcastNotFound.make({ broadcastId: params.broadcastId });
          }
          if (result.value.status === "cancelled") {
            return yield* BroadcastNotSendable.make({ reason: "cancelled" });
          }

          return broadcastOf(result.value);
        }),
      )
      .handle(
        "schedule",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { workspaceId } = yield* requireMessagePermission(
            request.headers,
            headers["peal-workspace"],
            sendMessages,
            true,
          );
          const broadcastId = BroadcastId.make(params.broadcastId);
          const existing = yield* store.get(workspaceId, broadcastId);
          if (Option.isNone(existing)) {
            return yield* BroadcastNotFound.make({ broadcastId: params.broadcastId });
          }
          if (existing.value.status !== "draft" && existing.value.status !== "scheduled") {
            return yield* BroadcastNotSendable.make({ reason: existing.value.status });
          }
          const now = yield* DateTime.now;
          const updated = yield* store.setStatus(workspaceId, broadcastId, "scheduled", {
            expectedStatuses: ["draft", "scheduled"],
            scheduledAt: payload.scheduledAt,
            at: now,
          });
          if (Option.isNone(updated)) {
            const latest = yield* store.get(workspaceId, broadcastId);
            if (Option.isNone(latest)) {
              return yield* BroadcastNotFound.make({ broadcastId: params.broadcastId });
            }
            return yield* BroadcastNotSendable.make({ reason: latest.value.status });
          }

          return broadcastOf(updated.value);
        }),
      )
      .handle(
        "cancel",
        Effect.fn(function* ({ headers, params, request }) {
          const { workspaceId } = yield* requireMessagePermission(
            request.headers,
            headers["peal-workspace"],
            sendMessages,
            true,
          );
          const broadcastId = BroadcastId.make(params.broadcastId);
          const existing = yield* store.get(workspaceId, broadcastId);
          if (Option.isNone(existing)) {
            return yield* BroadcastNotFound.make({ broadcastId: params.broadcastId });
          }
          if (existing.value.status !== "draft" && existing.value.status !== "scheduled") {
            return yield* BroadcastNotCancellable.make({ status: existing.value.status });
          }
          const now = yield* DateTime.now;
          const updated = yield* store.setStatus(workspaceId, broadcastId, "cancelled", {
            expectedStatuses: ["draft", "scheduled"],
            scheduledAt: null,
            at: now,
          });
          if (Option.isNone(updated)) {
            const latest = yield* store.get(workspaceId, broadcastId);
            if (Option.isNone(latest)) {
              return yield* BroadcastNotFound.make({ broadcastId: params.broadcastId });
            }
            return yield* BroadcastNotCancellable.make({ status: latest.value.status });
          }

          return broadcastOf(updated.value);
        }),
      );
  }),
);
