import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Router } from "effect/ui";
import { Story } from "effect/ui/testing";
import { hydrateLiveWorkspaceDetailed } from "../src/api/DomainRpcClient.ts";
import { resetRuntimeConfig } from "../src/api/PealBackendClient.ts";
import { App, AppMessage } from "../src/App.ts";
import { hydrateAuthenticatedBundle, HydrateWorkspaceCommand } from "../src/app/AppCommands.ts";
import { activeWorkspaceOf, AppNavigation } from "../src/app/AppHelpers.ts";
import { byoXAppSubscriptions } from "../src/app/handlers/connections.ts";
import { makeAppPersistenceLayer } from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import {
  currentUserRoleOf,
  makeEmptyWorkspaceRecord,
  makeEmptyWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";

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

const withMockLiveBrowserSync = <A>(fn: () => A, pathname = "/"): A => {
  const localStorage = makeMemoryStorage(new Map<string, string>());
  const sessionStorage = makeMemoryStorage(new Map<string, string>());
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
    value: { localStorage, location: mockLocation, sessionStorage },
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
    return fn();
  } finally {
    const restore = (
      key: "window" | "localStorage" | "sessionStorage",
      desc?: PropertyDescriptor,
    ) => {
      if (desc !== undefined) {
        Object.defineProperty(globalThis, key, desc);
      } else {
        Object.defineProperty(globalThis, key, {
          configurable: true,
          value: undefined,
          writable: true,
        });
      }
    };
    restore("window", origWindow);
    restore("localStorage", origLocal);
    restore("sessionStorage", origSession);
  }
};

const withMockLiveBrowserAsync = async <A>(fn: () => Promise<A>, pathname = "/"): Promise<A> => {
  const localStorage = makeMemoryStorage(new Map<string, string>());
  const sessionStorage = makeMemoryStorage(new Map<string, string>());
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
    value: { localStorage, location: mockLocation, sessionStorage },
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
    return await fn();
  } finally {
    const restore = (
      key: "window" | "location" | "localStorage" | "sessionStorage",
      desc?: PropertyDescriptor,
    ) => {
      if (desc !== undefined) {
        Object.defineProperty(globalThis, key, desc);
      } else {
        Object.defineProperty(globalThis, key, {
          configurable: true,
          value: undefined,
          writable: true,
        });
      }
    };
    restore("window", origWindow);
    restore("location", origLocation);
    restore("localStorage", origLocal);
    restore("sessionStorage", origSession);
  }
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

const parseRpcRequests = async (body: RequestInit["body"]) => {
  const rawBody = await readRequestBodyText(body);
  return rawBody.split("\n").flatMap((line) => {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      return [];
    }
    const parsed: unknown = JSON.parse(trimmed);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    return items.flatMap((item) => {
      const decoded = Schema.decodeUnknownOption(RpcWireRequestSchema)(item);
      return decoded._tag === "Some" && decoded.value._tag === "Request"
        ? [{ id: decoded.value.id ?? 0, tag: decoded.value.tag ?? "" }]
        : [];
    });
  });
};

const makeTestAppLayer = (initialPath: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: initialPath }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer("usr_test", "ws_alpha"),
  );

const mockRpcValue = (tag: string, role: "owner" | "editor" | "approver") => {
  if (tag.includes("WorkspaceEntitlements")) {
    return {
      billingEnabled: true,
      byoXAppConfigured: true,
      cancelAtPeriodEnd: false,
      closed: false,
      extraSocialAccountUsdCents: 0,
      hasPaymentMethod: true,
      includedSocialAccounts: 5,
      maxSocialAccounts: null,
      monthlyPriceUsdCents: 2900,
      tier: "pro",
      unlimitedWeeklyReviewLinks: true,
      usageMonth: "2026-12",
      xBillingMode: "byoApp",
      xMonthSpendCents: 0,
      xMonthlyCapCents: 0,
      xStandardPostsUsed: 0,
    };
  }
  if (tag.includes("WorkspaceMembers")) {
    return {
      erased: false,
      invitations: {},
      members: { [`usr_${role}`]: role },
      name: "Alpha",
      slug: "alpha",
      timeZone: "UTC",
    };
  }

  return null;
};

