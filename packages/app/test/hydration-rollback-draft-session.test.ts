import { assert, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { View } from "effect/ui";
import { Router, UiSchema } from "effect/ui";
import { Html, HtmlServer } from "effect/ui/html";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import {
  hydrateLiveWorkspaceDetailed,
  mapDomainPostsViewToSamplePosts,
  savePostRpc,
} from "../src/api/DomainRpcClient.ts";
import {
  fetchBrowserSessionResultRemote,
  getByoXAppRemote,
  resetRuntimeConfig,
  signOutRemote,
} from "../src/api/PealBackendClient.ts";
import { App, AppMessage } from "../src/App.ts";
import {
  hydrateAuthenticatedBundle,
  HydrateWorkspaceCommand,
  LoadBrowserSessionCommand,
  RemoveMemberCommand,
  SavePostCommand,
  SignOutSessionCommand,
  SubmitPublicReviewDecisionCommand,
} from "../src/app/AppCommands.ts";
import { AppNavigation } from "../src/app/AppHelpers.ts";
import { mergeHydratedWorkspace } from "../src/app/handlers/shared.ts";
import { makeDefaultComposerDraft } from "../src/features/composer/ComposerView.ts";
import { PublishView } from "../src/features/publish/PublishView.ts";
import {
  AccountGeneralSettingsView,
  AccountNotificationsSettingsView,
  AccountSecuritySettingsView,
} from "../src/features/settings/AccountSettingsViews.ts";
import { WorkspaceGeneralSettingsView } from "../src/features/settings/WorkspaceSettingsViews.ts";
import {
  makeAppPersistenceLayer,
  readDefaultWorkspaceSlug,
  saveDefaultWorkspaceSlug,
} from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import type { SampleConnection, SamplePost } from "../src/state/WorkspaceData.ts";
import {
  makeEmptyWorkspaceRecord,
  makeEmptyWorkspaceSnapshot,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";

const ProbeMessage = UiSchema.TaggedEnum({ Noop: {} });

const makeTestAppLayer = (initialPath: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: initialPath }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer("user_pr12_test", "ws_northstar"),
  );

const makeMemoryStorage = (backing: Map<string, string>) => ({
  clear: () => {
    backing.clear();
  },
  getItem: (key: string) => backing.get(key) ?? null,
  key: (idx: number) => Array.from(backing.keys())[idx] ?? null,
  get length() {
    return backing.size;
  },
  removeItem: (key: string) => {
    backing.delete(key);
  },
  setItem: (key: string, value: string) => {
    backing.set(key, value);
  },
});

const withMockLiveBrowser = <A>(
  fn: (storage: {
    readonly localMap: Map<string, string>;
    readonly sessionMap: Map<string, string>;
  }) => A,
  pathname = "/",
): A => {
  const localMap = new Map<string, string>();
  const sessionMap = new Map<string, string>();
  const localStorage = makeMemoryStorage(localMap);
  const sessionStorage = makeMemoryStorage(sessionMap);

  const origWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const origLocal = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const origSession = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");

  const mockLocation = {
    assign: () => undefined,
    href: `https://app.peal.example${pathname}`,
    origin: "https://app.peal.example",
    pathname,
    protocol: "https:",
    search: "",
  };

  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      localStorage,
      location: mockLocation,
      sessionStorage,
    },
    writable: true,
  });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: localStorage,
    writable: true,
  });
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: sessionStorage,
    writable: true,
  });

  try {
    return fn({ localMap, sessionMap });
  } finally {
    if (origWindow !== undefined) {
      Object.defineProperty(globalThis, "window", origWindow);
    } else {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: undefined,
        writable: true,
      });
    }
    if (origLocal !== undefined) {
      Object.defineProperty(globalThis, "localStorage", origLocal);
    } else {
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: undefined,
        writable: true,
      });
    }
    if (origSession !== undefined) {
      Object.defineProperty(globalThis, "sessionStorage", origSession);
    } else {
      Object.defineProperty(globalThis, "sessionStorage", {
        configurable: true,
        value: undefined,
        writable: true,
      });
    }
  }
};

const withMockLiveBrowserAsync = async <A>(
  fn: (storage: {
    readonly localMap: Map<string, string>;
    readonly sessionMap: Map<string, string>;
  }) => Promise<A>,
  pathname = "/",
): Promise<A> => {
  const localMap = new Map<string, string>();
  const sessionMap = new Map<string, string>();
  const localStorage = makeMemoryStorage(localMap);
  const sessionStorage = makeMemoryStorage(sessionMap);

  const origWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const origLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
  const origLocal = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const origSession = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");

  const mockLocation = {
    assign: () => undefined,
    href: `https://app.peal.example${pathname}`,
    origin: "https://app.peal.example",
    pathname,
    protocol: "https:",
    search: "",
  };

  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      localStorage,
      location: mockLocation,
      sessionStorage,
    },
    writable: true,
  });
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: mockLocation,
    writable: true,
  });
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: localStorage,
    writable: true,
  });
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: sessionStorage,
    writable: true,
  });

  try {
    return await fn({ localMap, sessionMap });
  } finally {
    if (origWindow !== undefined) {
      Object.defineProperty(globalThis, "window", origWindow);
    } else {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: undefined,
        writable: true,
      });
    }
    if (origLocation !== undefined) {
      Object.defineProperty(globalThis, "location", origLocation);
    } else {
      Object.defineProperty(globalThis, "location", {
        configurable: true,
        value: undefined,
        writable: true,
      });
    }
    if (origLocal !== undefined) {
      Object.defineProperty(globalThis, "localStorage", origLocal);
    } else {
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        value: undefined,
        writable: true,
      });
    }
    if (origSession !== undefined) {
      Object.defineProperty(globalThis, "sessionStorage", origSession);
    } else {
      Object.defineProperty(globalThis, "sessionStorage", {
        configurable: true,
        value: undefined,
        writable: true,
      });
    }
  }
};

const renderViewHtml = (
  renderFn: (h: Html.H<typeof ProbeMessage.Type>) => View.Content<typeof ProbeMessage.Type, never>,
) =>
  HtmlServer.renderToHtml(
    Html.component({
      message: ProbeMessage,
      model: Schema.Null,
      name: "Pr12ViewProbe",
    }).make({
      init: ($) => $.set(null),
      update: { Noop: ($) => $.model },
      view: (h) => renderFn(h),
    }),
    {},
  );

const urlOfFetchInput = (input: string | URL | Request): string => {
  if (Predicate.isString(input)) {
    return input;
  }

  return input instanceof URL ? input.toString() : input.url;
};

const samplePrimaryWorkspace = () => {
  const ws = makeInitialWorkspaceSnapshot().workspaces[0];
  assert.isDefined(ws);

  return ws;
};

let activeMockFetch: typeof fetch | null = null;
let mockFetchInstalled = false;

