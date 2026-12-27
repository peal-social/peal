import { assert, describe, it } from "@effect/vitest";
import { maxPostTitleLength } from "@peal/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { Router } from "effect/ui";
import { HtmlScene } from "effect/ui/html/testing";
import { Locator, Story } from "effect/ui/testing";
import { mapDomainPostsViewToSamplePosts, savePostRpc } from "../src/api/DomainRpcClient.ts";
import { resetRuntimeConfig } from "../src/api/PealBackendClient.ts";
import { App, AppMessage } from "../src/App.ts";
import {
  HydrateWorkspaceCommand,
  LoadPublicReviewCommand,
  SavePostCommand,
} from "../src/app/AppCommands.ts";
import { AppNavigation, derivePostTitle, postToDraft } from "../src/app/AppHelpers.ts";
import {
  mapPublicReviewPayload,
  mergeHydratedWorkspace,
  persistWorkspaceLocalMeta,
} from "../src/app/handlers/shared.ts";
import {
  makeAppPersistenceLayer,
  readWorkspaceLocalMeta,
  saveWorkspaceLocalMeta,
} from "../src/persistence/AppPersistence.ts";
import { AppRoute } from "../src/routes.ts";
import type { SampleConnection, SamplePost, SampleWorkspace } from "../src/state/WorkspaceData.ts";
import {
  makeEmptyWorkspaceRecord,
  makeInitialWorkspaceSnapshot,
  WorkspaceSnapshotQuery,
} from "../src/state/WorkspaceData.ts";

interface CapturedRpcCall {
  readonly payloadJson: string;
  readonly tag: string;
}

const RpcWireRequestSchema = Schema.Struct({
  _tag: Schema.String,
  id: Schema.optional(Schema.Union([Schema.String, Schema.Finite])),
  payload: Schema.optional(Schema.Unknown),
  tag: Schema.optional(Schema.String),
});

const WirePostCommandInputSchema = Schema.Struct({
  postId: Schema.String,
  title: Schema.optionalKey(Schema.String),
});

const WirePostCommandEnvelopeSchema = Schema.Struct({
  input: Schema.optional(WirePostCommandInputSchema),
  postId: Schema.optional(Schema.String),
  title: Schema.optionalKey(Schema.String),
});

const WirePostCommandEnvelopeJsonSchema = Schema.fromJsonString(WirePostCommandEnvelopeSchema);

const decodeWireTitleField = (payloadJson: string) => {
  const envelope = Schema.decodeSync(WirePostCommandEnvelopeJsonSchema)(payloadJson);
  const target = envelope.input ?? envelope;
  return {
    hasTitle: Object.hasOwn(target, "title"),
    title: target.title,
  };
};

