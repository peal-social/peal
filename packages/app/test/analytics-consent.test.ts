import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/bun";
import { assert, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Stream from "effect/Stream";
import { Router } from "effect/ui";
import { HtmlLocator, HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import type { CaptureResult, Properties } from "posthog-js";
import { App, AppMessage } from "../src/App.ts";
import {
  LoadBrowserSessionCommand,
  LoadPublicConnectCommand,
  LoadPublicReviewCommand,
  SaveAnalyticsConsentCommand,
} from "../src/app/AppCommands.ts";
import { AppNavigation } from "../src/app/AppHelpers.ts";
import {
  ANALYTICS_CONSENT_STORAGE_KEY,
  clearAnalyticsConsentRecord,
  makeAppPersistenceLayer,
  purgeLegacyLastLoginMethodStorage,
  purgePostHogBrowserStorage,
  purgeUnconsentedPostHogStorage,
  readAnalyticsConsentRecord,
  saveAnalyticsConsentRecord,
  THEME_STORAGE_KEY,
} from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import {
  makeEmptyWorkspaceRecord,
  makeEmptyWorkspaceSnapshot,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";
import {
  ANALYTICS_CONSENT_VALID_DAYS,
  ANALYTICS_NOTICE_VERSION,
  browserRefusesTracking,
  postHogWhileGranted,
  resolveAnalyticsConsent,
  watchAnalyticsConsent,
} from "../src/telemetry/AnalyticsConsent.ts";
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
  scrubPostHogEvent,
  startPostHog,
  stopPostHog,
} from "../src/telemetry/PostHogClient.ts";

const VALID_WINDOW_MS = ANALYTICS_CONSENT_VALID_DAYS * 24 * 60 * 60 * 1000;
const BASE_NOW_MS = Date.UTC(2026, 11, 22, 12, 0, 0);

type InitConfig = NonNullable<Parameters<PostHogSdk["init"]>[1]>;

interface FakePostHogState {
  readonly acceptedEvents: {
    readonly event: string;
    readonly path: string | undefined;
  }[];
  readonly groups: {
    readonly groupKey: string;
    readonly groupType: string;
    readonly properties: Properties | undefined;
  }[];
  readonly identities: {
    readonly distinctId: string;
    readonly properties: Properties | undefined;
  }[];
  initConfig: InitConfig | null;
  initCount: number;
  readonly isCapturing: () => boolean;
  recording: boolean;
  readonly sdk: PostHogSdk;
  sessionId: string;
  storedConsent: "pending" | "granted" | "opted_out";
}

/**
 * Stateful PostHog SDK double implementing the real `posthog-js` consent rule:
 * capturing is allowed when stored consent is granted, or when it is pending and
 * `opt_out_capturing_by_default` is not `true`; `reset()` clears stored consent
 * back to pending (which re-enables capturing and replay if default opt-out is absent).
 */
const makeFakePostHog = (): FakePostHogState => {
  const acceptedEvents: FakePostHogState["acceptedEvents"] = [];
  const groups: FakePostHogState["groups"] = [];
  const identities: FakePostHogState["identities"] = [];

  const state: FakePostHogState = {
    acceptedEvents,
    groups,
    identities,
    initConfig: null,
    initCount: 0,
    isCapturing: () =>
      state.initConfig !== null &&
      (state.storedConsent === "granted" ||
        (state.storedConsent === "pending" &&
          state.initConfig.opt_out_capturing_by_default !== true)),
    recording: false,
    sdk: {
      capture: (eventName, properties) => {
        if (!state.isCapturing()) {
          return undefined;
        }

        const raw: CaptureResult = {
          event: String(eventName),
          properties: properties ?? {},
          uuid: `evt_fake_${String(acceptedEvents.length + 1)}`,
        };

        const beforeSend = state.initConfig?.before_send;
        let finalEvent: CaptureResult | null = raw;
        if (Array.isArray(beforeSend)) {
          for (const fn of beforeSend) {
            if (finalEvent !== null) {
              finalEvent = fn(finalEvent);
            }
          }
        } else if (beforeSend !== undefined) {
          finalEvent = beforeSend(raw);
        }

        if (finalEvent === null) {
          return undefined;
        }

        const rawPath: unknown = finalEvent.properties["path"];
        acceptedEvents.push({
          event: finalEvent.event,
          path: Predicate.isString(rawPath) ? rawPath : undefined,
        });
        return finalEvent;
      },
      get_session_id: () => state.sessionId,
      group: (groupType, groupKey, properties) => {
        if (!state.isCapturing()) {
          return;
        }
        groups.push({ groupKey, groupType, properties });
      },
      identify: (distinctId, properties) => {
        if (!state.isCapturing()) {
          return;
        }
        identities.push({ distinctId, properties });
      },
      init: (_apiKey, config) => {
        state.initCount += 1;
        state.initConfig = config ?? {};
        state.storedConsent = "pending";
        state.recording = state.initConfig.opt_out_capturing_by_default !== true;
        return undefined;
      },
      opt_in_capturing: () => {
        state.storedConsent = "granted";
        state.recording = true;
      },
      opt_out_capturing: () => {
        state.storedConsent = "opted_out";
        state.recording = false;
      },
      reset: () => {
        state.storedConsent = "pending";
        if (state.initConfig?.opt_out_capturing_by_default !== true) {
          state.recording = true;
        }
      },
      startSessionRecording: () => {
        if (state.isCapturing()) {
          state.recording = true;
        }
      },
      stopSessionRecording: () => {
        state.recording = false;
      },
    },
    sessionId: "sess_fake_001",
    storedConsent: "pending",
  };

  return state;
};

const makeMemoryStorage = (): Storage => {
  const map = new Map<string, string>();
  return {
    clear: () => {
      map.clear();
    },
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    get length() {
      return map.size;
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
};

const makeThrowingStorage = (): Storage => ({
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
});

interface MockBrowserEnvOptions {
  readonly cookieNames?: readonly string[];
  readonly hostname?: string;
  readonly localStorage?: Storage;
  readonly origin?: string;
  readonly pathname?: string;
  readonly protocol?: string;
  readonly sessionStorage?: Storage;
}

type MockableBrowserGlobalKey =
  | "window"
  | "location"
  | "document"
  | "localStorage"
  | "navigator"
  | "sessionStorage";

const restoreBrowserGlobal = (
  key: MockableBrowserGlobalKey,
  descriptor: PropertyDescriptor | undefined,
): void => {
  if (descriptor === undefined) {
    const globals: {
      document?: Document;
      localStorage?: Storage;
      location?: Location;
      navigator?: Navigator;
      sessionStorage?: Storage;
      window?: Window & typeof globalThis;
    } = globalThis;
    delete globals[key];
  } else {
    Object.defineProperty(globalThis, key, descriptor);
  }
};

const withMockBrowserEnv = <A>(
  options: MockBrowserEnvOptions,
  run: (env: { readonly cookieWrites: readonly string[] }) => A,
): A => {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const prevLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
  const prevDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  const prevLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const prevSessionStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");

  const cookieJar = new Map<string, string>();
  for (const name of options.cookieNames ?? []) {
    cookieJar.set(name, "synthetic_value");
  }
  const cookieWrites: string[] = [];

  const mockLocation = {
    assign: () => undefined,
    hostname: options.hostname ?? "app.peal.social",
    origin: options.origin ?? "https://app.peal.social",
    pathname: options.pathname ?? "/",
    protocol: options.protocol ?? "https:",
    search: "",
  };

  const mockDocument = {
    get cookie(): string {
      return [...cookieJar.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
    },
    set cookie(raw: string) {
      cookieWrites.push(raw);
      const firstPart = raw.split(";")[0]?.trim() ?? "";
      const eq = firstPart.indexOf("=");
      const name = (eq >= 0 ? firstPart.slice(0, eq) : firstPart).trim();
      if (/max-age=0/iu.test(raw) || /1970/u.test(raw)) {
        cookieJar.delete(name);
      } else if (name.length > 0) {
        cookieJar.set(name, eq >= 0 ? firstPart.slice(eq + 1) : "");
      }
    },
    documentElement: {
      classList: {
        toggle: () => false,
      },
    },
  };

  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: mockLocation },
  });
  Object.defineProperty(globalThis, "location", {
    configurable: true,
    value: mockLocation,
  });
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: mockDocument,
  });
  if (options.localStorage !== undefined) {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: options.localStorage,
    });
  }
  if (options.sessionStorage !== undefined) {
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: options.sessionStorage,
    });
  }

  const restore = () => {
    restoreBrowserGlobal("window", prevWindow);
    restoreBrowserGlobal("location", prevLocation);
    restoreBrowserGlobal("document", prevDocument);
    restoreBrowserGlobal("localStorage", prevLocalStorage);
    restoreBrowserGlobal("sessionStorage", prevSessionStorage);
  };

  try {
    return run({ cookieWrites });
  } finally {
    restore();
  }
};

