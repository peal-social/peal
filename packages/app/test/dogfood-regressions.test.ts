import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { mapDomainPostsViewToSamplePosts } from "../src/api/DomainRpcClient.ts";
import { resetRuntimeConfig } from "../src/api/PealBackendClient.ts";
import { hydrateAuthenticatedBundle, mapBetterAuthSessions } from "../src/app/AppCommands.ts";
import { buildChartDateLabels } from "../src/app/AppHelpers.ts";
import { mergeHydratedWorkspace } from "../src/app/handlers/shared.ts";
import {
  ComposerStickyFooter,
  makeDefaultComposerDraft,
} from "../src/features/composer/ComposerView.ts";
import { AppModals } from "../src/features/modals/AppModals.ts";
import { AccountSecuritySettingsView } from "../src/features/settings/AccountSettingsViews.ts";
import { WorkspaceConnectionsSettingsView } from "../src/features/settings/WorkspaceSettingsViews.ts";
import {
  makeEmptyWorkspaceRecord,
  makeInitialWorkspaceSnapshot,
} from "../src/state/WorkspaceData.ts";

const ProbeMessage = UiSchema.TaggedEnum({ Noop: {} });

describe("Production dogfooding UI & session regressions", () => {
  it("awaits /api/config before /api/session so split-origin apps target the API origin", async () => {
    const requestedUrls: string[] = [];
    const originalFetch = globalThis.fetch;
    const originalWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");

    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: {
        location: {
          href: "https://app.peal.example/login",
          origin: "https://app.peal.example",
          protocol: "https:",
        },
        sessionStorage: {
          getItem: () => null,
          removeItem: () => undefined,
          setItem: () => undefined,
        },
      },
      writable: true,
    });

    const mockFetch: typeof fetch = (input) => {
      let url: string;
      if (Predicate.isString(input)) {
        url = input;
      } else if (input instanceof URL) {
        url = input.toString();
      } else {
        url = input.url;
      }
      requestedUrls.push(url);

      if (url.endsWith("/api/config")) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              apiUrl: "https://api.peal.example",
              appUrl: "https://app.peal.example",
              billingEnabled: true,
              posthogHost: "https://eu.i.posthog.com",
              posthogProxyPath: "/api/telemetry/ph",
              posthogPublicKey: null,
              providers: { github: true, google: true, saml: true },
            }),
            { headers: { "content-type": "application/json" }, status: 200 },
          ),
        );
      }

      if (url === "https://api.peal.example/api/session") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              authenticated: false,
              currentSessionId: null,
              currentSessionToken: null,
              linkedProviders: [],
              user: null,
              workspaces: [],
            }),
            { headers: { "content-type": "application/json" }, status: 200 },
          ),
        );
      }

      if (url === "https://api.peal.example/api/oauth/providers") {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ads: {
                google: { configured: false, developerTokenConfigured: false },
                meta: { configured: false, developerTokenConfigured: false },
              },
              social: {
                bluesky: { configured: true, mode: "app-password" },
                facebook: { configured: false, mode: "oauth" },
                instagram: { configured: false, mode: "oauth" },
                linkedin: { configured: false, mode: "oauth" },
                threads: { configured: false, mode: "oauth" },
                tiktok: { configured: false, mode: "oauth" },
                x: { configured: false, mode: "oauth" },
                youtube: { configured: false, mode: "oauth" },
              },
            }),
            { headers: { "content-type": "application/json" }, status: 200 },
          ),
        );
      }

      return Promise.resolve(new Response("Not found", { status: 404 }));
    };

    resetRuntimeConfig();
    globalThis.fetch = mockFetch;

    try {
      const bundle = await hydrateAuthenticatedBundle();
      expect(bundle.runtimeConfig?.apiUrl).toBe("https://api.peal.example");
      expect(requestedUrls[0]).toContain("/api/config");
      expect(requestedUrls).toContain("https://api.peal.example/api/session");
      expect(requestedUrls).toContain("https://api.peal.example/api/oauth/providers");
      expect(requestedUrls.indexOf("https://api.peal.example/api/session")).toBeGreaterThan(0);
    } finally {
      resetRuntimeConfig();
      globalThis.fetch = originalFetch;
      if (originalWindowDescriptor !== undefined) {
        Object.defineProperty(globalThis, "window", originalWindowDescriptor);
      } else {
        Object.defineProperty(globalThis, "window", {
          configurable: true,
          value: undefined,
          writable: true,
        });
      }
    }
  });

  it("marks the actual current session (not oldest index 0), sorts current first, and avoids duplicate IP in location", () => {
    const mapped = mapBetterAuthSessions(
      [
        {
          createdAt: "2026-12-18T17:25:27.672Z",
          id: "sess_oldest",
          ipAddress: "2a01:cb05:8130::1",
          token: "tok_oldest",
          updatedAt: "2026-12-18T17:25:27.672Z",
          userAgent: "Safari/27.2",
        },
        {
          createdAt: "2026-12-20T09:05:13.491Z",
          id: "sess_mid",
          ipAddress: "2a01:cb05:91c9::2",
          token: "tok_mid",
          updatedAt: "2026-12-20T09:05:13.491Z",
          userAgent: "Safari/27.2",
        },
        {
          createdAt: "2026-12-21T09:07:08.423Z",
          id: "sess_current",
          ipAddress: "2a01:cb05:91c9::3",
          token: "tok_current",
          updatedAt: "2026-12-21T09:07:08.423Z",
          userAgent: "Safari/27.2",
        },
      ],
      "sess_current",
      "tok_current",
    );

    expect(mapped[0]?.id).toBe("tok_current");
    expect(mapped[0]?.current).toBe(true);
    expect(mapped[0]?.location).toBe("");
    expect(mapped[0]?.ip).toBe("2a01:cb05:91c9::3");
    expect(mapped[1]?.id).toBe("tok_mid");
    expect(mapped[1]?.current).toBe(false);
    expect(mapped[2]?.id).toBe("tok_oldest");
    expect(mapped[2]?.current).toBe(false);
  });

  it("computes live UTC chart date labels ending on reference date while keeping demo labels deterministic", () => {
    const refMs = Date.UTC(2026, 11, 21, 10, 0, 0);
    const live7d = buildChartDateLabels("7d", false, refMs);
    expect(live7d).toHaveLength(6);
    expect(live7d[live7d.length - 1]).toBe("Dec 21");
    expect(live7d[0]).toBe("Dec 16");

    const demo7d = buildChartDateLabels("7d", true, refMs);
    expect(demo7d).toHaveLength(6);
    expect(demo7d[demo7d.length - 1]).toBe("Dec 14");
  });

  it("treats server-hydrated empty mediaAssets as authoritative instead of resurrecting deleted items", () => {
    const existing = makeEmptyWorkspaceRecord({
      id: "ws_live",
      name: "Live",
      slug: "live",
    });
    const withStaleMedia = {
      ...existing,
      mediaAssets: [
        {
          altText: "deleted.png",
          byteSize: 70,
          contentType: "image/png" as const,
          dimensions: "1x1",
          durationLabel: null,
          filename: "deleted.png",
          id: "med_deleted",
          publicUrl: "https://api.peal.example/api/media/view/ws_live/med_deleted",
          zeroRecompression: true,
        },
      ],
    };

    const incomingFromServer = {
      ...existing,
      mediaAssets: [],
      mediaSynced: true,
    };

    const merged = mergeHydratedWorkspace("user_1", withStaleMedia, incomingFromServer);
    expect(merged.mediaAssets).toEqual([]);
  });

  it("filters cancelled posts out of domain posts view instead of resurrecting them as drafts", () => {
    const posts = mapDomainPostsViewToSamplePosts({
      post_active: {
        parts: [{ mediaIds: [], text: "Still active draft" }],
        previewText: "Still active draft",
        scheduledAt: null,
        status: "draft",
        targets: [{ platform: "x" }],
      },
      post_deleted: {
        parts: [{ mediaIds: [], text: "Cancelled draft" }],
        previewText: "Cancelled draft",
        scheduledAt: null,
        status: "cancelled",
        targets: [{ platform: "x" }],
      },
    });

    expect(posts.map((post) => post.id)).toEqual(["post_active"]);
    expect(posts[0]?.status).toBe("draft");
  });

  it("preserves configured queue slots across re-hydration and page reloads until cleared", () => {
    const storageMap = new Map<string, string>();
    const originalStorageDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        clear: () => {
          storageMap.clear();
        },
        getItem: (key: string) => storageMap.get(key) ?? null,
        key: (index: number) => Array.from(storageMap.keys())[index] ?? null,
        get length() {
          return storageMap.size;
        },
        removeItem: (key: string) => {
          storageMap.delete(key);
        },
        setItem: (key: string, value: string) => {
          storageMap.set(key, value);
        },
      },
      writable: true,
    });

    try {
      const base = makeEmptyWorkspaceRecord({
        id: "ws_queue_test",
        name: "Queue Studio",
        slug: "queue-studio",
      });
      const localSlot = {
        dayOfWeek: 1,
        time: "09:00",
      };
      const serverSlot = {
        dayOfWeek: 3,
        time: "14:30",
      };

      const withLocalSlot = {
        ...base,
        queueSlots: [localSlot],
      };

      // 1. Hydration without the queueSlots section keeps the current in-memory list
      const withoutSection = mergeHydratedWorkspace("user_queue", withLocalSlot, base, ["members"]);
      expect(withoutSection.queueSlots).toEqual([localSlot]);

      // 2. Server data replaces a stale local list
      const fromServer = mergeHydratedWorkspace(
        "user_queue",
        withLocalSlot,
        {
          ...base,
          queueSlots: [serverSlot],
          queueSlotsSynced: true,
        },
        ["queueSlots"],
      );
      expect(fromServer.queueSlots).toEqual([serverSlot]);
      expect(fromServer.queueSlotsSynced).toBe(true);

      // 3. Authoritative empty server list clears stale local slots
      const clearedByServer = mergeHydratedWorkspace(
        "user_queue",
        fromServer,
        {
          ...base,
          queueSlots: [],
          queueSlotsSynced: true,
        },
        ["queueSlots"],
      );
      expect(clearedByServer.queueSlots).toEqual([]);
      expect(clearedByServer.queueSlotsSynced).toBe(true);
    } finally {
      if (originalStorageDescriptor !== undefined) {
        Object.defineProperty(globalThis, "localStorage", originalStorageDescriptor);
      } else {
        Object.defineProperty(globalThis, "localStorage", {
          configurable: true,
          value: undefined,
          writable: true,
        });
      }
    }
  });

  it.effect(
    "renders deduplicated IP in AccountSecuritySettingsView, disables Save draft with 0 platforms, gates Client Connect Link on Free plan, and distinguishes empty Connections state",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const emptyWs = makeEmptyWorkspaceRecord({
          id: "ws_free_empty",
          name: "Free Workspace",
          slug: "free-workspace",
        });

        // 1. AccountSecuritySettingsView: no duplicate IP when location === "" or location === ip
        const SecurityProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "SecurityProbe",
        }).make({
          init: ($) => $.set(null),
          update: {
            Noop: ($) => $.model,
          },
          view: (h) =>
            AccountSecuritySettingsView(h, {
              account: {
                ...snapshot.account,
                googleConnected: true,
                googleEmail: "owner@peal.social",
                sessions: [
                  {
                    current: true,
                    device:
                      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15",
                    id: "tok_1",
                    ip: "2a01:cb05::1",
                    lastActive: "2026-12-21T09:07:08.423Z",
                    location: "",
                  },
                ],
              },
              githubEnabled: true,
              googleEnabled: true,
              isLiveMode: true,
              onRegenerateRecoveryCodes: ProbeMessage.Noop(),
              onRevokeAllOtherSessions: ProbeMessage.Noop(),
              onRevokeSession: () => ProbeMessage.Noop(),
              onToggleMfa: () => ProbeMessage.Noop(),
              onToggleOAuthProvider: () => ProbeMessage.Noop(),
            }),
        });

        const secRendered = yield* HtmlServer.renderToHtml(SecurityProbe, {});
        expect(secRendered.html).toContain("Connected · owner@peal.social");
        expect(secRendered.html).toContain("Safari on macOS");
        expect(secRendered.html).toContain("2a01:cb05::1 · Dec 21, 2026");
        expect(secRendered.html).not.toContain("2a01:cb05::1 · 2a01:cb05::1");

        // 2. ComposerStickyFooter: Save draft is disabled when 0 platforms are selected
        const ComposerProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ComposerProbe",
        }).make({
          init: ($) => $.set(null),
          update: {
            Noop: ($) => $.model,
          },
          view: (h) =>
            ComposerStickyFooter(h, {
              connections: [],
              draft: makeDefaultComposerDraft([], "UTC"),
              mediaAssets: [],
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
              previewPlatform: null,
              savedNotice: null,
              timeZone: "UTC",
              xLinkPostsBlockedOnCloud: true,
            }),
        });

        const composerScene = yield* HtmlScene.make(ComposerProbe, {});
        composerScene
          .expect(HtmlLocator.role("button", { name: "Save draft" }))
          .toHaveAttribute("aria-disabled", "true");

        // 3. Client Connect Link modal: shows Agency/Scale upgrade callout and disables Generate link on Free
        const ConnectModalProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ConnectModalProbe",
        }).make({
          init: ($) => $.set(null),
          update: {
            Noop: ($) => $.model,
          },
          view: (h) =>
            h.div.children(
              AppModals(h, {
                activeModal: "clientConnectLink",
                apiKeyName: "",
                apiKeyPreset: "all",
                apiKeyScopes: [],
                blueskyAppPassword: "",
                blueskyIdentifier: "",
                copiedFieldId: null,
                deleteAccountConfirm: "",
                deleteWorkspacePhrase: "",
                deleteWorkspaceSlugConfirm: "",
                hostPrefix: "app.peal.social/",
                inviteEmail: "",
                inviteRole: "editor",
                newWorkspaceName: "",
                newWorkspaceSlug: "",
                oauthAppName: "",
                oauthProviders: null,
                oauthRedirectUri: "",
                onChangeApiKeyName: () => ProbeMessage.Noop(),
                onChangeBlueskyAppPassword: () => ProbeMessage.Noop(),
                onChangeBlueskyIdentifier: () => ProbeMessage.Noop(),
                onChangeDeleteAccountConfirm: () => ProbeMessage.Noop(),
                onChangeDeleteWorkspacePhrase: () => ProbeMessage.Noop(),
                onChangeDeleteWorkspaceSlug: () => ProbeMessage.Noop(),
                onChangeInviteEmail: () => ProbeMessage.Noop(),
                onChangeInviteRole: () => ProbeMessage.Noop(),
                onChangeNewWorkspaceName: () => ProbeMessage.Noop(),
                onChangeNewWorkspaceSlug: () => ProbeMessage.Noop(),
                onChangeOAuthAppName: () => ProbeMessage.Noop(),
                onChangeOAuthRedirectUri: () => ProbeMessage.Noop(),
                onChangeTwoFactorSetupCode: () => ProbeMessage.Noop(),
                onChangeUploadAltText: () => ProbeMessage.Noop(),
                onChangeUploadFilename: () => ProbeMessage.Noop(),
                onChangeUploadMediaType: () => ProbeMessage.Noop(),
                onChangeWebhookUrl: () => ProbeMessage.Noop(),
                onClose: ProbeMessage.Noop(),
                onConfirmCancelPlan: ProbeMessage.Noop(),
                onConfirmDeleteAccount: ProbeMessage.Noop(),
                onConfirmDeleteWorkspace: ProbeMessage.Noop(),
                onConfirmTwoFactorSetup: ProbeMessage.Noop(),
                onConnectPlatform: () => ProbeMessage.Noop(),
                onCopyValue: () => ProbeMessage.Noop(),
                onOpenClientConnectPreview: ProbeMessage.Noop(),
                onPickUploadFile: ProbeMessage.Noop(),
                onResetClientConnectLink: ProbeMessage.Noop(),
                onSelectApiKeyPreset: () => ProbeMessage.Noop(),
                onSubmitConnectBluesky: ProbeMessage.Noop(),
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
                twoFactorSetupCode: "",
                twoFactorSetupError: null,
                twoFactorTotpUri: "",
                uploadAltText: "",
                uploadFilename: "",
                uploadMediaType: "image/png",
                webhookEvents: [],
                webhookUrl: "",
                workspace: emptyWs,
              }),
            ),
        });

        const modalScene = yield* HtmlScene.make(ConnectModalProbe, {});
        const modalRendered = yield* HtmlServer.renderToHtml(ConnectModalProbe, {});
        expect(modalRendered.html).toContain("Agency or Scale plan required");
        modalScene
          .expect(HtmlLocator.role("button", { name: "Generate link" }))
          .toHaveAttribute("aria-disabled", "true");

        // 4. WorkspaceConnectionsSettingsView: says "No connections yet" when workspace has 0 connections
        const ConnectionsProbe = Html.component({
          message: ProbeMessage,
          model: Schema.Null,
          name: "ConnectionsProbe",
        }).make({
          init: ($) => $.set(null),
          update: {
            Noop: ($) => $.model,
          },
          view: (h) =>
            WorkspaceConnectionsSettingsView(h, {
              activeFilterCategory: null,
              displayProps: ["handle", "health"],
              filterQuery: "",
              healthFilter: "all",
              onBackFilterCategory: ProbeMessage.Noop(),
              onChangeFilterQuery: () => ProbeMessage.Noop(),
              onChangeHealthFilter: () => ProbeMessage.Noop(),
              onChangePlatformFilter: () => ProbeMessage.Noop(),
              onChangeSearch: () => ProbeMessage.Noop(),
              onChangeSort: () => ProbeMessage.Noop(),
              onClearFilters: ProbeMessage.Noop(),
              onCloseMenus: ProbeMessage.Noop(),
              onCopyHandle: () => ProbeMessage.Noop(),
              onDisconnectConnection: () => ProbeMessage.Noop(),
              onOpenAddConnectionModal: ProbeMessage.Noop(),
              onOpenFilterCategory: () => ProbeMessage.Noop(),
              onReconnectConnection: () => ProbeMessage.Noop(),
              onResetDisplay: ProbeMessage.Noop(),
              onResumeConnections: () => ProbeMessage.Noop(),
              onSeePlans: ProbeMessage.Noop(),
              onToggleDisplayProp: () => ProbeMessage.Noop(),
              onToggleFilterBarMenu: () => ProbeMessage.Noop(),
              onToggleOnlyExpiring: () => ProbeMessage.Noop(),
              onToggleRowMenu: () => ProbeMessage.Noop(),
              onToggleXAnalyticsOptIn: () => ProbeMessage.Noop(),
              onlyExpiring: false,
              openFilterBarMenu: null,
              openRowMenuId: null,
              platformFilter: "all",
              searchQuery: "",
              sort: "name",
              workspace: emptyWs,
            }),
        });

        const connRendered = yield* HtmlServer.renderToHtml(ConnectionsProbe, {});
        expect(connRendered.html).toContain("No connections yet");
        expect(connRendered.html).toContain('viewBox="0 0 120 100"');
        expect(connRendered.html).toContain('data-empty-variant="connections"');
        expect(connRendered.html).toContain("peal-empty-echo");
        expect(connRendered.html).toContain("peal-empty-hero");
      }),
  );
});