const makeMemoryStorage = (backing: Map<string, string>) => ({
  clear: () => {
    backing.clear();
  },
  getItem: (key: string) => backing.get(key) ?? null,
  key: (index: number) => Array.from(backing.keys())[index] ?? null,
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
  fn: (storage: { readonly local: Map<string, string> }) => A,
  pathname = "/northstar/publish",
): A => {
  const localBacking = new Map<string, string>();
  const localStorage = makeMemoryStorage(localBacking);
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
    return fn({ local: localBacking });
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

let activeMockFetch: typeof fetch | null = null;
let mockFetchInstalled = false;

const withMockLiveFetch = async <A>(
  handler: (url: string, init?: RequestInit) => Promise<Response>,
  fn: () => Promise<A>,
): Promise<A> => {
  const localStorage = makeMemoryStorage(new Map<string, string>());
  const sessionStorage = makeMemoryStorage(new Map<string, string>());
  const origWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const origLocation = Object.getOwnPropertyDescriptor(globalThis, "location");
  const origLocal = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const origSession = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const origFetch = globalThis.fetch;

  if (!mockFetchInstalled) {
    mockFetchInstalled = true;
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      if (activeMockFetch !== null) {
        return activeMockFetch(input, init);
      }
      return origFetch(input, init);
    };
  }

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
  activeMockFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    let url: string;
    if (Predicate.isString(input)) {
      url = input;
    } else if (input instanceof URL) {
      url = input.toString();
    } else {
      url = input.url;
    }
    return handler(url, init);
  };
  resetRuntimeConfig();

  try {
    return await fn();
  } finally {
    activeMockFetch = null;
    resetRuntimeConfig();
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

const makeTestAppLayer = (initialPath = "/northstar/publish") =>
  Layer.mergeAll(
    Router.memory({ routes: AppRoute, url: initialPath }),
    makeAppPersistenceLayer({ userId: "usr_title_test", workspaceId: "ws_northstar" }),
    WorkspaceSnapshotQuery.layerSample,
  );

const testConnections: readonly SampleConnection[] = [
  {
    expiresInDays: 45,
    handle: "@northstar",
    health: "connected",
    id: "conn_li_1",
    name: "Northstar LinkedIn",
    platform: "linkedin",
    xAnalyticsOptIn: false,
  },
];

const makeSamplePost = (overrides: Partial<SamplePost> = {}): SamplePost => ({
  dayOfWeek: "Mon",
  draftPreservedOnFailure: false,
  failureReason: null,
  firstComment: "",
  id: "post_title_1",
  instagramFormat: "feed",
  linkedAdCampaignId: null,
  liveVerified: false,
  liveVerifiedNote: null,
  mediaIds: [],
  platforms: ["linkedin"],
  scheduledAt: null,
  scheduledAtLabel: "Draft",
  sortOrder: 1,
  status: "draft",
  text: "First line of body\nSecond line",
  threadFollowUp: "",
  tiktokMode: "directPost",
  title: "First line of body",
  xOverrideText: "",
  ...overrides,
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
    const maybeRequest = Schema.decodeUnknownOption(RpcWireRequestSchema)(item);
    return maybeRequest._tag === "Some" && maybeRequest.value._tag === "Request"
      ? [
          {
            id: maybeRequest.value.id ?? 0,
            payload: maybeRequest.value.payload ?? {},
            tag: maybeRequest.value.tag ?? "",
          },
        ]
      : [];
  });
};

const parseRpcRequests = async (body: RequestInit["body"]) => {
  const rawBody = await readRequestBodyText(body);
  return rawBody.split("\n").flatMap(extractRpcRequestsFromLine);
};

describe("PR B: server-side post title sync across devices", () => {
  it("syncs a title saved on Device A to Device B with empty storage, and propagates clears over stale localStorage", () => {
    withMockLiveBrowser(() => {
      const baseWs = makeEmptyWorkspaceRecord({ id: "ws_sync", name: "Sync WS", slug: "sync" });

      // 1. Device A saves a title on the server; Device B hydrates with empty storage.
      const serverMappedOnB = mapDomainPostsViewToSamplePosts(
        {
          post_sync_1: {
            parts: [{ mediaIds: [], text: "Body line 1\nBody line 2" }],
            previewText: "Body line 1",
            scheduledAt: null,
            status: "draft",
            targets: [{ platform: "linkedin", socialAccountId: "conn_li_1", targetId: "tgt_1" }],
            title: "  Q4 Launch Plan  ",
          },
        },
        [],
        "UTC",
      );
      const mergedOnB = mergeHydratedWorkspace(
        "usr_b",
        undefined,
        { ...baseWs, posts: serverMappedOnB, postsSynced: true },
        ["posts"],
      );
      const postOnB = mergedOnB.posts.find((post) => post.id === "post_sync_1");
      assert.isDefined(postOnB);
      assert.strictEqual(postOnB.title, "Q4 Launch Plan");
      assert.strictEqual(postOnB.titleDerived, false);
      assert.strictEqual(postOnB.titleSynced, true);

      // Persisting on B must NOT write title to localStorage because titleSynced is true.
      persistWorkspaceLocalMeta("usr_b", mergedOnB);
      const metaOnB = readWorkspaceLocalMeta({ userId: "usr_b", workspaceId: "ws_sync" });
      assert.isUndefined(metaOnB?.postMetaById?.["post_sync_1"]?.title);

      // 2. Device B clears the title (server stores ""); Device A still has the old title in memory AND localStorage.
      saveWorkspaceLocalMeta(
        { userId: "usr_a", workspaceId: "ws_sync" },
        {
          postMetaById: {
            post_sync_1: { title: "Stale Local Title on Device A" },
          },
        },
      );
      const existingOnA: SampleWorkspace = {
        ...baseWs,
        posts: [
          makeSamplePost({
            id: "post_sync_1",
            text: "Body line 1\nBody line 2",
            title: "Stale Local Title on Device A",
            titleDerived: false,
            titleSynced: true,
          }),
        ],
      };

      const clearedServerMapped = mapDomainPostsViewToSamplePosts(
        {
          post_sync_1: {
            parts: [{ mediaIds: [], text: "Body line 1\nBody line 2" }],
            previewText: "Body line 1",
            scheduledAt: null,
            status: "draft",
            targets: [{ platform: "linkedin", socialAccountId: "conn_li_1", targetId: "tgt_1" }],
            title: "",
          },
        },
        existingOnA.posts,
        "UTC",
      );
      const mergedOnA = mergeHydratedWorkspace(
        "usr_a",
        existingOnA,
        { ...baseWs, posts: clearedServerMapped, postsSynced: true },
        ["posts"],
      );
      const postOnA = mergedOnA.posts.find((post) => post.id === "post_sync_1");
      assert.isDefined(postOnA);
      assert.strictEqual(postOnA.title, "Body line 1");
      assert.strictEqual(postOnA.titleDerived, true);
      assert.strictEqual(postOnA.titleSynced, true);

      // Re-persisting on A drops the stale title from localStorage.
      persistWorkspaceLocalMeta("usr_a", mergedOnA);
      const metaOnA = readWorkspaceLocalMeta({ userId: "usr_a", workspaceId: "ws_sync" });
      assert.isUndefined(metaOnA?.postMetaById?.["post_sync_1"]?.title);
    });
  });

  it.effect(
    "protects older unsynced posts: Device A keeps local title and sends it on save; Device B does not send title on unrelated edits",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const workspace = snapshot.workspaces[0];
        assert.isDefined(workspace);

        // Server returns a legacy post with NO title key.
        const incomingLegacy = mapDomainPostsViewToSamplePosts(
          {
            post_legacy_1: {
              parts: [{ mediaIds: [], text: "Legacy body line\nMore details" }],
              previewText: "Legacy body line",
              scheduledAt: null,
              status: "draft",
              targets: [{ platform: "linkedin", socialAccountId: "conn_li_1", targetId: "tgt_1" }],
            },
          },
          [],
          "UTC",
        );
        assert.strictEqual(incomingLegacy[0]?.titleSynced, false);
        assert.strictEqual(incomingLegacy[0]?.titleDerived, true);
        assert.strictEqual(incomingLegacy[0]?.title, "Legacy body line");

        // On Device A: localStorage holds the custom legacy title.
        withMockLiveBrowser(() => {
          saveWorkspaceLocalMeta(
            { userId: "usr_a", workspaceId: workspace.id },
            {
              postMetaById: {
                post_legacy_1: { title: "Device A Legacy Title" },
              },
            },
          );
          const mergedA = mergeHydratedWorkspace(
            "usr_a",
            undefined,
            { ...workspace, posts: incomingLegacy, postsSynced: true },
            ["posts"],
          );
          const legacyOnA = mergedA.posts.find((post) => post.id === "post_legacy_1");
          assert.isDefined(legacyOnA);
          assert.strictEqual(legacyOnA.title, "Device A Legacy Title");
          assert.strictEqual(legacyOnA.titleDerived, false);
          assert.strictEqual(legacyOnA.titleSynced, false);

          // Persisting on A retains the legacy title while unsynced.
          persistWorkspaceLocalMeta("usr_a", mergedA);
          assert.strictEqual(
            readWorkspaceLocalMeta({ userId: "usr_a", workspaceId: workspace.id })?.postMetaById?.[
              "post_legacy_1"
            ]?.title,
            "Device A Legacy Title",
          );

          // Derived or default fallback local titles are NOT treated as custom legacy titles.
          const mergedDerivedLocal = mergeHydratedWorkspace(
            "usr_c",
            {
              ...workspace,
              posts: [
                makeSamplePost({
                  id: "post_legacy_1",
                  text: "Old body",
                  title: "Old body",
                  titleDerived: true,
                }),
              ],
            },
            { ...workspace, posts: incomingLegacy, postsSynced: true },
            ["posts"],
          );
          assert.strictEqual(mergedDerivedLocal.posts[0]?.title, "Legacy body line");
          assert.strictEqual(mergedDerivedLocal.posts[0]?.titleDerived, true);
        });

        // Device B opens the unsynced legacy post -> Title field is empty; saving body edit omits `title`.
        const wsOnB: SampleWorkspace = {
          ...workspace,
          posts: incomingLegacy,
        };
        const storyB = yield* Story.make(App, {
          route: AppRoute.PublishPost({
            params: { postId: "post_legacy_1", workspace: workspace.slug },
          }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${workspace.slug}/publish/post_legacy_1`)));
        storyB.loaded("persistedWorkspace", snapshot);

        withMockLiveBrowser(() => {
          storyB.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: false,
              email: "maya@northstar.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Maya Chen",
              oauthProviders: null,
              sessionEpoch: storyB.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: true,
              userId: "usr_b",
              workspaces: [wsOnB],
            }),
          );
          storyB.loaded("persistedWorkspace", storyB.model.snapshot);

          assert.strictEqual(storyB.model.composerDraft.title, "");
          storyB.send(AppMessage.ChangedComposerText({ value: "Edited on Device B" }));
          storyB.send(AppMessage.SavedComposerPost({ status: "draft" }));

          // SavePostCommand omits `title` so Device A's local title is protected!
          storyB.resolve(
            SavePostCommand.make({
              connections: [...wsOnB.connections],
              editingPostId: "post_legacy_1",
              existingTargetIdByKey: { "linkedin:conn_li_1": "tgt_1" },
              instagramFormat: storyB.model.composerDraft.instagramFormat,
              mediaIds: [],
              mode: "draft",
              platforms: ["linkedin"],
              scheduledAt: null,
              text: "Edited on Device B",
              threadFollowUp: "",
              tiktokMode: storyB.model.composerDraft.tiktokMode,
              timeZone: wsOnB.timezone,
              workspaceId: wsOnB.id,
              xOverrideText: "",
              xThreadFollowUpOverride: null,
            }),
            { data: { postId: "post_legacy_1" }, ok: true },
          );
          const savedOnB = storyB.model.snapshot.workspaces[0]?.posts.find(
            (post) => post.id === "post_legacy_1",
          );
          assert.isDefined(savedOnB);
          assert.strictEqual(savedOnB.title, "Edited on Device B");
          assert.strictEqual(savedOnB.titleDerived, true);
          assert.isUndefined(savedOnB.titleSynced);

          const currentWsB = storyB.model.snapshot.workspaces[0];
          assert.isDefined(currentWsB);
          storyB.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: false,
              userEmail: "maya@northstar.example",
              userId: "usr_b",
              userName: "Maya Chen",
              userTwoFactorEnabled: true,
              workspaceId: wsOnB.id,
              workspaceName: wsOnB.name,
              workspaceSlug: wsOnB.slug,
            }),
            { error: null, failedSections: [], loadedSections: ["posts"], workspace: currentWsB },
          );
        }, `/${workspace.slug}/publish/post_legacy_1`);

        // Device A opens the unsynced legacy post with its custom title -> Title field shows it, and saving sends it!
        const legacyPostA = makeSamplePost({
          id: "post_legacy_1",
          text: "Legacy body line\nMore details",
          title: "Device A Legacy Title",
          titleDerived: false,
          titleSynced: false,
        });
        const wsOnA: SampleWorkspace = {
          ...workspace,
          posts: [legacyPostA],
        };
        const storyA = yield* Story.make(App, {
          route: AppRoute.PublishPost({
            params: { postId: "post_legacy_1", workspace: workspace.slug },
          }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${workspace.slug}/publish/post_legacy_1`)));
        storyA.loaded("persistedWorkspace", snapshot);

        withMockLiveBrowser(() => {
          storyA.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: false,
              email: "maya@northstar.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Maya Chen",
              oauthProviders: null,
              sessionEpoch: storyA.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: true,
              userId: "usr_a",
              workspaces: [wsOnA],
            }),
          );
          storyA.loaded("persistedWorkspace", storyA.model.snapshot);

          assert.strictEqual(storyA.model.composerDraft.title, "Device A Legacy Title");
          storyA.send(AppMessage.SavedComposerPost({ status: "draft" }));

          storyA.resolve(
            SavePostCommand.make({
              connections: [...wsOnA.connections],
              editingPostId: "post_legacy_1",
              instagramFormat: storyA.model.composerDraft.instagramFormat,
              mediaIds: [],
              mode: "draft",
              platforms: ["linkedin"],
              scheduledAt: null,
              text: "Legacy body line\nMore details",
              threadFollowUp: "",
              tiktokMode: storyA.model.composerDraft.tiktokMode,
              timeZone: wsOnA.timezone,
              title: "Device A Legacy Title",
              workspaceId: wsOnA.id,
              xOverrideText: "",
              xThreadFollowUpOverride: null,
            }),
            { data: { postId: "post_legacy_1" }, ok: true },
          );
          const savedOnA = storyA.model.snapshot.workspaces[0]?.posts.find(
            (post) => post.id === "post_legacy_1",
          );
          assert.isDefined(savedOnA);
          assert.strictEqual(savedOnA.title, "Device A Legacy Title");
          assert.strictEqual(savedOnA.titleDerived, false);
          assert.strictEqual(savedOnA.titleSynced, true);

          const currentWsA = storyA.model.snapshot.workspaces[0];
          assert.isDefined(currentWsA);
          storyA.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: false,
              userEmail: "maya@northstar.example",
              userId: "usr_a",
              userName: "Maya Chen",
              userTwoFactorEnabled: true,
              workspaceId: wsOnA.id,
              workspaceName: wsOnA.name,
              workspaceSlug: wsOnA.slug,
            }),
            { error: null, failedSections: [], loadedSections: ["posts"], workspace: currentWsA },
          );
        }, `/${workspace.slug}/publish/post_legacy_1`);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves Title field empty when opening an untitled post and saving never stores the derived first line",
    () =>
      Effect.gen(function* () {
        const untitledScheduled = makeSamplePost({
          id: "post_untitled_sched",
          scheduledAt: "2027-02-01T15:00:00.000Z",
          text: "First line only\nSecond line",
          title: "First line only",
          titleDerived: true,
          titleSynced: true,
        });
        const untitledDraft = makeSamplePost({
          id: "post_untitled_draft",
          scheduledAt: null,
          text: "Draft line one\nLine two",
          title: "Draft line one",
          titleDerived: true,
          titleSynced: true,
        });
        const titledDraft = makeSamplePost({
          id: "post_explicit",
          scheduledAt: null,
          text: "Body text",
          title: "Explicit Title",
          titleDerived: false,
          titleSynced: true,
        });

        assert.strictEqual(postToDraft(untitledScheduled, "UTC").title, "");
        assert.strictEqual(postToDraft(untitledDraft, "UTC").title, "");
        assert.strictEqual(postToDraft(titledDraft, "UTC").title, "Explicit Title");
        assert.strictEqual(derivePostTitle("   \nSecond line"), "Untitled post");
        assert.strictEqual(derivePostTitle("  Hello world  \nSecond"), "Hello world");

        // Regression: a long first line with a space at index 63 trims cleanly after slicing so
        // older localStorage auto-generated titles match derivePostTitle and stay titleDerived: true.
        const longPrefix = "a".repeat(63);
        const longFirstLineWithSpaceAt63 = `${longPrefix} remainder beyond sixty four chars\nSecond line`;
        assert.strictEqual(derivePostTitle(longFirstLineWithSpaceAt63), longPrefix);
        withMockLiveBrowser(() => {
          const baseWs = makeEmptyWorkspaceRecord({
            id: "ws_trim63",
            name: "Trim 63",
            slug: "t63",
          });
          saveWorkspaceLocalMeta(
            { userId: "usr_trim63", workspaceId: baseWs.id },
            {
              postMetaById: {
                post_space_63: { title: longPrefix },
              },
            },
          );
          const incomingSpace63 = mapDomainPostsViewToSamplePosts(
            {
              post_space_63: {
                parts: [{ mediaIds: [], text: longFirstLineWithSpaceAt63 }],
                previewText: longFirstLineWithSpaceAt63.slice(0, 140),
                scheduledAt: null,
                status: "draft",
                targets: [
                  { platform: "linkedin", socialAccountId: "conn_li_1", targetId: "tgt_63" },
                ],
              },
            },
            [],
            "UTC",
          );
          const mergedSpace63 = mergeHydratedWorkspace(
            "usr_trim63",
            undefined,
            { ...baseWs, posts: incomingSpace63, postsSynced: true },
            ["posts"],
          );
          const mergedPost63 = mergedSpace63.posts.find((post) => post.id === "post_space_63");
          assert.isDefined(mergedPost63);
          assert.strictEqual(mergedPost63.title, longPrefix);
          assert.strictEqual(mergedPost63.titleDerived, true);
          assert.strictEqual(postToDraft(mergedPost63, "UTC").title, "");
        });

        // In live mode, saving a synced untitled post sends `title: ""` (NOT the first line).
        const snapshot = makeInitialWorkspaceSnapshot();
        const workspace = snapshot.workspaces[0];
        assert.isDefined(workspace);
        const wsWithUntitled: SampleWorkspace = {
          ...workspace,
          posts: [untitledDraft],
        };

        const story = yield* Story.make(App, {
          route: AppRoute.PublishPost({
            params: { postId: "post_untitled_draft", workspace: workspace.slug },
          }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${workspace.slug}/publish/post_untitled_draft`)));
        story.loaded("persistedWorkspace", snapshot);

        withMockLiveBrowser(() => {
          story.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: false,
              email: "maya@northstar.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Maya Chen",
              oauthProviders: null,
              sessionEpoch: story.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: true,
              userId: "usr_maya",
              workspaces: [wsWithUntitled],
            }),
          );
          story.loaded("persistedWorkspace", story.model.snapshot);

          assert.strictEqual(story.model.composerDraft.title, "");
          story.send(AppMessage.ChangedComposerText({ value: "Updated first line\nLine two" }));
          story.send(AppMessage.SavedComposerPost({ status: "draft" }));

          story.resolve(
            SavePostCommand.make({
              connections: [...wsWithUntitled.connections],
              editingPostId: "post_untitled_draft",
              instagramFormat: story.model.composerDraft.instagramFormat,
              mediaIds: [],
              mode: "draft",
              platforms: ["linkedin"],
              scheduledAt: null,
              text: "Updated first line\nLine two",
              threadFollowUp: "",
              tiktokMode: story.model.composerDraft.tiktokMode,
              timeZone: wsWithUntitled.timezone,
              title: "",
              workspaceId: wsWithUntitled.id,
              xOverrideText: "",
              xThreadFollowUpOverride: null,
            }),
            { data: { postId: "post_untitled_draft" }, ok: true },
          );

          const saved = story.model.snapshot.workspaces[0]?.posts.find(
            (post) => post.id === "post_untitled_draft",
          );
          assert.isDefined(saved);
          assert.strictEqual(saved.title, "Updated first line");
          assert.strictEqual(saved.titleDerived, true);
          assert.strictEqual(saved.titleSynced, true);
          assert.strictEqual(story.model.composerDraft.title, "");

          const currentWs = story.model.snapshot.workspaces[0];
          assert.isDefined(currentWs);
          story.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: false,
              userEmail: "maya@northstar.example",
              userId: "usr_maya",
              userName: "Maya Chen",
              userTwoFactorEnabled: true,
              workspaceId: wsWithUntitled.id,
              workspaceName: wsWithUntitled.name,
              workspaceSlug: wsWithUntitled.slug,
            }),
            { error: null, failedSections: [], loadedSections: ["posts"], workspace: currentWs },
          );
        }, `/${workspace.slug}/publish/post_untitled_draft`);

        // In demo mode, saving without a title derives from text and keeps titleDerived: true.
        const demoStory = yield* Story.make(App, {
          route: AppRoute.PublishNew({ params: { workspace: workspace.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/demo/${workspace.slug}/publish/new`)));
        demoStory.loaded("persistedWorkspace", snapshot);
        demoStory.send(AppMessage.ChangedComposerText({ value: "Demo line one\nDemo line two" }));
        demoStory.send(AppMessage.SavedComposerPost({ status: "draft" }));
        const demoSaved = demoStory.model.snapshot.workspaces[0]?.posts[0];
        assert.isDefined(demoSaved);
        demoStory.resolve(
          AppNavigation.PublishPost.replace({
            params: { postId: demoSaved.id, workspace: workspace.slug },
          }),
          "navigated",
        );
        assert.strictEqual(demoSaved.title, "Demo line one");
        assert.strictEqual(demoSaved.titleDerived, true);
        assert.strictEqual(postToDraft(demoSaved, "UTC").title, "");
      }).pipe(Effect.scoped),
  );

  it("sends trimmed/capped title on CreatePost, PostAlreadyExists UpdatePost retry, and UpdatePost edit, and omits title when undefined", async () => {
    const capturedCalls: CapturedRpcCall[] = [];
    let failFirstCreate = true;

    const rpcHandler = async (_url: string, init?: RequestInit): Promise<Response> => {
      const requests = await parseRpcRequests(init?.body);

      const responses = requests.map((request) => {
        const tag = request.tag;
        capturedCalls.push({ payloadJson: JSON.stringify(request.payload), tag });

        if (tag.includes("CreatePost") && failFirstCreate) {
          failFirstCreate = false;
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
            requestId: request.id,
          });
        }

        const isCreate = tag.includes("CreatePost");
        return JSON.stringify({
          _tag: "Exit",
          exit: {
            _tag: "Success",
            value: {
              commandId: "cmd_ok",
              commits: [{ stream: "post", version: 1 }],
              reply: isCreate ? { postId: "post_retry_1" } : { revision: 1 },
              stream: "post",
              version: 1,
            },
          },
          requestId: request.id,
        });
      });

      return new Response(`${responses.join("\n")}\n`, {
        headers: { "content-type": "application/ndjson" },
        status: 200,
      });
    };

    const overlongTitle = `  ${"x".repeat(maxPostTitleLength + 25)}  `;
    const expectedCapped = "x".repeat(maxPostTitleLength);

    const retryRes = await withMockLiveFetch(rpcHandler, () =>
      savePostRpc({
        connections: testConnections,
        editingPostId: null,
        instagramFormat: "feed",
        mediaIds: [],
        mode: "draft",
        pendingPostId: "post_retry_1",
        platforms: ["linkedin"],
        scheduledAt: null,
        text: "Retry post body",
        threadFollowUp: "",
        tiktokMode: "directPost",
        timeZone: "UTC",
        title: overlongTitle,
        workspaceId: "ws_northstar",
        xOverrideText: "",
        xThreadFollowUpOverride: null,
      }),
    );

    assert.isTrue(retryRes.ok);
    const createCall = capturedCalls.find((call) => call.tag.includes("CreatePost"));
    const retryUpdateCall = capturedCalls.find((call) => call.tag.includes("UpdatePost"));
    assert.isDefined(createCall);
    assert.isDefined(retryUpdateCall);

    const createTitle = decodeWireTitleField(createCall.payloadJson);
    const retryUpdateTitle = decodeWireTitleField(retryUpdateCall.payloadJson);
    assert.strictEqual(createTitle.hasTitle, true);
    assert.strictEqual(createTitle.title, expectedCapped);
    assert.strictEqual(retryUpdateTitle.hasTitle, true);
    assert.strictEqual(retryUpdateTitle.title, expectedCapped);

    // Direct UpdatePost with omitted title must NOT include the `title` key on the wire.
    capturedCalls.length = 0;
    const omitRes = await withMockLiveFetch(rpcHandler, () =>
      savePostRpc({
        connections: testConnections,
        editingPostId: "post_retry_1",
        instagramFormat: "feed",
        mediaIds: [],
        mode: "draft",
        platforms: ["linkedin"],
        scheduledAt: null,
        text: "Body edit without title",
        threadFollowUp: "",
        tiktokMode: "directPost",
        timeZone: "UTC",
        workspaceId: "ws_northstar",
        xOverrideText: "",
        xThreadFollowUpOverride: null,
      }),
    );

    assert.isTrue(omitRes.ok);
    const directUpdate = capturedCalls.find((call) => call.tag.includes("UpdatePost"));
    assert.isDefined(directUpdate);
    assert.strictEqual(decodeWireTitleField(directUpdate.payloadJson).hasTitle, false);
  });

  it.effect(
    "duplicates posts with a '(Copy)' suffix capped at 200 chars and strips sync flags",
    () =>
      Effect.gen(function* () {
        const snapshot = makeInitialWorkspaceSnapshot();
        const workspace = snapshot.workspaces[0];
        assert.isDefined(workspace);

        const longTitle = "L".repeat(maxPostTitleLength);
        const sourcePost = makeSamplePost({
          id: "post_dup_src",
          text: "Source body",
          title: longTitle,
          titleDerived: false,
          titleSynced: true,
        });
        const wsWithLongPost: SampleWorkspace = {
          ...workspace,
          posts: [sourcePost],
        };

        const story = yield* Story.make(App, {
          route: AppRoute.Publish({ params: { workspace: workspace.slug } }),
        }).pipe(Effect.provide(makeTestAppLayer(`/${workspace.slug}/publish`)));
        story.loaded("persistedWorkspace", snapshot);

        withMockLiveBrowser(() => {
          story.send(
            AppMessage.BrowserSessionHydrated({
              authenticated: true,
              billingEnabled: false,
              email: "maya@northstar.example",
              githubEnabled: false,
              googleEnabled: false,
              name: "Maya Chen",
              oauthProviders: null,
              sessionEpoch: story.model.sessionEpoch,
              sessions: [],
              twoFactorEnabled: true,
              userId: "usr_maya",
              workspaces: [wsWithLongPost],
            }),
          );
          story.loaded("persistedWorkspace", story.model.snapshot);

          story.send(AppMessage.DuplicatedPost({ postId: "post_dup_src" }));

          const expectedCopyTitle = `${"L".repeat(maxPostTitleLength - 7)} (Copy)`;
          assert.strictEqual(expectedCopyTitle.length, maxPostTitleLength);

          const copy = story.model.snapshot.workspaces[0]?.posts.find(
            (post) => post.id !== "post_dup_src",
          );
          assert.isDefined(copy);
          assert.strictEqual(copy.title, expectedCopyTitle);
          assert.isUndefined(copy.titleSynced);
          assert.isUndefined(copy.titleDerived);

          story.resolve(
            SavePostCommand.make({
              connections: [...wsWithLongPost.connections],
              editingPostId: null,
              instagramFormat: copy.instagramFormat,
              mediaIds: [],
              mode: "draft",
              platforms: ["linkedin"],
              scheduledAt: null,
              text: "Source body",
              threadFollowUp: "",
              tiktokMode: copy.tiktokMode,
              timeZone: wsWithLongPost.timezone,
              title: expectedCopyTitle,
              workspaceId: wsWithLongPost.id,
              xOverrideText: "",
              xThreadFollowUpOverride: null,
            }),
            { data: { postId: "post_dup_saved" }, ok: true },
          );

          const currentWs = story.model.snapshot.workspaces[0];
          assert.isDefined(currentWs);
          story.resolve(
            HydrateWorkspaceCommand.make({
              billingEnabled: false,
              userEmail: "maya@northstar.example",
              userId: "usr_maya",
              userName: "Maya Chen",
              userTwoFactorEnabled: true,
              workspaceId: wsWithLongPost.id,
              workspaceName: wsWithLongPost.name,
              workspaceSlug: wsWithLongPost.slug,
            }),
            { error: null, failedSections: [], loadedSections: ["posts"], workspace: currentWs },
          );
        }, `/${workspace.slug}/publish`);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "resolves public review titles in order: server title, then first line of body, then postId",
    () =>
      Effect.gen(function* () {
        const payload = {
          expiresAtIso: "2027-02-01T00:00:00.000Z",
          posts: [
            {
              partCount: 1,
              parts: [{ mediaIds: [], text: "First line of body\nSecond line" }],
              postId: "post_rev_1",
              previewText: "First line of body",
              scheduledAt: null,
              status: "inReview",
              targetCount: 1,
              targets: [
                {
                  platform: "linkedin" as const,
                  socialAccountId: "sa_li_1",
                  targetId: "tgt_1",
                },
              ],
              timeZone: null,
              title: "  Executive Summary Title  ",
            },
            {
              partCount: 1,
              parts: [{ mediaIds: [], text: "  Derived First Line  \nSecond line" }],
              postId: "post_rev_2",
              previewText: "Derived First Line",
              scheduledAt: null,
              status: "inReview",
              targetCount: 1,
              targets: [
                {
                  platform: "linkedin" as const,
                  socialAccountId: "sa_li_1",
                  targetId: "tgt_2",
                },
              ],
              timeZone: null,
              title: "   ",
            },
            {
              partCount: 1,
              parts: [{ mediaIds: [], text: "   \nSecond line only" }],
              postId: "post_rev_3",
              previewText: "",
              scheduledAt: null,
              status: "inReview",
              targetCount: 1,
              targets: [
                {
                  platform: "linkedin" as const,
                  socialAccountId: "sa_li_1",
                  targetId: "tgt_3",
                },
              ],
              timeZone: null,
            },
          ],
          reviewBatchId: "rev_title_1",
          title: "Client Review Batch",
          workspaceId: "ws_northstar",
        };
        const mapped = mapPublicReviewPayload("tok_title_fallback", payload);

        assert.strictEqual(mapped.posts[0]?.title, "Executive Summary Title");
        assert.strictEqual(mapped.posts[1]?.title, "Derived First Line");
        assert.strictEqual(mapped.posts[2]?.title, "post_rev_3");

        // Also render through the real /review/:token route to confirm DOM output!
        yield* Effect.acquireUseRelease(
          Effect.sync(() => {
            const origWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
            const mockLocation = {
              assign: () => undefined,
              href: "https://app.peal.example/review/tok_title_fallback",
              origin: "https://app.peal.example",
              pathname: "/review/tok_title_fallback",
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
                route: AppRoute.Review({ params: { token: "tok_title_fallback" } }),
              }).pipe(Effect.provide(makeTestAppLayer("/review/tok_title_fallback")));
              scene.loaded("persistedWorkspace", makeInitialWorkspaceSnapshot());
              scene.resolve(LoadPublicReviewCommand.make({ token: "tok_title_fallback" }), {
                data: payload,
                ok: true,
              });
              scene.expect(Locator.text("Executive Summary Title")).toExist();
              scene.expect(Locator.text("Derived First Line")).toExist();
              scene.expect(Locator.text("post_rev_3")).toExist();
            }),
          (origWindow) =>
            Effect.sync(() => {
              Object.defineProperty(
                globalThis,
                "window",
                origWindow ?? { configurable: true, value: undefined, writable: true },
              );
            }),
        );
      }).pipe(Effect.scoped),
  );
});
