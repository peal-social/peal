import { Story } from "@alchemy.run/domain/Story";
import { describe, it } from "@effect/vitest";
import { ConnectLinkId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import * as DateTime from "effect/DateTime";
import * as Redacted from "effect/Redacted";
import { Accounts, AccountsHandlers } from "../src/accounts/Accounts.model.ts";
import { ConnectLink } from "../src/accounts/ConnectLink.aggregate.ts";
import {
  ConnectLinkCreated,
  ConnectLinkExhausted,
  ConnectLinkExpired,
  ConnectLinkRevoked,
  ConnectLinkUsed,
  CreateConnectLink,
  InvalidConnectToken,
  RecordConnectLinkUse,
  RevokeConnectLink,
} from "../src/accounts/ConnectLink.command.ts";
import { ReconnectAlerts } from "../src/accounts/ReconnectAlerts.external.ts";
import { SocialAccount } from "../src/accounts/SocialAccount.aggregate.ts";
import {
  AccountMarkedNeedsReconnect,
  ConnectSocialAccount,
  DisconnectSocialAccount,
  MarkNeedsReconnect,
  MarkTokenExpiringSoon,
  SetXAnalyticsOptIn,
  SocialAccountConnected,
  SocialAccountDisconnected,
  TokenMarkedExpiringSoon,
  XAnalyticsOptInUpdated,
  XPlatformOnly,
} from "../src/accounts/SocialAccount.command.ts";
import { WorkspaceConnections } from "../src/accounts/WorkspaceConnections.view.ts";
import { humanMember, system, visitor } from "../src/shared/Actor.ts";
import { CurrentActor } from "../src/shared/CurrentActor.context.ts";

const story = Story.make(Accounts, {
  layer: AccountsHandlers,
  stub: [ReconnectAlerts],
});

const wsId = WorkspaceId.make("ws_agency");
const ownerId = UserId.make("usr_owner");

describe("Accounts model", () => {
  it.effect("connects accounts, enforces X analytics opt-in, and fires reconnect alerts", () => {
    const liId = SocialAccountId.make("sa_li_1");
    const xId = SocialAccountId.make("sa_x_1");
    const liRef = SocialAccount.ref(liId);
    const xRef = SocialAccount.ref(xId);
    const expiresAt = DateTime.makeUnsafe("2026-12-20T00:00:00Z");

    return story(
      Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
      Story.when(
        new ConnectSocialAccount({
          displayName: "Peal Page",
          externalAccountId: "urn:li:organization:1001",
          handle: "peal-social",
          loginKind: "linkedinPage",
          platform: "linkedin",
          socialAccountId: liId,
          tokenExpiresAt: expiresAt,
          vaultRef: "vault:li:1001",
          workspaceId: wsId,
        }),
      ),
      Story.then(
        liRef,
        new SocialAccountConnected({
          displayName: "Peal Page",
          externalAccountId: "urn:li:organization:1001",
          handle: "peal-social",
          loginKind: "linkedinPage",
          platform: "linkedin",
          reconnected: false,
          socialAccountId: liId,
          tokenExpiresAt: expiresAt,
          vaultRef: "vault:li:1001",
          workspaceId: wsId,
        }),
      ),
      Story.replied({ socialAccountId: liId }),
      Story.when(
        new SetXAnalyticsOptIn({ enabled: true, socialAccountId: liId, workspaceId: wsId }),
      ),
      Story.rejected(new XPlatformOnly()),
      Story.when(
        new ConnectSocialAccount({
          displayName: "Peal on X",
          externalAccountId: "x_9001",
          handle: "@pealsocial",
          loginKind: null,
          platform: "x",
          socialAccountId: xId,
          tokenExpiresAt: null,
          vaultRef: "vault:x:9001",
          workspaceId: wsId,
        }),
      ),
      Story.then(
        xRef,
        new SocialAccountConnected({
          displayName: "Peal on X",
          externalAccountId: "x_9001",
          handle: "@pealsocial",
          loginKind: null,
          platform: "x",
          reconnected: false,
          socialAccountId: xId,
          tokenExpiresAt: null,
          vaultRef: "vault:x:9001",
          workspaceId: wsId,
        }),
      ),
      Story.replied({ socialAccountId: xId }),
      Story.when(
        new SetXAnalyticsOptIn({ enabled: true, socialAccountId: xId, workspaceId: wsId }),
      ),
      Story.then(
        xRef,
        new XAnalyticsOptInUpdated({ enabled: true, socialAccountId: xId, workspaceId: wsId }),
      ),
      Story.provide(CurrentActor, system("token-refresh")),
      Story.when(
        new MarkTokenExpiringSoon({ expiresAt, socialAccountId: liId, workspaceId: wsId }),
      ),
      Story.then(
        liRef,
        new TokenMarkedExpiringSoon({
          expiresAt,
          platform: "linkedin",
          socialAccountId: liId,
          workspaceId: wsId,
        }),
      ),
      Story.call(ReconnectAlerts.notifyReconnectRequired, {
        platform: "linkedin",
        socialAccountId: liId,
        workspaceId: wsId,
      }),
      Story.succeed(ReconnectAlerts.notifyReconnectRequired, { delivered: true }),
      Story.when(
        new MarkNeedsReconnect({
          reason: "OAuth refresh token revoked by user",
          socialAccountId: liId,
          workspaceId: wsId,
        }),
      ),
      Story.then(
        liRef,
        new AccountMarkedNeedsReconnect({
          platform: "linkedin",
          reason: "OAuth refresh token revoked by user",
          socialAccountId: liId,
          workspaceId: wsId,
        }),
      ),
      Story.call(ReconnectAlerts.notifyReconnectRequired, {
        platform: "linkedin",
        reason: "OAuth refresh token revoked by user",
        socialAccountId: liId,
        workspaceId: wsId,
      }),
      Story.succeed(ReconnectAlerts.notifyReconnectRequired, { delivered: true }),
      Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
      Story.view(WorkspaceConnections, wsId, (view) => {
        const li = view.connections[liId];
        const x = view.connections[xId];

        return li?.status === "needsReconnect" && x?.xAnalyticsOptIn === true;
      }),
      Story.when(new DisconnectSocialAccount({ socialAccountId: liId, workspaceId: wsId })),
      Story.then(
        liRef,
        new SocialAccountDisconnected({
          platform: "linkedin",
          socialAccountId: liId,
          workspaceId: wsId,
        }),
      ),
    );
  });

  it.effect(
    "enforces zero-password client connect link token, maxUses, expiry, and revocation",
    () => {
      const linkId = ConnectLinkId.make("cl_1");
      const linkRef = ConnectLink.ref(linkId);
      const link2Id = ConnectLinkId.make("cl_2");
      const link2Ref = ConnectLink.ref(link2Id);
      const expiresAt = DateTime.makeUnsafe("2026-12-20T00:00:00Z");

      return story(
        Story.clock("2026-12-15T12:00:00Z"),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new CreateConnectLink({
            allowedAdNetworks: ["meta"],
            allowedPlatforms: ["instagram", "facebook"],
            connectLinkId: linkId,
            expiresAt,
            label: "Client Onboarding",
            maxUses: 1,
            tokenDigest: Redacted.make("digest_good_1"),
            workspaceId: wsId,
          }),
        ),
        Story.then(
          linkRef,
          new ConnectLinkCreated({
            allowedAdNetworks: ["meta"],
            allowedPlatforms: ["instagram", "facebook"],
            connectLinkId: linkId,
            expiresAt,
            label: "Client Onboarding",
            maxUses: 1,
            tokenDigest: Redacted.make("digest_good_1"),
            workspaceId: wsId,
          }),
        ),
        Story.replied({ connectLinkId: linkId }),
        Story.provide(CurrentActor, visitor("wrong_digest")),
        Story.when(
          new RecordConnectLinkUse({
            connectedLabel: "@client_ig",
            connectLinkId: linkId,
            tokenDigest: "wrong_digest",
          }),
        ),
        Story.rejected(new InvalidConnectToken()),
        Story.provide(CurrentActor, visitor("digest_good_1")),
        Story.when(
          new RecordConnectLinkUse({
            connectedLabel: "@client_ig",
            connectLinkId: linkId,
            tokenDigest: "digest_good_1",
          }),
        ),
        Story.then(
          linkRef,
          new ConnectLinkUsed({
            connectedLabel: "@client_ig",
            connectLinkId: linkId,
            usesAfter: 1,
            workspaceId: wsId,
          }),
        ),
        Story.when(
          new RecordConnectLinkUse({
            connectedLabel: "@client_fb",
            connectLinkId: linkId,
            tokenDigest: "digest_good_1",
          }),
        ),
        Story.rejected(new ConnectLinkExhausted()),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new CreateConnectLink({
            allowedAdNetworks: ["google"],
            allowedPlatforms: ["youtube"],
            connectLinkId: link2Id,
            expiresAt,
            label: "Expiring Link",
            maxUses: 3,
            tokenDigest: Redacted.make("digest_good_2"),
            workspaceId: wsId,
          }),
        ),
        Story.then(
          link2Ref,
          new ConnectLinkCreated({
            allowedAdNetworks: ["google"],
            allowedPlatforms: ["youtube"],
            connectLinkId: link2Id,
            expiresAt,
            label: "Expiring Link",
            maxUses: 3,
            tokenDigest: Redacted.make("digest_good_2"),
            workspaceId: wsId,
          }),
        ),
        Story.replied({ connectLinkId: link2Id }),
        Story.clock("2026-12-21T00:00:00Z"),
        Story.provide(CurrentActor, visitor("digest_good_2")),
        Story.when(
          new RecordConnectLinkUse({
            connectedLabel: "@client_yt",
            connectLinkId: link2Id,
            tokenDigest: "digest_good_2",
          }),
        ),
        Story.rejected(new ConnectLinkExpired()),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(new RevokeConnectLink({ connectLinkId: link2Id, workspaceId: wsId })),
        Story.then(link2Ref, new ConnectLinkRevoked({ connectLinkId: link2Id, workspaceId: wsId })),
      );
    },
  );
});
