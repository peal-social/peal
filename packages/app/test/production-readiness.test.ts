import { describe, expect, it } from "@effect/vitest";
import { SubscribableEventType } from "@peal/shared/WebhookEvents";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Router, UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import { App, AppMessage, LiveDomainUiLayer } from "../src/App.ts";
import {
  formatUtcDateBucket,
  parseLogTimestampMs,
  remainingDaysInCurrentUtcMonth,
  reviewTokenOf,
  scheduledLabelForDayOfWeek,
} from "../src/app/AppHelpers.ts";
import { AdsView } from "../src/features/ads/AdsView.ts";
import { buildOrganicCsv } from "../src/features/analytics/AnalyticsView.ts";
import { AuthScreenView } from "../src/features/auth/AuthViews.ts";
import {
  ComposerStickyFooter,
  evaluateComposerDraft,
  makeDefaultComposerDraft,
} from "../src/features/composer/ComposerView.ts";
import { allWebhookEvents, AppModals } from "../src/features/modals/AppModals.ts";
import { AccountSecuritySettingsView } from "../src/features/settings/AccountSettingsViews.ts";
import {
  DeveloperMcpSettingsView,
  DeveloperOAuthAppsSettingsView,
  DeveloperWebhooksSettingsView,
} from "../src/features/settings/DeveloperSettingsViews.ts";
import {
  WorkspaceBillingSettingsView,
  WorkspaceMembersSettingsView,
  WorkspaceSecuritySettingsView,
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
} from "../src/state/WorkspaceData.ts";
import {
  captureAppEvent,
  captureAppPageview,
  groupAppWorkspace,
  identifyAppUser,
  pendingPostHogQueueLength,
  resetPostHogOnSignOut,
} from "../src/telemetry/PostHogClient.ts";

const makeTestAppLayer = (initialPath: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: initialPath }),
    LiveDomainUiLayer,
    makeAppPersistenceLayer("user_test", "ws_test"),
  );

const ProbeMessage = UiSchema.TaggedEnum({ Noop: {} });