const withMockBrowserEnvEffect = <A, E, R>(
  options: MockBrowserEnvOptions,
  run: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.scoped(
    Effect.gen(function* () {
      const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
      const prevLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
      const prevDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
      const prevLocalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
      const prevSessionStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");

      const mockLocation = {
        assign: () => undefined,
        hostname: options.hostname ?? "app.peal.social",
        origin: options.origin ?? "https://app.peal.social",
        pathname: options.pathname ?? "/",
        protocol: options.protocol ?? "https:",
        search: "",
      };

      const mockDocument = {
        cookie: "",
        documentElement: {
          classList: {
            toggle: () => false,
          },
        },
      };

      yield* Effect.acquireRelease(
        Effect.sync(() => {
          Object.defineProperty(globalThis, "window", {
            configurable: true,
            value: { location: mockLocation },
          });
          Object.defineProperty(globalThis, "location", {
            configurable: true,
            value: mockLocation,
          });
          Object.defineProperty(globalThis, "document", {
            configurable: true,
            value: mockDocument,
          });
          if (options.localStorage !== undefined) {
            Object.defineProperty(globalThis, "localStorage", {
              configurable: true,
              value: options.localStorage,
            });
          }
          if (options.sessionStorage !== undefined) {
            Object.defineProperty(globalThis, "sessionStorage", {
              configurable: true,
              value: options.sessionStorage,
            });
          }
        }),
        () =>
          Effect.sync(() => {
            restoreBrowserGlobal("window", prevWindow);
            restoreBrowserGlobal("location", prevLocation);
            restoreBrowserGlobal("document", prevDocument);
            restoreBrowserGlobal("localStorage", prevLocalStorage);
            restoreBrowserGlobal("sessionStorage", prevSessionStorage);
          }),
      );

      return yield* run;
    }),
  );

const makeTestAppLayer = (initialPath: string) =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: initialPath }),
    WorkspaceSnapshotQuery.layerSample,
    makeAppPersistenceLayer({ userId: "user_test", workspaceId: "ws_northstar" }),
  );

describe("PostHog opt-in analytics consent (Client)", () => {
  it("1. configured but not started: never calls load, drops events, returns empty session header", () => {
    resetPostHogOnSignOut();
    configurePostHog({ apiKey: "phc_synthetic_test_1" });
    assert.isTrue(isPostHogConfigured());

    let loadCalls = 0;
    const loader = () => {
      loadCalls += 1;
      return Promise.resolve(makeFakePostHog().sdk);
    };

    identifyAppUser("user_1");
    groupAppWorkspace("ws_1", "pro");
    captureAppPageview("/northstar/publish");
    captureAppEvent("post_scheduled", { platformCount: 2 });

    assert.equal(loadCalls, 0);
    assert.deepStrictEqual(currentPostHogSessionHeader(), {});

    // Reference loader so it stays reachable only if explicitly invoked.
    assert.isFunction(loader);
    resetPostHogOnSignOut();
    configurePostHog({ apiKey: undefined });
  });

  it("2. drops events captured before consent, but sends current identity, group, and page on start", async () => {
    resetPostHogOnSignOut();
    configurePostHog({ apiKey: "phc_synthetic_test_2" });
    const fake = makeFakePostHog();

    identifyAppUser("user_before");
    groupAppWorkspace("ws_before", "pro");
    captureAppPageview("/before/overview");
    captureAppEvent("post_published", { platformCount: 1 });
    captureAppEvent("mcp_snippet_copied");
    captureAppPageview("/before/publish");

    const started = await startPostHog(() => Promise.resolve(fake.sdk));
    assert.isTrue(started);
    assert.equal(fake.initCount, 1);
    assert.isTrue(fake.isCapturing());
    assert.isTrue(fake.recording);
    assert.deepStrictEqual(currentPostHogSessionHeader(), {
      "x-posthog-session-id": "sess_fake_001",
    });

    assert.deepStrictEqual(fake.identities, [{ distinctId: "user_before", properties: undefined }]);
    assert.deepStrictEqual(fake.groups, [
      { groupKey: "ws_before", groupType: "workspace", properties: { planTier: "pro" } },
    ]);
    assert.deepStrictEqual(fake.acceptedEvents, [
      { event: "$pageview", path: "/:workspace/publish" },
    ]);

    resetPostHogOnSignOut();
    configurePostHog({ apiKey: undefined });
  });

  it("3. after stop, fake is not capturing, not recording, and accepts no further event", async () => {
    resetPostHogOnSignOut();
    configurePostHog({ apiKey: "phc_synthetic_test_3" });
    const fake = makeFakePostHog();

    const started = await startPostHog(() => Promise.resolve(fake.sdk));
    assert.isTrue(started);
    assert.isTrue(fake.initConfig?.opt_out_capturing_by_default === true);
    assert.isTrue(fake.initConfig?.opt_out_persistence_by_default === true);
    assert.isTrue(fake.initConfig?.advanced_disable_feature_flags === true);
    assert.isTrue(fake.initConfig?.disable_surveys === true);
    assert.equal(fake.initConfig?.persistence, "localStorage");
    assert.isTrue(fake.initConfig?.cross_subdomain_cookie === false);

    captureAppEvent("post_scheduled", { platformCount: 1 });
    assert.equal(fake.acceptedEvents.length, 1);

    stopPostHog();

    assert.isFalse(fake.isCapturing());
    assert.isFalse(fake.recording);
    assert.deepStrictEqual(currentPostHogSessionHeader(), {});

    captureAppEvent("post_published", { platformCount: 2 });
    fake.sdk.capture("after_stop_direct", { source: "autocapture" });
    assert.equal(fake.acceptedEvents.length, 1);

    resetPostHogOnSignOut();
    configurePostHog({ apiKey: undefined });
  });

  it("3b. hides the workspace address wherever an event quotes the page's address", () => {
    const prevLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
    Object.defineProperty(globalThis, "location", {
      configurable: true,
      value: { origin: "https://app.peal.example" },
    });

    try {
      const page = "https://app.peal.example/alex-rivera-workspace/publish";
      const { properties } = scrubPostHogEvent({
        event: "client_error",
        properties: {
          $current_url: page,
          $referrer: "https://news.example/alex/post",
          filename: page,
          message: `Failed to load ${page}?draft=1 twice`,
          script: "https://app.peal.example/assets/index.js",
        },
        uuid: "evt_synthetic_page_error",
      });

      assert.deepStrictEqual(properties, {
        $current_url: "https://app.peal.example/:workspace/publish",
        $referrer: "https://news.example/alex/post",
        filename: "https://app.peal.example/:workspace/publish",
        message: "Failed to load https://app.peal.example/:workspace/publish twice",
        script: "https://app.peal.example/assets/index.js",
      });
    } finally {
      restoreBrowserGlobal("location", prevLocation);
    }
  });

  it("4. stop while the SDK is still loading never calls init", async () => {
    resetPostHogOnSignOut();
    configurePostHog({ apiKey: "phc_synthetic_test_4" });
    const fake = makeFakePostHog();

    let resolveSdk: ((sdk: PostHogSdk) => void) | undefined;
    const pendingSdk = new Promise<PostHogSdk>((resolve) => {
      resolveSdk = resolve;
    });

    const startPromise = startPostHog(() => pendingSdk);
    captureAppEvent("post_scheduled", { platformCount: 1 });
    stopPostHog();

    resolveSdk?.(fake.sdk);
    const started = await startPromise;

    assert.isFalse(started);
    assert.equal(fake.initCount, 0);
    assert.isFalse(fake.isCapturing());
    assert.equal(fake.acceptedEvents.length, 0);

    resetPostHogOnSignOut();
    configurePostHog({ apiKey: undefined });
  });

  it("5. start, stop, start as another user initializes once and sends only the second identity", async () => {
    resetPostHogOnSignOut();
    configurePostHog({ apiKey: "phc_synthetic_test_5" });
    const fake = makeFakePostHog();
    let loadCalls = 0;
    const load = () => {
      loadCalls += 1;
      return Promise.resolve(fake.sdk);
    };

    identifyAppUser("user_first");
    assert.isTrue(await startPostHog(load));
    assert.equal(fake.initCount, 1);
    assert.equal(loadCalls, 1);

    resetPostHogOnSignOut();
    assert.isFalse(fake.isCapturing());
    assert.isFalse(fake.recording);

    fake.identities.length = 0;
    identifyAppUser("user_second");
    assert.isTrue(await startPostHog(load));

    assert.equal(fake.initCount, 1);
    assert.equal(loadCalls, 1);
    assert.isTrue(fake.isCapturing());
    assert.isTrue(fake.recording);
    assert.deepStrictEqual(fake.identities, [{ distinctId: "user_second", properties: undefined }]);

    resetPostHogOnSignOut();
    configurePostHog({ apiKey: undefined });
  });

  it("6. review, connect, and invite paths are never sent while on nor used as the starting page", async () => {
    resetPostHogOnSignOut();
    configurePostHog({ apiKey: "phc_synthetic_test_6" });
    const fake = makeFakePostHog();

    captureAppPageview("/northstar/publish");
    captureAppPageview("/review/rev_synthetic_secret_token");

    assert.isTrue(await startPostHog(() => Promise.resolve(fake.sdk)));
    assert.deepStrictEqual(fake.acceptedEvents, []);

    captureAppPageview("/review/rev_synthetic_secret_token_2");
    captureAppPageview("/connect/con_synthetic_secret_token");
    captureAppPageview("/invite/inv_synthetic_secret_token?email=guest@example.com");
    assert.deepStrictEqual(fake.acceptedEvents, []);

    captureAppPageview("/northstar/analytics");
    assert.deepStrictEqual(fake.acceptedEvents, [
      { event: "$pageview", path: "/:workspace/analytics" },
    ]);

    resetPostHogOnSignOut();
    configurePostHog({ apiKey: undefined });
  });

  it.effect("6c. a throwing init purges whatever PostHog already wrote", () =>
    Effect.gen(function* () {
      const local = makeMemoryStorage();
      const session = makeMemoryStorage();
      local.setItem(THEME_STORAGE_KEY, "dark");
      resetPostHogOnSignOut();
      configurePostHog({ apiKey: "phc_synthetic_init_purge" });

      const partialInitSdk: PostHogSdk = {
        ...makeFakePostHog().sdk,
        init: () => {
          local.setItem("ph_phc_synthetic_init_purge_posthog", "{}");
          session.setItem("ph_phc_synthetic_init_purge_window_id", "win");
          throw new Error("boom_init_after_write");
        },
      };

      yield* withMockBrowserEnvEffect(
        { localStorage: local, sessionStorage: session },
        Effect.gen(function* () {
          const started = yield* Effect.promise(() =>
            startPostHog(() => Promise.resolve(partialInitSdk)),
          );
          assert.isFalse(started);
          assert.isNull(local.getItem("ph_phc_synthetic_init_purge_posthog"));
          assert.isNull(session.getItem("ph_phc_synthetic_init_purge_window_id"));
          assert.equal(local.getItem(THEME_STORAGE_KEY), "dark");
        }),
      );

      configurePostHog({ apiKey: undefined });
    }),
  );

  it("6b. throwing init resets phase to Off and throwing stop hooks still purge PostHog storage", async () => {
    resetPostHogOnSignOut();
    configurePostHog({ apiKey: "phc_synthetic_error_safety" });

    const brokenInitFake = makeFakePostHog();
    const throwingInitSdk: PostHogSdk = {
      ...brokenInitFake.sdk,
      init: () => {
        throw new Error("boom_init");
      },
    };

    assert.isFalse(await startPostHog(() => Promise.resolve(throwingInitSdk)));

    // Phase returned to Off (not stuck in Loading), so a subsequent start succeeds.
    const healthyFake = makeFakePostHog();
    const throwingStopSdk: PostHogSdk = {
      ...healthyFake.sdk,
      opt_out_capturing: () => {
        throw new Error("boom_opt_out");
      },
      reset: () => {
        throw new Error("boom_reset");
      },
      stopSessionRecording: () => {
        throw new Error("boom_stop_recording");
      },
    };
    assert.isTrue(await startPostHog(() => Promise.resolve(throwingStopSdk)));

    const local = makeMemoryStorage();
    const session = makeMemoryStorage();
    local.setItem("ph_throwing_stop_posthog", "1");
    session.setItem("ph_throwing_stop_window_id", "1");

    withMockBrowserEnv(
      {
        cookieNames: ["ph_throwing_stop_posthog"],
        localStorage: local,
        sessionStorage: session,
      },
      ({ cookieWrites }) => {
        assert.doesNotThrow(() => {
          stopPostHog();
        });
        assert.isNull(local.getItem("ph_throwing_stop_posthog"));
        assert.isNull(session.getItem("ph_throwing_stop_window_id"));
        assert.isTrue(cookieWrites.some((write) => write.startsWith("ph_throwing_stop_posthog=;")));
      },
    );

    resetPostHogOnSignOut();
    configurePostHog({ apiKey: undefined });
  });
});