const withMockLiveFetch = async <A>(
  handler: typeof fetch,
  fn: () => Promise<A>,
  pathname = "/",
): Promise<A> => {
  const originalFetch = globalThis.fetch;
  if (!mockFetchInstalled) {
    const delegating: typeof fetch = (input, init) =>
      activeMockFetch !== null ? activeMockFetch(input, init) : originalFetch(input, init);
    globalThis.fetch = delegating;
    mockFetchInstalled = true;
  }

  return withMockLiveBrowserAsync(async () => {
    resetRuntimeConfig();
    activeMockFetch = handler;
    try {
      return await fn();
    } finally {
      activeMockFetch = null;
      resetRuntimeConfig();
    }
  }, pathname);
};

const RpcWireRequestSchema = Schema.Struct({
  _tag: Schema.String,
  id: Schema.optional(Schema.Union([Schema.String, Schema.Finite])),
  payload: Schema.optional(Schema.Unknown),
  tag: Schema.optional(Schema.String),
});

const readRequestBodyText = async (body: RequestInit["body"]): Promise<string> => {
  if (Predicate.isString(body)) {
    return body;
  }
  if (body instanceof Uint8Array) {
    return new TextDecoder().decode(body);
  }
  if (body !== null && body !== undefined) {
    return await new Response(body).text();
  }
  return "";
};

const extractRpcRequestsFromLine = (line: string) => {
  const trimmed = line.trim();
  if (trimmed.length === 0) {
    return [];
  }
  const parsed: unknown = JSON.parse(trimmed);
  const items = Array.isArray(parsed) ? parsed : [parsed];
  return items.flatMap((item) => {
    const decoded = Schema.decodeUnknownOption(RpcWireRequestSchema)(item);
    return decoded._tag === "Some" && decoded.value._tag === "Request"
      ? [
          {
            id: decoded.value.id ?? 0,
            payload: decoded.value.payload ?? {},
            tag: decoded.value.tag ?? "",
          },
        ]
      : [];
  });
};

const parseRpcRequests = async (body: RequestInit["body"]) => {
  const rawBody = await readRequestBodyText(body);
  return rawBody.split("\n").flatMap(extractRpcRequestsFromLine);
};