const collectByoXSubscription = (
  model: Parameters<typeof byoXAppSubscriptions>[0],
  handler: typeof fetch,
  pathname: string,
) =>
  withMockLiveFetch(
    handler,
    async () => {
      const subs = byoXAppSubscriptions(model).filter((sub) => sub !== false);
      assert.equal(subs.length, 1);
      const sub = subs[0];
      assert.isDefined(sub);

      return Effect.runPromise(Stream.runCollect(sub.stream));
    },
    pathname,
  );

const makeBootFetchMock = (
  role: "owner" | "editor" | "approver",
  options?: {
    readonly byoXStatus?: number;
    readonly extraWorkspaces?: readonly {
      readonly id: string;
      readonly role: "owner" | "editor" | "approver";
    }[];
  },
) => {
  let byoXCalls = 0;
  let enterpriseCalls = 0;
  const byoXStatus = options?.byoXStatus ?? (role === "owner" ? 200 : 403);

  const handler: typeof fetch = Object.assign(
    async (input: string | URL | Request, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);

      if (url.includes("/runtime-config.json")) {
        return Response.json({
          apiUrl: "https://api.peal.example",
          appUrl: "https://app.peal.example",
          billingEnabled: true,
          posthogHost: "",
          posthogProxyPath: "",
          posthogPublicKey: null,
          providers: { github: false, google: false, saml: false },
        });
      }

      if (url.includes("/api/session")) {
        return Response.json({
          authenticated: true,
          user: {
            email: `${role}@northstar.example`,
            id: `usr_${role}`,
            name: `Synthetic ${role}`,
            twoFactorEnabled: false,
          },
          workspaces: [{ id: "ws_alpha", role }, ...(options?.extraWorkspaces ?? [])],
        });
      }

      if (url.includes("/api/auth/list-sessions")) {
        return Response.json([]);
      }

      if (url.includes("/api/oauth/providers")) {
        return Response.json({}, { status: 404 });
      }

      if (url.includes("/api/enterprise/") && url.includes("/state")) {
        enterpriseCalls += 1;
        if (role === "approver") {
          return Response.json({ error: "Forbidden" }, { status: 403 });
        }
        return Response.json({}, { status: 404 });
      }

      if (url.includes("/social/x/byo-app")) {
        byoXCalls += 1;
        if (byoXStatus === 503) {
          return Response.json(
            { error: "Could not load the X app settings. Try again in a moment." },
            { status: 503 },
          );
        }
        if (byoXStatus !== 200) {
          return Response.json({ error: "Forbidden" }, { status: byoXStatus });
        }
        return Response.json({
          clientId: "x_client_owner_1",
          configured: true,
          connectionsOnOtherClient: 1,
        });
      }

      if (url.includes("/api/media/")) {
        return Response.json({ items: [] });
      }

      if (url.includes("/rpc")) {
        const requests = await parseRpcRequests(init?.body);
        return new Response(
          requests
            .map((req) => {
              const value = mockRpcValue(req.tag, role);

              return `${JSON.stringify({ _tag: "Exit", exit: { _tag: "Success", value }, requestId: req.id })}\n`;
            })
            .join(""),
          { headers: { "content-type": "application/ndjson" }, status: 200 },
        );
      }

      return Response.json({}, { status: 404 });
    },
    { preconnect: () => undefined },
  );

  return {
    counts: () => ({ byoXCalls, enterpriseCalls }),
    handler,
  };
};

