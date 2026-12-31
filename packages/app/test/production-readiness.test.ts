import { assert, describe, it } from "@effect/vitest";
import { SubscribableEventType } from "@peal/shared/WebhookEvents";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Router, UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import type { LinkedInLoginKind, OAuthProvidersStatus } from "../src/api/PealBackendClient.ts";
import {
  LinkedInLoginKind as LinkedInLoginKindSchema,
  OAuthProvidersResponseSchema,
} from "../src/api/PealBackendClient.ts";
import { App } from "../src/App.ts";
import {
  formatUtcDateBucket,
  parseLogTimestampMs,
  remainingDaysInCurrentUtcMonth,
  reviewTokenOf,
} from "../src/app/AppHelpers.ts";
import {
  isPublicUnauthRoute,
  mergeHydratedWorkspace,
  persistWorkspaceLocalMeta,
} from "../src/app/handlers/shared.ts";
import { localDateTimeInputToIsoUtc, utcToLocalDateTimeInput } from "../src/app/ScheduleTime.ts";
import { adsView } from "../src/features/ads/AdsView.ts";
import { buildOrganicCsv } from "../src/features/analytics/AnalyticsView.ts";
import { authScreenView } from "../src/features/auth/AuthViews.ts";
import {
  evaluateComposerDraft,
  makeDefaultComposerDraft,
} from "../src/features/composer/ComposerView.ts";
import { allWebhookEvents, appModals } from "../src/features/modals/AppModals.ts";
import { clientConnectView } from "../src/features/review/ClientConnectView.ts";
import { accountSecuritySettingsView } from "../src/features/settings/AccountSettingsViews.ts";
import {
  developerMcpSettingsView,
  developerOAuthAppsSettingsView,
  developerWebhooksSettingsView,
} from "../src/features/settings/DeveloperSettingsViews.ts";
import {
  workspaceBillingSettingsView,
  workspaceMembersSettingsView,
  workspaceSecuritySettingsView,
} from "../src/features/settings/WorkspaceSettingsViews.ts";
import {
  clearUserPersistence,
  clearWorkspacePersistence,
  makeAppPersistenceLayer,
  readDefaultWorkspaceSlug,
  readOnboardingRole,
  readThemePreference,
  readWorkspaceLocalMeta,
  saveDefaultWorkspaceSlug,
  saveOnboardingRole,
  saveThemePreference,
  saveWorkspaceLocalMeta,
} from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import {
  makeDemoWorkspaceSnapshot,
  makeEmptyWorkspaceRecord,
  makeEmptyWorkspaceSnapshot,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";
import type { PostHogSdk } from "../src/telemetry/PostHogClient.ts";
import {
  captureAppEvent,
  captureAppPageview,
  configurePostHog,
  currentPostHogSessionHeader,
  groupAppWorkspace,
  identifyAppUser,
  isPostHogConfigured,
  resetPostHogOnSignOut,
  scrubClientRoute,
  scrubClientUrl,
  scrubPostHogEvent,
  scrubPostHogNetworkRequest,
  startPostHog,
  stopPostHog,
} from "../src/telemetry/PostHogClient.ts";

const makeTestAppLayer = (initialPath: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: initialPath }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer({ userId: "user_test", workspaceId: "ws_test" }),
  );

const ProbeMessage = UiSchema.TaggedEnum({ Noop: {} });

