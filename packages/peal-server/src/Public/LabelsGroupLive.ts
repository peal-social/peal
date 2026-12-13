import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as Option from "effect/Option";
import {
  ConversationNotFound,
  Forbidden,
  InvalidRequest,
  LabelUnavailable,
  PlatformNotSupported,
  SocialAccountNotFound,
  WorkspaceNotFound,
} from "peal-contract/Errors";
import { PublicApi } from "peal-contract/PublicApi";
import { ConversationStore } from "peal-domain-inbox/Conversation/ConversationStore";
import { readMessages, sendMessages } from "peal-domain-inbox/Permissions";
import type { Permission } from "peal-domain-shared/Permission";
import { SocialAccountId } from "peal-domain-shared/SocialAccount.id";
import type { WorkspaceId } from "peal-domain-shared/Workspace.id";
import { InternalApi as SocialAccountsInternalApi } from "peal-domain-social-accounts/InternalApi.api";
import { InboxGate } from "../Inbox/GateLive.ts";
import { InboxRefused } from "../Inbox/InboxPlatforms.ts";
import { callerOf } from "./Domain.ts";
import { encodePublicConversationId, resolveConversationId } from "./MessagesGroupLive.ts";

const unsupportedLabelPlatform = (platform: string) =>
  PlatformNotSupported.make({
    platform,
    message: `Messenger Page labels are only supported on Facebook Pages (received platform "${platform}").`,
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
 * Facebook Messenger Page custom labels group (`/api/v1/inbox/labels` and
 * `/api/v1/inbox/conversations/:conversationId/labels`). Strictly rejects
 * non-Facebook accounts and conversations with `400 PlatformNotSupported`.
 */
export const LabelsGroupLive = HttpApiBuilder.group(PublicApi, "labels", (handlers) =>
  Effect.gen(function* () {
    const socialAccounts = yield* SocialAccountsInternalApi.Client;
    const conversations = yield* ConversationStore;
    const inboxGateOption = yield* Effect.serviceOption(InboxGate);

    const resolveFacebookAccount = Effect.fn(function* (
      workspaceId: WorkspaceId,
      rawAccountId: string,
    ) {
      const socialAccountId = SocialAccountId.make(rawAccountId);
      const access = yield* socialAccounts.Access.get(socialAccountId, { atLeast: [] }).pipe(
        Effect.orDie,
      );
      if (access === null || access._tag !== "Connected" || access.workspaceId !== workspaceId) {
        return yield* SocialAccountNotFound.make({ socialAccountId: rawAccountId });
      }
      if (access.platform !== "facebook") {
        return yield* unsupportedLabelPlatform(access.platform);
      }
      if (access.disabled || access.reconnectNeeded) {
        return yield* LabelUnavailable.make({
          reason: access.reconnectNeeded ? "reconnectNeeded" : "disabled",
        });
      }

      return socialAccountId;
    });

    const resolveFacebookConversation = Effect.fn(function* (
      workspaceId: WorkspaceId,
      rawConversationId: string,
    ) {
      const conversationId = resolveConversationId(rawConversationId);
      const found = yield* conversations.facts(conversationId);
      if (Option.isNone(found) || found.value.workspaceId !== workspaceId) {
        return yield* ConversationNotFound.make({ conversationId: rawConversationId });
      }
      if (found.value.platform !== "facebook") {
        return yield* unsupportedLabelPlatform(found.value.platform);
      }
      const psid = found.value.participants[0]?.platformId ?? "";
      if (psid === "") {
        return yield* LabelUnavailable.make({
          reason: "missingParticipant",
          message: "Conversation has no Messenger participant PSID to label.",
        });
      }
      const access = yield* socialAccounts.Access.get(found.value.socialAccountId, {
        atLeast: [],
      }).pipe(Effect.orDie);
      if (
        access === null ||
        access._tag !== "Connected" ||
        access.disabled ||
        access.reconnectNeeded
      ) {
        return yield* LabelUnavailable.make({
          reason:
            access !== null && access._tag === "Connected" && access.reconnectNeeded
              ? "reconnectNeeded"
              : "socialAccountUnavailable",
        });
      }

      return {
        conversationId,
        publicId: encodePublicConversationId(conversationId),
        socialAccountId: found.value.socialAccountId,
        psid,
      };
    });

    const runLabelCall = <A>(
      socialAccountId: SocialAccountId,
      fn: (
        labels: NonNullable<
          Parameters<Parameters<InboxGate["Service"]["through"]>[1]>[0]["adapter"]["labels"]
        >,
        secret: Parameters<Parameters<InboxGate["Service"]["through"]>[1]>[0]["secret"],
      ) => Effect.Effect<A, InboxRefused>,
    ): Effect.Effect<A, LabelUnavailable> => {
      if (Option.isNone(inboxGateOption)) {
        return Effect.fail(LabelUnavailable.make({ reason: "platformUnavailable" }));
      }
      return inboxGateOption.value
        .through(socialAccountId, ({ adapter, secret }) =>
          adapter.labels === undefined
            ? Effect.fail(InboxRefused.make({ reason: "platformUnavailable" }))
            : fn(adapter.labels, secret),
        )
        .pipe(Effect.mapError((failed) => LabelUnavailable.make({ reason: failed.reason })));
    };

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
          const socialAccountId = yield* resolveFacebookAccount(workspaceId, query.socialAccountId);
          const items = yield* runLabelCall(socialAccountId, (labels, secret) =>
            labels.listLabels({ secret }),
          );

          return { socialAccountId, items: [...items] };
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
            const message = "Label name must not be empty.";
            return yield* InvalidRequest.make({
              field: "name",
              message,
              issues: [{ path: ["body", "name"], message }],
            });
          }
          const socialAccountId = yield* resolveFacebookAccount(
            workspaceId,
            payload.socialAccountId,
          );
          return yield* runLabelCall(socialAccountId, (labels, secret) =>
            labels.createLabel({ secret, name }),
          );
        }),
      )
      .handle(
        "delete",
        Effect.fn(function* ({ headers, params, query, request }) {
          const { workspaceId } = yield* requireMessagePermission(
            request.headers,
            headers["peal-workspace"],
            sendMessages,
            true,
          );
          const socialAccountId = yield* resolveFacebookAccount(workspaceId, query.socialAccountId);
          yield* runLabelCall(socialAccountId, (labels, secret) =>
            labels.deleteLabel({ secret, labelId: params.labelId }),
          );
        }),
      )
      .handle(
        "listForConversation",
        Effect.fn(function* ({ headers, params, request }) {
          const { workspaceId } = yield* requireMessagePermission(
            request.headers,
            headers["peal-workspace"],
            readMessages,
            false,
          );
          const conv = yield* resolveFacebookConversation(workspaceId, params.conversationId);
          const items = yield* runLabelCall(conv.socialAccountId, (labels, secret) =>
            labels.listConversationLabels({ secret, psid: conv.psid }),
          );

          return { conversationId: conv.publicId, items: [...items] };
        }),
      )
      .handle(
        "assignToConversation",
        Effect.fn(function* ({ headers, params, payload, request }) {
          const { workspaceId } = yield* requireMessagePermission(
            request.headers,
            headers["peal-workspace"],
            sendMessages,
            true,
          );
          const conv = yield* resolveFacebookConversation(workspaceId, params.conversationId);
          yield* runLabelCall(conv.socialAccountId, (labels, secret) =>
            labels.assignLabel({ secret, labelId: payload.labelId, psid: conv.psid }),
          );

          return { conversationId: conv.publicId, labelId: payload.labelId };
        }),
      )
      .handle(
        "removeFromConversation",
        Effect.fn(function* ({ headers, params, request }) {
          const { workspaceId } = yield* requireMessagePermission(
            request.headers,
            headers["peal-workspace"],
            sendMessages,
            true,
          );
          const conv = yield* resolveFacebookConversation(workspaceId, params.conversationId);
          yield* runLabelCall(conv.socialAccountId, (labels, secret) =>
            labels.removeLabel({ secret, labelId: params.labelId, psid: conv.psid }),
          );
        }),
      );
  }),
);