describe("PostHog opt-in analytics consent (Storage)", () => {
  it("7. purgePostHogBrowserStorage removes ph_* and __ph_* keys and cookies while keeping app keys and never throwing", () => {
    const local = makeMemoryStorage();
    const session = makeMemoryStorage();

    local.setItem(THEME_STORAGE_KEY, "dark");
    local.setItem("peal:user_1:ws_1:meta", '{"logoColor":"#000"}');
    saveAnalyticsConsentRecord(
      {
        choice: "declined",
        decidedAtMs: BASE_NOW_MS,
        noticeVersion: ANALYTICS_NOTICE_VERSION,
        userId: "user_1",
      },
      local,
    );
    local.setItem("ph_phc_synthetic_posthog", '{"distinct_id":"u1"}');
    local.setItem("__ph_opt_in_out_phc_synthetic", "1");

    session.setItem("peal:session:userId", "user_1");
    session.setItem("ph_phc_synthetic_window_id", "win_1");
    session.setItem("ph_phc_synthetic_session_registered_properties", "{}");
    session.setItem("__ph_temp_flag", "1");

    withMockBrowserEnv(
      {
        cookieNames: [
          "ph_phc_synthetic_posthog",
          "__ph_opt_in_out_phc_synthetic",
          "peal_oauth_state",
        ],
        hostname: "app.peal.social",
        localStorage: local,
        sessionStorage: session,
      },
      ({ cookieWrites }) => {
        purgePostHogBrowserStorage();

        assert.isNull(local.getItem("ph_phc_synthetic_posthog"));
        assert.isNull(local.getItem("__ph_opt_in_out_phc_synthetic"));
        assert.equal(local.getItem(THEME_STORAGE_KEY), "dark");
        assert.equal(local.getItem("peal:user_1:ws_1:meta"), '{"logoColor":"#000"}');
        assert.isNotNull(local.getItem(ANALYTICS_CONSENT_STORAGE_KEY));

        assert.isNull(session.getItem("ph_phc_synthetic_window_id"));
        assert.isNull(session.getItem("ph_phc_synthetic_session_registered_properties"));
        assert.isNull(session.getItem("__ph_temp_flag"));
        assert.equal(session.getItem("peal:session:userId"), "user_1");

        assert.isTrue(
          cookieWrites.some(
            (write) => write.startsWith("ph_phc_synthetic_posthog=;") && write.includes("path=/"),
          ),
        );
        assert.isTrue(
          cookieWrites.some(
            (write) =>
              write.startsWith("ph_phc_synthetic_posthog=;") &&
              write.includes("domain=.app.peal.social"),
          ),
        );
        assert.isTrue(
          cookieWrites.some(
            (write) =>
              write.startsWith("ph_phc_synthetic_posthog=;") &&
              write.includes("domain=.peal.social"),
          ),
        );
        assert.isTrue(
          cookieWrites.some((write) => write.startsWith("__ph_opt_in_out_phc_synthetic=;")),
        );
        assert.isFalse(cookieWrites.some((write) => write.startsWith("peal_oauth_state=")));
      },
    );

    const throwing = makeThrowingStorage();
    withMockBrowserEnv(
      {
        localStorage: throwing,
        sessionStorage: throwing,
      },
      () => {
        assert.doesNotThrow(() => {
          purgePostHogBrowserStorage();
          purgeUnconsentedPostHogStorage();
          clearAnalyticsConsentRecord(throwing);
        });
      },
    );
  });

  it("8. purgeUnconsentedPostHogStorage enforces 180-day expiry and noticeVersion and always clears legacy PostHog cookies", () => {
    const localWithoutRecord = makeMemoryStorage();
    const sessionWithoutRecord = makeMemoryStorage();
    localWithoutRecord.setItem("ph_legacy_posthog", '{"distinct_id":"legacy"}');
    sessionWithoutRecord.setItem("ph_legacy_window_id", "win_legacy");

    withMockBrowserEnv(
      {
        cookieNames: ["ph_legacy_posthog"],
        localStorage: localWithoutRecord,
        sessionStorage: sessionWithoutRecord,
      },
      ({ cookieWrites }) => {
        purgeUnconsentedPostHogStorage(BASE_NOW_MS);
        assert.isNull(localWithoutRecord.getItem("ph_legacy_posthog"));
        assert.isNull(sessionWithoutRecord.getItem("ph_legacy_window_id"));
        assert.isTrue(cookieWrites.some((write) => write.startsWith("ph_legacy_posthog=;")));
      },
    );

    // Valid, unexpired grant keeps localStorage/sessionStorage but still clears legacy .peal.social cookies.
    const localGranted = makeMemoryStorage();
    const sessionGranted = makeMemoryStorage();
    saveAnalyticsConsentRecord(
      {
        choice: "granted",
        decidedAtMs: BASE_NOW_MS,
        noticeVersion: ANALYTICS_NOTICE_VERSION,
        userId: "user_granted",
      },
      localGranted,
    );
    localGranted.setItem("ph_active_posthog", '{"distinct_id":"user_granted"}');
    sessionGranted.setItem("ph_active_window_id", "win_active");

    withMockBrowserEnv(
      {
        cookieNames: ["ph_active_posthog"],
        hostname: "app.peal.social",
        localStorage: localGranted,
        sessionStorage: sessionGranted,
      },
      ({ cookieWrites }) => {
        purgeUnconsentedPostHogStorage(BASE_NOW_MS + VALID_WINDOW_MS - 1);
        assert.equal(localGranted.getItem("ph_active_posthog"), '{"distinct_id":"user_granted"}');
        assert.equal(sessionGranted.getItem("ph_active_window_id"), "win_active");
        assert.isTrue(
          cookieWrites.some(
            (write) =>
              write.startsWith("ph_active_posthog=;") && write.includes("domain=.peal.social"),
          ),
        );
      },
    );

    // Expired (>= 180 days) granted record is purged completely.
    const localExpired = makeMemoryStorage();
    const sessionExpired = makeMemoryStorage();
    saveAnalyticsConsentRecord(
      {
        choice: "granted",
        decidedAtMs: BASE_NOW_MS,
        noticeVersion: ANALYTICS_NOTICE_VERSION,
        userId: "user_expired",
      },
      localExpired,
    );
    localExpired.setItem("ph_expired_posthog", '{"distinct_id":"user_expired"}');
    sessionExpired.setItem("ph_expired_window_id", "win_expired");

    withMockBrowserEnv(
      {
        cookieNames: ["ph_expired_posthog"],
        localStorage: localExpired,
        sessionStorage: sessionExpired,
      },
      ({ cookieWrites }) => {
        purgeUnconsentedPostHogStorage(BASE_NOW_MS + VALID_WINDOW_MS);
        assert.isNull(localExpired.getItem("ph_expired_posthog"));
        assert.isNull(sessionExpired.getItem("ph_expired_window_id"));
        assert.isTrue(cookieWrites.some((write) => write.startsWith("ph_expired_posthog=;")));
      },
    );

    // Older noticeVersion granted record is purged completely.
    const localOldVersion = makeMemoryStorage();
    const sessionOldVersion = makeMemoryStorage();
    saveAnalyticsConsentRecord(
      {
        choice: "granted",
        decidedAtMs: BASE_NOW_MS,
        noticeVersion: ANALYTICS_NOTICE_VERSION - 1,
        userId: "user_old_notice",
      },
      localOldVersion,
    );
    localOldVersion.setItem("ph_old_notice_posthog", '{"distinct_id":"user_old_notice"}');
    sessionOldVersion.setItem("ph_old_notice_window_id", "win_old_notice");

    withMockBrowserEnv(
      {
        cookieNames: ["ph_old_notice_posthog"],
        localStorage: localOldVersion,
        sessionStorage: sessionOldVersion,
      },
      ({ cookieWrites }) => {
        purgeUnconsentedPostHogStorage(BASE_NOW_MS);
        assert.isNull(localOldVersion.getItem("ph_old_notice_posthog"));
        assert.isNull(sessionOldVersion.getItem("ph_old_notice_window_id"));
        assert.isTrue(cookieWrites.some((write) => write.startsWith("ph_old_notice_posthog=;")));
      },
    );

    // Legacy unconsented peal:last-login-method is removed while keeping other app keys.
    const localLegacyLogin = makeMemoryStorage();
    localLegacyLogin.setItem("peal:last-login-method", "google");
    localLegacyLogin.setItem(THEME_STORAGE_KEY, "dark");
    purgeLegacyLastLoginMethodStorage(localLegacyLogin);
    assert.isNull(localLegacyLogin.getItem("peal:last-login-method"));
    assert.equal(localLegacyLogin.getItem(THEME_STORAGE_KEY), "dark");
  });
});

