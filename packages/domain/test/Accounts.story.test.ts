import * as DomainInMemory from "@alchemy.run/domain/InMemory";
import { Story } from "@alchemy.run/domain/Story";
import { describe, expect, it } from "@effect/vitest";
import { ConnectLinkId, SocialAccountId, UserId, WorkspaceId } from "@peal/shared/Ids";
import { accountLimitReason } from "@peal/shared/Pricing";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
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
import { ReconnectAlertFailed, ReconnectAlerts } from "../src/accounts/ReconnectAlerts.external.ts";
import {
  ScrubDisconnectedSocialAccount,
  SocialAccount,
  scrubbedSocialDisplayName,
  scrubbedSocialExternalAccountId,
  scrubbedSocialHandle,
} from "../src/accounts/SocialAccount.aggregate.ts";
import {
  AccountMarkedNeedsReconnect,
  ConnectionDisconnected,
  ConnectSocialAccount,
  DisconnectSocialAccount,
  MarkNeedsReconnect,
  MarkTokenExpiringSoon,
  PauseSocialAccount,
  RefreshSocialAccountProfile,
  ResumeSocialAccount,
  SetXAnalyticsOptIn,
  SocialAccountConnected,
  SocialAccountDisconnected,
  SocialAccountPaused,
  SocialAccountProfileRefreshed,
  SocialAccountResumed,
  TokenMarkedExpiringSoon,
  XAnalyticsOptInUpdated,
  XPlatformOnly,
} from "../src/accounts/SocialAccount.command.ts";
import {
  WorkspaceConnections,
  WorkspaceConnectionsViewState,
} from "../src/accounts/WorkspaceConnections.view.ts";
import { PublishDispatcher } from "../src/publishing/PublishDispatcher.external.ts";
import { humanMember, system, visitor } from "../src/shared/Actor.ts";
import { CurrentActor } from "../src/shared/CurrentActor.context.ts";
import { Forbidden } from "../src/shared/Rejections.ts";
import { IssuedShareLink } from "../src/shared/ShareLink.ts";

const NoopPublishDispatcher = PublishDispatcher.toLayer(
  Effect.succeed({
    cancelScheduledPublish: () => Effect.succeed({ cancelled: true }),
    emitWebhook: () => Effect.succeed({ queued: true }),
    emitWorkspaceEvent: () => Effect.succeed({ queued: true }),
    enqueueLiveVerification: () => Effect.succeed({ queued: true }),
    enqueueScheduledPublish: () => Effect.succeed({ queued: true }),
  }),
);

let webhookTagSeq = 0;

const expectAccountWebhooks = (subjectId: string, count = 2) =>
  Array.from({ length: count }, () => {
    webhookTagSeq += 1;
    const tag = `wh_${String(webhookTagSeq)}`;
    return [
      Story.call(tag, PublishDispatcher.emitWorkspaceEvent, { subjectId, workspaceId: wsId }),
      Story.returned(tag, PublishDispatcher.emitWorkspaceEvent, { queued: true }),
    ];
  }).flat();