describe("Production isolation, routes, and demo sandbox", () => {
  it("keeps empty production snapshot completely free of Northstar demo data or hardcoded secrets", () => {
    const empty = makeEmptyWorkspaceSnapshot();
    const serialized = JSON.stringify(empty);

    expect(empty.workspaces.length).toBe(0);
    expect(empty.activeWorkspaceId).toBe("");
    expect(empty.account.email).toBe("");
    expect(serialized).not.toContain("Northstar");
    expect(serialized).not.toContain("user_maya");
    expect(serialized).not.toContain("maya@northstar.example");
    expect(serialized).not.toContain("whsec_northstar");
  });

  it("isolates demo snapshot under slug 'demo' with zero legacy hardcoded secrets", () => {
    const demo = makeDemoWorkspaceSnapshot();
    const serialized = JSON.stringify(demo);

    expect(demo.workspaces.length).toBe(1);
    expect(demo.workspaces[0]?.slug).toBe("demo");
    expect(demo.workspaces[0]?.id).toBe("ws_demo");
    expect(demo.account.id).toBe("user_demo");
    expect(serialized).not.toContain("user_maya");
    expect(serialized).not.toContain("whsec_northstar");
  });

  it.effect(
    "renders /demo with explicit Interactive Demo banner and /invite/:slug + ?plan= routes cleanly",
    () =>
      Effect.gen(function* () {
        const demoHtml = yield* HtmlServer.renderToHtml(App, {
          route: AppRoute.Demo(),
        }).pipe(Effect.provide(makeTestAppLayer("/demo")));

        expect(demoHtml.html).toContain("Interactive sandbox");
        expect(demoHtml.html).toContain("Northstar Robotics");

        const inviteHtml = yield* HtmlServer.renderToHtml(App, {
          route: AppRoute.Invite({
            params: { slug: "inv_acme_42" },
            search: { email: "sam@acme.example", workspace: "ws_acme" },
          }),
        }).pipe(
          Effect.provide(
            makeTestAppLayer("/invite/inv_acme_42?email=sam%40acme.example&workspace=ws_acme"),
          ),
        );

        expect(inviteHtml.html).toContain("Workspace invitation");
        expect(inviteHtml.html).toContain("inv_acme_42");
        expect(inviteHtml.html).toContain("ws_acme");

        const onboardingPlanHtml = yield* HtmlServer.renderToHtml(App, {
          route: AppRoute.OnboardingWelcome({ search: { plan: "agency" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/onboarding/welcome?plan=agency")));

        expect(onboardingPlanHtml.html).toContain("Selected plan: agency");

        // Root `/` renders without RouteMismatch
        const indexHtml = yield* HtmlServer.renderToHtml(App, {
          route: AppRoute.Index(),
        }).pipe(Effect.provide(makeTestAppLayer("/")));

        expect(indexHtml.html.length).toBeGreaterThan(0);
      }),
  );
});

describe("Data safety: CSV escaping, Composer validation, Ads guardrails, and Log sorting", () => {
  it("escapes CSV formula-injection payloads (=, +, -, @, tab, CR) and quotes CR/LF/commas", () => {
    const csv = buildOrganicCsv([
      {
        clicks: 12,
        comments: 3,
        impressions: 500,
        likes: 40,
        origin: "peal",
        platform: "linkedin",
        postId: "p1",
        postTitle: '=HYPERLINK("https://evil.example","Click")',
        publishedDate: "Dec 15, 2026",
        shares: 4,
      },
      {
        clicks: 5,
        comments: 1,
        impressions: 200,
        likes: 10,
        origin: "native",
        platform: "x",
        postId: "p2",
        postTitle: "+cmd|' /C calc'!A0\r\nsecond line",
        publishedDate: "@2026-12-16",
        shares: 1,
      },
      {
        clicks: 0,
        comments: 0,
        impressions: 100,
        likes: 2,
        origin: "peal",
        platform: "bluesky",
        postId: "p3",
        postTitle: "-1+1",
        publishedDate: "\tDec 17",
        shares: 0,
      },
    ]);

    expect(csv).toContain(`"'=HYPERLINK(""https://evil.example"",""Click"")"`);
    expect(csv).toContain(`"'+cmd|' /C calc'!A0\r\nsecond line"`);
    expect(csv).toContain(`,'@2026-12-16,`);
    expect(csv).toContain(`,'-1+1,`);
    expect(csv).toContain(`,'\tDec 17,`);
  });

  it("enforces Composer unconnected-platform guard, Reel video check, follow-up/first-comment limits, and Bluesky thread preservation", () => {
    const snapshot = makeInitialWorkspaceSnapshot();
    const northstar = snapshot.workspaces[0];
    expect(northstar).toBeDefined();
    if (northstar === undefined) {
      return;
    }

    const firstConn = northstar.connections[0];
    expect(firstConn).toBeDefined();
    if (firstConn === undefined) {
      return;
    }

    // Default draft contains no promotional boilerplate text and only picks connected platforms
    const defaultDraft = makeDefaultComposerDraft([firstConn]);
    expect(defaultDraft.text).toBe("");
    expect(defaultDraft.platforms).toEqual([firstConn.platform]);

    // Selecting an unconnected platform blocks submission
    const onlyLinkedIn = northstar.connections.filter((c) => c.platform === "linkedin");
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
    expect(unconnectedEval.hasBlockingIssues).toBe(true);
    const ytIssues = unconnectedEval.platformValidations.find(
      (v) => v.platform === "youtube",
    )?.issues;
    expect(ytIssues).toBeDefined();
    expect(ytIssues?.some((issue) => issue.code === "platform_not_connected")).toBe(true);

    // Instagram Reel without a video asset is blocked
    const imageAsset = northstar.mediaAssets.find((m) => m.contentType.startsWith("image/"));
    expect(imageAsset).toBeDefined();
    if (imageAsset === undefined) {
      return;
    }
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
    expect(reelEval.hasBlockingIssues).toBe(true);
    const igIssues = reelEval.platformValidations.find((v) => v.platform === "instagram")?.issues;
    expect(igIssues).toBeDefined();
    expect(igIssues?.some((issue) => issue.message.includes("video"))).toBe(true);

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
    expect(longFollowUpEval.hasBlockingIssues).toBe(true);

    // Bug #6 regression: LinkedIn first comment follows @peal/shared/PostText (3,000 chars, not 2,200 clamp)
    const validLinkedInCommentEval = evaluateComposerDraft(
      {
        ...defaultDraft,
        firstComment: "c".repeat(2500),
        platforms: ["linkedin"],
        text: "LinkedIn root post",
      },
      northstar.mediaAssets,
      true,
      northstar.connections,
    );
    expect(validLinkedInCommentEval.hasBlockingIssues).toBe(false);

    const oversizedLinkedInCommentEval = evaluateComposerDraft(
      {
        ...defaultDraft,
        firstComment: "c".repeat(3100),
        platforms: ["linkedin"],
        text: "LinkedIn root post",
      },
      northstar.mediaAssets,
      true,
      northstar.connections,
    );
    expect(oversizedLinkedInCommentEval.hasBlockingIssues).toBe(true);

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
    expect(xStrippedEval.xHasLink).toBe(false);
    expect(xStrippedEval.xLinkBlocked).toBe(false);
  });

  it.effect(
    "does not close Composer on Escape while typing, and keeps scheduled label synced with day of week",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const linkedPost = snapshot.workspaces[0]?.posts.find((p) => p.linkedAdCampaignId !== null);
        expect(linkedPost).toBeDefined();
        if (linkedPost === undefined) {
          return;
        }

        const scene = yield* HtmlScene.make(App, {
          route: AppRoute.PublishPost({
            params: { postId: linkedPost.id, workspace: "northstar" },
          }),
        }).pipe(Effect.provide(makeTestAppLayer(`/northstar/publish/${linkedPost.id}`)));

        // Escape while typing in Composer input must be ignored (does not discard edits or leave Composer)
        scene.fireDocument("keydown", { editable: true, key: "Escape" }).expectIgnored();
        scene.expect(HtmlLocator.role("textbox", { name: "Post copy" })).toExist();

        // Scheduled label updates cleanly when switching day of week
        expect(scheduledLabelForDayOfWeek("Fri", "Thu · 14:30 UTC")).toBe("Fri · 14:30 UTC");
      }),
  );

  it("computes remainingDaysInCurrentUtcMonth dynamically across leap and non-leap years", () => {
    expect(remainingDaysInCurrentUtcMonth(Date.UTC(2026, 0, 1))).toBe(31);
    expect(remainingDaysInCurrentUtcMonth(Date.UTC(2026, 0, 31))).toBe(1);
    expect(remainingDaysInCurrentUtcMonth(Date.UTC(2024, 1, 1))).toBe(29);
    expect(remainingDaysInCurrentUtcMonth(Date.UTC(2026, 1, 1))).toBe(28);
  });

  it.effect(
    "blocks Ads approval for disconnected accounts and disables Boost when no Meta account exists",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const northstar = snapshot.workspaces[0];
        expect(northstar).toBeDefined();
        if (northstar === undefined) {
          return;
        }

        const AdsGuardProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "AdsGuardProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            AdsView(h, {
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
              onRollbackProposal: () => ProbeMessage.Noop(),
              onSelectChartRange: () => ProbeMessage.Noop(),
              onSelectMetric: () => ProbeMessage.Noop(),
              onSelectTab: () => ProbeMessage.Noop(),
              onToggleAccountWrites: () => ProbeMessage.Noop(),
              proposals: northstar.changeProposals,
            }),
        });

        const rendered = yield* HtmlServer.renderToHtml(AdsGuardProbe, {});

        expect(rendered.html).toContain("Connect a Meta Ads account under Accounts");
        expect(rendered.html).toContain("Ad account not connected");
        expect(rendered.html).toContain('aria-disabled="true"');
      }),
  );

  it("sorts ISO-8601 and display timestamps chronologically and buckets UTC dates", () => {
    const t1 = parseLogTimestampMs("2026-12-14T23:59:00Z");
    const t2 = parseLogTimestampMs("Dec 15, 2026 · 08:30 UTC");
    const t3 = parseLogTimestampMs("2026-12-16T09:00:00Z");

    expect(t1).toBeLessThan(t2);
    expect(t2).toBeLessThan(t3);
    expect(formatUtcDateBucket("2026-12-16T09:00:00Z")).toBe("Dec 16");
    expect(formatUtcDateBucket("Dec 15 · 09:00:04")).toBe("Dec 15");
  });
});