describe("PostHog opt-in analytics consent (Resolver & Property)", () => {
  it("9. resolves same user, other user, older notice version, 180-day boundary, and malformed JSON", () => {
    const cases: readonly {
      readonly expected: "undecided" | "granted" | "declined";
      readonly label: string;
      readonly nowMs: number;
      readonly record: Parameters<typeof resolveAnalyticsConsent>[0]["record"];
      readonly userId: string;
    }[] = [
      {
        expected: "granted",
        label: "granted for same user within 180 days",
        nowMs: BASE_NOW_MS,
        record: {
          choice: "granted",
          decidedAtMs: BASE_NOW_MS - 1000,
          noticeVersion: ANALYTICS_NOTICE_VERSION,
          userId: "user_1",
        },
        userId: "user_1",
      },
      {
        expected: "declined",
        label: "declined for same user within 180 days",
        nowMs: BASE_NOW_MS,
        record: {
          choice: "declined",
          decidedAtMs: BASE_NOW_MS - 1000,
          noticeVersion: ANALYTICS_NOTICE_VERSION,
          userId: "user_1",
        },
        userId: "user_1",
      },
      {
        expected: "undecided",
        label: "granted record belonging to another user",
        nowMs: BASE_NOW_MS,
        record: {
          choice: "granted",
          decidedAtMs: BASE_NOW_MS - 1000,
          noticeVersion: ANALYTICS_NOTICE_VERSION,
          userId: "user_other",
        },
        userId: "user_1",
      },
      {
        expected: "undecided",
        label: "older notice version",
        nowMs: BASE_NOW_MS,
        record: {
          choice: "granted",
          decidedAtMs: BASE_NOW_MS - 1000,
          noticeVersion: ANALYTICS_NOTICE_VERSION - 1,
          userId: "user_1",
        },
        userId: "user_1",
      },
      {
        expected: "granted",
        label: "180 days minus 1 ms stays valid",
        nowMs: BASE_NOW_MS + VALID_WINDOW_MS - 1,
        record: {
          choice: "granted",
          decidedAtMs: BASE_NOW_MS,
          noticeVersion: ANALYTICS_NOTICE_VERSION,
          userId: "user_1",
        },
        userId: "user_1",
      },
      {
        expected: "undecided",
        label: "exactly 180 days expires to undecided",
        nowMs: BASE_NOW_MS + VALID_WINDOW_MS,
        record: {
          choice: "granted",
          decidedAtMs: BASE_NOW_MS,
          noticeVersion: ANALYTICS_NOTICE_VERSION,
          userId: "user_1",
        },
        userId: "user_1",
      },
      {
        expected: "undecided",
        label: "180 days plus 1 ms expires to undecided",
        nowMs: BASE_NOW_MS + VALID_WINDOW_MS + 1,
        record: {
          choice: "declined",
          decidedAtMs: BASE_NOW_MS,
          noticeVersion: ANALYTICS_NOTICE_VERSION,
          userId: "user_1",
        },
        userId: "user_1",
      },
    ];

    for (const item of cases) {
      assert.equal(
        resolveAnalyticsConsent({
          nowMs: item.nowMs,
          record: item.record,
          userId: item.userId,
        }),
        item.expected,
        item.label,
      );
    }

    const storage = makeMemoryStorage();
    storage.setItem(ANALYTICS_CONSENT_STORAGE_KEY, "{not-valid-json");
    assert.isNull(readAnalyticsConsentRecord(storage));
    storage.setItem(ANALYTICS_CONSENT_STORAGE_KEY, JSON.stringify({ choice: "maybe" }));
    assert.isNull(readAnalyticsConsentRecord(storage));
  });

  it("9a. honors browser GPC and DNT signals when no explicit valid grant exists", () => {
    // Without a record, GPC/DNT resolves directly to "declined" so the app does not prompt.
    assert.equal(
      resolveAnalyticsConsent({
        browserRefusesTracking: true,
        nowMs: BASE_NOW_MS,
        record: null,
        userId: "user_1",
      }),
      "declined",
    );

    // An expired grant under GPC/DNT also falls back to "declined" rather than prompting.
    assert.equal(
      resolveAnalyticsConsent({
        browserRefusesTracking: true,
        nowMs: BASE_NOW_MS + VALID_WINDOW_MS,
        record: {
          choice: "granted",
          decidedAtMs: BASE_NOW_MS,
          noticeVersion: ANALYTICS_NOTICE_VERSION,
          userId: "user_1",
        },
        userId: "user_1",
      }),
      "declined",
    );

    // An explicit, unexpired grant for the same user still takes precedence over GPC/DNT.
    assert.equal(
      resolveAnalyticsConsent({
        browserRefusesTracking: true,
        nowMs: BASE_NOW_MS + 1000,
        record: {
          choice: "granted",
          decidedAtMs: BASE_NOW_MS,
          noticeVersion: ANALYTICS_NOTICE_VERSION,
          userId: "user_1",
        },
        userId: "user_1",
      }),
      "granted",
    );

    const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    try {
      Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: { doNotTrack: null, globalPrivacyControl: true },
      });
      assert.isTrue(browserRefusesTracking());

      Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: { doNotTrack: "1", globalPrivacyControl: false },
      });
      assert.isTrue(browserRefusesTracking());

      Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: { doNotTrack: "0", globalPrivacyControl: false },
      });
      assert.isFalse(browserRefusesTracking());
    } finally {
      restoreBrowserGlobal("navigator", prevNavigator);
    }
  });

  propTest(
    "9b. property: resolveAnalyticsConsent returns granted iff granted, matching user, current version, and in date",
    property(
      gen.record({
        ageDeltaMs: gen.oneOf(
          gen.constantFrom(
            -1000,
            -1,
            0,
            1,
            VALID_WINDOW_MS - 1,
            VALID_WINDOW_MS,
            VALID_WINDOW_MS + 1,
          ),
          gen.int({ max: VALID_WINDOW_MS + 10_000, min: -10_000 }),
        ),
        choice: gen.constantFrom("granted" as const, "declined" as const),
        hasRecord: gen.bool(),
        noticeVersion: gen.int({ max: ANALYTICS_NOTICE_VERSION + 2, min: 0 }),
        recordUserId: gen.constantFrom("", "user_a", "user_b"),
        userId: gen.constantFrom("", "user_a", "user_b"),
      }),
      ({ ageDeltaMs, choice, hasRecord, noticeVersion, recordUserId, userId }) => {
        const record = hasRecord
          ? {
              choice,
              decidedAtMs: BASE_NOW_MS,
              noticeVersion,
              userId: recordUserId,
            }
          : null;
        const result = resolveAnalyticsConsent({
          nowMs: BASE_NOW_MS + ageDeltaMs,
          record,
          userId,
        });

        const shouldBeGranted =
          record !== null &&
          record.choice === "granted" &&
          userId.trim().length > 0 &&
          record.userId === userId.trim() &&
          record.noticeVersion === ANALYTICS_NOTICE_VERSION &&
          ageDeltaMs >= 0 &&
          ageDeltaMs < VALID_WINDOW_MS;

        if (shouldBeGranted) {
          expect(result).toBe("granted");
        } else {
          expect(result).not.toBe("granted");
        }
      },
    ),
  );
});

