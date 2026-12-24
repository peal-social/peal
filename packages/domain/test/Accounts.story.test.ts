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
import { SocialAccount } from "../src/accounts/SocialAccount.aggregate.ts";
import {
  AccountMarkedNeedsReconnect,
  ConnectSocialAccount,
  DisconnectSocialAccount,
  MarkNeedsReconnect,
  MarkTokenExpiringSoon,
  PauseSocialAccount,
  ResumeSocialAccount,
  SetXAnalyticsOptIn,
  SocialAccountConnected,
  SocialAccountDisconnected,
  SocialAccountPaused,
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
        const li = view.connections[liId];
        const x = view.connections[xId];

        return (
          li?.status === "needsReconnect" &&
          li.loginKind === "linkedinPage" &&
          x?.xAnalyticsOptIn === true &&
          x.loginKind === null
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
});
