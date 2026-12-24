import * as Domain from "@alchemy.run/domain";
import type { SocialAccountId, WorkspaceId } from "@peal/shared/Ids";
import type { ToldWebhookEvent } from "@peal/shared/WebhookEvents";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import { PublishDispatcher } from "../publishing/PublishDispatcher.external.ts";
import { retryPolicyDeliveryOrDie } from "../shared/PolicyRetry.ts";
import { SocialAccount } from "./SocialAccount.aggregate.ts";
import {
  AccountMarkedNeedsReconnect,
  SocialAccountConnected,
  SocialAccountDisconnected,
  TokenMarkedExpiringSoon,
} from "./SocialAccount.command.ts";

/** Emits Standard Webhooks for social account connection lifecycle transitions. */
export class AccountWebhooks extends Domain.Policy("AccountWebhooks", {
  from: SocialAccount,
  on: [
    SocialAccountConnected,
    SocialAccountDisconnected,
    AccountMarkedNeedsReconnect,
    TokenMarkedExpiringSoon,
  ],
}) {}

export const AccountWebhooksLive = AccountWebhooks.toLayer(
  Effect.gen(function* () {
    const dispatcher = yield* PublishDispatcher;

    return Effect.fn(function* ({ envelope, event }) {
      const eventIdentity = `seq_${String(envelope.seq)}`;
      const emit = (
        webhookEvent: ToldWebhookEvent,
        socialAccountId: SocialAccountId,
        workspaceId: WorkspaceId,
      ) =>
        retryPolicyDeliveryOrDie(
          "AccountWebhooks.emitWorkspaceEvent",
          {
            eventType: webhookEvent.type,
            socialAccountId,
            workspaceId,
          },
          dispatcher.emitWorkspaceEvent({
            event: webhookEvent,
            eventIdentity,
            occurredAt: envelope.at,
            subjectId: socialAccountId,
            workspaceId,
          }),
        );

      yield* Match.value(event).pipe(
        Match.tagsExhaustive({
          AccountMarkedNeedsReconnect: Effect.fn(function* (marked) {
            yield* emit(
              {
                data: {
                  expiresAt: null,
                  platform: marked.platform,
                  socialAccountId: marked.socialAccountId,
                },
                type: "social_account.reconnect_required",
              },
              marked.socialAccountId,
              marked.workspaceId,
            );
            yield* emit(
              {
                data: {
                  expiresAt: null,
                  organizationId: marked.workspaceId,
                  platform: marked.platform,
                  ...(marked.profileId !== undefined ? { profileId: marked.profileId } : {}),
                  socialAccountId: marked.socialAccountId,
                },
                type: "connection.reauth_required",
              },
              marked.socialAccountId,
              marked.workspaceId,
            );
          }),
          SocialAccountConnected: Effect.fn(function* (connected) {
            yield* emit(
              {
                data: {
                  platform: connected.platform,
                  reconnected: connected.reconnected,
                  socialAccountId: connected.socialAccountId,
                },
                type: "social_account.connected",
              },
              connected.socialAccountId,
              connected.workspaceId,
            );
            yield* emit(
              {
                data: {
                  organizationId: connected.workspaceId,
                  platform: connected.platform,
                  ...(connected.profileId !== undefined ? { profileId: connected.profileId } : {}),
                  reconnected: connected.reconnected,
                  socialAccountId: connected.socialAccountId,
                },
                type: "connection.connected",
              },
              connected.socialAccountId,
              connected.workspaceId,
            );
          }),
          SocialAccountDisconnected: Effect.fn(function* (disconnected) {
            yield* emit(
              {
                data: {
                  platform: disconnected.platform,
                  socialAccountId: disconnected.socialAccountId,
                },
                type: "social_account.disconnected",
              },
              disconnected.socialAccountId,
              disconnected.workspaceId,
            );
            yield* emit(
              {
                data: {
                  organizationId: disconnected.workspaceId,
                  platform: disconnected.platform,
                  ...(disconnected.profileId !== undefined
                    ? { profileId: disconnected.profileId }
                    : {}),
                  socialAccountId: disconnected.socialAccountId,
                },
                type: "connection.revoked",
              },
              disconnected.socialAccountId,
              disconnected.workspaceId,
            );
          }),
          TokenMarkedExpiringSoon: Effect.fn(function* (expiring) {
            yield* emit(
              {
                data: {
                  expiresAt: expiring.expiresAt,
                  platform: expiring.platform,
                  socialAccountId: expiring.socialAccountId,
                },
                type: "social_account.reconnect_required",
              },
              expiring.socialAccountId,
              expiring.workspaceId,
            );
            yield* emit(
              {
                data: {
                  expiresAt: expiring.expiresAt,
                  organizationId: expiring.workspaceId,
                  platform: expiring.platform,
                  ...(expiring.profileId !== undefined ? { profileId: expiring.profileId } : {}),
                  socialAccountId: expiring.socialAccountId,
                },
                type: "connection.reauth_required",
              },
              expiring.socialAccountId,
              expiring.workspaceId,
            );
          }),
        }),
      );
    });
  }),
);