const makeSessionBundle = (input: {
  readonly billingEnabled: boolean;
  readonly email: string;
  readonly name: string;
  readonly userId: string;
  readonly workspaces: readonly ReturnType<typeof makeEmptyWorkspaceRecord>[];
}) => ({
  billingEnabled: input.billingEnabled,
  oauthProviders: null,
  runtimeConfig: {
    apiUrl: "https://api.peal.social",
    appUrl: "https://app.peal.social",
    billingEnabled: input.billingEnabled,
    posthogHost: "https://eu.i.posthog.com",
    posthogProxyPath: "/pulse/site/e/",
    posthogPublicKey: "phc_synthetic_story",
    providers: { github: false, google: false, saml: false },
  },
  session: {
    authenticated: true,
    linkedProviders: [] as readonly string[],
    user: {
      email: input.email,
      id: input.userId,
      name: input.name,
      twoFactorEnabled: false,
    },
    workspaces: input.workspaces.map((workspace) => ({ id: workspace.id, role: "owner" as const })),
  },
  sessionError: null,
  sessions: [] as const,
  workspaces: input.workspaces,
});

const analyticsConsentSubKey = (userId: string): string =>
  `analyticsConsent:${JSON.stringify(userId)}`;

const postHogSubKey = (userId: string): string => `postHog:${JSON.stringify(userId)}`;