describe("PR-12: multi-workspace hydration, refresh/rollback safety, draft isolation & session errors", () => {
  it.effect(
    "hydrates summary-only non-primary workspaces on session hydrate (URL + saved default), invitation accept, and post-erasure switch (D4)",
    () =>
      Effect.gen(function* () {
        const wsA = { ...samplePrimaryWorkspace(), summaryOnly: false };
        const wsB = {
          ...makeEmptyWorkspaceRecord({ id: "ws_beta", name: "Beta Studio", slug: "beta" }),
          summaryOnly: true,
        };
        const wsBFull = {
          ...wsB,
          planTier: "pro" as const,
          posts: wsA.posts.slice(0, 1),
          summaryOnly: false,
        };

        // 1. Direct URL to secondary workspace `/beta/publish` triggers HydrateWorkspaceCommand.
        const storyUrl = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: "beta" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/beta/publish")));
        storyUrl.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

        withMockLiveBrowser(() => {
          storyUrl.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: true,
              email: "maya@northstar.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Maya Chen",
              oauthProviders: null,
              sessionEpoch: storyUrl.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: false,
              userId: "user_maya",
              workspaces: [wsA, wsB],
            }),
          );
          storyUrl.loaded("persistedWorkspace", storyUrl.model.snapshot);

          assert.equal(storyUrl.model.snapshot.activeWorkspaceId, wsB.id);
          assert.equal(storyUrl.model.workspaceHydrationSeq[wsB.id], 1);

          storyUrl.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: true,
              userEmail: "maya@northstar.example",
              userId: "user_maya",
              userName: "Maya Chen",
              userTwoFactorEnabled: false,
              workspaceId: wsB.id,
              workspaceName: wsB.name,
              workspaceSlug: wsB.slug,
            }),
            {
              error: null,
              failedSections: [],
              loadedSections: ["members", "posts", "connections", "entitlements"],
              workspace: wsBFull,
            },
          );

          const activeAfter = storyUrl.model.snapshot.workspaces.find((ws) => ws.id === wsB.id);
          assert.equal(activeAfter?.planTier, "pro");
          assert.equal(activeAfter?.posts.length, 1);
          assert.isFalse(activeAfter?.summaryOnly);
        }, "/beta/publish");

        // 2. Saved default workspace preference pointing to index 1 also triggers hydration.
        const storyDefault = yield* Story.make(App, {
          route: AppRoute.Index(),
        }).pipe(Effect.provide(makeTestAppLayer("/")));
        storyDefault.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
        storyDefault.resolve(AppNavigation.OnboardingWelcome.replace(), "navigated");

        withMockLiveBrowser(() => {
          saveDefaultWorkspaceSlug("beta");
          storyDefault.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: true,
              email: "maya@northstar.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Maya Chen",
              oauthProviders: null,
              sessionEpoch: storyDefault.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: false,
              userId: "user_maya",
              workspaces: [wsA, wsB],
            }),
          );
          storyDefault.loaded("persistedWorkspace", storyDefault.model.snapshot);
          storyDefault.resolve(
            AppNavigation.Publish.replace({ params: { workspace: "beta" } }),
            "navigated",
          );
          assert.equal(storyDefault.model.workspaceHydrationSeq[wsB.id], 1);
          storyDefault.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: true,
              userEmail: "maya@northstar.example",
              userId: "user_maya",
              userName: "Maya Chen",
              userTwoFactorEnabled: false,
              workspaceId: wsB.id,
              workspaceName: wsB.name,
              workspaceSlug: wsB.slug,
            }),
            {
              error: null,
              failedSections: [],
              loadedSections: ["members", "posts", "entitlements"],
              workspace: wsBFull,
            },
          );
          assert.equal(
            storyDefault.model.snapshot.workspaces.find((ws) => ws.id === wsB.id)?.planTier,
            "pro",
          );
        }, "/");

        // 2b. Accepting an invitation navigates to the invited workspace (index 1, summary-only) and hydrates it.
        const storyInvite = yield* Story.make(App, {
          route: AppRoute.Invite({ params: { slug: "inv_beta" }, search: { workspace: wsB.id } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/invite/inv_beta?workspace=${wsB.id}`)));
        storyInvite.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

        withMockLiveBrowser(() => {
          storyInvite.send(
            AppMessage.InvitationAccepted({
              error: null,
              ok: true,
              workspaceId: wsB.id,
            }),
          );
          storyInvite.keepPending(LoadBrowserSessionCommand.make({}));
          storyInvite.resolve(
            AppNavigation.Publish.replace({ params: { workspace: wsB.id } }),
            "navigated",
          );
          storyInvite.send(
            AppMessage.ChangedRoute({
              route: AppRoute.Publish({ params: { workspace: wsB.id } }),
            }),
          );
          storyInvite.resolve(LoadBrowserSessionCommand.make({}), {
            billingEnabled: true,
            oauthProviders: null,
            runtimeConfig: null,
            session: {
              authenticated: true,
              user: {
                email: "maya@northstar.example",
                id: "user_maya",
                name: "Maya Chen",
                twoFactorEnabled: false,
              },
              workspaces: [
                { id: wsA.id, role: "owner" },
                { id: wsB.id, role: "editor" },
              ],
            },
            sessionError: null,
            sessions: [],
            workspaces: [wsA, wsB],
          });
          storyInvite.loaded("persistedWorkspace", storyInvite.model.snapshot);
          assert.equal(storyInvite.model.snapshot.activeWorkspaceId, wsB.id);
          assert.equal(storyInvite.model.workspaceHydrationSeq[wsB.id], 1);
          storyInvite.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: true,
              userEmail: "maya@northstar.example",
              userId: "user_maya",
              userName: "Maya Chen",
              userTwoFactorEnabled: false,
              workspaceId: wsB.id,
              workspaceName: wsB.name,
              workspaceSlug: wsB.slug,
            }),
            {
              error: null,
              failedSections: [],
              loadedSections: ["members", "posts", "entitlements"],
              workspace: wsBFull,
            },
          );
          assert.equal(
            storyInvite.model.snapshot.workspaces.find((ws) => ws.id === wsB.id)?.planTier,
            "pro",
          );
        }, `/invite/inv_beta?workspace=${wsB.id}`);

        // 3. Erasing active workspace A and switching to summary-only workspace B hydrates B.
        const storyErase = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
        storyErase.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

        withMockLiveBrowser(() => {
          storyErase.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: true,
              email: "maya@northstar.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Maya Chen",
              oauthProviders: null,
              sessionEpoch: storyErase.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: false,
              userId: "user_maya",
              workspaces: [wsA, wsB],
            }),
          );
          storyErase.loaded("persistedWorkspace", storyErase.model.snapshot);

          storyErase.send(
            AppMessage.WorkspaceErasedRemote({
              error: null,
              ok: true,
              workspaceId: wsA.id,
            }),
          );
          storyErase.loaded("persistedWorkspace", storyErase.model.snapshot);
          storyErase.resolve(
            AppNavigation.Publish.replace({ params: { workspace: wsB.slug } }),
            "navigated",
          );
          assert.equal(storyErase.model.snapshot.activeWorkspaceId, wsB.id);
          assert.equal(storyErase.model.workspaceHydrationSeq[wsB.id], 1);
          storyErase.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: true,
              userEmail: "maya@northstar.example",
              userId: "user_maya",
              userName: "Maya Chen",
              userTwoFactorEnabled: false,
              workspaceId: wsB.id,
              workspaceName: wsB.name,
              workspaceSlug: wsB.slug,
            }),
            {
              error: null,
              failedSections: [],
              loadedSections: ["members", "posts", "entitlements"],
              workspace: wsBFull,
            },
          );
          assert.equal(storyErase.model.snapshot.workspaces[0]?.planTier, "pro");
        }, `/${wsA.slug}/publish`);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "reuses a stable pendingPostId on failed save retries, recovers from PostAlreadyExists without duplicating, and distinguishes network errors (D5)",
    () =>
      Effect.gen(function* () {
        const wsA = samplePrimaryWorkspace();
        const s = yield* Story.make(App, {
          route: AppRoute.PublishNew({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish/new`)));
        s.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        withMockLiveBrowser(() => {
          s.send(AppMessage.ChangedComposerTitle({ value: "Launch Post" }));
          s.send(AppMessage.ChangedComposerText({ value: "Shipping the new release today." }));
          s.send(AppMessage.SavedComposerPost({ status: "scheduled" }));

          const allocatedId = s.model.composerDraft.pendingPostId;
          if (!Predicate.isString(allocatedId) || allocatedId.length === 0) {
            assert.fail("Expected allocated pendingPostId on composerDraft");
          }
          assert.isNull(s.model.composerDraft.editingPostId);

          const saveCmd = SavePostCommand.make({
            connections: [...wsA.connections],
            editingPostId: null,
            instagramFormat: s.model.composerDraft.instagramFormat,
            mediaIds: [...s.model.composerDraft.mediaIds],
            mode: "schedule",
            pendingPostId: allocatedId,
            platforms: [...s.model.composerDraft.platforms],
            scheduledAt: s.model.composerDraft.scheduledAt ?? null,
            text: s.model.composerDraft.text,
            threadFollowUp: s.model.composerDraft.threadFollowUp,
            tiktokMode: s.model.composerDraft.tiktokMode,
            timeZone: wsA.timezone,
            title: "Launch Post",
            workspaceId: wsA.id,
            xOverrideText: s.model.composerDraft.xOverrideText,
            xThreadFollowUpOverride: null,
          });

          // First attempt fails after CreatePost may have succeeded.
          s.resolve(saveCmd, {
            error:
              "Could not reach the Peal API server. Check your network connection and try again.",
            ok: false,
            status: 0,
          });
          assert.equal(s.model.composerDraft.pendingPostId, allocatedId);
          assert.isNull(s.model.composerDraft.editingPostId);

          // Second click reuses the EXACT same pendingPostId!
          s.send(AppMessage.SavedComposerPost({ status: "scheduled" }));
          assert.equal(s.model.composerDraft.pendingPostId, allocatedId);
          s.resolve(saveCmd, { data: { postId: allocatedId }, ok: true });
          s.resolve(
            AppNavigation.PublishPost.replace({
              params: { postId: allocatedId, workspace: wsA.slug },
            }),
            "navigated",
          );
          const currentWs = s.model.snapshot.workspaces[0];
          assert.isDefined(currentWs);
          s.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: true,
              userEmail: s.model.snapshot.account.email,
              userId: s.model.snapshot.account.id ?? "",
              userName: s.model.snapshot.account.name,
              userTwoFactorEnabled: s.model.snapshot.account.mfaEnabled,
              workspaceId: wsA.id,
              workspaceName: wsA.name,
              workspaceSlug: wsA.slug,
            }),
            {
              error: null,
              failedSections: [],
              loadedSections: ["posts"],
              workspace: currentWs,
            },
          );
          assert.equal(s.model.composerDraft.editingPostId, allocatedId);
          assert.isNull(s.model.composerDraft.pendingPostId);
        }, `/${wsA.slug}/publish/new`);

        // Wire-level verification: CreatePost returning PostAlreadyExists falls back to UpdatePost + SchedulePost.
        const connections: readonly SampleConnection[] = [
          {
            expiresInDays: 30,
            handle: "@team",
            health: "connected",
            id: "sa_li_1",
            name: "LinkedIn",
            platform: "linkedin",
            xAnalyticsOptIn: false,
          },
        ];

        const rpcTags: string[] = [];
        const rpcPostIds: string[] = [];
        const retryResult = yield* Effect.promise(() =>
          withMockLiveFetch(
            async (_input, init) => {
              const requests = await parseRpcRequests(init?.body);
              const responses = requests.map((req) => {
                rpcTags.push(req.tag);
                const payloadStr = JSON.stringify(req.payload);
                const match = /"postId":"([^"]+)"/u.exec(payloadStr);
                if (match?.[1] !== undefined) {
                  rpcPostIds.push(match[1]);
                }

                if (req.tag.includes("CreatePost")) {
                  return JSON.stringify({
                    _tag: "Exit",
                    exit: {
                      _tag: "Failure",
                      cause: [
                        {
                          _tag: "Fail",
                          error: { _tag: "PostAlreadyExists" },
                        },
                      ],
                    },
                    requestId: req.id,
                  });
                }

                return JSON.stringify({
                  _tag: "Exit",
                  exit: {
                    _tag: "Success",
                    value: {
                      commandId: "cmd_ok",
                      commits: [{ stream: "post", version: 2 }],
                      reply: req.tag.includes("UpdatePost") ? { revision: 1 } : null,
                      stream: "post",
                      version: 2,
                    },
                  },
                  requestId: req.id,
                });
              });

              return new Response(`${responses.join("\n")}\n`, {
                headers: { "content-type": "application/ndjson" },
                status: 200,
              });
            },
            () =>
              savePostRpc({
                connections,
                editingPostId: null,
                instagramFormat: "feed",
                mediaIds: [],
                mode: "schedule",
                nowMs: Date.UTC(2026, 11, 20, 12, 0, 0),
                pendingPostId: "post_stable_retry_1",
                platforms: ["linkedin"],
                scheduledAt: "2026-12-25T15:00:00Z",
                text: "Retried post copy",
                threadFollowUp: "",
                tiktokMode: "directPost",
                timeZone: "UTC",
                workspaceId: "ws_northstar",
                xOverrideText: "",
                xThreadFollowUpOverride: null,
              }),
          ),
        );

        assert.isTrue(retryResult.ok);
        if (retryResult.ok) {
          assert.equal(retryResult.data.postId, "post_stable_retry_1");
        }
        assert.isTrue(rpcTags.some((t) => t.includes("CreatePost")));
        assert.isTrue(rpcTags.some((t) => t.includes("UpdatePost")));
        assert.isTrue(rpcTags.some((t) => t.includes("SchedulePost")));
        assert.deepStrictEqual(Array.from(new Set(rpcPostIds)), ["post_stable_retry_1"]);

        // Wire-level verification: network error is NOT reported as "Action was rejected by the server."
        const netResult = yield* Effect.promise(() =>
          withMockLiveFetch(
            () => Promise.reject(new TypeError("Failed to fetch")),
            () =>
              savePostRpc({
                connections,
                editingPostId: null,
                instagramFormat: "feed",
                mediaIds: [],
                mode: "draft",
                pendingPostId: "post_net_fail_1",
                platforms: ["linkedin"],
                scheduledAt: null,
                text: "Offline draft",
                threadFollowUp: "",
                tiktokMode: "directPost",
                timeZone: "UTC",
                workspaceId: "ws_northstar",
                xOverrideText: "",
                xThreadFollowUpOverride: null,
              }),
          ),
        );

        assert.isFalse(netResult.ok);
        if (!netResult.ok) {
          assert.equal(netResult.status, 0);
          assert.notInclude(netResult.error, "rejected by the server");
          assert.include(netResult.error.toLowerCase(), "network");
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "preserves existing workspace data and shows an error toast when workspace refresh fails or partially fails (D7)",
    () =>
      Effect.gen(function* () {
        const wsA = samplePrimaryWorkspace();
        const s = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
        s.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        // 1. Live hydrateLiveWorkspaceDetailed captures failure cleanly when network is down.
        const liveFail = yield* Effect.promise(() =>
          withMockLiveFetch(
            () => Promise.reject(new TypeError("Network unreachable")),
            () =>
              hydrateLiveWorkspaceDetailed(
                wsA.id,
                makeEmptyWorkspaceRecord({ id: wsA.id, name: wsA.name, slug: wsA.slug }),
                {
                  email: "maya@northstar.example",
                  id: "user_maya",
                  name: "Maya Chen",
                  twoFactorEnabled: false,
                },
              ),
          ),
        );
        assert.deepStrictEqual(liveFail.loadedSections, []);
        assert.isAbove(liveFail.failedSections.length, 0);
        assert.isNotNull(liveFail.error);

        // 2. Dispatching failed WorkspaceHydratedRemote does NOT wipe posts, connections, members, or plan.
        const initialWs = s.model.snapshot.workspaces[0];
        assert.isDefined(initialWs);
        const initialPostsCount = initialWs.posts.length;
        const initialConnsCount = initialWs.connections.length;
        const initialPlan = initialWs.planTier;

        s.send(
          AppMessage.WorkspaceHydratedRemote({
            error: liveFail.error,
            failedSections: [...liveFail.failedSections],
            hydrationSeq: 0,
            loadedSections: [],
            syncDrafts: true,
            workspace: liveFail.workspace,
          }),
        );

        const afterFailedRefresh = s.model.snapshot.workspaces[0];
        assert.isDefined(afterFailedRefresh);
        assert.equal(afterFailedRefresh.posts.length, initialPostsCount);
        assert.equal(afterFailedRefresh.connections.length, initialConnsCount);
        assert.equal(afterFailedRefresh.planTier, initialPlan);
        assert.isTrue(
          s.model.toasts.some(
            (toast) => toast.tone === "danger" && toast.title === "Could not refresh workspace",
          ),
        );

        // 3. Partial hydration updates only loaded sections (members) while preserving unloaded sections (posts).
        s.send(
          AppMessage.WorkspaceHydratedRemote({
            error: "Posts view failed",
            failedSections: ["posts"],
            hydrationSeq: 0,
            loadedSections: ["members"],
            syncDrafts: false,
            workspace: {
              ...makeEmptyWorkspaceRecord({
                id: wsA.id,
                name: "Updated Team Name",
                slug: wsA.slug,
              }),
              members: wsA.members.slice(0, 1),
            },
          }),
        );
        const afterPartial = s.model.snapshot.workspaces[0];
        assert.isDefined(afterPartial);
        assert.equal(afterPartial.name, "Updated Team Name");
        assert.equal(afterPartial.members.length, 1);
        assert.equal(afterPartial.posts.length, initialPostsCount);
        assert.equal(afterPartial.connections.length, initialConnsCount);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "rolls back failed optimistic workspace mutations via hydration and rolls back failed public review decisions (D8)",
    () =>
      Effect.gen(function* () {
        const wsA = samplePrimaryWorkspace();
        const s = yield* Story.make(App, {
          route: AppRoute.SettingsMembers({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/settings/members`)));
        s.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        withMockLiveBrowser(() => {
          const memberToRemove = wsA.members[1];
          assert.isDefined(memberToRemove);
          s.send(AppMessage.RemovedMember({ memberId: memberToRemove.id }));
          assert.equal(s.model.snapshot.workspaces[0]?.members.length, wsA.members.length - 1);

          // Server rejects with Forbidden -> RemoteActionCompleted triggers workspace reload!
          s.resolve(
            RemoveMemberCommand.make({
              userId: memberToRemove.id,
              workspaceId: wsA.id,
            }),
            { error: "Forbidden", ok: false, status: 403 },
          );
          assert.equal(s.model.workspaceHydrationSeq[wsA.id], 1);

          s.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: true,
              userEmail: s.model.snapshot.account.email,
              userId: s.model.snapshot.account.id ?? "",
              userName: s.model.snapshot.account.name,
              userTwoFactorEnabled: s.model.snapshot.account.mfaEnabled,
              workspaceId: wsA.id,
              workspaceName: wsA.name,
              workspaceSlug: wsA.slug,
            }),
            {
              error: null,
              failedSections: [],
              loadedSections: ["members"],
              workspace: wsA,
            },
          );

          // Member is restored after rollback hydration!
          assert.equal(s.model.snapshot.workspaces[0]?.members.length, wsA.members.length);
        }, `/${wsA.slug}/settings/members`);

        // Public review decision rollback on server error:
        const reviewStory = yield* Story.make(App, {
          route: AppRoute.Review({ params: { token: "tok_review_rollback" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/review/tok_review_rollback")));
        reviewStory.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

        withMockLiveBrowser(() => {
          reviewStory.send(
            AppMessage.PublicReviewLoaded({
              error: null,
              ok: true,
              posts: [
                {
                  contentDigest: "digest_rev_1",
                  id: "post_rev_1",
                  platforms: ["linkedin"],
                  scheduledAtLabel: "Mon · 10:00",
                  text: "Client approval post",
                  title: "Client approval post",
                },
              ],
              reviewBatchId: "rb_1",
              title: "Q4 Review",
              token: "tok_review_rollback",
            }),
          );
          reviewStory.send(AppMessage.ChangedReviewerName({ name: "Jordan Client" }));
          reviewStory.send(
            AppMessage.RecordedReviewDecision({ decision: "approved", postId: "post_rev_1" }),
          );
          assert.equal(reviewStory.model.publicReview?.decisions.length, 1);
          assert.equal(reviewStory.model.publicReview?.decisions[0]?.decision, "approved");

          // Server rejects the decision -> optimistic "approved" entry is rolled back!
          reviewStory.resolve(
            SubmitPublicReviewDecisionCommand.make({
              comment: null,
              contentDigest: "digest_rev_1",
              decision: "approved",
              postId: "post_rev_1",
              reviewerName: "Jordan Client",
              token: "tok_review_rollback",
            }),
            { error: "Review batch expired", ok: false, status: 410 },
          );
          assert.equal(reviewStory.model.publicReview?.decisions.length, 0);
          assert.isTrue(
            reviewStory.model.toasts.some(
              (toast) => toast.tone === "danger" && toast.description === "Review batch expired",
            ),
          );
        }, "/review/tok_review_rollback");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "resets composer draft on ClosedComposer, PressedEscape, and SelectedWorkspace so drafts never leak across posts or workspaces (D13)",
    () =>
      Effect.gen(function* () {
        const wsA = samplePrimaryWorkspace();
        const wsB = makeEmptyWorkspaceRecord({ id: "ws_beta", name: "Beta", slug: "beta" });

        const s = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
        s.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        s.send(
          AppMessage.BrowserSessionHydrated({
            authenticated: true,
            billingEnabled: true,
            email: "maya@northstar.example",
            githubEnabled: false,
            googleEnabled: false,
            name: "Maya Chen",
            oauthProviders: null,
            sessionEpoch: s.model.sessionEpoch,
            sessions: [],
            twoFactorEnabled: false,
            userId: "user_maya",
            workspaces: [wsA, wsB],
          }),
        );

        // Open existing post A -> close composer -> draft must be completely reset.
        const postA = wsA.posts[0];
        assert.isDefined(postA);
        s.send(AppMessage.OpenedPostInComposer({ postId: postA.id }));
        s.resolve(
          AppNavigation.PublishPost.push({ params: { postId: postA.id, workspace: wsA.slug } }),
          "navigated",
        );
        assert.equal(s.model.composerDraft.editingPostId, postA.id);

        s.send(AppMessage.ClosedComposer());
        s.resolve(
          AppNavigation.Publish.push({
            params: { workspace: wsA.slug },
            search: { view: s.model.publishViewMode },
          }),
          "navigated",
        );
        assert.isNull(s.model.composerDraft.editingPostId);
        assert.equal(s.model.composerDraft.text, "");

        // Open post A again -> switch to workspace B -> attach media B must NOT hold post A's ID or text.
        s.send(AppMessage.OpenedPostInComposer({ postId: postA.id }));
        s.resolve(
          AppNavigation.PublishPost.push({ params: { postId: postA.id, workspace: wsA.slug } }),
          "navigated",
        );
        assert.equal(s.model.composerDraft.editingPostId, postA.id);

        s.send(AppMessage.SelectedWorkspace({ workspaceId: wsB.id }));
        s.loaded("persistedWorkspace", s.model.snapshot);
        s.resolve(
          AppNavigation.Publish.push({
            params: { workspace: wsB.slug },
            search: { view: s.model.publishViewMode },
          }),
          "navigated",
        );
        assert.isNull(s.model.composerDraft.editingPostId);
        assert.equal(s.model.composerDraft.text, "");

        s.send(AppMessage.AttachedMediaToComposer({ assetId: "med_beta_1" }));
        s.resolve(AppNavigation.PublishNew.push({ params: { workspace: wsB.slug } }), "navigated");
        assert.isNull(s.model.composerDraft.editingPostId);
        assert.equal(s.model.composerDraft.text, "");
        assert.deepStrictEqual(s.model.composerDraft.mediaIds, ["med_beta_1"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "hides non-persisted live settings controls (slug, upload image, email notifications) and corrects MFA copy while keeping demo mode intact (D14 / a7 D10)",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const ws = snapshot.workspaces[0];
        assert.isDefined(ws);
        const account = snapshot.account;

        // 1. Live mode WorkspaceGeneralSettingsView hides slug input & upload image; demo mode keeps them.
        const wsLiveHtml = (yield* renderViewHtml((h) =>
          WorkspaceGeneralSettingsView(h, {
            copiedFieldId: null,
            erasureCompleted: false,
            isLiveMode: true,
            logoColorDraft: ws.logoColor,
            logoMenuOpen: true,
            nameDraft: ws.name,
            onChangeLogoColorDraft: () => ProbeMessage.Noop(),
            onChangeNameDraft: () => ProbeMessage.Noop(),
            onChangeSlugDraft: () => ProbeMessage.Noop(),
            onChangeTimezoneDraft: () => ProbeMessage.Noop(),
            onCloseLogoMenu: ProbeMessage.Noop(),
            onCopyWorkspaceId: ProbeMessage.Noop(),
            onOpenDeleteWorkspaceModal: ProbeMessage.Noop(),
            onSaveWorkspaceIdentity: ProbeMessage.Noop(),
            onSaveWorkspaceTimezone: ProbeMessage.Noop(),
            onSelectLogoFile: () => ProbeMessage.Noop(),
            onToggleLogoMenu: ProbeMessage.Noop(),
            slugDraft: ws.slug,
            timezoneDraft: ws.timezone,
            workspace: ws,
          }),
        )).html;

        assert.notInclude(wsLiveHtml, "ws-general-slug");
        assert.notInclude(wsLiveHtml, "Upload image");
        assert.include(wsLiveHtml, "ws-general-name");

        const wsDemoHtml = (yield* renderViewHtml((h) =>
          WorkspaceGeneralSettingsView(h, {
            copiedFieldId: null,
            erasureCompleted: false,
            isLiveMode: false,
            logoColorDraft: ws.logoColor,
            logoMenuOpen: true,
            nameDraft: ws.name,
            onChangeLogoColorDraft: () => ProbeMessage.Noop(),
            onChangeNameDraft: () => ProbeMessage.Noop(),
            onChangeSlugDraft: () => ProbeMessage.Noop(),
            onChangeTimezoneDraft: () => ProbeMessage.Noop(),
            onCloseLogoMenu: ProbeMessage.Noop(),
            onCopyWorkspaceId: ProbeMessage.Noop(),
            onOpenDeleteWorkspaceModal: ProbeMessage.Noop(),
            onSaveWorkspaceIdentity: ProbeMessage.Noop(),
            onSaveWorkspaceTimezone: ProbeMessage.Noop(),
            onSelectLogoFile: () => ProbeMessage.Noop(),
            onToggleLogoMenu: ProbeMessage.Noop(),
            slugDraft: ws.slug,
            timezoneDraft: ws.timezone,
            workspace: ws,
          }),
        )).html;
        assert.include(wsDemoHtml, "ws-general-slug");
        assert.include(wsDemoHtml, "Upload image");

        // 2. Live mode AccountGeneralSettingsView hides Upload image; AccountNotificationsSettingsView hides fake switches.
        const acctLiveHtml = (yield* renderViewHtml((h) =>
          AccountGeneralSettingsView(h, {
            account,
            accountDeleted: false,
            avatarDraft: account.avatarInitials,
            avatarMenuOpen: true,
            copiedFieldId: null,
            defaultWorkspaceDraft: account.defaultWorkspaceSlug,
            emailDraft: account.email,
            isLiveMode: true,
            nameDraft: account.name,
            onChangeAvatarDraft: () => ProbeMessage.Noop(),
            onChangeDefaultWorkspaceDraft: () => ProbeMessage.Noop(),
            onChangeEmailDraft: () => ProbeMessage.Noop(),
            onChangeNameDraft: () => ProbeMessage.Noop(),
            onCloseAvatarMenu: ProbeMessage.Noop(),
            onCopyUserId: ProbeMessage.Noop(),
            onOpenDeleteAccountModal: ProbeMessage.Noop(),
            onSaveAccountDefaultWorkspace: ProbeMessage.Noop(),
            onSaveAccountIdentity: ProbeMessage.Noop(),
            onSelectAvatarFile: () => ProbeMessage.Noop(),
            onToggleAvatarMenu: ProbeMessage.Noop(),
            workspaces: snapshot.workspaces,
          }),
        )).html;
        assert.notInclude(acctLiveHtml, "Upload image");

        const notifLiveHtml = (yield* renderViewHtml((h) =>
          AccountNotificationsSettingsView(h, {
            isLiveMode: true,
            notifications: account.notifications,
            onToggleNotification: () => ProbeMessage.Noop(),
          }),
        )).html;
        assert.notInclude(notifLiveHtml, 'role="switch"');

        // 3. AccountSecuritySettingsView MFA copy accurately states sign-in only.
        const mfaHtml = (yield* renderViewHtml((h) =>
          AccountSecuritySettingsView(h, {
            account,
            isLiveMode: true,
            onRegenerateRecoveryCodes: ProbeMessage.Noop(),
            onRevokeAllOtherSessions: ProbeMessage.Noop(),
            onRevokeSession: () => ProbeMessage.Noop(),
            onToggleMfa: () => ProbeMessage.Noop(),
            onToggleOAuthProvider: () => ProbeMessage.Noop(),
          }),
        )).html;
        assert.notInclude(mfaHtml, "high-spend ad proposals");
        assert.notInclude(mfaHtml, "rotating keys");
        assert.include(mfaHtml, "signing in to your Peal account");

        // 4. Live handlers ignore non-persisted slug, notification toggles, and image filename selection.
        const s = yield* Story.make(App, {
          route: AppRoute.SettingsGeneral({ params: { workspace: ws.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${ws.slug}/settings`)));
        s.loaded("persistedWorkspace", snapshot);

        withMockLiveBrowser(() => {
          const toastsBefore = s.model.toasts.length;
          s.send(AppMessage.ChangedWorkspaceSlugDraft({ slug: "changed-slug" }));
          s.send(AppMessage.SavedWorkspaceIdentity());
          assert.equal(s.model.snapshot.workspaces[0]?.slug, ws.slug);
          assert.equal(s.model.toasts.length, toastsBefore);

          s.send(
            AppMessage.SelectedIdentityMediaFile({ filename: "logo.png", scope: "workspace" }),
          );
          assert.equal(s.model.toasts.length, toastsBefore);

          const prevWeekly = s.model.snapshot.account.notifications.weeklyDigest;
          s.send(
            AppMessage.ToggledAccountNotification({ enabled: !prevWeekly, key: "weeklyDigest" }),
          );
          assert.equal(s.model.snapshot.account.notifications.weeklyDigest, prevWeekly);
          assert.equal(s.model.toasts.length, toastsBefore);
        }, `/${ws.slug}/settings`);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "handles sign-out failures without dropping session and distinguishes /api/session 5xx/network errors from 401 unauthenticated (D15)",
    () =>
      Effect.gen(function* () {
        // 1. fetchBrowserSessionResultRemote & hydrateAuthenticatedBundle distinguish 500 vs 401.
        const err500 = yield* Effect.promise(() =>
          withMockLiveFetch(
            (input) => {
              const url = urlOfFetchInput(input);
              if (url.includes("/api/config")) {
                return Promise.resolve(
                  new Response(
                    JSON.stringify({
                      apiUrl: "https://app.peal.example",
                      appUrl: "https://app.peal.example",
                      billingEnabled: true,
                      posthogHost: "",
                      posthogProxyPath: "/ph",
                      posthogPublicKey: null,
                      providers: { github: false, google: false, saml: false },
                    }),
                    { headers: { "content-type": "application/json" }, status: 200 },
                  ),
                );
              }
              if (url.includes("/api/session")) {
                return Promise.resolve(
                  new Response(JSON.stringify({ error: "Database temporarily unavailable" }), {
                    headers: { "content-type": "application/json" },
                    status: 503,
                  }),
                );
              }

              return Promise.resolve(new Response("Not found", { status: 404 }));
            },
            async () => {
              const raw = await fetchBrowserSessionResultRemote();
              const bundle = await hydrateAuthenticatedBundle();

              return { bundle, raw };
            },
          ),
        );

        assert.isFalse(err500.raw.ok);
        if (!err500.raw.ok) {
          assert.equal(err500.raw.status, 503);
        }
        assert.isNull(err500.bundle.session);
        assert.equal(err500.bundle.sessionError, "Database temporarily unavailable");

        const unauth401 = yield* Effect.promise(() =>
          withMockLiveFetch(
            (input) => {
              const url = urlOfFetchInput(input);
              if (url.includes("/api/session")) {
                return Promise.resolve(new Response("Unauthorized", { status: 401 }));
              }

              return Promise.resolve(new Response("Not found", { status: 404 }));
            },
            () => hydrateAuthenticatedBundle(),
          ),
        );
        assert.isNull(unauth401.sessionError);
        assert.isFalse(unauth401.session?.authenticated);

        // 2. Live UI shows retryable error screen on sessionError instead of redirecting to /login.
        yield* Effect.acquireUseRelease(
          Effect.sync(() => {
            const origWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
            const mockLocation = {
              assign: () => undefined,
              href: "https://app.peal.example/northstar/publish",
              origin: "https://app.peal.example",
              pathname: "/northstar/publish",
              protocol: "https:",
              search: "",
            };
            Object.defineProperty(globalThis, "window", {
              configurable: true,
              value: {
                localStorage: makeMemoryStorage(new Map()),
                location: mockLocation,
                sessionStorage: makeMemoryStorage(new Map()),
              },
              writable: true,
            });

            return origWindow;
          }),
          () =>
            Effect.gen(function* () {
              const scene = yield* HtmlScene.make(App, {
                route: AppRoute.Publish({ params: { workspace: "northstar" } }),
              }).pipe(Effect.provide(makeTestAppLayer("/northstar/publish")));

              scene.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
              scene.resolve(LoadBrowserSessionCommand.make({}), {
                billingEnabled: true,
                oauthProviders: null,
                runtimeConfig: null,
                session: null,
                sessionError: "Database temporarily unavailable",
                sessions: [],
                workspaces: [],
              });

              scene.expect(Locator.text("Unable to verify your session")).toExist();
              scene.expect(Locator.text("Database temporarily unavailable")).toExist();
              scene.expect(HtmlLocator.role("button", { name: "Retry" })).toExist();

              scene.click(HtmlLocator.role("button", { name: "Retry" }));
              scene.resolve(LoadBrowserSessionCommand.make({}), {
                billingEnabled: true,
                oauthProviders: null,
                runtimeConfig: null,
                session: {
                  authenticated: true,
                  user: {
                    email: "maya@northstar.example",
                    id: "user_maya",
                    name: "Maya Chen",
                    twoFactorEnabled: false,
                  },
                  workspaces: [{ id: "ws_northstar", role: "owner" }],
                },
                sessionError: null,
                sessions: [],
                workspaces: [samplePrimaryWorkspace()],
              });
              scene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
              scene.expect(Locator.text("Unable to verify your session")).toBeAbsent();
            }),
          (origWindow) =>
            Effect.sync(() => {
              if (origWindow !== undefined) {
                Object.defineProperty(globalThis, "window", origWindow);
              } else {
                Object.defineProperty(globalThis, "window", {
                  configurable: true,
                  value: undefined,
                  writable: true,
                });
              }
            }),
        );

        // 3. Failed sign-out in live mode keeps session active and shows danger toast.
        const wsA = samplePrimaryWorkspace();
        const s = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: wsA.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/publish`)));
        s.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());

        withMockLiveBrowser(() => {
          s.send(AppMessage.SignedOut());
          // Session is NOT cleared yet while sign-out request is in flight.
          assert.equal(s.model.authStatus, "authenticated");
          assert.equal(s.model.snapshot.activeWorkspaceId, wsA.id);

          s.resolve(SignOutSessionCommand.make(), {
            error: "Service unavailable",
            ok: false,
            status: 503,
          });
          // Failed sign-out keeps session active and displays error toast!
          assert.equal(s.model.authStatus, "authenticated");
          assert.equal(s.model.snapshot.activeWorkspaceId, wsA.id);
          assert.isTrue(
            s.model.toasts.some(
              (toast) => toast.tone === "danger" && toast.title === "Could not sign out",
            ),
          );

          // Retrying sign-out and succeeding clears session and navigates to /login.
          s.send(AppMessage.SignedOut());
          s.resolve(SignOutSessionCommand.make(), { data: {}, ok: true });
          s.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
          s.resolve(AppNavigation.Login.replace(), "navigated");
          assert.equal(s.model.authStatus, "unauthenticated");
          assert.equal(s.model.snapshot.activeWorkspaceId, "");
        }, `/${wsA.slug}/publish`);

        // 4. signOutRemote preserves auth cookie active flag when sign-out fails with 500.
        const signOutFail = yield* Effect.promise(() =>
          withMockLiveFetch(
            () => Promise.resolve(new Response("Error", { status: 500 })),
            () => signOutRemote(),
          ),
        );
        assert.isFalse(signOutFail.ok);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fixes stuck liveVerified: false, renders Retry button on failed cards with null failureReason, and preserves saved default workspace preference (D16 / a7 D8)",
    () =>
      Effect.gen(function* () {
        // 1. liveVerified flips from false -> true once published in both mergeHydratedWorkspace and mapDomainPostsViewToSamplePosts.
        const base = samplePrimaryWorkspace();
        const samplePost0 = base.posts[0];
        assert.isDefined(samplePost0);
        const scheduledPost: SamplePost = {
          ...samplePost0,
          liveVerified: false,
          status: "scheduled",
        };
        const merged = mergeHydratedWorkspace(
          "user_d16",
          { ...base, posts: [scheduledPost] },
          { ...base, posts: [{ ...scheduledPost, liveVerified: true, status: "published" }] },
        );
        assert.isTrue(merged.posts[0]?.liveVerified);

        const mapped = mapDomainPostsViewToSamplePosts(
          {
            [scheduledPost.id]: {
              previewText: scheduledPost.text,
              scheduledAt: null,
              status: "published",
              targets: [],
            },
          },
          [scheduledPost],
          "UTC",
        );
        assert.isTrue(mapped[0]?.liveVerified);

        // 2. Default cards view renders Retry button for failed post even when failureReason is null!
        const failedLivePost: SamplePost = {
          ...samplePost0,
          failureReason: null,
          id: "post_failed_live",
          status: "failed",
          title: "Live Failed Post",
        };

        const cardsHtml = (yield* renderViewHtml((h) =>
          PublishView(h, {
            activeFilterCategory: null,
            calendarRange: "week",
            composer: {
              connections: base.connections,
              draft: makeDefaultComposerDraft(base.connections, base.timezone),
              mediaAssets: base.mediaAssets,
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
              timeZone: base.timezone,
              xLinkPostsBlockedOnCloud: true,
            },
            composerOpen: false,
            density: "cards",
            displayProps: ["preview", "platforms", "schedule", "verification"],
            filterQuery: "",
            onBackFilterCategory: ProbeMessage.Noop(),
            onBoostPost: () => ProbeMessage.Noop(),
            onChangeDensity: () => ProbeMessage.Noop(),
            onChangeFilterQuery: () => ProbeMessage.Noop(),
            onChangePlatformFilter: () => ProbeMessage.Noop(),
            onChangeSearchQuery: () => ProbeMessage.Noop(),
            onChangeSort: () => ProbeMessage.Noop(),
            onChangeStatusFilter: () => ProbeMessage.Noop(),
            onClearFilters: ProbeMessage.Noop(),
            onCloseComposer: ProbeMessage.Noop(),
            onCloseMenus: ProbeMessage.Noop(),
            onCreateForDate: () => ProbeMessage.Noop(),
            onCreatePost: ProbeMessage.Noop(),
            onDeletePost: () => ProbeMessage.Noop(),
            onDuplicatePost: () => ProbeMessage.Noop(),
            onOpenFilterCategory: () => ProbeMessage.Noop(),
            onOpenPost: () => ProbeMessage.Noop(),
            onResetDisplay: ProbeMessage.Noop(),
            onRetryFailedPost: () => ProbeMessage.Noop(),
            onSelectCalendarRange: () => ProbeMessage.Noop(),
            onSelectViewMode: () => ProbeMessage.Noop(),
            onToggleDisplayProp: () => ProbeMessage.Noop(),
            onToggleFilterBarMenu: () => ProbeMessage.Noop(),
            onToggleRowMenu: () => ProbeMessage.Noop(),
            onToggleShowPublished: () => ProbeMessage.Noop(),
            openFilterBarMenu: null,
            openRowMenuId: null,
            platformFilter: "all",
            posts: [failedLivePost],
            searchQuery: "",
            showPublished: true,
            sort: "soonest",
            statusFilter: "all",
            timezone: base.timezone,
            viewMode: "list",
          }),
        )).html;

        assert.include(cardsHtml, "Live Failed Post");
        assert.include(cardsHtml, "Retry");
        assert.include(cardsHtml, "Draft saved");

        // 3. Visiting another workspace URL on session load does NOT overwrite saved defaultWorkspaceSlug.
        const wsA = { ...base, slug: "alpha", summaryOnly: false };
        const wsB = {
          ...makeEmptyWorkspaceRecord({ id: "ws_beta", name: "Beta", slug: "beta" }),
          summaryOnly: false,
        };
        const story = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: "alpha" } }),
        }).pipe(Effect.provide(makeTestAppLayer("/alpha/publish")));
        story.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

        withMockLiveBrowser(() => {
          saveDefaultWorkspaceSlug("beta");
          story.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: true,
              email: "maya@northstar.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Maya Chen",
              oauthProviders: null,
              sessionEpoch: story.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: false,
              userId: "user_maya",
              workspaces: [wsA, wsB],
            }),
          );

          assert.equal(story.model.snapshot.activeWorkspaceId, wsA.id);
          assert.equal(story.model.snapshot.account.defaultWorkspaceSlug, "beta");
          assert.equal(story.model.acctDefaultWorkspaceDraft, "beta");
          expect(readDefaultWorkspaceSlug(undefined, "")).toBe("beta");
        }, "/alpha/publish");
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the BYO X app state when only GET byo-app answers 503", () =>
    Effect.gen(function* () {
      const wsA = samplePrimaryWorkspace();
      const s = yield* Story.make(App, {
        route: AppRoute.SettingsBilling({ params: { workspace: wsA.slug } }),
      }).pipe(Effect.provide(makeTestAppLayer(`/${wsA.slug}/settings/billing`)));
      s.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
      s.send(
        AppMessage.ByoXAppUpdatedRemote({
          clientId: "x_client_kept",
          configured: true,
          connectionsOnOtherClient: 2,
          error: null,
          ok: true,
          workspaceId: wsA.id,
        }),
      );
      const toastCount = s.model.toasts.length;

      let byoXCalls = 0;
      const mockFetch = Object.assign(
        async (input: string | URL | Request, init?: RequestInit) => {
          const url = input instanceof Request ? input.url : String(input);
          if (url.includes("/byo-app")) {
            byoXCalls += 1;

            return Response.json(
              { error: "Could not load the X app settings. Try again in a moment." },
              { status: 503 },
            );
          }
          if (!url.includes("/rpc")) {
            return Response.json({}, { status: 404 });
          }
          const requests = await parseRpcRequests(init?.body);

          return new Response(
            requests
              .map(
                (req) =>
                  `${JSON.stringify({ _tag: "Exit", exit: { _tag: "Success", value: null }, requestId: req.id })}\n`,
              )
              .join(""),
            { headers: { "content-type": "application/ndjson" }, status: 200 },
          );
        },
        { preconnect: () => undefined },
      );

      // Workspace hydration itself no longer calls GET /byo-app.
      const hydrated = yield* Effect.promise(() =>
        withMockLiveFetch(mockFetch, () =>
          hydrateLiveWorkspaceDetailed(
            wsA.id,
            makeEmptyWorkspaceRecord({ id: wsA.id, name: wsA.name, slug: wsA.slug }),
            {
              email: "maya@northstar.example",
              id: "user_maya",
              name: "Maya Chen",
              twoFactorEnabled: false,
            },
          ),
        ),
      );
      assert.isNull(hydrated.error);
      assert.equal(byoXCalls, 0);
      assert.include(hydrated.loadedSections, "members");

      s.send(
        AppMessage.WorkspaceHydratedRemote({
          error: hydrated.error,
          failedSections: [...hydrated.failedSections],
          hydrationSeq: s.model.workspaceHydrationSeq[wsA.id] ?? 0,
          loadedSections: ["members", "entitlements"],
          syncDrafts: false,
          workspace: hydrated.workspace,
        }),
      );

      // Lazy SettingsBilling loader answers 503 -> getByoXAppRemote returns null -> state stays intact.
      const byoXState = yield* Effect.promise(() =>
        withMockLiveFetch(mockFetch, () => getByoXAppRemote(wsA.id)),
      );
      assert.equal(byoXCalls, 1);
      assert.isNull(byoXState);

      s.send(AppMessage.ByoXAppLoadedRemote({ state: byoXState, workspaceId: wsA.id }));

      const after = s.model.snapshot.workspaces[0];
      assert.equal(after?.byoXAppClientId, "x_client_kept");
      assert.isTrue(after?.byoXAppConfigured);
      assert.equal(after?.byoXConnectionsOnOtherClient, 2);
      assert.equal(s.model.toasts.length, toastCount);
    }).pipe(Effect.scoped),
  );
});