describe("R3-4b: lazy-load BYO X app on SettingsBilling and skip approver enterprise state", () => {
  for (const role of ["owner", "editor", "approver"] as const) {
    it.effect(
      `skips GET /byo-app on boot for ${role} and skips enterprise state for approver`,
      () =>
        Effect.promise(async () => {
          const mock = makeBootFetchMock(role);
          const bundle = await withMockLiveFetch(mock.handler, () => hydrateAuthenticatedBundle());
          const { byoXCalls, enterpriseCalls } = mock.counts();

          assert.equal(byoXCalls, 0);
          assert.equal(enterpriseCalls, role === "approver" ? 0 : 1);
          assert.isTrue(bundle.workspaces[0]?.byoXAppConfigured);
          assert.equal(bundle.workspaces[0]?.currentUserRole, role);
        }),
    );
  }

  it.effect(
    "preserves secondary workspace role from /api/session and skips enterprise state when switching into an approver workspace",
    () =>
      Effect.promise(async () => {
        const mock = makeBootFetchMock("owner", {
          extraWorkspaces: [{ id: "ws_beta", role: "approver" }],
        });
        const bundle = await withMockLiveFetch(mock.handler, () => hydrateAuthenticatedBundle());
        assert.equal(mock.counts().byoXCalls, 0);
        assert.equal(mock.counts().enterpriseCalls, 1);

        const wsBeta = bundle.workspaces[1];
        assert.isDefined(wsBeta);
        assert.equal(wsBeta.currentUserRole, "approver");
        assert.isTrue(wsBeta.summaryOnly);

        // Switching into ws_beta hydrates it as approver (inferring role from baseWorkspace.currentUserRole too).
        const switchResult = await withMockLiveFetch(mock.handler, () =>
          hydrateLiveWorkspaceDetailed(wsBeta.id, wsBeta, bundle.session?.user ?? null),
        );
        assert.equal(mock.counts().byoXCalls, 0);
        assert.equal(mock.counts().enterpriseCalls, 1);
        assert.notInclude(switchResult.failedSections, "enterprise");
      }),
  );

  it("resolves currentUserRoleOf from loaded members first, then falls back to session currentUserRole", () => {
    const ws = {
      ...makeEmptyWorkspaceRecord({
        currentUserRole: "approver",
        id: "ws_alpha",
        name: "Alpha",
        slug: "alpha",
      }),
      members: [
        {
          email: "alex@northstar.example",
          id: "usr_alex",
          mfaEnabled: false,
          name: "Alex",
          role: "owner" as const,
        },
      ],
    };

    assert.equal(currentUserRoleOf(ws, "usr_alex"), "owner");
    assert.equal(currentUserRoleOf(ws, "usr_other"), "approver");
    assert.equal(currentUserRoleOf(ws, ""), "approver");
    assert.equal(currentUserRoleOf(ws, undefined), "approver");
    assert.isUndefined(currentUserRoleOf(makeEmptyWorkspaceRecord({ id: "ws_none" }), "usr_alex"));
  });

  it.effect(
    "passes known userRole into HydrateWorkspaceCommand when switching to an approver workspace",
    () =>
      Effect.gen(function* () {
        const wsAlpha = makeEmptyWorkspaceRecord({
          currentUserRole: "owner",
          id: "ws_alpha",
          name: "Alpha",
          slug: "alpha",
        });
        const wsBeta = {
          ...makeEmptyWorkspaceRecord({
            currentUserRole: "approver",
            id: "ws_beta",
            name: "Beta",
            slug: "beta",
          }),
          summaryOnly: true,
        };

        const s = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: "alpha" }, search: {} }),
        }).pipe(Effect.provide(makeTestAppLayer("/alpha/publish")));
        s.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

        withMockLiveBrowserSync(() => {
          s.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: true,
              email: "user@northstar.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Alex",
              oauthProviders: null,
              sessionEpoch: s.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: false,
              userId: "usr_alex",
              workspaces: [wsAlpha, wsBeta],
            }),
          );
          s.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

          s.send(AppMessage.SelectedWorkspace({ workspaceId: wsBeta.id }));
          s.loaded("persistedWorkspace", s.model.snapshot);
          s.resolve(
            AppNavigation.Publish.push({
              params: { workspace: wsBeta.slug },
              search: { view: s.model.publishViewMode },
            }),
            "navigated",
          );
          s.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: true,
              userEmail: "user@northstar.example",
              userId: "usr_alex",
              userName: "Alex",
              userRole: "approver",
              userTwoFactorEnabled: false,
              workspaceId: wsBeta.id,
              workspaceName: wsBeta.name,
              workspaceSlug: wsBeta.slug,
            }),
            {
              error: null,
              failedSections: [],
              loadedSections: ["members", "entitlements"],
              workspace: { ...wsBeta, summaryOnly: false },
            },
          );
        }, "/alpha/publish");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "lazy-loads GET /byo-app on SettingsBilling for owners (direct boot and navigation), populates state, and stays fail-closed on 503",
    () =>
      Effect.gen(function* () {
        const wsAlpha = {
          ...makeEmptyWorkspaceRecord({
            currentUserRole: "owner",
            id: "ws_alpha",
            name: "Alpha",
            slug: "alpha",
          }),
          byoXAppConfigured: true,
          summaryOnly: false,
        };

        // 1. Direct URL boot onto SettingsBilling as owner activates byoXApp subscription.
        const directStory = yield* Story.make(App, {
          route: AppRoute.SettingsBilling({ params: { workspace: wsAlpha.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsAlpha.slug}/settings/billing`)));
        directStory.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

        const directModel = withMockLiveBrowserSync(() => {
          directStory.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: true,
              email: "owner@northstar.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Owner",
              oauthProviders: null,
              sessionEpoch: directStory.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: false,
              userId: "usr_owner",
              workspaces: [wsAlpha],
            }),
          );
          directStory.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

          assert.include(directStory.subscriptions, `byoXApp:${JSON.stringify(wsAlpha.id)}`);

          return directStory.model;
        }, `/${wsAlpha.slug}/settings/billing`);

        // Execute the live subscription stream once against mocked fetch -> exactly 1 GET /byo-app call.
        const okMock = makeBootFetchMock("owner");
        const okMessages = yield* Effect.promise(() =>
          collectByoXSubscription(directModel, okMock.handler, `/${wsAlpha.slug}/settings/billing`),
        );
        assert.equal(okMock.counts().byoXCalls, 1);
        assert.equal(okMessages.length, 1);

        const loadedMsg = okMessages[0];
        assert.isDefined(loadedMsg);
        withMockLiveBrowserSync(() => {
          directStory.subscription(`byoXApp:${JSON.stringify(wsAlpha.id)}`, loadedMsg);
          const ws = activeWorkspaceOf(directStory.model.snapshot);
          assert.equal(ws.byoXAppClientId, "x_client_owner_1");
          assert.isTrue(ws.byoXAppConfigured);
          assert.equal(ws.byoXConnectionsOnOtherClient, 1);
          assert.equal(directStory.model.byoXClientIdDraft, "x_client_owner_1");
        }, `/${wsAlpha.slug}/settings/billing`);

        // Fail-closed 503: running the subscription stream when /byo-app returns 503 preserves existing state.
        const failMock = makeBootFetchMock("owner", { byoXStatus: 503 });
        const failMessages = yield* Effect.promise(() =>
          collectByoXSubscription(
            directStory.model,
            failMock.handler,
            `/${wsAlpha.slug}/settings/billing`,
          ),
        );
        assert.equal(failMock.counts().byoXCalls, 1);
        const failMsg = failMessages[0];
        assert.isDefined(failMsg);
        const toastCount = directStory.model.toasts.length;
        withMockLiveBrowserSync(() => {
          directStory.subscription(`byoXApp:${JSON.stringify(wsAlpha.id)}`, failMsg);
          const ws = activeWorkspaceOf(directStory.model.snapshot);
          assert.equal(ws.byoXAppClientId, "x_client_owner_1");
          assert.isTrue(ws.byoXAppConfigured);
          assert.equal(ws.byoXConnectionsOnOtherClient, 1);
          assert.equal(directStory.model.toasts.length, toastCount);

          // Unknown workspace id is ignored without modifying state.
          directStory.send(
            AppMessage.ByoXAppLoadedRemote({
              state: { configured: false },
              workspaceId: "ws_unknown",
            }),
          );
          assert.isTrue(activeWorkspaceOf(directStory.model.snapshot).byoXAppConfigured);

          // Explicit configured: false clears client ID, reconnect count, and untouched draft.
          directStory.subscription(
            `byoXApp:${JSON.stringify(wsAlpha.id)}`,
            AppMessage.ByoXAppLoadedRemote({
              state: { configured: false },
              workspaceId: wsAlpha.id,
            }),
          );
          const cleared = activeWorkspaceOf(directStory.model.snapshot);
          assert.isNull(cleared.byoXAppClientId);
          assert.isFalse(cleared.byoXAppConfigured);
          assert.equal(cleared.byoXConnectionsOnOtherClient, 0);
          assert.equal(directStory.model.byoXClientIdDraft, "");
        }, `/${wsAlpha.slug}/settings/billing`);

        // 2. Navigation from Publish -> SettingsBilling activates byoXApp only on SettingsBilling.
        const navStory = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: wsAlpha.slug }, search: {} }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsAlpha.slug}/publish`)));
        navStory.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

        withMockLiveBrowserSync(() => {
          navStory.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: true,
              email: "owner@northstar.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Owner",
              oauthProviders: null,
              sessionEpoch: navStory.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: false,
              userId: "usr_owner",
              workspaces: [wsAlpha],
            }),
          );
          navStory.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

          assert.notInclude(navStory.subscriptions, `byoXApp:${JSON.stringify(wsAlpha.id)}`);

          const billingRoute = AppRoute.SettingsBilling({ params: { workspace: wsAlpha.slug } });
          navStory.send(AppMessage.NavigatedToSettings({ page: "billing" }));
          navStory.resolve(
            AppNavigation.SettingsBilling.push({ params: { workspace: wsAlpha.slug } }),
            "navigated",
          );
          navStory.send(AppMessage.ChangedRoute({ route: billingRoute }));
          assert.include(navStory.subscriptions, `byoXApp:${JSON.stringify(wsAlpha.id)}`);

          // Does not clobber a locally edited client ID draft when lazy response arrives.
          navStory.send(AppMessage.ChangedByoXClientId({ value: "x_draft_typing" }));
          navStory.subscription(`byoXApp:${JSON.stringify(wsAlpha.id)}`, loadedMsg);
          assert.equal(navStory.model.byoXClientIdDraft, "x_draft_typing");
          assert.equal(
            activeWorkspaceOf(navStory.model.snapshot).byoXAppClientId,
            "x_client_owner_1",
          );
        }, `/${wsAlpha.slug}/publish`);
      }).pipe(Effect.scoped),
  );

  for (const role of ["editor", "approver"] as const) {
    it.effect(`triggers 0 GET /byo-app calls on SettingsBilling for ${role}`, () =>
      Effect.gen(function* () {
        const wsAlpha = {
          ...makeEmptyWorkspaceRecord({
            currentUserRole: role,
            id: "ws_alpha",
            name: "Alpha",
            slug: "alpha",
          }),
          byoXAppConfigured: true,
          summaryOnly: false,
        };

        const s = yield* Story.make(App, {
          route: AppRoute.SettingsBilling({ params: { workspace: wsAlpha.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${wsAlpha.slug}/settings/billing`)));
        s.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

        const billingModel = withMockLiveBrowserSync(() => {
          s.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: true,
              email: `${role}@northstar.example`,
              githubEnabled: false,
              googleEnabled: false,
              name: `Synthetic ${role}`,
              oauthProviders: null,
              sessionEpoch: s.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: false,
              userId: `usr_${role}`,
              workspaces: [wsAlpha],
            }),
          );
          s.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

          assert.notInclude(s.subscriptions, `byoXApp:${JSON.stringify(wsAlpha.id)}`);

          return s.model;
        }, `/${wsAlpha.slug}/settings/billing`);

        const mock = makeBootFetchMock(role);
        yield* Effect.promise(() =>
          withMockLiveFetch(
            mock.handler,
            async () => {
              const activeSubs = byoXAppSubscriptions(billingModel).filter((sub) => sub !== false);
              assert.equal(activeSubs.length, 0);
            },
            `/${wsAlpha.slug}/settings/billing`,
          ),
        );
        assert.equal(mock.counts().byoXCalls, 0);
      }).pipe(Effect.scoped),
    );
  }
});