describe("PostHog opt-in analytics consent (App state & views)", () => {
  it.effect(
    "10. signed in undecided hides postHog subscription; accept activates it and saves; decline removes it",
    () =>
      Effect.gen(function* () {
        const workspace = makeEmptyWorkspaceRecord({
          id: "ws_live",
          name: "Live Workspace",
          slug: "live",
        });

        yield* Effect.sync(() => {
          resetPostHogOnSignOut();
          configurePostHog({ apiKey: "phc_synthetic_app_10" });
        });

        const result = yield* withMockBrowserEnvEffect(
          { pathname: "/live/publish" },
          Effect.gen(function* () {
            const story = yield* Story.make(App, {
              route: AppRoute.Publish({ params: { workspace: workspace.slug } }),
            }).pipe(Effect.provide(makeTestAppLayer("/live/publish")));
            story.loaded("persistedWorkspace", story.model.snapshot);

            story.resolve(
              LoadBrowserSessionCommand.make({}),
              makeSessionBundle({
                billingEnabled: true,
                email: "alex@northstar.example",
                name: "Alex Rivera",
                userId: "user_live_1",
                workspaces: [workspace],
              }),
            );
            story.loaded("persistedWorkspace", story.model.snapshot);

            assert.isTrue(story.subscriptions.includes(analyticsConsentSubKey("user_live_1")));
            assert.isFalse(story.subscriptions.includes(postHogSubKey("user_live_1")));

            story.subscription(
              analyticsConsentSubKey("user_live_1"),
              AppMessage.ResolvedAnalyticsConsent({
                consent: "undecided",
                userId: "user_live_1",
              }),
            );
            assert.equal(story.model.analyticsConsent, "undecided");
            assert.isFalse(story.subscriptions.includes(postHogSubKey("user_live_1")));

            story.send(AppMessage.ChoseAnalyticsConsent({ choice: "granted" }));
            assert.equal(story.model.analyticsConsent, "granted");
            assert.isTrue(story.subscriptions.includes(postHogSubKey("user_live_1")));
            story.resolve(
              SaveAnalyticsConsentCommand.make({ choice: "granted", userId: "user_live_1" }),
              undefined,
            );

            story.send(AppMessage.ChoseAnalyticsConsent({ choice: "declined" }));
            assert.equal(story.model.analyticsConsent, "declined");
            assert.isFalse(story.subscriptions.includes(postHogSubKey("user_live_1")));
            story.resolve(
              SaveAnalyticsConsentCommand.make({ choice: "declined", userId: "user_live_1" }),
              undefined,
            );

            return true;
          }),
        );

        assert.isTrue(result);
        resetPostHogOnSignOut();
        configurePostHog({ apiKey: undefined });
      }),
  );

  it.effect(
    "11. moving to /review/:token, /connect/:token, /invite/:slug, /demo, or signing out drops both subscriptions",
    () =>
      Effect.gen(function* () {
        const workspace = makeEmptyWorkspaceRecord({
          id: "ws_live",
          name: "Live Workspace",
          slug: "live",
        });

        const routesToTest = [
          AppRoute.Review({ params: { token: "rev_synthetic_123" } }),
          AppRoute.Connect({ params: { token: "con_synthetic_123" } }),
          AppRoute.Invite({ params: { slug: "inv_synthetic_123" }, search: {} }),
          AppRoute.Demo(),
        ] as const;

        yield* withMockBrowserEnvEffect(
          { pathname: "/live/publish" },
          Effect.gen(function* () {
            for (const targetRoute of routesToTest) {
              const story = yield* Story.make(App, {
                route: AppRoute.Publish({ params: { workspace: workspace.slug } }),
              }).pipe(Effect.provide(makeTestAppLayer("/live/publish")));
              story.loaded("persistedWorkspace", story.model.snapshot);

              story.resolve(
                LoadBrowserSessionCommand.make({}),
                makeSessionBundle({
                  billingEnabled: true,
                  email: "alex@northstar.example",
                  name: "Alex Rivera",
                  userId: "user_live_1",
                  workspaces: [workspace],
                }),
              );
              story.loaded("persistedWorkspace", story.model.snapshot);
              story.subscription(
                analyticsConsentSubKey("user_live_1"),
                AppMessage.ResolvedAnalyticsConsent({
                  consent: "granted",
                  userId: "user_live_1",
                }),
              );
              assert.isTrue(story.subscriptions.includes(analyticsConsentSubKey("user_live_1")));
              assert.isTrue(story.subscriptions.includes(postHogSubKey("user_live_1")));

              story.send(AppMessage.ChangedRoute({ route: targetRoute }));
              if (targetRoute._tag === "Review") {
                story.resolve(LoadPublicReviewCommand.make({ token: "rev_synthetic_123" }), {
                  error: "Not found",
                  ok: false,
                  status: 404,
                });
              } else if (targetRoute._tag === "Connect") {
                story.resolve(LoadPublicConnectCommand.make({ token: "con_synthetic_123" }), {
                  link: { error: "Not found", ok: false, status: 404 },
                  oauthProviders: null,
                });
              } else if (targetRoute._tag === "Demo") {
                story.loaded("persistedWorkspace", story.model.snapshot);
              }
              assert.isFalse(
                story.subscriptions.includes(analyticsConsentSubKey("user_live_1")),
                `analyticsConsent should drop on ${targetRoute._tag}`,
              );
              assert.isFalse(
                story.subscriptions.includes(postHogSubKey("user_live_1")),
                `postHog should drop on ${targetRoute._tag}`,
              );

              // Also check the banner is never shown on visitor/demo routes even if undecided.
              const routeScene = yield* HtmlScene.make(App, {
                route: AppRoute.Publish({ params: { workspace: workspace.slug } }),
              }).pipe(Effect.provide(makeTestAppLayer("/live/publish")));
              routeScene.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
              routeScene.resolve(
                LoadBrowserSessionCommand.make({}),
                makeSessionBundle({
                  billingEnabled: true,
                  email: "alex@northstar.example",
                  name: "Alex Rivera",
                  userId: "user_live_1",
                  workspaces: [workspace],
                }),
              );
              routeScene.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
              routeScene.subscription(
                analyticsConsentSubKey("user_live_1"),
                AppMessage.ResolvedAnalyticsConsent({
                  consent: "undecided",
                  userId: "user_live_1",
                }),
              );
              const routerKey = routeScene.subscriptions.find((key) =>
                key.startsWith("effect/ui/Router"),
              );
              assert.isDefined(routerKey);
              if (routerKey !== undefined) {
                routeScene.subscription(routerKey, AppMessage.ChangedRoute({ route: targetRoute }));
              }
              if (targetRoute._tag === "Review") {
                routeScene.resolve(LoadPublicReviewCommand.make({ token: "rev_synthetic_123" }), {
                  error: "Not found",
                  ok: false,
                  status: 404,
                });
              } else if (targetRoute._tag === "Connect") {
                routeScene.resolve(LoadPublicConnectCommand.make({ token: "con_synthetic_123" }), {
                  link: { error: "Not found", ok: false, status: 404 },
                  oauthProviders: null,
                });
              } else if (targetRoute._tag === "Demo") {
                routeScene.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
              }
              routeScene
                .expect(Locator.text("Can Peal record how you use the app?", { exact: false }))
                .toBeAbsent();
            }

            // Also check sign-out drops both subscriptions and hides the banner.
            const signOutStory = yield* Story.make(App, {
              route: AppRoute.Publish({ params: { workspace: workspace.slug } }),
            }).pipe(Effect.provide(makeTestAppLayer("/live/publish")));
            signOutStory.loaded("persistedWorkspace", signOutStory.model.snapshot);
            signOutStory.resolve(
              LoadBrowserSessionCommand.make({}),
              makeSessionBundle({
                billingEnabled: true,
                email: "alex@northstar.example",
                name: "Alex Rivera",
                userId: "user_live_1",
                workspaces: [workspace],
              }),
            );
            signOutStory.loaded("persistedWorkspace", signOutStory.model.snapshot);
            signOutStory.subscription(
              analyticsConsentSubKey("user_live_1"),
              AppMessage.ResolvedAnalyticsConsent({
                consent: "granted",
                userId: "user_live_1",
              }),
            );
            assert.isTrue(
              signOutStory.subscriptions.includes(analyticsConsentSubKey("user_live_1")),
            );
            assert.isTrue(signOutStory.subscriptions.includes(postHogSubKey("user_live_1")));

            signOutStory.send(
              AppMessage.SignOutCompleted({
                error: null,
                ok: true,
                status: 200,
              }),
            );
            signOutStory.loaded("persistedWorkspace", signOutStory.model.snapshot);
            signOutStory.resolve(AppNavigation.Login.replace(), "navigated");
            assert.isFalse(
              signOutStory.subscriptions.includes(analyticsConsentSubKey("user_live_1")),
            );
            assert.isFalse(signOutStory.subscriptions.includes(postHogSubKey("user_live_1")));
            assert.equal(signOutStory.model.analyticsConsent, "unavailable");
          }),
        );
      }),
  );

  it.effect("12. ignores ResolvedAnalyticsConsent belonging to a previous user", () =>
    Effect.gen(function* () {
      const workspace = makeEmptyWorkspaceRecord({
        id: "ws_live",
        name: "Live Workspace",
        slug: "live",
      });

      yield* withMockBrowserEnvEffect(
        { pathname: "/live/publish" },
        Effect.gen(function* () {
          const story = yield* Story.make(App, {
            route: AppRoute.Publish({ params: { workspace: workspace.slug } }),
          }).pipe(Effect.provide(makeTestAppLayer("/live/publish")));
          story.loaded("persistedWorkspace", story.model.snapshot);

          story.resolve(
            LoadBrowserSessionCommand.make({}),
            makeSessionBundle({
              billingEnabled: true,
              email: "second@northstar.example",
              name: "Second User",
              userId: "user_second",
              workspaces: [workspace],
            }),
          );
          story.loaded("persistedWorkspace", story.model.snapshot);
          story.subscription(
            analyticsConsentSubKey("user_second"),
            AppMessage.ResolvedAnalyticsConsent({
              consent: "undecided",
              userId: "user_second",
            }),
          );
          assert.equal(story.model.analyticsConsent, "undecided");

          story.send(
            AppMessage.ResolvedAnalyticsConsent({
              consent: "granted",
              userId: "user_first",
            }),
          );
          assert.equal(story.model.analyticsConsent, "undecided");
          assert.isFalse(story.subscriptions.includes(postHogSubKey("user_second")));
        }),
      );
    }),
  );

  it.effect("13. unavailable consent hides both the banner and the Privacy card", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(App, {
        route: AppRoute.AccountSettings(),
      }).pipe(Effect.provide(makeTestAppLayer("/account/settings")));

      scene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
      scene
        .expect(Locator.text("Can Peal record how you use the app?", { exact: false }))
        .toBeAbsent();
      scene
        .expect(Locator.text("Product analytics and screen recordings", { exact: false }))
        .toBeAbsent();
    }),
  );

  it.effect(
    "14. Accept and Decline are both accessible buttons, Cookie Policy link respects billing mode, and Privacy switch reflects every state",
    () =>
      Effect.gen(function* () {
        const workspace = makeEmptyWorkspaceRecord({
          id: "ws_live",
          name: "Live Workspace",
          slug: "live",
        });

        yield* withMockBrowserEnvEffect(
          { pathname: "/account/settings" },
          Effect.gen(function* () {
            const scene = yield* HtmlScene.make(App, {
              route: AppRoute.AccountSettings(),
            }).pipe(Effect.provide(makeTestAppLayer("/account/settings")));
            scene.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

            scene.resolve(
              LoadBrowserSessionCommand.make({}),
              makeSessionBundle({
                billingEnabled: true,
                email: "alex@northstar.example",
                name: "Alex Rivera",
                userId: "user_live_1",
                workspaces: [workspace],
              }),
            );
            scene.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
            scene.subscription(
              analyticsConsentSubKey("user_live_1"),
              AppMessage.ResolvedAnalyticsConsent({
                consent: "undecided",
                userId: "user_live_1",
              }),
            );

            scene.expect(Locator.text("Can Peal record how you use the app?")).toExist();
            scene.expect(HtmlLocator.role("link", { name: "Cookie Policy" })).toExist();
            scene.expect(HtmlLocator.role("button", { name: "Decline" })).toExist();
            scene.expect(HtmlLocator.role("button", { name: "Accept" })).toExist();

            const consentSwitch = HtmlLocator.role("switch");
            scene.expect(consentSwitch).toHaveAttribute("aria-checked", "false");

            scene.click(HtmlLocator.role("button", { name: "Accept" }));
            scene.resolve(
              SaveAnalyticsConsentCommand.make({ choice: "granted", userId: "user_live_1" }),
              undefined,
            );
            scene
              .expect(Locator.text("Can Peal record how you use the app?", { exact: false }))
              .toBeAbsent();
            scene.expect(consentSwitch).toHaveAttribute("aria-checked", "true");

            scene.click(consentSwitch);
            scene.resolve(
              SaveAnalyticsConsentCommand.make({ choice: "declined", userId: "user_live_1" }),
              undefined,
            );
            scene.expect(consentSwitch).toHaveAttribute("aria-checked", "false");
            scene
              .expect(Locator.text("Can Peal record how you use the app?", { exact: false }))
              .toBeAbsent();
          }),
        );

        // Self-hosted (`billingEnabled: false`) hides the Cookie Policy link in the banner.
        yield* withMockBrowserEnvEffect(
          { pathname: "/live/publish" },
          Effect.gen(function* () {
            const selfHostScene = yield* HtmlScene.make(App, {
              route: AppRoute.Publish({ params: { workspace: workspace.slug } }),
            }).pipe(Effect.provide(makeTestAppLayer("/live/publish")));
            selfHostScene.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());

            selfHostScene.resolve(
              LoadBrowserSessionCommand.make({}),
              makeSessionBundle({
                billingEnabled: false,
                email: "admin@selfhost.example",
                name: "Self Hoster",
                userId: "user_self_host",
                workspaces: [workspace],
              }),
            );
            selfHostScene.loaded("persistedWorkspace", makeEmptyWorkspaceSnapshot());
            selfHostScene.subscription(
              analyticsConsentSubKey("user_self_host"),
              AppMessage.ResolvedAnalyticsConsent({
                consent: "undecided",
                userId: "user_self_host",
              }),
            );

            selfHostScene.expect(Locator.text("Can Peal record how you use the app?")).toExist();
            selfHostScene.expect(HtmlLocator.role("link", { name: "Cookie Policy" })).toBeAbsent();
            selfHostScene.expect(HtmlLocator.role("button", { name: "Decline" })).toExist();
            selfHostScene.expect(HtmlLocator.role("button", { name: "Accept" })).toExist();
          }),
        );
      }),
  );

  it.effect(
    "15. cross-user hydration via BrowserSessionHydrated or EmailAuthCompleted immediately drops postHog until user B resolves",
    () =>
      Effect.gen(function* () {
        const workspace = makeEmptyWorkspaceRecord({
          id: "ws_live",
          name: "Live Workspace",
          slug: "live",
        });

        yield* withMockBrowserEnvEffect(
          { pathname: "/live/publish" },
          Effect.gen(function* () {
            // Path A: BrowserSessionHydrated switches user_a (granted) -> user_b.
            const hydrateStory = yield* Story.make(App, {
              route: AppRoute.Publish({ params: { workspace: workspace.slug } }),
            }).pipe(Effect.provide(makeTestAppLayer("/live/publish")));
            hydrateStory.loaded("persistedWorkspace", hydrateStory.model.snapshot);

            hydrateStory.resolve(
              LoadBrowserSessionCommand.make({}),
              makeSessionBundle({
                billingEnabled: true,
                email: "a@northstar.example",
                name: "User A",
                userId: "user_a",
                workspaces: [workspace],
              }),
            );
            hydrateStory.loaded("persistedWorkspace", hydrateStory.model.snapshot);
            hydrateStory.subscription(
              analyticsConsentSubKey("user_a"),
              AppMessage.ResolvedAnalyticsConsent({ consent: "granted", userId: "user_a" }),
            );
            assert.isTrue(hydrateStory.subscriptions.includes(postHogSubKey("user_a")));

            hydrateStory.send(
              AppMessage.BrowserSessionHydrated({
                authenticated: true,
                billingEnabled: true,
                email: "b@northstar.example",
                githubEnabled: false,
                googleEnabled: false,
                name: "User B",
                oauthProviders: null,
                sessionEpoch: hydrateStory.model.sessionEpoch,
                sessions: [],
                twoFactorEnabled: false,
                userId: "user_b",
                workspaces: [workspace],
              }),
            );
            assert.equal(hydrateStory.model.analyticsConsent, "unavailable");
            assert.isNull(hydrateStory.model.analyticsConsentUserId);
            assert.isTrue(hydrateStory.subscriptions.includes(analyticsConsentSubKey("user_b")));
            assert.isFalse(hydrateStory.subscriptions.includes(postHogSubKey("user_a")));
            assert.isFalse(hydrateStory.subscriptions.includes(postHogSubKey("user_b")));

            // Path B: EmailAuthCompleted switches user_a (granted) -> user_b.
            const emailStory = yield* Story.make(App, {
              route: AppRoute.Publish({ params: { workspace: workspace.slug } }),
            }).pipe(Effect.provide(makeTestAppLayer("/live/publish")));
            emailStory.loaded("persistedWorkspace", emailStory.model.snapshot);

            emailStory.resolve(
              LoadBrowserSessionCommand.make({}),
              makeSessionBundle({
                billingEnabled: true,
                email: "a@northstar.example",
                name: "User A",
                userId: "user_a",
                workspaces: [workspace],
              }),
            );
            emailStory.loaded("persistedWorkspace", emailStory.model.snapshot);
            emailStory.subscription(
              analyticsConsentSubKey("user_a"),
              AppMessage.ResolvedAnalyticsConsent({ consent: "granted", userId: "user_a" }),
            );
            assert.isTrue(emailStory.subscriptions.includes(postHogSubKey("user_a")));

            emailStory.send(
              AppMessage.EmailAuthCompleted({
                authenticated: true,
                billingEnabled: true,
                email: "b@northstar.example",
                error: null,
                githubEnabled: false,
                googleEnabled: false,
                name: "User B",
                oauthProviders: null,
                ok: true,
                sessions: [],
                twoFactorEnabled: false,
                twoFactorRequired: false,
                userId: "user_b",
                workspaces: [workspace],
              }),
            );
            emailStory.resolve(
              AppNavigation.WorkspaceIndex.replace({ params: { workspace: workspace.slug } }),
              "navigated",
            );
            assert.equal(emailStory.model.analyticsConsent, "unavailable");
            assert.isNull(emailStory.model.analyticsConsentUserId);
            assert.isFalse(emailStory.subscriptions.includes(postHogSubKey("user_b")));
          }),
        );
      }),
  );

  it.effect(
    "15b. switching to a user without a workspace stops PostHog and resets consent on both sign-in paths",
    () =>
      Effect.gen(function* () {
        const workspace = makeEmptyWorkspaceRecord({
          id: "ws_live",
          name: "Live Workspace",
          slug: "live",
        });

        yield* withMockBrowserEnvEffect(
          { pathname: "/live/publish" },
          Effect.gen(function* () {
            for (const path of ["hydrated", "email"] as const) {
              resetPostHogOnSignOut();
              configurePostHog({ apiKey: `phc_synthetic_switch_${path}` });
              const fake = makeFakePostHog();

              const story = yield* Story.make(App, {
                route: AppRoute.Publish({ params: { workspace: workspace.slug } }),
              }).pipe(Effect.provide(makeTestAppLayer("/live/publish")));
              story.loaded("persistedWorkspace", story.model.snapshot);
              story.resolve(
                LoadBrowserSessionCommand.make({}),
                makeSessionBundle({
                  billingEnabled: true,
                  email: "a@northstar.example",
                  name: "User A",
                  userId: "user_a",
                  workspaces: [workspace],
                }),
              );
              story.loaded("persistedWorkspace", story.model.snapshot);
              story.subscription(
                analyticsConsentSubKey("user_a"),
                AppMessage.ResolvedAnalyticsConsent({ consent: "granted", userId: "user_a" }),
              );
              const startedFirst = yield* Effect.promise(() =>
                startPostHog(() => Promise.resolve(fake.sdk)),
              );
              assert.isTrue(startedFirst);
              assert.deepStrictEqual(
                fake.identities.map((entry) => entry.distinctId),
                ["user_a"],
              );

              const nextUser = {
                authenticated: true,
                billingEnabled: true,
                email: "b@northstar.example",
                githubEnabled: false,
                googleEnabled: false,
                name: "User B",
                oauthProviders: null,
                sessions: [],
                twoFactorEnabled: false,
                userId: "user_b",
                workspaces: [],
              };
              story.send(
                path === "hydrated"
                  ? AppMessage.BrowserSessionHydrated({
                      ...nextUser,
                      sessionEpoch: story.model.sessionEpoch,
                    })
                  : AppMessage.EmailAuthCompleted({
                      ...nextUser,
                      error: null,
                      ok: true,
                      twoFactorRequired: false,
                    }),
              );
              story.loaded("persistedWorkspace", story.model.snapshot);
              story.resolve(AppNavigation.OnboardingWelcome.replace({ search: {} }), "navigated");

              assert.equal(story.model.snapshot.account.id, "user_b", path);
              assert.equal(story.model.analyticsConsent, "unavailable", path);
              assert.isNull(story.model.analyticsConsentUserId, path);
              assert.isFalse(fake.isCapturing(), path);
              assert.isFalse(fake.recording, path);

              // The next start must identify only user B, without user A's workspace group.
              fake.identities.length = 0;
              fake.groups.length = 0;
              const startedSecond = yield* Effect.promise(() =>
                startPostHog(() => Promise.resolve(fake.sdk)),
              );
              assert.isTrue(startedSecond);
              assert.deepStrictEqual(
                fake.identities.map((entry) => entry.distinctId),
                ["user_b"],
                path,
              );
              assert.deepStrictEqual(fake.groups, [], path);
            }

            resetPostHogOnSignOut();
            configurePostHog({ apiKey: undefined });
          }),
        );
      }),
  );

  it.effect("16. account deletion clears peal:analytics-consent while sign-out preserves it", () =>
    Effect.gen(function* () {
      const workspace = makeEmptyWorkspaceRecord({
        id: "ws_live",
        name: "Live Workspace",
        slug: "live",
      });
      const local = makeMemoryStorage();
      const consentRecord = {
        choice: "granted" as const,
        decidedAtMs: BASE_NOW_MS,
        noticeVersion: ANALYTICS_NOTICE_VERSION,
        userId: "user_live_1",
      };

      yield* withMockBrowserEnvEffect(
        { localStorage: local, pathname: "/live/publish" },
        Effect.gen(function* () {
          saveAnalyticsConsentRecord(consentRecord, local);
          const signOutStory = yield* Story.make(App, {
            route: AppRoute.Publish({ params: { workspace: workspace.slug } }),
          }).pipe(Effect.provide(makeTestAppLayer("/live/publish")));
          signOutStory.loaded("persistedWorkspace", signOutStory.model.snapshot);
          signOutStory.resolve(
            LoadBrowserSessionCommand.make({}),
            makeSessionBundle({
              billingEnabled: true,
              email: "alex@northstar.example",
              name: "Alex Rivera",
              userId: "user_live_1",
              workspaces: [workspace],
            }),
          );
          signOutStory.loaded("persistedWorkspace", signOutStory.model.snapshot);

          signOutStory.send(AppMessage.SignOutCompleted({ error: null, ok: true, status: 200 }));
          signOutStory.loaded("persistedWorkspace", signOutStory.model.snapshot);
          signOutStory.resolve(AppNavigation.Login.replace(), "navigated");
          assert.isNotNull(readAnalyticsConsentRecord(local));

          // Account deletion removes the persisted consent record.
          const deleteStory = yield* Story.make(App, {
            route: AppRoute.Publish({ params: { workspace: workspace.slug } }),
          }).pipe(Effect.provide(makeTestAppLayer("/live/publish")));
          deleteStory.loaded("persistedWorkspace", deleteStory.model.snapshot);
          deleteStory.resolve(
            LoadBrowserSessionCommand.make({}),
            makeSessionBundle({
              billingEnabled: true,
              email: "alex@northstar.example",
              name: "Alex Rivera",
              userId: "user_live_1",
              workspaces: [workspace],
            }),
          );
          deleteStory.loaded("persistedWorkspace", deleteStory.model.snapshot);

          deleteStory.send(AppMessage.AccountDeletedRemote({ error: null, ok: true }));
          deleteStory.loaded("persistedWorkspace", deleteStory.model.snapshot);
          deleteStory.resolve(AppNavigation.Login.replace(), "navigated");
          assert.isNull(readAnalyticsConsentRecord(local));
        }),
      );
    }),
  );

  it.effect(
    "17. watchAnalyticsConsent handles unconfigured, cross-tab revoke + purge, and postHogWhileGranted acquires and releases cleanly",
    () =>
      Effect.gen(function* () {
        // 17a. Unconfigured emits ["unavailable"] and completes.
        resetPostHogOnSignOut();
        configurePostHog({ apiKey: undefined });
        const unconfigured = yield* Stream.runCollect(watchAnalyticsConsent("user_stream"));
        assert.deepStrictEqual(unconfigured, ["unavailable"]);

        // 17b. Configured + cross-tab storage revoke updates stream and purges ph_* keys.
        configurePostHog({ apiKey: "phc_synthetic_stream" });
        const local = makeMemoryStorage();
        const session = makeMemoryStorage();
        const nowMs = yield* Effect.clockWith((clock) => clock.currentTimeMillis);
        saveAnalyticsConsentRecord(
          {
            choice: "granted",
            decidedAtMs: nowMs,
            noticeVersion: ANALYTICS_NOTICE_VERSION,
            userId: "user_stream",
          },
          local,
        );
        local.setItem("ph_stream_posthog", '{"distinct_id":"user_stream"}');
        session.setItem("ph_stream_window_id", "win_stream");

        const eventTarget = new EventTarget();
        const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
        const prevLocal = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
        const prevSession = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
        Object.defineProperty(globalThis, "window", {
          configurable: true,
          value: {
            addEventListener: eventTarget.addEventListener.bind(eventTarget),
            location: {
              hostname: "app.peal.social",
              origin: "https://app.peal.social",
              pathname: "/live/publish",
              protocol: "https:",
              search: "",
            },
            removeEventListener: eventTarget.removeEventListener.bind(eventTarget),
          },
        });
        Object.defineProperty(globalThis, "localStorage", { configurable: true, value: local });
        Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: session });

        try {
          const observed: string[] = [];
          const watchFiber = yield* watchAnalyticsConsent("user_stream").pipe(
            Stream.take(2),
            Stream.runForEach((value) =>
              Effect.sync(() => {
                observed.push(value);
              }),
            ),
            Effect.forkChild,
          );

          yield* Effect.yieldNow;
          saveAnalyticsConsentRecord(
            {
              choice: "declined",
              decidedAtMs: nowMs,
              noticeVersion: ANALYTICS_NOTICE_VERSION,
              userId: "user_stream",
            },
            local,
          );
          const storageEvent = Object.assign(new Event("storage"), {
            key: ANALYTICS_CONSENT_STORAGE_KEY,
          });
          eventTarget.dispatchEvent(storageEvent);

          yield* Fiber.join(watchFiber);
          assert.deepStrictEqual(observed, ["granted", "declined"]);
          assert.isNull(local.getItem("ph_stream_posthog"));
          assert.isNull(session.getItem("ph_stream_window_id"));

          // 17c. postHogWhileGranted starts on acquire and stops + purges on scope release.
          const fake = makeFakePostHog();
          const preloaded = yield* Effect.promise(() =>
            startPostHog(() => Promise.resolve(fake.sdk)),
          );
          assert.isTrue(preloaded);
          stopPostHog();
          assert.isFalse(fake.isCapturing());

          local.setItem("ph_while_granted_posthog", "1");
          const postHogFiber = yield* Stream.runDrain(postHogWhileGranted).pipe(Effect.forkChild);
          yield* Effect.yieldNow;
          yield* Effect.promise(() => Promise.resolve());
          assert.isTrue(fake.isCapturing());
          assert.isTrue(fake.recording);

          yield* Fiber.interrupt(postHogFiber);
          assert.isFalse(fake.isCapturing());
          assert.isFalse(fake.recording);
          assert.isNull(local.getItem("ph_while_granted_posthog"));
        } finally {
          restoreBrowserGlobal("window", prevWindow);
          restoreBrowserGlobal("localStorage", prevLocal);
          restoreBrowserGlobal("sessionStorage", prevSession);
          resetPostHogOnSignOut();
          configurePostHog({ apiKey: undefined });
        }
      }),
  );

  it.effect(
    "18. watchAnalyticsConsent emits declined and purges PostHog storage when GPC or DNT is set and no explicit grant exists",
    () =>
      Effect.gen(function* () {
        resetPostHogOnSignOut();
        configurePostHog({ apiKey: "phc_synthetic_gpc" });
        const local = makeMemoryStorage();
        const session = makeMemoryStorage();
        local.setItem("ph_gpc_posthog", '{"distinct_id":"legacy"}');
        session.setItem("ph_gpc_window_id", "win_gpc");

        const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, "navigator");
        Object.defineProperty(globalThis, "navigator", {
          configurable: true,
          value: { doNotTrack: null, globalPrivacyControl: true },
        });

        try {
          yield* withMockBrowserEnvEffect(
            { localStorage: local, sessionStorage: session },
            Effect.gen(function* () {
              const first = yield* watchAnalyticsConsent("user_gpc").pipe(
                Stream.take(1),
                Stream.runCollect,
              );
              assert.deepStrictEqual(first, ["declined"]);
              assert.isNull(local.getItem("ph_gpc_posthog"));
              assert.isNull(session.getItem("ph_gpc_window_id"));
            }),
          );
        } finally {
          restoreBrowserGlobal("navigator", prevNavigator);
          resetPostHogOnSignOut();
          configurePostHog({ apiKey: undefined });
        }
      }),
  );
});