describe("Production isolation, routes, and demo sandbox", () => {
  it("keeps empty production snapshot completely free of Northstar demo data or hardcoded secrets", () => {
    const empty = makeEmptyWorkspaceSnapshot();
    const serialized = JSON.stringify(empty);

    assert.equal(empty.workspaces.length, 0);
    assert.equal(empty.activeWorkspaceId, "");
    assert.equal(empty.account.email, "");
    assert.notInclude(serialized, "Northstar");
    assert.notInclude(serialized, "user_maya");
    assert.notInclude(serialized, "maya@northstar.example");
    assert.notInclude(serialized, "whsec_northstar");
  });

  it("isolates demo snapshot under slug 'demo' with zero legacy hardcoded secrets", () => {
    const demo = makeDemoWorkspaceSnapshot();
    const serialized = JSON.stringify(demo);

    assert.equal(demo.workspaces.length, 1);
    assert.equal(demo.workspaces[0]?.slug, "demo");
    assert.equal(demo.workspaces[0]?.id, "ws_demo");
    assert.equal(demo.account.id, "user_demo");
    assert.notInclude(serialized, "user_maya");
    assert.notInclude(serialized, "whsec_northstar");
  });

  it.effect(
    "renders /demo with explicit Interactive Demo banner and /invite/:slug + ?plan= routes cleanly",
    () =>
      Effect.gen(function* () {
        const demoHtml = yield* HtmlServer.renderToHtml(App, {
          route: AppRoute.Demo(),
        }).pipe(Effect.provide(makeTestAppLayer("/demo")));

        assert.include(demoHtml.html, "This is a demo");
        assert.include(demoHtml.html, "Northstar Robotics");

        // An unknown demo address stays in the demo instead of asking its visitor to sign in.
        const unknownDemoRoute = AppRoute.NotFound({ params: { "*": "demo/nope" } });
        assert.isTrue(isPublicUnauthRoute(unknownDemoRoute));
        assert.isFalse(isPublicUnauthRoute(AppRoute.NotFound({ params: { "*": "demos/nope" } })));
        const unknownDemoHtml = yield* HtmlServer.renderToHtml(App, {
          route: unknownDemoRoute,
        }).pipe(Effect.provide(makeTestAppLayer("/demo/nope")));
        assert.include(unknownDemoHtml.html, "This page doesn't exist");
        assert.include(unknownDemoHtml.html, 'href="/demo/publish"');

        const inviteHtml = yield* HtmlServer.renderToHtml(App, {
          route: AppRoute.Invite({
            params: { slug: "inv_acme_42" },
            search: { email: "sam@acme.example", name: "Acme Studio", workspace: "ws_acme" },
          }),
        }).pipe(
          Effect.provide(
            makeTestAppLayer(
              "/invite/inv_acme_42?email=sam%40acme.example&name=Acme%20Studio&workspace=ws_acme",
            ),
          ),
        );

        assert.include(inviteHtml.html, "Join Acme Studio");
        assert.notInclude(inviteHtml.html, "ws_acme");

        const onboardingPlanHtml = yield* HtmlServer.renderToHtml(App, {
          route: AppRoute.OnboardingWelcome({ search: { plan: "agency" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/onboarding/welcome?plan=agency")));

        assert.include(onboardingPlanHtml.html, "Selected plan: Agency");

        const unknownPlanHtml = yield* HtmlServer.renderToHtml(App, {
          route: AppRoute.OnboardingWelcome({ search: { plan: "platinum" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/onboarding/welcome?plan=platinum")));

        assert.include(unknownPlanHtml.html, "Welcome to Peal");
        assert.notInclude(unknownPlanHtml.html, "Selected plan");

        // Root `/` renders without RouteMismatch
        const indexHtml = yield* HtmlServer.renderToHtml(App, {
          route: AppRoute.Index(),
        }).pipe(Effect.provide(makeTestAppLayer("/")));

        assert.isAbove(indexHtml.html.length, 0);
      }),
  );
});

describe("Data safety: CSV escaping, Composer validation, Ads guardrails, and Log sorting", () => {
  it("escapes CSV formula-injection payloads (=, +, -, @, tab, CR) and quotes CR/LF/commas", () => {
    const csv = buildOrganicCsv([
      {
        comments: 3,
        impressions: 500,
        likes: 40,
        origin: "peal",
        platform: "linkedin",
        postId: "p1",
        postTitle: '=HYPERLINK("https://evil.example","Click")',
        publishedDate: "Dec 15, 2026",
        shares: 4,
        views: 12,
      },
      {
        comments: 1,
        impressions: 200,
        likes: 10,
        origin: "native",
        platform: "x",
        postId: "p2",
        postTitle: "+cmd|' /C calc'!A0\r\nsecond line",
        publishedDate: "@2026-12-16",
        shares: 1,
        views: 5,
      },
      {
        comments: 0,
        impressions: 100,
        likes: 2,
        origin: "peal",
        platform: "bluesky",
        postId: "p3",
        postTitle: "-1+1",
        publishedDate: "\tDec 17",
        shares: 0,
        views: 0,
      },
    ]);

    assert.include(csv, `"'=HYPERLINK(""https://evil.example"",""Click"")"`);
    assert.include(csv, `"'+cmd|' /C calc'!A0\r\nsecond line"`);
    assert.include(csv, `,'@2026-12-16,`);
    assert.include(csv, `,'-1+1,`);
    assert.include(csv, `,'\tDec 17,`);
  });

  it("enforces Composer unconnected-platform guard, Reel video check, follow-up/first-comment limits, and Bluesky thread preservation", () => {
    const snapshot = makeInitialWorkspaceSnapshot();
    const northstar = snapshot.workspaces[0];
    assert.isDefined(northstar);

    const firstConn = northstar.connections[0];
    assert.isDefined(firstConn);

    // Default draft contains no promotional boilerplate text and only picks connected platforms
    const defaultDraft = makeDefaultComposerDraft([firstConn]);
    assert.equal(defaultDraft.text, "");
    assert.deepEqual(defaultDraft.platforms, [firstConn.platform]);

    // Selecting an unconnected platform blocks submission
    const onlyLinkedIn = northstar.connections.filter(
      (connection) => connection.platform === "linkedin",
    );
    const unconnectedEval = evaluateComposerDraft(
      {
        ...defaultDraft,
        platforms: ["linkedin", "youtube"],
        text: "Hello world",
      },
      northstar.mediaAssets,
      true,
      onlyLinkedIn,
    );
    assert.isTrue(unconnectedEval.hasBlockingIssues);
    const ytIssues = unconnectedEval.platformValidations.find(
      (validation) => validation.platform === "youtube",
    )?.issues;
    assert.isDefined(ytIssues);
    assert.isTrue(ytIssues.some((issue) => issue.code === "platform_not_connected"));

    // Instagram Reel without a video asset is blocked
    const imageAsset = northstar.mediaAssets.find((asset) =>
      asset.contentType.startsWith("image/"),
    );
    assert.isDefined(imageAsset);
    const reelEval = evaluateComposerDraft(
      {
        ...defaultDraft,
        instagramFormat: "reel",
        mediaIds: [imageAsset.id],
        platforms: ["instagram"],
        text: "Watch our launch reel",
      },
      northstar.mediaAssets,
      true,
      northstar.connections,
    );
    assert.isTrue(reelEval.hasBlockingIssues);
    const igIssues = reelEval.platformValidations.find(
      (validation) => validation.platform === "instagram",
    )?.issues;
    assert.isDefined(igIssues);
    assert.isTrue(igIssues.some((issue) => issue.message.includes("video")));

    // Oversized follow-up reply (>300 graphemes on Bluesky) is caught
    const longFollowUpEval = evaluateComposerDraft(
      {
        ...defaultDraft,
        platforms: ["bluesky"],
        text: "Root post",
        threadFollowUp: "b".repeat(320),
      },
      northstar.mediaAssets,
      true,
      northstar.connections,
    );
    assert.isTrue(longFollowUpEval.hasBlockingIssues);

    // X link strip override keeps Bluesky's shared threadFollowUp untouched
    const xStrippedEval = evaluateComposerDraft(
      {
        ...defaultDraft,
        platforms: ["x", "bluesky"],
        text: "Launch day!",
        threadFollowUp: "Read docs at https://peal.social/docs",
        xThreadFollowUpOverride: "Read docs in our bio",
      },
      northstar.mediaAssets,
      true,
      northstar.connections,
    );
    assert.isFalse(xStrippedEval.xHasLink);
    assert.isFalse(xStrippedEval.xLinkBlocked);
  });

  it.effect(
    "does not close Composer on Escape while typing, and round-trips wall-clock schedule times cleanly",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const scheduledPost = snapshot.workspaces[0]?.posts.find(
          (post) => post.status === "scheduled",
        );
        assert.isDefined(scheduledPost);

        const scene = yield* HtmlScene.make(App, {
          route: AppRoute.PublishPost({
            params: { postId: scheduledPost.id, workspace: "northstar" },
          }),
        }).pipe(Effect.provide(makeTestAppLayer(`/northstar/publish/${scheduledPost.id}`)));

        scene.loaded("persistedWorkspace", snapshot);

        // Escape while typing in Composer input must be ignored (does not discard edits or leave Composer)
        scene.fireDocument("keydown", { editable: true, key: "Escape" }).expectIgnored();
        scene.expect(HtmlLocator.role("textbox", { name: "Post copy" })).toExist();

        // Wall-clock datetime-local <-> ISO UTC conversion preserves timezone offset
        const isoUtc = localDateTimeInputToIsoUtc("2026-12-18T14:30", "America/New_York");
        assert.equal(isoUtc, "2026-12-18T19:30:00.000Z");
        assert.equal(utcToLocalDateTimeInput(isoUtc, "America/New_York"), "2026-12-18T14:30");
      }),
  );

  it.effect("opens a published post to read, with no way to edit or delete it", () =>
    Effect.gen(function* () {
      const snapshot = makeInitialWorkspaceSnapshot();
      const published = snapshot.workspaces[0]?.posts.find((post) => post.status === "published");
      assert.isDefined(published);

      const scene = yield* HtmlScene.make(App, {
        route: AppRoute.PublishPost({
          params: { postId: published.id, workspace: "northstar" },
        }),
      }).pipe(Effect.provide(makeTestAppLayer(`/northstar/publish/${published.id}`)));

      scene.loaded("persistedWorkspace", snapshot);
      scene.expect(HtmlLocator.role("textbox", { name: "Post copy" })).toBeAbsent();
      scene.expect(HtmlLocator.role("button", { name: "Schedule" })).toBeAbsent();
      scene.expect(HtmlLocator.role("button", { name: "Duplicate as draft" })).toExist();
    }),
  );

  it("computes remainingDaysInCurrentUtcMonth dynamically across leap and non-leap years", () => {
    assert.equal(remainingDaysInCurrentUtcMonth(Date.UTC(2026, 0, 1)), 31);
    assert.equal(remainingDaysInCurrentUtcMonth(Date.UTC(2026, 0, 31)), 1);
    assert.equal(remainingDaysInCurrentUtcMonth(Date.UTC(2024, 1, 1)), 29);
    assert.equal(remainingDaysInCurrentUtcMonth(Date.UTC(2026, 1, 1)), 28);
  });

  it.effect(
    "blocks Ads approval for disconnected accounts and disables Boost when no Meta account exists",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const northstar = snapshot.workspaces[0];
        assert.isDefined(northstar);

        const AdsGuardProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "AdsGuardProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            adsView(h, {
              accounts: [],
              activeMetric: "spend",
              activeTab: "queue",
              boostPost: northstar.posts[0] ?? null,
              campaigns: northstar.adCampaigns,
              chartRange: "14d",
              hoveredChartIndex: null,
              onApproveProposal: () => ProbeMessage.Noop(),
              onCreateBoostProposal: () => ProbeMessage.Noop(),
              onDismissBoostPrompt: ProbeMessage.Noop(),
              onHoverChartPoint: () => ProbeMessage.Noop(),
              onRejectProposal: () => ProbeMessage.Noop(),
              onChangeBoostDraft: () => ProbeMessage.Noop(),
              onResolveOutcome: () => ProbeMessage.Noop(),
              onRollbackProposal: () => ProbeMessage.Noop(),
              onSelectChartRange: () => ProbeMessage.Noop(),
              onSelectMetric: () => ProbeMessage.Noop(),
              onSelectTab: () => ProbeMessage.Noop(),
              onToggleAccountWrites: () => ProbeMessage.Noop(),
              proposals: northstar.changeProposals,
            }),
        });

        const rendered = yield* HtmlServer.renderToHtml(AdsGuardProbe, {});

        assert.include(rendered.html, "Connect a Meta Ads account under Accounts");
        assert.include(rendered.html, "Ad account not connected");
        assert.include(rendered.html, 'aria-disabled="true"');
      }),
  );

  it("sorts ISO-8601 and display timestamps chronologically and buckets UTC dates", () => {
    const t1 = parseLogTimestampMs("2026-12-14T23:59:00Z");
    const t2 = parseLogTimestampMs("Dec 15, 2026 · 08:30 UTC");
    const t3 = parseLogTimestampMs("2026-12-16T09:00:00Z");

    assert.isBelow(t1, t2);
    assert.isBelow(t2, t3);
    assert.equal(formatUtcDateBucket("2026-12-16T09:00:00Z"), "Dec 16");
    assert.equal(formatUtcDateBucket("Dec 15 · 09:00:04"), "Dec 15");
  });
});

describe("Settings, Enterprise Auth, 2FA, Persistence, PostHog & Calendar", () => {
  it.effect(
    "prevents sole-owner demotion and says nothing about two-factor, which Peal isn't told",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const northstar = snapshot.workspaces[0];
        assert.isDefined(northstar);

        const singleOwnerWorkspace = {
          ...northstar,
          invitations: [],
          members: [
            {
              avatarInitials: "OS",
              email: "owner@acme.example",
              id: "mem_owner",
              joinedAt: "Dec 1, 2026",
              name: "Olivia Smith",
              role: "owner" as const,
            },
            {
              avatarInitials: "ED",
              email: "editor@acme.example",
              id: "mem_editor",
              joinedAt: "Dec 2, 2026",
              name: "Eli Davis",
              role: "editor" as const,
            },
          ],
        };

        const MembersProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "MembersProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            workspaceMembersSettingsView(h, {
              onChangeSearch: () => ProbeMessage.Noop(),
              onClearFilters: ProbeMessage.Noop(),
              onCloseMenus: ProbeMessage.Noop(),
              onCopyInviteLink: () => ProbeMessage.Noop(),
              onOpenInviteModal: ProbeMessage.Noop(),
              onRemoveMember: () => ProbeMessage.Noop(),
              onRevokeInvitation: () => ProbeMessage.Noop(),
              onToggleRowMenu: () => ProbeMessage.Noop(),
              onUpdateMemberRole: () => ProbeMessage.Noop(),
              openRowMenuId: null,
              searchQuery: "",
              workspace: singleOwnerWorkspace,
            }),
        });

        const rendered = yield* HtmlServer.renderToHtml(MembersProbe, {});
        assert.notInclude(rendered.html, "MFA");
        assert.notInclude(rendered.html, ">Off<");
        // The only owner's role can't be changed, and nobody can remove them.
        assert.notInclude(rendered.html, "member-role-mem_owner");
        assert.notInclude(rendered.html, "Actions for Olivia Smith");
        assert.include(rendered.html, "member-role-mem_editor");
        assert.include(rendered.html, "Actions for Eli Davis");
      }),
  );

  it.effect("renders self-hosted $0 billing view when PEAL_BILLING_ENABLED=false", () =>
    Effect.gen(function* () {
      const snapshot = makeInitialWorkspaceSnapshot();
      const northstar = snapshot.workspaces[0];
      assert.isDefined(northstar);

      const SelfHostedBillingProbe = Html.component({
        message: ProbeMessage,
        model: Schema.Null,
        name: "SelfHostedBillingProbe",
      }).make({
        init: ($) => $.set(null),
        update: { Noop: ($) => $.model },
        view: (h) =>
          workspaceBillingSettingsView(h, {
            byoXClientIdDraft: "",
            byoXClientSecretDraft: "",
            onChangeByoXClientId: () => ProbeMessage.Noop(),
            onChangeByoXClientSecret: () => ProbeMessage.Noop(),
            onChangePlanTier: () => ProbeMessage.Noop(),
            onChangeXBillingMode: () => ProbeMessage.Noop(),
            onOpenBillingPortal: ProbeMessage.Noop(),
            onOpenCancelPlanModal: ProbeMessage.Noop(),
            onRemoveByoXApp: ProbeMessage.Noop(),
            onRemovePaymentMethod: ProbeMessage.Noop(),
            onSaveByoXApp: ProbeMessage.Noop(),
            serverBillingEnabled: false,
            workspace: northstar,
          }),
      });

      const rendered = yield* HtmlServer.renderToHtml(SelfHostedBillingProbe, {});
      assert.include(rendered.html, "Self-hosted · $0");
      assert.include(rendered.html, "Billing is disabled on this self-hosted Peal instance");
      assert.notInclude(rendered.html, "Cancel plan");
    }),
  );

  it.effect(
    "renders 2FA challenge UI, gated OAuth buttons, full SAML/SCIM fields, cURL MCP tab & every scope",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const northstar = snapshot.workspaces[0];
        assert.isDefined(northstar);

        const TwoFactorAuthProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "TwoFactorAuthProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            authScreenView(h, {
              authEmail: "alex@acme.example",
              authError: null,
              authName: "",
              authPassword: "",
              authSamlDomain: "",
              authSubmitting: false,
              githubEnabled: true,
              googleEnabled: false,
              mode: "login",
              onCancelTwoFactor: ProbeMessage.Noop(),
              onChangeEmail: () => ProbeMessage.Noop(),
              onChangeName: () => ProbeMessage.Noop(),
              onChangePassword: () => ProbeMessage.Noop(),
              onChangeSamlDomain: () => ProbeMessage.Noop(),
              onChangeTwoFactorCode: () => ProbeMessage.Noop(),
              onContinueDemo: ProbeMessage.Noop(),
              onNavigateMode: () => ProbeMessage.Noop(),
              onStartSocialAuth: () => ProbeMessage.Noop(),
              onSubmitEmailAuth: ProbeMessage.Noop(),
              onSubmitSamlSso: ProbeMessage.Noop(),
              onSubmitTwoFactor: ProbeMessage.Noop(),
              onToggleTwoFactorBackup: ProbeMessage.Noop(),
              onToggleTwoFactorTrustDevice: ProbeMessage.Noop(),
              twoFactorCode: "123456",
              twoFactorRequired: true,
              twoFactorTrustDevice: false,
              twoFactorUseBackup: false,
            }),
        });

        const twoFactorHtml = yield* HtmlServer.renderToHtml(TwoFactorAuthProbe, {});
        assert.include(twoFactorHtml.html, "Two-factor authentication");
        assert.include(twoFactorHtml.html, "Verify &amp; sign in");
        assert.include(twoFactorHtml.html, "Use a recovery code");

        const multiScopeWorkspace = {
          ...northstar,
          oauthApps: [
            {
              clientId: "peal_oauth_multi",
              createdAt: "Dec 15, 2026",
              id: "oauth_multi",
              name: "Agent Suite",
              redirectUri: "https://agent.acme.example/cb",
              scopes: ["openid", "workspace:read", "posts:write", "media:write", "ads:propose"],
              status: "active" as const,
            },
          ],
          samlSso: {
            ...northstar.samlSso,
            domain: "acme.example",
            domainVerified: false,
            verificationToken: "peal-verify-abc123",
          },
          scim: {
            ...northstar.scim,
            tokenPrefix: "",
          },
        };

        const SecurityAndDevProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "SecurityAndDevProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            h.div.children(
              workspaceSecuritySettingsView(h, {
                auditCategory: "all",
                auditSearch: "",
                copiedFieldId: null,
                onChangeAuditCategory: () => ProbeMessage.Noop(),
                onChangeAuditSearch: () => ProbeMessage.Noop(),
                onChangeSamlCertificateDraft: () => ProbeMessage.Noop(),
                onChangeSamlDomainDraft: () => ProbeMessage.Noop(),
                onChangeSamlEntryPointDraft: () => ProbeMessage.Noop(),
                onChangeSamlIssuerDraft: () => ProbeMessage.Noop(),
                onChangeSamlMetadataUrlDraft: () => ProbeMessage.Noop(),
                onClearAuditFilters: ProbeMessage.Noop(),
                onCopySecurityValue: () => ProbeMessage.Noop(),
                onRotateScimToken: ProbeMessage.Noop(),
                onSaveSamlConfig: ProbeMessage.Noop(),
                onToggleSamlEnabled: () => ProbeMessage.Noop(),
                onToggleScimEnabled: () => ProbeMessage.Noop(),
                onVerifySamlDomain: ProbeMessage.Noop(),
                samlCertificateDraft: "",
                samlDomainDraft: "acme.example",
                samlEntryPointDraft: "https://idp.acme.example/sso",
                samlIssuerDraft: "https://idp.acme.example",
                samlMetadataUrlDraft: "https://idp.acme.example/metadata.xml",
                workspace: multiScopeWorkspace,
              }),
              developerOAuthAppsSettingsView(h, {
                copiedFieldId: null,
                onCloseMenus: ProbeMessage.Noop(),
                onCopyClientId: () => ProbeMessage.Noop(),
                onDeleteOAuthApp: () => ProbeMessage.Noop(),
                onOpenRegisterOAuthModal: ProbeMessage.Noop(),
                onRevokeOAuthApp: () => ProbeMessage.Noop(),
                onToggleRowMenu: () => ProbeMessage.Noop(),
                openRowMenuId: null,
                workspace: multiScopeWorkspace,
              }),
              developerMcpSettingsView(h, {
                activeClient: "generic",
                copiedFieldId: null,
                mcpUrl: "https://api.selfhost.example/api/mcp",
                onCopyEndpoint: ProbeMessage.Noop(),
                onCopySnippet: ProbeMessage.Noop(),
                onSelectClient: () => ProbeMessage.Noop(),
              }),
            ),
        });

        const secDevHtml = yield* HtmlServer.renderToHtml(SecurityAndDevProbe, {});
        assert.include(secDevHtml.html, "_peal-sso-verify.acme.example");
        assert.include(secDevHtml.html, "Verify DNS");
        assert.include(secDevHtml.html, "synced members");
        assert.include(secDevHtml.html, "No token generated yet");
        assert.include(
          secDevHtml.html,
          "openid, workspace:read, posts:write, media:write, ads:propose",
        );
        assert.include(secDevHtml.html, "cURL");
        assert.notInclude(secDevHtml.html, "Generic JSON");
        assert.include(secDevHtml.html, "https://api.selfhost.example/api/mcp");
      }),
  );

  it("handles throwing browser Storage safely and queues PostHog events before initialization", () => {
    const throwingStorage: Storage = {
      clear: () => {
        throw new Error("SecurityError");
      },
      getItem: () => {
        throw new Error("SecurityError");
      },
      key: () => {
        throw new Error("SecurityError");
      },
      get length(): number {
        throw new Error("SecurityError");
      },
      removeItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };

    assert.equal(readThemePreference(throwingStorage), "system");
    assert.doesNotThrow(() => {
      saveThemePreference("dark", throwingStorage);
    });
    assert.equal(readOnboardingRole(throwingStorage), null);
    assert.doesNotThrow(() => {
      saveOnboardingRole("creator", throwingStorage);
    });
    assert.equal(readDefaultWorkspaceSlug(throwingStorage, "fallback"), "fallback");
    assert.doesNotThrow(() => {
      saveDefaultWorkspaceSlug("acme", throwingStorage);
    });
    assert.equal(clearUserPersistence("user_1", throwingStorage), 0);

    resetPostHogOnSignOut();
    configurePostHog({ apiKey: "phc_synthetic_readiness" });
    assert.isTrue(isPostHogConfigured());
    captureAppPageview("/northstar/publish");
    identifyAppUser("user_42");
    groupAppWorkspace("ws_42", "pro");
    captureAppEvent("post_scheduled", { platformCount: 2 });
    assert.deepStrictEqual(currentPostHogSessionHeader(), {});
    resetPostHogOnSignOut();
    configurePostHog({ apiKey: undefined });
  });

  it("scrubs review, connect, and invite tokens and query params in captureAppPageview and PostHog before_send", async () => {
    const reviewToken = "rev_synthetic_0123456789abcdef01234567";
    const connectToken = "con_synthetic_0123456789abcdef01234567";
    const inviteToken = "inv_synthetic_0123456789abcdef01234567";
    const inviteEmail = "guest@northwind.example";

    assert.equal(scrubClientRoute(`/review/${reviewToken}`), "/review/:token");
    assert.equal(scrubClientRoute(`/connect/${connectToken}?connected=x`), "/connect/:token");
    assert.equal(
      scrubClientRoute(
        `/invite/${inviteToken}?email=${encodeURIComponent(inviteEmail)}&workspace=acme`,
      ),
      "/invite/:token",
    );
    assert.equal(
      scrubClientRoute("/oauth/consent?client_id=cli_1&consent_code=synthetic_consent_code"),
      "/oauth/consent",
    );
    assert.equal(
      scrubClientUrl(`https://app.peal.example/review/${reviewToken}?tab=comments#top`),
      "https://app.peal.example/review/:token",
    );
    assert.equal(
      scrubClientUrl(`https://app.peal.example/invite/${inviteToken}?email=${inviteEmail}`),
      "https://app.peal.example/invite/:token",
    );
    assert.equal(scrubClientUrl("$direct"), "$direct");

    const captured: { readonly event: string; readonly properties?: unknown }[] = [];
    const stubSdk: PostHogSdk = {
      capture: (event, properties) => {
        captured.push({ event, properties });
        return undefined;
      },
      get_session_id: () => "sess_synthetic_readiness",
      group: () => undefined,
      identify: () => undefined,
      init: () => undefined,
      opt_in_capturing: () => undefined,
      opt_out_capturing: () => undefined,
      reset: () => undefined,
      startSessionRecording: () => undefined,
      stopSessionRecording: () => undefined,
    };

    resetPostHogOnSignOut();
    configurePostHog({ apiKey: "phc_synthetic_readiness_visitor" });
    captureAppPageview(AppRoute.printPath(AppRoute.Review({ params: { token: reviewToken } })));
    await startPostHog(() => Promise.resolve(stubSdk));
    captureAppPageview(AppRoute.printPath(AppRoute.Review({ params: { token: reviewToken } })));
    captureAppPageview(AppRoute.printPath(AppRoute.Connect({ params: { token: connectToken } })));
    captureAppPageview(
      AppRoute.printPath(
        AppRoute.Invite({
          params: { slug: inviteToken },
          search: { email: inviteEmail, workspace: "acme" },
        }),
      ),
    );
    assert.deepStrictEqual(captured, []);
    stopPostHog();
    resetPostHogOnSignOut();
    configurePostHog({ apiKey: undefined });

    const scrubbedAutocapture = scrubPostHogEvent({
      $set_once: {
        $initial_current_url: `https://app.peal.example/invite/${inviteToken}?email=${inviteEmail}`,
        $initial_pathname: `/invite/${inviteToken}`,
        $initial_referrer: `https://mail.example/open?token=${reviewToken}`,
      },
      event: "$autocapture",
      properties: {
        $current_url: `https://app.peal.example/review/${reviewToken}?source=email`,
        $elements: [
          {
            attr__href: `https://app.peal.example/connect/${connectToken}?connected=x`,
            tag_name: "a",
          },
        ],
        $groups: { workspace: "ws_123" },
        $pathname: `/review/${reviewToken}`,
        $prev_pageview_pathname: `/connect/${connectToken}`,
        $referrer: `https://app.peal.example/invite/${inviteToken}?email=${inviteEmail}`,
        $set_once: {
          $initial_current_url: `https://app.peal.example/connect/${connectToken}?foo=bar`,
        },
        path: `/review/${reviewToken}`,
      },
      uuid: "evt_synthetic_1",
    });

    const eventJson = JSON.stringify(scrubbedAutocapture);
    assert.notInclude(eventJson, reviewToken);
    assert.notInclude(eventJson, connectToken);
    assert.notInclude(eventJson, inviteToken);
    assert.notInclude(eventJson, inviteEmail);
    assert.equal(
      scrubbedAutocapture.properties["$current_url"],
      "https://app.peal.example/review/:token",
    );
    assert.equal(scrubbedAutocapture.properties["$pathname"], "/review/:token");
    assert.equal(scrubbedAutocapture.properties["$prev_pageview_pathname"], "/connect/:token");
    assert.equal(
      scrubbedAutocapture.properties["$referrer"],
      "https://app.peal.example/invite/:token",
    );
    assert.deepStrictEqual(scrubbedAutocapture.properties["$groups"], { workspace: "ws_123" });
    assert.equal(
      scrubbedAutocapture.$set_once?.["$initial_current_url"],
      "https://app.peal.example/invite/:token",
    );
    assert.equal(scrubbedAutocapture.$set_once?.["$initial_pathname"], "/invite/:token");
    assert.equal(scrubbedAutocapture.$set_once?.["$initial_referrer"], "https://mail.example/open");

    // A workspace's address holds its owner's name by default. The app's own pages keep theirs.
    assert.equal(scrubClientRoute("/alex-rivera-workspace/publish"), "/:workspace/publish");
    assert.equal(scrubClientRoute("/account/privacy"), "/account/privacy");
    assert.equal(scrubClientRoute("/api/v1/posts"), "/api/v1/posts");

    const socialSessionToken = "cs_0123456789abcdef01234567";
    const adSessionToken = "acs_0123456789abcdef0123";
    const safeProposalId = "acs_prop_0123456789abcdef";

    interface CyclicTelemetryNode {
      readonly nestedUrl: string;
      self?: CyclicTelemetryNode;
    }

    const cyclicNode: CyclicTelemetryNode = {
      nestedUrl: `https://app.peal.example/connect/${socialSessionToken}?connected=instagram`,
    };
    cyclicNode.self = cyclicNode;

    const fullEvent = scrubPostHogEvent({
      event: "$web_vitals",
      properties: {
        $elements_chain: `a:attr__href="https://app.peal.example/invite/${inviteToken}?email=${inviteEmail}&workspace=acme";href="https://app.peal.example/connect/${socialSessionToken}?connected=x";data-note="${adSessionToken}"`,
        $external_click_url: `https://app.peal.example/review/${reviewToken}?from=email`,
        $groups: { workspace: "ws_123" },
        $heatmap_data: {
          [`https://app.peal.example/review/${reviewToken}?source=email`]: [{ x: 10, y: 20 }],
          [`https://app.peal.example/connect/${adSessionToken}?network=meta`]: [{ x: 30, y: 40 }],
          [`https://app.peal.example/invite/${inviteToken}?email=${inviteEmail}`]: [
            { x: 50, y: 60 },
          ],
        },
        $process_person_profile: true,
        $session_entry_pathname: `/connect/${socialSessionToken}`,
        $session_entry_referrer: `https://mail.example/click?token=${reviewToken}`,
        $session_entry_url: `https://app.peal.example/invite/${inviteToken}?email=${inviteEmail}`,
        $web_vitals_LCP_event: {
          $current_url: `https://app.peal.example/review/${reviewToken}?ref=client`,
          proposalId: safeProposalId,
        },
        cyclicNode,
        proposalId: safeProposalId,
      },
      uuid: "evt_synthetic_full",
    });

    const fullJson = JSON.stringify(fullEvent);
    assert.notInclude(fullJson, reviewToken);
    assert.notInclude(fullJson, connectToken);
    assert.notInclude(fullJson, inviteToken);
    assert.notInclude(fullJson, inviteEmail);
    assert.notInclude(fullJson, socialSessionToken);
    assert.notInclude(fullJson, adSessionToken);
    assert.include(fullJson, safeProposalId);
    assert.deepStrictEqual(fullEvent.properties["$groups"], { workspace: "ws_123" });
    assert.equal(fullEvent.properties["$process_person_profile"], true);
    assert.equal(
      fullEvent.properties["$session_entry_url"],
      "https://app.peal.example/invite/:token",
    );
    assert.equal(fullEvent.properties["$session_entry_pathname"], "/connect/:token");
    assert.equal(fullEvent.properties["$session_entry_referrer"], "https://mail.example/click");
    assert.equal(
      fullEvent.properties["$external_click_url"],
      "https://app.peal.example/review/:token",
    );

    const projectKey = "phc_syntheticProjectKey123";
    const tokenEvent = scrubPostHogEvent({
      $set: { token: projectKey },
      $set_once: { token: projectKey },
      event: "$pageview",
      properties: {
        nested: { token: projectKey },
        note: `leaked ${projectKey}`,
        token: projectKey,
      },
      uuid: "evt_synthetic_token_preserve",
    });

    assert.equal(tokenEvent.properties["token"], projectKey);
    assert.equal(tokenEvent.properties["note"], "leaked [redacted-secret]");
    assert.deepStrictEqual(tokenEvent.properties["nested"], { token: "[redacted-secret]" });
    assert.deepStrictEqual(tokenEvent.$set, { token: "[redacted-secret]" });
    assert.deepStrictEqual(tokenEvent.$set_once, { token: "[redacted-secret]" });

    const nonStringTokenEvent = scrubPostHogEvent({
      event: "custom_event",
      properties: {
        token: { leaked: projectKey },
      },
      uuid: "evt_synthetic_nonstring_token",
    });
    assert.deepStrictEqual(nonStringTokenEvent.properties["token"], {
      leaked: "[redacted-secret]",
    });

    const noTokenEvent = scrubPostHogEvent({
      event: "custom_event",
      properties: { note: "plain" },
      uuid: "evt_synthetic_no_token",
    });
    assert.isFalse("token" in noTokenEvent.properties);

    const compressedSnapshot = "\u001F\u008Ba@b.cd";
    const personalDetails = { email: "alex@acme.example", name: "Alex Rivera" };
    const profileEvent = scrubPostHogEvent({
      $set: { ...personalDetails, theme: "dark" },
      $set_once: { ...personalDetails, $initial_os: "macOS" },
      event: "$identify",
      properties: {
        $group_set: { name: "Alex Rivera Workspace", planTier: "pro" },
        $set: { ...personalDetails, theme: "dark" },
        $set_once: personalDetails,
        $snapshot_data: [{ data: compressedSnapshot }],
        distinct_id: "user_42",
        name: "LCP",
        note: "Invited alex@acme.example today",
      },
      uuid: "evt_synthetic_profile",
    });
    assert.deepStrictEqual(profileEvent, {
      $set: { theme: "dark" },
      $set_once: { $initial_os: "macOS" },
      event: "$identify",
      properties: {
        $group_set: { planTier: "pro" },
        $set: { theme: "dark" },
        $set_once: {},
        $snapshot_data: [{ data: compressedSnapshot }],
        distinct_id: "user_42",
        name: "LCP",
        note: "Invited [redacted-email] today",
      },
      uuid: "evt_synthetic_profile",
    });

    const scrubbedNetReq = scrubPostHogNetworkRequest({
      duration: 42,
      entryType: "resource",
      method: "GET",
      name: `https://api.peal.example/v1/connect-sessions/${socialSessionToken}?email=${inviteEmail}`,
      startTime: 100,
    });
    assert.equal(scrubbedNetReq.name, "https://api.peal.example/v1/connect-sessions/:token");
    assert.notInclude(scrubbedNetReq.name, socialSessionToken);
    assert.notInclude(scrubbedNetReq.name, inviteEmail);

    const scrubbedAdNetReq = scrubPostHogNetworkRequest({
      duration: 18,
      entryType: "resource",
      method: "POST",
      name: `https://api.peal.example/api/public/connect/${adSessionToken}/ads/meta/start?foo=bar`,
      startTime: 120,
    });
    assert.equal(
      scrubbedAdNetReq.name,
      "https://api.peal.example/api/public/connect/:token/ads/meta/start",
    );
    assert.notInclude(scrubbedAdNetReq.name, adSessionToken);
  });

  it.effect("navigates Calendar Week Prev/Next/Today and switches to a 7-column Month grid", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(App, {
        route: AppRoute.Publish({
          params: { workspace: "northstar" },
          search: { view: "calendar" },
        }),
      }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish?view=calendar")));

      scene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
      scene.expect(Locator.text("Dec 14–20, 2026")).toExist();

      scene.click(HtmlLocator.role("button", { name: "Next week" }));
      scene.expect(Locator.text("Dec 21–27, 2026")).toExist();

      scene.click(HtmlLocator.role("button", { name: "Today" }));
      scene.expect(Locator.text("Dec 14–20, 2026")).toExist();

      scene.click(HtmlLocator.role("button", { name: "Month" }));
      scene.expect(Locator.text("December 2026")).toExist();
    }),
  );

  it("uses canonical SubscribableEventType webhook names, clean initials, and scoped local metadata persistence", () => {
    for (const eventName of allWebhookEvents) {
      assert.isTrue(Schema.is(SubscribableEventType)(eventName), `invalid event: ${eventName}`);
    }

    const demo = makeDemoWorkspaceSnapshot();
    for (const hook of demo.workspaces[0]?.webhooks ?? []) {
      for (const eventName of hook.events) {
        assert.isTrue(
          Schema.is(SubscribableEventType)(eventName),
          `invalid demo event: ${eventName}`,
        );
      }
    }

    const emptyWs = makeEmptyWorkspaceRecord({
      id: "ws_acme",
      name: "Acme Studio",
      slug: "acme-studio",
    });
    assert.equal(emptyWs.logoInitials, "AS");
    assert.equal(reviewTokenOf(""), "");
    assert.equal(reviewTokenOf("https://app.peal.social/review/rev_123"), "rev_123");

    const store = new Map<string, string>();
    const memoryStorage: Storage = {
      clear: () => store.clear(),
      getItem: (key) => store.get(key) ?? null,
      key: (index) => [...store.keys()][index] ?? null,
      get length() {
        return store.size;
      },
      removeItem: (key) => {
        store.delete(key);
      },
      setItem: (key, value) => {
        store.set(key, value);
      },
    };

    saveWorkspaceLocalMeta(
      { userId: "user_1", workspaceId: "ws_1" },
      {
        logoColor: "#415eee",
      },
      memoryStorage,
    );

    const rawSavedMeta = memoryStorage.getItem("peal:user_1:ws_1:meta") ?? "";
    assert.notInclude(rawSavedMeta, "signingSecret");
    assert.notInclude(rawSavedMeta, "webhooks");

    const loaded = readWorkspaceLocalMeta({ userId: "user_1", workspaceId: "ws_1" }, memoryStorage);
    assert.equal(loaded?.logoColor, "#415eee");
    assert.isFalse("webhooks" in (loaded ?? {}));
    assert.isNull(readWorkspaceLocalMeta({ userId: "user_2", workspaceId: "ws_1" }, memoryStorage));

    // Legacy localStorage payloads containing plaintext signingSecret must decode cleanly,
    // drop the legacy webhooks block entirely, and rewrite storage without it.
    const legacySecret = "whsec_synthetic_legacy_0123456789abcdef";
    memoryStorage.setItem(
      "peal:user_1:ws_legacy:meta",
      JSON.stringify({
        clientConnectLink: "https://app.peal.social/connect/con_legacy",
        logoColor: "#ffca00",
        webhooks: [
          {
            active: true,
            events: ["post.published"],
            id: "wh_legacy_1",
            lastDeliveryStatus: "200 OK",
            signingSecret: legacySecret,
            url: "https://hooks.acme.example/legacy",
          },
        ],
      }),
    );
    const loadedLegacy = readWorkspaceLocalMeta(
      { userId: "user_1", workspaceId: "ws_legacy" },
      memoryStorage,
    );
    assert.equal(loadedLegacy?.logoColor, "#ffca00");
    assert.isFalse("clientConnectLink" in (loadedLegacy ?? {}));
    assert.notInclude(memoryStorage.getItem("peal:user_1:ws_legacy:meta") ?? "", "con_legacy");
    assert.isFalse("webhooks" in (loadedLegacy ?? {}));
    assert.notInclude(memoryStorage.getItem("peal:user_1:ws_legacy:meta") ?? "", legacySecret);
    assert.notInclude(memoryStorage.getItem("peal:user_1:ws_legacy:meta") ?? "", "signingSecret");
    assert.notInclude(memoryStorage.getItem("peal:user_1:ws_legacy:meta") ?? "", "wh_legacy_1");

    // persistWorkspaceLocalMeta + mergeHydratedWorkspace must never persist or rehydrate webhooks or signingSecret from storage.
    const origLocalStorage = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: memoryStorage,
      writable: true,
    });
    try {
      const wsWithSecret = {
        ...emptyWs,
        id: "ws_no_secret_persist",
        webhooks: [
          {
            active: true,
            events: ["post.published"],
            id: "wh_ephemeral_1",
            lastDeliveryStatus: "Pending first event",
            signingSecret: "whsec_synthetic_ephemeral_0123456789",
            url: "https://hooks.acme.example/ephemeral",
          },
        ],
      };
      persistWorkspaceLocalMeta("user_1", wsWithSecret);
      const persistedRaw = memoryStorage.getItem("peal:user_1:ws_no_secret_persist:meta") ?? "";
      assert.notInclude(persistedRaw, "whsec_synthetic_ephemeral_0123456789");
      assert.notInclude(persistedRaw, "signingSecret");
      assert.notInclude(persistedRaw, "wh_ephemeral_1");

      const rehydrated = mergeHydratedWorkspace("user_1", undefined, {
        ...emptyWs,
        id: "ws_no_secret_persist",
        webhooks: [],
      });
      assert.equal(rehydrated.webhooks.length, 0);
    } finally {
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: origLocalStorage,
        writable: true,
      });
    }

    clearWorkspacePersistence({ userId: "user_1", workspaceId: "ws_1" }, memoryStorage);
    assert.isNull(readWorkspaceLocalMeta({ userId: "user_1", workspaceId: "ws_1" }, memoryStorage));

    const throwingStorage: Storage = {
      clear: () => {
        throw new Error("QuotaExceededError");
      },
      getItem: () => {
        throw new Error("SecurityError");
      },
      key: () => {
        throw new Error("SecurityError");
      },
      get length(): number {
        throw new Error("SecurityError");
      },
      removeItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    assert.isDefined(
      makeAppPersistenceLayer({ userId: "user_1", workspaceId: "ws_1" }, throwingStorage),
    );
  });

  it.effect(
    "renders twoFactorSetup TOTP verification modal, empty clientConnectLink guard, email verification notice, and live-mode honest actions",
    () =>
      Effect.gen(function* () {
        const emptyWs = makeEmptyWorkspaceRecord({
          id: "ws_live",
          name: "Acme Studio",
          slug: "acme-studio",
        });
        const wsWithHook = {
          ...emptyWs,
          webhooks: [
            {
              active: true,
              events: ["post.published", "ad_change.proposed"],
              id: "wh_live_1",
              lastDeliveryStatus: "Pending first event",
              signingSecret: "whsec_live_1",
              url: "https://hooks.acme.example/live",
            },
          ],
        };

        const TwoFactorModalProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "TwoFactorModalProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            h.div.children(
              appModals(h, {
                activeModal: "twoFactorSetup",
                apiKeyName: "",
                apiKeyPreset: "all",
                apiKeyScopes: [],
                copiedFieldId: null,
                deleteAccountConfirm: "",
                deleteWorkspaceSlugConfirm: "",
                inviteEmail: "",
                inviteRole: "editor",
                newWorkspaceName: "",
                newWorkspaceSlug: "",
                oauthAppName: "",
                oauthRedirectUri: "",
                onChangeApiKeyName: () => ProbeMessage.Noop(),
                onChangeDeleteAccountConfirm: () => ProbeMessage.Noop(),
                onChangeDeleteWorkspaceSlug: () => ProbeMessage.Noop(),
                onChangeInviteEmail: () => ProbeMessage.Noop(),
                onChangeInviteRole: () => ProbeMessage.Noop(),
                onChangeNewWorkspaceName: () => ProbeMessage.Noop(),
                onChangeNewWorkspaceSlug: () => ProbeMessage.Noop(),
                onChangeOAuthAppName: () => ProbeMessage.Noop(),
                onChangeOAuthRedirectUri: () => ProbeMessage.Noop(),
                onChangeTwoFactorSetupCode: () => ProbeMessage.Noop(),
                onChangeUploadAltText: () => ProbeMessage.Noop(),
                onChangeWebhookUrl: () => ProbeMessage.Noop(),
                onClose: ProbeMessage.Noop(),
                onConfirmCancelPlan: ProbeMessage.Noop(),
                onConfirmDeleteAccount: ProbeMessage.Noop(),
                onConfirmDeleteWorkspace: ProbeMessage.Noop(),
                onConfirmTwoFactorSetup: ProbeMessage.Noop(),
                onConnectPlatform: () => ProbeMessage.Noop(),
                onCopyValue: () => ProbeMessage.Noop(),
                onResetClientConnectLink: ProbeMessage.Noop(),
                onSelectApiKeyPreset: () => ProbeMessage.Noop(),
                onSubmitCreateApiKey: ProbeMessage.Noop(),
                onSubmitCreateWebhook: ProbeMessage.Noop(),
                onSubmitCreateWorkspace: ProbeMessage.Noop(),
                onSubmitInviteMember: ProbeMessage.Noop(),
                onSubmitRegisterOAuthApp: ProbeMessage.Noop(),
                onSubmitUploadMedia: ProbeMessage.Noop(),
                onToggleApiKeyScope: () => ProbeMessage.Noop(),
                onToggleWebhookEvent: () => ProbeMessage.Noop(),
                recoveryCodes: [],
                revealTokenLabel: "",
                revealTokenValue: "",
                twoFactorSetupCode: "123456",
                twoFactorSetupError: null,
                twoFactorTotpUri:
                  "otpauth://totp/Peal:alex%40acme.example?secret=JBSWY3DPEHPK3PXP&issuer=Peal",
                uploadAltText: "",
                uploadFilename: "",
                webhookEvents: [],
                webhookUrl: "",
                workspace: emptyWs,
              }),
            ),
        });

        const twoFactorScene = yield* HtmlScene.make(TwoFactorModalProbe, {});
        twoFactorScene
          .expect(HtmlLocator.role("dialog", { name: "Set up authenticator app" }))
          .toExist();
        twoFactorScene
          .expect(HtmlLocator.role("textbox", { name: "Setup key" }))
          .toHaveValue("JBSWY3DPEHPK3PXP");
        twoFactorScene.expect(HtmlLocator.role("button", { name: "Turn on" })).toExist();

        const LiveViewsProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "LiveViewsProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            h.div.children(
              appModals(h, {
                activeModal: "clientConnectLink",
                apiKeyName: "",
                apiKeyPreset: "all",
                apiKeyScopes: [],
                copiedFieldId: null,
                deleteAccountConfirm: "",
                deleteWorkspaceSlugConfirm: "",
                inviteEmail: "",
                inviteRole: "editor",
                newWorkspaceName: "",
                newWorkspaceSlug: "",
                oauthAppName: "",
                oauthRedirectUri: "",
                onChangeApiKeyName: () => ProbeMessage.Noop(),
                onChangeDeleteAccountConfirm: () => ProbeMessage.Noop(),
                onChangeDeleteWorkspaceSlug: () => ProbeMessage.Noop(),
                onChangeInviteEmail: () => ProbeMessage.Noop(),
                onChangeInviteRole: () => ProbeMessage.Noop(),
                onChangeNewWorkspaceName: () => ProbeMessage.Noop(),
                onChangeNewWorkspaceSlug: () => ProbeMessage.Noop(),
                onChangeOAuthAppName: () => ProbeMessage.Noop(),
                onChangeOAuthRedirectUri: () => ProbeMessage.Noop(),
                onChangeUploadAltText: () => ProbeMessage.Noop(),
                onChangeWebhookUrl: () => ProbeMessage.Noop(),
                onClose: ProbeMessage.Noop(),
                onConfirmCancelPlan: ProbeMessage.Noop(),
                onConfirmDeleteAccount: ProbeMessage.Noop(),
                onConfirmDeleteWorkspace: ProbeMessage.Noop(),
                onConnectPlatform: () => ProbeMessage.Noop(),
                onCopyValue: () => ProbeMessage.Noop(),
                onResetClientConnectLink: ProbeMessage.Noop(),
                onSelectApiKeyPreset: () => ProbeMessage.Noop(),
                onSubmitCreateApiKey: ProbeMessage.Noop(),
                onSubmitCreateWebhook: ProbeMessage.Noop(),
                onSubmitCreateWorkspace: ProbeMessage.Noop(),
                onSubmitInviteMember: ProbeMessage.Noop(),
                onSubmitRegisterOAuthApp: ProbeMessage.Noop(),
                onSubmitUploadMedia: ProbeMessage.Noop(),
                onToggleApiKeyScope: () => ProbeMessage.Noop(),
                onToggleWebhookEvent: () => ProbeMessage.Noop(),
                recoveryCodes: [],
                revealTokenLabel: "",
                revealTokenValue: "",
                uploadAltText: "",
                uploadFilename: "",
                webhookEvents: [],
                webhookUrl: "",
                workspace: emptyWs,
              }),
              authScreenView(h, {
                authEmail: "alex@acme.example",
                authError: null,
                authName: "",
                authNotice: "Account created. Check your inbox before signing in.",
                authPassword: "",
                authSamlDomain: "",
                authSubmitting: false,
                githubEnabled: false,
                googleEnabled: false,
                mode: "signup",
                onCancelTwoFactor: ProbeMessage.Noop(),
                onChangeEmail: () => ProbeMessage.Noop(),
                onChangeName: () => ProbeMessage.Noop(),
                onChangePassword: () => ProbeMessage.Noop(),
                onChangeSamlDomain: () => ProbeMessage.Noop(),
                onChangeTwoFactorCode: () => ProbeMessage.Noop(),
                onContinueDemo: ProbeMessage.Noop(),
                onNavigateMode: () => ProbeMessage.Noop(),
                onStartSocialAuth: () => ProbeMessage.Noop(),
                onSubmitEmailAuth: ProbeMessage.Noop(),
                onSubmitSamlSso: ProbeMessage.Noop(),
                onSubmitTwoFactor: ProbeMessage.Noop(),
                onToggleTwoFactorBackup: ProbeMessage.Noop(),
                onToggleTwoFactorTrustDevice: ProbeMessage.Noop(),
                twoFactorCode: "",
                twoFactorRequired: false,
                twoFactorTrustDevice: false,
                twoFactorUseBackup: false,
              }),
              developerWebhooksSettingsView(h, {
                isLiveMode: true,
                onCloseMenus: ProbeMessage.Noop(),
                onCopySigningSecret: () => ProbeMessage.Noop(),
                onDeleteWebhook: () => ProbeMessage.Noop(),
                onOpenCreateWebhookModal: ProbeMessage.Noop(),
                onRotateSigningSecret: () => ProbeMessage.Noop(),
                onSendTestWebhook: () => ProbeMessage.Noop(),
                onToggleRowMenu: () => ProbeMessage.Noop(),
                onToggleWebhookActive: () => ProbeMessage.Noop(),
                openRowMenuId: "wh-wh_live_1",
                workspace: wsWithHook,
              }),
              accountSecuritySettingsView(h, {
                account: makeEmptyWorkspaceSnapshot({
                  email: "alex@acme.example",
                  id: "usr_1",
                  name: "Alex Rivera",
                }).account,
                githubEnabled: false,
                googleEnabled: false,
                isLiveMode: true,
                onRegenerateRecoveryCodes: ProbeMessage.Noop(),
                onRevokeAllOtherSessions: ProbeMessage.Noop(),
                onRevokeSession: () => ProbeMessage.Noop(),
                onToggleMfa: () => ProbeMessage.Noop(),
                onToggleOAuthProvider: () => ProbeMessage.Noop(),
              }),
            ),
        });

        const scene = yield* HtmlScene.make(LiveViewsProbe, {});
        scene.expect(HtmlLocator.role("button", { name: "Generate link" })).toExist();
        scene.expect(Locator.attr("id", "modal-connect-link-url")).toBeAbsent();
        scene
          .expect(Locator.text("Account created. Check your inbox before signing in."))
          .toExist();
        scene.expect(HtmlLocator.role("menuitem", { name: "Rotate secret" })).toExist();
        scene.expect(HtmlLocator.role("menuitem", { name: "Send test event" })).toExist();
        scene.expect(HtmlLocator.role("menuitem", { name: "Pause endpoint" })).toBeAbsent();
        scene.expect(Locator.text("Not set up on this server")).toExist();
      }),
  );

  it.effect(
    "decodes LinkedIn profileConfigured/pagesConfigured flags and gates LinkedIn Profile vs Company Page in appModals and clientConnectView",
    () =>
      Effect.gen(function* () {
        const makeProviders = (linkedin: {
          readonly configured: boolean;
          readonly pagesConfigured?: boolean;
          readonly profileConfigured?: boolean;
        }): OAuthProvidersStatus =>
          Schema.decodeSync(OAuthProvidersResponseSchema)({
            ads: {
              google: { configured: false, developerTokenConfigured: false },
              meta: { configured: false, developerTokenConfigured: true },
            },
            social: {
              bluesky: { configured: true, mode: "app_password" },
              facebook: { configured: true, mode: "oauth2" },
              instagram: { configured: true, mode: "oauth2" },
              linkedin: { mode: "oauth2", ...linkedin },
              threads: { configured: false, mode: "oauth2" },
              tiktok: { configured: false, mode: "oauth2" },
              x: { configured: true, mode: "oauth2" },
              youtube: { configured: true, mode: "oauth2" },
            },
          });

        const pagesOnlyProviders = makeProviders({
          configured: true,
          pagesConfigured: true,
          profileConfigured: false,
        });
        assert.isFalse(pagesOnlyProviders.social.linkedin.profileConfigured);
        assert.isTrue(pagesOnlyProviders.social.linkedin.pagesConfigured);
        assert.isUndefined(pagesOnlyProviders.social.x.pagesConfigured);

        const profileOnlyProviders = makeProviders({
          configured: true,
          pagesConfigured: false,
          profileConfigured: true,
        });

        const ConnectProbeMessage = UiSchema.TaggedEnum({
          Connected: {
            loginKind: Schema.optional(LinkedInLoginKindSchema),
            platform: Schema.String,
          },
          Noop: {},
        });

        const ConnectProbeModel = Schema.Struct({
          lastLoginKind: Schema.NullOr(Schema.String),
          lastPlatform: Schema.NullOr(Schema.String),
        });

        const emptyWs = makeEmptyWorkspaceRecord({
          id: "ws_li_test",
          name: "Acme Studio",
          slug: "acme-studio",
        });

        const makeModalProbe = (providers: OAuthProvidersStatus) =>
          Html.component({
            message: ConnectProbeMessage,
            model: ConnectProbeModel,
            name: "LinkedInModalProbe",
          }).make({
            init: ($) => $.set({ lastLoginKind: null, lastPlatform: null }),
            update: {
              Connected: ($, { loginKind, platform }) =>
                $.set({ lastLoginKind: loginKind ?? null, lastPlatform: platform }),

              Noop: ($) => $.model,
            },
            view: (h, model) =>
              h.div.children(
                h.output
                  .attrs({ "data-testid": "selected-oauth" })
                  .children(`${model.lastPlatform ?? "none"}:${model.lastLoginKind ?? "none"}`),
                appModals(h, {
                  activeModal: "addConnection",
                  apiKeyName: "",
                  apiKeyPreset: "all",
                  apiKeyScopes: [],
                  copiedFieldId: null,
                  deleteAccountConfirm: "",
                  deleteWorkspaceSlugConfirm: "",
                  inviteEmail: "",
                  inviteRole: "editor",
                  newWorkspaceName: "",
                  newWorkspaceSlug: "",
                  oauthAppName: "",
                  oauthProviders: providers,
                  oauthRedirectUri: "",
                  onChangeApiKeyName: () => ConnectProbeMessage.Noop(),
                  onChangeDeleteAccountConfirm: () => ConnectProbeMessage.Noop(),
                  onChangeDeleteWorkspaceSlug: () => ConnectProbeMessage.Noop(),
                  onChangeInviteEmail: () => ConnectProbeMessage.Noop(),
                  onChangeInviteRole: () => ConnectProbeMessage.Noop(),
                  onChangeNewWorkspaceName: () => ConnectProbeMessage.Noop(),
                  onChangeNewWorkspaceSlug: () => ConnectProbeMessage.Noop(),
                  onChangeOAuthAppName: () => ConnectProbeMessage.Noop(),
                  onChangeOAuthRedirectUri: () => ConnectProbeMessage.Noop(),
                  onChangeUploadAltText: () => ConnectProbeMessage.Noop(),
                  onChangeWebhookUrl: () => ConnectProbeMessage.Noop(),
                  onClose: ConnectProbeMessage.Noop(),
                  onConfirmCancelPlan: ConnectProbeMessage.Noop(),
                  onConfirmDeleteAccount: ConnectProbeMessage.Noop(),
                  onConfirmDeleteWorkspace: ConnectProbeMessage.Noop(),
                  onConnectPlatform: (platform, loginKind?: LinkedInLoginKind) =>
                    ConnectProbeMessage.Connected({
                      ...(loginKind !== undefined ? { loginKind } : {}),
                      platform,
                    }),
                  onCopyValue: () => ConnectProbeMessage.Noop(),
                  onResetClientConnectLink: ConnectProbeMessage.Noop(),
                  onSelectApiKeyPreset: () => ConnectProbeMessage.Noop(),
                  onSubmitCreateApiKey: ConnectProbeMessage.Noop(),
                  onSubmitCreateWebhook: ConnectProbeMessage.Noop(),
                  onSubmitCreateWorkspace: ConnectProbeMessage.Noop(),
                  onSubmitInviteMember: ConnectProbeMessage.Noop(),
                  onSubmitRegisterOAuthApp: ConnectProbeMessage.Noop(),
                  onSubmitUploadMedia: ConnectProbeMessage.Noop(),
                  onToggleApiKeyScope: () => ConnectProbeMessage.Noop(),
                  onToggleWebhookEvent: () => ConnectProbeMessage.Noop(),
                  recoveryCodes: [],
                  revealTokenLabel: "",
                  revealTokenValue: "",
                  uploadAltText: "",
                  uploadFilename: "",
                  webhookEvents: [],
                  webhookUrl: "",
                  workspace: emptyWs,
                }),
              ),
          });

        // 1. Pages-only deployment: LinkedIn Profile is disabled; LinkedIn Company Page emits linkedinPage
        const pagesOnlyScene = yield* HtmlScene.make(makeModalProbe(pagesOnlyProviders), {});
        pagesOnlyScene
          .expect(HtmlLocator.role("button", { name: /LinkedIn Profile/u }))
          .toHaveAttribute("disabled", "");
        pagesOnlyScene
          .expect(HtmlLocator.role("button", { name: /LinkedIn Company Page/u }))
          .toExist();
        pagesOnlyScene.click(HtmlLocator.role("button", { name: /LinkedIn Company Page/u }));
        pagesOnlyScene.expect(Locator.text("linkedin:linkedinPage")).toExist();

        // 2. Profile-only deployment: LinkedIn Company Page is disabled; LinkedIn Profile emits linkedinProfile
        const profileOnlyScene = yield* HtmlScene.make(makeModalProbe(profileOnlyProviders), {});
        profileOnlyScene
          .expect(HtmlLocator.role("button", { name: /LinkedIn Company Page/u }))
          .toHaveAttribute("disabled", "");
        profileOnlyScene.click(HtmlLocator.role("button", { name: /LinkedIn Profile/u }));
        profileOnlyScene.expect(Locator.text("linkedin:linkedinProfile")).toExist();

        // 3. Public clientConnectView splits LinkedIn and respects Pages-only gating
        const PublicConnectProbe = Html.component({
          message: ConnectProbeMessage,
          model: ConnectProbeModel,
          name: "PublicLinkedInConnectProbe",
        }).make({
          init: ($) => $.set({ lastLoginKind: null, lastPlatform: null }),
          update: {
            Connected: ($, { loginKind, platform }) =>
              $.set({ lastLoginKind: loginKind ?? null, lastPlatform: platform }),

            Noop: ($) => $.model,
          },
          view: (h, model) =>
            h.div.children(
              h.output.children(`${model.lastPlatform ?? "none"}:${model.lastLoginKind ?? "none"}`),
              clientConnectView(h, {
                allowedPlatforms: ["linkedin", "x"],
                connectedPlatforms: [],
                oauthProviders: pagesOnlyProviders,
                onConnectPlatform: (platform, loginKind?: LinkedInLoginKind) =>
                  ConnectProbeMessage.Connected({
                    ...(loginKind !== undefined ? { loginKind } : {}),
                    platform,
                  }),
                token: "tok_public_li",
                workspaceName: "Acme Studio",
              }),
            ),
        });

        const publicScene = yield* HtmlScene.make(PublicConnectProbe, {});
        // A client only sees networks this server can connect.
        publicScene.expect(Locator.text("LinkedIn Profile", { exact: false })).toBeAbsent();
        publicScene.click(HtmlLocator.role("button", { name: "Connect: LinkedIn Company Page" }));
        publicScene.expect(Locator.text("linkedin:linkedinPage")).toExist();
      }),
  );
});