const story = Story.make(Accounts, {
  layer: AccountsHandlers.pipe(Layer.provide(NoopPublishDispatcher)),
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
      ...expectAccountWebhooks(liId),
      // Cross-tenant workspace cannot hijack an existing SocialAccount
      Story.provide(CurrentActor, humanMember(WorkspaceId.make("ws_other"), ownerId, "owner")),
      Story.when(
        new ConnectSocialAccount({
          displayName: "Hijacked",
          externalAccountId: "urn:li:organization:9999",
          handle: "hijack",
          loginKind: "linkedinPage",
          platform: "linkedin",
          socialAccountId: liId,
          tokenExpiresAt: expiresAt,
          vaultRef: "vault:hijack",
          workspaceId: WorkspaceId.make("ws_other"),
        }),
      ),
      Story.rejected(
        new Forbidden({ reason: "Social connection belongs to a different workspace." }),
      ),
      Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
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
      ...expectAccountWebhooks(xId),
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
      ...expectAccountWebhooks(liId),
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
      ...expectAccountWebhooks(liId),
      Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
      Story.view(WorkspaceConnections, wsId, (view) => {
        const linkedInConnection = view.connections[liId];
        const xConnection = view.connections[xId];

        return (
          linkedInConnection?.status === "needsReconnect" &&
          linkedInConnection.loginKind === "linkedinPage" &&
          xConnection?.xAnalyticsOptIn === true &&
          xConnection.loginKind === null
        );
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
      ...expectAccountWebhooks(liId),
    );
  });

  it.effect(
    "enforces zero-password client connect link token, maxUses, expiry, and revocation",
    () => {
      const linkId = ConnectLinkId.make("cl_1");
      const linkRef = ConnectLink.ref(linkId);
      const link2Id = ConnectLinkId.make("cl_2");
      const link2Ref = ConnectLink.ref(link2Id);
      const freeLinkId = ConnectLinkId.make("cl_free");
      const freeExpiresAt = DateTime.makeUnsafe("2026-12-28T00:00:00Z");
      const expiresAt = DateTime.makeUnsafe("2026-12-20T00:00:00Z");

      return story(
        Story.clock("2026-12-15T12:00:00Z"),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.provide(IssuedShareLink, { digest: "digest_good_1" }),
        Story.when(
          new CreateConnectLink({
            allowedAdNetworks: ["meta", "meta"],
            // Each network is kept once, however often the request names it.
            allowedPlatforms: ["instagram", "facebook", "instagram"],
            connectLinkId: linkId,
            expiresAt,
            label: "Client Onboarding",
            maxUses: 1,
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
        Story.provide(IssuedShareLink, { digest: "digest_good_2" }),
        Story.when(
          new CreateConnectLink({
            allowedAdNetworks: ["google"],
            allowedPlatforms: ["youtube"],
            connectLinkId: link2Id,
            expiresAt,
            label: "Expiring Link",
            maxUses: 3,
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
        // The Free plan includes client connect links, and stops at 3 social accounts
        Story.provide(
          CurrentActor,
          humanMember(wsId, ownerId, "owner", false, {
            entitlements: {
              activeSocialAccountCount: 3,
              maxSocialAccounts: 3,
            },
          }),
        ),
        Story.provide(IssuedShareLink, { digest: "digest_free" }),
        Story.when(
          new CreateConnectLink({
            allowedAdNetworks: [],
            allowedPlatforms: ["linkedin"],
            connectLinkId: freeLinkId,
            expiresAt: freeExpiresAt,
            label: "Client on Free",
            maxUses: 1,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          ConnectLink.ref(freeLinkId),
          new ConnectLinkCreated({
            allowedAdNetworks: [],
            allowedPlatforms: ["linkedin"],
            connectLinkId: freeLinkId,
            expiresAt: freeExpiresAt,
            label: "Client on Free",
            maxUses: 1,
            tokenDigest: Redacted.make("digest_free"),
            workspaceId: wsId,
          }),
        ),
        Story.replied({ connectLinkId: freeLinkId }),
        Story.when(
          new ConnectSocialAccount({
            displayName: "4th Account",
            externalAccountId: "ext_4",
            handle: "@fourth",
            loginKind: null,
            platform: "bluesky",
            socialAccountId: SocialAccountId.make("sa_4th_blocked"),
            tokenExpiresAt: null,
            vaultRef: "vault:4",
            workspaceId: wsId,
          }),
        ),
        Story.rejected(
          new Forbidden({
            reason: accountLimitReason(3),
          }),
        ),
      );
    },
  );

  it.effect(
    "keeps a paused account paused after a new sign-in, and resumes it only with room",
    () => {
      const accountId = SocialAccountId.make("sa_paused_1");
      const accountRef = SocialAccount.ref(accountId);
      const owner = (activeSocialAccountCount: number) =>
        humanMember(wsId, ownerId, "owner", false, {
          entitlements: {
            activeSocialAccountCount,
            maxSocialAccounts: 3,
          },
        });
      const connect = new ConnectSocialAccount({
        displayName: "Northstar",
        externalAccountId: "ext_paused",
        handle: "@northstar",
        loginKind: null,
        platform: "bluesky",
        socialAccountId: accountId,
        tokenExpiresAt: null,
        vaultRef: "vault:paused",
        workspaceId: wsId,
      });
      const connected = (reconnected: boolean) =>
        new SocialAccountConnected({
          displayName: "Northstar",
          externalAccountId: "ext_paused",
          handle: "@northstar",
          loginKind: null,
          platform: "bluesky",
          reconnected,
          socialAccountId: accountId,
          tokenExpiresAt: null,
          vaultRef: "vault:paused",
          workspaceId: wsId,
        });
      const pause = new PauseSocialAccount({ socialAccountId: accountId, workspaceId: wsId });
      const resume = new ResumeSocialAccount({ socialAccountId: accountId, workspaceId: wsId });

      return story(
        Story.provide(CurrentActor, owner(0)),
        Story.when(connect),
        Story.then(accountRef, connected(false)),
        Story.replied({ socialAccountId: accountId }),
        ...expectAccountWebhooks(accountId),
        // Only the server pauses accounts.
        Story.when(pause),
        Story.rejected(
          new Forbidden({ reason: "Only system workers may pause a social account." }),
        ),
        Story.provide(CurrentActor, system("account-limits")),
        Story.when(pause),
        Story.then(
          accountRef,
          new SocialAccountPaused({ socialAccountId: accountId, workspaceId: wsId }),
        ),
        // Signing in again at the limit refreshes the login and nothing else.
        Story.provide(CurrentActor, owner(3)),
        Story.when(connect),
        Story.then(accountRef, connected(true)),
        Story.replied({ socialAccountId: accountId }),
        ...expectAccountWebhooks(accountId),
        Story.when(resume),
        Story.rejected(new Forbidden({ reason: accountLimitReason(3) })),
        Story.provide(CurrentActor, owner(2)),
        Story.when(resume),
        Story.then(
          accountRef,
          new SocialAccountResumed({ socialAccountId: accountId, workspaceId: wsId }),
        ),
      );
    },
  );

  it.effect(
    "enforces maxSocialAccounts when reconnecting a disconnected account while allowing active/needsReconnect refresh",
    () => {
      const accountId = SocialAccountId.make("sa_quota_1");
      const accountRef = SocialAccount.ref(accountId);
      const atQuotaEntitlements = {
        activeSocialAccountCount: 3,
        maxSocialAccounts: 3,
      };
      const belowQuotaEntitlements = {
        activeSocialAccountCount: 2,
        maxSocialAccounts: 3,
      };

      return story(
        Story.provide(
          CurrentActor,
          humanMember(wsId, ownerId, "owner", false, { entitlements: belowQuotaEntitlements }),
        ),
        Story.when(
          new ConnectSocialAccount({
            displayName: "Quota Account",
            externalAccountId: "ext_q1",
            handle: "@quota1",
            loginKind: null,
            platform: "bluesky",
            socialAccountId: accountId,
            tokenExpiresAt: null,
            vaultRef: "vault:q1",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          accountRef,
          new SocialAccountConnected({
            displayName: "Quota Account",
            externalAccountId: "ext_q1",
            handle: "@quota1",
            loginKind: null,
            platform: "bluesky",
            reconnected: false,
            socialAccountId: accountId,
            tokenExpiresAt: null,
            vaultRef: "vault:q1",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ socialAccountId: accountId }),
        ...expectAccountWebhooks(accountId),
        // Reconnecting a still-counted `needsReconnect` account at quota succeeds (`reconnected: true`)
        Story.provide(CurrentActor, system("token-refresh")),
        Story.when(
          new MarkNeedsReconnect({
            reason: "Token expired",
            socialAccountId: accountId,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          accountRef,
          new AccountMarkedNeedsReconnect({
            platform: "bluesky",
            reason: "Token expired",
            socialAccountId: accountId,
            workspaceId: wsId,
          }),
        ),
        Story.call(ReconnectAlerts.notifyReconnectRequired, {
          platform: "bluesky",
          reason: "Token expired",
          socialAccountId: accountId,
          workspaceId: wsId,
        }),
        Story.succeed(ReconnectAlerts.notifyReconnectRequired, { delivered: true }),
        ...expectAccountWebhooks(accountId),
        Story.provide(
          CurrentActor,
          humanMember(wsId, ownerId, "owner", false, { entitlements: atQuotaEntitlements }),
        ),
        Story.when(
          new ConnectSocialAccount({
            displayName: "Quota Account",
            externalAccountId: "ext_q1",
            handle: "@quota1",
            loginKind: null,
            platform: "bluesky",
            socialAccountId: accountId,
            tokenExpiresAt: null,
            vaultRef: "vault:q1:refreshed",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          accountRef,
          new SocialAccountConnected({
            displayName: "Quota Account",
            externalAccountId: "ext_q1",
            handle: "@quota1",
            loginKind: null,
            platform: "bluesky",
            reconnected: true,
            socialAccountId: accountId,
            tokenExpiresAt: null,
            vaultRef: "vault:q1:refreshed",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ socialAccountId: accountId }),
        ...expectAccountWebhooks(accountId),
        // Disconnecting releases the slot; reconnecting a disconnected account at quota MUST reject
        Story.when(new DisconnectSocialAccount({ socialAccountId: accountId, workspaceId: wsId })),
        Story.then(
          accountRef,
          new SocialAccountDisconnected({
            platform: "bluesky",
            socialAccountId: accountId,
            workspaceId: wsId,
          }),
        ),
        ...expectAccountWebhooks(accountId),
        Story.when(
          new ConnectSocialAccount({
            displayName: "Quota Account",
            externalAccountId: "ext_q1",
            handle: "@quota1",
            loginKind: null,
            platform: "bluesky",
            socialAccountId: accountId,
            tokenExpiresAt: null,
            vaultRef: "vault:q1:bypass",
            workspaceId: wsId,
          }),
        ),
        Story.rejected(
          new Forbidden({
            reason: accountLimitReason(3),
          }),
        ),
        // Below quota, reconnecting the disconnected account succeeds with `reconnected: false`
        Story.provide(
          CurrentActor,
          humanMember(wsId, ownerId, "owner", false, { entitlements: belowQuotaEntitlements }),
        ),
        Story.when(
          new ConnectSocialAccount({
            displayName: "Quota Account",
            externalAccountId: "ext_q1",
            handle: "@quota1",
            loginKind: null,
            platform: "bluesky",
            socialAccountId: accountId,
            tokenExpiresAt: null,
            vaultRef: "vault:q1:reconnected",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          accountRef,
          new SocialAccountConnected({
            displayName: "Quota Account",
            externalAccountId: "ext_q1",
            handle: "@quota1",
            loginKind: null,
            platform: "bluesky",
            reconnected: false,
            socialAccountId: accountId,
            tokenExpiresAt: null,
            vaultRef: "vault:q1:reconnected",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ socialAccountId: accountId }),
        ...expectAccountWebhooks(accountId),
        Story.view(WorkspaceConnections, wsId, (view) => {
          expect(view.connections[accountId]?.status).toBe("active");
        }),
      );
    },
  );

  it.live("retries transient ReconnectAlerts failures with bounded backoff", () => {
    const accountId = SocialAccountId.make("sa_retry_alert_1");
    const accountRef = SocialAccount.ref(accountId);

    return story(
      Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
      Story.when(
        new ConnectSocialAccount({
          displayName: "Retry Alert Account",
          externalAccountId: "ext_ra1",
          handle: "@retryalert",
          loginKind: null,
          platform: "bluesky",
          socialAccountId: accountId,
          tokenExpiresAt: null,
          vaultRef: "vault:ra1",
          workspaceId: wsId,
        }),
      ),
      Story.then(
        accountRef,
        new SocialAccountConnected({
          displayName: "Retry Alert Account",
          externalAccountId: "ext_ra1",
          handle: "@retryalert",
          loginKind: null,
          platform: "bluesky",
          reconnected: false,
          socialAccountId: accountId,
          tokenExpiresAt: null,
          vaultRef: "vault:ra1",
          workspaceId: wsId,
        }),
      ),
      Story.replied({ socialAccountId: accountId }),
      ...expectAccountWebhooks(accountId),
      Story.provide(CurrentActor, system("token-refresh")),
      Story.when(
        new MarkNeedsReconnect({
          reason: "Temporary email outage",
          socialAccountId: accountId,
          workspaceId: wsId,
        }),
      ),
      Story.then(
        accountRef,
        new AccountMarkedNeedsReconnect({
          platform: "bluesky",
          reason: "Temporary email outage",
          socialAccountId: accountId,
          workspaceId: wsId,
        }),
      ),
      Story.call(ReconnectAlerts.notifyReconnectRequired, {
        platform: "bluesky",
        reason: "Temporary email outage",
        socialAccountId: accountId,
        workspaceId: wsId,
      }),
      Story.fail(
        ReconnectAlerts.notifyReconnectRequired,
        new ReconnectAlertFailed({ reason: "503 upstream timeout" }),
      ),
      Story.call(ReconnectAlerts.notifyReconnectRequired, {
        platform: "bluesky",
        reason: "Temporary email outage",
        socialAccountId: accountId,
        workspaceId: wsId,
      }),
      Story.succeed(ReconnectAlerts.notifyReconnectRequired, { delivered: true }),
      ...expectAccountWebhooks(accountId),
    );
  });

  it("decodes legacy WorkspaceConnectionsViewState snapshots without loginKind or profileId and preserves both when present", () => {
    const legacyDecoded = Schema.decodeSync(WorkspaceConnectionsViewState)({
      connectLinks: {},
      connections: {
        sa_legacy_li: {
          displayName: "Legacy LinkedIn",
          handle: "legacy-li",
          platform: "linkedin",
          status: "active",
          tokenExpiresAt: null,
          xAnalyticsOptIn: false,
        },
      },
    });
    expect(legacyDecoded.connections["sa_legacy_li"]?.platform).toBe("linkedin");
    expect(legacyDecoded.connections["sa_legacy_li"]?.loginKind).toBeUndefined();
    expect(legacyDecoded.connections["sa_legacy_li"]?.profileId).toBeUndefined();

    const modernDecoded = Schema.decodeSync(WorkspaceConnectionsViewState)({
      connectLinks: {},
      connections: {
        sa_li_page: {
          displayName: "Acme Corp",
          handle: "acme-corp",
          loginKind: "linkedinPage",
          platform: "linkedin",
          profileId: "prf_acme",
          status: "active",
          tokenExpiresAt: null,
          xAnalyticsOptIn: false,
        },
        sa_li_profile: {
          displayName: "Alex Rivera",
          handle: "alex-rivera",
          loginKind: "linkedinProfile",
          platform: "linkedin",
          status: "active",
          tokenExpiresAt: null,
          xAnalyticsOptIn: false,
        },
      },
    });
    expect(modernDecoded.connections["sa_li_page"]?.loginKind).toBe("linkedinPage");
    expect(modernDecoded.connections["sa_li_page"]?.profileId).toBe("prf_acme");
    expect(modernDecoded.connections["sa_li_profile"]?.loginKind).toBe("linkedinProfile");
    expect(modernDecoded.connections["sa_li_profile"]?.profileId).toBeUndefined();
  });

  it.effect(
    "scrubs disconnected social account identifiers and lifecycle events via ScrubDisconnectedSocialAccount without affecting active or paused accounts or re-firing webhooks",
    () => {
      const fbId = SocialAccountId.make("sa_scrub_fb_1");
      const ytKeepId = SocialAccountId.make("sa_scrub_yt_keep");
      const liPausedId = SocialAccountId.make("sa_scrub_li_paused");
      const fbRef = SocialAccount.ref(fbId);
      const ytRef = SocialAccount.ref(ytKeepId);
      const liRef = SocialAccount.ref(liPausedId);
      const expiresAt = DateTime.makeUnsafe("2026-12-30T00:00:00Z");

      return story(
        Story.clock("2026-12-25T12:00:00Z"),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        // Connect Facebook Page (will be disconnected and scrubbed)
        Story.when(
          new ConnectSocialAccount({
            displayName: "Northstar Secret FB Page",
            externalAccountId: "fb_page_99887766",
            handle: "@northstarfb",
            loginKind: "facebookLogin",
            platform: "facebook",
            socialAccountId: fbId,
            tokenExpiresAt: expiresAt,
            vaultRef: `vault:${wsId}:${fbId}`,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          fbRef,
          new SocialAccountConnected({
            displayName: "Northstar Secret FB Page",
            externalAccountId: "fb_page_99887766",
            handle: "@northstarfb",
            loginKind: "facebookLogin",
            platform: "facebook",
            reconnected: false,
            socialAccountId: fbId,
            tokenExpiresAt: expiresAt,
            vaultRef: `vault:${wsId}:${fbId}`,
            workspaceId: wsId,
          }),
        ),
        Story.replied({ socialAccountId: fbId }),
        ...expectAccountWebhooks(fbId),
        // Connect active YouTube channel (must stay untouched)
        Story.when(
          new ConnectSocialAccount({
            displayName: "Northstar YouTube",
            externalAccountId: "UC_northstar_keep",
            handle: "@northstaryt",
            loginKind: null,
            platform: "youtube",
            socialAccountId: ytKeepId,
            tokenExpiresAt: expiresAt,
            vaultRef: `vault:${wsId}:${ytKeepId}`,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          ytRef,
          new SocialAccountConnected({
            displayName: "Northstar YouTube",
            externalAccountId: "UC_northstar_keep",
            handle: "@northstaryt",
            loginKind: null,
            platform: "youtube",
            reconnected: false,
            socialAccountId: ytKeepId,
            tokenExpiresAt: expiresAt,
            vaultRef: `vault:${wsId}:${ytKeepId}`,
            workspaceId: wsId,
          }),
        ),
        Story.replied({ socialAccountId: ytKeepId }),
        ...expectAccountWebhooks(ytKeepId),
        // Connect and pause a LinkedIn account (must stay untouched)
        Story.when(
          new ConnectSocialAccount({
            displayName: "Northstar LinkedIn",
            externalAccountId: "urn:li:organization:4455",
            handle: "northstar-li",
            loginKind: "linkedinPage",
            platform: "linkedin",
            socialAccountId: liPausedId,
            tokenExpiresAt: expiresAt,
            vaultRef: `vault:${wsId}:${liPausedId}`,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          liRef,
          new SocialAccountConnected({
            displayName: "Northstar LinkedIn",
            externalAccountId: "urn:li:organization:4455",
            handle: "northstar-li",
            loginKind: "linkedinPage",
            platform: "linkedin",
            reconnected: false,
            socialAccountId: liPausedId,
            tokenExpiresAt: expiresAt,
            vaultRef: `vault:${wsId}:${liPausedId}`,
            workspaceId: wsId,
          }),
        ),
        Story.replied({ socialAccountId: liPausedId }),
        ...expectAccountWebhooks(liPausedId),
        Story.provide(CurrentActor, system("account-limits")),
        Story.when(new PauseSocialAccount({ socialAccountId: liPausedId, workspaceId: wsId })),
        Story.then(
          liRef,
          new SocialAccountPaused({ socialAccountId: liPausedId, workspaceId: wsId }),
        ),
        // Emit intermediate lifecycle events on the Facebook account before disconnecting
        Story.when(
          new MarkNeedsReconnect({
            reason: "Revoked access for @northstarfb",
            socialAccountId: fbId,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          fbRef,
          new AccountMarkedNeedsReconnect({
            platform: "facebook",
            reason: "Revoked access for @northstarfb",
            socialAccountId: fbId,
            workspaceId: wsId,
          }),
        ),
        Story.call(ReconnectAlerts.notifyReconnectRequired, {
          platform: "facebook",
          reason: "Revoked access for @northstarfb",
          socialAccountId: fbId,
          workspaceId: wsId,
        }),
        Story.succeed(ReconnectAlerts.notifyReconnectRequired, { delivered: true }),
        ...expectAccountWebhooks(fbId),
        // Disconnect the Facebook account
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(new DisconnectSocialAccount({ socialAccountId: fbId, workspaceId: wsId })),
        Story.then(
          fbRef,
          new SocialAccountDisconnected({
            platform: "facebook",
            socialAccountId: fbId,
            workspaceId: wsId,
          }),
        ),
        ...expectAccountWebhooks(fbId),
        // Scrub the disconnected Facebook account: no webhooks or alerts re-fire
        Story.rewrite(fbRef, new ScrubDisconnectedSocialAccount()),
        Story.state(fbRef, (state) => {
          expect(state._tag).toBe("Connected");
          if (state._tag === "Connected") {
            expect(state.status).toBe("disconnected");
            expect(state.displayName).toBe(scrubbedSocialDisplayName);
            expect(state.handle).toBe(scrubbedSocialHandle);
            expect(state.externalAccountId).toBe(scrubbedSocialExternalAccountId);
            expect(state.vaultRef).toBeNull();
            expect(state.tokenExpiresAt).toBeNull();
          }
        }),
        // WorkspaceConnections keeps active YouTube and paused LinkedIn intact, omits disconnected Facebook
        Story.view(WorkspaceConnections, wsId, (view) => {
          expect(view.connections[fbId]).toBeUndefined();
          expect(view.connections[ytKeepId]?.displayName).toBe("Northstar YouTube");
          expect(view.connections[ytKeepId]?.handle).toBe("@northstaryt");
          expect(view.connections[ytKeepId]?.status).toBe("active");
          expect(view.connections[liPausedId]?.displayName).toBe("Northstar LinkedIn");
          expect(view.connections[liPausedId]?.paused).toBe(true);
        }),
        // Second rewrite is an idempotent no-op
        Story.rewrite(fbRef, new ScrubDisconnectedSocialAccount()),
        Story.state(fbRef, (state) => {
          expect(state._tag).toBe("Connected");
          if (state._tag === "Connected") {
            expect(state.status).toBe("disconnected");
            expect(state.displayName).toBe(scrubbedSocialDisplayName);
          }
        }),
        // Reconnecting after scrub advances cleanly without resetting the stream
        Story.when(
          new ConnectSocialAccount({
            displayName: "Northstar Reconnected Page",
            externalAccountId: "fb_page_new_1",
            handle: "@northstarnew",
            loginKind: "facebookLogin",
            platform: "facebook",
            socialAccountId: fbId,
            tokenExpiresAt: expiresAt,
            vaultRef: `vault:${wsId}:${fbId}`,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          fbRef,
          new SocialAccountConnected({
            displayName: "Northstar Reconnected Page",
            externalAccountId: "fb_page_new_1",
            handle: "@northstarnew",
            loginKind: "facebookLogin",
            platform: "facebook",
            reconnected: false,
            socialAccountId: fbId,
            tokenExpiresAt: expiresAt,
            vaultRef: `vault:${wsId}:${fbId}`,
            workspaceId: wsId,
          }),
        ),
        Story.replied({ socialAccountId: fbId }),
        ...expectAccountWebhooks(fbId),
        Story.view(WorkspaceConnections, wsId, (view) => {
          expect(view.connections[fbId]?.displayName).toBe("Northstar Reconnected Page");
          expect(view.connections[fbId]?.handle).toBe("@northstarnew");
          expect(view.connections[fbId]?.status).toBe("active");
        }),
      );
    },
  );

  it.effect(
    "ScrubDisconnectedSocialAccount rewrites any partially-scrubbed SocialAccountConnected field and reports changed=0 once all four fields are scrubbed",
    () => {
      const expiresAt = DateTime.makeUnsafe("2026-12-30T00:00:00Z");
      const cases = [
        {
          displayName: "Only Name Unscrubbed",
          expectedChanged: 1,
          externalAccountId: scrubbedSocialExternalAccountId,
          handle: scrubbedSocialHandle,
          id: SocialAccountId.make("sa_partial_name"),
          tokenExpiresAt: null,
        },
        {
          displayName: scrubbedSocialDisplayName,
          expectedChanged: 1,
          externalAccountId: "ext_only_unscrubbed",
          handle: scrubbedSocialHandle,
          id: SocialAccountId.make("sa_partial_ext"),
          tokenExpiresAt: null,
        },
        {
          displayName: scrubbedSocialDisplayName,
          expectedChanged: 1,
          externalAccountId: scrubbedSocialExternalAccountId,
          handle: "@onlyhandleunscrubbed",
          id: SocialAccountId.make("sa_partial_handle"),
          tokenExpiresAt: null,
        },
        {
          displayName: scrubbedSocialDisplayName,
          expectedChanged: 1,
          externalAccountId: scrubbedSocialExternalAccountId,
          handle: scrubbedSocialHandle,
          id: SocialAccountId.make("sa_partial_expiry"),
          tokenExpiresAt: expiresAt,
        },
        {
          displayName: scrubbedSocialDisplayName,
          expectedChanged: 0,
          externalAccountId: scrubbedSocialExternalAccountId,
          handle: scrubbedSocialHandle,
          id: SocialAccountId.make("sa_already_scrubbed"),
          tokenExpiresAt: null,
        },
      ] as const;

      const inMemory = DomainInMemory.make({ manual: true });
      const NoopReconnectAlerts = ReconnectAlerts.toLayer(
        Effect.succeed({
          notifyReconnectRequired: () => Effect.succeed({ delivered: true }),
        }),
      );
      const layer = Accounts.layer(AccountsHandlers).pipe(
        Layer.provide(Layer.mergeAll(NoopPublishDispatcher, NoopReconnectAlerts)),
        Layer.provide(inMemory.layer),
      );

      return Effect.gen(function* () {
        const socialAccounts = yield* SocialAccount;

        for (const item of cases) {
          yield* socialAccounts
            .send(
              new ConnectSocialAccount({
                displayName: item.displayName,
                externalAccountId: item.externalAccountId,
                handle: item.handle,
                loginKind: "facebookLogin",
                platform: "facebook",
                socialAccountId: item.id,
                tokenExpiresAt: item.tokenExpiresAt,
                vaultRef: `vault:${wsId}:${item.id}`,
                workspaceId: wsId,
              }),
            )
            .pipe(Effect.provideService(CurrentActor, humanMember(wsId, ownerId, "owner")));
          yield* socialAccounts
            .send(new DisconnectSocialAccount({ socialAccountId: item.id, workspaceId: wsId }))
            .pipe(Effect.provideService(CurrentActor, humanMember(wsId, ownerId, "owner")));
          yield* inMemory.control.drain;

          const first = yield* socialAccounts.rewrite(
            item.id,
            new ScrubDisconnectedSocialAccount(),
          );
          expect(first.changed).toBe(item.expectedChanged);

          const second = yield* socialAccounts.rewrite(
            item.id,
            new ScrubDisconnectedSocialAccount(),
          );
          expect(second.changed).toBe(0);
        }
      }).pipe(Effect.provide(layer), Effect.scoped);
    },
  );

  it.effect(
    "refreshes connected social account profile metadata for system workers, skips no-ops, and rejects disconnected accounts",
    () => {
      const ytId = SocialAccountId.make("sa_yt_profile_1");
      const ytRef = SocialAccount.ref(ytId);
      const expiresAt = DateTime.makeUnsafe("2026-12-20T00:00:00Z");

      return story(
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.when(
          new ConnectSocialAccount({
            displayName: "Northstar Old",
            externalAccountId: "UCnorthstar001",
            handle: "@northstar_old",
            loginKind: null,
            platform: "youtube",
            socialAccountId: ytId,
            tokenExpiresAt: expiresAt,
            vaultRef: "vault:yt:001",
            workspaceId: wsId,
          }),
        ),
        Story.then(
          ytRef,
          new SocialAccountConnected({
            displayName: "Northstar Old",
            externalAccountId: "UCnorthstar001",
            handle: "@northstar_old",
            loginKind: null,
            platform: "youtube",
            reconnected: false,
            socialAccountId: ytId,
            tokenExpiresAt: expiresAt,
            vaultRef: "vault:yt:001",
            workspaceId: wsId,
          }),
        ),
        Story.replied({ socialAccountId: ytId }),
        ...expectAccountWebhooks(ytId),
        // Non-system human owner is rejected
        Story.when(
          new RefreshSocialAccountProfile({
            displayName: "Spoofed",
            handle: "@spoofed",
            socialAccountId: ytId,
            workspaceId: wsId,
          }),
        ),
        Story.rejected(
          new Forbidden({
            reason: "Only system workers may refresh a social account profile.",
          }),
        ),
        // System worker updates when only displayName changes
        Story.provide(CurrentActor, system("metrics-sync")),
        Story.when(
          new RefreshSocialAccountProfile({
            displayName: "Northstar Renamed",
            handle: "@northstar_old",
            socialAccountId: ytId,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          ytRef,
          new SocialAccountProfileRefreshed({
            displayName: "Northstar Renamed",
            handle: "@northstar_old",
            socialAccountId: ytId,
            workspaceId: wsId,
          }),
        ),
        // System worker updates when only handle changes
        Story.when(
          new RefreshSocialAccountProfile({
            displayName: "Northstar Renamed",
            handle: "@northstar_new",
            socialAccountId: ytId,
            workspaceId: wsId,
          }),
        ),
        Story.then(
          ytRef,
          new SocialAccountProfileRefreshed({
            displayName: "Northstar Renamed",
            handle: "@northstar_new",
            socialAccountId: ytId,
            workspaceId: wsId,
          }),
        ),
        // Unchanged displayName & handle emits zero events (Story fails if any unexpected event fires)
        Story.when(
          new RefreshSocialAccountProfile({
            displayName: "Northstar Renamed",
            handle: "@northstar_new",
            socialAccountId: ytId,
            workspaceId: wsId,
          }),
        ),
        Story.provide(CurrentActor, humanMember(wsId, ownerId, "owner")),
        Story.view(WorkspaceConnections, wsId, (view) => {
          const yt = view.connections[ytId];

          return (
            yt?.displayName === "Northstar Renamed" &&
            yt.handle === "@northstar_new" &&
            yt.status === "active"
          );
        }),
        // Disconnected account rejects profile refresh
        Story.when(new DisconnectSocialAccount({ socialAccountId: ytId, workspaceId: wsId })),
        Story.then(
          ytRef,
          new SocialAccountDisconnected({
            platform: "youtube",
            socialAccountId: ytId,
            workspaceId: wsId,
          }),
        ),
        ...expectAccountWebhooks(ytId),
        Story.provide(CurrentActor, system("metrics-sync")),
        Story.when(
          new RefreshSocialAccountProfile({
            displayName: "After Disconnect",
            handle: "@after_disconnect",
            socialAccountId: ytId,
            workspaceId: wsId,
          }),
        ),
        Story.rejected(new ConnectionDisconnected()),
      );
    },
  );

  it.effect(
    "ScrubDisconnectedSocialAccount drops SocialAccountProfileRefreshed events so refreshed names and handles do not remain in the log",
    () => {
      const ytId = SocialAccountId.make("sa_yt_scrub_refreshed");
      const expiresAt = DateTime.makeUnsafe("2026-12-30T00:00:00Z");
      const inMemory = DomainInMemory.make({ manual: true });
      const NoopReconnectAlerts = ReconnectAlerts.toLayer(
        Effect.succeed({
          notifyReconnectRequired: () => Effect.succeed({ delivered: true }),
        }),
      );
      const layer = Accounts.layer(AccountsHandlers).pipe(
        Layer.provide(Layer.mergeAll(NoopPublishDispatcher, NoopReconnectAlerts)),
        Layer.provide(inMemory.layer),
      );

      return Effect.gen(function* () {
        const socialAccounts = yield* SocialAccount;

        yield* socialAccounts
          .send(
            new ConnectSocialAccount({
              displayName: "Northstar Initial",
              externalAccountId: "UCnorthstar_scrub",
              handle: "@northstar_initial",
              loginKind: null,
              platform: "youtube",
              socialAccountId: ytId,
              tokenExpiresAt: expiresAt,
              vaultRef: `vault:${wsId}:${ytId}`,
              workspaceId: wsId,
            }),
          )
          .pipe(Effect.provideService(CurrentActor, humanMember(wsId, ownerId, "owner")));

        yield* socialAccounts
          .send(
            new RefreshSocialAccountProfile({
              displayName: "Northstar Refreshed",
              handle: "@northstar_refreshed",
              socialAccountId: ytId,
              workspaceId: wsId,
            }),
          )
          .pipe(Effect.provideService(CurrentActor, system("metrics-sync")));

        yield* socialAccounts
          .send(new DisconnectSocialAccount({ socialAccountId: ytId, workspaceId: wsId }))
          .pipe(Effect.provideService(CurrentActor, humanMember(wsId, ownerId, "owner")));
        yield* inMemory.control.drain;

        const first = yield* socialAccounts.rewrite(ytId, new ScrubDisconnectedSocialAccount());
        // Both SocialAccountConnected (rewritten) and SocialAccountProfileRefreshed (dropped) change
        expect(first.changed).toBe(2);

        const state = yield* socialAccounts.get(ytId);
        expect(state._tag).toBe("Connected");
        if (state._tag === "Connected") {
          expect(state.displayName).toBe(scrubbedSocialDisplayName);
          expect(state.handle).toBe(scrubbedSocialHandle);
          expect(state.externalAccountId).toBe(scrubbedSocialExternalAccountId);
          expect(state.status).toBe("disconnected");
        }

        const second = yield* socialAccounts.rewrite(ytId, new ScrubDisconnectedSocialAccount());
        expect(second.changed).toBe(0);
      }).pipe(Effect.provide(layer), Effect.scoped);
    },
  );
});