describe("Settings, Enterprise Auth, 2FA, Persistence, PostHog & Calendar", () => {
  it.effect("prevents sole-owner demotion and renders real per-member MFA badges", () =>
    Effect.gen(function* () {
      const snapshot = makeInitialWorkspaceSnapshot();
      const northstar = snapshot.workspaces[0];
      expect(northstar).toBeDefined();
      if (northstar === undefined) {
        return;
      }

      const singleOwnerWorkspace = {
        ...northstar,
        invitations: [],
        members: [
          {
            avatarInitials: "OS",
            email: "owner@acme.example",
            id: "mem_owner",
            joinedAt: "Dec 1, 2026",
            mfaEnabled: true,
            name: "Olivia Smith",
            role: "owner" as const,
          },
          {
            avatarInitials: "ED",
            email: "editor@acme.example",
            id: "mem_editor",
            joinedAt: "Dec 2, 2026",
            mfaEnabled: false,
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
          WorkspaceMembersSettingsView(h, {
            activeFilterCategory: null,
            activeTab: "members",
            displayProps: ["email", "mfa"],
            filterQuery: "",
            onBackFilterCategory: ProbeMessage.Noop(),
            onChangeFilterQuery: () => ProbeMessage.Noop(),
            onChangeRoleFilter: () => ProbeMessage.Noop(),
            onChangeSearch: () => ProbeMessage.Noop(),
            onChangeSort: () => ProbeMessage.Noop(),
            onClearFilters: ProbeMessage.Noop(),
            onCloseMenus: ProbeMessage.Noop(),
            onCopyInviteLink: () => ProbeMessage.Noop(),
            onOpenFilterCategory: () => ProbeMessage.Noop(),
            onOpenInviteModal: ProbeMessage.Noop(),
            onRemoveMember: () => ProbeMessage.Noop(),
            onResetDisplay: ProbeMessage.Noop(),
            onRevokeInvitation: () => ProbeMessage.Noop(),
            onSelectTab: () => ProbeMessage.Noop(),
            onToggleDisplayProp: () => ProbeMessage.Noop(),
            onToggleFilterBarMenu: () => ProbeMessage.Noop(),
            onToggleRowMenu: () => ProbeMessage.Noop(),
            onUpdateMemberRole: () => ProbeMessage.Noop(),
            openFilterBarMenu: null,
            openRowMenuId: null,
            roleFilter: "all",
            searchQuery: "",
            sort: "name",
            workspace: singleOwnerWorkspace,
          }),
      });

      const rendered = yield* HtmlServer.renderToHtml(MembersProbe, {});
      expect(rendered.html).toContain('aria-label="MFA enabled"');
      expect(rendered.html).toContain('aria-label="MFA disabled"');
      expect(rendered.html).toContain("disabled");
      expect(rendered.html).toContain("At least one owner is required");
    }),
  );

  it.effect("renders self-hosted $0 billing view when PEAL_BILLING_ENABLED=false", () =>
    Effect.gen(function* () {
      const snapshot = makeInitialWorkspaceSnapshot();
      const northstar = snapshot.workspaces[0];
      expect(northstar).toBeDefined();
      if (northstar === undefined) {
        return;
      }

      const SelfHostedBillingProbe = Html.component({
        message: ProbeMessage,
        model: Schema.Null,
        name: "SelfHostedBillingProbe",
      }).make({
        init: ($) => $.set(null),
        update: { Noop: ($) => $.model },
        view: (h) =>
          WorkspaceBillingSettingsView(h, {
            byoXClientIdDraft: "",
            byoXClientSecretDraft: "",
            onChangeByoXClientId: () => ProbeMessage.Noop(),
            onChangeByoXClientSecret: () => ProbeMessage.Noop(),
            onChangePlanTier: () => ProbeMessage.Noop(),
            onChangeXBillingMode: () => ProbeMessage.Noop(),
            onChangeXMonthlyCapDollars: () => ProbeMessage.Noop(),
            onOpenBillingPortal: ProbeMessage.Noop(),
            onOpenCancelPlanModal: ProbeMessage.Noop(),
            onRemoveByoXApp: ProbeMessage.Noop(),
            onRemovePaymentMethod: ProbeMessage.Noop(),
            onSaveByoXApp: ProbeMessage.Noop(),
            serverBillingEnabled: false,
            workspace: northstar,
            xMonthlyCapDraft: "",
          }),
      });

      const rendered = yield* HtmlServer.renderToHtml(SelfHostedBillingProbe, {});
      expect(rendered.html).toContain("Self-hosted · $0");
      expect(rendered.html).toContain("Billing is disabled on this self-hosted Peal instance");
      expect(rendered.html).not.toContain("Cancel plan");
    }),
  );

  it.effect(
    "renders 2FA challenge UI, gated OAuth buttons, full SAML/SCIM fields, cURL MCP tab & +N scope badge",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const northstar = snapshot.workspaces[0];
        expect(northstar).toBeDefined();
        if (northstar === undefined) {
          return;
        }

        const TwoFactorAuthProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "TwoFactorAuthProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            AuthScreenView(h, {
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
              twoFactorCode: "123456",
              twoFactorRequired: true,
              twoFactorUseBackup: false,
            }),
        });

        const twoFactorHtml = yield* HtmlServer.renderToHtml(TwoFactorAuthProbe, {});
        expect(twoFactorHtml.html).toContain("Two-factor verification");
        expect(twoFactorHtml.html).toContain("Verify &amp; sign in");
        expect(twoFactorHtml.html).toContain("Use a backup recovery code");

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
              WorkspaceSecuritySettingsView(h, {
                activeFilterCategory: null,
                auditCategory: "all",
                auditSearch: "",
                auditSort: "newest",
                copiedFieldId: null,
                displayProps: ["actor", "timestamp"],
                filterQuery: "",
                onBackFilterCategory: ProbeMessage.Noop(),
                onChangeAuditCategory: () => ProbeMessage.Noop(),
                onChangeAuditSearch: () => ProbeMessage.Noop(),
                onChangeAuditSort: () => ProbeMessage.Noop(),
                onChangeFilterQuery: () => ProbeMessage.Noop(),
                onChangeSamlCertificateDraft: () => ProbeMessage.Noop(),
                onChangeSamlDomainDraft: () => ProbeMessage.Noop(),
                onChangeSamlEntryPointDraft: () => ProbeMessage.Noop(),
                onChangeSamlIssuerDraft: () => ProbeMessage.Noop(),
                onChangeSamlMetadataUrlDraft: () => ProbeMessage.Noop(),
                onClearAuditFilters: ProbeMessage.Noop(),
                onCloseMenus: ProbeMessage.Noop(),
                onCopySecurityValue: () => ProbeMessage.Noop(),
                onOpenFilterCategory: () => ProbeMessage.Noop(),
                onResetDisplay: ProbeMessage.Noop(),
                onRotateScimToken: ProbeMessage.Noop(),
                onSaveSamlConfig: ProbeMessage.Noop(),
                onToggleDisplayProp: () => ProbeMessage.Noop(),
                onToggleFilterBarMenu: () => ProbeMessage.Noop(),
                onToggleSamlEnabled: () => ProbeMessage.Noop(),
                onToggleScimEnabled: () => ProbeMessage.Noop(),
                onVerifySamlDomain: ProbeMessage.Noop(),
                openFilterBarMenu: null,
                samlCertificateDraft: "",
                samlDomainDraft: "acme.example",
                samlEntryPointDraft: "https://idp.acme.example/sso",
                samlIssuerDraft: "https://idp.acme.example",
                samlMetadataUrlDraft: "https://idp.acme.example/metadata.xml",
                workspace: multiScopeWorkspace,
              }),
              DeveloperOAuthAppsSettingsView(h, {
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
              DeveloperMcpSettingsView(h, {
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
        expect(secDevHtml.html).toContain("_peal-sso-verify.acme.example");
        expect(secDevHtml.html).toContain("Verify DNS");
        expect(secDevHtml.html).toContain("synced members");
        expect(secDevHtml.html).toContain("No token generated yet");
        expect(secDevHtml.html).toContain("+3");
        expect(secDevHtml.html).toContain("cURL");
        expect(secDevHtml.html).not.toContain("Generic JSON");
        expect(secDevHtml.html).toContain("https://api.selfhost.example/api/mcp");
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

    expect(readThemePreference(throwingStorage)).toBe("system");
    expect(() => {
      saveThemePreference("dark", throwingStorage);
    }).not.toThrow();
    expect(readOnboardingRole(throwingStorage)).toBe(null);
    expect(() => {
      saveOnboardingRole("creator", throwingStorage);
    }).not.toThrow();
    expect(readDefaultWorkspaceSlug(throwingStorage, "fallback")).toBe("fallback");
    expect(() => {
      saveDefaultWorkspaceSlug("acme", throwingStorage);
    }).not.toThrow();
    expect(clearUserPersistence("user_1", throwingStorage)).toBe(0);

    resetPostHogOnSignOut();
    expect(pendingPostHogQueueLength()).toBe(0);
    captureAppPageview("/northstar/publish");
    identifyAppUser("user_42", { email: "alex@acme.example" });
    groupAppWorkspace("ws_42", { name: "Acme", planTier: "pro" });
    captureAppEvent("post_scheduled", { platformCount: 2 });
    expect(pendingPostHogQueueLength()).toBe(4);
    resetPostHogOnSignOut();
    expect(pendingPostHogQueueLength()).toBe(0);
  });

  it.effect("navigates Calendar Week Prev/Next/Today and switches to a 7-column Month grid", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(App, {
        route: AppRoute.Publish({
          params: { workspace: "northstar" },
          search: { view: "calendar" },
        }),
      }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish?view=calendar")));

      scene.expect(Locator.text("Week of Dec 15–21, 2026")).toExist();

      scene.click(HtmlLocator.role("button", { name: "Next week" }));
      scene.expect(Locator.text("Week of Dec 22–28, 2026")).toExist();

      scene.click(HtmlLocator.role("button", { name: "Today" }));
      scene.expect(Locator.text("Week of Dec 15–21, 2026")).toExist();

      scene.click(HtmlLocator.role("tab", { name: "Month" }));
      scene.expect(Locator.text("December 2026")).toExist();
    }),
  );

  it("uses canonical SubscribableEventType webhook names, clean initials, and scoped local metadata persistence", () => {
    for (const eventName of allWebhookEvents) {
      expect(Schema.is(SubscribableEventType)(eventName), `invalid event: ${eventName}`).toBe(true);
    }

    const demo = makeDemoWorkspaceSnapshot();
    for (const hook of demo.workspaces[0]?.webhooks ?? []) {
      for (const eventName of hook.events) {
        expect(
          Schema.is(SubscribableEventType)(eventName),
          `invalid demo event: ${eventName}`,
        ).toBe(true);
      }
    }

    const emptyWs = makeEmptyWorkspaceRecord({
      id: "ws_acme",
      name: "Acme Studio",
      slug: "acme-studio",
    });
    expect(emptyWs.logoInitials).toBe("AS");
    expect(reviewTokenOf("")).toBe("");
    expect(reviewTokenOf("https://app.peal.social/review/rev_123")).toBe("rev_123");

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
      "user_1",
      "ws_1",
      {
        clientConnectLink: "https://app.peal.social/connect/con_real",
        webhooks: [
          {
            active: true,
            events: ["post.published", "ad_change.proposed"],
            id: "wh_1",
            lastDeliveryStatus: "Pending first event",
            signingSecret: "whsec_test_1",
            url: "https://hooks.acme.example/peal",
          },
        ],
      },
      memoryStorage,
    );

    const loaded = readWorkspaceLocalMeta("user_1", "ws_1", memoryStorage);
    expect(loaded?.clientConnectLink).toBe("https://app.peal.social/connect/con_real");
    expect(loaded?.webhooks?.length).toBe(1);
    expect(readWorkspaceLocalMeta("user_2", "ws_1", memoryStorage)).toBeNull();

    clearWorkspacePersistence("user_1", "ws_1", memoryStorage);
    expect(readWorkspaceLocalMeta("user_1", "ws_1", memoryStorage)).toBeNull();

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
    expect(makeAppPersistenceLayer("user_1", "ws_1", throwingStorage)).toBeDefined();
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

        const makeModalStubOptions = (
          overrides: Partial<Parameters<typeof AppModals<typeof ProbeMessage.Type>>[1]>,
        ): Parameters<typeof AppModals<typeof ProbeMessage.Type>>[1] => ({
          activeModal: "none",
          apiKeyName: "",
          apiKeyPreset: "all",
          apiKeyScopes: [],
          copiedFieldId: null,
          deleteAccountConfirm: "",
          deleteWorkspacePhrase: "",
          deleteWorkspaceSlugConfirm: "",
          inviteEmail: "",
          inviteRole: "editor",
          newWorkspaceName: "",
          newWorkspaceSlug: "",
          oauthAppName: "",
          oauthRedirectUri: "",
          onChangeApiKeyName: () => ProbeMessage.Noop(),
          onChangeDeleteAccountConfirm: () => ProbeMessage.Noop(),
          onChangeDeleteWorkspacePhrase: () => ProbeMessage.Noop(),
          onChangeDeleteWorkspaceSlug: () => ProbeMessage.Noop(),
          onChangeInviteEmail: () => ProbeMessage.Noop(),
          onChangeInviteRole: () => ProbeMessage.Noop(),
          onChangeNewWorkspaceName: () => ProbeMessage.Noop(),
          onChangeNewWorkspaceSlug: () => ProbeMessage.Noop(),
          onChangeOAuthAppName: () => ProbeMessage.Noop(),
          onChangeOAuthRedirectUri: () => ProbeMessage.Noop(),
          onChangeUploadAltText: () => ProbeMessage.Noop(),
          onChangeUploadFilename: () => ProbeMessage.Noop(),
          onChangeUploadMediaType: () => ProbeMessage.Noop(),
          onChangeWebhookUrl: () => ProbeMessage.Noop(),
          onClose: ProbeMessage.Noop(),
          onConfirmCancelPlan: ProbeMessage.Noop(),
          onConfirmDeleteAccount: ProbeMessage.Noop(),
          onConfirmDeleteWorkspace: ProbeMessage.Noop(),
          onConnectPlatform: () => ProbeMessage.Noop(),
          onCopyValue: () => ProbeMessage.Noop(),
          onOpenClientConnectPreview: ProbeMessage.Noop(),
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
          uploadMediaType: "image/jpeg",
          webhookEvents: [],
          webhookUrl: "",
          workspace: emptyWs,
          ...overrides,
        });

        const TwoFactorModalProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "TwoFactorModalProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            h.div.children(
              AppModals(
                h,
                makeModalStubOptions({
                  activeModal: "twoFactorSetup",
                  onChangeTwoFactorSetupCode: () => ProbeMessage.Noop(),
                  onConfirmTwoFactorSetup: ProbeMessage.Noop(),
                  twoFactorSetupCode: "123456",
                  twoFactorSetupError: null,
                  twoFactorTotpUri:
                    "otpauth://totp/Peal:alex%40acme.example?secret=JBSWY3DPEHPK3PXP&issuer=Peal",
                }),
              ),
            ),
        });

        const twoFactorScene = yield* HtmlScene.make(TwoFactorModalProbe, {});
        twoFactorScene
          .expect(HtmlLocator.role("dialog", { name: "Set up authenticator app" }))
          .toExist();
        twoFactorScene
          .expect(HtmlLocator.role("textbox", { name: "Authenticator setup key" }))
          .toHaveValue("JBSWY3DPEHPK3PXP");
        twoFactorScene
          .expect(HtmlLocator.role("button", { name: "Verify & enable MFA" }))
          .toExist();

        const LiveViewsProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "LiveViewsProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            h.div.children(
              AppModals(h, makeModalStubOptions({ activeModal: "clientConnectLink" })),
              AuthScreenView(h, {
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
                twoFactorCode: "",
                twoFactorRequired: false,
                twoFactorUseBackup: false,
              }),
              DeveloperWebhooksSettingsView(h, {
                copiedFieldId: null,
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
              AccountSecuritySettingsView(h, {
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
        scene
          .expect(HtmlLocator.role("button", { name: "Preview page" }))
          .toHaveAttribute("disabled", "");
        scene
          .expect(Locator.text("Account created. Check your inbox before signing in."))
          .toExist();
        scene.expect(HtmlLocator.role("menuitem", { name: "Rotate secret" })).toExist();
        scene.expect(HtmlLocator.role("menuitem", { name: "Send test event" })).toBeAbsent();
        scene.expect(HtmlLocator.role("menuitem", { name: "Pause endpoint" })).toBeAbsent();
        scene
          .expect(
            Locator.text(
              "Not configured on this server (set GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET)",
            ),
          )
          .toExist();
      }),
  );

  it.effect(
    "rolls back optimistic snapshot mutations when RemoteActionCompleted reports a server failure",
    () =>
      Effect.gen(function* () {
        const story = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish")));

        const originalSnapshot = story.model.snapshot;
        const deletedPost = originalSnapshot.workspaces[0]?.posts[0];
        expect(deletedPost).toBeDefined();
        if (deletedPost === undefined) {
          return;
        }

        story.send(AppMessage.DeletedPost({ postId: deletedPost.id }));
        expect(
          story.model.snapshot.workspaces[0]?.posts.some((post) => post.id === deletedPost.id),
        ).toBe(false);

        story.send(
          AppMessage.RemoteActionCompleted({
            error: "Forbidden: insufficient role",
            ok: false,
            rollbackSnapshot: originalSnapshot,
            successMessage: null,
          }),
        );

        expect(
          story.model.snapshot.workspaces[0]?.posts.some((post) => post.id === deletedPost.id),
        ).toBe(true);
        expect(
          story.model.toasts.some(
            (toast) =>
              toast.tone === "danger" &&
              toast.description?.includes("Forbidden: insufficient role"),
          ),
        ).toBe(true);
      }),
  );

  it.effect(
    "clears authPassword on mode switch, guards workspace slug collisions, and enforces signup name, session deduplication, and composer draft targets",
    () =>
      Effect.gen(function* () {
        const appNav = Router.navigable(AppRoute);
        const authStory = yield* Story.make(App, {
          route: AppRoute.Login({ search: {} }),
        }).pipe(Effect.provide(makeTestAppLayer("/login")));

        authStory.send(AppMessage.ChangedAuthEmail({ value: "sam@acme.example" }));
        authStory.send(AppMessage.ChangedAuthPassword({ value: "SecretPass123!" }));
        expect(authStory.model.authPassword).toBe("SecretPass123!");

        authStory.send(AppMessage.NavigatedAuthMode({ mode: "signup" }));
        authStory.resolve(appNav.Signup.push({ search: {} }), "navigated");
        expect(authStory.model.authPassword).toBe("");

        const wsStory = yield* Story.make(App, {
          route: AppRoute.SettingsGeneral({ params: { workspace: "northstar" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/northstar/settings")));

        wsStory.send(AppMessage.ChangedWorkspaceSlugDraft({ slug: "demo" }));
        wsStory.send(AppMessage.SavedWorkspaceIdentity());
        expect(wsStory.model.snapshot.workspaces[0]?.slug).toBe("northstar");
        expect(wsStory.model.toasts.some((toast) => toast.tone === "danger")).toBe(true);

        wsStory.send(AppMessage.ChangedWorkspaceSlugDraft({ slug: "northstar-hq" }));
        wsStory.send(AppMessage.SavedWorkspaceIdentity());
        wsStory.resolve(
          appNav.SettingsGeneral.replace({ params: { workspace: "northstar-hq" } }),
          "navigated",
        );
        expect(wsStory.model.snapshot.workspaces[0]?.slug).toBe("northstar-hq");
        expect(wsStory.model.snapshot.account.defaultWorkspaceSlug).toBe("northstar-hq");

        const UxProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "UxProbe",
        }).make({
          init: ($) => $.set(null),
          update: { Noop: ($) => $.model },
          view: (h) =>
            h.div.children(
              AuthScreenView(h, {
                authEmail: "sam@acme.example",
                authError: null,
                authName: "   ",
                authPassword: "SecretPass123!",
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
                twoFactorCode: "",
                twoFactorRequired: false,
                twoFactorUseBackup: false,
              }),
              AccountSecuritySettingsView(h, {
                account: {
                  ...makeEmptyWorkspaceSnapshot({
                    email: "sam@acme.example",
                    id: "usr_sam",
                    name: "Sam Taylor",
                  }).account,
                  sessions: [
                    {
                      current: true,
                      device: "Mozilla/5.0",
                      id: "sess_1",
                      ip: "Current network",
                      lastActive: "2026-12-17",
                      location: "Current network",
                    },
                  ],
                },
                githubEnabled: false,
                googleEnabled: false,
                isLiveMode: true,
                onRegenerateRecoveryCodes: ProbeMessage.Noop(),
                onRevokeAllOtherSessions: ProbeMessage.Noop(),
                onRevokeSession: () => ProbeMessage.Noop(),
                onToggleMfa: () => ProbeMessage.Noop(),
                onToggleOAuthProvider: () => ProbeMessage.Noop(),
              }),
              ComposerStickyFooter(h, {
                connections: [],
                draft: { ...makeDefaultComposerDraft([]), platforms: ["linkedin"] },
                mediaAssets: [],
                onChangeDay: () => ProbeMessage.Noop(),
                onChangeFirstComment: () => ProbeMessage.Noop(),
                onChangeInstagramFormat: () => ProbeMessage.Noop(),
                onChangeScheduledAt: () => ProbeMessage.Noop(),
                onChangeText: () => ProbeMessage.Noop(),
                onChangeThreadFollowUp: () => ProbeMessage.Noop(),
                onChangeTiktokMode: () => ProbeMessage.Noop(),
                onChangeTitle: () => ProbeMessage.Noop(),
                onChangeXOverride: () => ProbeMessage.Noop(),
                onMoveXLinkToReply: ProbeMessage.Noop(),
                onRemoveXLinksForCloud: ProbeMessage.Noop(),
                onSaveDraft: ProbeMessage.Noop(),
                onSchedulePost: ProbeMessage.Noop(),
                onSelectPreviewPlatform: () => ProbeMessage.Noop(),
                onSubmitForReview: ProbeMessage.Noop(),
                onToggleMedia: () => ProbeMessage.Noop(),
                onTogglePlatform: () => ProbeMessage.Noop(),
                onToggleXLinkCapConfirmed: () => ProbeMessage.Noop(),
                previewPlatform: "linkedin",
                savedNotice: null,
                xLinkPostsBlockedOnCloud: true,
              }),
            ),
        });

        const scene = yield* HtmlScene.make(UxProbe, {});
        scene
          .expect(HtmlLocator.role("button", { name: "Create account" }))
          .toHaveAttribute("disabled", "");
        scene
          .expect(HtmlLocator.role("button", { name: "Save draft" }))
          .toHaveAttribute("aria-disabled", "true");
        scene.expect(Locator.text("Current network · 2026-12-17")).toExist();
        scene.expect(Locator.text("Current network · Current network")).toBeAbsent();
      }),
  );
});
